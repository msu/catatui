// store.ts: the CatChat key on disk (auth.json), sign-out, and the expiry warning. A temporary PI_CODING_AGENT_DIR.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { PROVIDER_ID } from "../src/catchat/config.ts";
import { readSettings, writeSetting } from "../src/catchat/settings.ts";
import { clearSignIn, expiryDays, knownExpiryDays, knownModelIds, readCredential, saveCredential, savedDefaultProvider } from "../src/catchat/store.ts";

let dir = "";
let old: string | undefined;
const read = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"));
const write = (name: string, data: unknown) => writeFileSync(join(dir, name), JSON.stringify(data));

// The hooks are in a describe block, so they run only for these tests (also with --test-isolation=none).
describe("store", () => {
  beforeEach(() => {
    old = process.env.PI_CODING_AGENT_DIR;
    dir = join(mkdtempSync(join(tmpdir(), "catchat-store-")), "agent");
    process.env.PI_CODING_AGENT_DIR = dir;
  });
  afterEach(() => {
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = old;
    rmSync(dirname(dir), { recursive: true, force: true });
  });

  test("no auth.json: no credential, no default provider", () => {
    assert.equal(readCredential(), undefined);
    assert.equal(savedDefaultProvider(), undefined);
    assert.equal(expiryDays(), undefined);
  });

  test("saveCredential makes the folder, keeps other providers, and only the student can read the file", () => {
    saveCredential({ access: "sk-1", expires: 123 });
    write("auth.json", { ...read("auth.json"), other: { type: "api_key", key: "x" } });
    saveCredential({ access: "sk-2", refresh: "r", expires: 456, user: "jdoe" });
    const data = read("auth.json");
    assert.deepEqual(data[PROVIDER_ID], { type: "oauth", access: "sk-2", refresh: "r", expires: 456, user: "jdoe" });
    assert.deepEqual(data.other, { type: "api_key", key: "x" });
    assert.deepEqual(readCredential(), data[PROVIDER_ID]);
    if (process.platform !== "win32") assert.equal(statSync(join(dir, "auth.json")).mode & 0o777, 0o600);
  });

  test("saveCredential with no user writes no user field", () => {
    saveCredential({ access: "sk-1", expires: 1 });
    assert.equal("user" in read("auth.json")[PROVIDER_ID], false);
    assert.equal(read("auth.json")[PROVIDER_ID].refresh, "");
  });

  test("sign-in metadata survives saving and switching keys", () => {
    const expires = Date.now() + 40 * 86_400_000 - 60_000;
    saveCredential({ access: "mr2-link", expires, user: "j_doe", signInMethod: "link", expiryKnown: true });
    assert.equal(readCredential()?.user, "j_doe");
    assert.equal(readCredential()?.signInMethod, "link");
    assert.equal(knownExpiryDays(), 40);
    assert.equal(expiryDays(), undefined);
    saveCredential({ access: "mr2-paste", expires, signInMethod: "paste", expiryKnown: false });
    assert.equal(readCredential()?.user, undefined);
    assert.equal(readCredential()?.signInMethod, "paste");
    assert.equal(knownExpiryDays(), undefined);
    saveCredential({ access: "legacy", expires });
    assert.equal(readCredential()?.signInMethod, undefined);
    assert.equal(knownExpiryDays(), undefined);
  });

  test("readCredential ignores an entry with no access key", () => {
    saveCredential({ access: "sk-1", expires: 1 });
    write("auth.json", { [PROVIDER_ID]: { type: "oauth" } });
    assert.equal(readCredential(), undefined);
  });

  test("clearSignIn removes only the CatChat key, model list, and CatChat default model", () => {
    saveCredential({ access: "sk-1", expires: 1 });
    write("auth.json", { ...read("auth.json"), other: { key: "keep" } });
    write("models-store.json", { [PROVIDER_ID]: ["m"], other: ["keep"] });
    write("settings.json", { defaultProvider: PROVIDER_ID, defaultModel: "m", theme: "dark" });
    clearSignIn();
    assert.deepEqual(read("auth.json"), { other: { key: "keep" } });
    assert.deepEqual(read("models-store.json"), { other: ["keep"] });
    assert.deepEqual(read("settings.json"), { theme: "dark" });
  });

  test("clearSignIn keeps a default model of a different provider", () => {
    saveCredential({ access: "sk-1", expires: 1 });
    write("settings.json", { defaultProvider: "other", defaultModel: "m" });
    clearSignIn();
    assert.deepEqual(read("settings.json"), { defaultProvider: "other", defaultModel: "m" });
    assert.equal(savedDefaultProvider(), "other");
  });

  test("clearSignIn makes no files when there are none", () => {
    clearSignIn();
    assert.equal(existsSync(join(dir, "auth.json")), false);
    assert.equal(existsSync(join(dir, "settings.json")), false);
  });

  test("settings and sign-in require regular data files", { skip: process.platform === "win32" }, () => {
    mkdirSync(dir);
    const fixture = join(dirname(dir), "fixture.json");
    writeFileSync(fixture, '{"original":true}');
    symlinkSync(fixture, join(dir, "catchat.json"));
    symlinkSync(fixture, join(dir, "auth.json"));

    assert.deepEqual(readSettings(), {});
    assert.throws(() => writeSetting("suggest", true), /regular files/);
    assert.throws(() => saveCredential({ access: "test", expires: 1 }), /regular files/);
    assert.throws(() => clearSignIn(), /regular files/);
    assert.equal(readFileSync(fixture, "utf8"), '{"original":true}');
  });

  test("sign-in and settings require a real data directory", { skip: process.platform === "win32" }, () => {
    const fixture = join(dirname(dir), "fixture");
    mkdirSync(fixture);
    symlinkSync(fixture, dir, "dir");
    assert.throws(() => writeSetting("suggest", true), /regular directory/);
    assert.throws(() => saveCredential({ access: "test", expires: 1 }), /regular directory/);
  });

  test("expiryDays: no warning before the last 14 days, then the days left, then 0 or less", () => {
    const day = 86_400_000;
    const cred = (ms: number) => ({ type: "oauth" as const, access: "a", refresh: "", expires: Date.now() + ms });
    assert.equal(expiryDays(cred(30 * day)), undefined);
    assert.equal(expiryDays(cred(14 * day + 60_000)), undefined);
    assert.equal(expiryDays(cred(10 * day - 60_000)), 10);
    assert.equal(expiryDays(cred(60_000)), 1);
    assert.ok((expiryDays(cred(-2 * day)) ?? 1) <= 0);
    assert.equal(expiryDays({ access: "a" } as never), undefined);
  });

  test("knownModelIds: the ids of the saved CatChat model list", () => {
    assert.deepEqual(knownModelIds(), []);
    saveCredential({ access: "sk-1", expires: 1 });
    write("models-store.json", { [PROVIDER_ID]: { models: [{ id: "qwen-newest" }, { id: "gpt-oss:120b" }, {}], checkedAt: 1 }, other: { models: [{ id: "x" }] } });
    assert.deepEqual(knownModelIds(), ["qwen-newest", "gpt-oss:120b"]);
  });

  test("expiryDays reads the saved key", () => {
    saveCredential({ access: "sk-1", expires: Date.now() + 3 * 86_400_000 - 60_000 });
    assert.equal(expiryDays(), 3);
  });
});

test("modelsOrSaved: no network gives the saved list; a refused key, no saved list, or a cancel still fails", async () => {
  const { modelsOrSaved, NO_LIST_TEXT } = await import("../src/catchat/models.ts");
  const offline = async () => { throw new TypeError("fetch failed"); };
  assert.deepEqual(await modelsOrSaved(async () => [1], true), [1]);
  assert.equal(await modelsOrSaved(offline, true), undefined);
  await assert.rejects(modelsOrSaved(offline, false), /fetch failed/);
  await assert.rejects(modelsOrSaved(async () => { throw new Error(NO_LIST_TEXT); }, true), /Run \/login again/);
  await assert.rejects(modelsOrSaved(offline, true, AbortSignal.abort()), /fetch failed/);
});
