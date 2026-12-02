// Build the CatChat Desktop app for macOS or Windows.
//
//   npm run dist:mac    on a Mac: release/CatChat Desktop-<version>-<arch>.dmg and .zip
//   npm run dist:win    on Windows: release/CatChat Desktop Setup <version>.exe (NSIS)
//
// Build on the same system as the target. The CLI package has native parts for one system: dugite has its own git.
// Before the build, run "npm install" in the repository root and in desktop/.
//
// Steps:
//   1. tsc checks the types, then Vite builds the renderer to dist/.
//   2. The CLI package goes to .build/cli: the files that "npm pack" puts in the package, and the root node_modules.
//      after-pack.cts copies it to <resources>/cli, outside the asar file, because the app starts it with Node
//      (ELECTRON_RUN_AS_NODE) and jiti loads its TypeScript files (main.ts, ROOT).
//   3. electron-builder makes the app and the installer (the "build" key in package.json).
//
// Signing: without a certificate the app is not signed. macOS then blocks it on other computers (right-click > Open
// is necessary), and Windows SmartScreen shows a warning. To sign, set the electron-builder variables:
//   macOS: CSC_LINK, CSC_KEY_PASSWORD (a Developer ID certificate), and APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD,
//          APPLE_TEAM_ID for notarization.
//   Windows: CSC_LINK and CSC_KEY_PASSWORD, or the Azure signing settings.
// See src/md/plans/desktop-update.md.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const STAGE = join(HERE, ".build");
const target = process.argv[2];
const win = process.platform === "win32";

const fail = (msg: string): never => { console.error(`Build failed: ${msg}`); process.exit(1); };
const run = (cmd: string, args: string[], cwd: string) => execFileSync(cmd, args, { cwd, stdio: "inherit", shell: win });

if (!["mac", "win"].includes(target)) fail('give the target: "mac" or "win". Example: node build.ts mac');
if (target === "mac" && process.platform !== "darwin") fail("build the macOS app on a Mac.");
if (target === "win" && !win) fail("build the Windows app on Windows.");
if (!existsSync(join(ROOT, "node_modules", "@earendil-works", "pi-coding-agent"))) fail('the root node_modules is missing. Run "npm install" in the repository root.');
if (!existsSync(join(HERE, "node_modules", "electron-builder"))) fail('electron-builder is missing. Run "npm install" in desktop/.');

// 1. The type check, then the renderer.
run("npx", ["tsc", "-p", "."], HERE);
run("npx", ["vite", "build"], HERE);

// 2. The CLI package.
console.log("Copying the CLI package to .build/cli...");
rmSync(STAGE, { recursive: true, force: true });
mkdirSync(join(STAGE, "cli"), { recursive: true });
// "npm pack --dry-run --json" lists the package files (the "files" key in the root package.json).
const packed = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: ROOT, encoding: "utf8", shell: win }));
for (const { path } of packed[0].files as { path: string }[]) {
  mkdirSync(dirname(join(STAGE, "cli", path)), { recursive: true });
  cpSync(join(ROOT, path), join(STAGE, "cli", path));
}
// The root package has no devDependencies, so its node_modules is the production set.
// realpath: node_modules can be a link (a git worktree). verbatimSymlinks keeps the relative links in dugite git as
// links. Copies of them would add about 450 MB.
cpSync(realpathSync(join(ROOT, "node_modules")), join(STAGE, "cli", "node_modules"), { recursive: true, verbatimSymlinks: true });
// npm keeps a cache and the lock data in node_modules/.cache and .package-lock.json. The app does not need them.
for (const name of [".cache", ".package-lock.json"]) rmSync(join(STAGE, "cli", "node_modules", name), { recursive: true, force: true });
console.log(`The CLI package has ${readdirSync(join(STAGE, "cli")).join(", ")}.`);

// 3. The app and the installer.
const signed = !!(process.env.CSC_LINK || process.env.CSC_NAME);
const args = [target === "mac" ? "--mac" : "--win", "--publish", "never"];
// No certificate on a Mac: an ad-hoc signature, so the app runs on Apple silicon. It is not a Developer ID signature.
if (target === "mac" && !signed) args.push("-c.mac.identity=-", "-c.mac.hardenedRuntime=false");
run("npx", ["electron-builder", ...args], HERE);
console.log(`Done. The files are in ${join(HERE, "release")}.${signed ? "" : " The app is not signed."}`);
