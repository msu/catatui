// Sandbox: the agent can use only files in the folder where CatChat CLI started (the project folder).
// "CatChat CLI --no-sandbox" turns the sandbox off at start. "/mode" (permissions.ts) can turn it on and off.
// - READ_TOOLS and CHANGE_TOOLS (config.ts): block a path outside the project folder.
// - bash, powershell: block a command with a path outside the project folder (/x, ~, ~name, $HOME and other
//   variables, .. anywhere in a path, C:\). This check reads the command text only. It is a best-effort filter,
//   not an OS sandbox, so a command can get around it. An OS sandbox for macOS is planned.
// - uncheckable(): a command that the text check cannot judge (command substitution, eval, escape codes, inline
//   interpreter code). permissions.ts asks the student before it runs, in all modes.
// - run (run.ts): the same check on the program and each argument. There is no shell, so it is more exact.
// - git tools (gittools.ts): block a path outside the project folder. gittools.ts also refuses a repository
//   that starts outside the project folder.
// The sandbox applies in all modes.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { CHANGE_TOOLS, GIT_CHANGE_TOOLS, GIT_READ_TOOLS, GIT_REMOTE_TOOLS, READ_TOOLS, toolPaths } from "./config.ts";

const FILE_TOOLS = [...READ_TOOLS, ...CHANGE_TOOLS];
// "server" (web.ts) runs a shell command too. Its stop, logs, and list actions have no command.
const SHELL_TOOLS = ["bash", "powershell", "server"];
const GIT_TOOLS = [...GIT_READ_TOOLS, ...GIT_CHANGE_TOOLS, ...GIT_REMOTE_TOOLS];

// Paths outside the project folder that commands can use.
const ALLOWED = ["/dev/null", "/dev/stdin", "/dev/stdout", "/dev/stderr"];

// Shell variables that point outside the project folder or to an unknown folder. $OLDPWD changes with each cd.
const UNKNOWN_VARS = ["OLDPWD", "CDPATH", "DIRSTACK"];

// Interpreters that run inline code from an argument (python -c, node -e). The code can build any path.
const INLINE_CODE = /^(python[0-9.]*|py|pypy[0-9.]*|node|nodejs|deno|bun|ruby|perl|php|osascript|lua|Rscript)(\.exe)?$/i;
const INLINE_FLAGS = /^(-[a-zA-Z]*[cep]|--eval|--print|eval|run-script)$/;

// An interpreter can read code from standard input even without an inline-code flag.
export function uncheckableRunInput(program: string): string | undefined {
  return INLINE_CODE.test(program) ? `it can run ${program} code from standard input` : undefined;
}

