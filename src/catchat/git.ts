// Run git safely. CatChat CLI and the desktop app use the git that comes with the dugite npm package, so the student
// does not need to install git. The git tools (gittools.ts) and the desktop app (file tree, diff) use this file.
// This file does not import pi, so the desktop app can load it without loading pi.
//
// Safety: a project can come from anywhere (for example a zip file with a .git folder in it). git can start
// other programs from hooks and from some settings. So each git command:
// - turns off hooks, fsmonitor, the pager, signing, external diff programs, and SSH;
// - uses only the CatChat Desktop GitHub token (github.ts) for credentials, never the student's other credentials;
// - changes git@github.com: URLs to https://github.com/, so a repository cloned with SSH works with the token.
// A repository with settings that can start a program (repoRisk) is refused, also for a nested repository.

import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import dugite from "dugite";

const MAX_BUFFER = 20_000_000;
const TIMEOUT_MS = 10_000;

// A folder with no hooks. git does not need it to exist.
const NO_HOOKS = join(tmpdir(), "catchat-no-hooks");

// The credential helper: git runs it with sh. It answers only "get", with the token from the environment.
const HELPER = `!f() { test "$1" = get || exit 0; echo "username=$CATCHAT_GITHUB_USER"; echo "password=$CATCHAT_GITHUB_TOKEN"; }; f`;

// Settings for each command. "-c key=value" wins over the repository and the student's settings.
function safeConfig(token?: string): string[] {
  const config = [
    `core.hooksPath=${NO_HOOKS}`,
    "core.fsmonitor=false",
    "core.pager=cat",
    "core.askPass=",
    "diff.external=",
    "commit.gpgSign=false",
    "tag.gpgSign=false",
    "protocol.ssh.allow=never",
    "protocol.ext.allow=never",
    "url.https://github.com/.insteadOf=git@github.com:",
    "url.https://github.com/.insteadOf=ssh://git@github.com/",
    // An empty value removes the helpers from the other settings (for example the student's keychain).
    "credential.helper=",
    // status, diff, and commit do not go into nested repositories (submodules). repoRisk also checks their settings.
    "diff.ignoreSubmodules=all",
  ];
  if (token) config.push(`credential.https://github.com.helper=${HELPER}`);
  return config.flatMap((c) => ["-c", c]);
}

// Repository settings that can start a program or read other files. git reads the repository's own settings, so a
// downloaded project can have them. hooksPath and fsmonitor are also turned off above. core.worktree can point git
// at a folder outside the project, so a commit can copy those files into .git.
const RISKY_KEY = /^(core\.(fsmonitor|sshcommand|editor|pager|askpass|hookspath|gitproxy|alternaterefscommand|worktree)|include\.|includeif\.|filter\..+\.(clean|smudge|process)|diff\..+\.(textconv|command)|merge\..+\.driver|credential\.|gpg\.|sequence\.editor|uploadpack\.|receive\.|remote\..+\.(uploadpack|receivepack|vcs|proxy)|http\.|ssh\.|protocol\.)/i;

function env(token?: string, user?: string): NodeJS.ProcessEnv {
  return dugite.setupEnvironment({
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_MERGE_AUTOEDIT: "no",
    CATCHAT_GITHUB_TOKEN: token ?? "",
    CATCHAT_GITHUB_USER: user || "catchat-desktop",
  }).env as NodeJS.ProcessEnv;
}

const gitBinary = () => dugite.resolveGitBinary();

