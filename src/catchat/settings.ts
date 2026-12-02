// The CatChat CLI settings: <agent dir>/catchat.json (default ~/.catchat/catchat.json). The terminal program and the
// desktop app use the same file. CatChat CLI reads the file each time it needs a setting, so a change in the desktop
// app is active in a running CatChat CLI process.
// Keys: "ste" (ste.ts), "suggest" (suggest.ts), "idleCompaction" (idle-compact.ts).
// This file does not import pi, so the desktop app can load it without loading pi.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentDir } from "./store.ts";

export const settingsFile = () => join(agentDir(), "catchat.json");

export function readSettings(): Record<string, unknown> {
  try {
    return existsSync(settingsFile()) ? JSON.parse(readFileSync(settingsFile(), "utf8")) : {};
  } catch {
    return {}; // A bad file: use the defaults.
  }
}

export function writeSetting(key: string, value: unknown) {
  mkdirSync(agentDir(), { recursive: true });
  writeFileSync(settingsFile(), `${JSON.stringify({ ...readSettings(), [key]: value }, null, 2)}\n`);
}
