// "catchat --version" and "catchat --update" (CatChat CLI on master).
// Who runs this file:
// - an npm install from GitHub (npm install -g github:msu/catatui#master);
// - the CatChat Desktop fast channel (~/.catchat-desktop/npm, docs/desktop/install.sh). Its installer updates the CLI and the app.
// The catatui installers (docs/install.sh, install.ps1) install fall-2026, which has its own bin/update.js.

import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const REPO = "https://raw.githubusercontent.com/msu/catatui/master";
const SITE = "https://catatui.cs.montana.edu";
const INSTALL_NPM = "npm install -g github:msu/catatui#master";
const FAST_SH = `curl -fsSL ${SITE}/desktop/install.sh | sh`;
const FAST_LINUX = `curl -fsSL ${SITE}/desktop/install-linux.sh | sh`;
const FAST_PS1 = `irm ${SITE}/desktop/install.ps1 | iex`;

// The version in package.json on GitHub. The check compares only this number, so increase it for each release.
async function latestVersion() {
  const res = await fetch(`${REPO}/package.json`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return (await res.json()).version;
}

// 1 if a is newer, -1 if b is newer, 0 if the same.
export function compare(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0) ? 1 : -1;
  return 0;
}

// Installers read the version as the second word of the first line. Keep that word order.
export async function printVersion(version, piVersion) {
  console.log(`catchat ${version} (CatChat CLI, pi ${piVersion})`);
  try {
    const latest = await latestVersion();
    if (compare(latest, version) > 0) console.log(`CatChat CLI ${latest} is available. To update, run: catchat --update`);
    else console.log("This is the newest version.");
  } catch (err) {
    console.log(`Cannot check for updates: ${err.message}. Check your network connection.`);
  }
}

// The update command for this install. pkg: the folder of this package.
// The fast channel installs the CLI in ~/.catchat-desktop/npm. Its installer also updates the app, so use it, not npm.
export function updateCommand(pkg = fileURLToPath(new URL("..", import.meta.url)), platform = process.platform) {
  if (/[\\/]\.catchat-desktop[\\/]/.test(pkg)) {
    const command = platform === "win32" ? FAST_PS1 : platform === "linux" ? FAST_LINUX : FAST_SH;
    return { kind: "fast", command };
  }
  return { kind: "npm", command: INSTALL_NPM };
}

// Ask a yes or no question in the terminal. The default is no.
async function confirm(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${question} [y/N] `);
  rl.close();
  return /^y(es)?$/i.test(answer.trim());
}

export async function update() {
  const { kind, command } = updateCommand();
  if (kind === "fast") {
    // The installer replaces the CLI and the app, and Windows locks the files of a running program. So the student runs it.
    const shell = process.platform === "win32" ? "PowerShell" : "a terminal";
    console.log(`This CatChat CLI is part of the CatChat Desktop fast channel. To update both, quit CatChat Desktop, then run this in ${shell}:\n  ${command}`);
    return 0;
  }
  console.log(`npm installed CatChat CLI. To update, run: ${command}`);
  // With no terminal (a script or a pipe), only show the command.
  if (!process.stdin.isTTY || !(await confirm("Run it now?"))) return 0;
  // shell: on Windows, npm is npm.cmd.
  return spawnSync(command, { stdio: "inherit", shell: true }).status ?? 1;
}
