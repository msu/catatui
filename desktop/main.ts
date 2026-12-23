// CatChat Desktop: Electron main process.
// - Starts CatChat CLI in pi RPC mode as a child process, with Electron's own Node (ELECTRON_RUN_AS_NODE).
// - Does the CatChat sign-in itself, because RPC mode has no /login. It uses the same code as the CLI
//   (src/catchat/auth.ts and store.ts), loaded with jiti.
// The renderer talks to this file through preload.cjs. See ../src/md/features/desktop.md.

import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, protocol, screen, session, shell, type MenuItemConstructorOptions } from "electron";
import { randomUUID } from "node:crypto";
import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams, type SpawnOptions } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { isWithin, previewFileResponse, readSessionFile, realFolder, replaceSessionFile, sameDirectory } from "./project-files.ts";
import { REMOVED, redactSession, type RedactTarget } from "./redact.ts";
import { detectWebApp, isLocalUrl } from "./webapp.ts";

import { UPDATE_FEED_URL, UPDATE_PUBLIC_KEY } from "./update-config.ts";
import { checkDesktopUpdate, updateOffer, type VerifiedUpdate } from "./update.ts";
import { checkFastUpdate, fastInstall, fastUpdateLogFolder, FAST_UPDATE_SITE, startFastInstaller, type FastRelease } from "./fast-update.ts";

// ---- types ----
// A pi RPC record (pi docs/rpc.md): an event, a response, or an extension_ui_request. main.ts reads only some fields.
interface RpcRecord { type: string; id?: string; [field: string]: any }
// The answer to a command. data depends on the command.
interface RpcResponse { type: "response"; success: boolean; error?: string; data?: any }
// The renderer state for the application menu ("menu-state"). The options (ta, sandbox, ste) are booleans.
interface MenuState {
  mode?: string; busy?: boolean; queued?: boolean; chat?: boolean; tree?: boolean; webApp?: unknown; canUndo?: boolean;
  thinkingLevels?: string[]; thinking?: string; [option: string]: unknown;
}
// The data of an open feedback form. Only the ticked parts go out (feedback-send).
interface FeedbackDraft { kind: "error" | "feedback"; conversation: string; screenshot?: string; netid?: string; model?: string; error?: string; requestLog?: string; samples?: string }
// The context of a window. A folder is open in one window only.
interface WindowCtx {
  win: BrowserWindow;
  project: string;
  child: ChildProcessWithoutNullStreams | undefined; // its CatChat CLI process
  changed: Map<string, Buffer | null>; // the files the agent changed: full path -> the file before (null: no file)
  modeRestored: boolean;
  menuState: MenuState | undefined;
  openSession: string | undefined; // a session to open after the start
  preview?: { project: string; root: string; origin: string; partition: string };
  lastCrash?: string;
  feedback?: FeedbackDraft;
}
// A window in state.json: the folder, the place, and the size.
interface SavedWindow { project?: string; x: number; y: number; width: number; height: number; maximized?: boolean }
// state.json in the app data folder.
interface AppState {
  lastProject?: string;
  lastKind?: string;
  agentMode?: { mode?: string; ta?: boolean; thinking?: string };
  windows?: SavedWindow[];
  window?: SavedWindow;
  // false: the teacher turned off the macOS OS sandbox. Here, not in ~/.catchat, because the agent can write ~/.catchat.
  osSandbox?: boolean;
}
// A session from pi SessionManager.list and listAll: the fields that main.ts reads.
interface SessionInfo { path: string; cwd: string; name?: string; firstMessage?: string; allMessagesText?: string; modified: Date | string; messageCount: number }
// The options of the right-click menu of the tree (fileMenu in preload.cjs).
// x, y: the place of the menu in CSS pixels, for a menu from the keyboard (Shift+F10). Else the menu opens at the mouse.
interface FileMenuOptions { folder?: boolean; onlyNew?: boolean; canAudit?: boolean; canLaunch?: boolean; canDiff?: boolean; canRollback?: boolean; git?: boolean; hasChanges?: boolean; x?: number; y?: number }
// A kind of "New" in the tree menu (NEW_KINDS in newfile.ts). undefined is a separator.
interface NewKind { kind: string; label: string }
// A recent project for the project lists and File > Open Recent Project.
interface RecentProject { path: string; display: string; name: string; modified: number; sessions: number }

const HERE = dirname(fileURLToPath(import.meta.url));
// The CatChat CLI package: bin/catchat.js, src/catchat, and node_modules (pi, jiti, dugite).
// - The old installers (docs/catai/install.ps1, install.sh) write root.json with the installed package.
// - A packaged app (build.ts) has the package in its resources folder: <resources>/cli.
// - In development it is the repository.
const installMetadata = (() => {
  try { return JSON.parse(readFileSync(join(HERE, "root.json"), "utf8")); }
  catch { return undefined; }
})();
const ROOT = typeof installMetadata?.root === "string" && installMetadata.root
  ? installMetadata.root : app.isPackaged ? join(process.resourcesPath, "cli") : join(HERE, "..");
const fastChannel = installMetadata?.channel === "fast";
const fastInstallation = fastInstall(installMetadata);
const checkUpdates = fastChannel ? !!fastInstallation : !!(UPDATE_FEED_URL && UPDATE_PUBLIC_KEY);
// The CatChat CLI program.
const CATCHAT_BIN = join(ROOT, "bin", "catchat.js");

// The first start after catai: copy ~/.catatui and rename Documents/catai (bin/migrate.js). Before the env is set.
if (!process.env.PI_CODING_AGENT_DIR) {
  try {
    const { migrate } = await import(pathToFileURL(join(ROOT, "bin", "migrate.js")).href);
    for (const line of migrate()) console.log(`CatChat Desktop: ${line}`);
  } catch (e) { console.error(`CatChat Desktop could not move the old catai files: ${(e as Error).message}`); }
}
// The same folder as bin/catchat.js. Set it before store.ts reads it.
process.env.PI_CODING_AGENT_DIR ??= join(homedir(), ".catchat");
// The macOS OS sandbox for the agent (bin/os-sandbox.js, bin/catchat.sb).
const osSandbox = await import(pathToFileURL(join(ROOT, "bin", "os-sandbox.js")).href);
// A CatChat key from before the MindRouter switch (bin/old-key.js).
const oldKey = await import(pathToFileURL(join(ROOT, "bin", "old-key.js")).href);

// Load the TypeScript sign-in code from the CLI.
// jiti comes with pi, so npm can put it in different folders: in CatChat CLI, in pi, or next to CatChat CLI.
const JITI = [
  join(ROOT, "node_modules", "jiti"),
  join(ROOT, "node_modules", "@earendil-works", "pi-coding-agent", "node_modules", "jiti"),
  join(ROOT, "..", "jiti"),
].map((dir) => join(dir, "lib", "jiti.mjs")).find((file) => existsSync(file));
if (!JITI) throw new Error(`CatChat Desktop cannot find jiti in the CatChat CLI package (${ROOT}). Install CatChat Desktop again.`);
const { createJiti } = await import(pathToFileURL(JITI).href);
const jiti = createJiti(import.meta.url);
const auth = await jiti.import(join(ROOT, "src", "catchat", "auth.ts"));
const store = await jiti.import(join(ROOT, "src", "catchat", "store.ts"));
const { CHANGE_TOOLS, CATCHAT_API, DEVICE_LINK_APPS, KEY_HELP, MAIN_MODELS, MINDROUTER_SWITCH, deviceLinkApi, keyPage, pickModelId, ssoOn, toolPaths } = await jiti.import(join(ROOT, "src", "catchat", "config.ts"));
// git from the dugite package (git.ts), with the safety settings. The student does not need to install git.
const { gitSync, git: gitAsync } = await jiti.import(join(ROOT, "src", "catchat", "git.ts"));
// The CatChat Desktop GitHub sign-in (a pasted token) for the git tools.
const github = await jiti.import(join(ROOT, "src", "catchat", "github.ts"));
// The mock class data (classes.ts), for the Classes panels.
const classesData = await jiti.import(join(ROOT, "src", "catchat", "classes.ts"));
// The feedback client (feedback.ts), for Help > Send Feedback and Report this error.
const feedback = await jiti.import(join(ROOT, "src", "catchat", "feedback.ts"));
const diag = await jiti.import(join(ROOT, "src", "catchat", "diag.ts"));

// pi itself, for the session lists. Load it only when the app needs it, because it is large.
let piModule: any;
const pi = async (): Promise<any> => (piModule ??= await import(pathToFileURL(join(ROOT, "node_modules", "@earendil-works", "pi-coding-agent", "dist", "index.js")).href));

const isFolder = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };

// Chats: each chat has its own folder under Documents/CatChat/Chats. The student does not see these folders.
// A chat is a project in a hidden folder: the same tools, but the app shows no file tree.
const canonicalHome = realFolder(homedir()) ?? homedir();
const CHATS_ROOT = join(canonicalHome, "Documents", "CatChat", "Chats");
function inside(root: string, path: string) {
  if (!path || resolve(path) !== path || !isWithin(root, path)) return false;
  try {
    return realpathSync.native(path) === path;
  } catch { return false; }
}
const isPlainChat = (p: string) => inside(CHATS_ROOT, p);
// Advising: one folder for all advising sessions. CatChat CLI starts there with the advisor prompt and tools (advising.ts).
const ADVISING_ROOT = join(canonicalHome, "Documents", "CatChat", "Advising");
const isAdvising = (p: string) => inside(ADVISING_ROOT, p);
// Classes: the overview session is the Classes folder. Each class chat is a folder in it, for example "CSCI 305".
const CLASSES_ROOT = join(canonicalHome, "Documents", "CatChat", "Classes");
const isClasses = (p: string) => inside(CLASSES_ROOT, p);
// A chat, an advising session, and a class session have no file tree and no path row. Projects are all other folders.
const isChat = (p: string) => isPlainChat(p) || isAdvising(p) || isClasses(p);
// Advising and Classes have mock data for a demo. The app shows them only with "--demo-mode" on the command line.
const DEMO = process.argv.includes("--demo-mode");
const isDemoArea = (p: string) => isAdvising(p) || isClasses(p);
// The mock student profile (account menu) for the demo.
const profileData = await jiti.import(join(ROOT, "src", "catchat", "profile.ts"));
const settings = await jiti.import(join(ROOT, "src", "catchat", "settings.ts"));
const suggestion = await jiti.import(join(ROOT, "src", "catchat", "suggest.ts"));
const idleCompact = await jiti.import(join(ROOT, "src", "catchat", "idle-compact.ts"));
// The grid of an .xlsx file in the side panel (excelGrid). exceljs loads only when the student opens a workbook.
const excel = await jiti.import(join(ROOT, "src", "catchat", "excel.ts"));
// The "New" submenu of the tree: the kinds of files and their start content (newfile.ts).
const newfile = await jiti.import(join(ROOT, "src", "catchat", "newfile.ts"));
const kindOf = (p: string) => (isAdvising(p) ? "advising" : p === CLASSES_ROOT ? "classes" : isClasses(p) ? "class" : isPlainChat(p) ? "chat" : "project");

