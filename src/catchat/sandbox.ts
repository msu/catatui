// Sandbox: the agent can use only files in the folder where CatChat CLI started (the project folder).
// "CatChat CLI --no-sandbox" turns the sandbox off at start. "/mode" (permissions.ts) can turn it on and off.
// - READ_TOOLS and CHANGE_TOOLS (config.ts): block a path outside the project folder.
// - bash, powershell: block a command with a path outside the project folder (/x, ~, $HOME, .., C:\).
//   This check reads the command text only. It is not an OS sandbox, so a command can get around it.
// - run (run.ts): the same check on the program and each argument. There is no shell, so it is more exact.
// - git tools (gittools.ts): block a path outside the project folder. gittools.ts also refuses a repository
//   that starts outside the project folder.
// The sandbox applies in all modes, also in yolo.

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

// A path in a command: it starts after a space, quote, "=", or a shell operator.
const SHELL_PATH = /(?:^|[\s='"<>|;&(])((?:\/|~|\$HOME|\$\{HOME\}|\.\.|[A-Za-z]:[\\/])[^\s'"<>|;&()]*)/g;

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

export function inside(root: string, path: string): boolean {
  const full = resolve(root, expand(path));
  if (ALLOWED.includes(full)) return true;
  const rel = relative(real(root), real(full));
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
      const command = String(event.input.command ?? "");
      for (const [, path] of command.matchAll(SHELL_PATH)) {
        if (!inside(ctx.cwd, path)) return reason(path);
      }
    }
  });
}
