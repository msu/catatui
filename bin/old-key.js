// A CatChat key from before the MindRouter switch (2026-12-21) does not work now. CatChat CLI and Desktop remove it at
// the start, so the student gets the new sign-in. See src/md/features/sign-in.md.
// The rule: after the switch, a CatChat sign-in with no signInMethod is old. Each sign-in after the switch saves
// signInMethod ("link" or "paste", auth.ts). The old sign-ins (pasted catchat-access keys, App Connect) have none.
// Only the CatChat entries change: auth.json, models-store.json (the saved model list, it is from the old server),
// and a CatChat default model in settings.json. The entries of other providers stay.
// Plain JavaScript, so bin/catchat.js (before pi loads) and the desktop app (desktop/main.ts) can both import it.

import { existsSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

// The same time as MINDROUTER_SWITCH in src/catchat/config.ts (test/old-key.test.ts checks it).
export const SWITCH = Date.parse("2026-12-21T17:00:00-07:00");
const PROVIDER = "catchat";

export const OLD_KEY_TEXT = "CatChat moved to a new server. Your old key does not work. Sign in again.";

export const isOldSignIn = (cred, now = Date.now()) =>
  now >= SWITCH && !!cred && typeof cred === "object" && typeof cred.access === "string" && !cred.signInMethod;

function read(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile()) return undefined;
  const data = JSON.parse(readFileSync(path, "utf8"));
  return data && typeof data === "object" && !Array.isArray(data) ? data : undefined;
}

// Write next to the file, then rename, so a crash does not leave half a file. Only the student can read it.
function write(path, data) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

// Remove an old CatChat sign-in from the agent folder. true: there was one (show OLD_KEY_TEXT).
export function removeOldSignIn(dir, now = Date.now()) {
  if (!dir || !existsSync(dir)) return false;
  const authPath = join(dir, "auth.json");
  const auth = read(authPath);
  if (!isOldSignIn(auth?.[PROVIDER], now)) return false;
  delete auth[PROVIDER];
  write(authPath, auth);
  const modelsPath = join(dir, "models-store.json");
  const models = read(modelsPath);
  if (models && PROVIDER in models) {
    delete models[PROVIDER];
    write(modelsPath, models);
  }
  const settingsPath = join(dir, "settings.json");
  const settings = read(settingsPath);
  if (settings?.defaultProvider === PROVIDER) {
    delete settings.defaultProvider;
    delete settings.defaultModel;
    write(settingsPath, settings);
  }
  return true;
}