// A folder for a new chat. If the newest chat folder is empty and has no chat yet, use it again,
// so that each launch does not leave an empty folder. A folder that is open in a window is not used again.
async function newChatFolder(): Promise<string> {
  mkdirSync(CHATS_ROOT, { recursive: true });
  const folders = readdirSync(CHATS_ROOT, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  const newest = folders.at(-1);
  const newestFolder = newest && realFolder(join(CHATS_ROOT, newest));
  if (newestFolder && !windowFor(newestFolder)) {
    const path = newestFolder;
    const { SessionManager } = await pi();
    if (readdirSync(path).length === 0 && ((await SessionManager.list(path)) as SessionInfo[]).length === 0) return path;
  }
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  let name = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`;
  while (existsSync(join(CHATS_ROOT, name))) name += "+";
  const path = join(CHATS_ROOT, name);
  mkdirSync(path);
  return realpathSync.native(path);
}

// ---- windows ----
// Each window shows one chat, project, or advising session. Each window has a context:
// { win, project, child (its CatChat CLI process), changed (the files the agent changed), modeRestored, menuState,
//   openSession (a session to open after the start) }. A folder is open in one window only.
const windows = new Map<number, WindowCtx>();
const ctxOf = (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => windows.get(e.sender.id);
const windowFor = (folder: string) => [...windows.values()].find((c) => c.project === folder);
// snapshotWin: in a snapshot test the windows are hidden, so no window has focus. The menu goes to the snapshot window.
let snapshotWin: BrowserWindow | undefined;
// No window: windows.get(undefined) gives undefined, then the last window.
const focusedCtx = (): WindowCtx | undefined => windows.get((BrowserWindow.getFocusedWindow() ?? (snapshotWin?.isDestroyed() ? undefined : snapshotWin))?.webContents.id as number) ?? [...windows.values()].at(-1);
const titleFor = (p: string) => (isAdvising(p) ? "CatChat - Advising" : p === CLASSES_ROOT ? "CatChat - Classes" : isClasses(p) ? `CatChat - ${basename(p)}` : isChat(p) ? "CatChat - Chat" : p ? `CatChat - ${basename(p)}` : "CatChat Desktop");
let nextId = 1;
const pending = new Map<string, (r: RpcResponse) => void>();
let signIn: AbortController | undefined;

const toRenderer = (c: WindowCtx | undefined, channel: string, data?: unknown) => { if (c?.win && !c.win.isDestroyed()) c.win.webContents.send(channel, data); };
const toAll = (channel: string, data?: unknown) => { for (const c of windows.values()) toRenderer(c, channel, data); };

// Desktop update checks are app-wide, independent of the agent and its projects.
const DAY = 24 * 60 * 60_000;
let verifiedUpdate: VerifiedUpdate | undefined;
let fastRelease: FastRelease | undefined;
let fastInstalling = false;

function desktopUpdateOffer() {
  if (!fastChannel) return updateOffer(verifiedUpdate);
  return fastRelease ? { id: fastRelease.commit, version: fastRelease.date, label: "Update", channel: "fast" as const } : undefined;
}
let pendingUpdateCheck: Promise<boolean> | undefined;

function checkForDesktopUpdate(): Promise<boolean> {
  if (pendingUpdateCheck) return pendingUpdateCheck;
  pendingUpdateCheck = (async () => {
    try {
      if (fastChannel) {
        fastRelease = fastInstallation && await checkFastUpdate(fastInstallation);
      } else {
        verifiedUpdate = await checkDesktopUpdate(
          UPDATE_FEED_URL, UPDATE_PUBLIC_KEY, app.getVersion(), `${process.platform}-${process.arch}`,
        );
      }
      return true;
    } catch (error) {
      verifiedUpdate = undefined;
      console.error("CatChat Desktop update check failed", error instanceof Error ? error.message : error);
      return false;
    } finally {
      toAll("desktop-update", desktopUpdateOffer());
      pendingUpdateCheck = undefined;
    }
  })();
  return pendingUpdateCheck;
}

async function openDesktopUpdate(id: string) {
  const url = fastChannel
    ? fastRelease?.commit === id && new URL("update.html", FAST_UPDATE_SITE).href
    : verifiedUpdate?.version === id && verifiedUpdate.url;
  if (!url) return false;
  try {
    await shell.openExternal(url);
    return true;
  } catch (error) {
    console.error("CatChat Desktop could not open the update in the browser", error);
    return false;
  }
}

async function installFastUpdate(id: string): Promise<{ error?: string }> {
  if (!fastChannel || !fastRelease || fastRelease.commit !== id) return { error: "Check for the latest update again." };
  if (fastInstalling) return { error: "CatChat Desktop is already preparing an update." };
  const busy = "Finish the answer and queued messages before updating.";
  const allWindows = [...windows.values()];
  if (allWindows.some((c) => c.menuState?.busy || c.menuState?.queued)) return { error: busy };

  fastInstalling = true;
  let launched = false;
  const timeout = new AbortController();
  try {
    // Ask the agent as well. Its state can change before the renderer updates the menu.
    const states = await Promise.race([
      Promise.all(allWindows.filter((c) => c.child).map((c) => command(c, { type: "get_state" }))),
      sleep(2_000, undefined, { signal: timeout.signal }).catch(() => undefined),
    ]);
    if (!states || states.some((state) => !state.success || state.data?.isStreaming || state.data?.pendingMessageCount > 0)) {
      return { error: busy };
    }

    const logs = fastUpdateLogFolder(app.getPath("userData"));
    launched = await startFastInstaller(realpathSync(HERE), id, logs);
    if (!launched) {
      return await openDesktopUpdate(id) ? {} : { error: "CatChat Desktop could not open the installer instructions." };
    }
    app.quit();
    return {};
  } catch (error) {
    console.error("CatChat Desktop could not start the fast-channel installer", error);
    return await openDesktopUpdate(id) ? {} : { error: "CatChat Desktop could not start the update or open the installer instructions." };
  } finally {
    timeout.abort();
    if (!launched) fastInstalling = false;
  }
}

async function showDesktopUpdate() {
  const ok = await checkForDesktopUpdate();
  const available = desktopUpdateOffer();
  const options: Electron.MessageBoxOptions = {
    type: "info",
    message: available ? (fastChannel ? `Update ready - ${available.version}` : `CatChat Desktop ${available.version} is available.`)
      : ok ? "CatChat Desktop is up to date." : "CatChat Desktop could not verify an update. Try again later.",
    buttons: available ? [available.label, "Later"] : ["OK"],
    cancelId: available ? 1 : 0,
  };
  const win = BrowserWindow.getFocusedWindow();
  const answer = await (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
  if (!available || answer.response !== 0) return;
  if ("id" in available) {
    const result = await installFastUpdate(available.id);
    if (result.error) await dialog.showMessageBox({ type: "info", message: result.error });
  } else await openDesktopUpdate(available.version);
}

ipcMain.handle("get-desktop-update", (event) => ctxOf(event) && desktopUpdateOffer());
ipcMain.handle("open-desktop-update", (event, id: string) => ctxOf(event) && !fastChannel ? openDesktopUpdate(id) : false);
ipcMain.handle("install-fast-update", (event, id: string) =>
  ctxOf(event) ? installFastUpdate(id) : { error: "Open CatChat Desktop to start the update." });

// ---- changed files ----

// The files that the agent changed in this chat: full path -> the file before the first change (null: no file).
// The Files panel compares this with the file now. So an /undo or a change by the student shows correctly.
// Each window context has its own map: full path -> Buffer | null.
const MAX_DIFF_BYTES = 300_000;

const readOrNull = (p: string) => { try { return readFileSync(p); } catch { return null; } };

// Called for each RPC event. Keep the file before the first change by a file tool (CHANGE_TOOLS in config.ts).
function trackFiles(c: WindowCtx, rec: RpcRecord) {
  if (rec.type !== "tool_execution_start" || !CHANGE_TOOLS.includes(rec.toolName)) return;
  if (!c.project) return;
  for (const path of toolPaths(rec.toolName, rec.args ?? {})) {
    const full = resolve(c.project, path.replace(/^@/, ""));
    // Only files. A folder (mkdir, or move of a folder) has no diff.
    if (!c.changed.has(full) && !(existsSync(full) && statSync(full).isDirectory())) c.changed.set(full, readOrNull(full));
  }
}

// A text file has no zero bytes in its first 8 KB. Excel and Word files are zip files, so they are binary.
const isBinary = (b: Buffer | null | undefined) => !!b && b.subarray(0, 8192).includes(0);

// ---- file tree ----

const MAX_TREE_FILES = 5000;
// Folders that the tree does not show when the project is not a git repository.
const SKIP = new Set([".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build", ".next", ".cache", "target", ".idea", ".DS_Store"]);

// Run git in the project (git.ts). Returns undefined if the folder is not a repository, git fails, or the repository settings can start programs.
function git(c: { project: string }, args: string[]): string | undefined {
  try {
    return gitSync(c.project, args);
  } catch {
    return undefined;
  }
}

// All files in the project. In a git repository, git gives the list, so .gitignore applies.
// Empty folders, so a new folder ("New > Folder") shows in the tree. Not in hidden or skipped folders. At most 200.
function listEmptyDirs(project: string) {
  const out: string[] = [];
  const walk = (dir: string) => {
    let entries;
    try { entries = readdirSync(join(project, dir), { withFileTypes: true }); } catch { return; }
    const visible = entries.filter((e) => !e.name.startsWith(".") && !SKIP.has(e.name));
    if (dir && visible.length === 0) out.push(dir);
    for (const e of visible) if (e.isDirectory() && out.length < 200) walk(dir ? `${dir}/${e.name}` : e.name);
  };
  walk("");
  return out;
}

function listFiles(c: WindowCtx): string[] {
  const project = c.project;
  const fromGit = git(c, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"]);
  if (fromGit !== undefined) return fromGit.split("\0").filter(Boolean).filter((p) => existsSync(join(project, p))).slice(0, MAX_TREE_FILES);
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(join(project, dir), { withFileTypes: true })) {
      if (out.length >= MAX_TREE_FILES || SKIP.has(e.name)) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) walk(rel);
      else if (e.isFile()) out.push(rel);
    }
  };
  try { walk(""); } catch { /* the folder cannot be read */ }
  return out;
}

// git status for each changed file: "M" (modified), "A" (added), "D" (deleted), "?" (new, not in git), "R" (renamed).
function gitStatus(c: WindowCtx): Record<string, string> | undefined {
  const out = git(c, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  if (out === undefined) return undefined;
  const status: Record<string, string> = {};
  const parts = out.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i];
    if (rec.length < 4) continue;
    const xy = rec.slice(0, 2);
    const path = rec.slice(3);
    if (xy[0] === "R" || xy[0] === "C") i++; // the next part is the old name
    status[path] = xy === "??" ? "?" : (xy[1] !== " " ? xy[1] : xy[0]);
  }
  return status;
}

// The tree: all files, the git status, and the files that the agent changed in this chat.
ipcMain.handle("file-tree", (e) => {
  const c = ctxOf(e);
  const project = c?.project;
  if (!project) return { files: [], git: false, status: {}, agent: [] };
  const status = gitStatus(c);
  const agent = [...c.changed.keys()].map((full) => relative(project, full)).filter((r) => !r.startsWith("..") && !isAbsolute(r));
  const files = new Set(listFiles(c));
  // Deleted files are not on disk, but the tree shows them with their status.
  for (const [p, s] of Object.entries(status ?? {})) if (s === "D") files.add(p);
  // The web app in the project, for the Preview button (webapp.ts). undefined: no Preview button.
  const webApp = detectWebApp((rel) => readOrNull(join(project, rel))?.toString("utf8"), [...files]);
  return { files: [...files].sort(), emptyDirs: listEmptyDirs(project), git: status !== undefined, status: status ?? {}, agent, webApp };
});

// One file for the viewer: the text before and after. "Before" is the last git commit (HEAD) for a file in git,
// or the copy before the agent's first change in this chat. If nothing changed, before and after are the same.
ipcMain.handle("file-view", (e, path: string) => {
  const c = ctxOf(e);
  const project = c?.project;
  if (!project) return { error: "No project is open." };
  const full = resolve(project, path);
  const rel = relative(project, full);
  if (!project || rel.startsWith("..") || isAbsolute(rel)) return { error: "The file is not in the project." };
  const after = readOrNull(full);
  let before: Buffer | null = after;
  let base = "";
  const inHead = git(c, ["cat-file", "-e", `HEAD:${rel}`]) !== undefined;
  if (inHead) {
    const head = execGitBuffer(c, ["show", `HEAD:${rel}`]);
    if (head) { before = head; base = "last commit"; }
  } else if (c.changed.has(full)) {
    before = c.changed.get(full)!; // has(full) is true
    base = "before the agent";
  } else if (gitStatus(c)?.[rel] === "?") {
    before = null;
    base = "new file";
  }
  const binary = isBinary(before) || isBinary(after);
  const big = (before?.length ?? 0) + (after?.length ?? 0) > MAX_DIFF_BYTES;
  return {
    path: rel,
    base,
    status: before === null ? "added" : after === null ? "deleted" : before.equals(after) ? "same" : "modified",
    binary,
    big,
    before: binary || big ? undefined : before?.toString("utf8") ?? "",
    after: binary || big ? undefined : after?.toString("utf8") ?? "",
  };
});

// The right-click menu of a file or a folder in the tree. A native menu, so it looks like the other apps.
// Open, Show in Finder, and Copy path happen here. "add" and "diff" go back to the renderer.
ipcMain.handle("file-menu", (e, path: string, opts?: FileMenuOptions) => new Promise((done) => {
  const c = ctxOf(e);
  const project = c?.project;
  if (!project) return done(undefined);
  const full = resolve(project, path);
  const rel = relative(project, full);
  if (!project || rel.startsWith("..") || isAbsolute(rel)) return done(undefined);
  let picked: string | undefined;
  const reveal = process.platform === "darwin" ? "Show in Finder" : process.platform === "win32" ? "Show in Explorer" : "Show in folder";
  // A menu from the keyboard opens at the row. popup takes window points, so multiply by the zoom.
  const zoom = e.sender.getZoomFactor();
  const at = opts?.x !== undefined && opts?.y !== undefined ? { x: Math.round(opts.x * zoom), y: Math.round(opts.y * zoom) } : {};
  // "New" and "Open in Terminal" use the folder, or the folder of the file.
  const dir = opts?.folder ? full : dirname(full);
  const newItems = (newfile.NEW_KINDS as (NewKind | undefined)[]).map((k) => (k ? { label: k.label, click: () => { picked = `new:${k.kind}`; } } : { type: "separator" as const }));
  // The "New File" button of an empty project: only the kinds.
  if (opts?.onlyNew) return Menu.buildFromTemplate(newItems).popup({ window: c.win, ...at, callback: () => done(picked) });
  const template: MenuItemConstructorOptions[] = [
    { label: "New", submenu: (newfile.NEW_KINDS as (NewKind | undefined)[]).map((k) => (k ? { label: k.label, click: () => { picked = `new:${k.kind}`; } } : { type: "separator" as const })) },
    { type: "separator" as const },
    // A folder, or a PDF, Word, or HTML file: the agent checks the documents and offers to fix them.
    ...(opts?.canAudit ? [{ label: "Audit accessibility", click: () => { picked = "audit"; } }, { type: "separator" as const }] : []),
    ...(opts?.folder ? [] : [
      // The same actions as the file buttons in the app (FileButtons). "Open" opens the file in CatChat Desktop (the editor,
      // or a read-only view).
      { label: "Open", click: () => { picked = "view"; } },
      ...(opts?.canLaunch ? [{ label: "Launch", click: () => { picked = "launch"; } }] : []),
      // Drag is the main way to add a file to the chat. This item is for the keyboard and screen readers.
      { label: "Add to Chat", click: () => { picked = "add"; } },
      ...(opts?.canDiff ? [{ label: "Show Changes", click: () => { picked = "diff"; } }] : []),
      ...(opts?.canRollback ? [{ label: "Roll Back to Last Commit...", click: async () => { if (await rollBack(c, rel)) toRenderer(c, "files-changed"); } }] : []),
      { type: "separator" as const },
    ]),
    ...(rel ? [
      // The keyboard way to move an item to another folder (drag and drop in the tree is the mouse way).
      { label: "Move to...", click: () => { picked = "move"; } },
      { label: `Move to ${process.platform === "win32" ? "Recycle Bin" : "Trash"}...`, click: () => { picked = "trash"; } },
      { type: "separator" as const },
    ] : []),
    { label: reveal, click: () => shell.showItemInFolder(full) },
    { label: "Open in Terminal", click: () => openTerminal(dir) },
    { type: "separator" as const },
    opts?.git ? { label: "Commit All Changes...", enabled: !!opts.hasChanges, click: () => { picked = "commit"; } } : { label: "Initialize Git...", click: () => { picked = "git-init"; } },
    { label: "Copy path", click: () => clipboard.writeText(full) },
    { label: "Copy relative path", click: () => clipboard.writeText(rel) },
  ];
  Menu.buildFromTemplate(template).popup({ window: c.win, ...at, callback: () => done(picked) });
}));

// Delete a file or a folder of the project: a warning first, then it goes to the Trash (Recycle Bin on Windows),
// so the student can get it back. From the tree: the Delete or Backspace key, or "Move to Trash..." in the menu.
async function trashItem(c: WindowCtx, rel: string) {
  const full = resolve(c.project, rel);
  const r = relative(c.project, full);
  if (!r || r.startsWith("..") || isAbsolute(r) || !existsSync(full)) return { error: "CatChat Desktop can delete only items in the project." };
  const folder = statSync(full).isDirectory();
  const bin = process.platform === "win32" ? "Recycle Bin" : "Trash";
  const { response } = await dialog.showMessageBox(c.win, {
    type: "warning",
    message: `Move ${folder ? "the folder " : ""}${basename(full)} to the ${bin}?`,
    detail: `${folder ? "The folder and all files in it go" : "The file goes"} to the ${bin}. You can get ${folder ? "them" : "it"} back from there.`,
    buttons: ["Cancel", `Move to ${bin}`],
    defaultId: 0,
    cancelId: 0,
  });
  if (response !== 1) return { cancelled: true };
  try { await shell.trashItem(full); } catch (err) { return { error: `CatChat Desktop could not delete ${basename(full)}: ${(err as Error).message}` }; }
  return { path: r.split(sep).join("/") };
}
ipcMain.handle("file-trash", (e, path: string) => { const c = ctxOf(e); return c?.project ? trashItem(c, path) : { error: "No project is open." }; });

// A terminal window in a folder. macOS: Terminal. Windows: PowerShell. Linux: the default terminal.
function openTerminal(dir: string) {
  const opts: SpawnOptions = { cwd: dir, detached: true, stdio: "ignore" };
  let child: ChildProcess;
  if (process.platform === "darwin") child = spawn("open", ["-a", "Terminal", dir], opts);
  else if (process.platform === "win32") child = spawn("cmd.exe", ["/c", "start", "", "powershell.exe", "-NoExit"], opts);
  else child = spawn("x-terminal-emulator", [], opts);
  child.on("error", (e) => dialog.showErrorBox("CatChat Desktop", `CatChat Desktop could not open a terminal: ${e.message}`));
  child.unref();
}

// "New" in the tree menu: make a file or a folder in a project folder. It does not replace a file.
ipcMain.handle("file-new", async (e, dirPath: string | undefined, name: string, kind: string) => {
  const project = ctxOf(e)?.project;
  if (!project) return { error: "No project is open." };
  const dir = resolve(project, dirPath ?? "");
  const relDir = relative(project, dir);
  if (relDir.startsWith("..") || isAbsolute(relDir)) return { error: "The folder is not in the project." };
  const k = newfile.newKind(kind);
  if (!k) return { error: `CatChat Desktop cannot make a file of the kind "${kind}".` };
  const file = newfile.newFileName(name, k);
  if (!file) return { error: "Type a name." };
  const full = join(dir, file);
  if (existsSync(full)) return { error: `${file} is there already. Type a different name.` };
  try {
    if (k.kind === "folder") mkdirSync(full, { recursive: true });
    else { mkdirSync(dir, { recursive: true }); writeFileSync(full, await newfile.newFileContent(k.kind, file), { flag: "wx" }); }
  } catch (err) { return { error: `CatChat Desktop could not make ${file}: ${(err as Error).message}` }; }
  return { path: relative(project, full).split("\\").join("/"), folder: k.kind === "folder" };
});

// Drag and drop in the tree: move a file or a folder into a folder of the project ("" is the project folder).
// It does not replace an item, and it does not move a folder into itself.
// "Move to..." in the tree menu: a folder dialog in the project. The folder relative to the project ("" is the
// project folder), or undefined if the student cancels. A folder outside the project gives an error.
ipcMain.handle("pick-move-folder", async (e, from: string) => {
  const c = ctxOf(e);
  if (!c?.project) return { error: "No project is open." };
  const r = await dialog.showOpenDialog(c.win, {
    title: `Move ${basename(String(from ?? ""))} to`, message: `Pick the folder for ${basename(String(from ?? ""))}.`, buttonLabel: "Move Here",
    defaultPath: dirname(resolve(c.project, String(from ?? ""))), properties: ["openDirectory", "createDirectory"],
  });
  if (r.canceled || !r.filePaths[0]) return { cancelled: true };
  const realOf = (p: string) => { try { return realpathSync(p); } catch { return p; } };
  const rel = relative(realOf(c.project), realOf(r.filePaths[0]));
  if (rel.startsWith("..") || isAbsolute(rel)) return { error: "Pick a folder in the project." };
  return { dir: rel.split(sep).join("/") };
});

ipcMain.handle("file-move", (e, from: string | undefined, toDir: string | undefined) => {
  const project = ctxOf(e)?.project;
  if (!project) return { error: "No project is open." };
  const src = resolve(project, from ?? "");
  const dir = resolve(project, toDir ?? "");
  const inProject = (p: string) => { const r = relative(project, p); return r && !r.startsWith("..") && !isAbsolute(r); };
  if (!inProject(src) || (dir !== project && !inProject(dir))) return { error: "Only items in the project can move." };
  const dest = join(dir, basename(src));
  if (dest === src) return { same: true };
  if (dir === src || dir.startsWith(src + sep)) return { error: "A folder cannot move into itself." };
  if (existsSync(dest)) return { error: `${basename(src)} is in that folder already.` };
  try { renameSync(src, dest); } catch (err) { return { error: `CatChat Desktop could not move ${basename(src)}: ${(err as Error).message}` }; }
  const rel = (p: string) => relative(project, p).split(sep).join("/");
  return { from: rel(src), to: rel(dest) };
});

// Roll back one changed file. A file in the last commit: git puts back that version (also for a deleted file).
// A new file (not in the last commit): it goes to the trash, so the student can get it back.
// A native question comes first, because the changes are lost.
// ---- Git in the tree: "Initialize Git..." (no repository) and "Commit All Changes..." (a repository). ----
// Git is never required. These items show only when they apply.
const GITIGNORE = "node_modules/\n.DS_Store\n__pycache__/\n.venv/\nvenv/\n*.pyc\n";
ipcMain.handle("git-init", async (e) => {
  const c = ctxOf(e);
  if (!c?.project) return { error: "No project is open." };
  if (git(c, ["rev-parse", "--is-inside-work-tree"]) !== undefined) return { error: "This project already uses git." };
  const r = await dialog.showMessageBox(c.win, {
    type: "question",
    message: "Initialize Git in this project?",
    detail: "Git keeps versions of your files. Then you can see your changes, commit (save a version), and roll back a file. " +
      "CatChat Desktop adds a hidden .git folder, and a .gitignore file if there is none. Nothing else changes.",
    buttons: ["Initialize Git", "Cancel"], defaultId: 0, cancelId: 1,
  });
  if (r.response !== 0) return { cancelled: true };
  const out = await gitAsync(c.project, ["init", "-b", "main"]);
  if (out.code !== 0) return { error: `git could not start: ${out.stderr.trim()}` };
  const ignore = join(c.project, ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, GITIGNORE);
  toRenderer(c, "files-changed");
  return { ok: true };
});
// The name and the email for a commit: the git settings, else the GitHub sign-in, else the computer user (as gittools.ts).
function commitIdentity(c: WindowCtx): string[] {
  const name = (git(c, ["config", "user.name"]) ?? "").trim();
  const email = (git(c, ["config", "user.email"]) ?? "").trim();
  if (name && email) return [];
  const gh = github.readGitHub();
  let user = gh?.login;
  if (!user) { try { user = userInfo().username; } catch { user = "student"; } }
  return ["-c", `user.name=${name || user}`, "-c", `user.email=${email || (gh ? `${gh.login}@users.noreply.github.com` : `${user}@localhost`)}`];
}
ipcMain.handle("git-commit", async (e, message: string) => {
  const c = ctxOf(e);
  if (!c?.project) return { error: "No project is open." };
  const msg = String(message ?? "").trim();
  if (!msg) return { error: "Type a short message that says what changed." };
  const project = c.project;
  const top = await gitAsync(project, ["rev-parse", "--show-toplevel"]);
  if (top.code !== 0 || !sameDirectory(project, top.stdout.trimEnd())) {
    return { error: "Open the Git repository's top folder as the project before committing all changes." };
  }
  if (c.project !== project) return { error: "Open the project again before committing changes." };
  const identity = commitIdentity(c);
  const add = await gitAsync(project, ["add", "--all", "--", "."]);
  if (add.code !== 0) return { error: `git could not add the files: ${add.stderr.trim()}` };
  const out = await gitAsync(project, [...identity, "commit", "-m", msg]);
  if (out.code !== 0) return { error: /nothing to commit/i.test(out.stdout + out.stderr) ? "There are no changes to commit." : `git could not commit: ${out.stderr.trim() || out.stdout.trim()}` };
  toRenderer(c, "files-changed");
  return { ok: true };
});

async function rollBack(c: WindowCtx, rel: string) {
  const full = resolve(c.project, rel);
  const inHead = git(c, ["cat-file", "-e", `HEAD:${rel}`]) !== undefined;
  const r = await dialog.showMessageBox(c.win, {
    type: "warning",
    message: `Roll back ${basename(rel)}?`,
    detail: inHead
      ? "The file goes back to the version in the last commit. Your changes to it are lost."
      : "This file is not in the last commit, so rolling back removes it. It goes to the trash.",
    buttons: ["Roll back", "Cancel"],
    defaultId: 0,
    cancelId: 1,
  });
  if (r.response !== 0) return false;
  try {
    if (inHead) {
      if (git(c, ["checkout", "HEAD", "--", rel]) === undefined) throw new Error("git could not put back the file.");
    } else {
      git(c, ["rm", "--cached", "--quiet", "--", rel]); // if it was added to git; no error if not
      await shell.trashItem(full);
    }
    return true;
  } catch (e) {
    dialog.showErrorBox("Roll back failed", `CatChat Desktop could not roll back ${rel}: ${(e as Error).message}`);
    return false;
  }
}

// A whole file for the side panel: the text (up to 2 MB), or an image as a data URL, or "binary".
const MAX_SIDE_BYTES = 2_000_000;
ipcMain.handle("file-read", async (e, path: string) => {
  const project = ctxOf(e)?.project;
  if (!project) return { error: "No project is open." };
  const full = resolve(project, path);
  const rel = relative(project, full);
  if (rel.startsWith("..") || isAbsolute(rel)) return { error: "The file is not in the project." };
  const data = readOrNull(full);
  if (data === null) return { error: "The file does not exist now." };
  const mime = IMAGE_TYPES[full.split(".").pop()!.toLowerCase()];
  if (mime && data.length <= MAX_IMAGE_BYTES) return { size: data.length, image: `data:${mime};base64,${data.toString("base64")}` };
  if (/\.xlsx$/i.test(full)) {
    try { return { size: data.length, sheets: await excel.excelGrid(full), full }; }
    catch (err) { return { size: data.length, binary: true, full, error: `CatChat Desktop cannot read this workbook: ${(err as Error).message}` }; }
  }
  if (isBinary(data)) return { size: data.length, binary: true, full };
  if (data.length > MAX_SIDE_BYTES) return { size: data.length, big: true, full };
  return { size: data.length, text: data.toString("utf8"), full };
});

// The text editor in the side panel saves a file. expected: the text that the editor loaded or saved last.
// If the file on disk is different now (the agent or another app changed it), nothing is written: conflict.
ipcMain.handle("file-write", (e, path: string, text: unknown, expected: string | undefined) => {
  const project = ctxOf(e)?.project;
  if (!project) return { error: "No project is open." };
  const full = resolve(project, path);
  const rel = relative(project, full);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return { error: "The file is not in the project." };
  if (typeof text !== "string") return { error: "CatChat Desktop can save only text." };
  const disk = readOrNull(full);
  if (disk && isBinary(disk)) return { error: "CatChat Desktop cannot save this file as text." };
  if ((disk?.toString("utf8") ?? "") !== expected) return { conflict: true, text: disk?.toString("utf8") };
  try { writeFileSync(full, text); } catch (err) { return { error: `CatChat Desktop could not save ${basename(full)}: ${(err as Error).message}` }; }
  return { ok: true };
});

// "Roll back..." in the side panel (files with no text diff): the same question and action as the tree menu.
ipcMain.handle("file-rollback", async (e, path: string) => {
  const c = ctxOf(e);
  if (!c?.project) return false;
  const full = resolve(c.project, path);
  const rel = relative(c.project, full);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return false;
  const done = await rollBack(c, rel);
  if (done) toRenderer(c, "files-changed");
  return done;
});

// Static pages have a private session and origin. They only load files from this project.
const PREVIEW_SCHEME = "catchat-preview";
const SERVER_PREVIEW_PARTITION = "persist:catchat-preview";

function resetPreview(c: WindowCtx) {
  const preview = c.preview;
  if (!preview) return;
  c.preview = undefined;
  session.fromPartition(preview.partition).protocol.unhandle(PREVIEW_SCHEME);
}

ipcMain.handle("file-url", (e, path: string) => {
  const c = ctxOf(e);
  if (!c?.project || typeof path !== "string") return undefined;
  try {
    const root = realpathSync.native(c.project);
    const input = path.startsWith("file:") ? fileURLToPath(path) : path;
    const full = resolve(root, relative(resolve(c.project), resolve(c.project, input)));
    const rel = relative(root, full);
    const file = realpathSync.native(full);
    if (!rel || !isWithin(root, full) || !isWithin(root, file) || !statSync(file).isFile()) return undefined;
    if (c.preview?.root !== root) {
      resetPreview(c);
      const id = randomUUID();
      const origin = `${PREVIEW_SCHEME}://${id}`;
      const partition = `${PREVIEW_SCHEME}-${id}`;
      const preview = { project: c.project, root, origin, partition };
      const isolated = session.fromPartition(partition);
      isolated.webRequest.onBeforeRequest(({ url }, done) => done({
        cancel: !url.startsWith(`${origin}/`) && !/^(data|blob):/i.test(url),
      }));
      isolated.setPermissionRequestHandler((_contents, _permission, done) => done(false));
      isolated.setPermissionCheckHandler(() => false);
      isolated.on("will-download", (event) => event.preventDefault());
      isolated.protocol.handle(PREVIEW_SCHEME, (request) => {
        if (c.preview !== preview || c.project !== preview.project || !request.url.startsWith(`${origin}/`)) {
          return new Response(null, { status: 404 });
        }
        return previewFileResponse(root, new URL(request.url).pathname, request.method);
      });
      c.preview = preview;
    }
    return `${c.preview.origin}/${rel.split(sep).map(encodeURIComponent).join("/")}`;
  } catch { return undefined; }
});

