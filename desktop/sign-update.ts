// node sign-update.ts <release-spec.json> <latest.json>
import { createPrivateKey, sign } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { hashArtifact, httpsUrl, MAX_ARTIFACT_SIZE, releaseMessage, validateArtifact } from "./update.ts";

const [specFile, output] = process.argv.slice(2);
async function main() {
  if (!specFile || !output) throw new Error("Usage: node sign-update.ts <release-spec.json> <latest.json>");
  const secret = process.env.CATCHAT_UPDATE_SIGNING_KEY;
  if (!secret) throw new Error("Set CATCHAT_UPDATE_SIGNING_KEY to an Ed25519 PKCS#8 PEM using CI secrets.");
  let key;
  try { key = createPrivateKey(secret); } catch { throw new Error("Could not read the release signing key."); }
  if (key.asymmetricKeyType !== "ed25519") throw new Error("The release signing key must be Ed25519.");

  const { version, feedUrl, artifacts } = JSON.parse(await readFile(specFile, "utf8"));
  if (typeof version !== "string" || !/^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(version)) {
    throw new Error("Use a stable release version such as 1.2.3.");
  }
  const feed = httpsUrl(feedUrl);
  const entries = Object.entries(artifacts ?? {});
  if (!entries.length) throw new Error("List at least one release artifact.");
  const signed: Record<string, unknown> = {};
  for (const [target, value] of entries) {
    if (!/^(darwin|linux|win32)-(arm64|x64)$/.test(target)) throw new Error("Invalid platform or architecture.");
    const { file, url } = value as { file: string; url: string };
    const local = resolve(dirname(specFile), file);
    if (!(await stat(local)).isFile()) throw new Error("The artifact must be a regular file.");
    const artifact = { url: httpsUrl(url).href, ...await hashArtifact(createReadStream(local), MAX_ARTIFACT_SIZE) };
    const sig = sign(null, releaseMessage(version, target, artifact), key).toString("base64");
    signed[target] = validateArtifact({ ...artifact, sig }, feed);
  }
  await writeFile(output, `${JSON.stringify({ version, artifacts: signed }, null, 2)}\n`, { flag: "wx" });
}

try { await main(); } catch (error) {
  console.error(error instanceof Error ? error.message : "Could not sign the Desktop release.");
  process.exitCode = 1;
}