// A command that the text check cannot judge, with the reason, or undefined. The reason is for the student.
export function uncheckable(command: string): string | undefined {
  if (/\$\(|`/.test(command)) return "it builds a part of the command when it runs ($(...) or `...`)";
  if (/(^|[\s;&|(])eval(\s|$)/.test(command)) return "it uses eval";
  if (/\$\{?IFS\b/.test(command)) return "it uses $IFS, which can split a word into a path";
  if (/\\(?:[0-7]{2,3}|x[0-9A-Fa-f]{2}|u[0-9A-Fa-f]{4})/.test(command) || /\$'/.test(command)) {
    return "it has escape codes that can hide a path";
  }
  for (const part of command.split(/[;&|()\n]+/)) {
    const words = part.trim().split(/\s+/).map(unquote);
    const program = (words[0] ?? "").split(/[\\/]/).pop() ?? "";
    if (INLINE_CODE.test(program) && words.slice(1).some((w) => INLINE_FLAGS.test(w))) return `it runs ${program} code from the command line`;
  }
  return undefined;
}

const unquote = (word: string) => word.replace(/["']/g, "");

// Put in the values of $NAME and ${NAME} from the environment. ${NAME...} with an operator (${HOME:-x}) and the
// UNKNOWN_VARS become "/" so that the check blocks them: the text check cannot know their value.
function expandVars(word: string): string {
  return word
    .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)([^}]*)\}/g, (_m, name: string, op: string) => (op || UNKNOWN_VARS.includes(name) ? "/" : (process.env[name] ?? "/")))
    .replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (m, name: string) => (UNKNOWN_VARS.includes(name) ? "/" : (process.env[name] ?? m)));
}

// One level of brace expansion: {/etc,x}/passwd gives /etc/passwd and x/passwd.
function braces(word: string): string[] {
  const m = /\{([^{}]*,[^{}]*)\}/.exec(word);
  if (!m) return [word];
  return m[1].split(",").map((alt) => word.slice(0, m.index) + alt + word.slice(m.index + m[0].length));
}

// The words of a shell command that can be paths, after quotes, \/, variables, and braces. The part after "="
// is a word too (--out=../x, X=/etc).
export function shellWords(command: string): string[] {
  const words: string[] = [];
  for (const raw of command.split(/[\s<>|;&()]+/)) {
    const word = expandVars(unquote(raw).replace(/\\\//g, "/"));
    for (const w of braces(word)) {
      words.push(w);
      if (w.includes("=")) words.push(w.slice(w.lastIndexOf("=") + 1));
    }
  }
  return words.filter((w) => w !== "");
}

// The first path in a shell command that is outside the project folder, or undefined.
// A bare "cd" and "cd -" go to the home folder or the last folder, so they count as outside.
export function shellOutside(root: string, command: string): string | undefined {
  for (const part of command.split(/[;&|()\n]+/)) {
    const words = part.trim().split(/\s+/);
    const isCd = words[0] === "cd" || words[0] === "pushd" || words[0] === "popd";
    const target = words[1];
    if (isCd && (target === undefined || target === "-" || words[0] === "popd")) return part.trim();
  }
  for (const word of shellWords(command)) {
    const isTilde = word.startsWith("~");
    if (isTilde && !(word === "~" || word.startsWith("~/"))) return word;
    const mayBePath = isTilde || word.includes("/") || word.startsWith("..") || /^[A-Za-z]:[\\/]/.test(word);
    if (mayBePath && !inside(root, word)) return word;
  }
  return undefined;
}

function expand(path: string): string {
  const p = path.replace(/^@/, "");
  if (p === "~" || p.startsWith("~/")) return homedir() + p.slice(1);
  return p.replace(/^\$\{?HOME\}?/, homedir());
}

// The real path, so a symbolic link in the project cannot point outside it.
// For a new file, use the real path of the nearest folder that exists, so a link to a folder outside is found too.
function real(path: string): string {
  if (existsSync(path)) return realpathSync(path);
  const up = dirname(path);
  return up === path ? path : join(real(up), basename(path));
}

// The path relative to the project folder, as the tools use it: without a leading "@", with ~ and $HOME expanded,
// and with real paths. permissions.ts uses it too, so the question and the tool agree on the folder.
export function projectRel(root: string, path: string): string {
  return relative(real(root), real(resolve(root, expand(path))));
}

export function inside(root: string, path: string): boolean {
  if (ALLOWED.includes(resolve(root, expand(path)))) return true;
  const rel = projectRel(root, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

let on = true;
let started = false;

export const sandboxOn = () => on;

// The footer shows "sandbox: off" only when the sandbox is off.
export function setSandbox(ctx: ExtensionContext, value: boolean) {
  on = value;
  if (ctx.hasUI) ctx.ui.setStatus("sandbox", on ? undefined : `${ctx.ui.theme.fg("dim", "sandbox:")} ${ctx.ui.theme.fg("warning", "off")}`);
}

export function registerSandbox(pi: ExtensionAPI) {
  pi.registerFlag("no-sandbox", {
    description: "Let the agent use files outside the project folder",
    type: "boolean",
    default: false,
  });

  // Read the flag at the first start only, so a new session (/new) keeps the choice from /mode.
  pi.on("session_start", async (_event, ctx) => {
    if (started) return setSandbox(ctx, on);
    started = true;
    setSandbox(ctx, !pi.getFlag("no-sandbox"));
    if (!on && ctx.hasUI) ctx.ui.notify("The sandbox is off. The agent can use files outside the project folder.", "warning");
  });

  pi.on("tool_call", async (event, ctx) => {
    if (!on) return;
    const reason = (what: string) => ({
      block: true,
      reason: `Blocked: ${what} is outside the project folder (${ctx.cwd}). Use only files in the project folder. To turn off this limit, the student must use /mode or start CatChat CLI with --no-sandbox.`,
    });

    if (FILE_TOOLS.includes(event.toolName)) {
      for (const path of toolPaths(event.toolName, event.input)) if (!inside(ctx.cwd, path)) return reason(path);
    }

    if (GIT_TOOLS.includes(event.toolName)) {
      const input = event.input as { path?: unknown; paths?: unknown; folder?: unknown };
      const paths = [input.path, input.folder, ...(Array.isArray(input.paths) ? input.paths : [])].filter((p) => typeof p === "string") as string[];
      for (const path of paths) if (!inside(ctx.cwd, path)) return reason(path);
    }

    if (event.toolName === "run") {
      const args = Array.isArray(event.input.args) ? event.input.args.map(String) : [];
      // Each word that can be a path, also after "=" (for example --out=../x). A URL resolves inside, so it passes.
      for (const word of [String(event.input.program ?? ""), ...args]) {
        for (const path of [word, word.slice(word.indexOf("=") + 1)]) {
          if (/[\\/]|^~|^\.\.|^\$\{?HOME/.test(path) && !inside(ctx.cwd, path)) return reason(path);
        }
      }
    }

    if (SHELL_TOOLS.includes(event.toolName)) {
      const path = shellOutside(ctx.cwd, String(event.input.command ?? ""));
      if (path !== undefined) return reason(path);
    }
  });
}