// A dropped file: its path in the project. Files outside the project are refused, because the sandbox blocks them.
ipcMain.handle("project-path", (e, full: unknown) => {
  const project = ctxOf(e)?.project;
  if (!project || typeof full !== "string") return { error: "No project is open." };
  const rel = relative(project, full);
  if (!full || rel.startsWith("..") || isAbsolute(rel)) return { error: `${basename(full)} is not in the project folder. Copy it into ${basename(project)} first.` };
  if (!readOrNull(full)) return { error: `${basename(full)} is a folder or cannot be read. Drop a file.` };
  return { path: rel.split("\\").join("/") };
});

// A file or a folder from Finder or Explorer. In the project: its project path (no copy). Outside the project:
// a copy in the folder toDir ("" is the project folder). A name that is there already gets " copy" (" copy 2"...).
ipcMain.handle("file-import", (e, full: unknown, toDir: string | undefined) => {
  const project = ctxOf(e)?.project;
  if (!project || typeof full !== "string" || !full) return { error: "No project is open." };
  const rel = (p: string) => relative(project, p).split(sep).join("/");
  const r = relative(project, full);
  if (r && !r.startsWith("..") && !isAbsolute(r)) return { path: rel(full), inside: true };
  const up = relative(full, project);
  if (r === "" || (!up.startsWith("..") && !isAbsolute(up))) return { error: `CatChat Desktop cannot copy ${basename(full)}: the project is in it.` };
  const dir = resolve(project, toDir ?? "");
  const d = relative(project, dir);
  if (d.startsWith("..") || isAbsolute(d)) return { error: "The folder is not in the project." };
  if (!existsSync(full)) return { error: `${basename(full)} cannot be read.` };
  const ext = statSync(full).isDirectory() ? "" : (basename(full).match(/\.[^.]+$/)?.[0] ?? "");
  const stem = basename(full).slice(0, basename(full).length - ext.length);
  let dest = join(dir, basename(full));
  for (let i = 1; existsSync(dest); i++) dest = join(dir, `${stem} copy${i > 1 ? ` ${i}` : ""}${ext}`);
  try { cpSync(full, dest, { recursive: true, errorOnExist: true, force: false }); }
  catch (err) { return { error: `CatChat Desktop could not copy ${basename(full)}: ${(err as Error).message}` }; }
  return { path: rel(dest), copied: true, folder: statSync(dest).isDirectory() };
});

