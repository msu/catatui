import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkDesktopUpdate, releaseMessage, updateOffer, type ReleaseArtifact } from "../desktop/update.ts";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const key = publicKey.export({ type: "spki", format: "pem" }).toString();
const release = "https://updates.example.org/desktop/latest.json";
const target = "darwin-arm64";
const binary = Buffer.from("CatChat update fixture");
const url = "https://updates.example.org/desktop/CatChat-1.2.0.zip";

function signedArtifact(version = "1.2.0", data: Partial<ReleaseArtifact> = {}) {
  const artifact = { url, size: binary.length, sha256: createHash("sha256").update(binary).digest("hex"), ...data };
  return { ...artifact, sig: sign(null, releaseMessage(version, target, artifact), privateKey).toString("base64") };
}

async function* stream(data: Buffer | string) { yield Buffer.from(data); }

function fixture(version = "1.2.0", artifact = signedArtifact(version), artifactBytes = binary) {
  const seen: string[] = [];
  const feed = JSON.stringify({ version, artifacts: { [target]: artifact } });
  const check = (current = "1.1.0") => checkDesktopUpdate(release, key, current, target, async (request) => {
    seen.push(request.href);
    return stream(request.href === release ? feed : artifactBytes);
  });
  return { check, seen };
}

test("a verified release offers a browser download", async () => {
  const f = fixture();
  const update = await f.check();
  assert.deepEqual(update, { version: "1.2.0", url });
  assert.deepEqual(f.seen, [release, url]);
  assert.deepEqual(updateOffer(update), { version: "1.2.0", label: "Open download in browser" });
});

test("older and equal releases stop at the feed", async () => {
  for (const installed of ["1.2.0", "1.2.1"]) {
    const f = fixture();
    assert.equal(updateOffer(await f.check(installed)), undefined);
    assert.deepEqual(f.seen, [release]);
  }
});

test("a bad hash or size prevents an update offer", async () => {
  await assert.rejects(fixture("1.2.0", signedArtifact("1.2.0", { sha256: "a".repeat(64) })).check(), /SHA-256/);
  await assert.rejects(fixture("1.2.0", signedArtifact("1.2.0", { size: binary.length - 1 })).check(), /size/);
});

test("wrong signatures, changed version, and cross-origin artifacts stop at the feed", async () => {
  const wrong = generateKeyPairSync("ed25519");
  const original = signedArtifact();
  const unrelatedSignature = sign(null, releaseMessage("1.2.0", target, original), wrong.privateKey).toString("base64");
  for (const f of [
    fixture("1.2.0", { ...original, sig: unrelatedSignature }),
    fixture("1.2.1", original),
    fixture("1.2.0", signedArtifact("1.2.0", { url: "https://cdn.example.net/CatChat.zip" })),
  ]) {
    await assert.rejects(f.check(), /signature|origin/);
    assert.deepEqual(f.seen, [release]);
  }
});

test("invalid feeds and missing configuration leave the update action hidden", async () => {
  for (const bad of ["[]", "{}", '{"version":"1.2","artifacts":{}}', " ".repeat(65_537)]) {
    await assert.rejects(checkDesktopUpdate(release, key, "1.1.0", target, async () => stream(bad)));
  }
  assert.equal(updateOffer(await checkDesktopUpdate("", "", "1.1.0", target)), undefined);
  await assert.rejects(checkDesktopUpdate("http://updates.example.org/latest.json", key, "1.1.0", target), /HTTPS/);
});

test("the release script produces a feed that the Desktop checks", async (t) => {
  const work = mkdtempSync(join(tmpdir(), "catchat-update-test-"));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const spec = join(work, "spec.json");
  const manifest = join(work, "latest.json");
  writeFileSync(join(work, "app.zip"), binary);
  writeFileSync(spec, JSON.stringify({
    version: "1.2.0",
    feedUrl: release,
    artifacts: { [target]: { file: "app.zip", url } },
  }));
  const result = spawnSync(process.execPath, [new URL("../desktop/sign-update.ts", import.meta.url).pathname, spec, manifest], {
    env: { ...process.env, CATCHAT_UPDATE_SIGNING_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString() },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  const offer = await checkDesktopUpdate(release, key, "1.1.0", target, async (request) =>
    stream(request.href === release ? readFileSync(manifest) : binary));
  assert.deepEqual(offer, { version: "1.2.0", url });
});