// A git command that starts no other program. Throws if git fails.
const plain = (cwd: string, args: string[]) =>
  execFileSync(gitBinary(), args, { cwd, env: env(), encoding: "utf8", maxBuffer: MAX_BUFFER, timeout: TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"] });

// The repository settings: .git/config ("local") and .git/config.worktree ("worktree"). Not the student's own
// settings ("global", "system"). include files are not read: include.* is a risky key.
function riskyKeys(cwd: string): string[] {
  const keys = plain(cwd, ["config", "--list", "--show-scope", "--name-only"]).split("\n")
    .map((l) => l.split("\t")).filter(([scope]) => scope === "local" || scope === "worktree").map(([, k]) => k?.trim() ?? "");
  return keys.filter((k) => RISKY_KEY.test(k));
}

// Nested repositories (submodules) in the index. git status and git add go into them and use their settings.
const MAX_NESTED = 50;
function nestedRepos(top: string): string[] {
  return plain(top, ["ls-files", "--stage", "-z"]).split("\0")
    .filter((e) => e.startsWith("160000 ")).map((e) => join(top, e.slice(e.indexOf("\t") + 1)))
    .filter((p) => existsSync(join(p, ".git")));
}

// The risky settings of the repository in cwd and of its nested repositories. Empty: no risk, or no repository.
// If the check fails (for example a broken or very large config), the repository is refused.
export function repoRisk(cwd: string, depth = 0): string[] {
  let top: string;
  try {
    top = plain(cwd, ["rev-parse", "--show-toplevel"]).trim();
  } catch (e) {
    const err = String((e as { stderr?: unknown }).stderr ?? "");
    if (/not a git repository/i.test(err)) return [];
    // In the .git folder there is no work tree. Check the settings only.
    if (/must be run in a work tree/i.test(err)) top = "";
    else return ["(git could not read the settings)"];
  }
  try {
    const risk = new Set(riskyKeys(cwd));
    if (risk.size) return [...risk];
    if (top) {
      const nested = nestedRepos(top);
      if (nested.length > MAX_NESTED || (nested.length && depth >= 3)) return ["(too many nested repositories)"];
      for (const sub of nested) for (const k of repoRisk(sub, depth + 1)) risk.add(`${relative(top, sub)}: ${k}`);
    }
    return [...risk];
  } catch {
    return ["(git could not read the settings)"];
  }
}

export class GitRefused extends Error {}

const riskMessage = (keys: string[]) =>
  `CatChat Desktop does not run git in this repository, because its settings (.git/config) can start other programs or read files outside the project: ${keys.join(", ")}. ` +
  "Remove these settings, or use git outside CatChat Desktop.";

// For the desktop app: the output, or undefined if git failed or the repository is risky. Like execFileSync.
export function gitSync(cwd: string, args: string[], opts: { buffer?: boolean } = {}): string | Buffer | undefined {
  if (repoRisk(cwd).length) return undefined;
  try {
    return execFileSync(gitBinary(), [...safeConfig(), ...args], {
      cwd, env: env(), maxBuffer: MAX_BUFFER, timeout: TIMEOUT_MS, stdio: ["ignore", "pipe", "ignore"],
      ...(opts.buffer ? {} : { encoding: "utf8" as const }),
    });
  } catch {
    return undefined;
  }
}

export type GitResult = { code: number; stdout: string; stderr: string };

// For the git tools. Throws GitRefused for a risky repository. A failed command gives its code and output.
// input: text for git's stdin. stdin is always closed, so git never waits for input.
// onStderr: each piece of git's stderr as it comes (for example "Receiving objects:  45%" from clone --progress).
export function git(cwd: string, args: string[], opts: { token?: string; user?: string; signal?: AbortSignal; timeout?: number; input?: string; onStderr?: (text: string) => void } = {}): Promise<GitResult> {
  const risk = repoRisk(cwd);
  if (risk.length) return Promise.reject(new GitRefused(riskMessage(risk)));
  return new Promise((done) => {
    const child = execFile(gitBinary(), [...safeConfig(opts.token), ...args], {
      cwd, env: env(opts.token, opts.user), maxBuffer: MAX_BUFFER, timeout: opts.timeout ?? 120_000, signal: opts.signal, encoding: "utf8",
    }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1) : 0;
      done({ code, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") || (err && !stderr ? err.message : "") });
    });
    if (opts.onStderr) child.stderr?.on("data", (d) => opts.onStderr!(String(d)));
    // If git exits before it reads stdin, the write fails with EPIPE. Without a handler, Node throws and CatChat CLI stops.
    // Ignore the error: git gives its result with the exit code and the output.
    child.stdin?.on("error", () => {});
    child.stdin?.end(opts.input ?? "");
  });
}