const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", bmp: "image/bmp", ico: "image/x-icon" };
const MAX_IMAGE_BYTES = 15_000_000;

// A short preview of a file for the file card in the chat: the size, and the first lines of a text file.
const PREVIEW_LINES = 30;
ipcMain.handle("file-preview", (e, path: string) => {
  const project = ctxOf(e)?.project;
  if (!project) return { error: "No project is open." };
  const full = resolve(project, path);
  const rel = relative(project, full);
  if (!project || rel.startsWith("..") || isAbsolute(rel)) return { error: "The file is not in the project." };
  const data = readOrNull(full);
  if (data === null) return { error: "The file does not exist now." };
  // An image: send it as a data URL for the card (an <img> does not run scripts, also not in an SVG).
  const mime = IMAGE_TYPES[full.split(".").pop()!.toLowerCase()];
  if (mime && data.length <= MAX_IMAGE_BYTES) return { size: data.length, binary: true, image: `data:${mime};base64,${data.toString("base64")}` };
  if (isBinary(data)) return { size: data.length, binary: true };
  const lines = data.toString("utf8").split("\n");
  return { size: data.length, binary: false, lines: lines.length, text: lines.slice(0, PREVIEW_LINES).join("\n"), cut: lines.length > PREVIEW_LINES };
});

function execGitBuffer(c: WindowCtx, args: string[]): Buffer | undefined {
  return gitSync(c.project, args, { buffer: true });
}

ipcMain.handle("changed-files", (e) => {
  const c = ctxOf(e);
  const project = c?.project;
  const files: { path: string; status: string; binary: boolean; big: boolean; before?: string; after?: string }[] = [];
  if (!project) return files;
  for (const [full, before] of c.changed) {
    const after = readOrNull(full);
    if (before === null && after === null) continue;
    if (before && after && before.equals(after)) continue;
    const rel = relative(project, full);
    const binary = isBinary(before) || isBinary(after);
    const big = (before?.length ?? 0) + (after?.length ?? 0) > MAX_DIFF_BYTES;
    files.push({
      path: rel.startsWith("..") || isAbsolute(rel) ? full : rel,
      status: before === null ? "added" : after === null ? "deleted" : "modified",
      binary,
      big,
      before: binary || big ? undefined : before?.toString("utf8") ?? "",
      after: binary || big ? undefined : after?.toString("utf8") ?? "",
    });
  }
  return files;
});

// ---- CatChat CLI child process ----

// The CatChat CLI processes, by folder. CatChat CLI cannot change its folder, so each chat and project has its own process.
// Each window has one active process (its `child`). When a window moves to another folder, the old process stays
// (parked), so a switch back is fast. The app also starts a process in advance for the folder of the one-click
// switch. At most POOL_PARKED processes are parked. The oldest parked one stops first.
// Each entry: { folder, proc, changed (the files the agent changed), status (the last setStatus per key),
// key (the CatChat key at the start), ready (resolves when CatChat CLI answers), used (time) }.
const POOL_PARKED = 2;
const ownerOf = (proc: ChildProcessWithoutNullStreams) => [...windows.values()].find((c) => c.child === proc);
// A CatChat CLI process: in a window, or parked for the next window.
interface PoolEntry {
  folder: string;
  proc: ChildProcessWithoutNullStreams;
  changed: Map<string, Buffer | null>;
  status: Map<string, RpcRecord>; // the last setStatus record for each key
  key: string | undefined;
  used: number;
  stopping: boolean;
  ready?: Promise<RpcResponse>;
}
const pool = new Map<string, PoolEntry>();

// Start CatChat CLI in a folder. Read stdout as JSONL: split only on LF (see pi docs/rpc.md, Framing).
// Events go to the renderer only from the active process. The setStatus events are kept for each process,
// so the renderer gets them again when the process becomes active.
// The command for CatChat CLI in `folder`. On macOS it runs in the OS sandbox: it can write only in the folder,
// ~/.catchat, and the temp folder. Each folder has its own process, so the folder is fixed for the life of the process.
function agentCommand(folder: string): [string, string[], Record<string, string>] {
  const args = [CATCHAT_BIN, "--mode", "rpc"];
  if (!osSandbox.osSandboxSupported()) return [process.execPath, args, {}];
  if (readState().osSandbox === false) return [process.execPath, args, { CATCHAT_OS_SANDBOX: "off" }];
  // Read only: the CatChat CLI package with its node_modules, and the .app bundle of Electron (packaged: CatChat Desktop.app).
  const node = resolve(process.execPath, "..", "..", "..");
  const result = osSandbox.agentCommand(process.execPath, args, { project: folder, catchat: process.env.PI_CODING_AGENT_DIR, app: osSandbox.appFolder(), node });
  if (result[2].CATCHAT_OS_SANDBOX === "failed") console.error(`CatChat Desktop: the OS sandbox is off: ${result[2].CATCHAT_OS_SANDBOX_ERROR}`);
  return result;
}

function spawnEntry(folder: string): PoolEntry {
  if (osSandbox.unsafeProject(folder)) throw new Error(UNSAFE_PROJECT);
  if (resolve(folder) !== folder || !isFolder(folder) || realpathSync.native(folder) !== folder) {
    throw new Error("Open the project's original folder before starting CatChat.");
  }
  const [program, args, sandboxEnv] = agentCommand(folder);
  const proc = spawn(program, args, {
    cwd: folder,
    env: {
      ...process.env, ...sandboxEnv, ELECTRON_RUN_AS_NODE: "1", CATCHAT_DESKTOP: "1", ...(DEMO ? { CATCHAT_DEMO: "1" } : {}),
      ...(isAdvising(folder) ? { CATCHAT_ADVISING: "1" } : {}),
      ...(folder === CLASSES_ROOT ? { CATCHAT_CLASSES: "1" } : isClasses(folder) ? { CATCHAT_CLASS: basename(folder) } : {}),
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const entry: PoolEntry = { folder, proc, changed: new Map(), status: new Map(), key: store.readCredential()?.access, used: Date.now(), stopping: false };
  pool.set(folder, entry);

  let buf = "";
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, "");
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let rec: RpcRecord;
      try {
        rec = JSON.parse(line);
      } catch {
        toRenderer(ownerOf(proc), "rpc-stderr", `Not JSON on stdout: ${line.slice(0, 200)}`);
        continue;
      }
      if (rec.type === "response" && rec.id && pending.has(rec.id)) {
        pending.get(rec.id)!(rec as RpcResponse);
        pending.delete(rec.id);
        continue;
      }
      if (rec.type === "extension_ui_request" && rec.method === "setStatus") entry.status.set(rec.statusKey, rec);
      const c = ownerOf(proc);
      if (!c) continue;
      trackFiles(c, rec);
      rememberMode(c, rec);
      toRenderer(c, "rpc-event", rec);
      if (rec.type === "agent_settled") titleForOpenChat(c).catch(() => {});
    }
  });
  proc.stderr.setEncoding("utf8");
  // The last 100 lines of stderr, for "Report this error" after a crash.
  const stderrTail: string[] = [];
  proc.stderr.on("data", (t: string) => {
    stderrTail.push(...t.split("\n").filter(Boolean));
    if (stderrTail.length > STDERR_LINES) stderrTail.splice(0, stderrTail.length - STDERR_LINES);
    toRenderer(ownerOf(proc), "rpc-stderr", t);
  });
  proc.on("exit", (code, signal) => {
    for (const [id, resolve] of pending) {
      if (id.startsWith(`${proc.pid}:`)) { resolve({ type: "response", success: false, error: "The agent stopped." }); pending.delete(id); }
    }
    if (pool.get(folder) === entry) pool.delete(folder);
    const c = ownerOf(proc);
    if (!c) return;
    c.child = undefined;
    // A stop that the app asked for (sign-out, new sign-in) is not an error.
    if (entry.stopping) return;
    c.lastCrash = `The agent stopped (exit code ${code}, signal ${signal ?? "none"}).\n\nThe last lines of the agent stderr output:\n${stderrTail.join("\n") || "(none)"}`;
    toRenderer(c, "rpc-exit", { code, signal });
  });
  entry.ready = commandTo(proc, { type: "get_state" });
  return entry;
}

// Close stdin for an orderly stop (pi docs/rpc.md, Shutdown). Kill it if it does not stop in 3 seconds.
function stopEntry(entry: PoolEntry) {
  entry.stopping = true;
  pool.delete(entry.folder);
  return new Promise<void>((resolve) => {
    if (entry.proc.exitCode !== null) return resolve();
    const timer = setTimeout(() => entry.proc.kill(), 3000);
    entry.proc.once("exit", () => { clearTimeout(timer); resolve(); });
    entry.proc.stdin.end();
  });
}

// Stop all CatChat CLI processes (sign-out).
async function stopChild() {
  await Promise.all([...pool.values()].map(stopEntry));
  for (const c of windows.values()) c.child = undefined;
}

// Make the process for `project` active: a parked one, or a new one. A process from before a new sign-in
// stops, because pi reads the key at the start. Then the renderer gets the status again.
async function activate(c: WindowCtx) {
  let entry = pool.get(c.project);
  if (entry && (entry.key !== store.readCredential()?.access || entry.proc.exitCode !== null)) {
    await stopEntry(entry);
    entry = undefined;
  }
  entry ??= spawnEntry(c.project);
  entry.used = Date.now();
  c.child = entry.proc;
  c.changed = entry.changed;
  await entry.ready;
  for (const rec of entry.status.values()) toRenderer(c, "rpc-event", rec);
  // Stop the oldest parked processes (no window has them).
  const parked = [...pool.values()].filter((e) => !ownerOf(e.proc)).sort((a, b) => b.used - a.used);
  for (const e of parked.slice(POOL_PARKED)) stopEntry(e);
  return entry;
}

// Start a process in advance for the folder of the one-click switch: from a chat the last project,
// from a project the last chat. It waits 2 seconds, so it does not slow the start of the active process.
let warmTimer: ReturnType<typeof setTimeout> | undefined;
function warmOther(c: WindowCtx) {
  clearTimeout(warmTimer);
  warmTimer = setTimeout(async () => {
    const project = c.project;
    let folder: string | undefined;
    if (isChat(project)) {
      folder = realFolder(readState().lastProject);
    } else {
      const { SessionManager } = await pi();
      const sessions = ((await SessionManager.listAll()) as SessionInfo[]).sort((a, b) => new Date(b.modified).getTime() - new Date(a.modified).getTime());
      for (const session of sessions) {
        const path = realFolder(session.cwd);
        if (path && isChat(path) && (DEMO || !isDemoArea(path))) {
          folder = path;
          break;
        }
      }
    }
    if (!folder || folder === project || c.project !== project || pool.has(folder) || osSandbox.unsafeProject(folder)) return;
    try { spawnEntry(folder).used = Date.now() - 1; } catch (err) { console.error(err); }
  }, 2000);
}

function write(rec: object, proc: ChildProcessWithoutNullStreams | undefined) {
  if (!proc?.stdin.writable) return false;
  proc.stdin.write(`${JSON.stringify(rec)}\n`);
  return true;
}

// A command to a process. The id starts with the process id, so a stop answers only its own commands.
function commandTo(proc: ChildProcessWithoutNullStreams | undefined, cmd: object): Promise<RpcResponse> {
  const id = `${proc?.pid}:${nextId++}`;
  return new Promise((resolve) => {
    if (!write({ ...cmd, id }, proc)) return resolve({ type: "response", success: false, error: "The agent is not running." });
    pending.set(id, resolve);
  });
}
const command = (c: WindowCtx | undefined, cmd: RpcRecord) => commandTo(c?.child, cmd);

// ---- IPC from the renderer ----

ipcMain.handle("rpc-command", async (e, cmd: RpcRecord) => {
  if (fastInstalling) return { type: "response", success: false, error: "CatChat Desktop is preparing an update." };
  const c = ctxOf(e);
  // The thinking level: keep it in state.json, so each CatChat CLI start gets it (restoreMode).
  if (cmd?.type === "set_thinking_level" || cmd?.type === "cycle_thinking_level") {
    const r = await command(c, cmd);
    const level = cmd.type === "set_thinking_level" ? cmd.level : r.data?.level;
    if (r.success && level) saveState({ agentMode: { ...(readState().agentMode ?? {}), thinking: level } });
    return r;
  }
  // A new chat or an old chat starts a new list of changed files.
  if (cmd?.type === "new_session" || cmd?.type === "switch_session") c?.changed.clear();
  return command(c, cmd);
});
// The answer to a dialog (extension_ui_request). It has no response.
ipcMain.on("ui-response", (e, response: object) => write({ type: "extension_ui_response", ...response }, ctxOf(e)?.child));

// ---- Errors in this main process ----
// Keep the last error, and show a notice with "Report this error" in the focused window. Nothing is sent
// automatically. With these handlers, Electron does not show its own error dialog.
const STDERR_LINES = 100;
let lastMainError: string | undefined;
// The last errors of this main process, for Help > Diagnostics.
const mainErrors: { at: string; text: string }[] = [];
function mainError(label: string, err: unknown) {
  const text = `${label}: ${(err as Error | undefined)?.stack ?? String(err)}`;
  console.error(`CatChat Desktop: ${text}`);
  lastMainError = text;
  mainErrors.push({ at: new Date().toISOString(), text });
  if (mainErrors.length > 50) mainErrors.shift();
  toRenderer(focusedCtx(), "app-error", String((err as Error | undefined)?.message ?? err).split("\n")[0]);
}
process.on("uncaughtException", (err) => mainError("Uncaught exception in the main process", err));
process.on("unhandledRejection", (err) => mainError("Unhandled rejection in the main process", err));

