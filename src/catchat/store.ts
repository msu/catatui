// The CatChat sign-in on disk, in the CatChat CLI folder (~/.catchat). The extension and the desktop app use this file.
// This file does not import pi, so the desktop app can load it without loading pi.

import { randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { PROVIDER_ID } from "./config.ts";

export interface StoredCredential { type: "oauth"; access: string; refresh: string; expires: number; user?: string; signInMethod?: "link" | "paste"; expiryKnown?: boolean }

// The same folder as bin/catchat.js and pi's getAgentDir().
export const agentDir = () => process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".catchat");

// A CatChat key expires after 180 days and has no refresh token. Warn the student 14 days before.
const EXPIRY_WARN_MS = 14 * 86_400_000;

// Keep all settings and credential writes inside a real agent directory.
function checkedAgentDir(create: boolean) {
  const dir = resolve(agentDir());
  if (create) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (!stat.isDirectory()) throw new Error("The CatChat data folder must be a regular directory.");
  const canonical = join(realpathSync.native(dirname(dir)), basename(dir));
  const realDir = realpathSync.native(dir);
  if (relative(canonical, realDir)) throw new Error("The CatChat data folder changed.");
  return realDir;
}

export function readAgentJson(name: string): Record<string, unknown> | undefined {
  const dir = checkedAgentDir(false);
  if (!dir) return undefined;
  const path = join(dir, name);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (!stat.isFile()) throw new Error(`CatChat can read only regular files in its data folder (${name}).`);
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || checkedAgentDir(false) !== dir) {
      throw new Error(`The CatChat data file changed (${name}).`);
    }
    const data: unknown = JSON.parse(readFileSync(fd, "utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error(`The CatChat data file must contain a JSON object (${name}).`);
    return data as Record<string, unknown>;
  } finally { closeSync(fd); }
}

export function writeAgentJson(name: string, data: Record<string, unknown>) {
  const dir = checkedAgentDir(true);
  if (!dir) throw new Error("The CatChat data folder is unavailable.");
  const path = join(dir, name);
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (file && !file.isFile()) throw new Error(`CatChat can update only regular files in its data folder (${name}).`);
  const temp = join(dir, `.${randomUUID()}.tmp`);
  const fd = openSync(temp, "wx", 0o600);
  try {
    try { writeFileSync(fd, `${JSON.stringify(data, null, 2)}\n`); } finally { closeSync(fd); }
    if (checkedAgentDir(false) !== dir) throw new Error("The CatChat data folder changed.");
    renameSync(temp, path);
  } finally {
    if (lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) rmSync(temp, { force: true });
  }
}

export function removeAgentJson(name: string) {
  const dir = checkedAgentDir(false);
  if (dir) rmSync(join(dir, name), { force: true });
}

export function readCredential(): StoredCredential | undefined {
  try {
    const cred = readAgentJson("auth.json")?.[PROVIDER_ID] as StoredCredential | undefined;
    return typeof cred?.access === "string" ? cred : undefined;
  } catch { return undefined; }
}

// Save the key in the same format as pi's /login. Only the student can read the file.
export function saveCredential(cred: Omit<StoredCredential, "type" | "refresh"> & { refresh?: string }) {
  const data = readAgentJson("auth.json") ?? {};
  data[PROVIDER_ID] = { type: "oauth", access: cred.access, refresh: cred.refresh ?? "", expires: cred.expires, ...(cred.user ? { user: cred.user } : {}),
    ...(cred.signInMethod ? { signInMethod: cred.signInMethod } : {}),
    ...(cred.expiryKnown !== undefined ? { expiryKnown: cred.expiryKnown } : {}) };
  writeAgentJson("auth.json", data);
}

// The CatChat model ids that pi saved at the last model list (models-store.json). Empty before the first list.
export function knownModelIds(): string[] {
  const entry = readAgentJson("models-store.json")?.[PROVIDER_ID] as { models?: { id?: unknown }[] } | undefined;
  return Array.isArray(entry?.models) ? entry.models.map((m) => String(m?.id ?? "")).filter(Boolean) : [];
}

// Remove the CatChat key, the cached model list, and a saved CatChat default model.
// pi keeps these in memory, so CatChat CLI must start again after this.
export function clearSignIn() {
  const auth = readAgentJson("auth.json");
  const models = readAgentJson("models-store.json");
  const settings = readAgentJson("settings.json");
  if (auth && PROVIDER_ID in auth) {
    delete auth[PROVIDER_ID];
    writeAgentJson("auth.json", auth);
  }
  if (models && PROVIDER_ID in models) {
    delete models[PROVIDER_ID];
    writeAgentJson("models-store.json", models);
  }
  if (settings?.defaultProvider === PROVIDER_ID) {
    delete settings.defaultProvider;
    delete settings.defaultModel;
    writeAgentJson("settings.json", settings);
  }
}

// Exact expiry in days when the server supplied the date. Pasted keys and older credentials have no confirmed date.
export function knownExpiryDays(cred = readCredential()): number | undefined {
  if (cred?.expiryKnown !== true || !Number.isFinite(cred.expires)) return undefined;
  return Math.ceil((cred.expires - Date.now()) / 86_400_000);
}

// Days until the key expires, or undefined if the warning is not necessary. 0 or less: the key expired.
export function expiryDays(cred = readCredential()): number | undefined {
  if (typeof cred?.expires !== "number") return undefined;
  const left = cred.expires - Date.now();
  return left > EXPIRY_WARN_MS ? undefined : Math.ceil(left / 86_400_000);
}

export function savedDefaultProvider(): string | undefined {
  try { return readAgentJson("settings.json")?.defaultProvider as string | undefined; } catch { return undefined; }
}
