// The move from catatui and catai to CatChat CLI and CatChat Desktop. It runs one time, at the first start.
// - ~/.catatui is copied to ~/.catchat (not the installer folder app/). The old folder stays, so the old
//   catatui command still works. catatui.json becomes catchat.json.
// - Documents/catai is renamed to Documents/CatChat. The session folders and the session files in ~/.catchat
//   get the new path, so the chats stay with their projects.
// It does nothing if ~/.catchat is there already, or if PI_CODING_AGENT_DIR is set (tests, a custom folder).
// Plain JavaScript, so bin/catchat.js and the desktop app (desktop/main.js) can both import it.

import { cpSync, existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const isDir = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } };

// pi's session folder name for a working folder (session-manager.js, getDefaultSessionDirPath).
export const sessionDirName = (cwd) => `--${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;

// Change the old project path to the new path in a session file. The path is in JSON strings, so on Windows
// each backslash is two. Only a full path or a path with a separator after it changes.
export function replaceRoot(text, oldRoot, newRoot) {
  const esc = (s) => JSON.stringify(s).slice(1, -1);
  const o = esc(oldRoot);
  const n = esc(newRoot);
  const re = new RegExp(`${o.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=["/]|\\\\\\\\)`, "g");
  return text.replace(re, n);
}

// Move the session folders of the old project root to the new root. Returns the number of folders.
export function moveSessions(sessions, oldRoot, newRoot) {
  if (!isDir(sessions)) return 0;
  const oldName = sessionDirName(oldRoot).slice(0, -2);
  const newName = sessionDirName(newRoot).slice(0, -2);
  let moved = 0;
  for (const name of readdirSync(sessions)) {
    if (!(name === `${oldName}--` || name.startsWith(`${oldName}-`))) continue;
    const from = join(sessions, name);
    const to = join(sessions, newName + name.slice(oldName.length));
    if (existsSync(to)) continue;
    for (const file of readdirSync(from)) {
      if (!file.endsWith(".jsonl")) continue;
      const path = join(from, file);
      writeFileSync(path, replaceRoot(readFileSync(path, "utf8"), oldRoot, newRoot));
    }
    renameSync(from, to);
    moved++;
  }
  return moved;
}

// Returns a list of the changes, for the log. home is a parameter for the tests.
export function migrate(home = homedir()) {
  const done = [];
  if (process.env.PI_CODING_AGENT_DIR) return done;
  const oldDir = join(home, ".catatui");
  const newDir = join(home, ".catchat");
  if (!isDir(oldDir) || existsSync(newDir)) return done;

  cpSync(oldDir, newDir, { recursive: true, filter: (src) => src !== join(oldDir, "app") });
  done.push(`copied ${oldDir} to ${newDir}`);
  if (existsSync(join(newDir, "catatui.json")) && !existsSync(join(newDir, "catchat.json"))) {
    renameSync(join(newDir, "catatui.json"), join(newDir, "catchat.json"));
  }

  const oldDocs = join(home, "Documents", "catai");
  const newDocs = join(home, "Documents", "CatChat");
  if (isDir(oldDocs) && !existsSync(newDocs)) {
    try {
      renameSync(oldDocs, newDocs);
      done.push(`renamed ${oldDocs} to ${newDocs}`);
      const n = moveSessions(join(newDir, "sessions"), oldDocs, newDocs);
      if (n) done.push(`moved ${n} session folders`);
    } catch (e) {
      // For example, a file in the folder is open in another program (Windows). Keep the old folder.
      done.push(`could not rename ${oldDocs}: ${e.message}`);
    }
  }
  writeFileSync(join(newDir, "migrated-from-catatui.txt"), `${new Date().toISOString()}\n${done.join("\n")}\n`);
  return done;
}