// ---- Feedback (src/md/features/feedback.md) ----
// feedback-open: the form opens. Take the screenshot first, before the renderer draws the form.
// The data stays in main.ts. The renderer gets a preview, and feedback-send sends only the parts that the student ticked.
// ts: for a model error, the timestamp of the assistant answer. The conversation stops at that answer.
// err (kind "error" only): { text } from the renderer, { crash: true } for the last CatChat CLI crash, or { main: true }
// for the last error in this main process. The cleaned trace (cleanTrace) always goes with an error report.
ipcMain.handle("feedback-open", async (e, kind: string, ts: number | undefined, err: { text?: string; crash?: boolean; main?: boolean } | undefined) => {
  const c = ctxOf(e);
  if (!c) return { error: "CatChat Desktop cannot find this window. Close the window, then try again." };
  let trace: string | undefined;
  if (kind === "error") {
    const raw = err?.crash ? c.lastCrash : err?.main ? lastMainError : String(err?.text ?? "");
    if (!raw?.trim()) return { error: "CatChat Desktop has no text for this error. Use Help > Send Feedback... and describe the error." };
    trace = feedback.cleanTrace(raw);
  }
  let png: Buffer | undefined;
  try {
    let img = await c.win.webContents.capturePage();
    png = img.toPNG();
    // The Worker takes at most 4 MB. A large screen can give a larger PNG, so make the image smaller.
    while (png.length > feedback.LIMITS.screenshot && img.getSize().width > 400) {
      img = img.resize({ width: Math.round(img.getSize().width / 1.5) });
      png = img.toPNG();
    }
    if (png.length > feedback.LIMITS.screenshot) png = undefined;
  } catch { png = undefined; }
  const [m, st] = await Promise.all([command(c, { type: "get_messages" }), command(c, { type: "get_state" })]);
  let messages: any[] = m.success ? m.data?.messages ?? [] : [];
  if (ts !== undefined) {
    const i = messages.findIndex((x) => x.role === "assistant" && x.timestamp === ts);
    if (i >= 0) messages = messages.slice(0, i + 1);
  }
  const conversation = feedback.conversationText(messages);
  const netid = feedback.netId(store.readCredential());
  const k: FeedbackDraft["kind"] = kind === "error" ? "error" : "feedback";
  // The last 20 requests (timing, no text) and the raw stream of the last requests (model output). See diagnostics.md.
  const requestLog: string | undefined = diag.readRequests(20).map(diag.requestLine).join("\n") || undefined;
  const samples: string | undefined = diag.samplesText(diag.readSamples()) || undefined;
  c.feedback = { kind: k, conversation, screenshot: png?.toString("base64"), netid, model: st.data?.model?.id, error: trace, requestLog, samples };
  return { kind: k, conversation, screenshot: png ? `data:image/png;base64,${c.feedback.screenshot}` : undefined, netid, trace, requestLog, samples };
});
// feedback-send: the form answers. Only the ticked parts go out.
ipcMain.handle("feedback-send", async (e, form: { text?: string; conversation?: boolean; screenshot?: boolean; contact?: boolean; requestLog?: boolean; samples?: boolean } | undefined) => {
  const c = ctxOf(e);
  const f = c?.feedback;
  if (!f) return { error: "The feedback did not send: the form data is missing. Close the form, open it again, then send." };
  let report;
  try {
    report = feedback.buildReport({
      app: "catchat-desktop", kind: f.kind, text: String(form?.text ?? ""), model: f.model, error: f.error,
      conversation: form?.conversation && f.conversation ? f.conversation : undefined,
      screenshot: form?.screenshot ? f.screenshot : undefined,
      contact: form?.contact ? f.netid : undefined,
      diagnostics: [form?.requestLog && f.requestLog ? `== Request log ==\n${f.requestLog}` : "", form?.samples && f.samples ? `== Raw stream ==\n${f.samples}` : ""]
        .filter(Boolean).join("\n\n").slice(0, 200_000) || undefined,
    });
  } catch (err) {
    return { error: (err as Error).message };
  }
  const r = await feedback.sendReport(report);
  if ("id" in r) c!.feedback = undefined;
  return r;
});

// ---- Diagnostics (Help > Diagnostics, src/md/features/diagnostics.md) ----
// The request log of the extension (src/catchat/reqlog.ts): the last lines of requests.jsonl, and the live-<pid>.json
// records of requests that run now. A live file of a process that stopped is old, so it is not shown.
ipcMain.handle("diag-read", (e) => {
  const c = ctxOf(e);
  return { dir: diag.logDir(), requests: diag.readRequests(200), live: diag.readLive(), samples: diag.readSamples(), mainErrors, crash: c?.lastCrash };
});
ipcMain.on("diag-open-folder", () => {
  const dir = diag.logDir();
  try {
    mkdirSync(dir, { recursive: true });
    if (lstatSync(dir).isDirectory()) shell.showItemInFolder(dir);
  } catch { /* The log folder is unavailable. */ }
});
// The network test: the time for a model list (no model work), then for a 1-token answer from the model (the queue
// time on the model server). Nothing from the chat goes in the test request.
ipcMain.handle("diag-network", async (_e, model: string | undefined) => {
  const key = store.readCredential()?.access;
  if (!key) return { error: "You are not signed in to CatChat. Sign in, then try again." };
  const headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  interface NetResult { label: string; ms: number; status?: number; note?: string; error?: string }
  const timed = async (label: string, url: string, init: RequestInit = {}): Promise<NetResult> => {
    const t = Date.now();
    try {
      const res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(120_000) });
      const body = await res.text();
      return { label, ms: Date.now() - t, status: res.status, note: res.ok ? "" : body.slice(0, 300) };
    } catch (err) {
      const e = err as Error;
      return { label, ms: Date.now() - t, error: e.name === "TimeoutError" ? "No answer in 120 seconds." : e.message };
    }
  };
  const out: NetResult[] = [];
  for (let i = 1; i <= 3; i++) out.push(await timed(`Model list ${i}`, `${CATCHAT_API}/v1/models`));
  if (model) {
    out.push(await timed(`1-token answer from ${model}`, `${CATCHAT_API}/v1/chat/completions`, {
      method: "POST", body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: "user", content: "Say OK." }] }),
    }));
  }
  return { api: CATCHAT_API, results: out };
});

// The sign-in state and the project, for the first screen.
ipcMain.handle("info", (e) => {
  const c = ctxOf(e);
  const project = c?.project ?? "";
  // A session to open after the start (a window opened for an old chat). Only once.
  const openSession = c?.openSession;
  if (c) c.openSession = undefined;
  // A key from before the MindRouter switch does not work: remove it, so the app shows the sign-in with a notice.
  let oldKeyText: string | undefined;
  try { if (oldKey.removeOldSignIn(store.agentDir())) oldKeyText = oldKey.OLD_KEY_TEXT; } catch { /* The sign-in screen shows no notice. */ }
  const cred = store.readCredential();
  // resumeProject: the app last worked in this project (not in a chat). The chat start screen offers it.
  const st = readState();
  // lastProject: the Project button opens it with one click from a chat.
  const lastFolder = realFolder(st.lastProject);
  const lastProject = lastFolder !== project ? lastFolder : undefined;
  const resumeProject = st.lastKind === "project" ? lastProject : undefined;
  return {
    project, chat: isChat(project), kind: kindOf(project), resumeProject, lastProject, openSession, signedIn: !!cred, oldKeyText, user: cred?.user, signInMethod: cred?.signInMethod, expiryDays: store.expiryDays(cred), keyExpiryDays: store.knownExpiryDays(cred),
    // The sign-in screen: the browser button for the device link (config.ts deviceLinkApi, from the MindRouter switch)
    // or the old SSO (CATCHAT_SSO=1, config.ts ssoOn), else only a pasted key from the key page.
    sso: !!deviceLinkApi() || ssoOn(), link: !!deviceLinkApi(), keyHelp: Date.now() >= MINDROUTER_SWITCH ? KEY_HELP : undefined, keyPage: keyPage(), keyPageName: auth.keyPageName(), keySteps: auth.keySteps(),
    demo: DEMO, profile: DEMO ? profileData.PROFILE : undefined,
  };
});

// Start CatChat CLI, or start it again so that pi reads a new sign-in. Resolves when CatChat CLI answers.
ipcMain.handle("start", async (e) => {
  if (fastInstalling) return { type: "response", success: false, error: "CatChat Desktop is preparing an update." };
  const c = ctxOf(e);
  if (!c?.project) return { type: "response", success: false, error: "Open a project folder first." };
  c.modeRestored = false;
  try { await activate(c); } catch (err) {
    return { type: "response", success: false, error: (err as Error).message };
  }
  await restoreMode(c);
  warmOther(c);
  return command(c, { type: "get_state" });
});

// CatChat CLI keeps the mode (ask, plan, auto, accept-edits) and ta for one session only. The app starts CatChat CLI again for each
// chat and project, so it keeps the last mode and ta in state.json and sets them again after each start.
// Before the restore, CatChat CLI sends its start state (ask). The app does not save that.
function rememberMode(c: WindowCtx, rec: RpcRecord) {
  if (!c.modeRestored || rec.type !== "extension_ui_request" || rec.method !== "setStatus" || rec.statusKey !== "catchat") return;
  try {
    const { mode, ta } = JSON.parse(rec.statusText);
    saveState({ agentMode: { ...(readState().agentMode ?? {}), mode, ta: !!ta } });
  } catch { /* Not JSON: ignore it. */ }
}
async function restoreMode(c: WindowCtx) {
  const saved = readState().agentMode;
  // A parked process can have an old mode, so set the mode and ta each time.
  if (saved) {
    // "yolo" is the old word for accept-edits.
    const mode = saved.mode === "yolo" ? "accept-edits" : saved.mode;
    await command(c, { type: "prompt", message: `/mode ${(["ask", "plan", "auto", "accept-edits"] as (string | undefined)[]).includes(mode) ? mode : "ask"}` });
    await command(c, { type: "prompt", message: `/mode ta ${saved.ta ? "on" : "off"}` });
    if (saved.thinking) await command(c, { type: "set_thinking_level", level: saved.thinking });
  }
  c.modeRestored = true;
}

// The browser sign-in, the same flow as the CLI: the MindRouter device link (from the switch), else MSU SSO
// (CatChat App Connect). The renderer shows the URL in case no browser opens.
ipcMain.handle("sign-in-sso", async (e) => {
  const c = ctxOf(e);
  const win = c?.win;
  signIn?.abort();
  signIn = new AbortController();
  try {
    const open = (url: string) => { shell.openExternal(url); toRenderer(c, "sign-in-url", url); };
    const progress = (m: string) => toRenderer(c, "sign-in-progress", m);
    const api = deviceLinkApi();
    const cred = api
      ? await auth.linkLogin({ onUrl: open, onProgress: progress, signal: signIn.signal }, { api, app: DEVICE_LINK_APPS.desktop, version: app.getVersion() })
      : await auth.ssoLogin({ onAuth: ({ url }: { url: string }) => open(url), onProgress: progress, signal: signIn.signal });
    store.saveCredential(cred);
    // The student was in the browser. Bring the app to the front for the "signed in" animation.
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
    app.focus({ steal: true });
    return { ok: true, user: cred.user, signInMethod: cred.signInMethod };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  } finally {
    signIn = undefined;
  }
});

ipcMain.on("sign-in-cancel", () => signIn?.abort());

