import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import { get } from "node:https";
import type { IncomingMessage } from "node:http";

const FEED_LIMIT = 64 * 1024;
export const MAX_ARTIFACT_SIZE = 2 * 1024 ** 3;
const TIMEOUT = 5 * 60_000;

export interface ReleaseArtifact {
  url: string;
  sha256: string;
  size: number;
  sig: string;
}

export interface VerifiedUpdate {
  version: string;
  url: string;
}

export function httpsUrl(value: string): URL {
  if (typeof value !== "string") throw new Error("Expected an HTTPS URL.");
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new Error("Expected an HTTPS URL without credentials or a fragment.");
  }
  return url;
}

function versionParts(version: string) {
  if (typeof version !== "string" || !/^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(version)) {
    throw new Error("Expected a stable release version.");
  }
  return version.split(".").map(Number);
}

function compareVersions(next: string, current: string) {
  const candidate = versionParts(next);
  const installed = versionParts(current);
  return candidate[0] - installed[0] || candidate[1] - installed[1] || candidate[2] - installed[2];
}

export function releaseMessage(version: string, target: string, artifact: Omit<ReleaseArtifact, "sig">) {
  return Buffer.from(JSON.stringify(["CatChat Desktop release v1", version, target, artifact.url, artifact.sha256, artifact.size]));
}

export function validateArtifact(value: unknown, feed: URL): ReleaseArtifact {
  if (!value || typeof value !== "object") throw new Error("Missing update artifact.");
  const { url, sha256, size, sig } = value as ReleaseArtifact;
  const parsed = httpsUrl(url);
  if (parsed.origin !== feed.origin || parsed.href !== url) throw new Error("The artifact must use the update feed origin.");
  if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) throw new Error("Invalid update hash.");
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_ARTIFACT_SIZE) throw new Error("Invalid update size.");
  if (typeof sig !== "string" || !/^[A-Za-z0-9+/]{86}==$/.test(sig) || Buffer.from(sig, "base64").toString("base64") !== sig) {
    throw new Error("Invalid update signature.");
  }
  return { url, sha256, size, sig };
}

export function parseUpdate(json: string, feed: URL, target: string, current: string, key: KeyObject) {
  const raw: unknown = JSON.parse(json);
  if (!raw || typeof raw !== "object") throw new Error("Invalid update feed.");
  const { version, artifacts } = raw as { version: string; artifacts?: Record<string, unknown> };
  if (!artifacts || typeof artifacts !== "object" || Array.isArray(artifacts)) throw new Error("Missing update artifacts.");
  if (compareVersions(version, current) <= 0 || !Object.hasOwn(artifacts, target)) return undefined;
  const artifact = validateArtifact(artifacts[target], feed);
  if (key.asymmetricKeyType !== "ed25519" ||
      !verify(null, releaseMessage(version, target, artifact), key, Buffer.from(artifact.sig, "base64"))) {
    throw new Error("The update signature did not match.");
  }
  return { version, artifact };
}

export async function hashArtifact(stream: AsyncIterable<Uint8Array>, limit: number) {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > limit) throw new Error("The update exceeded its declared size.");
    hash.update(chunk);
  }
  return { sha256: hash.digest("hex"), size };
}

export async function verifyArtifact(stream: AsyncIterable<Uint8Array>, artifact: ReleaseArtifact) {
  const actual = await hashArtifact(stream, artifact.size);
  if (actual.size !== artifact.size || actual.sha256 !== artifact.sha256) {
    throw new Error("The update size or SHA-256 did not match.");
  }
}

type OpenStream = (url: URL) => Promise<AsyncIterable<Uint8Array>>;

function getUpdateStream(url: URL): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    // Node's HTTPS client leaves redirects to the caller. The update host serves the final URLs.
    const request = get(url, { signal: AbortSignal.timeout(TIMEOUT), headers: { "Accept-Encoding": "identity" } }, (response) => {
      if (response.statusCode !== 200) {
        response.destroy();
        reject(new Error(`Update server returned HTTP ${response.statusCode}.`));
        return;
      }
      resolve(response);
    });
    request.setTimeout(15_000, () => request.destroy(new Error("The update server stopped responding.")));
    request.once("error", reject);
  });
}

async function readFeed(stream: AsyncIterable<Uint8Array>) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > FEED_LIMIT) throw new Error("The update feed is too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function updateOffer(update: VerifiedUpdate | undefined) {
  return update ? { version: update.version, label: "Open download in browser" } : undefined;
}

export async function checkDesktopUpdate(
  feedUrl: string, publicKey: string, version: string, target: string, open: OpenStream = getUpdateStream,
): Promise<VerifiedUpdate | undefined> {
  if (!feedUrl || !publicKey) return undefined;
  const feed = httpsUrl(feedUrl);
  const key = createPublicKey(publicKey);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("The update key must be Ed25519.");
  const json = await readFeed(await open(feed));
  const update = parseUpdate(json, feed, target, version, key);
  if (!update) return undefined;
  // Consume the artifact only for verification. The browser handles the install download.
  await verifyArtifact(await open(httpsUrl(update.artifact.url)), update.artifact);
  return { version: update.version, url: update.artifact.url };
}
