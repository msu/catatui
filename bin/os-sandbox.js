// The macOS OS sandbox for the agent: /usr/bin/sandbox-exec with the profile bin/catchat.sb.
// The agent and all its children can write only in the project, ~/.catchat, and the temp folder.
// bin/catchat.js (terminal) and desktop/main.ts (spawnEntry) both use it. See src/md/features/sandbox.md.
// Plain JavaScript, so both can import it.
//
// CATCHAT_OS_SANDBOX in the agent environment:
//   "on"      the agent runs in the sandbox
//   "off"     the teacher or student turned it off (desktop setting, --no-sandbox, or CATCHAT_OS_SANDBOX=off)
//   "failed"  sandbox-exec did not start; CATCHAT_OS_SANDBOX_ERROR has the reason (os-sandbox.ts shows a warning)

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

// Only this path, never PATH: a program named sandbox-exec in PATH must not replace it.
export const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
export const PROFILE = fileURLToPath(new URL("catchat.sb", import.meta.url));

// The folder with the CatChat CLI package and its node_modules (read only in the sandbox). npm can put pi
// next to the package (hoisted), so it is the folder above the node_modules folder that has pi, if the package is in it.
export function appFolder() {
  const pkg = fileURLToPath(new URL("..", import.meta.url)).replace(/[/\\]$/, "");
  const pi = fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"));
  const nm = pi.lastIndexOf(`${sep}node_modules${sep}`);
  return nm >= 0 && pkg.startsWith(pi.slice(0, nm)) ? pi.slice(0, nm) : pkg;
}

// True if the project is the home folder, a folder above it, or a root (/ or C:\). There the agent can change
// shell start files and login items, also in the OS sandbox. bin/catchat.js does not start there (the human, 2026-12-14).
export function unsafeProject(project, home = homedir()) {
  const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  const p = real(project);
  if (dirname(p) === p) return true;
  const rel = relative(p, real(home));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

// The sandbox works only on macOS.
export const osSandboxSupported = () => process.platform === "darwin";

// The sandbox-exec arguments before the command. All paths are real paths, because the sandbox checks real paths.
// project: the project folder. catchat: ~/.catchat. app: the app folder (read only). node: the Node.js folder (read only).
export function sandboxArgs({ project, catchat, app, node = app, profile = PROFILE, home = homedir(), tmp = tmpdir() }) {
  mkdirSync(catchat, { recursive: true });
  const real = (p) => realpathSync(p);
  return [
    "-f", profile,
    "-D", `PROJECT=${real(project)}`,
    "-D", `CATCHAT=${real(catchat)}`,
    "-D", `TMP=${real(tmp)}`,
    "-D", `APP=${real(app)}`,
    "-D", `NODE=${real(node)}`,
    "-D", `HOME=${real(home)}`,
  ];
}

// The environment for the agent in the sandbox: npm and pip keep their caches in ~/.catchat, because ~/.npm and
// ~/Library/Caches are outside the sandbox.
export function sandboxEnv(catchat) {
  return {
    CATCHAT_OS_SANDBOX: "on",
    npm_config_cache: join(catchat, "cache", "npm"),
    PIP_CACHE_DIR: join(catchat, "cache", "pip"),
  };
}

// Start /usr/bin/true in the sandbox. Returns undefined if it works, else the reason (a missing sandbox-exec, a profile error).
export function sandboxCheck(args) {
  if (!existsSync(SANDBOX_EXEC)) return `${SANDBOX_EXEC} is not on this Mac`;
  let r;
  try { r = spawnSync(SANDBOX_EXEC, [...args, "/usr/bin/true"], { encoding: "utf8", timeout: 10_000 }); } catch (e) { return e.message; }
  if (r.error) return r.error.message;
  if (r.status !== 0) return (r.stderr || `exit code ${r.status}`).trim().split("\n")[0];
  return undefined;
}

// The command for the agent: [program, args, env]. If the sandbox does not start, the agent starts without it
// (the user's decision, 2026-12-02), and env has CATCHAT_OS_SANDBOX=failed for the warning.
export function agentCommand(program, programArgs, opts) {
  let args;
  try { args = sandboxArgs(opts); } catch (e) { return [program, programArgs, failed(e.message)]; }
  const error = sandboxCheck(args);
  if (error) return [program, programArgs, failed(error)];
  return [SANDBOX_EXEC, [...args, program, ...programArgs], sandboxEnv(opts.catchat)];
}
const failed = (error) => ({ CATCHAT_OS_SANDBOX: "failed", CATCHAT_OS_SANDBOX_ERROR: error });