// A key that the student made on the key page (config.ts keyPage) and pasted.
ipcMain.handle("sign-in-key", async (_e, raw: unknown) => {
  try {
    const cred = await auth.pastedKey(String(raw ?? ""), deviceLinkApi() ?? CATCHAT_API);
    store.saveCredential(cred);
    return { ok: true, user: cred.user, signInMethod: cred.signInMethod };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
});

// Sign out: stop all CatChat CLI processes and close the other windows.
ipcMain.handle("sign-out", async (e) => {
  const c = ctxOf(e);
  await stopChild();
  store.clearSignIn();
  for (const o of windows.values()) if (o !== c) o.win.close();
});

ipcMain.on("open-external", (_e, url: string) => { if (/^(https?|mailto):/.test(url)) shell.openExternal(url); });

// ---- GitHub sign-in (github.ts): a token for git push, pull, and clone. The renderer never gets the token. ----
const gitHubState = () => { const s = github.readGitHub(); return s ? { login: s.login, expiryDays: github.gitHubExpiryDays(s) } : null; };
ipcMain.handle("github-state", () => gitHubState());
ipcMain.on("github-token-page", () => shell.openExternal(github.TOKEN_URL));
ipcMain.handle("github-sign-in", async (_e, token: unknown) => {
  const r = await github.signInGitHub(String(token ?? ""));
  return "error" in r ? { error: r.error } : gitHubState();
});
ipcMain.handle("github-sign-out", () => { github.clearGitHub(); return null; });
// "Get a project from GitHub": the student's repositories, then a clone into a new folder in parent.
// The token goes only to github.com (git.ts safeConfig: no hooks, no SSH, no credential helpers of the computer).
ipcMain.handle("github-repos", () => github.listRepos());
ipcMain.handle("clone-project", async (e, parent: unknown, input: string, name: string | undefined) => {
  const r = github.repoUrl(input);
  if ("error" in r) return { error: r.error };
  const folder = String(name || r.name).replace(/[^A-Za-z0-9 ._-]+/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+/, "").trim();
  if (!folder) return { error: "Type a name for the project folder." };
  if (typeof parent !== "string" || !existsSync(parent) || !statSync(parent).isDirectory()) return { error: "Select a folder for the project first." };
  const dest = join(parent, folder);
  if (existsSync(dest)) return { error: `A folder named ${folder} is there already. Type a different name.` };
  const s = github.readGitHub();
  const onGitHub = r.url.startsWith("https://github.com/");
  let out;
  // The progress bar of the dialog: "clone-progress" events with a percent and a label.
  let last = -1;
  const onStderr = (text: string) => {
    const p = github.cloneProgress(text);
    if (p && p.percent !== last) { last = p.percent; e.sender.send("clone-progress", p); }
  };
  try { out = await gitAsync(parent, ["clone", "--progress", "--", r.url, folder], { token: onGitHub ? s?.token : undefined, user: s?.login, timeout: 600_000, onStderr }); }
  catch (err) { return { error: (err as Error).message }; }
  if (out.code !== 0) {
    rmSync(dest, { recursive: true, force: true });
    const notFound = /not found|could not read|authentication|403|401/i.test(out.stderr);
    return { error: notFound && onGitHub && !s ? "GitHub did not find the repository. If it is private, sign in to GitHub (the account menu), then try again."
      : notFound ? "GitHub did not find the repository, or your GitHub sign-in cannot read it. Check the address."
      : `git could not copy the repository: ${out.stderr.trim().split("\n").pop()}` };
  }
  return { path: dest };
});
// Reveal a project file in the file manager.
ipcMain.on("open-path", (e, path: string) => {
  const project = ctxOf(e)?.project;
  if (!project) return;
  const full = resolve(project, path);
  if (isWithin(project, full)) shell.showItemInFolder(full);
});

// ---- projects and sessions ----

// Recent projects: the folders of the CatChat CLI sessions, newest first. A folder that does not exist now is not shown.
ipcMain.handle("list-projects", () => listProjects());
async function listProjects(): Promise<RecentProject[]> {
  const { SessionManager } = await pi();
  const byCwd = new Map<string, RecentProject>();
  for (const s of (await SessionManager.listAll()) as SessionInfo[]) {
    const cwd = realFolder(s.cwd);
    if (!cwd || isChat(cwd)) continue;
    // "display" is the path with ~ for the home folder, so the list is shorter.
    const home = canonicalHome;
    const display = cwd === home ? "~" : cwd.startsWith(`${home}/`) ? `~${cwd.slice(home.length)}` : cwd;
    const p = byCwd.get(cwd) ?? { path: cwd, display, name: basename(cwd), modified: 0, sessions: 0 };
    p.sessions += 1;
    p.modified = Math.max(p.modified, new Date(s.modified).getTime());
    byCwd.set(cwd, p);
  }
  return [...byCwd.values()].filter((p) => isFolder(p.path)).sort((a, b) => b.modified - a.modified);
}

// All CatChat CLI chats (sessions), in all project folders, newest first. Each has its folder.
ipcMain.handle("list-sessions", async (e) => {
  const project = ctxOf(e)?.project;
  const { SessionManager } = await pi();
  const home = canonicalHome;
  return ((await SessionManager.listAll()) as SessionInfo[])
    .map((s) => ({ ...s, cwd: realFolder(s.cwd) ?? s.cwd }))
    .filter((s) => s.messageCount > 0 && s.cwd && (DEMO || !isDemoArea(s.cwd)))
    .sort((a, b) => new Date(b.modified).getTime() - new Date(a.modified).getTime())
    .slice(0, 100)
    .map((s) => ({
      path: s.path, name: s.name, first: s.firstMessage, modified: new Date(s.modified).getTime(), count: s.messageCount,
      cwd: s.cwd, folder: s.cwd === home ? "~" : s.cwd.startsWith(`${home}/`) ? `~${s.cwd.slice(home.length)}` : s.cwd,
      here: s.cwd === project, exists: isFolder(s.cwd), chat: isChat(s.cwd), kind: kindOf(s.cwd),
      title: readTitles()[s.path], projectName: basename(s.cwd),
      _s: s,
    }))
    .map((x, i, all) => {
      if (i === all.length - 1) queueTitles(all.slice(0, 30).filter((y) => !y.title).map((y) => y._s));
      const { _s, ...rest } = x;
      return rest;
    });
});

// ---- suggestions in the message box ----
// While the student types, a fast model completes the message (suggest.ts). The renderer shows the rest in gray,
// and Tab accepts it. The "suggest" setting can turn it off.
const suggestAbort = new Map<number, AbortController>();
ipcMain.handle("suggest", async (e, text: unknown, context: unknown) => {
  const id = e.sender.id;
  suggestAbort.get(id)?.abort();
  const ac = new AbortController();
  suggestAbort.set(id, ac);
  const key = store.readCredential()?.access;
  if (!key || typeof text !== "string" || !suggestion.suggestOn()) return "";
  return suggestion.fetchSuggestion(text, typeof context === "string" ? context : undefined, key, ac.signal);
});

// ---- settings (catchat.json, settings.ts) ----
// The terminal program and the app use the same file. A running CatChat CLI process reads it each time.
ipcMain.handle("get-settings", () => ({
  suggest: suggestion.suggestOn(),
  shareTimings: diag.shareTimings(),
  idleCompaction: idleCompact.idleSettings(settings.readSettings().idleCompaction),
}));
ipcMain.handle("set-setting", (_e, key: string, value: unknown) => {
  if (key === "suggest" && typeof value === "boolean") settings.writeSetting("suggest", value);
  else if (key === "shareTimings" && typeof value === "boolean") settings.writeSetting("shareTimings", value);
  else if (key === "idleCompaction" && value && typeof value === "object") {
    // idleSettings drops bad values, so the file gets only good values.
    settings.writeSetting("idleCompaction", idleCompact.idleSettings(value));
  } else return false;
  return true;
});

// ---- conversations (the sessions of a project) ----

// A session file of this window's folder, or undefined. Rename and delete work only on these.
async function sessionOf(c: WindowCtx | undefined, path: unknown): Promise<SessionInfo | undefined> {
  if (!c?.project || typeof path !== "string") return undefined;
  const { SessionManager } = await pi();
  const project = c.project;
  const direct = ((await SessionManager.list(project)) as SessionInfo[]).find((x) => x.path === path);
  if (direct) return direct;
  // Older sessions may live in the session directory for an alias of this project.
  return ((await SessionManager.listAll()) as SessionInfo[]).find((x) => x.path === path && realFolder(x.cwd) === project);
}

// ---- remove sensitive information from a conversation ----
// redact.ts changes the session file. Then CatChat CLI loads the session again (switch_session), so the model does not see the old text.
// The text already went to CatChat when the student sent it. This does not remove it there.

// target: { ts } (a message), { toolCallId } (a tool call and its result), or { text } (each copy of the text).
ipcMain.handle("redact-session", async (e, target: RedactTarget | undefined) => {
  const c = ctxOf(e);
  const st = await command(c, { type: "get_state" });
  const file = st.data?.sessionFile;
  if (!c || typeof file !== "string") return { ok: false, error: "This conversation is not saved yet." };
  if (st.data?.isStreaming) return { ok: false, error: "Wait until the agent is done." };
  const what = target?.text ? `"${target.text.length > 40 ? `${target.text.slice(0, 40)}...` : target.text}"` : "this message";
  if (target?.text !== undefined && target.text.length < 3) return { ok: false, error: "Select at least 3 characters." };
  // For tests: CATCHAT_DESKTOP_YES=<button index> answers the question.
  const r = process.env.CATCHAT_DESKTOP_YES ? { response: Number(process.env.CATCHAT_DESKTOP_YES) } : await dialog.showMessageBox(c.win, {
    type: "warning",
    message: `Remove ${what} from this conversation?`,
    detail: `CatChat Desktop replaces ${target?.text ? "each copy of the text" : "the message"} with "${REMOVED}" on this computer, and the agent does not see it again. ` +
      "CatChat got the text when you sent it. This does not remove it from CatChat.",
    buttons: ["Remove", "Cancel"], defaultId: 1, cancelId: 1,
  });
  if (r.response !== 0) return { ok: false, cancelled: true };
  let count: number;
  try {
    const agentDir = resolve(process.env.PI_CODING_AGENT_DIR!);
    if (!lstatSync(agentDir).isDirectory()) return { ok: false, error: "The CatChat data folder is unavailable." };
    const sessions = join(realpathSync.native(agentDir), "sessions");
    const saved = resolve(sessions, relative(join(agentDir, "sessions"), file));
    const original = readSessionFile(sessions, saved);
    if (original === undefined) return { ok: false, error: "This conversation is not saved in the sessions folder." };
    const redacted = redactSession(original, target);
    count = redacted.count;
    if (!count) return { ok: false, error: "CatChat Desktop did not find the text in this conversation." };
    replaceSessionFile(saved, redacted.text);
  } catch {
    return { ok: false, error: "CatChat Desktop could not update the saved conversation." };
  }
  // The title came from the old text. Make a new one.
  if (readTitles()[file]) { delete titles![file]; try { writeFileSync(titlesPath(), JSON.stringify(titles, null, 1)); } catch { /* No file. */ } }
  await command(c, { type: "switch_session", sessionPath: file });
  toAll("titles-updated");
  return { ok: true, count };
});

// The right-click menu of the chat when text is selected: Copy, and Remove from this conversation.
ipcMain.handle("chat-menu", (e, text: string) => new Promise((done) => {
  const c = ctxOf(e);
  let picked: string | undefined;
  Menu.buildFromTemplate([
    { label: "Copy", click: () => clipboard.writeText(text) },
    { type: "separator" as const },
    { label: "Remove from This Conversation...", click: () => { picked = "remove"; } },
  ]).popup({ window: c?.win, callback: () => done(picked) });
}));

// Rename: the app title (titles.json), which the menus show.
ipcMain.handle("rename-session", async (e, path: string, title: unknown) => {
  const clean = String(title ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!clean || !(await sessionOf(ctxOf(e), path))) return { ok: false };
  saveTitle(path, clean);
  toAll("titles-updated");
  return { ok: true };
});

// Delete: a question first. "Move to Trash" (the student can get it back) or "Delete Permanently" (for a
// conversation with sensitive information). Any session from the list, but not one that is open in another window.
ipcMain.handle("delete-session", async (e, path: string) => {
  const c = ctxOf(e);
  const { SessionManager } = await pi();
  const s = ((await SessionManager.listAll()) as SessionInfo[]).find((x) => x.path === path);
  if (!s) return { ok: false };
  for (const o of windows.values()) {
    if (o === c || !o.child) continue;
    if ((await command(o, { type: "get_state" })).data?.sessionFile === path) {
      focusWindow(o);
      return { ok: false, error: "This conversation is open in another window. Close it there first." };
    }
  }
  const r = process.env.CATCHAT_DESKTOP_YES ? { response: Number(process.env.CATCHAT_DESKTOP_YES) } : await dialog.showMessageBox(c!.win, {
    type: "warning",
    message: `Delete the conversation "${readTitles()[path] ?? (s.name || s.firstMessage || "").slice(0, 60)}"?`,
    detail: "Move to Trash: you can get it back from the trash. Delete Permanently: the conversation is gone from this computer. " +
      "Project files do not change. CatChat got the messages when you sent them. This does not remove them from CatChat.",
    buttons: ["Move to Trash", "Delete Permanently", "Cancel"], defaultId: 2, cancelId: 2,
  });
  if (r.response === 2) return { ok: false };
  try {
    if (r.response === 1) rmSync(path, { force: true }); else await shell.trashItem(path);
  } catch (err) { return { ok: false, error: (err as Error).message }; }
  if (readTitles()[path]) { delete titles![path]; try { writeFileSync(titlesPath(), JSON.stringify(titles, null, 1)); } catch { /* No file. */ } }
  toAll("titles-updated");
  return { ok: true, permanent: r.response === 1 };
});

// ---- chat titles ----

// A short title for each chat, made by the default model (Qwen) from the start of the chat.
// The titles are in titles.json in the app data folder: { "<session file>": "<title>" }.
const titlesPath = () => join(app.getPath("userData"), "titles.json");
let titles: Record<string, string> | undefined;
function readTitles(): Record<string, string> {
  if (!titles) { try { titles = JSON.parse(readFileSync(titlesPath(), "utf8")); } catch { titles = {}; } }
  return titles as Record<string, string>;
}
function saveTitle(session: string, title: string) {
  readTitles()[session] = title;
  try { writeFileSync(titlesPath(), JSON.stringify(titles, null, 1)); } catch { /* The app works without the file. */ }
}

// The chat text for the title. File lines ("[file] path" and the request after them) become "File: name".
function chatText(s: SessionInfo): string {
  return (s.allMessagesText || s.firstMessage || "")
    .replace(/\[file\] (\S[^\n]*)\n?I added (this file|these files)[^\n]*/g, (_m: string, p: string) => `File: ${basename(p)}`)
    .slice(0, 2000);
}

// Qwen thinks before it answers, so it needs some room (max_tokens). A title takes about 1 second.
async function makeTitle(text: string): Promise<string | undefined> {
  const key = store.readCredential()?.access;
  if (!key || !text.trim()) return undefined;
  const res = await fetch(`${CATCHAT_API}/v1/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: pickModelId(store.knownModelIds(), MAIN_MODELS), max_tokens: 800, temperature: 0.2,
      messages: [
        { role: "system", content: "Write a short title (3 to 6 words) for the conversation that the user gives. Reply with the title only, no quotes. Think very briefly." },
        { role: "user", content: text },
      ],
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) return undefined;
  const title = (await res.json())?.choices?.[0]?.message?.content?.replace(/<think>[\s\S]*?<\/think>/g, "").trim().replace(/^["'*#\s]+|["'*.\s]+$/g, "");
  return title && title.length <= 80 ? title : undefined;
}

// Make the missing titles in the background, a few at a time, then tell the renderer.
const titleQueue = new Map<string, SessionInfo>();
let titleRunning = 0;
function queueTitles(sessions: SessionInfo[]) {
  for (const s of sessions) if (!readTitles()[s.path] && !titleQueue.has(s.path)) titleQueue.set(s.path, s);
  pumpTitles();
}
function pumpTitles() {
  while (titleRunning < 3 && titleQueue.size) {
    const [path, s] = titleQueue.entries().next().value!;
    titleQueue.delete(path);
    titleRunning++;
    makeTitle(chatText(s))
      .then((t) => { if (t) { saveTitle(path, t); toAll("titles-updated"); } })
      .catch(() => {})
      .finally(() => { titleRunning--; pumpTitles(); });
  }
}

// After the agent is done, make a title for the open chat if it has none.
async function titleForOpenChat(c: WindowCtx) {
  const st = await command(c, { type: "get_state" });
  const file = st.data?.sessionFile;
  if (!file || readTitles()[file] || !c.project) return;
  const s = await sessionOf(c, file);
  if (s) queueTitles([s]);
}

// ---- folders, for the "new project" folder picker ----

// Places on the left of the folder picker.
function places() {
  const home = homedir();
  const list = [
    { name: "CatChat Desktop projects", path: join(home, "Documents", "CatChat") },
    { name: "Documents", path: join(home, "Documents") },
    { name: "Desktop", path: join(home, "Desktop") },
    { name: "Downloads", path: join(home, "Downloads") },
    { name: "Home", path: home },
  ];
  return list.filter((p) => isFolder(p.path) || p.name === "CatChat Desktop projects");
}

// The folders in a folder (no hidden folders, no chat folders). The picker starts in Documents/CatChat.
ipcMain.handle("list-folders", (_e, path: string | undefined) => {
  const dir = path && isFolder(path) ? path : join(homedir(), "Documents", "CatChat");
  mkdirSync(dir, { recursive: true });
  let folders: string[] = [];
  try {
    folders = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !(dir === join(homedir(), "Documents", "CatChat") && ["Chats", "Advising", "Classes"].includes(e.name)))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  } catch { /* The folder cannot be read. */ }
  const parent = dirname(dir);
  return { path: dir, parent: parent !== dir ? parent : undefined, folders, places: places(), sep: process.platform === "win32" ? "\\" : "/" };
});

// A new folder in the picker. Letters, digits, spaces, dots, - and _ only.
ipcMain.handle("make-folder", (_e, parent: string, name: unknown) => {
  const clean = String(name ?? "").replace(/[^A-Za-z0-9 ._-]+/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+/, "").trim();
  if (!clean) return { error: "Type a name for the folder." };
  const path = join(parent, clean);
  if (existsSync(path)) return { error: `A folder named ${clean} is there already.` };
  try { mkdirSync(path, { recursive: true }); } catch (e) { return { error: `CatChat Desktop could not make the folder: ${(e as Error).message}` }; }
  return { path };
});

// Advising: the advising folder. The renderer then calls "start", and "new_session" for a new advising session.
ipcMain.handle("advising", (e) => {
  if (!DEMO) return { ok: false, error: "Advising is only in the demo (CatChat Desktop --demo-mode)." };
  mkdirSync(ADVISING_ROOT, { recursive: true });
  return moveTo(ctxOf(e), ADVISING_ROOT);
});

// Classes: the overview folder, or the folder of one class (only the mock classes in classes.ts).
ipcMain.handle("classes", (e, code: string | undefined) => {
  if (!DEMO) return { ok: false, error: "Classes is only in the demo (CatChat Desktop --demo-mode)." };
  const c = code ? (classesData.CLASSES as { code: string }[]).find((x) => x.code === code) : undefined;
  if (code && !c) return { ok: false, error: `There is no class ${code}.` };
  const folder = c ? join(CLASSES_ROOT, c.code) : CLASSES_ROOT;
  mkdirSync(folder, { recursive: true });
  return moveTo(ctxOf(e), folder);
});

// The data for the Classes panels: the classes, the upcoming work, the term dates, and the linked project.
ipcMain.handle("class-info", (e) => {
  const folder = ctxOf(e)?.project;
  const code = folder && isClasses(folder) && folder !== CLASSES_ROOT ? basename(folder) : undefined;
  const link = code ? classesData.classLink(folder) : undefined;
  return { term: classesData.TERM, classes: classesData.summaries(), upcoming: classesData.upcoming(14), code, link: link && isFolder(link) ? link : undefined };
});

// Link a project folder to the open class (project.json in the class folder). No path: remove the link.
ipcMain.handle("link-class-project", (e, path: string | undefined) => {
  const folder = ctxOf(e)?.project;
  if (!folder || !isClasses(folder) || folder === CLASSES_ROOT) return { ok: false };
  const file = join(folder, "project.json");
  if (!path) { try { writeFileSync(file, "{}"); } catch { /* No link. */ } return { ok: true }; }
  if (!isFolder(path)) return { ok: false, error: `The folder ${path} does not exist.` };
  writeFileSync(file, JSON.stringify({ path }, null, 1));
  return { ok: true };
});

// A new chat: a new chat folder. The renderer then calls "start".
ipcMain.handle("new-chat", async (e) => moveTo(ctxOf(e), await newChatFolder()));

ipcMain.handle("pick-folder", async (e) => {
  const r = await dialog.showOpenDialog(ctxOf(e)?.win as BrowserWindow, { title: "Open a project folder", properties: ["openDirectory", "createDirectory"] });
  return r.canceled ? undefined : r.filePaths[0];
});

const UNSAFE_PROJECT = "Open a project folder, not your home folder, a folder above it, or a disk root.";

// Change the project of a window. The renderer then calls "start", which starts CatChat CLI in the new folder.
// sessionPath: an old chat to open there.
ipcMain.handle("open-project", async (e, path: string, sessionPath: string | undefined) => {
  return moveTo(ctxOf(e), path, sessionPath);
});

// Move a window to a folder. If another window has the folder, bring that window to the front (and open the
// session there). The renderer gets { moved: true } and does nothing.
function moveTo(c: WindowCtx | undefined, path: string, sessionPath?: string) {
  const folder = realFolder(path);
  if (!folder) return { ok: false, error: `The folder ${path} does not exist.` };
  path = folder;
  if (osSandbox.unsafeProject(path)) return { ok: false, error: UNSAFE_PROJECT };
  const other = windowFor(path);
  if (other && other !== c) {
    focusWindow(other);
    if (sessionPath) toRenderer(other, "open-session", sessionPath);
    return { ok: false, moved: true };
  }
  if (!c) return { ok: false, error: "No window." };
  if (c.project !== path) resetPreview(c);
  c.project = path;
  saveState(isChat(path) ? { lastKind: kindOf(path) } : { lastProject: path, lastKind: "project" });
  c.win.setTitle(titleFor(path));
  buildMenu();
  saveWindows();
  return { ok: true, path };
}

function focusWindow(c: WindowCtx) {
  if (c.win.isMinimized()) c.win.restore();
  c.win.show();
  c.win.focus();
}

// Open a folder in a new window (or bring its window to the front). No folder: a new chat.
// sessionPath: an old chat to open in the window.
ipcMain.handle("open-in-window", async (_e, path: string | undefined, sessionPath: string | undefined) => {
  const folder = realFolder(path);
  if (path && !folder) return { ok: false, error: `The folder ${path} does not exist.` };
  path = folder;
  if (path && osSandbox.unsafeProject(path)) {
    dialog.showErrorBox("CatChat Desktop", UNSAFE_PROJECT);
    return { ok: false, error: UNSAFE_PROJECT };
  }
  const other = path && windowFor(path);
  if (other) {
    focusWindow(other);
    if (sessionPath) toRenderer(other, "open-session", sessionPath);
    return { ok: true };
  }
  createWindow(path || (await newChatFolder()), { openSession: sessionPath, cascade: true });
  return { ok: true };
});

// ---- window ----

// The app state between launches (the last project), in the app data folder.
const statePath = () => join(app.getPath("userData"), "state.json");
function readState(): AppState {
  try { return JSON.parse(readFileSync(statePath(), "utf8")); } catch { return {}; }
}
function saveState(data: AppState) {
  try {
    mkdirSync(dirname(statePath()), { recursive: true });
    writeFileSync(statePath(), JSON.stringify({ ...readState(), ...data }, null, 2));
  } catch { /* The app works without it. */ }
}

// The windows at start. A folder on the command line opens as a project, in one window.
// Without one, the windows from the last run open again (each folder must still exist). Else a new chat.
async function startWindows() {
  const state = readState();
  const lastProject = realFolder(state.lastProject);
  if (lastProject && lastProject !== state.lastProject) saveState({ lastProject });
  const arg = process.argv.slice(app.isPackaged ? 1 : 2).find((a) => !a.startsWith("-") && a !== ".");
  const folder = realFolder(arg);
  if (folder) {
    if (!osSandbox.unsafeProject(folder)) return [{ project: folder, bounds: SNAPSHOT ? undefined : fitBounds(state.window) }];
    dialog.showErrorBox("CatChat Desktop", UNSAFE_PROJECT);
  }
  if (!SNAPSHOT) {
    const seen = new Set<string>();
    const saved = (state.windows ?? [])
      .map((w) => ({ ...w, project: realFolder(w?.project) }))
      .filter((w): w is SavedWindow & { project: string } => !!(w.project && !osSandbox.unsafeProject(w.project) && (DEMO || !isDemoArea(w.project)) && !seen.has(w.project) && seen.add(w.project)));
    if (saved.length) return saved.map((w) => ({ project: w.project, bounds: fitBounds(w) }));
  }
  return [{ project: await newChatFolder(), bounds: SNAPSHOT ? undefined : fitBounds(state.window) }];
}

// ---- application menu ----
// Most items send an action to the renderer ("menu" event), which does the same thing as the button.
// The renderer sends its state ("menu-state"): the permissions, the options, busy, and chat or project.
// The menu shows the state of the focused window. It is built again when another window gets the focus.
ipcMain.on("menu-state", (e, st: MenuState) => {
  const c = ctxOf(e);
  if (!c || JSON.stringify(st) === JSON.stringify(c.menuState)) return;
  c.menuState = st;
  if (c === focusedCtx()) buildMenu();
});
const act = (action: string) => () => toRenderer(focusedCtx(), "menu", action);
const SITE = "https://catatui.cs.montana.edu";

// The About window. The standard macOS About panel shows the Electron icon in development, so the app
// shows its own window with the CatChat Desktop icon.
function showAbout() {
  let cli = "";
  try { cli = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version; } catch { /* Not in a package. */ }
  dialog.showMessageBox(focusedCtx()?.win as BrowserWindow, {
    title: "About CatChat Desktop",
    message: "CatChat Desktop",
    detail: `Version ${app.getVersion()}${cli ? ` (CatChat CLI ${cli})` : ""}\nMontana State University\n${SITE}`,
    icon: nativeImage.createFromPath(ICON),
    buttons: ["OK", "Website"],
    defaultId: 0,
  }).then((r) => { if (r.response === 1) shell.openExternal(SITE); });
}

async function buildMenu() {
  const mac = process.platform === "darwin";
  const c = focusedCtx();
  const st: MenuState = c?.menuState ?? { mode: "ask", busy: false, chat: true };
  const project = c?.project;
  const recent = (await listProjects().catch(() => [])).slice(0, 10);
  const inProject = project && !isChat(project);
  const option = (key: string, label: string) => ({ label, type: "checkbox" as const, checked: !!st[key], click: (item: Electron.MenuItem) => act(`option:${key}:${item.checked ? "on" : "off"}`)() });
  const perm = (m: string, label: string) => ({ label, type: "radio" as const, checked: st.mode === m, click: act(`mode:${m}`) });
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{
      label: "CatChat Desktop",
      submenu: [
        { label: "About CatChat Desktop", click: showAbout },
        { type: "separator" as const },
        { label: "Settings...", accelerator: "Cmd+,", click: act("settings") },
        { type: "separator" as const },
        { label: "Sign Out", click: act("sign-out") },
        { type: "separator" as const },
        { role: "services" },
        { type: "separator" as const },
        { role: "hide", label: "Hide CatChat Desktop" }, { role: "hideOthers" }, { role: "unhide" },
        { type: "separator" as const },
        { role: "quit", label: "Quit CatChat Desktop" },
      ],
    }] as MenuItemConstructorOptions[] : []),
    {
      label: "File",
      submenu: [
        { label: "New Chat", accelerator: "CmdOrCtrl+N", enabled: !st.busy, click: act("new-chat") },
        { label: "New Project...", accelerator: "CmdOrCtrl+Shift+N", enabled: !st.busy, click: act("new-project") },
        { label: "New Window", accelerator: "CmdOrCtrl+Alt+N", click: async () => createWindow(await newChatFolder(), { cascade: true }) },
        { label: "New Conversation", accelerator: mac ? "Cmd+Ctrl+N" : "Ctrl+Alt+Shift+N", enabled: !st.busy && !!inProject, click: act("new-chat-here") },
        ...(DEMO ? [
          { label: "Advising", accelerator: "CmdOrCtrl+Shift+A", enabled: !st.busy, click: act("advising") },
          { label: "Classes", accelerator: "CmdOrCtrl+Shift+C", enabled: !st.busy, click: act("classes") },
        ] : []),
        { type: "separator" as const },
        { label: "Open Project...", accelerator: "CmdOrCtrl+O", enabled: !st.busy, click: act("all-projects") },
        { label: "Show All History...", accelerator: "CmdOrCtrl+Y", enabled: !st.busy, click: act("history") },
        {
          label: "Open Recent Project",
          enabled: !st.busy && recent.length > 0,
          submenu: recent.length ? recent.map((p) => ({ label: p.name, sublabel: p.display, click: act(`open:${p.path}`) })) : [{ label: "None", enabled: false }],
        },
        { type: "separator" as const },
        { label: mac ? "Show Project in Finder" : "Show Project in Explorer", enabled: !!inProject, click: () => shell.showItemInFolder(project!) },
        { label: "Close Project", accelerator: "CmdOrCtrl+Shift+W", enabled: !st.busy && !!inProject, click: act("close-project") },
        { type: "separator" as const },
        // On macOS, Settings is in the CatChat Desktop menu.
        ...(mac ? [] : [{ label: "Settings...", accelerator: "Ctrl+,", click: act("settings") }, { type: "separator" as const }]),
        mac ? { role: "close" } : { role: "quit" },
      ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { label: "Show Files", type: "checkbox" as const, checked: st.tree !== false, accelerator: "CmdOrCtrl+B", enabled: !!inProject, click: act("toggle-tree") },
        { label: "Web Preview", accelerator: "CmdOrCtrl+Shift+P", enabled: !!st.webApp, click: act("preview") },
        { type: "separator" as const },
        { label: "Next Area", accelerator: "F6", click: act("next-area") },
        { label: "Previous Area", accelerator: "Shift+F6", click: act("prev-area") },
        { type: "separator" as const },
        { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" },
        { type: "separator" as const },
        { role: "togglefullscreen" },
        { type: "separator" as const },
        { role: "toggleDevTools" },
      ],
    },
    {
      label: "Agent",
      submenu: [
        { label: "Stop", accelerator: "CmdOrCtrl+.", enabled: !!st.busy, click: act("stop") },
        { label: "Undo Last Request", accelerator: "CmdOrCtrl+Alt+Z", enabled: !st.busy && !!st.canUndo, click: act("undo") },
        { type: "separator" as const },
        { label: "Permissions", enabled: false },
        perm("ask", "Ask"), perm("plan", "Plan"), perm("auto", "Auto"), perm("accept-edits", "Accept Edits"),
        { type: "separator" as const },
        { label: "Options", enabled: false },
        option("ta", "Teaching Assistant"), option("sandbox", "Sandbox"), option("ste", "Simple English"),
        { type: "separator" as const },
        {
          label: "Thinking",
          enabled: (st.thinkingLevels ?? []).length > 1,
          submenu: (st.thinkingLevels ?? []).length > 1
            ? st.thinkingLevels!.map((l) => ({ label: l, type: "radio" as const, checked: st.thinking === l, click: act(`thinking:${l}`) }))
            : [{ label: "This model does not think", enabled: false }],
        },
        { label: "Next Thinking Level", accelerator: "CmdOrCtrl+Shift+T", enabled: (st.thinkingLevels ?? []).length > 1, click: act("next-thinking") },
      ],
    },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        { label: "What CatChat Desktop Can Do", click: act("help") },
        { label: "Send Feedback...", click: act("feedback") },
        { label: "Diagnostics", click: act("diagnostics") },
        ...(checkUpdates ? [{ label: "Check for Updates...", click: () => void showDesktopUpdate() }] : []),
        ...(fastChannel ? [{
          label: "Show Update Logs",
          click: () => {
            const logs = fastUpdateLogFolder(app.getPath("userData"));
            mkdirSync(logs, { recursive: true });
            void shell.openPath(logs);
          },
        }] : []),
        { label: "CatChat Desktop Website", click: () => shell.openExternal(SITE) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// The window place and size from the last run, if it still fits on a screen. The screens can change between
// runs (a laptop without its second screen). If the title bar is not on a screen now, the window opens centered on
// the main screen. If the window is larger than its screen now, it gets smaller.
function fitBounds(b: SavedWindow | undefined): (Electron.Rectangle & { maximized: boolean }) | undefined {
  if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) return undefined;
  const area = screen.getAllDisplays().map((d) => d.workArea).find((a) =>
    // The top 40 pixels of the window (the title bar) must be on this screen, at least 120 pixels wide.
    Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x) >= 120 && b.y >= a.y && b.y + 40 <= a.y + a.height);
  if (!area) return undefined;
  const width = Math.min(b.width, area.width);
  const height = Math.min(b.height, area.height);
  return {
    x: Math.max(area.x, Math.min(b.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(b.y, area.y + area.height - height)),
    width, height, maximized: !!b.maximized,
  };
}

// Save the open windows (folder, place, size) when a window moves, changes size, or changes its folder, and at quit.
// When the last window closes, the list keeps it, so the next start opens it again.
let quitting = false;
let windowsTimer: ReturnType<typeof setTimeout> | undefined;
function saveWindows(now = false) {
  if (SNAPSHOT || quitting) return;
  clearTimeout(windowsTimer);
  const save = () => {
    const list = [...windows.values()].filter((c) => c.project && !c.win.isDestroyed())
      .map((c) => ({ project: c.project, ...c.win.getNormalBounds(), maximized: c.win.isMaximized() }));
    if (list.length) saveState({ windows: list, window: list[0] });
  };
  if (now) save(); else windowsTimer = setTimeout(save, 500);
}
app.on("before-quit", () => { saveWindows(true); quitting = true; });

// A new window for a folder. cascade: put it a little below and right of the focused window.
function createWindow(project: string, { bounds, openSession, cascade }: { bounds?: Electron.Rectangle & { maximized?: boolean }; openSession?: string; cascade?: boolean } = {}) {
  const from = cascade ? focusedCtx()?.win : undefined;
  if (from && !bounds) {
    const b = from.getNormalBounds();
    bounds = fitBounds({ x: b.x + 28, y: b.y + 28, width: b.width, height: b.height });
  }
  const win = new BrowserWindow({
    show: !SNAPSHOT,
    width: bounds?.width ?? 1000,
    height: bounds?.height ?? 760,
    ...(bounds ? { x: bounds.x, y: bounds.y } : {}),
    minWidth: 520,
    minHeight: 400,
    title: titleFor(project),
    backgroundColor: "#101317",
    icon: ICON,
    // webviewTag: the web preview in the side panel. "will-attach-webview" below makes each webview safe.
    webPreferences: { preload: join(HERE, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: true },
  });
  const c: WindowCtx = { win, project, child: undefined, changed: new Map(), modeRestored: false, menuState: undefined, openSession };
  const id = win.webContents.id;
  windows.set(id, c);
  if (project && !isChat(project)) saveState({ lastProject: project, lastKind: "project" });
  if (bounds?.maximized) win.maximize();
  win.on("move", () => saveWindows());
  win.on("resize", () => saveWindows());
  win.on("focus", () => buildMenu());
  // The window title is "CatChat Desktop - <folder>" (titleFor), not the page title.
  win.on("page-title-updated", (e) => e.preventDefault());
  win.on("closed", () => {
    // The window's CatChat CLI process stays parked (a fast start if the folder opens again).
    const wasLast = windows.size === 1;
    resetPreview(c);
    windows.delete(id);
    if (!wasLast) saveWindows(true);
    buildMenu();
  });
  // Links in answers open in the normal browser, not in the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (url !== win.webContents.getURL()) {
      e.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });
  win.loadFile(join(HERE, "dist", "index.html"));
  saveWindows();
  return c;
}

// For tests: CATCHAT_DESKTOP_SNAPSHOT=out.png runs with a hidden window, sends CATCHAT_DESKTOP_PROMPT,
// saves a screenshot when the agent is done or a dialog opens (or after 90 seconds), then quits.
const SNAPSHOT = process.env.CATCHAT_DESKTOP_SNAPSHOT;

// The app icon (build/icon.png, the cat speech bubble on MSU blue, from assets/logo.svg). Packaging (milestone 6) makes .icns and .ico from it.
// In development, Electron shows its own icon unless the app sets this one.
const ICON = join(HERE, "build", "icon.png");
app.setName("CatChat Desktop");

// HTML widgets (show_widget type "html"): the model's page is served at catchat-widget://frame/<id>, with a strict
// Content-Security-Policy: inline scripts and styles only, no network. The renderer shows it in a sandboxed iframe
// (allow-scripts only), so it cannot reach the app. The page sends its answer with catchat.submit(data) (postMessage).
protocol.registerSchemesAsPrivileged([
  { scheme: "catchat-widget", privileges: { standard: true, secure: true } },
  { scheme: PREVIEW_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);
const widgetPages = new Map<string, string>();
const WIDGET_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:";
const WIDGET_BRIDGE = `<script>window.catchat = { submit: (data) => parent.postMessage({ catchatWidget: true, data }, "*") };
addEventListener("load", () => {
  // The height of the content (the lowest element), not of the frame. A page with height: 100% would grow without end.
  const send = () => { let h = 0; for (const e of document.body.querySelectorAll("*")) h = Math.max(h, e.getBoundingClientRect().bottom); parent.postMessage({ catchatWidget: true, height: Math.ceil(h + 12) }, "*"); };
  send(); setTimeout(send, 300); new MutationObserver(send).observe(document.body, { subtree: true, childList: true, attributes: true });
});</script>`;
ipcMain.handle("widget-frame", (_e, html: unknown) => {
  const id = randomUUID();
  widgetPages.set(id, String(html ?? ""));
  if (widgetPages.size > 200) widgetPages.delete(widgetPages.keys().next().value!);
  return `catchat-widget://frame/${id}`;
});
// For tests: keep the app data (state.json) in a different folder, so tests do not change the real app data.
if (process.env.CATCHAT_DESKTOP_USER_DATA) app.setPath("userData", process.env.CATCHAT_DESKTOP_USER_DATA);
// The first start after catai: copy the old app data (the windows, the chat titles, the settings of the window).
// The old app was named "catai". Change the old project folder Documents/catai to Documents/CatChat in the JSON files.
if (!process.env.CATCHAT_DESKTOP_USER_DATA) {
  const oldData = join(app.getPath("appData"), "catai");
  const newData = app.getPath("userData");
  if (isFolder(oldData) && !existsSync(newData)) {
    try {
      cpSync(oldData, newData, { recursive: true, filter: (src) => !/(Cache|GPUCache|Code Cache|Crashpad|blob_storage)$/.test(src) });
      const oldDocs = JSON.stringify(join(homedir(), "Documents", "catai")).slice(1, -1);
      const newDocs = JSON.stringify(join(homedir(), "Documents", "CatChat")).slice(1, -1);
      for (const f of ["state.json", "titles.json"]) {
        const p = join(newData, f);
        if (existsSync(p)) writeFileSync(p, readFileSync(p, "utf8").split(oldDocs).join(newDocs));
      }
    } catch (e) { console.error(`CatChat Desktop could not copy the old catai app data: ${(e as Error).message}`); }
  }
}

// Each preview guest is sandboxed and can only navigate within its assigned preview session.
app.on("web-contents-created", (_e, contents) => {
  contents.on("render-process-gone", (_ev, d) => console.error(`CatChat Desktop: ${contents.getType()} renderer gone: ${d.reason} (exit ${d.exitCode}) ${contents.getURL()}`));
  contents.on("console-message", (ev) => { if (ev.level === "error") console.error(`CatChat Desktop: ${contents.getType()} console: ${ev.message} (${ev.sourceId}:${ev.lineNumber})`); });
  contents.on("will-attach-webview", (ev, prefs, params) => {
    const c = windows.get(contents.id);
    const src = params.src ?? "";
    const preview = c?.preview;
    const staticPage = preview && params.partition === preview.partition && src.startsWith(`${preview.origin}/`);
    const serverPage = params.partition === SERVER_PREVIEW_PARTITION && isLocalUrl(src);
    if (!c || (!staticPage && !serverPage)) {
      ev.preventDefault();
      return;
    }
    delete prefs.preload;
    prefs.nodeIntegration = false;
    prefs.nodeIntegrationInSubFrames = false;
    prefs.contextIsolation = true;
    prefs.sandbox = true;
    prefs.webSecurity = true;
    prefs.allowRunningInsecureContent = false;
  });
  contents.on("did-attach-webview", (_event, guest) => {
    const c = windows.get(contents.id);
    const preview = c?.preview && guest.session === session.fromPartition(c.preview.partition) ? c.preview : undefined;
    const allowed = (url: string) => preview
      ? c?.preview === preview && url.startsWith(`${preview.origin}/`)
      : isLocalUrl(url);
    guest.on("will-frame-navigate", (event) => {
      if (allowed(event.url)) return;
      event.preventDefault();
      if (event.isMainFrame && !preview && /^https?:/i.test(event.url)) shell.openExternal(event.url);
    });
    guest.on("will-redirect", (event) => {
      if (!allowed(event.url)) event.preventDefault();
    });
    guest.setWindowOpenHandler(({ url }) => {
      if (!preview && /^https?:/i.test(url)) shell.openExternal(url);
      return { action: "deny" };
    });
  });
});

app.whenReady().then(async () => {
  session.fromPartition(SERVER_PREVIEW_PARTITION).webRequest.onBeforeRequest(({ url, resourceType }, done) => {
    done({ cancel: /^file:/i.test(url) || (resourceType === "mainFrame" && !isLocalUrl(url)) });
  });
  protocol.handle("catchat-widget", (req) => {
    const id = new URL(req.url).pathname.replace(/^\//, "");
    const html = widgetPages.get(id);
    if (html === undefined) return new Response("Not found", { status: 404 });
    const page = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m: string) => `${m}${WIDGET_BRIDGE}`) : `${WIDGET_BRIDGE}${html}`;
    return new Response(page, { headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": WIDGET_CSP } });
  });
  if (process.platform === "darwin") app.dock?.setIcon(ICON);
  const first = (await startWindows()).map((w) => createWindow(w.project, { bounds: w.bounds }))[0];
  buildMenu();
  if (SNAPSHOT) snapshot(first.win);
  else if (checkUpdates) {
    void checkForDesktopUpdate();
    setInterval(() => void checkForDesktopUpdate(), DAY).unref();
  }
});

async function snapshot(win: BrowserWindow) {
  snapshotWin = win;
  const { writeFileSync } = await import("node:fs");
  const prompt = process.env.CATCHAT_DESKTOP_PROMPT;
  await new Promise((r) => win.webContents.once("did-finish-load", r as () => void));
  await new Promise((r) => setTimeout(r, Number(process.env.CATCHAT_DESKTOP_WAIT ?? 3000)));
  if (prompt) {
    await win.webContents.executeJavaScript(`(() => {
      const t = document.querySelector(".composer textarea");
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      set.call(t, ${JSON.stringify(prompt)}); t.dispatchEvent(new Event("input", { bubbles: true }));
      t.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    })()`);
    const until = Date.now() + 90_000;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 1000));
      // CATCHAT_DESKTOP_ANSWER=1 clicks the first option of each dialog (for example "Yes").
      if (process.env.CATCHAT_DESKTOP_ANSWER) await win.webContents.executeJavaScript(`document.querySelector(".window-buttons .btn.default")?.click()`);
      if (await win.webContents.executeJavaScript(`!!document.querySelector(".dialog") || !document.querySelector(".working")`)) break;
    }
  }
  // CATCHAT_DESKTOP_MENU="Agent>Plan ;; File>New Project..." clicks application menu items. It also prints
  // the labels and the states of the Agent menu, so a test can read them.
  for (const path of (process.env.CATCHAT_DESKTOP_MENU ?? "").split(";;").map((x) => x.trim()).filter(Boolean)) {
    let items = Menu.getApplicationMenu()?.items ?? [];
    let item: Electron.MenuItem | undefined;
    for (const label of path.split(">")) {
      item = items.find((i) => i.label === label);
      items = item?.submenu?.items ?? [];
    }
    if (item) item.click(); else console.log(`menu item not found: ${path}`);
    await new Promise((r) => setTimeout(r, Number(process.env.CATCHAT_DESKTOP_AFTER ?? 1500)));
  }
  if (process.env.CATCHAT_DESKTOP_MENU) {
    const agent = Menu.getApplicationMenu()?.items.find((i) => i.label === "Agent");
    console.log(`menu Agent: ${agent?.submenu!.items.filter((i) => i.type !== "separator").map((i) => `${i.label}${i.checked ? "*" : ""}${i.enabled ? "" : "(off)"}`).join(", ")}`);
  }
  // CATCHAT_DESKTOP_JS runs JavaScript in the page first (for example to type in a field).
  if (process.env.CATCHAT_DESKTOP_JS) await win.webContents.executeJavaScript(process.env.CATCHAT_DESKTOP_JS);
  // CATCHAT_DESKTOP_FRAME_JS runs JavaScript in the first widget frame (catchat-widget://).
  if (process.env.CATCHAT_DESKTOP_FRAME_JS) {
    const f = win.webContents.mainFrame.framesInSubtree.find((x) => x.url.startsWith("catchat-widget:"));
    if (f) await f.executeJavaScript(process.env.CATCHAT_DESKTOP_FRAME_JS);
    await new Promise((r) => setTimeout(r, Number(process.env.CATCHAT_DESKTOP_AFTER ?? 1000)));
  }
  // CATCHAT_DESKTOP_CLICK="a ;; b" clicks each element in turn before the screenshot (for example the model chip).
  for (const sel of (process.env.CATCHAT_DESKTOP_CLICK ?? "").split(";;").map((x) => x.trim()).filter(Boolean)) {
    await win.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(sel)})?.click()`);
    await new Promise((r) => setTimeout(r, 2000));
  }
  await new Promise((r) => setTimeout(r, 1000));
  // The open windows, for tests: the title and the folder of each.
  console.log(`windows: ${[...windows.values()].map((c) => `${c.win.getTitle()} [${basename(c.project)}] child=${!!c.child}`).join(" | ")}`);
  writeFileSync(SNAPSHOT!, (await win.webContents.capturePage()).toPNG());
  app.quit();
}

app.on("window-all-closed", () => {
  signIn?.abort();
  for (const e of pool.values()) e.proc.stdin.end();
  app.quit();
});
