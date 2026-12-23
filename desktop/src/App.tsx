import { marked } from "marked";
import type * as React from "react";
import { createContext, useContext, useEffect, useReducer, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import logo from "./logo.png";
import { FileIcon, FolderIcon } from "./icons.tsx";
import { PlanCard, Widget } from "./widgets.tsx";
import { isLocalUrl } from "../webapp.ts";
import { closeDialog, EDITOR_PREFIX, explainError, initialState, KEY_ERROR, keyRejected, networkFailed, shouldRestart, itemsFromMessages, notice, plain, reduce, resultText, toolSummary, WIDGET_PREFIX, widgetAnswer, type ChatState, type Compacting, type Item as ChatItem } from "./chat.ts";
import { editors, isEditable, TextEditor, type EditSpec } from "./editor.tsx";
import type { PlanSpec, WidgetSpec } from "./widgets.tsx";
import { announce, ErrorText, fieldError, tabKeys, useModal } from "./a11y.tsx";

// The shapes that the app reads from main.ts (the IPC handlers). The pi RPC records stay `any` (bridge.d.ts).
type Rec = any;
type Action = { type: "local"; fn: (s: ChatState) => ChatState } | { type: "event"; rec: Rec };
type Local = (fn: (s: ChatState) => ChatState) => void;
type ToolItem = Extract<ChatItem, { kind: "tool" }>;
type UserItem = Extract<ChatItem, { kind: "user" }>;
type AssistantItem = Extract<ChatItem, { kind: "assistant" }>;
type NoticeItem = Extract<ChatItem, { kind: "notice" }>;
// "Remove from this conversation": one message, a tool call, or each copy of a text (redactSession).
type RemoveTarget = { ts: number } | { toolCallId: string } | { text: string };
// An app error for the feedback form (feedback-open in main.ts).
interface AppErr { text?: string; crash?: boolean; main?: boolean }
interface Thinking { level?: string; levels: string[] }
type SideTab = { type: "web"; url?: string; at?: number } | { type: "file"; path: string; changes?: number };
interface SideState { tabs: SideTab[]; active?: string }
interface Server { tool: string; command: string; port: number }
interface WebApp { server?: Server; pages?: string[] }
// file-tree: the project files, the git status by path, and the files that the agent changed.
interface Tree { files: string[]; emptyDirs?: string[]; status: Record<string, string>; agent: string[]; git: boolean; webApp?: WebApp }
// list-sessions: a chat, a project, or the advising session, newest first.
interface Session {
  path: string; cwd: string; kind: string; name?: string; first?: string; title?: string; projectName: string;
  modified: number; count: number; here?: boolean; exists?: boolean;
}
// list-projects: a recent project.
interface Project { path: string; display?: string; name: string; modified: number; sessions: number }
// The demo student profile (profile.ts).
interface Profile {
  first_name: string; last_name: string; student_id: string; standing: string; academic_standing: string; major: string; college: string;
  contacts: { role: string; name: string; email: string; office: string; hours: string }[];
  events: { title: string; date: string; place: string }[];
  balance: { item: string; due: string; amount: number }[];
  payment_url: string;
}
// info: the sign-in state and the folder of this window.
interface AppInfo {
  project: string; chat?: boolean; kind?: string; resumeProject?: string; lastProject?: string; openSession?: string;
  signedIn?: boolean; oldKeyText?: string; user?: string; signInMethod?: "link" | "paste"; expiryDays?: number; keyExpiryDays?: number; demo?: boolean; profile?: Profile;
  // The sign-in screen (config.ts ssoOn and keyPage, auth.ts keySteps).
  sso?: boolean; link?: boolean; keyHelp?: string; keyPage?: string; keyPageName?: string; keySteps?: string[];
}
// The model of the agent (pi get_state, get_available_models).
interface Model { id: string; provider: string; name?: string }
// The mode and the options (the "catchat" status from CatChat CLI).
interface AgentState { mode: string; modes: string[]; flags: string[]; help: Record<string, string>; [flag: string]: any }
// The actions on a project file (FileActions).
interface FileActionSet {
  canLaunch: (p: string) => boolean;
  canDiff: (p: string) => boolean;
  launch: (p: string) => unknown;
  open: (p: string) => unknown;
  view: (p: string) => unknown;
  diff: (p: string) => unknown;
  audit: (p: string, folder: boolean) => unknown;
}
// A folder of the tree. Empty folders ("a/b") have no files.
interface TreeNode { dirs: Map<string, TreeNode>; files: string[] }
// The demo classes (classes.ts), for the Classes panels.
interface ClassSummary { code: string; title: string; instructor: string; meets: string; room: string; grade: number; letter: string; next?: { name: string; in_days: number } }
interface ClassData {
  term: { name: string }; classes: ClassSummary[]; code?: string; link?: string;
  upcoming: { work: { course: string; name: string; in_days: number }[]; term_dates: { what: string; in_days: number }[] };
}
// The editor focus (editor.ts in CatChat CLI): the file and the selection, or null for no file.
type FocusInfo = object | null;
// A feedback form (feedback-open).
interface FeedbackData { kind: string; conversation?: string; screenshot?: string; netid?: string; trace?: string; requestLog?: string; samples?: string }
type Preview = "error" | "requests" | "raw" | "conversation" | "screenshot";
// openProject: an error text, MOVED (another window has the folder), or undefined (it is open here).
type OpenResult = string | typeof MOVED | undefined;
type OnRemove = (target: RemoveTarget) => void;
type OnReport = (err: AppErr, ts?: number) => void;
type OnWidgetAnswer = (req: Rec, data: unknown) => void;
type OnOpenView = (view: string, course?: string) => unknown;
// file-view: the changes of a file. before: the text before the changes.
interface FileDiff { error?: string; status?: string; base?: string; before?: string; binary?: boolean; big?: boolean }
// An .xlsx sheet (excel.ts excelGrid). A cell: the value, the formula, a number, bold.
interface Cell { v: string | number; f?: string; n?: boolean; b?: boolean }
interface Sheet { name: string; cells: (Cell | null)[][]; cut?: boolean; rows?: number; cols?: number }
// file-read: a file for the side panel.
interface FileData { error?: string; size?: number; image?: string; sheets?: Sheet[]; binary?: boolean; big?: boolean; text?: string; full?: string }
// file-preview: a file card in the chat.
interface FileCardData { error?: string; size: number; binary?: boolean; image?: string; text?: string }
// list-folders: a folder in the folder picker.
interface FolderList { path: string; parent?: string; folders: string[]; places: { name: string; path: string }[]; sep: string }
// github-repos: the repositories of the student, or an error.
interface Repo { fullName: string; name: string; private?: boolean; description?: string; updated: string }
interface RepoError { error: string }
// github-state: null when not signed in.
interface GitHubState { login: string; expiryDays?: number }
// get-settings (settings.ts).
interface IdleSettings { enabled: boolean; minutes: number; percent: number }
interface Settings { suggest: boolean; shareTimings?: boolean; idleCompaction: IdleSettings }
// a11y_check: one file of the audit.
interface A11yFile { path: string; error?: string; findings: { level: string; text: string }[]; summary?: string }
// An Electron <webview>: the methods and the events that the web preview uses.
interface Webview extends HTMLWebViewElement { reload(): void; goBack(): void; goForward(): void; openDevTools(): void }
type WebviewMethod = "reload" | "goBack" | "goForward" | "openDevTools";
type DidNavigate = Event & { url: string };
type DidFailLoad = Event & { errorCode: number; errorDescription: string; isMainFrame: boolean };

const api = window.catchat;
// The project folder, for short paths in tool cards. It does not change while the app runs.
let PROJECT = "";

// Model output can contain HTML. Show it as text, so a page in an answer cannot run or load anything.
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
marked.use({ renderer: { html: ({ text }: { text: string }) => escape(text) } });

// The time of the agent start and of the last event from CatChat CLI, for the "Working" timer and Help > Diagnostics.
export const activity = { since: 0, last: 0 };
// The errors in this window (app errors and model errors), for Help > Diagnostics.
export const windowErrors: { at: string; text: string }[] = [];
function noteError(text: string) {
  windowErrors.push({ at: new Date().toISOString(), text });
  if (windowErrors.length > 50) {
    windowErrors.shift();
  }
}

// The screen reader hears the start of a turn and each finished answer (message_end), not each token.
// Errors are role="alert" items in the chat (noticeRow, assistantError).
function sayEvent(rec: Rec) {
  if (rec.type === "agent_start") return announce("CatChat is working.");
  if (rec.type !== "message_end" || rec.message?.role !== "assistant" || rec.message.stopReason === "error") return;
  const content = rec.message.content;
  const text = (Array.isArray(content) ? content : []).filter((b: Rec) => b?.type === "text").map((b: Rec) => b.text).join(" ")
    .replace(/[`*_#>|\[\]]/g, "").replace(/\s+/g, " ").trim();
  if (!text) return;
  const first = /^.{1,200}?[.!?](\s|$)/.exec(text)?.[0] ?? text.slice(0, 200);
  announce(`CatChat replied: ${first.trim()}`);
}

function reducer(state: ChatState, action: Action): ChatState {
  if (action.type === "local") return action.fn(state);
  return reduce(state, action.rec);
}

// The thinking level (pi): off ... high, as the model supports. Agent > Next Thinking Level (Cmd+Shift+T or
// Ctrl+Shift+T) goes to the next level. Not Shift+Tab: in the message box, Shift+Tab moves the focus back.
function useThinking() {
  const [thinking, setThinking] = useState<Thinking>({ level: undefined, levels: [] });
  async function refreshThinking() {
    const [st, lv] = await Promise.all([api.command({ type: "get_state" }), api.command({ type: "get_available_thinking_levels" })]);
    setThinking({ level: st.data?.thinkingLevel, levels: lv.data?.levels ?? [] });
  }
  async function setThinkingLevel(level: string) {
    await api.command({ type: "set_thinking_level", level });
    refreshThinking();
  }
  async function cycleThinking() {
    await api.command({ type: "cycle_thinking_level" });
    refreshThinking();
  }
  return { thinking, refreshThinking, setThinkingLevel, cycleThinking };
}

const SIDE_WIDTH_KEY = "sideWidth";
const SIDE_DEFAULT_WIDTH_PX = 480;
// The id of a side panel tab: one web preview tab, and one tab for each file.
const sideTabId = (t: SideTab) => (t.type === "web" ? "web" : `file:${t.path}`);

// The side panel (right): tabs with pinned files and the web preview. width is in pixels, kept in localStorage.
function useSidePanel() {
  const [side, setSide] = useState<SideState>({ tabs: [], active: undefined });
  const [sideWidth, setSideWidth] = useState(() => { try { return Number(localStorage.getItem(SIDE_WIDTH_KEY)) || SIDE_DEFAULT_WIDTH_PX; } catch { return SIDE_DEFAULT_WIDTH_PX; } });
  // Open the tab, or update it if it is open. It becomes the active tab.
  function openSide(tab: SideTab) {
    setSide((st) => {
      const id = sideTabId(tab);
      const isOpen = st.tabs.some((t) => sideTabId(t) === id);
      const tabs = isOpen ? st.tabs.map((t) => (sideTabId(t) === id ? ({ ...t, ...tab } as SideTab) : t)) : [...st.tabs, tab];
      return { tabs, active: id };
    });
  }
  // Close the tab. If it was active, the last tab becomes active.
  function closeSide(id: string) {
    setSide((st) => {
      const tabs = st.tabs.filter((t) => sideTabId(t) !== id);
      if (st.active !== id) {
        return { tabs, active: st.active };
      }
      const last = tabs.at(-1);
      return { tabs, active: last ? sideTabId(last) : undefined };
    });
  }
  // Close the tabs of a file or a folder that is gone. If the active tab closes, the first tab becomes active.
  function closeTabsUnder(path: string) {
    setSide((st) => {
      const gone = (t: SideTab) => t.type === "file" && (t.path === path || t.path.startsWith(`${path}/`));
      const tabs = st.tabs.filter((t) => !gone(t));
      if (tabs.length === st.tabs.length) {
        return st;
      }
      const activeStays = tabs.some((t) => sideTabId(t) === st.active);
      if (activeStays) {
        return { ...st, tabs, active: st.active };
      }
      return { ...st, tabs, active: tabs[0] ? sideTabId(tabs[0]) : undefined };
    });
  }
  return { side, setSide, sideWidth, setSideWidth, openSide, closeSide, closeTabsUnder };
}

// editor_edit requests: the open editor of the file applies the change. Then answer the extension.
function useEditorRequests(editorReqs: Rec[] | undefined, local: Local) {
  useEffect(() => {
    const reqs = editorReqs ?? [];
    if (!reqs.length) return;
    local((s) => ({ ...s, editorReqs: [] }));
    for (const req of reqs) {
      (async () => {
        let spec: (EditSpec & { path: string }) | undefined;
        try { spec = JSON.parse(req.title.slice(EDITOR_PREFIX.length)); } catch { /* not JSON */ }
        const ed = spec && editors.get(spec.path);
        const r = ed ? await ed.apply(spec!) : { error: "The file is not open in the editor now. Use edit or write." };
        api.respond({ id: req.id, value: JSON.stringify(r) });
      })();
    }
  }, [editorReqs]);
}

// The file and the selection in the editor go to the extension (editor.ts), for the agent's context.
// The same focus again sends nothing.
function useEditorFocus() {
  const lastFocus = useRef("");
  return (info: FocusInfo) => {
    const j = info ? JSON.stringify(info) : "null";
    if (j === lastFocus.current) return;
    lastFocus.current = j;
    api.command({ type: "prompt", message: `/catchat-editor ${j}` });
  };
}

// Make the tree and the file cards read the files again: after each tool, after Undo, and after a refresh.
// Also when the window gets the focus: the student can have changed the files in another app (for example Excel).
function useFileRefresh(setTreeTick: Dispatch<SetStateAction<number>>) {
  useEffect(() => api.onFilesChanged(() => setTreeTick((t) => t + 1)), []);
  useEffect(() => {
    const onFocus = () => setTreeTick((t) => t + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
}

// The message that adds project files to the chat. The lines that start with FILE_PREFIX are the file cards.
// The agent does not read the files yet: it asks what to do.
function addFilesMessage(paths: string[]) {
  const one = paths.length === 1;
  // The full path, so the model does not search for the file (a search outside the project fails in the sandbox).
  const full = (p: string) => `${PROJECT.replace(/[\\/]$/, "")}/${p}`;
  const cards = paths.map((p) => `${FILE_PREFIX}${p}`).join("\n");
  const them = one ? "it" : "them";
  const theFiles = one ? "this file" : "these files";
  return `${cards}\n` +
    `I added ${theFiles} from the project folder: ${paths.map(full).join(", ")}. ` +
    `${one ? "It is" : "They are"} not an attachment, and you do not need to search for ${them}. ` +
    `Do not read ${them} and do not use any tool now. Reply with only this question: ` +
    `"What would you like me to do with ${theFiles}?" ` +
    "When I answer, use the path above directly. Read a file with the tool for its type (read, excel_read, pdf_read, or docx_read) and change it with edit or write, not with bash.";
}

// The keyboard areas, in order: the file tree, the diff, the chat, and the message box.
const focusComposer = () => document.querySelector<HTMLElement>(".composer textarea")?.focus();
const focusTree = () => (document.querySelector<HTMLElement>(".tree-row.current") ?? document.querySelector<HTMLElement>(".tree-row"))?.focus();
// F6 and Shift+F6 (View menu): move the focus to the next or the previous area that is on the screen.
function moveArea(step: number) {
  const areas = [
    { el: ".tree", focus: focusTree },
    { el: ".side-panel", focus: () => (document.querySelector<HTMLElement>(".side-panel .cm-content") ?? document.querySelector<HTMLElement>(".side-panel [role=tab][aria-selected=true]"))?.focus() },
    { el: "main.chat", focus: () => document.querySelector<HTMLElement>("main.chat")?.focus() },
    { el: ".composer", focus: focusComposer },
  ].filter((a) => document.querySelector(a.el));
  const i = areas.findIndex((a) => document.activeElement?.closest(a.el));
  const next = areas[(i + step + areas.length) % areas.length];
  next?.focus();
}

// Ctrl+D (or Cmd+D): show the changes of the selected file. selectedRef has the selected file.
function useDiffShortcut(selectedRef: { current: string | undefined }, showChanges: (p: string) => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "d" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      // In a text field, Ctrl+D keeps its normal meaning (on macOS, delete the next letter).
      if (document.activeElement?.matches("textarea, input:not([type=checkbox]):not([type=radio])")) return;
      const file = selectedRef.current;
      if (!file) return;
      e.preventDefault();
      showChanges(file);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

// A file dropped anywhere else in the window (the header, the side panel): the same as a drop on the chat.
// Without this, Chromium opens the dropped file in the window.
function useWindowDrop(phase: string, onDrop: (e: DragEvent) => void) {
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;
  useEffect(() => {
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); };
    const drop = (e: DragEvent) => { if (!e.defaultPrevented && e.dataTransfer?.files.length && phase === "chat") onDropRef.current(e); else e.preventDefault(); };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => { window.removeEventListener("dragover", over); window.removeEventListener("drop", drop); };
  }, [phase]);
}

export function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  // "loading", "signin", or "chat"
  const [phase, setPhase] = useState("loading");
  // CatChat refused the key (401) in this window. The banner asks the student to sign in again.
  const [keyFailed, setKeyFailed] = useState(false);
  // The network state of the computer (online and offline events). netBack: the network came back after a network
  // error, so the banner offers "Try Again".
  const [online, setOnline] = useState(navigator.onLine);
  const [netBack, setNetBack] = useState(false);
  // The agent process: the time of its last stop, and agentDown when it stopped twice in a minute (a "Restart Agent" banner).
  const lastExit = useRef<number | undefined>(undefined);
  const [agentDown, setAgentDown] = useState(false);
  // A new value after each agent restart: the Conversation menu loads the open chat again (it showed the new, empty one).
  const [agentRun, setAgentRun] = useState(0);
  const lastItem = useRef<ChatItem | undefined>(undefined);
  lastItem.current = state.items[state.items.length - 1];
  useEffect(() => {
    const up = () => {
      setOnline(true);
      const it = lastItem.current;
      if (it?.kind === "assistant" && networkFailed(it.error)) setNetBack(true);
    };
    const down = () => { setOnline(false); setNetBack(false); };
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);
  const [desktopUpdate, setDesktopUpdate] = useState<DesktopUpdateOffer>();
  const [updateDismissed, setUpdateDismissed] = useState<string>();
  useEffect(() => {
    let current = true;
    let changed = false;
    const off = api.onDesktopUpdate((offer) => { changed = true; setDesktopUpdate(offer); });
    void api.getDesktopUpdate().then((offer) => { if (current && !changed) setDesktopUpdate(offer); });
    return () => { current = false; off(); };
  }, []);
  const [info, setInfo] = useState<AppInfo>({ project: "" });
  const [model, setModel] = useState<Model | undefined>(undefined);
  const [log, setLog] = useState("");
  const local: Local = (fn) => dispatch({ type: "local", fn });
  // The same app error again within 10 seconds gets no new notice, so a loop does not fill the chat.
  const lastAppError = useRef({ text: "", at: 0 });
  const appError = (text: string, report: AppErr) => {
    if (lastAppError.current.text === text && Date.now() - lastAppError.current.at < 10_000) return;
    lastAppError.current = { text, at: Date.now() };
    noteError(report?.text ? `${text}\n${report.text}` : text);
    local((s) => notice(s, "error", text, { report }));
  };

  useEffect(() => {
    const offs = [
      api.onEvent((rec) => {
        const now = Date.now();
        if (rec.type === "agent_start") activity.since = now;
        activity.last = now;
        if (rec.type === "message_end" && rec.message?.stopReason === "error") {
          noteError(`Model error: ${rec.message.errorMessage ?? "(no text)"}`);
          if (keyRejected(rec.message.errorMessage)) setKeyFailed(true);
        }
        if (rec.type === "extension_error") noteError(`Extension error (${rec.event}): ${rec.error}`);
        sayEvent(rec);
        dispatch({ type: "event", rec });
      }),
      api.onStderr((t) => setLog((l) => (l + t).slice(-20_000))),
      api.onExit(({ code }) => {
        const now = Date.now();
        const again = shouldRestart(lastExit.current, now);
        lastExit.current = now;
        const text = again ? `The agent stopped (exit code ${code}). CatChat Desktop started it again.` : `The agent stopped again (exit code ${code}). Use Restart Agent.`;
        local((s) => notice({ ...s, busy: false, compacting: undefined }, "error", text, { report: { crash: true } }));
        if (again) restartAgent();
        else setAgentDown(true);
      }),
      // App errors: a notice with "Report this error". Nothing opens and nothing is sent automatically.
      api.onAppError((msg) => appError(`CatChat Desktop had an error: ${msg}`, { main: true })),
    ];
    const onError = (e: ErrorEvent) => appError(`CatChat Desktop had an error: ${e.message}`, { text: `Error in the window: ${e.error?.stack ?? e.message} (${e.filename}:${e.lineno})` });
    const onRejection = (e: PromiseRejectionEvent) => appError(`CatChat Desktop had an error: ${e.reason?.message ?? String(e.reason)}`, { text: `Unhandled rejection in the window: ${e.reason?.stack ?? String(e.reason)}` });
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    offs.push(() => window.removeEventListener("error", onError), () => window.removeEventListener("unhandledrejection", onRejection));
    boot();
    return () => offs.forEach((off) => off());
  }, []);

  // Read the sign-in state. If there is a sign-in, start CatChat CLI. Otherwise show the sign-in screen.
  async function boot() {
    const i = await api.info();
    PROJECT = i.project;
    setInfo(i);
    if (!i.signedIn || (i.expiryDays !== undefined && i.expiryDays <= 0)) return setPhase("signin");
    if (!i.project) return setPhase("projects");
    // From the chat screen, keep the screen while CatChat CLI starts. A parked CatChat CLI is ready at once.
    if (phase !== "chat") setPhase("loading");
    // Clear the chat before the start, so the status that CatChat CLI sends at start (the mode) stays.
    local(() => initialState);
    const r = await api.start();
    setModel(r.success ? r.data?.model : undefined);
    refreshThinking();
    // A window opened for an old chat: open it.
    if (i.openSession) await api.command({ type: "switch_session", sessionPath: i.openSession });
    // A project opens its last conversation, if CatChat CLI started a new, empty one.
    if (i.kind === "project" && !i.openSession) {
      const m0 = await api.command({ type: "get_messages" });
      if (!m0.data?.messages?.length) {
        const last = ((await api.listSessions()) ?? []).find((x: Session) => x.cwd === i.project);
        if (last) await api.command({ type: "switch_session", sessionPath: last.path });
      }
    }
    // Advising, Classes, and each class have one session. If CatChat CLI started a new one, open the old one.
    if (["advising", "classes", "class"].includes(i.kind)) {
      const session = ((await api.listSessions()) ?? []).find((x: Session) => x.cwd === i.project);
      if (session && session.path !== r.data?.sessionFile) await api.command({ type: "switch_session", sessionPath: session.path });
    }
    // A parked CatChat CLI can have a chat open. Show its messages.
    const m = await api.command({ type: "get_messages" });
    const items = itemsFromMessages(m.data?.messages);
    if (items.length) {
      local((s) => ({ ...s, items }));
      setScrollTick((t) => t + 1);
    }
    setPhase("chat");
    refreshNames(i);
  }

  // The names on the Chats and Projects buttons: the open chat (or the last chat), and the open project (or the last project).
  const [names, setNames] = useState<{ chat?: string; project?: string }>({});
  const namesSeq = useRef(0);
  async function refreshNames(i = info) {
    // Only the newest call sets the names. An older call can end later.
    const seq = ++namesSeq.current;
    const [sessions, st] = await Promise.all([api.listSessions(), api.command({ type: "get_state" })]);
    if (seq !== namesSeq.current) return;
    const chats: Session[] = (sessions ?? []).filter((x: Session) => x.kind === "chat" && x.exists);
    const label = (x: Session | undefined) => x && (x.title ?? shortText(x.name ?? x.first));
    const open = i.chat ? chats.find((x) => x.path === st.data?.sessionFile) : undefined;
    const base = (p?: string) => p?.split(/[\\/]/).pop();
    setNames({
      chat: i.kind === "advising" ? "Academic advisor" : i.chat ? label(open) ?? "New chat" : label(chats[0]),
      project: i.chat ? base(i.lastProject) : base(i.project),
    });
  }
  useEffect(() => api.onTitlesUpdated(() => refreshNames()), [info]);
  useEffect(() => { if (!state.busy && phase === "chat") refreshNames(); }, [state.busy]);

  // Open a folder in this window. If another window has it, that window comes to the front (MOVED).
  async function openProject(path: string, sessionPath?: string): Promise<OpenResult> {
    const r = await api.openProject(path, sessionPath);
    if (r.moved) return MOVED;
    if (!r.ok) return r.error;
    await boot();
  }

  // Open an old chat of this project: load it in CatChat CLI, then show its messages.
  // A chat from History. If it is in a different folder, open that project first.
  async function openAnySession(s: Session) {
    if (!s.here) {
      const err = await openProject(s.cwd, s.path);
      if (err === MOVED) return;
      if (err) return local((st) => notice(st, "error", err));
    }
    await openSession(s.path);
  }

  async function openSession(path: string) {
    const r = await api.command({ type: "switch_session", sessionPath: path });
    if (!r.success || r.data?.cancelled) return local((s) => notice(s, "error", r.error ?? "The agent did not open the chat."));
    const m = await api.command({ type: "get_messages" });
    local((s) => ({ ...s, items: itemsFromMessages(m.data?.messages), busy: false, dialogs: [] }));
    // An opened chat starts at the bottom, at the newest message.
    setScrollTick((t) => t + 1);
    refreshNames();
    refreshModel();
  }

  // Start the agent process again after it stopped, and open the last chat of this folder (the chat that was open).
  // The chat file has all the messages up to the stop.
  async function restartAgent() {
    const last = ((await api.listSessions()) ?? []).find((x: Session) => x.cwd === PROJECT);
    const r = await api.start();
    if (!r.success) return local((s) => notice(s, "error", r.error ?? "The agent did not start."));
    if (last) await api.command({ type: "switch_session", sessionPath: last.path });
    const m = await api.command({ type: "get_messages" });
    // Keep the notices of this window (the stop notice) after the chat.
    local((s) => ({ ...s, items: [...itemsFromMessages(m.data?.messages), ...s.items.filter((it) => it.kind === "notice")], busy: false, dialogs: [] }));
    refreshModel();
    setAgentRun((n) => n + 1);
  }

  // "New chat in this project" (Project menu): a new chat in the same project folder.
  async function newChat() {
    const r = await api.command({ type: "new_session" });
    if (r.success && !r.data?.cancelled) local((s) => ({ ...s, items: [], busy: false, dialogs: [] }));
  }

  // "New chat" (Chat menu): a new chat folder.
  async function startChat() {
    if (state.busy) return;
    if ((await api.newChat()).moved) return;
    await boot();
  }

  // Advising: there is one advising session. Open the advising folder, then the session (if there is one).
  async function goAdvising() {
    if (state.busy) return;
    if ((await api.advising()).moved) return;
    await boot();
  }

  // Classes: the overview (no code) or one class chat. Each has one session.
  async function goClasses(code?: string) {
    if (state.busy) return;
    const r = await api.classes(code);
    if (r.moved) return;
    if (!r.ok) return local((st) => notice(st, "error", r.error ?? "CatChat Desktop could not open the class."));
    await boot();
  }

  // Remove sensitive information: one message ({ ts }), a tool call ({ toolCallId }), or each copy of a text ({ text }).
  // main.ts asks first, changes the session file, and loads it again. Then the chat shows the new messages.
  async function removeFromChat(target: RemoveTarget) {
    const r = await api.redactSession(target);
    if (r.cancelled) return;
    if (!r.ok) return local((st) => notice(st, "error", r.error ?? "CatChat Desktop could not remove it."));
    const m = await api.command({ type: "get_messages" });
    local((st) => notice({ ...st, items: itemsFromMessages(m.data?.messages) }, "info",
      `Removed${(target as { text?: string }).text ? ` ${r.count} cop${r.count === 1 ? "y" : "ies"} of the text` : ""} from this conversation on this computer. CatChat got it when you sent it. This does not remove it there.`));
  }

  // A conversation was deleted (History window). If it was open here, start a new one.
  async function afterDelete(path: string) {
    const st = await api.command({ type: "get_state" });
    if (st.data?.sessionFile !== path) return;
    if (info.kind === "project") await newChat(); else await startChat();
  }

  // Close the project and go back to chat.
  async function goChat() {
    if (info.chat || state.busy) return;
    await startChat();
  }

  async function refreshModel() {
    const r = await api.command({ type: "get_state" });
    if (r.success) setModel(r.data?.model);
    refreshThinking();
  }

  const { thinking, refreshThinking, setThinkingLevel, cycleThinking } = useThinking();

  // new_project (project.ts) asks the app to move to a new project folder. When the agent is done, open the
  // folder (this starts CatChat CLI there) and send the goal to the new chat, so the work goes on there.
  const switchTo = state.status["catchat-switch"];
  const switching = useRef(false);
  useEffect(() => {
    if (!switchTo || state.busy || switching.current) return;
    switching.current = true;
    (async () => {
      try {
        const { path, goal } = JSON.parse(switchTo);
        const from = info.project;
        const err = await openProject(path);
        if (err) return local((s) => notice(s, "error", err as string));
        await send(`I moved here from ${from} to start a new project. The goal: ${goal}\nRead README.md, then help me start.`);
      } finally {
        switching.current = false;
      }
    })();
  }, [switchTo, state.busy]);

  // The chat goes to the bottom when the student sends a message or adds a file.
  const [scrollTick, setScrollTick] = useState(0);

  async function send(text: string) {
    setScrollTick((t) => t + 1);
    // An extension command (/undo, /mode plan) runs at once, also while the agent works.
    // Other text waits until the agent is done.
    const cmd: Record<string, any> = { type: "prompt", message: text };
    // A compaction before a prompt runs before agent_start, but pi counts as busy, so the message waits too.
    const runCompacting = state.compacting && !state.status["idle-compact"] && !state.status["switch-compact"];
    const queue = (state.busy || runCompacting) && !text.startsWith("/");
    if (queue) cmd.streamingBehavior = "followUp";
    // A queued message shows at the end of the chat until the agent takes it.
    if (queue) local((s) => ({ ...s, queued: [...s.queued, text] }));
    // pi refuses a prompt while a compaction runs. A compaction while idle (idle-compact.ts) is not
    // necessary when the student is back, so stop it first. The context stays as it was.
    if (state.status["idle-compact"] && !text.startsWith("/")) await api.command({ type: "abort" });
    // A compaction for a model change (idle-compact.ts) is necessary: the chat does not fit the new model. Wait for it.
    if (state.status["switch-compact"] && !text.startsWith("/")) {
      for (let i = 0; i < 600 && (await api.command({ type: "get_state" })).data?.isCompacting; i++) await new Promise((ok) => setTimeout(ok, 500));
    }
    const r = await api.command(cmd);
    // The message box is empty now. If the agent did not take the message, put the text back, so it is not lost.
    if (!r.success) local((s) => ({ ...notice({ ...s, queued: queue ? s.queued.filter((q) => q !== text) : s.queued }, "error", r.error ?? "The agent did not accept the message."), editorText: text }));
    if (text.startsWith("/model")) refreshModel();
  }

  async function pickModel(m: Model) {
    const r = await api.command({ type: "set_model", provider: m.provider, modelId: m.id });
    if (r.success) { setModel(r.data); refreshThinking(); }
    else local((s) => notice(s, "error", r.error ?? "The agent did not change the model."));
  }

  async function signOut() {
    await api.signOut();
    setInfo((i) => ({ ...i, signedIn: false, user: undefined, signInMethod: undefined, expiryDays: undefined, keyExpiryDays: undefined }));
    setPhase("signin");
  }

  // Take the queued messages back into the message box (pi: clear_queue returns their text).
  async function unqueue() {
    const r = await api.command({ type: "clear_queue" });
    const texts = [...(r.data?.steering ?? []), ...(r.data?.followUp ?? [])];
    local((s) => ({ ...s, queued: [], editorText: texts.length ? texts.join("\n\n") : s.editorText }));
  }
  // Stop: first take the queued messages back (else pi sends them after the stop), then stop the agent.
  const stop = async () => {
    if (state.queued.length) await unqueue();
    return api.command({ type: "abort" });
  };

  // The file tree (left) and the file viewer (right). Read the tree again when the agent is done and after
  // each notice (for example "Undo complete"), so the git status and the changed files stay correct.
  const [tree, setTree] = useState<Tree>({ files: [], status: {}, agent: [], git: false });
  const [showTree, setShowTree] = useState(true);
  // "Changes" (diff): the file opens in the side panel with its changes on (FilePane and the editor merge view).
  const showChanges = (p: string) => openSide({ type: "file", path: p, changes: Date.now() });
  const [selectedFile, setSelectedFile] = useState<string | undefined>(undefined);
  // The "Select a folder for your project" window.
  const [picking, setPicking] = useState(false);
  const { side, setSide, sideWidth, setSideWidth, openSide, closeSide, closeTabsUnder } = useSidePanel();
  // A project HTML file in the web preview.
  async function previewFile(path: string) {
    const url = await api.fileUrl(path);
    if (url) openSide({ type: "web", url, at: Date.now() });
  }
  function openPreview(url: string) {
    if (isLocalUrl(url)) openSide({ type: "web", url, at: Date.now() });
    else if (url.startsWith("file:")) void previewFile(url);
  }
  // The file actions (FileButtons, the tree menu): Launch, Open, View, and Diff.
  const fileActions: FileActionSet = {
    canLaunch: (p) => launchable(p, tree.webApp),
    canDiff: (p) => !!tree.git && ["M", "R"].includes(tree.status?.[p]) && isTextPath(p),
    // An HTML file opens in the web preview. The entry file of a server app opens the preview with "Start".
    launch: (p) => (/\.html?$/i.test(p) ? previewFile(p) : openSide({ type: "web" })),
    open: (p) => api.openPath(p),
    view: (p) => openSide({ type: "file", path: p }),
    diff: (p) => showChanges(p),
    // "Audit accessibility" in the tree menu. The steps are in the accessible-documents skill.
    audit: (p, folder) => send(
      `Audit the accessibility of the ${folder ? "documents in the folder" : "document"} ${PROJECT.replace(/[\\/]$/, "")}/${p}. ` +
      "Follow the audit steps in the accessible-documents skill."),
  };
  useEditorRequests(state.editorReqs, local);
  const editorFocus = useEditorFocus();
  // A student edit: the agent gets one note for each file until its next turn (moved.ts).
  const editedSince = useRef(new Set<string>());
  useEffect(() => { if (state.busy) editedSince.current.clear(); }, [state.busy]);
  const onEdited = (p: string) => {
    // Each save: read the git status and the changes again, so the tree color and "Changes" show at once.
    setTreeTick((t) => t + 1);
    if (editedSince.current.has(p)) return;
    editedSince.current.add(p);
    api.command({ type: "prompt", message: `/catchat-edited ${JSON.stringify([p])}` });
  };
  // "Show In Project" in the side panel: show the tree, open the folders of the file, select it, and flash it.
  const [reveal, setReveal] = useState<{ path: string; at: number } | undefined>(undefined);
  const revealFile = (p: string) => { setShowTree(true); selectFile(p); setReveal({ path: p, at: Date.now() }); };
  // Delete or Backspace in the tree, or "Move to Trash...": main.ts asks first. Then the agent gets a note.
  async function trashItem(p: string) {
    if (!p) return;
    const r = await api.trashItem(p);
    if (r.cancelled) return;
    if (r.error) return local((s) => notice(s, "error", r.error));
    setTreeTick((t) => t + 1);
    closeTabsUnder(r.path);
    local((s) => notice(s, "info", `Moved ${r.path} to the Trash. CatChat Desktop tells the agent with your next message.`));
    await api.command({ type: "prompt", message: `/catchat-deleted ${JSON.stringify([r.path])}` });
  }
  // Drag and drop in the tree: move the item, show a notice, and tell the agent with the next message (moved.ts).
  async function moveItem(from: string, toDir: string) {
    const r = await api.moveFile(from, toDir);
    if (r.same) return;
    if (r.error) return local((s) => notice(s, "error", r.error));
    setTreeTick((t) => t + 1);
    if (selectedFile === r.from) selectFile(r.to);
    local((s) => notice(s, "info", `Moved ${r.from} to ${r.to}. CatChat Desktop tells the agent with your next message.`));
    await api.command({ type: "prompt", message: `/catchat-moved ${JSON.stringify([{ from: r.from, to: r.to }])}` });
  }
  // The "Fix" buttons of the audit card (A11yCard).
  const fixA11y = (paths: string[]) => send(
    `Fix the accessibility problems in ${paths.length === 1 ? "this document" : `these ${paths.length} documents`}: ${paths.join(", ")}. ` +
    "Follow the fix steps in the accessible-documents skill.");
  // The web preview reloads when the agent is done (it can have changed the files) and after a file change.
  const [reloadTick, setReloadTick] = useState(0);
  // The "History" window: all chats and projects, with a search.
  const [history, setHistory] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Link a project to a class: the folder picker, then project.json in the class folder.
  const [linking, setLinking] = useState(false);
  const [linkTick, setLinkTick] = useState(0);
  const [treeTick, setTreeTick] = useState(0);
  useEffect(() => {
    if (phase === "chat" && !state.busy) api.fileTree().then(setTree);
  }, [phase, state.busy, state.items.length, treeTick, info.project]);
  // CatChat CLI sends the number of undo steps (undo.ts). Undo is on only if there is a step.
  const undoSteps = Number(state.status["catchat-undo"] ?? 0);
  useFileRefresh(setTreeTick);
  const fileTick = `${state.items.filter((it) => it.kind === "tool" && !it.running).length}-${undoSteps}-${treeTick}-${state.busy}`;

  // "Add to Chat" (the tree menu) or a drag into the chat: show the file in the chat, and the agent asks what to do with it.
  // Add files to the chat (double click in the tree, or drag and drop). The agent does not read them yet:
  // it asks what to do. The file cards are the lines that start with FILE_PREFIX.
  const addFiles = (paths: string[]) => {
    if (!paths.length) return;
    send(addFilesMessage(paths));
  };
  const askAboutFile = (path: string) => addFiles([path]);

  // A widget or a plan card waits for the student: say it.
  const widgetCount = useRef(0);
  useEffect(() => {
    if (state.widgets.length > widgetCount.current) announce("CatChat is waiting for your answer in the chat.");
    widgetCount.current = state.widgets.length;
  }, [state.widgets.length]);
  // show_preview (preview.ts) opens the web preview.
  useEffect(() => { if (state.preview) openPreview(state.preview.url); }, [state.preview?.at]);
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !state.busy) setReloadTick((t) => t + 1);
    wasBusy.current = state.busy;
  }, [state.busy]);
  // A new folder (another project, a chat, or a closed project): close the side panel of the old folder.
  useEffect(() => { setSide({ tabs: [], active: undefined }); }, [info.project]);

  // The keyboard. The areas, in order: the file tree, the diff, the chat, and the message box.
  // F6 and Shift+F6 (View menu) move between them. Ctrl+D (or Cmd+D) shows the diff of the selected file.
  // Escape goes back: from the diff to the tree, from the tree and the chat to the message box.
  // The selected file in a ref, so a fast Ctrl+D after a click gets the new selection.
  const selectedRef = useRef<string | undefined>(undefined);
  const selectFile = (p: string) => { selectedRef.current = p; setSelectedFile(p); };
  useDiffShortcut(selectedRef, showChanges);

  // The feedback form (Help > Send Feedback, and Report this error). main.ts takes the screenshot before the form
  // is drawn, and keeps the data. ts: for a model error, the answer where the conversation stops.
  const [feedbackForm, setFeedbackForm] = useState<FeedbackData | undefined>(undefined);
  const [diagnostics, setDiagnostics] = useState(false);
  async function openFeedback(kind: string, ts?: number, err?: object) {
    if (feedbackForm) return;
    const d = await api.feedbackOpen(kind, ts, err);
    if (d.error) return local((st) => notice(st, "error", d.error));
    setFeedbackForm(d);
  }
  // The application menu (main.ts buildMenu). Send the state, so the menu shows the permissions and options.
  const agentState = parseState(state.status.catchat);
  useEffect(() => {
    api.menuState({ ...agentState, busy: state.busy, queued: state.queued.length > 0, chat: !!info.chat, tree: showTree, webApp: !!tree.webApp, canUndo: undoSteps > 0, thinking: thinking.level, thinkingLevels: thinking.levels });
  }, [state.status.catchat, state.busy, state.queued.length, info.chat, showTree, undoSteps, thinking]);
  // The menu actions do the same thing as the buttons. The ref has the newest functions.
  const menuActions = useRef<(a: string) => unknown>(undefined);
  menuActions.current = (action) => {
    const [name, ...rest] = action.split(":");
    const arg = rest.join(":");
    if (phase !== "chat" && name !== "sign-out") return;
    switch (name) {
      case "new-chat": return startChat();
      case "new-project": return setPicking(true);
      case "new-chat-here": return newChat();
      case "advising": return goAdvising();
      case "classes": return goClasses();
      case "history": return setHistory(true);
      case "settings": return setSettingsOpen(true);
      case "preview": return tree.webApp && openSide({ type: "web" });
      case "all-projects": return setPhase("projects");
      case "open": return openProject(arg).then((err) => err && local((s) => notice(s, "error", err as string)));
      case "close-project": return goChat();
      case "toggle-tree": return setShowTree((v) => !v);
      case "stop": return stop();
      case "undo": return send("/undo");
      case "mode": return send(`/mode ${arg}`);
      case "thinking": return setThinkingLevel(arg);
      case "next-thinking": return cycleThinking();
      case "option": return send(`/mode ${rest[0]} ${rest[1]}`);
      case "help": return send("/help");
      case "feedback": return openFeedback("feedback");
      case "diagnostics": return setDiagnostics(true);
      case "next-area": return moveArea(1);
      case "prev-area": return moveArea(-1);
      case "sign-out": return signOut();
    }
  };
  useEffect(() => api.onMenu((a) => menuActions.current!(a)), []);
  // Another window asks this window to open one of its old chats.
  const openSessionRef = useRef<(path: string) => unknown>(undefined);
  openSessionRef.current = openSession;
  useEffect(() => api.onOpenSession((path) => openSessionRef.current!(path)), []);

  // Drag and drop on the chat: files from the tree, or from Finder or Explorer. A file from outside the project
  // gets a copy in the project folder first. Then the files go into the chat as file cards.
  const [dropping, setDropping] = useState(false);
  async function onDrop(e: DragEvent | React.DragEvent) {
    e.preventDefault();
    setDropping(false);
    const fromTree = e.dataTransfer!.getData("text/x-catchat-path");
    if (fromTree) return addFiles([fromTree]);
    const paths: string[] = [];
    const copied: string[] = [];
    const folders: string[] = [];
    for (const f of e.dataTransfer!.files) {
      const r = await api.importFile(api.pathForFile(f), "");
      if (r.error) local((st) => notice(st, "warning", r.error));
      else if (r.folder) { copied.push(r.path); folders.push(r.path); local((st) => notice(st, "info", `Copied the folder ${r.path} and all its files into the project. CatChat Desktop tells the agent with your next message.`)); }
      else { paths.push(r.path); if (r.copied) copied.push(r.path); }
    }
    if (copied.length) setTreeTick((t) => t + 1);
    if (copied.some((p) => paths.includes(p))) local((st) => notice(st, "info", `Copied ${copied.filter((p) => paths.includes(p)).join(", ")} into the project folder. The original stays where it was.`));
    // A folder does not go into the chat as a card, so the agent gets a note (moved.ts).
    if (folders.length) await api.command({ type: "prompt", message: `/catchat-added ${JSON.stringify(folders)}` });
    addFiles(paths);
  }
  useWindowDrop(phase, onDrop);
  // Drag and drop from Finder or Explorer on the tree: a copy in the folder under the mouse. A file that is in the
  // project already moves there. The agent learns about the copies with the next message (moved.ts).
  async function importItems(fullPaths: string[], toDir: string) {
    const copied: string[] = [];
    for (const full of fullPaths) {
      const r = await api.importFile(full, toDir);
      if (r.error) local((st) => notice(st, "warning", r.error));
      else if (r.inside) await moveItem(r.path, toDir);
      else copied.push(r.path);
    }
    if (!copied.length) return;
    setTreeTick((t) => t + 1);
    local((st) => notice(st, "info", `Copied ${copied.join(", ")} into the project. The original stays where it was. CatChat Desktop tells the agent with your next message.`));
    await api.command({ type: "prompt", message: `/catchat-added ${JSON.stringify(copied)}` });
  }

  if (phase === "signin") return <SignIn info={info} onDone={boot} />;
  if (phase === "projects") return <Projects onOpen={openProject} onCancel={info.project ? () => setPhase("chat") : undefined} />;
  if (phase === "loading") return <div className="loading"><img src={logo} alt="" /><p>Starting the agent...</p></div>;

  return (
    <div className="app">
      <header className="top">
        <img src={logo} alt="" className="logo big" />
        <div className="title">
          <h1 className="app-name">CatChat Desktop</h1>
        </div>
        <SessionMenu info={info} name={names.chat} busy={state.busy} onNewChat={startChat} onNewProject={() => setPicking(true)}
          onNewChatHere={newChat} onAdvising={goAdvising} onClasses={() => goClasses()} onOpen={openAnySession} onAllProjects={() => setPhase("projects")} onHistory={() => setHistory(true)} />
        <div className="actions">
          {/* The status chips from CatChat CLI: a status region, so a screen reader hears a change. */}
          <span className="status-chips" role="status">
            {Object.entries(state.status).filter(([k]) => !CONTROLLED.includes(k)).map(([k, v]) => <span key={k} className="chip">{plain(v)}</span>)}
          </span>
          <AccountMenu user={info.user} signInMethod={info.signInMethod} expiryDays={info.keyExpiryDays} profile={info.profile} onSignOut={signOut} />
        </div>
      </header>

      {!info.chat && <div className="pathbar">
        <span className="pathbar-label">Project Directory:</span>
        <FolderIcon open />
        <button className="project" title={`${info.project}\nClick to open a different project`} onClick={() => setPhase("projects")}><bdi>{info.project}</bdi></button>
        <span className="pathbar-label conversation-label">Conversation:</span>
        <ConversationMenu key={agentRun} project={info.project} busy={state.busy} tick={state.items.length} onNew={newChat} onOpen={openSession} />
      </div>}

      {desktopUpdate && (desktopUpdate.id ?? desktopUpdate.version) !== updateDismissed && (
        <div className="banner">
          <span role="status">
            {desktopUpdate.channel === "fast" ? `Update ready - ${desktopUpdate.version}` : `CatChat Desktop ${desktopUpdate.version} is available.`}
            {desktopUpdate.channel === "fast" && (state.busy || state.queued.length > 0) && " You can update when the answer finishes."}
          </span>
          <button disabled={desktopUpdate.channel === "fast" && (state.busy || state.queued.length > 0)} onClick={async () => {
            const error = desktopUpdate.id
              ? (await api.installFastUpdate(desktopUpdate.id)).error
              : await api.openDesktopUpdate(desktopUpdate.version) ? undefined : "CatChat Desktop could not open the download.";
            if (error) local((s) => notice(s, "error", error));
          }}>{desktopUpdate.label}</button>
          <button onClick={() => setUpdateDismissed(desktopUpdate.id ?? desktopUpdate.version)}>Later</button>
        </div>
      )}

      {agentDown ? (
        <div className="banner" role="alert">
          The agent stopped.
          <button onClick={async () => { setAgentDown(false); await restartAgent(); focusComposer(); }}>Restart Agent</button>
        </div>
      ) : !online ? (
        <div className="banner" role="status">No network connection. CatChat Desktop waits for the network.</div>
      ) : netBack && !state.busy ? (
        <div className="banner" role="status">
          The network is back.
          <TryAgainButton onDone={() => setNetBack(false)} />
          <button onClick={() => setNetBack(false)}>Close</button>
        </div>
      ) : keyFailed ? (
        <div className="banner" role="alert">
          {KEY_ERROR}
          <button onClick={() => { setKeyFailed(false); setPhase("signin"); }}>Sign In</button>
        </div>
      ) : info.expiryDays !== undefined && (
        <div className="banner">
          Your CatChat key expires in {info.expiryDays} day{info.expiryDays === 1 ? "" : "s"}.
          <button onClick={() => setPhase("signin")}>Get a new key</button>
        </div>
      )}

      <FileActions.Provider value={fileActions}>
      <div className="body">
        {info.kind === "advising" && <AdvisingTasks busy={state.busy} onAsk={send} />}
        {(info.kind === "classes" || info.kind === "class") && (
          <ClassesPanel kind={info.kind} busy={state.busy} onAsk={send} onClass={goClasses} onOpenProject={openProject}
            onLink={() => setLinking(true)} tick={linkTick} />
        )}
        {info.chat ? null : showTree
          ? <FileTree tree={tree} selected={selectedFile} onEscape={focusComposer} onSelect={selectFile} onOpen={(p) => openSide({ type: "file", path: p })} onAdd={askAboutFile} onTrash={trashItem} onDiff={showChanges} onRefresh={() => setTreeTick((t) => t + 1)} onCollapse={() => setShowTree(false)}
            onPin={(p) => openSide({ type: "file", path: p })} onPreview={previewFile} onMove={moveItem} onImport={importItems} onError={(m) => local((s) => notice(s, "error", m))} reveal={reveal} />
          : <button className="tree-strip" onClick={() => setShowTree(true)} title="Show the files" aria-label="Show the files">»</button>}
        <div className={`main-col ${dropping ? "dropping" : ""}`}
          onDragOver={(e) => { e.preventDefault(); if (!dropping) setDropping(true); }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false); }}
          onDrop={onDrop}>
          {dropping && <div className="drop-hint">Drop the file to add it to the chat. A file from outside the project gets a copy in the project.</div>}
          <Chat items={state.items} busy={state.busy} compacting={state.compacting && !state.status["idle-compact"] ? state.compacting : undefined} onShowChanges={showChanges} changed={tree} scrollTick={scrollTick} fileTick={fileTick}
            widgets={state.widgets} onWidgetAnswer={(req, data) => { api.respond({ id: req.id, value: JSON.stringify(data) }); local((st) => closeDialog(st, req.id)); }}
            resume={info.kind === "chat" ? info.resumeProject : undefined} onResume={openProject} advising={info.kind === "advising"} onAsk={send}
            kind={info.kind} project={info.project} onOpenSession={openAnySession} onRemove={removeFromChat}
            onPin={(p) => openSide({ type: "file", path: p })} onOpenWeb={openPreview}
            onOpenView={(view, course) => (view === "advising" ? goAdvising() : goClasses(course))}
            onReport={(err, ts) => openFeedback("error", ts, err)} model={model?.id}
            onFixA11y={fixA11y} queued={state.queued} onUnqueue={unqueue} />
          <Composer context={lastAssistantText(state.items)} busy={state.busy} onSend={send} onStop={stop} editorText={state.editorText}
            clearEditorText={() => local((s) => ({ ...s, editorText: undefined }))}
            canUndo={undoSteps > 0} onUndo={() => send("/undo")}
            below={<AgentMenu model={model} busy={state.busy} onPick={pickModel} state={parseState(state.status.catchat)} onCommand={send}
              thinking={thinking} onThinking={setThinkingLevel} />} />
        </div>
        {side.tabs.length > 0 && (
          <SidePanel side={side} width={sideWidth} setWidth={setSideWidth} onActivate={(id) => setSide((st) => ({ ...st, active: id }))}
            onClose={closeSide} onOpenWeb={(url) => openSide({ type: "web", url, at: Date.now() })} fileTick={fileTick} reloadTick={reloadTick}
            files={tree.files} webApp={tree.webApp} onReveal={revealFile} markOf={(p) => (tree.git ? tree.status?.[p] : tree.agent?.includes(p) ? "M" : undefined)} busy={state.busy} onEdited={onEdited} onEditorFocus={editorFocus}
            onStartServer={(sv) => send(`Start the web app of this project with the server tool: ${sv.command}. When it runs, show http://localhost:${sv.port} with show_preview.`)} />
        )}
      </div>
      </FileActions.Provider>

      {settingsOpen && <SettingsWindow onClose={() => setSettingsOpen(false)} />}
      {feedbackForm && <FeedbackForm data={feedbackForm} onClose={() => setFeedbackForm(undefined)} />}
      {diagnostics && <Diagnostics model={model} log={log} onClose={() => setDiagnostics(false)} />}
      {history && <HistoryWindow info={info} onClose={() => setHistory(false)} onOpen={(s) => { setHistory(false); openAnySession(s); }} onDeleted={afterDelete} />}
      {linking && <LinkProject code={info.project?.split(/[\\/]/).pop()} onCancel={() => setLinking(false)}
        onPick={async (p) => { setLinking(false); await api.linkClassProject(p); setLinkTick((t) => t + 1); }} />}
      {picking && <FolderPicker onCancel={() => setPicking(false)} onPick={async (p) => { setPicking(false); const err = await openProject(p); if (err) local((st) => notice(st, "error", err as string)); }} />}

      {state.dialogs[0] && (
        <Dialog key={state.dialogs[0].id} req={state.dialogs[0]} onAnswer={(resp) => { api.respond(resp); local((s) => closeDialog(s, state.dialogs[0].id)); }} />
      )}

      {log && (state.items.at(-1) as { text?: string } | undefined)?.text?.startsWith("The agent stopped") && <pre className="log">{log}</pre>}
    </div>
  );
}

// A user message that starts with this is a file card: the student double-clicked the file in the tree.
const FILE_PREFIX = "[file] ";
// openProject returns this when another window has the folder. That window comes to the front.
const MOVED = Symbol("moved");

// Paths -> a tree of folders. Each folder: { dirs: Map, files: [] }. Empty folders ("a/b") have no files.
function buildTree(paths: string[], emptyDirs: string[] = []): TreeNode {
  const root: TreeNode = { dirs: new Map(), files: [] };
  for (const d of emptyDirs) {
    let node = root;
    for (const dir of d.split("/")) {
      if (!node.dirs.has(dir)) node.dirs.set(dir, { dirs: new Map(), files: [] });
      node = node.dirs.get(dir)!;
    }
  }
  for (const p of paths) {
    const parts = p.split("/");
    let node = root;
    for (const dir of parts.slice(0, -1)) {
      if (!node.dirs.has(dir)) node.dirs.set(dir, { dirs: new Map(), files: [] });
      node = node.dirs.get(dir)!;
    }
    node.files.push(p);
  }
  return root;
}

// The set of open folders, with the parent folders of path added.
function withParents(open: Set<string>, path: string) {
  const next = new Set(open);
  const parts = path.split("/");
  for (let i = 1; i < parts.length; i++) {
    next.add(`${parts.slice(0, i).join("/")}/`);
  }
  return next;
}

// The CSS class for a git status mark: green new, red deleted, blue modified.
function gitClass(mark: string) {
  if (mark === "?" || mark === "A") {
    return "git-new";
  }
  if (mark === "D") {
    return "git-D";
  }
  return "git-M";
}

const TREE_WIDTH_KEY = "treeWidth";
const TREE_MIN_WIDTH_PX = 160;
const TREE_DEFAULT_WIDTH_PX = 240;
const TREE_KEY_STEP_PX = 16;

// The width of the tree: drag the right edge, or use the arrow keys on it (160 px to 50% of the window).
// width undefined: the width from the CSS.
function useTreeWidth() {
  const [width, setWidth] = useState(() => { try { return Number(localStorage.getItem(TREE_WIDTH_KEY)) || undefined; } catch { return undefined; } });
  const treeRef = useRef<HTMLElement>(null);
  const clampW = (w: number) => Math.round(Math.max(TREE_MIN_WIDTH_PX, Math.min(window.innerWidth * 0.5, w)));
  const keepW = (w: number) => { try { localStorage.setItem(TREE_WIDTH_KEY, String(w)); } catch { /* No storage. */ } };
  const dragWidth = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = treeRef.current?.offsetWidth ?? TREE_DEFAULT_WIDTH_PX;
    let w = startW;
    const move = (ev: MouseEvent) => { w = clampW(startW + ev.clientX - startX); setWidth(w); };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      document.body.classList.remove("resizing");
      keepW(w);
    };
    document.body.classList.add("resizing");
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  const keyWidth = (e: React.KeyboardEvent) => {
    let step = 0;
    if (e.key === "ArrowRight") {
      step = TREE_KEY_STEP_PX;
    } else if (e.key === "ArrowLeft") {
      step = -TREE_KEY_STEP_PX;
    }
    if (!step) return;
    e.preventDefault();
    const w = clampW((treeRef.current?.offsetWidth ?? TREE_DEFAULT_WIDTH_PX) + step);
    setWidth(w);
    keepW(w);
  };
  const resetWidth = () => {
    setWidth(undefined);
    try { localStorage.removeItem(TREE_WIDTH_KEY); } catch { /* No storage. */ }
  };
  return { width, treeRef, dragWidth, keyWidth, resetWidth };
}

// The drag data type for a move inside the tree.
const TREE_MOVE_TYPE = "text/x-catchat-move";

// Drag and drop in the tree moves a file or a folder. Files from outside the app are imported.
// dropDir: the folder under the mouse ("" is the project folder).
function useTreeDrop(onMove: (from: string, toDir: string) => unknown, onImport: (paths: string[], toDir: string) => unknown) {
  const [dropDir, setDropDir] = useState<string | undefined>(undefined);
  const dragProps = (path: string) => ({ draggable: true, onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData(TREE_MOVE_TYPE, path); e.dataTransfer.effectAllowed = "copyMove"; } });
  const dropProps = (dir: string) => ({
    onDragOver: (e: React.DragEvent) => {
      const isMove = e.dataTransfer.types.includes(TREE_MOVE_TYPE);
      const outside = !isMove && e.dataTransfer.types.includes("Files");
      if (!isMove && !outside) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = outside ? "copy" : "move";
      if (dropDir !== dir) setDropDir(dir);
    },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropDir(undefined); },
    onDrop: (e: React.DragEvent) => {
      const from = e.dataTransfer.getData(TREE_MOVE_TYPE);
      setDropDir(undefined);
      e.preventDefault();
      e.stopPropagation();
      if (from) return onMove(from, dir);
      const files = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean);
      if (files.length) onImport(files, dir);
    },
  });
  return { dropDir, dragProps, dropProps };
}

// The text in a tree with no rows, or undefined for a new, empty project.
function emptyTreeText(words: string[], changedOnly: boolean, emptyDirs?: string[]) {
  if (words.length) {
    return "No files match the search.";
  }
  if (changedOnly) {
    return "No changed files.";
  }
  if (emptyDirs?.length) {
    return "No files.";
  }
  return undefined;
}

// The files of the project, with the git status. A click shows the file, a double click asks the agent about it.
interface FileTreeProps {
  tree: Tree; selected?: string; reveal?: { path: string; at: number };
  onSelect: (p: string) => void; onOpen: (p: string) => void; onAdd: (p: string) => void; onTrash: (p: string) => unknown;
  onDiff: (p: string) => void; onRefresh: () => void; onCollapse: () => void; onEscape: () => void; onPin: (p: string) => void;
  onPreview: (p: string) => unknown; onMove: (from: string, toDir: string) => unknown; onImport: (paths: string[], toDir: string) => unknown;
  onError: (message: string) => unknown;
}
function FileTree({ tree, selected, onSelect, onOpen, onAdd, onTrash, onDiff, onRefresh, onCollapse, onEscape, onPin, onPreview, onMove, onImport, onError, reveal }: FileTreeProps) {
  const [changedOnly, setChangedOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(() => new Set<string>());
  // Colors like IntelliJ, only in a git repository: green new, blue modified, red deleted.
  const mark = (p: string) => (tree.git ? tree.status[p] : undefined);
  // Search: every word must be in the path (any case). A search shows all matching folders open.
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const paths = tree.files
    .filter((p) => !changedOnly || mark(p))
    .filter((p) => words.every((w) => p.toLowerCase().includes(w)));
  const expandAll = changedOnly || words.length > 0;
  // The right-click menu (native, from main.ts). Shift+F10 and the Menu key open it too (at: the row, in CSS pixels).
  const actions = useContext(FileActions);
  // A menu key also makes a contextmenu event on some systems. The time of the key, so the menu does not open twice.
  const keyMenuAt = useRef(0);
  const fromKey = () => Date.now() - keyMenuAt.current < 500;
  const menu = async (p: string, folder: boolean, at?: { x: number; y: number }) => {
    if (!folder) onSelect(p);
    const m = mark(p);
    const isText = !/\.(xlsx?|docx?|pptx?|pdf|png|jpe?g|gif|webp|ico|zip|gz)$/i.test(p);
    const canAudit = folder || /\.(pdf|docx|html?)$/i.test(p);
    const hasChanges = Object.keys(tree.status ?? {}).length > 0;
    const picked = await api.fileMenu(p, { folder, git: !!tree.git, hasChanges, canAudit: canAudit && p !== "", canDiff: !folder && isText && (m === "M" || m === "R"), canRollback: !folder && !!m, canLaunch: !folder && !!actions?.canLaunch(p), ...at });
    if (picked === "add") onAdd(p);
    if (picked === "trash") onTrash(p);
    if (picked === "move") {
      const r = await api.pickMoveFolder(p);
      if (r.error) onError(r.error);
      else if (r.dir !== undefined) onMove(p, r.dir);
    }
    if (picked === "git-init") initGit();
    if (picked === "commit") setCommitting(true);
    if (picked === "diff") onDiff(p);
    if (picked === "view") onPin(p);
    if (picked === "launch") actions?.launch(p);
    if (picked === "audit") actions?.audit(p, folder);
    if (picked?.startsWith("new:")) startNew(picked.slice(4), folder ? p : p.split("/").slice(0, -1).join("/"));
  };
  // A search or "Changed only" shows files only, so no empty folders then.
  const root = buildTree(paths, words.length || changedOnly ? [] : (tree.emptyDirs ?? []));
  // "New" in the menu: the name dialog for the kind, in the folder (project path, "" is the project folder).
  const [creating, setCreating] = useState<{ kind: string; dir: string } | undefined>(undefined);
  // Git (only when the student wants it): "Initialize Git..." and "Commit All Changes...".
  const [committing, setCommitting] = useState(false);
  const changedCount = Object.keys(tree.status ?? {}).length;
  const initGit = async () => { const r = await api.gitInit(); if (r.ok) onRefresh(); };
  const { width, treeRef, dragWidth, keyWidth, resetWidth } = useTreeWidth();
  // AGENTS.md has a fixed name, in the project folder: no name dialog. If it is there already, show it.
  const startNew = async (kind: string, dir: string) => {
    if (kind !== "agents") return setCreating({ kind, dir });
    const r = await api.newFile("", "AGENTS", "agents");
    if (r.error && tree.files.includes("AGENTS.md")) { onSelect("AGENTS.md"); onPin("AGENTS.md"); }
    else if (!r.error) created(r);
  };
  // "Show In Project": open the parent folders, clear the search, then scroll to the row and flash it.
  const body = useRef<HTMLDivElement>(null);
  const [flash, setFlash] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!reveal) return;
    setQuery("");
    setChangedOnly(false);
    setOpen((o) => withParents(o, reveal.path));
    setFlash(reveal.path);
    const t1 = setTimeout(() => {
      const row = [...(body.current?.querySelectorAll<HTMLElement>(".tree-row") ?? [])].find((r) => r.dataset.path === reveal.path);
      row?.scrollIntoView({ block: "center" });
      row?.focus({ preventScroll: true });
    }, 50);
    const t2 = setTimeout(() => setFlash(undefined), 1600);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [reveal?.at]);
  const { dropDir, dragProps, dropProps } = useTreeDrop(onMove, onImport);
  const created = (r: { path: string; folder?: boolean }) => {
    setCreating(undefined);
    onRefresh();
    if (r.folder) setOpen((o) => new Set(o).add(`${r.path}/`));
    else { onSelect(r.path); onPin(r.path); }
    // Show the parent folders of the new item.
    setOpen((o) => withParents(o, r.path));
  };
  const hasChange = (prefix: string) => paths.some((p) => p.startsWith(prefix) && mark(p));
  const toggle = (dir: string) => setOpen((o) => { const n = new Set(o); n.has(dir) ? n.delete(dir) : n.add(dir); return n; });
  // The keyboard in the tree: Up and Down move, Right opens a folder, Left closes it or goes to the parent folder,
  // Enter opens a file in CatChat Desktop (the side panel), Escape goes to the message box. Ctrl+D (in App) shows the diff.
  const onTreeKeys = (e: React.KeyboardEvent<HTMLElement>) => {
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>(".tree-row")];
    const i = rows.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const { dir, path } = rows[i].dataset;
    const go = (j: number) => {
      const r = rows[Math.max(0, Math.min(rows.length - 1, j))];
      r?.focus();
      if (r?.dataset.path) onSelect(r.dataset.path);
    };
    const parentRow = () => {
      const p = (dir ?? path)!.replace(/\/$/, "");
      const parent = p.slice(0, p.lastIndexOf("/") + 1);
      return rows.findIndex((r) => r.dataset.dir === parent);
    };
    const isOpen = dir && (expandAll || open.has(dir));
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(rows.length - 1);
    else if (e.key === "ArrowRight") { if (dir && !isOpen) toggle(dir); else if (dir) go(i + 1); }
    else if (e.key === "ArrowLeft") { if (isOpen && !expandAll) toggle(dir); else if (parentRow() >= 0) go(parentRow()); }
    else if (e.key === "Enter" && path) onOpen(path);
    else if (e.key === "Escape") onEscape();
    else if (e.key === "Delete" || e.key === "Backspace") onTrash((dir ?? path)!.replace(/\/$/, ""));
    else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      keyMenuAt.current = Date.now();
      const r = rows[i].getBoundingClientRect();
      menu(dir ? dir.slice(0, -1) : path!, !!dir, { x: Math.round(r.left + 24), y: Math.round(r.bottom) });
    }
    else return;
    e.preventDefault();
  };
  // Roving tabindex: one row is in the Tab order (the last focused row, else the selected file, else the first row).
  const [focusKey, setFocusKey] = useState<string | undefined>(undefined);
  const shownKeys: string[] = [];
  const walk = (node: TreeNode, prefix: string) => {
    for (const name of [...node.dirs.keys()].sort()) {
      const dir = `${prefix}${name}/`;
      shownKeys.push(dir);
      if (expandAll || open.has(dir)) walk(node.dirs.get(name)!, dir);
    }
    for (const p of [...node.files].sort()) shownKeys.push(p);
  };

  walk(root, "");
  const tabKey = focusKey && shownKeys.includes(focusKey) ? focusKey : selected && shownKeys.includes(selected) ? selected : shownKeys[0];
  const onRowMenu = (e: React.MouseEvent, p: string, folder: boolean) => {
    e.preventDefault();
    if (!fromKey()) menu(p, folder);
  };
  // The "..." on the hovered or focused row (M15): the same menu, under the dots. Not a separate button (the row is a
  // button). The keyboard uses Shift+F10 or the Menu key (aria-keyshortcuts on the row).
  const moreDots = (p: string, folder: boolean) => (
    <span className="tree-more" aria-hidden="true" title="More actions (Shift+F10)"
      onClick={(e) => { e.stopPropagation(); e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); menu(p, folder, { x: Math.round(r.left), y: Math.round(r.bottom) }); }}
      onDoubleClick={(e) => e.stopPropagation()}>
      <svg viewBox="0 0 20 20"><circle cx="4.5" cy="10" r="1.6" /><circle cx="10" cy="10" r="1.6" /><circle cx="15.5" cy="10" r="1.6" /></svg>
    </span>
  );

  // The rows are tree items (role="treeitem") with a level and a position, so a screen reader knows the tree.
  // The git status is a letter after the name (M, A, D, R, U) and words for the screen reader, not only a color.
  const renderNode = (node: TreeNode, prefix: string, depth: number) => {
    const dirNames = [...node.dirs.keys()].sort();
    const files = [...node.files].sort();
    const size = dirNames.length + files.length;
    return (
      <>
        {dirNames.map((name, i) => {
          const dir = `${prefix}${name}/`;
          const isOpen = expandAll || open.has(dir);
          const changed = hasChange(dir);
          return (
            <div key={dir} role="none">
              <button className={`tree-row dir ${dropDir === dir.slice(0, -1) ? "drop" : ""}`} data-dir={dir} style={{ paddingLeft: `${0.4 + depth * 1.1}rem` }} onClick={() => toggle(dir)}
                role="treeitem" aria-keyshortcuts="Shift+F10" aria-expanded={isOpen} aria-level={depth + 1} aria-setsize={size} aria-posinset={i + 1} tabIndex={dir === tabKey ? 0 : -1}
                onContextMenu={(e) => onRowMenu(e, dir.slice(0, -1), true)} {...dragProps(dir.slice(0, -1))} {...dropProps(dir.slice(0, -1))}>
                <span className="tree-caret" aria-hidden="true">{isOpen ? "▾" : "▸"}</span>
                <FolderIcon open={isOpen} />
                <span className={`tree-name ${changed ? "git-M" : ""}`}>{name}</span>
                {changed && <><span className="tree-status git-M" aria-hidden="true">&bull;</span><span className="sr-only">, has changes</span></>}
                {moreDots(dir.slice(0, -1), true)}
              </button>
              {isOpen && <div role="group">{renderNode(node.dirs.get(name)!, dir, depth + 1)}</div>}
            </div>
          );
        })}
        {files.map((p, j) => {
          const m = mark(p);
          return (
            <button key={p} data-path={p} className={`tree-row ${p === selected ? "current" : ""} ${p === flash ? "flash" : ""}`} style={{ paddingLeft: `${1.4 + depth * 1.1}rem` }}
              role="treeitem" aria-keyshortcuts="Shift+F10" aria-selected={p === selected} aria-level={depth + 1} aria-setsize={size} aria-posinset={dirNames.length + j + 1} tabIndex={p === tabKey ? 0 : -1}
              title={`${p}\nDouble-click to open the file in CatChat Desktop. Drag it into the chat to add it to the chat.`}
              draggable onDragStart={(e) => { e.dataTransfer.setData("text/x-catchat-path", p); e.dataTransfer.setData(TREE_MOVE_TYPE, p); e.dataTransfer.effectAllowed = "copyMove"; }}
              {...dropProps(prefix.replace(/\/$/, ""))}
              onClick={() => onSelect(p)} onDoubleClick={() => onOpen(p)} onContextMenu={(e) => onRowMenu(e, p, false)}>
              <FileIcon name={p.slice(prefix.length)} />
              <span className={`tree-name ${m ? gitClass(m) : ""}`} title={m ? STATUS_NAMES[m] ?? m : undefined}>{p.slice(prefix.length)}</span>
              {m && <><span className={`tree-status ${gitClass(m)}`} aria-hidden="true">{STATUS_LETTERS[m] ?? m}</span><span className="sr-only">, {(STATUS_NAMES[m] ?? m).split(",")[0].toLowerCase()}</span></>}
              {moreDots(p, false)}
            </button>
          );
        })}
      </>
    );
  };

  const emptyText = emptyTreeText(words, changedOnly, tree.emptyDirs);
  return (
    <aside className="tree" ref={treeRef} style={width ? { width } : undefined} aria-label="Files">
      <div className="tree-resize" role="separator" aria-orientation="vertical" aria-label="Width of the files" tabIndex={0}
        aria-valuenow={width ?? treeRef.current?.offsetWidth} aria-valuemin={TREE_MIN_WIDTH_PX} aria-valuemax={Math.round(window.innerWidth * 0.5)}
        onMouseDown={dragWidth} onKeyDown={keyWidth} onDoubleClick={resetWidth}
        title="Drag to change the width. Double-click for the default width." />
      <div className="tree-head">
        {tree.git
          ? <label className="small"><input type="checkbox" checked={changedOnly} onChange={(e) => setChangedOnly(e.target.checked)} /> Changed only</label>
          : <span className="small muted">Files</span>}
        {tree.git && changedCount > 0 && (
          <button className="btn small tree-commit" onClick={() => setCommitting(true)} title={`Commit (save a version of) the ${changedCount} changed file${changedCount === 1 ? "" : "s"}`}>Commit...</button>
        )}
        <span className="tree-tools">
          <button className="icon-btn" onClick={onRefresh} title="Read the files again" aria-label="Refresh">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M15.5 6.5A6.5 6.5 0 1 0 16.5 11" /><path d="M16 2.5v4.3h-4.3" /></svg>
          </button>
          <button className="icon-btn" onClick={onCollapse} title="Hide the files" aria-label="Hide the files">«</button>
        </span>
      </div>
      <div className="tree-search">
        <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="M13 13l4.5 4.5" /></svg>
        <input type="search" value={query} placeholder="Search files" aria-label="Search files" onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") { if (query) setQuery(""); else onEscape(); }
            if (e.key === "Enter" && paths.length === 1) onOpen(paths[0]);
            if (e.key === "ArrowDown") { e.preventDefault(); e.currentTarget.closest(".tree")!.querySelector<HTMLElement>(".tree-row")?.focus(); }
          }} />
      </div>
      {/* A right click on the empty part of the tree: the menu of the project folder. */}
      <div ref={body} className={`tree-body ${dropDir === "" ? "drop" : ""}`} onKeyDown={onTreeKeys} {...dropProps("")}
        onFocus={(e) => { const k = (e.target as HTMLElement).dataset; if (k.dir ?? k.path) setFocusKey(k.dir ?? k.path); }}
        onContextMenu={(e) => { if (!e.defaultPrevented) { e.preventDefault(); if (!fromKey()) menu("", true); } }}>
        {paths.length === 0 && (emptyText
          ? <p className="muted small pad">{emptyText}</p>
          : (
            // A new, empty project: a button to make the first file, not an empty tree.
            <div className="tree-empty">
              <p>This project has no files yet.</p>
              <button className="btn primary" onClick={async () => {
                const picked = await api.fileMenu("", { folder: true, onlyNew: true });
                if (picked?.startsWith("new:")) startNew(picked.slice(4), "");
              }}>New File</button>
              <p className="small muted">Or ask CatChat Desktop to make something.</p>
            </div>
          ))}
        {shownKeys.length > 0 && (
          <div role="tree" aria-label="Project files" aria-describedby="tree-keys">{renderNode(root, "", 0)}</div>
        )}
        <span id="tree-keys" className="sr-only">Up and Down move. Right opens a folder, Left closes it. Enter opens the file. Shift+F10 opens the menu of the row. Delete moves it to the Trash. Escape goes to the message box.</span>
      </div>
      {creating && <NewFileDialog {...creating} onDone={created} onCancel={() => setCreating(undefined)} />}
      {committing && <CommitDialog count={changedCount} onDone={() => { setCommitting(false); onRefresh(); }} onCancel={() => setCommitting(false)} />}
    </aside>
  );
}

// "Commit All Changes...": a message, then git add --all and git commit (main.ts "git-commit").
function CommitDialog({ count, onDone, onCancel }: { count: number; onDone: () => void; onCancel: () => void }) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const commit = async () => {
    setBusy(true);
    const r = await api.gitCommit(message);
    setBusy(false);
    if (r.error) setError(r.error); else onDone();
  };
  const ref = useModal(() => { if (!busy) onCancel(); });
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <div className="window new-file" role="dialog" aria-modal="true" aria-label="Commit all changes" ref={ref}>
        <div className="window-title"><img src={logo} alt="" /><span>Commit All Changes</span></div>
        <div className="new-file-body">
          <label htmlFor="commit-msg">A commit saves a version of the {count} changed file{count === 1 ? "" : "s"}. What changed?</label>
          <input id="commit-msg" className="input-field" autoFocus value={message} disabled={busy} placeholder="For example: Add the quiz page"
            {...fieldError("commit-error", error)}
            onChange={(e) => { setMessage(e.target.value); setError(""); }}
            onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />
          <ErrorText id="commit-error" text={error} />
        </div>
        <div className="window-buttons">
          <span className="spacer" />
          <button className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="btn primary default" onClick={commit} disabled={busy}>Commit</button>
        </div>
      </div>
    </div>
  );
}

// The kinds of "New" in the tree menu, with the names in newfile.ts (NEW_KINDS).
const NEW_LABELS: Record<string, string> = { folder: "Folder", md: "Markdown file", txt: "Text file", html: "Web page", css: "Style sheet", js: "JavaScript file",
  py: "Python file", json: "JSON file", xlsx: "Excel workbook", csv: "CSV file", docx: "Word document" };
const NEW_EXT: Record<string, string> = { md: ".md", txt: ".txt", html: ".html", css: ".css", js: ".js", py: ".py", json: ".json", xlsx: ".xlsx", csv: ".csv", docx: ".docx" };

// The name dialog of "New". main.ts adds the extension and makes the file with its start content.
function NewFileDialog({ kind, dir, onDone, onCancel }: { kind: string; dir: string; onDone: (r: { path: string; folder?: boolean }) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const what = NEW_LABELS[kind] ?? "File";
  const create = async () => {
    const r = await api.newFile(dir, name, kind);
    if (r.error) setError(r.error); else onDone(r);
  };
  const ref = useModal(onCancel);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="window new-file" role="dialog" aria-modal="true" aria-label={`New ${what}`} ref={ref}>
        <div className="window-title"><img src={logo} alt="" /><span>New {what}</span></div>
        <div className="new-file-body">
          <label htmlFor="new-file-name">Name{dir ? <> in <bdi>{dir}</bdi></> : ""}</label>
          <div className="new-folder">
            <input id="new-file-name" className="input-field" autoFocus value={name} onChange={(e) => { setName(e.target.value); setError(""); }}
              placeholder={kind === "folder" ? "Folder name" : `File name, for example ${kind === "html" ? "index" : "notes"}`}
              {...fieldError("new-file-error", error)}
              onKeyDown={(e) => { if (e.key === "Enter") create(); }} />
            {NEW_EXT[kind] && <span className="new-ext">{NEW_EXT[kind]}</span>}
          </div>
          <ErrorText id="new-file-error" text={error} />
        </div>
        <div className="window-buttons">
          <span className="spacer" />
          <button className="btn" onClick={onCancel}>Cancel</button>
          <button className="btn primary default" onClick={create}>Create</button>
        </div>
      </div>
    </div>
  );
}

const STATUS_NAMES: Record<string, string> = { M: "Modified", A: "Added", D: "Deleted", R: "Renamed", "?": "New file, not in git (untracked)" };
// The letter after a changed file name in the tree. U: untracked (a new file, not in git).
const STATUS_LETTERS: Record<string, string> = { M: "M", A: "A", D: "D", R: "R", "?": "U" };


// The project screen: a traditional list of recent projects (from the CatChat CLI sessions), and buttons to open one.
// Click selects a row, double-click or Open opens it.
function Projects({ onOpen, onCancel }: { onOpen: (path: string) => Promise<OpenResult>; onCancel?: () => void }) {
  const [projects, setProjects] = useState<Project[] | undefined>(undefined);
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    api.listProjects().then((p) => { setProjects(p); setSelected(p[0]?.path); }, () => setProjects([]));
  }, []);
  // The search matches the name and the location. Each word must match.
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = projects?.filter((p) => words.every((w) => `${p.name} ${p.display ?? p.path}`.toLowerCase().includes(w)));
  // If the selected project is not in the search result, select the first match.
  useEffect(() => {
    if (shown && !shown.some((p) => p.path === selected)) setSelected(shown[0]?.path);
  }, [query, projects]);
  const open = async (path?: string) => {
    if (!path) return;
    setError("");
    const err = await onOpen(path);
    if (err) setError(err as string);
  };
  // Escape goes back to the open project, the same as Cancel. The folder picker has its own Escape.
  useEffect(() => {
    if (!onCancel || picking) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, picking]);
  // Arrow keys and Enter work in the search field and in the list.
  const onKeys = (e: React.KeyboardEvent) => {
    if (!shown?.length) return;
    const i = shown.findIndex((p) => p.path === selected);
    if (e.key === "ArrowDown") { e.preventDefault(); setSelected(shown[Math.min(shown.length - 1, i + 1)].path); }
    if (e.key === "ArrowUp") { e.preventDefault(); setSelected(shown[Math.max(0, i - 1)].path); }
    if (e.key === "Enter") open(selected);
  };
  useEffect(() => { document.querySelector<HTMLElement>(".list-row.selected")?.scrollIntoView({ block: "nearest" }); }, [selected]);
  const selIndex = shown?.findIndex((p) => p.path === selected) ?? -1;
  const activeId = selIndex >= 0 ? `project-opt-${selIndex}` : undefined;
  return (
    <div className="projects-screen">
      {picking && <FolderPicker onPick={(path) => { setPicking(false); open(path); }} onCancel={() => setPicking(false)} />}
      <div className="window">
        <div className="window-title">
          <img src={logo} alt="" />
          <span>Open a project</span>
        </div>
        <div className="window-body">
          <p>The agent works in one folder: your project. It can read and change the files in this folder.</p>
          <div><button className="btn" onClick={() => setPicking(true)}>Open a folder...</button></div>
          <div className="list-label">Or open a recent project</div>
          {/* A combobox: the focus stays in the search field, and aria-activedescendant points to the selected project. */}
          <input className="input-field project-search" type="search" autoFocus placeholder="Search projects by name or location"
            role="combobox" aria-label="Search recent projects" aria-expanded={true} aria-autocomplete="list" aria-controls="projects-list"
            aria-activedescendant={activeId}
            value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeys} />
          <div className="listbox" role="listbox" id="projects-list" aria-label="Recent projects" tabIndex={0} onKeyDown={onKeys} aria-activedescendant={activeId}>
            {/* The column names are for the eyes. Each option has the same text. */}
            <div className="list-row list-header" aria-hidden="true">
              <span className="col-name">Name</span>
              <span className="col-path">Location</span>
              <span className="col-when">Last used</span>
              <span className="col-count">Chats</span>
            </div>
            {projects === undefined && <div className="list-empty">Loading...</div>}
            {projects?.length === 0 && <div className="list-empty">No recent projects. Click "Open a folder..." to start.</div>}
            {projects?.length! > 0 && shown!.length === 0 && <div className="list-empty">No project matches "{query}".</div>}
            {shown?.map((p, i) => (
              <div key={p.path} id={`project-opt-${i}`} role="option" aria-selected={p.path === selected} className={`list-row ${p.path === selected ? "selected" : ""}`}
                title={p.path} onClick={() => setSelected(p.path)} onDoubleClick={() => open(p.path)}>
                <span className="col-name"><FolderIcon open={false} /> {p.name}</span>
                {/* rtl puts the ellipsis on the left. bdi keeps the path itself in normal order. */}
                <span className="col-path"><bdi>{p.display ?? p.path}</bdi></span>
                <span className="col-when">{ago(p.modified)}</span>
                <span className="col-count">{p.sessions}</span>
              </div>
            ))}
          </div>
          <ErrorText text={error} />
        </div>
        <div className="window-buttons">
          <span className="spacer" />
          {onCancel && <button className="btn" onClick={onCancel}>Cancel</button>}
          <button className="btn primary default" onClick={() => open(selected)} disabled={!selected}>Open</button>
        </div>
      </div>
    </div>
  );
}

// "New chat" and the old chats of this project.
// Before Qwen makes a title: the first line of the first message, short. File lines become "File: name".
function shortText(text?: string) {
  const line = (text ?? "").replace(/^\[file\] (.*)/, (_m, p) => `File: ${p.split("/").pop()}`).split("\n")[0];
  return line.length > 60 ? `${line.slice(0, 57)}...` : line || "(no text)";
}

function dayName(ms: number) {
  const d = new Date(ms);
  const today = new Date();
  const yest = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yest.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

// The down arrow on menu buttons.
function Caret() {
  return (
    <svg className="caret" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ChatIcon() {
  return (
    <svg className="ficon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 4.5h16a1.5 1.5 0 0 1 1.5 1.5v9.5A1.5 1.5 0 0 1 20 17H10l-4.5 3.5V17H4a1.5 1.5 0 0 1-1.5-1.5V6A1.5 1.5 0 0 1 4 4.5z" fill="#1f5fc4" />
      <path d="M7 9h10M7 12.5h7" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

// The keyboard in a dropdown menu. When the menu opens, the checked item or the first item gets the focus.
// Up and Down move between the items. Enter clicks the item. Escape closes the menu and puts the focus back
// on the button that opened it. If the focus goes out of the menu (Tab or a click), the menu closes.
function useMenuKeys(open: boolean, setOpen: (open: boolean) => void) {
  const wrap = useRef<HTMLSpanElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const items = () => [...(wrap.current?.querySelectorAll<HTMLElement>(".menu button:not(:disabled), .menu input:not(:disabled)") ?? [])];
  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement as HTMLElement | null;
    const list = items();
    (list.find((el) => el.matches("input:checked")) ?? list[0])?.focus({ preventScroll: false });
  }, [open]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) return;
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      opener.current?.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      // Also for radio buttons: the arrows move the focus, they do not change the choice.
      e.preventDefault();
      const n = list.length;
      list[(i + (e.key === "ArrowDown" ? 1 : n - 1) + n) % n]?.focus();
    } else if (e.key === "Enter" && document.activeElement?.matches(".menu input")) {
      e.preventDefault();
      (document.activeElement as HTMLElement).click();
    }
  };
  const onBlur = (e: React.FocusEvent) => { if (open && !wrap.current?.contains(e.relatedTarget)) setOpen(false); };
  return { ref: wrap, onKeyDown, onBlur };
}

// The conversations of a project (right side of the project bar). The button shows the open conversation.
// The menu: New Conversation, and each conversation of the project with Rename and Delete.
function ConversationMenu({ project, busy, tick, onNew, onOpen }: { project: string; busy: boolean; tick: number; onNew: () => unknown; onOpen: (path: string) => unknown }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Session[]>([]);
  const [current, setCurrent] = useState<string | undefined>(undefined);
  const [editing, setEditing] = useState<string | undefined>(undefined);
  const [draft, setDraft] = useState("");
  const load = async () => {
    const [all, st] = await Promise.all([api.listSessions(), api.command({ type: "get_state" })]);
    setList((all ?? []).filter((s: Session) => s.cwd === project));
    setCurrent(st.data?.sessionFile);
  };
  useEffect(() => { if (!busy) load(); }, [project, busy, tick]);
  useEffect(() => api.onTitlesUpdated(load), [project]);
  const keys = useMenuKeys(open && !editing, setOpen);
  const close = () => { setOpen(false); setEditing(undefined); };
  const cur = list.find((s) => s.path === current);
  const label = cur ? sessionTitle(cur) : "New conversation";
  async function rename(s: Session) {
    if (draft.trim() && draft.trim() !== sessionTitle(s)) await api.renameSession(s.path, draft);
    setEditing(undefined);
  }
  async function remove(s: Session) {
    if (!(await api.deleteSession(s.path)).ok) return;
    if (s.path === current) await onNew();
    await load();
  }
  return (
    <span className="menu-wrap conversation-menu" {...keys}>
      {/* aria-disabled, not disabled: the button keeps the focus, and a screen reader says the reason (title). */}
      <button className={`btn small conversation-btn ${open ? "pressed" : ""}`} aria-disabled={busy} onClick={async () => { if (busy) return; if (!open) await load(); setOpen(!open); }}
        aria-expanded={open} aria-controls={open ? "conversation-menu" : undefined}
        title={busy ? "Wait until the agent is done" : "The conversations in this project"}>
        <ChatIcon /> <span className="split-label">{label}</span> <Caret />
      </button>
      {open && (
        <div className="menu conversations" id="conversation-menu" tabIndex={-1}>
          <button className="menu-strong menu-icon-row" onClick={() => { close(); onNew(); }}>
            <ChatIcon /> <span className="grow">New Conversation</span> <Shortcut k={MAC ? "Cmd+Ctrl+N" : "Ctrl+Alt+Shift+N"} />
          </button>
          <div className="menu-sep" />
          <div className="menu-head">Conversations in {project.split(/[\\/]/).pop()}</div>
          {list.length === 0 && <div className="menu-empty">No conversations yet.</div>}
          {list.map((s) => (
            <div key={s.path} className={`conv-row ${s.path === current ? "current" : ""}`}>
              {editing === s.path ? (
                <input className="input-field conv-edit" autoFocus aria-label="Conversation name" value={draft} onChange={(e) => setDraft(e.target.value)}
                  onBlur={() => rename(s)}
                  onKeyDown={(e) => { if (e.key === "Enter") rename(s); if (e.key === "Escape") { e.stopPropagation(); setEditing(undefined); } }} />
              ) : (
                <button className="conv-open" onClick={() => { close(); if (s.path !== current) onOpen(s.path); }}>
                  <span className="history-title">{sessionTitle(s)}</span>
                  <span className="history-sub">{ago(s.modified)} {"\u00b7"} {s.count} message{s.count === 1 ? "" : "s"}{s.path === current ? " \u00b7 open" : ""}</span>
                </button>
              )}
              {editing !== s.path && (
                <span className="conv-actions">
                  <button className="icon-btn" data-tip="Rename" aria-label={`Rename ${sessionTitle(s)}`} onClick={() => { setDraft(sessionTitle(s)); setEditing(s.path); }}>
                    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 14.5V16h1.5l8.6-8.6-1.5-1.5zM15.3 6.2l-1.5-1.5 1.1-1.1a1 1 0 0 1 1.4 0l.1.1a1 1 0 0 1 0 1.4z" /></svg>
                  </button>
                  <button className="icon-btn" data-tip="Delete" aria-label={`Delete ${sessionTitle(s)}`} onClick={() => remove(s)}>
                    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 6h10M8 6V4.5h4V6M6.5 6l.7 9.5h5.6l.7-9.5" /></svg>
                  </button>
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </span>
  );
}

// ---- side panel (right): pinned files and the web preview ----

function GlobeIcon() {
  return (
    <svg className="ficon" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
      <circle cx="10" cy="10" r="7.5" /><path d="M2.5 10h15M10 2.5c2.2 2.3 3.2 4.8 3.2 7.5s-1 5.2-3.2 7.5c-2.2-2.3-3.2-4.8-3.2-7.5s1-5.2 3.2-7.5z" />
    </svg>
  );
}

function MaximizeIcon() {
  return (
    <svg className="ficon" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11.5 3.5h5v5M16.5 3.5 11 9M8.5 16.5h-5v-5M3.5 16.5 9 11" />
    </svg>
  );
}

interface SidePanelProps {
  side: SideState; width: number; setWidth: (w: number) => void; onActivate: (id: string) => void; onClose: (id: string) => void;
  onOpenWeb: (url: string) => void; fileTick: string; reloadTick: number; files: string[]; webApp?: WebApp; onReveal: (p: string) => void;
  onStartServer: (sv: Server) => void; busy: boolean; onEdited: (p: string) => void; onEditorFocus: (info: FocusInfo) => void;
  markOf: (p: string) => string | undefined;
}
function SidePanel({ side, width, setWidth, onActivate, onClose, onOpenWeb, fileTick, reloadTick, files, webApp, onReveal, onStartServer, busy, onEdited, onEditorFocus, markOf }: SidePanelProps) {
  // Drag the left edge to change the width (240 px to 75% of the window).
  const drag = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    let w = startW;
    const move = (ev: MouseEvent) => { w = Math.max(240, Math.min(window.innerWidth * 0.75, startW + startX - ev.clientX)); setWidth(w); };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      document.body.classList.remove("resizing");
      try { localStorage.setItem("sideWidth", String(Math.round(w))); } catch { /* No storage. */ }
    };
    document.body.classList.add("resizing");
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  // The arrow keys on the left edge: Left makes the panel wider, Right makes it narrower.
  const maxW = () => window.innerWidth * 0.75;
  const keyWidth = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowLeft" ? 16 : e.key === "ArrowRight" ? -16 : 0;
    if (!step) return;
    e.preventDefault();
    const w = Math.round(Math.max(240, Math.min(maxW(), width + step)));
    setWidth(w);
    try { localStorage.setItem("sideWidth", String(w)); } catch { /* No storage. */ }
  };
  const id = (t: SideTab) => (t.type === "web" ? "web" : `file:${t.path}`);
  const active = side.tabs.find((t) => id(t) === side.active) ?? side.tabs[0];
  const name = (t: SideTab) => (t.type === "web" ? "Preview" : t.path.split("/").pop());
  // The ids for aria-controls and aria-labelledby. A path can have any letter, so use the index.
  const tabId = (i: number) => `side-tab-${i}`;
  const activeIndex = side.tabs.indexOf(active!);
  return (
    <aside className="side-panel" style={{ width }} aria-label="Side panel">
      <div className="side-resize" onMouseDown={drag} title="Drag to change the width" role="separator" aria-orientation="vertical" aria-label="Width of the side panel"
        tabIndex={0} onKeyDown={keyWidth} aria-valuenow={Math.round(width)} aria-valuemin={240} aria-valuemax={Math.round(maxW())} />
      <div className="side-tabs" role="tablist" aria-label="Open files" onKeyDown={tabKeys}>
        {side.tabs.map((t, i) => (
          <span key={id(t)} className={`side-tab ${t === active ? "on" : ""}`} role="presentation">
            <button role="tab" id={tabId(i)} aria-selected={t === active} aria-controls="side-tabpanel" tabIndex={t === active ? 0 : -1}
              onClick={() => onActivate(id(t))} title={t.type === "web" ? t.url ?? "Web preview" : t.path}>
              {t.type === "web" ? <GlobeIcon /> : <FileIcon name={t.path} />}
              {/* A changed file: the same colors as the tree (green new, blue modified), and a dot. */}
              {(() => {
                const m = t.type === "file" ? markOf?.(t.path) : undefined;
                const cls = m ? gitClass(m) : "";
                return <span className={`side-tab-name ${cls}`} title={m ? STATUS_NAMES[m] ?? "Changed" : undefined}>{name(t)}{m && <><span className="tab-dot" aria-hidden="true"> &bull;</span><span className="sr-only">, {(STATUS_NAMES[m] ?? "changed").split(",")[0].toLowerCase()}</span></>}</span>;
              })()}
            </button>
            <button className="side-tab-close" onClick={() => onClose(id(t))} aria-label={`Close ${name(t)}`} title="Close">&times;</button>
          </span>
        ))}
      </div>
      <div className="side-body" id="side-tabpanel" role="tabpanel" aria-labelledby={activeIndex >= 0 ? tabId(activeIndex) : undefined}>
        {active?.type === "file" && <FilePane key={active.path} path={active.path} changesAt={active.changes} tick={fileTick} onReveal={onReveal} onPreview={onOpenWeb} busy={busy} onEdited={onEdited} onEditorFocus={onEditorFocus} />}
        {/* The web preview stays mounted (hidden) when another tab is on, so the page keeps its state. */}
        {side.tabs.some((t) => t.type === "web") && (
          <WebPane hidden={active?.type !== "web"} tab={side.tabs.find((t) => t.type === "web")} reloadTick={reloadTick} webApp={webApp} onOpen={onOpenWeb} onStartServer={onStartServer} />
        )}
      </div>
    </aside>
  );
}

// The words after "Changes" for a file diff: what the diff compares with.
function changesSince(diff?: FileDiff) {
  if (diff?.base === "last commit") {
    return "since the last commit";
  }
  if (diff?.base === "before the agent") {
    return "since the agent changed it";
  }
  if (diff?.status === "added") {
    return "(a new file)";
  }
  return "";
}

// The note for a file that the pane cannot show as text, with the name of the button that opens it.
function notTextNote(f: FileData) {
  const reason = f.big ? "This file is too large to show." : "This file is not text.";
  return <p className="muted pad">{reason} Choose "Show in Folder" to find it.</p>;
}

// The note above the changes. A diff that the editor cannot show inline gets a Roll back button.
function diffNote({ diff, since, original, rollBack }: { diff: FileDiff; since: string; original?: string; rollBack: () => void }) {
  const inline = original !== undefined;
  let text;
  if (inline) {
    text = <>Changes {since}.</>;
  } else if (diff.status === "deleted") {
    text = <>The file was deleted.</>;
  } else {
    text = <>This file changed {since}. CatChat Desktop cannot show the changes of this file type.</>;
  }
  return (
    <div className="diff-note">
      {text}
      {!inline && <button className="btn small" onClick={rollBack}>Roll back...</button>}
    </div>
  );
}

// A pinned file: the whole text with line numbers, or the image. It reads the file again after each change.
function FilePane({ path, changesAt, tick, onReveal, onPreview, busy, onEdited, onEditorFocus }: {
  path: string; changesAt?: number; tick: string; onReveal: (p: string) => void; onPreview: (url: string) => void; busy: boolean;
  onEdited: (p: string) => void; onEditorFocus?: (info: FocusInfo) => void;
}) {
  const [f, setF] = useState<FileData | undefined>(undefined);
  useEffect(() => { api.fileRead(path).then(setF); }, [path, tick]);
  // The changes of the file (git: since the last commit; else since the agent first changed it in this chat).
  const [diff, setDiff] = useState<FileDiff | undefined>(undefined);
  useEffect(() => { api.fileView(path).then(setDiff); }, [path, tick]);
  const changed = diff && !diff.error && diff.status !== "same";
  const [showDiff, setShowDiff] = useState(!!changesAt);
  useEffect(() => { if (changesAt) setShowDiff(true); }, [changesAt]);
  // No changes are left (for example the student reverted all blocks): leave the Changes mode.
  useEffect(() => { if (diff && !diff.error && diff.status === "same") setShowDiff(false); }, [diff]);
  const since = changesSince(diff);
  // A text file: edit it here. The agent learns that no file is open when the pane closes.
  const editable = isEditable(path) && f?.text !== undefined;
  // The editor shows the changes inline, with Revert and Keep for each block (editor.tsx, @codemirror/merge).
  const canShowInline = showDiff && changed && editable && !diff.binary && !diff.big;
  const original = canShowInline ? (diff.before ?? "") : undefined;
  const rollBack = async () => { if (await api.rollBack(path)) setShowDiff(false); };
  useEffect(() => () => onEditorFocus?.(null), []);
  // A read-only view: the agent learns which file the student looks at (no editor_edit).
  useEffect(() => { if (f && !editable) onEditorFocus?.({ path, readOnly: true }); }, [path, !!f, editable]);
  const ext = path.split(".").pop()!.toLowerCase();
  return (
    <div className="file-pane">
      <div className="pane-bar">
        <span className="pane-path" title={path}><bdi>{path}</bdi></span>
        {!editable && f && <span className="ro-badge" title="This is a preview. You cannot change the file here.">
          <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" /></svg>
          Read-only
        </span>}
        {changed && (
          <button className={`btn small toggle ${showDiff ? "toggle-on" : ""}`} aria-pressed={showDiff} onClick={() => setShowDiff((v) => !v)}
            title={`Show the changes ${since}`}>Changes</button>
        )}
        <button className="btn small" onClick={() => onReveal(path)}>Show In Project</button>
        <FileButtons path={path} except={["view", "diff"]} />
      </div>
      {f?.error && <p className="error pad">{f.error}</p>}
      {f?.image && <div className="pane-image"><img src={f.image} alt={path} /></div>}
      {f?.sheets && <ExcelGrid sheets={f.sheets} />}
      {(f?.binary || f?.big) && notTextNote(f)}
      {showDiff && changed && diffNote({ diff, since, original, rollBack })}
      {editable && <TextEditor path={path} text={f!.text} busy={busy} onSaved={onEdited} onFocusInfo={onEditorFocus} original={original} />}
      {!editable && f?.text !== undefined && (
        <div className="diff-view pane-text" tabIndex={0}>
          {f.text.split("\n").map((line, i) => <div key={i} className="dl ctx"><span className="ln">{i + 1}</span><span className="dt">{line}</span></div>)}
        </div>
      )}
    </div>
  );
}

// An .xlsx file in the side panel: sheet tabs and a grid with column letters and row numbers.
// A formula with no saved result (excel_write does not calculate) shows the formula in gray. Excel calculates it on open.
const colName = (i: number): string => (i >= 26 ? colName(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
function ExcelGrid({ sheets }: { sheets: Sheet[] }) {
  const [tab, setTab] = useState(0);
  // Like Excel, empty cells fill the pane to the right and to the bottom. fill: the number of columns and rows
  // that the pane can show, from the size of a cell. It changes when the pane changes size.
  const scroll = useRef<HTMLDivElement>(null);
  const [fill, setFill] = useState({ cols: 12, rows: 40 });
  // A click on a cell selects it and shows a small "read-only" note for some seconds.
  const [sel, setSel] = useState<{ r: number; c: number } | undefined>(undefined);
  const [note, setNote] = useState(0);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(0), 2500); return () => clearTimeout(t); }, [note]);
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const measure = () => {
      const cell = el.querySelector<HTMLElement>("tbody td:last-child");
      const head = el.querySelector<HTMLElement>("tbody th");
      const w = cell?.offsetWidth || 80;
      const h = cell?.offsetHeight || 24;
      const cols = Math.ceil((el.clientWidth - (head?.offsetWidth || 40)) / w) + 1;
      const rows = Math.ceil(el.clientHeight / h) + 1;
      setFill((f) => (f.cols === cols && f.rows === rows ? f : { cols, rows }));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  const sheet = sheets[Math.min(tab, sheets.length - 1)];
  if (!sheet) return <p className="muted pad">The workbook has no sheets.</p>;
  const cols = Math.max(fill.cols, sheet.cells.reduce((m, r) => Math.max(m, r.length), 0));
  const rows = [...sheet.cells, ...Array.from({ length: Math.max(0, fill.rows - sheet.cells.length) }, () => [])];
  const uncalculated = sheet.cells.some((r) => r.some((c) => c?.f && c.v === ""));
  return (
    <div className="xl">
      <div className={`xl-readonly ${note ? "show" : ""}`} role="status" aria-live="polite">{note ? <>Read-only view. Choose "Show in Folder" to find the spreadsheet.</> : ""}</div>
      {sheets.length > 1 && (
        <div className="xl-tabs" role="tablist" aria-label="Sheets" onKeyDown={tabKeys}>
          {sheets.map((s, i) => <button key={s.name} id={`xl-tab-${i}`} role="tab" aria-selected={i === tab} aria-controls="xl-sheet" tabIndex={i === tab ? 0 : -1} className={i === tab ? "on" : ""} onClick={() => setTab(i)}>{s.name}</button>)}
        </div>
      )}
      {uncalculated && <p className="xl-note">Gray cells are formulas with no result yet. Excel calculates them when you open the file.</p>}
      {/* With sheet tabs: the tab panel of the sheet. With one sheet: a region with the sheet name. */}
      <div className="xl-scroll" tabIndex={0} ref={scroll} id="xl-sheet"
        {...(sheets.length > 1 ? { role: "tabpanel", "aria-labelledby": `xl-tab-${Math.min(tab, sheets.length - 1)}` } : { role: "region", "aria-label": `Sheet ${sheet.name}` })}>
        <table className="xl-grid">
          <thead><tr><th className="xl-corner" />{Array.from({ length: cols }, (_, i) => <th key={i} scope="col">{colName(i)}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, ri) => (
              <tr key={ri}>
                <th scope="row">{ri + 1}</th>
                {Array.from({ length: cols }, (_, ci) => {
                  const c = r[ci];
                  const pending = c?.f && c.v === "";
                  return (
                    <td key={ci} className={[c?.n && "num", c?.b && "bold", pending && "formula", sel?.r === ri && sel?.c === ci && "sel"].filter(Boolean).join(" ") || undefined}
                      onClick={() => { setSel({ r: ri, c: ci }); setNote(Date.now()); }}
                      title={c ? (c.f ? `${colName(ci)}${ri + 1}: ${c.f}${c.v !== "" ? ` = ${c.v}` : ""}` : `${colName(ci)}${ri + 1}: ${c.v}`) : undefined}>
                      {pending ? c.f : c?.v}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sheet.cut && <p className="xl-note">The sheet has {sheet.rows} rows and {sheet.cols} columns. The view shows at most 500 rows and 52 columns.</p>}
    </div>
  );
}

// "3000" -> http://localhost:3000, "localhost:5173/x" -> http://localhost:5173/x. A file path stays (the caller makes a file URL).
function previewUrl(input: string) {
  const t = input.trim();
  if (/^\d{2,5}$/.test(t)) return `http://localhost:${t}`;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(t)) return `http://${t}`;
  return t;
}

// Static previews use an isolated session issued by the main process.
function staticPreview(url?: string) {
  if (!url?.startsWith("catchat-preview://")) return undefined;
  try {
    const parsed = new URL(url);
    return { partition: `catchat-preview-${parsed.hostname}`, path: decodeURIComponent(parsed.pathname.slice(1)) };
  } catch { return undefined; }
}

// The web preview: an embedded browser for a local server or a project HTML file. It reloads after each agent turn.
function WebPane({ hidden, tab, reloadTick, webApp, onOpen, onStartServer }: {
  hidden: boolean; tab?: Extract<SideTab, { type: "web" }>; reloadTick: number; webApp?: WebApp; onOpen: (url: string) => void; onStartServer?: (sv: Server) => void;
}) {
  const view = useRef<Webview>(null);
  const [address, setAddress] = useState(tab?.url ?? "");
  const [failed, setFailed] = useState<string | undefined>(undefined);
  const url = tab?.url;
  const staticPage = staticPreview(url);
  const partition = staticPage?.partition ?? "persist:catchat-preview";
  useEffect(() => { setAddress(staticPage?.path ?? url ?? ""); setFailed(undefined); }, [url, tab?.at]);
  // The webview methods throw until the webview gives "dom-ready" (for example a reload just after Launch).
  // So call them only after dom-ready. A new url makes a new page, so it is not ready again.
  const ready = useRef(false);
  const call = (method: WebviewMethod) => { if (ready.current) view.current?.[method]?.(); };
  useEffect(() => { if (url && reloadTick) { setFailed(undefined); call("reload"); } }, [reloadTick]);
  useEffect(() => {
    const v = view.current;
    ready.current = false;
    if (!v) return;
    const onReady = () => { ready.current = true; };
    v.addEventListener("dom-ready", onReady);
    const nav = (e: DidNavigate) => { setAddress(staticPreview(e.url)?.path ?? e.url); setFailed(undefined); };
    const fail = (e: DidFailLoad) => { if (e.errorCode !== -3 && e.isMainFrame !== false) setFailed(e.errorDescription || "The page did not load."); };
    // The webview events are not in the DOM types, so the listeners are cast to EventListener.
    v.addEventListener("did-navigate", nav as EventListener);
    v.addEventListener("did-navigate-in-page", nav as EventListener);
    v.addEventListener("did-fail-load", fail as EventListener);
    return () => { v.removeEventListener("dom-ready", onReady); v.removeEventListener("did-navigate", nav as EventListener); v.removeEventListener("did-navigate-in-page", nav as EventListener); v.removeEventListener("did-fail-load", fail as EventListener); };
  }, [url]);
  // Only this project: a local server (localhost) or a file in the project. Other sites open in the browser.
  async function go(input: string) {
    let u = previewUrl(input);
    if (/^https?:/i.test(u) && !isLocalUrl(u)) return setFailed("The preview shows only this project: a local server (localhost) or a project file. Open other sites in the browser.");
    if (!isLocalUrl(u)) u = await api.fileUrl(u);
    if (u) onOpen(u); else setFailed(`There is no file ${input} in the project.`);
  }
  const server = webApp?.server;
  return (
    <div className="web-pane" hidden={hidden}>
      <div className="pane-bar">
        <button className="icon-btn" onClick={() => call("goBack")} aria-label="Back" title="Back">&larr;</button>
        <button className="icon-btn" onClick={() => call("goForward")} aria-label="Forward" title="Forward">&rarr;</button>
        <button className="icon-btn" onClick={() => { setFailed(undefined); call("reload"); }} aria-label="Reload" title="Reload">&#x21bb;</button>
        <input className="input-field pane-address" aria-label="Page address" value={address} placeholder={webApp?.server ? `localhost:${webApp.server.port}` : webApp?.pages?.[0] ?? "A project file"} spellCheck={false}
          onChange={(e) => setAddress(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") go(address); }} />
        <FileButtons path={staticPage?.path} except={["launch"]} />
        {url && <button className="btn small" onClick={() => call("openDevTools")} title="Developer tools for the page">Tools</button>}
        {url && /^https?:/.test(url) && <button className="btn small" onClick={() => api.openExternal(address || url)} title="Open in the browser">Browser</button>}
      </div>
      {url ? (
        <div className="web-frame">
          <webview key={partition} ref={view} src={url} partition={partition} />
          {failed && (
            <div className="web-failed">
              <strong>The page did not load.</strong>
              <span>{failed}</span>
              <span>If it is a local server, start it first (or ask the agent to start it), then click Reload.</span>
            </div>
          )}
        </div>
      ) : (
        <div className="web-start">
          {server ? <>
            <p>This project is a {server.tool} app. Start it to see it here, next to the chat.</p>
            <div className="web-picks">
              <button className="btn small primary" onClick={() => onStartServer?.(server)} title="The agent starts the app. It asks you first.">Start <code>{server.command}</code></button>
              <button className="btn small" onClick={() => go(String(server.port))} title="If the app runs now"><GlobeIcon /> localhost:{server.port}</button>
            </div>
          </> : webApp?.pages?.length ? <>
            <p>Show a web page of this project, next to the chat:</p>
            <div className="web-picks">
              {webApp.pages.map((f) => <button key={f} className="btn small" onClick={() => go(f)}><FileIcon name={f} /> {f}</button>)}
            </div>
          </> : <p>This project has no web pages to preview.</p>}
          <p className="muted small">The preview reloads each time the agent is done.</p>
        </div>
      )}
    </div>
  );
}

// The small button that opens a recent item in a new window.
function NewWindowButton({ onClick, name }: { onClick: () => void; name?: string }) {
  return (
    <button className="icon-btn new-window-btn" onClick={onClick} aria-label={name ? `Open ${name} in a new window` : "Open in a new window"} data-tip="Open in a new window">
      <WindowIcon />
    </button>
  );
}

function WindowIcon() {
  return (
    <svg className="ficon window-icon" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2" y="4" width="17" height="14" rx="2" fill="#fff" stroke="#002f87" strokeWidth="1.6" />
      <path d="M2 8h17" stroke="#002f87" strokeWidth="1.6" />
      <circle cx="4.6" cy="6" r=".7" fill="#002f87" /><circle cx="6.8" cy="6" r=".7" fill="#002f87" />
      <circle cx="18.5" cy="17.5" r="5" fill="#d4a017" />
      <path d="M18.5 15v5M16 17.5h5" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function HistoryRow({ icon, title, sub, current, onClick, hint }: { icon: string; title: string; sub: string; current: boolean; onClick: (e: React.MouseEvent) => void; hint: string }) {
  return (
    <button className={`history-row ${current ? "current" : ""}`} onClick={onClick} title={hint}>
      <span className={`history-icon is-${icon}`}><KindIcon kind={icon} open={false} /></span>
      <span className="history-text">
        <span className="history-title">{title}</span>
        <span className="history-sub">{sub}</span>
      </span>
    </button>
  );
}

// The session button (upper right): "Chat: <name>", "Project: <name>", or "Advising".
// The menu: New Chat, New Project..., Advising, the five last chats and projects, and all of the history.
const KIND_NAMES: Record<string, string> = { chat: "Chat", project: "Project", advising: "Advising", classes: "Classes", class: "Class" };

function KindIcon({ kind, open }: { kind: string; open?: boolean }) {
  if (kind === "chat") return <ChatIcon />;
  if (kind === "advising") return <AdvisingIcon />;
  if (kind === "classes" || kind === "class") return <ClassIcon />;
  return <FolderIcon open={open} />;
}

// A book: Classes and class chats.
function ClassIcon() {
  return (
    <svg className="ficon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 5.5C5.5 4 8.5 4 12 6c3.5-2 6.5-2 9-.5V19c-2.5-1.5-5.5-1.5-9 .5-3.5-2-6.5-2-9-.5z" fill="#002f87" />
      <path d="M12 6v13.5" stroke="#d4a017" strokeWidth="1.6" />
      <path d="M5.5 8.5c1.6-.6 3.3-.5 4.8.2M5.5 11.5c1.6-.6 3.3-.5 4.8.2M13.7 8.7c1.5-.7 3.2-.8 4.8-.2" stroke="#fff" strokeWidth="1" strokeLinecap="round" />
    </svg>
  );
}

function AdvisingIcon() {
  return (
    <svg className="ficon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3 1.5 8 12 13l10.5-5z" fill="#002f87" />
      <path d="M5.5 10.5V15c0 1.8 3 3.5 6.5 3.5s6.5-1.7 6.5-3.5v-4.5L12 13.6z" fill="#d4a017" />
      <path d="M21.5 8.5V14" stroke="#002f87" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

// Keyboard shortcuts as the menu bar shows them (main.ts buildMenu).
const MAC = navigator.userAgent.includes("Mac");
const keyText = (k: string) => (MAC ? k.replace("Ctrl+", "\u2303").replace("Alt+", "\u2325").replace("Shift+", "\u21e7").replace("Cmd+", "\u2318") : k.replace("Cmd+", "Ctrl+"));
const Shortcut = ({ k }: { k: string }) => <kbd className="shortcut">{keyText(k)}</kbd>;

// ---- Classes (classes.ts): the overview session and the class chats ----

const CLASSES_TASKS = [
  ["This week", "What is due this week in all my classes? Make me a plan for the week."],
  ["My grades", "Show my grade so far in each class. Which class needs the most attention?"],
  ["Important dates", "What are the important dates this term, for example the last day to withdraw?"],
  ["Late work", "Do I have late work? What should I do about it?"],
];
const CLASS_TASKS = [
  ["What is due next?", "What is due next in this class, and what do I need to do for it?"],
  ["My grade", "What is my grade so far in this class, by category?"],
  ["This week's topic", "Explain this week's topic from the lecture notes. Start simple."],
  ["Practice", "Give me three practice questions on this week's topic, one at a time."],
];

// "in 3 days", "today", "2 days late".
const dueText = (d: number) => (d === 0 ? "today" : d === 1 ? "tomorrow" : d > 1 ? `in ${d} days` : d === -1 ? "1 day late" : `${-d} days late`);

// The left panel. Overview: the classes (a click opens the class chat) and tasks. Class chat: the class,
// its tasks, the linked project, and a link back to all classes.
function ClassesPanel({ kind, busy, onAsk, onClass, onOpenProject, onLink, tick }: {
  kind: string; busy: boolean; onAsk: (q: string) => unknown; onClass: (code?: string) => unknown; onOpenProject: (path: string) => unknown; onLink: () => void; tick: number;
}) {
  const [data, setData] = useState<ClassData | undefined>(undefined);
  useEffect(() => { api.classInfo().then(setData); }, [kind, tick]);
  if (!data) return <aside className="tree advising-tasks" aria-label="Classes" />;
  const me = data.classes.find((c) => c.code === data.code);
  const tasks = kind === "class" ? CLASS_TASKS : CLASSES_TASKS;
  return (
    <aside className="tree advising-tasks classes-panel" aria-label="Classes">
      <BusyNote id="classes-busy" busy={busy} text="Wait until the agent is done." />
      {kind === "class" && me ? (
        <div className="class-card current">
          <button className="link-btn" onClick={() => { if (!busy) onClass(); }} {...busyProps(busy, "classes-busy")}>&larr; All classes</button>
          <div className="class-code">{me.code}</div>
          <div className="class-title">{me.title}</div>
          <div className="class-meta">{me.instructor}<br />{me.meets} {"\u00b7"} {me.room}</div>
          <div className="class-grade">Grade so far: <strong>{me.grade}% ({me.letter})</strong></div>
        </div>
      ) : (
        <>
          <div className="tree-head"><span className="small muted">My classes {"\u00b7"} {data.term.name}</span></div>
          <div className="class-list">
            {data.classes.map((c) => (
              <button key={c.code} className="class-card" {...busyProps(busy, "classes-busy")} onClick={() => { if (!busy) onClass(c.code); }} title={`Open the ${c.code} chat`}>
                <span className="class-row"><span className="class-code">{c.code}</span><span className="class-letter">{c.letter}</span></span>
                <span className="class-title">{c.title}</span>
                {c.next && <span className={`class-next ${c.next.in_days < 0 ? "late" : c.next.in_days <= 2 ? "soon" : ""}`}>{c.next.name} {"\u00b7"} {dueText(c.next.in_days)}</span>}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="tree-head"><span className="small muted">Tasks</span></div>
      <div className="tree-body">
        {tasks.map(([title, q]) => (
          <button key={title} className="advising-task" {...busyProps(busy, "classes-busy")} onClick={() => { if (!busy) onAsk(q); }} title={q}>
            <strong>{title}</strong>
            <span>{q}</span>
          </button>
        ))}
      </div>
      {kind === "class" && (
        <div className="class-project">
          <div className="small muted">Project for this class</div>
          {data.link ? (
            <>
              <button className="btn small class-project-open" onClick={() => onOpenProject(data.link!)} title={data.link}>
                <FolderIcon open={false} /> <span className="split-label">{data.link.split(/[\\/]/).pop()}</span>
              </button>
              <span className="class-project-actions">
                <button className="link-btn" onClick={() => api.openInWindow(data.link)}>New window</button>
                <button className="link-btn" onClick={onLink}>Change...</button>
                <button className="link-btn" onClick={async () => { await api.linkClassProject(null); api.classInfo().then(setData); }}>Unlink</button>
              </span>
            </>
          ) : (
            <button className="btn small" onClick={onLink}><FolderIcon open={false} /> Link a project...</button>
          )}
        </div>
      )}
      <p className="demo-note pad"><span className="demo-badge">Demo</span> Mock class data.</p>
    </aside>
  );
}

// The start screen of Classes and of a class chat. Overview: the work due soon and the next term date.
function ClassesIntro({ kind, code }: { kind: string; code?: string }) {
  const [data, setData] = useState<ClassData | undefined>(undefined);
  useEffect(() => { api.classInfo().then(setData); }, [kind, code]);
  const me = data?.classes.find((c) => c.code === code);
  return (
    <div className="empty advising-intro">
      <ClassIcon />
      <h2>{kind === "class" ? `${code}${me ? `: ${me.title}` : ""}` : "My Classes"}</h2>
      <p>{kind === "class"
        ? "Ask about assignments, your grade, the syllabus, or the lecture notes. The helper explains and gives hints. It does not do graded work for you."
        : "See what is due, your grades, and the important dates in all your classes. Pick a class on the left to open its chat."}</p>
      {kind === "classes" && data && (
        <div className="due-list">
          <div className="due-head">Due in the next two weeks</div>
          {data.upcoming.work.slice(0, 7).map((w) => (
            <div key={`${w.course}-${w.name}`} className={`due-row ${w.in_days < 0 ? "late" : w.in_days <= 2 ? "soon" : ""}`}>
              <span className="due-course">{w.course}</span>
              <span className="due-name">{w.name}</span>
              <span className="due-when">{dueText(w.in_days)}</span>
            </div>
          ))}
          {data.upcoming.term_dates[0] && (
            <div className="due-term"><strong>{data.upcoming.term_dates[0].what.replace(/ \(mock\)$/, "")}</strong> {"\u00b7"} {dueText(data.upcoming.term_dates[0].in_days)}</div>
          )}
        </div>
      )}
      <p className="demo-note"><span className="demo-badge">Demo</span> The classes, grades, and dates are mock data.</p>
    </div>
  );
}

// The start screen of the advising session: what the advisor can do, and example questions. A click sends one.
const ADVISING_EXAMPLES = [
  ["Plan next semester", "What classes should I take next semester? I want to graduate on time."],
  ["Check my progress", "How far am I from my degree? Show what is done and what is left."],
  ["Review my transcript", "Show my transcript and my GPA. Which grades are a problem?"],
  ["Map out graduation", "Make a plan for each semester until I graduate."],
  ["Send my plan", "Send my plan for next semester to my advisor for approval."],
];

// A button that waits for the agent: aria-disabled (not disabled), so it keeps the focus, and the visible reason
// (BusyNote) is its description for a screen reader.
const busyProps = (busy: boolean, noteId: string) => ({ "aria-disabled": busy, "aria-describedby": busy ? noteId : undefined });
function BusyNote({ id, busy, text }: { id: string; busy: boolean; text: string }) {
  return busy ? <p id={id} className="busy-note">{text}</p> : null;
}

// The left panel of the advising view: the advising tasks. A click sends the task. It is always there.
function AdvisingTasks({ busy, onAsk }: { busy: boolean; onAsk: (q: string) => unknown }) {
  return (
    <aside className="tree advising-tasks" aria-label="Advising tasks">
      <div className="tree-head"><span className="small muted">Advising tasks</span></div>
      <BusyNote id="advising-busy" busy={busy} text="Wait until the advisor is done." />
      <div className="tree-body">
        {ADVISING_EXAMPLES.map(([title, q]) => (
          <button key={title} className="advising-task" {...busyProps(busy, "advising-busy")} onClick={() => { if (!busy) onAsk(q); }} title={q}>
            <strong>{title}</strong>
            <span>{q}</span>
          </button>
        ))}
      </div>
      <p className="demo-note pad"><span className="demo-badge">Demo</span> Mock student data.</p>
    </aside>
  );
}

function AdvisingIntro() {
  return (
    <div className="empty advising-intro">
      <AdvisingIcon />
      <h2>Academic Advising</h2>
      <p>Plan your classes and check your progress toward your degree. The advisor reads your transcript, your major
        requirements, and next semester's classes.</p>
      <p>Pick a task on the left, or ask a question below.</p>
      <p className="demo-note"><span className="demo-badge">Demo</span> The student record and the class list are mock data. For official decisions, talk to your advisor.</p>
    </div>
  );
}

// A new chat: the eight last chats, projects, and the advising session as buttons at the top. A click opens one
// (Cmd+click: in a new window). When the chat starts, the buttons fade away.
function RecentStrip({ hide, current, onOpen, onOpenNew }: { hide: boolean; current: string; onOpen: (s: Session) => unknown; onOpenNew: (s: Session) => unknown }) {
  const [list, setList] = useState<Session[]>([]);
  const [gone, setGone] = useState(hide);
  useEffect(() => { api.listSessions().then((all) => setList(recentItems((all ?? []).filter((s: Session) => s.cwd !== current && s.exists), 8))); }, [current]);
  useEffect(() => api.onTitlesUpdated(() => api.listSessions().then((all) => setList(recentItems((all ?? []).filter((s: Session) => s.cwd !== current && s.exists), 8)))), [current]);
  useEffect(() => {
    if (!hide) return setGone(false);
    const t = setTimeout(() => setGone(true), 450);
    return () => clearTimeout(t);
  }, [hide]);
  if (gone || list.length === 0) return null;
  return (
    <div className={`recent-strip ${hide ? "fading" : ""}`}>
      <div className="recent-strip-head">Continue where you left off</div>
      <div className="recent-strip-items">
        {list.map((s) => (
          <button key={s.path} className={`recent-chip kind-${s.kind}`} title={`${sessionSub(s)}\n${MAC ? "\u2318" : "Ctrl+"}click: open in a new window`}
            onClick={(e) => ((e.metaKey || e.ctrlKey) ? onOpenNew(s) : onOpen(s))}>
            <KindIcon kind={s.kind} open={false} />
            <span className="recent-chip-text">
              <span className="recent-chip-title">{sessionTitle2(s)}</span>
              <span className="recent-chip-sub">{KIND_NAMES[s.kind]} {"\u00b7"} {ago(s.modified)}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

// The session menu: the new items (with their shortcuts) on the left, the five last chats and projects on the right.
interface SessionMenuProps {
  info: AppInfo; name?: string; busy: boolean; onNewChat: () => void; onNewProject: () => void; onNewChatHere: () => void;
  onAdvising: () => void; onClasses: () => void; onOpen: (s: Session) => void; onAllProjects: () => void; onHistory: () => void;
}
function SessionMenu({ info, name, busy, onNewChat, onNewProject, onNewChatHere, onAdvising, onClasses, onOpen, onAllProjects, onHistory }: SessionMenuProps) {
  const [open, setOpen] = useState(false);
  const [sessions, setSessions] = useState<Session[]>([]);
  // Qwen makes the titles in the background. Read the list again when new titles are there.
  useEffect(() => api.onTitlesUpdated(() => { if (open) api.listSessions().then(setSessions); }), [open]);
  async function toggle() {
    if (!open) setSessions(await api.listSessions());
    setOpen(!open);
  }
  const close = () => setOpen(false);
  const keys = useMenuKeys(open, setOpen);
  const kind = info.kind ?? (info.chat ? "chat" : "project");
  const projectName = info.project?.split(/[\\/]/).pop();
  const label = kind === "advising" ? "Advising" : kind === "classes" ? "Classes" : kind === "class" ? `Class: ${projectName}`
    : `${KIND_NAMES[kind]}: ${kind === "project" ? projectName : name ?? "New chat"}`;
  const recent = recentItems(sessions, 5);
  const item = (icon: ReactNode, text: string, k: string | undefined, onClick: () => void, cls = "") => (
    <button className={`menu-icon-row ${cls}`} onClick={() => { close(); onClick(); }}>
      {icon} <span className="grow">{text}</span> {k && <Shortcut k={k} />}
    </button>
  );
  return (
    <span className="menu-wrap session-menu" {...keys}>
      <button className={`btn session-btn kind-${kind} ${open ? "pressed" : ""}`} onClick={() => { if (!busy) toggle(); }} aria-disabled={busy}
        aria-expanded={open} aria-controls={open ? "session-menu" : undefined}
        title={busy ? "Wait until the agent is done" : info.project}>
        <KindIcon kind={kind} open /> <span className="split-label">{label}</span> <Caret />
      </button>
      {open && (
        <div className="menu session" id="session-menu" tabIndex={-1}>
          <div className="session-col">
            {item(<ChatIcon />, "New Chat", "Cmd+N", onNewChat, "menu-strong")}
            {item(<FolderIcon open={false} />, "New Project...", "Cmd+Shift+N", onNewProject, "menu-strong")}
            {info.demo && item(<AdvisingIcon />, "Advising", "Cmd+Shift+A", onAdvising, `menu-strong ${kind === "advising" ? "current" : ""}`)}
            {info.demo && item(<ClassIcon />, "Classes", "Cmd+Shift+C", onClasses, `menu-strong ${kind === "classes" || kind === "class" ? "current" : ""}`)}
            <div className="menu-sep" />
            {item(<WindowIcon />, "New Window", "Cmd+Alt+N", () => api.openInWindow(), "menu-strong")}
          </div>
          <div className="session-col recent">
            <div className="menu-head">Recent</div>
            {recent.length === 0 && <div className="menu-empty">No chats or projects yet.</div>}
            {recent.map((s) => (
              <div key={s.path} className="row-with-action">
                <HistoryRow icon={s.kind} title={sessionTitle(s)} sub={sessionSub(s)}
                  current={s.cwd === info.project} hint={`${s.kind === "project" ? s.cwd : "Chat"}\n${MAC ? "\u2318" : "Ctrl+"}click: open in a new window`}
                  onClick={(e) => { close(); if (e.metaKey || e.ctrlKey) api.openInWindow(s.cwd, s.path); else onOpen(s); }} />
                <NewWindowButton name={sessionTitle(s)} onClick={() => { close(); api.openInWindow(s.cwd, s.path); }} />
              </div>
            ))}
            <div className="menu-sep" />
            {item(<span className="ficon-pad" />, "Show All History...", "Cmd+Y", onHistory)}
          </div>
        </div>
      )}
    </span>
  );
}

// The last chats, projects, and the advising session, newest first.
function recentItems(sessions: Session[] | undefined, max: number) {
  const out: Session[] = [];
  for (const s of sessions ?? []) {
    if (out.length === max) break;
    // A project and the advising session show once (their last chat).
    if (s.kind !== "chat" && out.some((r) => r.kind === s.kind && r.cwd === s.cwd)) continue;
    out.push(s);
  }
  return out;
}
const sessionTitle = (s: Session) => (s.kind === "advising" ? "Academic advising" : s.kind === "classes" ? "My classes" : s.kind === "class" ? s.projectName
  : s.title ?? shortText(s.name ?? s.first));
const sessionTitle2 = (s: Session) => (s.kind === "project" ? s.projectName : sessionTitle(s));
const sessionSub = (s: Session) => `${s.kind === "project" ? `Project ${s.projectName}` : KIND_NAMES[s.kind] ?? "Chat"} \u00b7 ${ago(s.modified)}`;

// "History": a window with all chats and projects. A search, and a filter for the type (all, chats, projects, advising).
// Up and Down move, Enter opens, Escape closes.
// Settings (catchat.json, settings.ts). The terminal program uses the same file. A change saves at once, and a
// running CatChat CLI process reads it the next time it needs it.
function SettingsWindow({ onClose }: { onClose: () => void }) {
  const [s, setS] = useState<Settings | undefined>(undefined);
  useEffect(() => { api.getSettings().then(setS); }, []);
  const save = async (key: string, value: unknown) => {
    await api.setSetting(key, value);
    setS(await api.getSettings());
  };
  const idle = s?.idleCompaction as IdleSettings;
  const setIdle = (patch: Partial<IdleSettings>) => save("idleCompaction", { ...idle, ...patch });
  // A number field saves on blur or Enter, so a partly typed number does not save.
  const num = (key: "minutes" | "percent", min: number, max: number, label: string) => (
    <label className="settings-field">
      <span>{label}</span>
      <input key={idle[key]} className="input-field" type="number" min={min} max={max} defaultValue={idle[key]} disabled={!idle.enabled}
        onBlur={(e) => setIdle({ [key]: Number(e.target.value) })}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLElement).blur(); }} />
    </label>
  );
  const ref = useModal(onClose);
  return (
    <div className="overlay">
      <div className="window settings-window" role="dialog" aria-modal="true" aria-label="Settings" ref={ref}>
        <div className="window-title"><img src={logo} alt="" /><span>Settings</span></div>
        {s === undefined ? <div className="list-empty">Loading...</div> : (
          <div className="settings-grid">
            <section>
              <h3>Suggestions</h3>
              <label className="settings-check">
                <input type="checkbox" checked={s.suggest} onChange={(e) => save("suggest", e.target.checked)} />
                <span>Suggest the rest of my message</span>
              </label>
              <p className="muted">While you type, a fast model shows the next words in gray. Press Tab to accept them, or Escape to hide them. Each pause in typing sends one request to CatChat.</p>
            </section>
            <section>
              <h3>Request timing</h3>
              <label className="settings-check">
                <input type="checkbox" checked={!!s.shareTimings} onChange={(e) => save("shareTimings", e.target.checked)} />
                <span>Share request timing with the course staff</span>
              </label>
              <p className="muted">CatChat Desktop sends the time and the result of each model request, so the staff can find slow or stopped models. It sends no messages, no files, and no NetID.</p>
            </section>
            <section>
              <h3>Compaction while idle</h3>
              <label className="settings-check">
                <input type="checkbox" checked={idle.enabled} onChange={(e) => setIdle({ enabled: e.target.checked })} />
                <span>Compact the context when I am away</span>
              </label>
              <div className="settings-row">
                {num("minutes", 1, 1440, "After (minutes)")}
                {num("percent", 1, 100, "When the context is at (%)")}
              </div>
              <p className="muted">The next message does not wait for a compaction. A compaction removes detail from older messages.</p>
            </section>
          </div>
        )}
        <p className="muted settings-note">The CatChat CLI terminal program uses the same settings.</p>
        <div className="window-buttons">
          <button className="btn primary" autoFocus onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}

function HistoryWindow({ info, onClose, onOpen, onDeleted }: { info: AppInfo; onClose: () => void; onOpen: (s: Session) => void; onDeleted: (path: string) => void }) {
  const [sessions, setSessions] = useState<Session[] | undefined>(undefined);
  const [err, setErr] = useState("");
  const [query, setQuery] = useState("");
  const [type, setType] = useState("all");
  const [sel, setSel] = useState(0);
  useEffect(() => { api.listSessions().then(setSessions); }, []);
  useEffect(() => api.onTitlesUpdated(() => api.listSessions().then(setSessions)), []);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (sessions ?? [])
    .filter((s) => type === "all" || s.kind === type || (type === "class" && s.kind === "classes"))
    .filter((s) => words.every((w) => `${sessionTitle(s)} ${s.projectName ?? ""} ${s.first ?? ""}`.toLowerCase().includes(w)));
  useEffect(() => setSel(0), [query, type]);
  useEffect(() => { document.querySelector<HTMLElement>(".history-list .history-row.selected")?.scrollIntoView({ block: "nearest" }); }, [sel]);
  const openNew = (s: Session) => { onClose(); api.openInWindow(s.cwd, s.path); };
  // The keys of the search field. Up and Down select a row. The focus stays in the field, so the screen reader
  // hears the selected row from the live region.
  const select = (i: number) => {
    const j = Math.max(0, Math.min(shown.length - 1, i));
    setSel(j);
    const s = shown[j];
    if (s) announce(`${sessionTitle(s)}, ${sessionSub(s)}${s.exists ? "" : ", folder does not exist"}, ${j + 1} of ${shown.length}`);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && shown[sel]?.exists) { e.preventDefault(); return openNew(shown[sel]); }
    if (e.key === "ArrowDown") { e.preventDefault(); select(sel + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); select(sel - 1); }
    else if (e.key === "Enter" && shown[sel]?.exists) { e.preventDefault(); onOpen(shown[sel]); }
  };
  // The type filter: a radio group. Left and Right move and select. Only the checked radio is in the Tab order.
  const typeKeys = (e: React.KeyboardEvent) => {
    const i = TYPES.findIndex(([k]) => k === type);
    const j = e.key === "ArrowRight" || e.key === "ArrowDown" ? i + 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? i - 1 : -99;
    if (j === -99) return;
    e.preventDefault();
    e.stopPropagation();
    const k = TYPES[(j + TYPES.length) % TYPES.length][0];
    setType(k);
    e.currentTarget.querySelector<HTMLElement>(`[data-type="${k}"]`)?.focus();
  };
  // Classes and Advising are only in the demo (--demo-mode).
  const TYPES = [["all", "All"], ["chat", "Chats"], ["project", "Projects"], ...(info.demo ? [["class", "Classes"], ["advising", "Advising"]] : [])];
  const ref = useModal(onClose);
  return (
    <div className="overlay">
      <div className="window history-window" role="dialog" aria-modal="true" aria-label="History" ref={ref}>
        <div className="window-title"><img src={logo} alt="" /><span>History</span></div>
        <div className="history-tools">
          <input className="input-field" type="search" autoFocus placeholder="Search chats and projects" aria-label="Search chats and projects"
            aria-describedby="history-keys" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKey} />
          <span id="history-keys" className="sr-only">Up and Down select a chat or a project. Enter opens it.</span>
          <div className="segmented" role="radiogroup" aria-label="Type" onKeyDown={typeKeys}>
            {TYPES.map(([k, t]) => (
              <button key={k} data-type={k} role="radio" aria-checked={type === k} tabIndex={type === k ? 0 : -1} className={type === k ? "on" : ""} onClick={() => setType(k)}>{t}</button>
            ))}
          </div>
        </div>
        <div className="history-list" role="region" aria-label="Chats and projects">
          {sessions === undefined && <div className="list-empty">Loading...</div>}
          {sessions && shown.length === 0 && <div className="list-empty">Nothing matches.</div>}
          {shown.map((s, i) => {
            const day = dayName(s.modified);
            const head = i === 0 || dayName(shown[i - 1].modified) !== day;
            return (
              <div key={s.path} className="row-with-action">
                {head && <div className="menu-head">{day}</div>}
                <button className="icon-btn history-delete" data-tip="Delete" aria-label={`Delete ${sessionTitle(s)}`} onClick={async () => {
                  const r = await api.deleteSession(s.path);
                  setErr(r.error ?? "");
                  if (r.ok) { setSessions(await api.listSessions()); onDeleted(s.path); }
                }}>
                  <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M8 6V4.5h4V6M6 6l.8 10h6.4L14 6" /></svg>
                </button>
                {s.exists && <NewWindowButton name={sessionTitle(s)} onClick={() => openNew(s)} />}
                <button className={`history-row ${i === sel ? "selected" : ""} ${s.cwd === info.project ? "current" : ""}`} disabled={!s.exists}
                  title={s.exists ? s.cwd : `${s.cwd} does not exist now`} onMouseEnter={() => setSel(i)} onClick={() => onOpen(s)}>
                  <span className={`history-icon is-${s.kind}`}><KindIcon kind={s.kind} open={false} /></span>
                  <span className="history-text">
                    <span className="history-title">{sessionTitle(s)}</span>
                    <span className="history-sub">{sessionSub(s)}</span>
                  </span>
                </button>
              </div>
            );
          })}
        </div>
        <div className="window-buttons">
          <span className="picker-target">{err ? <span className="error" role="alert">{err}</span> : sessions ? `${shown.length} of ${sessions.length}` : ""}</span>
          <span className="spacer" />
          <button className="btn" onClick={onClose}>Close</button>
          <button className="btn" disabled={!shown[sel]?.exists} onClick={() => openNew(shown[sel])} title={`${MAC ? "\u2318" : "Ctrl+"}Enter`}>Open in New Window</button>
          <button className="btn primary default" disabled={!shown[sel]?.exists} onClick={() => onOpen(shown[sel])}>Open</button>
        </div>
      </div>
    </div>
  );
}

// "Link a project to <class>": a search over the existing projects, and "Browse..." for any folder.
// Up and Down move, Enter links, Escape closes.
function LinkProject({ code, onPick, onCancel }: { code?: string; onPick: (path: string) => void; onCancel: () => void }) {
  const [projects, setProjects] = useState<Project[] | undefined>(undefined);
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(0);
  const [browsing, setBrowsing] = useState(false);
  useEffect(() => { api.listProjects().then((p) => setProjects(p ?? []), () => setProjects([])); }, []);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  // A project with the course code in its name or path comes first.
  const key = (code ?? "").replace(/\s+/g, "").toLowerCase();
  const match = (p: Project) => key && `${p.name}${p.path}`.replace(/[\s_-]+/g, "").toLowerCase().includes(key);
  const shown = (projects ?? [])
    .filter((p) => words.every((w) => `${p.name} ${p.display ?? p.path}`.toLowerCase().includes(w)))
    .sort((a, b) => Number(!!match(b)) - Number(!!match(a)));
  useEffect(() => setSel(0), [query]);
  useEffect(() => { document.querySelector<HTMLElement>(".link-list .list-row.selected")?.scrollIntoView({ block: "nearest" }); }, [sel]);
  const ref = useModal(onCancel, !browsing);
  if (browsing) return <FolderPicker title={`Select A Folder For ${code}`} action="Link Project" createLabel="Create and Link" onCancel={() => setBrowsing(false)} onPick={onPick} />;
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setSel((i) => Math.min(shown.length - 1, i + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel((i) => Math.max(0, i - 1)); }
    else if (e.key === "Enter" && shown[sel]) { e.preventDefault(); onPick(shown[sel].path); }
  };
  return (
    <div className="overlay">
      <div className="window history-window link-window" role="dialog" aria-modal="true" aria-label={`Link a project to ${code}`} ref={ref}>
        <div className="window-title"><img src={logo} alt="" /><span>Link a Project to {code}</span></div>
        <div className="history-tools">
          <input className="input-field" type="search" autoFocus placeholder="Search your projects by name or location" value={query} onChange={(e) => setQuery(e.target.value)}
            role="combobox" aria-label="Search your projects" aria-expanded={true} aria-autocomplete="list" aria-controls="link-list"
            aria-activedescendant={shown[sel] ? `link-opt-${sel}` : undefined} onKeyDown={onKey} />
        </div>
        <div className="history-list link-list" role="listbox" id="link-list" aria-label="Your projects">
          {projects === undefined && <div className="list-empty">Loading...</div>}
          {projects && shown.length === 0 && <div className="list-empty">{projects.length ? "No project matches." : "No projects yet. Click \"Browse...\" to pick a folder."}</div>}
          {shown.map((p, i) => (
            <div key={p.path} id={`link-opt-${i}`} role="option" aria-selected={i === sel} className={`list-row ${i === sel ? "selected" : ""}`} title={p.path} onMouseEnter={() => setSel(i)} onClick={() => setSel(i)} onDoubleClick={() => onPick(p.path)}>
              <span className="col-name"><FolderIcon open={false} /> {p.name}{match(p) && <span className="match-badge">{code}</span>}</span>
              <span className="col-path"><bdi>{p.display ?? p.path}</bdi></span>
              <span className="col-when">{ago(p.modified)}</span>
            </div>
          ))}
        </div>
        <div className="window-buttons">
          <button className="btn" onClick={() => setBrowsing(true)}>Browse...</button>
          <span className="spacer" />
          <button className="btn" onClick={onCancel}>Cancel</button>
          <button className="btn primary default" disabled={!shown[sel]} onClick={() => onPick(shown[sel].path)}>Link Project</button>
        </div>
      </div>
    </div>
  );
}

// "Start or open a project": a folder picker in the app. Places on the left, folders on the right. It starts in
// Documents/CatChat. A new student has no folders there, so the middle asks for a project name: "Create Project"
// makes the folder and opens it in one step. With folders, the first row of the list ("New project") does the same.
function FolderPicker({ onPick, onCancel, title = "Start Or Open A Project", action = "Open Project", createLabel = "Create Project" }: {
  onPick: (path: string) => void; onCancel: () => void; title?: string; action?: string; createLabel?: string;
}) {
  const [dir, setDir] = useState<FolderList | undefined>(undefined);
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  // "From GitHub...": the clone dialog, over the picker.
  const [cloning, setCloning] = useState(false);
  const [error, setError] = useState("");
  const go = async (path?: string) => { setSelected(undefined); setError(""); setDir(await api.listFolders(path)); };
  useEffect(() => { go(undefined); }, []);
  const ref = useModal(onCancel, !!dir);
  // After a move to another folder, the focus goes to the first row of the list (not into a text field).
  useEffect(() => {
    if (!dir || naming || document.activeElement?.matches("input, textarea")) return;
    document.querySelector<HTMLElement>(".picker-list [role=option]")?.focus();
  }, [dir?.path]);
  if (!dir) return null;
  const join = (a: string, b: string) => `${a.replace(/[\\/]$/, "")}${dir.sep}${b}`;
  const target = selected ? join(dir.path, selected) : dir.path;
  // A place (Documents, Home, CatChat Desktop projects) is not a good project folder. Select or make a folder in it.
  const isPlace = !selected && dir.places.some((p) => p.path === dir.path);
  const crumbs = dir.path.split(/[\\/]/).filter(Boolean);
  // Make the folder, then open it (or link it).
  async function makeFolder() {
    if (!name.trim()) return setError("Type a name for the project.");
    const r = await api.makeFolder(dir!.path, name.trim());
    if (r.error) return setError(r.error);
    onPick(r.path);
  }
  const nameBox = (
    <div className="new-folder">
      <input className="input-field" autoFocus value={name} placeholder="Project name, for example Budget Planner" aria-label="Project name"
        {...fieldError("picker-error", error)}
        onChange={(e) => { setName(e.target.value); setError(""); }}
        onKeyDown={(e) => { if (e.key === "Enter") makeFolder(); if (e.key === "Escape" && dir.folders.length) { e.stopPropagation(); setNaming(false); } }} />
      <button className="btn primary" onClick={makeFolder}>{createLabel}</button>
    </div>
  );
  // The folder list is a list box. Up and Down select, Home and End go to the ends, Enter opens the folder
  // (or "New project"), Backspace goes up one folder. One row is in the Tab order (roving tabindex).
  const NEW_ROW = "";
  const active = selected ?? NEW_ROW;
  // The row in the Tab order. While the name field shows, the "New project" row is not there.
  const tabRow = naming && active === NEW_ROW ? dir.folders[0] : active;
  const onListKeys = (e: React.KeyboardEvent<HTMLElement>) => {
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("[role=option]")];
    const i = rows.indexOf(document.activeElement as HTMLElement);
    const to = (j: number) => {
      const r = rows[Math.max(0, Math.min(rows.length - 1, j))];
      if (!r) return;
      r.focus();
      const f = r.dataset.folder ?? NEW_ROW;
      setSelected(f === NEW_ROW ? undefined : f);
    };
    if (e.key === "ArrowDown") to(i + 1);
    else if (e.key === "ArrowUp") to(i - 1);
    else if (e.key === "Home") to(0);
    else if (e.key === "End") to(rows.length - 1);
    else if (e.key === "Enter" && i >= 0) { const f = rows[i].dataset.folder; if (f) go(join(dir.path, f)); else setNaming(true); }
    else if (e.key === "Backspace" && dir.parent) go(dir.parent);
    else return;
    e.preventDefault();
  };
  return (
    <div className="overlay">
      <div className="window picker" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="window-title"><img src={logo} alt="" /><span>{title}</span></div>
        <div className="picker-body">
          <nav className="picker-places" aria-label="Places">
            {dir.places.map((p) => (
              <button key={p.path} className={dir.path === p.path ? "current" : ""} aria-current={dir.path === p.path ? "location" : undefined} onClick={() => go(p.path)}><FolderIcon open={dir.path === p.path} /> {p.name}</button>
            ))}
          </nav>
          <div className="picker-main">
            <div className="picker-crumbs">
              {dir.parent && <button className="icon-btn" onClick={() => go(dir.parent)} title="Up one folder (Backspace)" aria-label="Up one folder" aria-keyshortcuts="Backspace">↑</button>}
              <span className="crumbs"><bdi>{crumbs.slice(-3).join(` ${dir.sep} `)}</bdi></span>
            </div>
            {/* The list box gets the keys only from its rows, not from the name field in it. */}
            <div className="listbox picker-list" {...(dir.folders.length ? { role: "listbox", "aria-label": `Folders in ${crumbs.at(-1) ?? dir.path}` } : {})}
              onKeyDown={(e) => { if ((e.target as HTMLElement).matches("[role=option]")) onListKeys(e); }}>
              {dir.folders.length === 0 && (
                <div className="picker-start">
                  <strong>Start a new project</strong>
                  <span>Enter a project name and CatChat Desktop will make a folder for it!</span>
                  {nameBox}
                  <ErrorText id="picker-error" text={error} />
                  <button className="link-btn picker-gh-link" onClick={() => setCloning(true)}>Or get a project from GitHub</button>
                </div>
              )}
              {dir.folders.length > 0 && (naming ? (
                <div className="picker-new-row">{nameBox}<ErrorText id="picker-error" text={error} /></div>
              ) : (
                <div className="list-row folder-row new-row" role="option" aria-selected={active === NEW_ROW} tabIndex={active === NEW_ROW ? 0 : -1}
                  onFocus={() => setSelected(undefined)} onClick={() => { setNaming(true); setSelected(undefined); }}>
                  <span className="col-name"><span className="new-plus" aria-hidden="true">+</span> New project</span>
                </div>
              ))}
              {dir.folders.map((f) => (
                <div key={f} data-folder={f} role="option" aria-selected={f === selected} tabIndex={f === tabRow ? 0 : -1}
                  className={`list-row folder-row ${f === selected ? "selected" : ""}`} onClick={() => setSelected(f)} onDoubleClick={() => go(join(dir.path, f))}>
                  <span className="col-name"><FolderIcon open={false} /> {f}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="window-buttons">
          <button className="btn" onClick={() => setCloning(true)}><GitHubMark /> From GitHub...</button>
          <span className="picker-target" title={target}>{isPlace ? (dir.folders.length ? "Select a project folder, or make a new project." : "") : <>Project folder: <bdi>{target.split(/[\\/]/).pop()}</bdi></>}</span>
          <span className="spacer" />
          <button className="btn" onClick={onCancel}>Cancel</button>
          <button className="btn primary default" onClick={() => onPick(target)} disabled={isPlace}>{action}</button>
        </div>
      </div>
      {cloning && <GitHubClone parent={dir.path} onCancel={() => setCloning(false)} onDone={(path) => { setCloning(false); onPick(path); }} />}
    </div>
  );
}

const GitHubMark = () => (
  <svg className="gh-mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" /></svg>
);

// "Get a project from GitHub": paste an address (or user/repo), or pick one of your repositories (if you are signed
// in to GitHub). main.ts clones it into a new folder in parent, then the project opens.
function GitHubClone({ parent, onCancel, onDone }: { parent: string; onCancel: () => void; onDone: (path: string) => void }) {
  const [input, setInput] = useState("");
  const [name, setName] = useState("");
  const [nameEdited, setNameEdited] = useState(false);
  const [repos, setRepos] = useState<Repo[] | RepoError | undefined>(undefined); // undefined: loading; { error } or a list
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<{ percent: number; label: string } | undefined>(undefined); // { percent, label } from git clone --progress
  useEffect(() => { api.githubRepos().then(setRepos); }, []);
  useEffect(() => api.onCloneProgress((p) => setProgress(p)), []);
  // Escape closes this dialog only, not the picker under it (useModal: only the top dialog gets the keys).
  const ref = useModal(() => { if (!busy) onCancel(); });
  // The folder name follows the address until the student types a name.
  const guess = (t: string) => {
    const m = /([\w.-]+?)(?:\.git)?\/*(?:\/tree\/.*)?$/.exec(t.trim().replace(/\/(tree|blob)\/.*$/, ""));
    return m ? m[1] : "";
  };
  const setAddress = (t: string) => { setInput(t); setError(""); if (!nameEdited) setName(guess(t)); };
  const pick = (r: Repo) => { setInput(r.fullName); setError(""); if (!nameEdited) setName(r.name); };
  async function clone() {
    if (!input.trim()) return setError("Paste a GitHub address, or pick one of your repositories.");
    setBusy(true);
    setError("");
    setProgress({ percent: 0, label: "Connecting to GitHub" });
    const r = await api.cloneProject(parent, input, name);
    setBusy(false);
    setProgress(undefined);
    if (r.error) setError(r.error); else onDone(r.path);
  }
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = Array.isArray(repos) ? repos.filter((r) => words.every((w) => r.fullName.toLowerCase().includes(w))) : [];
  return (
    <div className="overlay">
      <div className="window gh-clone" role="dialog" aria-modal="true" aria-label="Get a project from GitHub" ref={ref}>
        <div className="window-title"><img src={logo} alt="" /><span>Get A Project From GitHub</span></div>
        <div className="gh-body">
          <label htmlFor="gh-url">GitHub address</label>
          <input id="gh-url" className="input-field" autoFocus value={input} disabled={busy} placeholder="https://github.com/user/repo, or user/repo" {...fieldError("gh-error", error)}
            onChange={(e) => setAddress(e.target.value)} onKeyDown={(e) => e.key === "Enter" && clone()} />
          {Array.isArray(repos) && repos.length > 0 && (
            <>
              <div className="gh-list-head">
                <span>Your repositories</span>
                <input type="search" className="input-field gh-filter" value={filter} placeholder="Search" aria-label="Search your repositories" onChange={(e) => setFilter(e.target.value)} />
              </div>
              <div className="listbox gh-list" role="listbox" aria-label="Your repositories">
                {shown.map((r) => (
                  <div key={r.fullName} role="option" aria-selected={input === r.fullName} tabIndex={0}
                    className={`list-row gh-row ${input === r.fullName ? "selected" : ""}`}
                    onClick={() => pick(r)} onDoubleClick={() => { pick(r); }} onKeyDown={(e) => e.key === "Enter" && pick(r)}>
                    <span className="gh-name"><bdi>{r.fullName}</bdi>{r.private && <span className="gh-private">Private</span>}</span>
                    {r.description && <span className="gh-desc">{r.description}</span>}
                    <span className="gh-when">{ago(Date.parse(r.updated))}</span>
                  </div>
                ))}
                {shown.length === 0 && <div className="list-empty">No repositories match the search.</div>}
              </div>
            </>
          )}
          {repos === undefined && <p className="small muted">Looking for your repositories...</p>}
          {(repos as RepoError | undefined)?.error && <p className="small muted">{(repos as RepoError).error.startsWith("Sign in") ? "To see your repositories (and private ones), sign in to GitHub in the account menu. Public repositories work without a sign-in." : (repos as RepoError).error}</p>}
          <label htmlFor="gh-name">Project folder name</label>
          <input id="gh-name" className="input-field" value={name} disabled={busy} placeholder="The repository name"
            onChange={(e) => { setName(e.target.value); setNameEdited(true); }} onKeyDown={(e) => e.key === "Enter" && clone()} />
          <p className="small muted">CatChat Desktop copies the repository into <bdi>{parent.split(/[\\/]/).slice(-2).join("/")}</bdi>, then opens it.</p>
          <ErrorText id="gh-error" text={error} />
          {busy && progress && (
            <div className="gh-progress">
              <div className="gh-progress-label"><span>{progress.label}<Dots /></span><span>{progress.percent}%</span></div>
              <div className="gh-progress-track" role="progressbar" aria-label="Copying the project from GitHub" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent}>
                <div className="gh-progress-fill" style={{ width: `${progress.percent}%` }} />
              </div>
            </div>
          )}
        </div>
        <div className="window-buttons">
          <span className="spacer" />
          <button className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="btn primary default" onClick={clone} disabled={busy}>Get Project</button>
        </div>
      </div>
    </div>
  );
}

// "5 minutes ago", "3 days ago".
function ago(ms: number) {
  const m = Math.round((Date.now() - ms) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

// Status keys that the mode menu shows. CatChat CLI sends the mode and options as JSON in "catchat".
const CONTROLLED = ["catchat", "catchat-undo", "catchat-switch", "mode", "ta", "sandbox", "ste"];

function parseState(json?: string): AgentState | undefined {
  try {
    return json ? JSON.parse(json) : undefined;
  } catch {
    return undefined;
  }
}

const OPTION_NAMES: Record<string, string> = { ta: "Teaching assistant", sandbox: "Sandbox", ste: "Simple English" };

// The mode and options, like the /mode panel in the terminal. Changes go to CatChat CLI as /mode commands.
function ModeMenu({ state, onCommand }: { state?: AgentState; onCommand: (cmd: string) => void }) {
  const [open, setOpen] = useState(false);
  const keys = useMenuKeys(open, setOpen);
  if (!state) return null;
  const on = state.flags.filter((f) => state[f]);
  return (
    <span className="menu-wrap" {...keys}>
      <button className={`btn mode-${state.mode} ${open ? "pressed" : ""}`} onClick={() => setOpen(!open)} title="Mode and options" aria-expanded={open}>
        <span className="btn-label">Mode</span> {state.mode}{state.ta ? " + ta" : ""}{state.sandbox ? "" : " (no sandbox)"} <Caret />
      </button>
      {open && (
        <div className="menu wide up">
          <div className="menu-head">Mode</div>
          {state.modes.map((m) => (
            <label key={m} className="menu-row">
              <input type="radio" name="mode" checked={state.mode === m} onChange={() => onCommand(`/mode ${m}`)} />
              <span><span className="menu-id">{m}</span><span className="menu-note">{state.help[m]}</span></span>
            </label>
          ))}
          <div className="menu-head">Options</div>
          {state.flags.map((f) => (
            <label key={f} className="menu-row">
              <input type="checkbox" checked={on.includes(f)} onChange={(e) => onCommand(`/mode ${f} ${e.target.checked ? "on" : "off"}`)} />
              <span><span className="menu-id">{OPTION_NAMES[f] ?? f}</span><span className="menu-note">{state.help[f]}</span></span>
            </label>
          ))}
        </div>
      )}
    </span>
  );
}

// One button for the model and the permissions: "Qwen3.8-27B · ask ▾". The menu opens upward.
// "Permissions" is the app name for the CatChat CLI modes (ask, plan, auto, accept-edits). The CLI command is still /mode.
const THINKING_NOTES: Record<string, string> = {
  off: "No thinking. The fastest answers.",
  minimal: "Very little thinking.",
  low: "Short thinking. Fast.",
  medium: "The default.",
  high: "Thinks longer. Slower, better for hard problems.",
  xhigh: "Thinks very long.",
  max: "The most thinking.",
};

function AgentMenu({ model, busy, onPick, state, onCommand, thinking, onThinking }: {
  model?: Model; busy: boolean; onPick: (m: Model) => void; state?: AgentState; onCommand: (cmd: string) => void; thinking: Thinking; onThinking: (level: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState<Model[]>([]);
  async function toggle() {
    if (!open) {
      const r = await api.command({ type: "get_available_models" });
      setModels(r.success ? sortModels(r.data.models) : []);
    }
    setOpen(!open);
  }
  const perm = state?.mode ?? "ask";
  const keys = useMenuKeys(open, setOpen);
  return (
    <span className="menu-wrap agent-menu" {...keys}>
      <button className={`btn mode-${perm} ${open ? "pressed" : ""}`} onClick={toggle} title="Permissions, options, and model"
        aria-expanded={open} aria-controls={open ? "agent-menu" : undefined}>
        <span className="agent-model">{model?.id ?? "No model"}</span>
        <span className="agent-perm">{perm}{state?.ta ? " + ta" : ""}{thinking?.level && thinking.levels.length > 1 && thinking.level !== "medium" ? ` \u00b7 ${thinking.level}` : ""}</span> <Caret />
      </button>
      {open && (
        <div className="menu up agent" id="agent-menu" tabIndex={-1}>
          {/* Left: permissions and options. They can change while the agent works. */}
          <div className="agent-col">
            {state && (
              <>
                <div className="menu-head" id="agent-perm-head">Permissions</div>
                <div role="radiogroup" aria-labelledby="agent-perm-head">
                  {state.modes.map((m) => (
                    <label key={m} className="menu-row">
                      <input type="radio" name="perm" checked={state.mode === m} onChange={() => onCommand(`/mode ${m}`)} />
                      <span><span className="menu-id">{m}</span><span className="menu-note">{state.help[m]}</span></span>
                    </label>
                  ))}
                </div>
                <div className="menu-head" id="agent-opt-head">Options</div>
                <div role="group" aria-labelledby="agent-opt-head">
                  {state.flags.map((f) => (
                    <label key={f} className="menu-row">
                      <input type="checkbox" checked={!!state[f]} onChange={(e) => onCommand(`/mode ${f} ${e.target.checked ? "on" : "off"}`)} />
                      <span><span className="menu-id">{OPTION_NAMES[f] ?? f}</span><span className="menu-note">{state.help[f]}</span></span>
                    </label>
                  ))}
                </div>
              </>
            )}
          </div>
          {/* Right: the models, Qwen first. The model cannot change while the agent works. */}
          <div className="agent-col models">
           <div className="models-inner">
            <div className="menu-head" id="agent-model-head">Model{busy ? " (wait until the agent is done)" : ""}</div>
            <div className="model-list" role="radiogroup" aria-labelledby="agent-model-head">
            {models.map((m) => (
              <label key={`${m.provider}/${m.id}`} className={`menu-row ${busy ? "disabled" : ""}`}>
                <input type="radio" name="model" disabled={busy} checked={m.id === model?.id} onChange={() => onPick(m)} />
                <span><span className="menu-id">{m.id}</span>{m.name && m.name !== m.id && <span className="menu-note">{m.name}</span>}</span>
              </label>
            ))}
            {models.length === 0 && <div className="menu-empty">No models. Check your sign-in.</div>}
            </div>
            {thinking?.levels.length > 1 && (
              <div className="thinking-section">
                    <div className="menu-head">Thinking <span className="menu-head-key" aria-label="Shortcut: Command or Control, Shift, T">{keyText("Cmd+Shift+T")}</span></div>
                    {/* A slider: one stop for each level that the model supports. */}
                    <div className="thinking-slider">
                      <input type="range" min={0} max={thinking.levels.length - 1} step={1}
                        value={Math.max(0, thinking.levels.indexOf(thinking.level!))}
                        aria-label="Thinking level" aria-valuetext={thinking.level}
                        onChange={(e) => onThinking(thinking.levels[Number(e.target.value)])} />
                      <div className="thinking-stops">
                        {thinking.levels.map((l) => (
                          <button key={l} className={thinking.level === l ? "on" : ""} tabIndex={-1}
                            title={THINKING_NOTES[l] ?? l} onClick={() => onThinking(l)}>{l}</button>
                        ))}
                      </div>
                      <div className="menu-note">{THINKING_NOTES[thinking.level!] ?? ""}</div>
                    </div>
              </div>
            )}

           </div>
          </div>
        </div>
      )}
    </span>
  );
}

// Qwen first, then the other recommended models, then the rest in the CatChat order.
// The same order as PREFERRED_MODELS in src/catchat/config.ts: the aliases (-newest, -latest), then the model ids.
const MODEL_ORDER = [/^qwen-newest$/, /^qwen-dense-latest$/, /^gpt-newest$/, /^gpt-latest$/, /^gemma-newest$/, /^gemma-moe-latest$/, /^qwen/i, /^gpt-oss:/, /^gemma4/i];
function sortModels(models: Model[]) {
  const rank = (m: Model) => { const i = MODEL_ORDER.findIndex((re) => re.test(m.id)); return i < 0 ? MODEL_ORDER.length : i; };
  return [...models].sort((a, b) => rank(a) - rank(b));
}

// The first screen when there is no sign-in, and the screen to get a new key.
function SignIn({ info, onDone }: { info: AppInfo; onDone: () => void }) {
  // "start", "waiting" (for the browser), or "key" (paste a key). Without SSO, the key step is the first step.
  const [step, setStep] = useState(info.sso ? "start" : "key");
  const [error, setError] = useState("");
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [checking, setChecking] = useState(false);
  // A state change from the device link (for example "No connection"), shown while the app waits.
  const [progress, setProgress] = useState("");

  useEffect(() => api.onSignInUrl(setUrl), []);
  useEffect(() => api.onSignInProgress((m: string) => { setProgress(m); announce(m); }), []);

  async function sso() {
    setError("");
    setProgress("");
    setStep("waiting");
    const r = await api.signInSso();
    if (r.ok) return success(r.user, r.signInMethod);
    // A cancel from "Paste a key instead" already moved to the key step.
    setStep((s) => (s === "key" ? s : "start"));
    if (!/cancelled/.test(r.error)) setError(r.error);
  }

  // Stop the browser sign-in and show the key step.
  function pasteInstead() {
    api.signInCancel();
    setError("");
    setStep("key");
  }

  // Show the "signed in" animation, then go on.
  const [who, setWho] = useState<string | undefined>(undefined);
  function success(user?: string, method?: AppInfo["signInMethod"]) {
    const id = accountId(user, method);
    setWho(id ?? "");
    setStep("done");
    announce(`Signed in${id ? ` as ${id}` : ""}. Starting the agent.`);
    setTimeout(onDone, 1800);
  }

  async function useKey() {
    setError("");
    setChecking(true);
    const r = await api.signInKey(key);
    setChecking(false);
    if (r.ok) return success(r.user, r.signInMethod);
    setError(r.error);
  }

  return (
    <div className="signin">
      <div className="card">
        <img src={logo} alt="CatChat logo" />
        {step !== "done" && <h1>Sign in to CatChat</h1>}
        {info.signedIn && <p className="muted">Your key expires soon. Sign in to get a new key.</p>}
        {info.oldKeyText && <p role="status">{info.oldKeyText}</p>}

        {step === "start" && (
          <>
            <p className="muted">CatChat Desktop uses the free MSU CatChat models. Sign in with your MSU account, then click {info.link ? "Approve" : "\"Create key\""} in the browser.</p>
            <button className="big" onClick={sso}>Sign in with your MSU account</button>
            <button className="link" onClick={() => setStep("key")}>{info.link ? "Paste a key instead" : `Use a key from ${info.keyPageName ?? "catchat access"} instead`}</button>
          </>
        )}

        {step === "done" && (
          <div className="signed-in">
            <svg viewBox="0 0 52 52" className="check" aria-hidden="true">
              <circle cx="26" cy="26" r="24" />
              <path d="M15 27 l7 7 l15 -16" />
            </svg>
            <p><strong>Signed in{who ? ` as ${who}` : ""}</strong></p>
            <p className="muted">Starting the agent...</p>
          </div>
        )}

        {step === "waiting" && (
          <>
            <p>{info.link ? "Sign in with your MSU account in your browser, then click Approve." : "Finish the sign-in in your browser."}</p>
            <p className="muted">If the browser did not open, <button className="link inline" onClick={() => api.openExternal(url)} disabled={!url}>open the page again</button>.</p>
            {progress && <p className="muted" role="status">{progress}</p>}
            <button className="secondary" onClick={() => api.signInCancel()}>Cancel</button>
            {info.link && <button className="link" onClick={pasteInstead}>Paste a key instead</button>}
          </>
        )}

        {step === "key" && (
          <>
            <ol className="steps">
              <li>Open <button className="link inline" onClick={() => api.openExternal(info.keyPage ?? "https://catchat-access.msu.montana.edu")}>{info.keyPageName ?? "catchat access"}</button>.</li>
              {(info.keySteps ?? []).map((s) => <li key={s}>{s}</li>)}
            </ol>
            {info.keyHelp && <p className="muted small">The steps are also on the <button className="link inline" onClick={() => api.openExternal(info.keyHelp!)}>CatChat API access page</button>.</p>}
            <textarea rows={2} value={key} placeholder="Paste your key here" aria-label="CatChat key" {...fieldError("signin-error", error)} onChange={(e) => setKey(e.target.value)} autoFocus />
            <button className="big" onClick={useKey} disabled={!key.trim() || checking}>{checking ? "Checking..." : "Use this key"}</button>
            {info.sso && <button className="link" onClick={() => setStep("start")}>Back</button>}
          </>
        )}

        <ErrorText id="signin-error" text={error} />
        {step !== "done" && <p className="muted small">The sign-in works only on the MSU network. If you are off campus, connect to the MSU VPN first.</p>}
      </div>
    </div>
  );
}

// The model chip. A click shows the CatChat models with their notes.
function ModelMenu({ model, busy, onPick }: { model?: Model; busy: boolean; onPick: (m: Model) => void }) {
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState<Model[]>([]);
  async function toggle() {
    if (!open) {
      const r = await api.command({ type: "get_available_models" });
      setModels(r.success ? r.data.models : []);
    }
    setOpen(!open);
  }
  const keys = useMenuKeys(open, setOpen);
  return (
    <span className="menu-wrap" {...keys}>
      <button className={`btn ${open ? "pressed" : ""}`} onClick={toggle} disabled={busy} title={busy ? "Wait until the agent is done" : "Pick a model"} aria-expanded={open}>
        {model?.id ?? "No model"} <Caret />
      </button>
      {open && (
        <div className="menu up">
          {models.map((m) => (
            <button key={`${m.provider}/${m.id}`} className={m.id === model?.id ? "current" : ""} onClick={() => { setOpen(false); onPick(m); }}>
              <span className="menu-id">{m.id}</span>
              {m.name && m.name !== m.id && <span className="menu-note">{m.name}</span>}
            </button>
          ))}
          {models.length === 0 && <div className="menu-empty">No models. Check your sign-in.</div>}
        </div>
      )}
    </span>
  );
}

// MindRouter returns the username directly. Older credentials store a key alias with a NetID prefix.
const accountId = (user?: string, method?: AppInfo["signInMethod"]) => method ? user : user?.split("_")[0];

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

// The mock student profile (profile.ts), only in the demo. A 2 by 2 grid, so the panel stays short:
// the contacts and the student (with the sign-ins, in children) on top, the events and the balance below.
function ProfilePanel({ profile, children }: { profile: Profile; children: ReactNode }) {
  const total = profile.balance.reduce((n, c) => n + c.amount, 0);
  return (
    <div className="profile">
      <section className="profile-cell">
        {profile.contacts.map((c) => (
          <div key={c.role} className="profile-contact">
            <div className="menu-head">{c.role}</div>
            <div className="profile-line"><b>{c.name}</b> <button className="link inline" onClick={() => api.openExternal(`mailto:${c.email}`)}>{c.email}</button></div>
            <div className="profile-line muted">{c.office}. {c.hours}</div>
          </div>
        ))}
      </section>
      <section className="profile-cell">
        <div className="profile-name">{profile.first_name} {profile.last_name}</div>
        <div className="profile-line">{profile.standing}, {profile.academic_standing}</div>
        <div className="profile-line muted">{profile.major}, {profile.college}</div>
        <div className="profile-line muted">Student ID {profile.student_id} <span className="demo-badge">Demo</span></div>
        {children}
      </section>
      <section className="profile-cell">
        <div className="menu-head">University events</div>
        {profile.events.map((ev) => (
          <div key={ev.title} className="profile-event">
            <span className="profile-date">{ev.date}</span>
            <span>{ev.title} <span className="muted small">{ev.place}</span></span>
          </div>
        ))}
      </section>
      <section className="profile-cell">
        <div className="menu-head">Account balance</div>
        <div className={`profile-total ${total > 0 ? "due" : ""}`}>{total > 0 ? `${money(total)} due` : "No balance due"}</div>
        {profile.balance.map((b) => (
          <div key={b.item} className="profile-row">
            <span className="grow">{b.item} <span className="muted small">due {b.due}</span></span>
            <span className="amount">{money(b.amount)}</span>
          </div>
        ))}
        <button className="link inline profile-pay" onClick={() => api.openExternal(profile.payment_url)}>Manage payments</button>
      </section>
    </div>
  );
}

function AccountMenu({ user, signInMethod, expiryDays, profile, onSignOut }: { user?: string; signInMethod?: AppInfo["signInMethod"]; expiryDays?: number; profile?: Profile; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const id = accountId(user, signInMethod);
  const label = id ?? (signInMethod === "paste" ? "MSU account (pasted key)" : "MSU account");
  const keys = useMenuKeys(open, setOpen);
  // GitHub (github.ts): null when not signed in. undefined while it loads.
  const [gh, setGh] = useState<GitHubState | null | undefined>(undefined);
  const [ghWindow, setGhWindow] = useState(false);
  useEffect(() => { if (open) api.gitHubState().then(setGh); }, [open]);
  const signIns = <>
          <div className="menu-head">Signed in to CatChat</div>
          <div className="account-id">{label}</div>
          {expiryDays !== undefined && <div className="menu-note pad-x">{expiryDays <= 0 ? "The key expired." : `The key expires in ${expiryDays} day${expiryDays === 1 ? "" : "s"}.`}</div>}
          <button onClick={() => { setOpen(false); onSignOut(); }}>Sign out</button>
          <div className="menu-sep" />
          <div className="menu-head">GitHub</div>
          {gh ? <>
            <div className="account-id">{gh.login}</div>
            {gh.expiryDays !== undefined && <div className="menu-note pad-x">{gh.expiryDays <= 0 ? "The token expired." : `The token expires in ${gh.expiryDays} days.`}</div>}
            {gh.expiryDays !== undefined && gh.expiryDays <= 14 && <button onClick={() => { setOpen(false); setGhWindow(true); }}>New token...</button>}
            <button onClick={async () => { setOpen(false); setGh(await api.gitHubSignOut()); }}>Sign out of GitHub</button>
          </> : gh === null && <>
            <div className="menu-note pad-x">Sign in to push to and pull from GitHub.</div>
            <button onClick={() => { setOpen(false); setGhWindow(true); }}>Sign in to GitHub...</button>
          </>}
  </>;
  return (
    <span className="menu-wrap" {...keys}>
      <button className={`btn ${open ? "pressed" : ""}`} onClick={() => setOpen(!open)} title={id ? `Signed in to CatChat as ${id}` : "Account"}
        aria-expanded={open} aria-controls={open ? "account-menu" : undefined}>
        <svg className="person" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="7" r="4" /><path d="M2.5 18c.8-4 4-6 7.5-6s6.7 2 7.5 6z" /></svg>
        {profile ? `${profile.first_name} ${profile.last_name}` : id ?? "MSU account"} <Caret />
      </button>
      {open && (
        <div className={`menu ${profile ? "account-menu" : ""}`} id="account-menu" tabIndex={-1}>
          {profile ? <ProfilePanel profile={profile}>
            <div className="profile-signin">
              <span className="signin-label">CatChat:</span>
              <span className="signin-status"><b>{label}</b></span>
              <button className="btn small" onClick={() => { setOpen(false); onSignOut(); }}>Sign out</button>
              <span className="signin-label">GitHub:</span>
              <span className="signin-status">{gh ? <b>{gh.login}</b> : gh === null ? <span className="muted">Not signed in</span> : "..."}</span>
              {gh ? <button className="btn small" onClick={async () => { setOpen(false); setGh(await api.gitHubSignOut()); }}>Sign out</button>
                : <button className="btn small" disabled={gh === undefined} onClick={() => { setOpen(false); setGhWindow(true); }}>Sign in...</button>}
            </div>
          </ProfilePanel> : signIns}
        </div>
      )}
      {ghWindow && <GitHubSignIn onDone={(state) => { setGhWindow(false); if (state !== undefined) setGh(state); }} />}
    </span>
  );
}

// The GitHub sign-in: the student makes a token on GitHub (the form is filled in) and pastes it here.
function GitHubSignIn({ onDone }: { onDone: (state: GitHubState | null | undefined) => void }) {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!token.trim() || busy) return;
    setBusy(true);
    setError("");
    const r = await api.gitHubSignIn(token);
    setBusy(false);
    if (r?.error) setError(r.error); else onDone(r);
  };
  // The overlay stops all keys, so the account menu under it does not get them. So Escape is here, not in useModal.
  const ref = useModal();
  return (
    <div className="overlay" onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); onDone(undefined); } }}>
      <div className="window github-window" role="dialog" aria-modal="true" aria-label="Sign in to GitHub" ref={ref}>
        <div className="window-title"><img src={logo} alt="" /><span>Sign In to GitHub</span></div>
        <div className="window-body">
          <p>CatChat Desktop uses a GitHub token to push, pull, and clone your repositories. It uses only this token, not your other GitHub sign-ins or SSH keys.</p>
          <ol>
            <li><button className="btn small" onClick={() => api.gitHubTokenPage()}>Open GitHub</button> The token form opens, filled in for CatChat Desktop.</li>
            <li>Pick an expiry, then click <b>Generate token</b>.</li>
            <li>Copy the token and paste it here.</li>
          </ol>
          <input className="input-field" type="password" autoFocus placeholder="ghp_..." aria-label="GitHub token" value={token} spellCheck={false}
            {...fieldError("gh-token-error", error)}
            onChange={(e) => setToken(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") submit(); }} />
          <ErrorText id="gh-token-error" text={error} />
          <p className="muted small">To remove access later, sign out here, and delete the token on GitHub (Settings, Developer settings, Personal access tokens).</p>
        </div>
        <div className="window-buttons">
          <span className="spacer" />
          <button className="btn" onClick={() => onDone(undefined)}>Cancel</button>
          <button className="btn primary default" onClick={submit} disabled={!token.trim() || busy}>{busy ? "Checking..." : "Sign In"}</button>
        </div>
      </div>
    </div>
  );
}

interface ChatProps {
  items: ChatItem[]; busy: boolean; onShowChanges: (p: string) => void; changed: Tree; scrollTick: number; fileTick: string;
  resume?: string; onResume: (path: string) => unknown; widgets: Rec[]; onWidgetAnswer: OnWidgetAnswer; advising: boolean;
  onAsk: (q: string) => unknown; kind?: string; project: string; onOpenSession: (s: Session) => unknown; onRemove: OnRemove;
  onPin: (p: string) => void; onOpenWeb: (url: string) => void; onOpenView: OnOpenView; onFixA11y: (paths: string[]) => unknown;
  onReport: OnReport; model?: string; queued: string[]; onUnqueue: () => void; compacting?: Compacting;
}
function Chat({ items, busy, onShowChanges, changed, scrollTick, fileTick, resume, onResume, widgets, onWidgetAnswer, advising, onAsk, kind, project, onOpenSession, onRemove, onPin, onOpenWeb, onOpenView, onFixA11y, onReport, model, queued, onUnqueue, compacting }: ChatProps) {
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLElement>(null);
  // Keep the newest text in view, unless the student scrolled up to read.
  useEffect(() => {
    const el = box.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 200) end.current?.scrollIntoView();
  }, [items]);
  // After a send or after a chat opens, always go to the bottom. Go again after file cards, charts,
  // and widget frames load, because they make the chat taller.
  useEffect(() => {
    if (!scrollTick) return;
    end.current?.scrollIntoView();
    const ts = [150, 500, 1200].map((ms) => setTimeout(() => end.current?.scrollIntoView(), ms));
    return () => ts.forEach(clearTimeout);
  }, [scrollTick]);

  // Selected text: Copy, or Remove from this conversation (each copy). A right click, Shift+F10, or the Menu key.
  // A menu key also makes a contextmenu event on some systems, so the menu does not open two times.
  const keyMenuAt = useRef(0);
  const selectionMenu = async () => {
    const text = window.getSelection()?.toString().trim();
    if (!text || busy) return false;
    if ((await api.chatMenu(text)) === "remove") onRemove({ text });
    return true;
  };
  return (
    <main className="chat" ref={box} tabIndex={-1} aria-label="Chat"
      onKeyDown={(e) => {
        if (e.key === "Escape") document.querySelector<HTMLElement>(".composer textarea")?.focus();
        if ((e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) && window.getSelection()?.toString().trim() && !busy) {
          e.preventDefault();
          keyMenuAt.current = Date.now();
          selectionMenu();
        }
      }}
      onContextMenu={(e) => {
        if (!window.getSelection()?.toString().trim() || busy) return;
        e.preventDefault();
        if (Date.now() - keyMenuAt.current > 500) selectionMenu();
      }}>
      {kind === "chat" && <RecentStrip hide={items.length > 0} current={project} onOpen={onOpenSession} onOpenNew={(s) => api.openInWindow(s.cwd, s.path)} />}
      {items.length === 0 && advising && <AdvisingIntro />}
      {items.length === 0 && (kind === "classes" || kind === "class") && <ClassesIntro kind={kind} code={project?.split(/[\\/]/).pop()} />}
      {items.length === 0 && !advising && kind !== "classes" && kind !== "class" && (
        <div className="empty brand">
          <img src={logo} alt="" />
          <div className="brand-name">CatChat Desktop</div>
          <div className="brand-tag">{kind === "project" ? `Project ${project?.split(/[\\/]/).pop()}` : "Your AI Agent at Montana State University"}</div>
        </div>
      )}
      {items.map((it, i) => {
        const item = <Item key={i} it={it} onShowChanges={onShowChanges} changed={changed} fileTick={fileTick} widgets={widgets} onWidgetAnswer={onWidgetAnswer}
          onPin={onPin} onRemove={busy ? undefined : onRemove} onOpenWeb={onOpenWeb} onOpenView={busy ? undefined : onOpenView}
          onFixA11y={busy ? undefined : onFixA11y} onReport={onReport} model={model} live={busy && i === items.length - 1} last={i === items.length - 1} />;
        // File cards have their own buttons. A removed message has nothing to remove.
        if (it.kind === "user" && (it.text.startsWith(FILE_PREFIX) || it.text === "[removed]")) return item;
        // "Remove" on a message or a tool call, when the agent is not working.
        const target = it.kind === "tool" ? (it.running ? undefined : { toolCallId: it.id }) : (it.kind === "user" || it.kind === "assistant") && it.ts !== undefined ? { ts: it.ts } : undefined;
        if (!target || busy) return item;
        return (
          <div key={i} className={`removable removable-${it.kind}`}>
            {item}
            <button className="icon-btn remove-btn" data-tip="Remove from this conversation" aria-label="Remove from this conversation" onClick={() => onRemove(target)}>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M8 6V4.5h4V6M6 6l.8 10h6.4L14 6M8.5 9v4.5M11.5 9v4.5" /></svg>
            </button>
          </div>
        );
      })}
      {(busy || compacting) && <Working compacting={compacting} toolRunning={items.some((it) => it.kind === "tool" && it.running)} />}
      {queued?.length > 0 && (
        <div className="queued">
          {queued.map((q, i) => <div key={i} className="msg user queued-msg">{q.startsWith(FILE_PREFIX) ? shortText(q) : q}</div>)}
          <div className="queued-note">
            Queued: {queued.length === 1 ? "this message waits" : `these ${queued.length} messages wait`} until the agent is done.
            <button className="link-btn" onClick={onUnqueue}>Edit</button>
          </div>
        </div>
      )}
      <div ref={end} />
    </main>
  );
}

// a11y_check (a11y.ts): one card for one file or for a folder audit. The list has a fixed height, so a large
// folder does not make the chat long. A click on a file shows its problems. "Fix" sends a message to the agent.
const A11Y_ORDER: Record<string, number> = { error: 0, warning: 1, skipped: 2, ok: 3 };
function a11yStatus(f: A11yFile) {
  if (f.error) return "skipped";
  if (f.findings.some((x) => x.level === "error")) return "error";
  return f.findings.length ? "warning" : "ok";
}
function plural(n: number, word: string) { return `${n} ${word}${n === 1 ? "" : "s"}`; }
// The props of a chat item (Item) and of its cards. The on... actions are undefined while the agent works.
interface ItemProps {
  it: ChatItem; onShowChanges: (p: string) => void; changed: Tree; fileTick: string; widgets: Rec[]; onWidgetAnswer: OnWidgetAnswer;
  onPin: (p: string) => void; onRemove?: OnRemove; onOpenWeb: (url: string) => void; onOpenView?: OnOpenView;
  onFixA11y?: (paths: string[]) => unknown; onReport: OnReport; model?: string; live: boolean;
  // last: the newest item. Only a new error is an alert, so an old chat does not say all its errors again.
  last: boolean;
}
function A11yCard({ it, onFix }: { it: ToolItem; onFix?: (paths: string[]) => unknown }) {
  if (it.running) return <div className="a11y-card"><div className="a11y-head"><strong>Accessibility audit</strong><span className="a11y-sub">Checking the documents<Dots /></span></div></div>;
  const files: A11yFile[] = [...(it.result?.details?.files ?? [])].sort((a: A11yFile, b: A11yFile) => A11Y_ORDER[a11yStatus(a)] - A11Y_ORDER[a11yStatus(b)] || a.path.localeCompare(b.path));
  const count = (st: string) => files.filter((f) => a11yStatus(f) === st).length;
  const fixable = files.filter((f) => ["error", "warning"].includes(a11yStatus(f))).map((f) => f.path);
  const name = (p: string) => p.split(/[\\/]/).pop()!;
  return (
    <div className="a11y-card">
      <div className="a11y-head">
        <strong>Accessibility audit</strong>
        <span className="a11y-sub">{files.length ? plural(files.length, "document") : "No PDF, Word, or HTML documents"}</span>
        {fixable.length > 0 && (
          <button className="btn small primary" disabled={!onFix} onClick={() => onFix?.(fixable)}>{fixable.length === 1 ? "Fix it" : `Fix all ${fixable.length}`}</button>
        )}
      </div>
      {files.length > 0 && (
        <div className="a11y-chips">
          {count("error") > 0 && <span className="a11y-chip error">{count("error")} with errors</span>}
          {count("warning") > 0 && <span className="a11y-chip warning">{count("warning")} with warnings</span>}
          {count("ok") > 0 && <span className="a11y-chip ok">{count("ok")} OK</span>}
          {count("skipped") > 0 && <span className="a11y-chip skipped">{count("skipped")} not checked</span>}
        </div>
      )}
      {files.length > 0 && (
        <ul className="a11y-list">
          {files.map((f) => {
            const st = a11yStatus(f);
            const errors = f.findings.filter((x) => x.level === "error").length;
            const warnings = f.findings.length - errors;
            const what = st === "skipped" ? "Not checked" : st === "ok" ? "No problems found" : [errors && plural(errors, "error"), warnings && plural(warnings, "warning")].filter(Boolean).join(", ");
            return (
              // The Fix button is next to the summary, not in it: a control in a summary is a problem for screen readers.
              <li key={f.path} className="a11y-item">
                <details>
                  <summary title={f.path}>
                    <span className={`a11y-dot ${st}`} aria-hidden="true" />
                    <bdi className="a11y-name">{name(f.path)}</bdi>
                    <span className="a11y-dir">{f.path.slice(0, -name(f.path).length).replace(/[\\/]$/, "")}</span>
                    <span className={`a11y-what ${st}`}>{what}</span>
                  </summary>
                  <ul className="a11y-findings">
                    {f.error && <li className="skipped">{f.error}</li>}
                    {f.findings.map((x, i) => <li key={i} className={x.level}>{x.text}</li>)}
                    {st === "ok" && f.summary && <li className="ok">{f.summary}</li>}
                  </ul>
                </details>
                {(st === "error" || st === "warning") && (
                  <button className="link-btn a11y-fix" disabled={!onFix} aria-label={`Fix ${name(f.path)}`} onClick={() => onFix?.([f.path])}>Fix</button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {it.result?.details?.truncated && <p className="a11y-note">The folder has more documents. The audit checked the first 100.</p>}
      <p className="a11y-note">The check finds common problems only. A person must still check the alt text and the reading order.</p>
    </div>
  );
}

// advising_submit_plan: the plan card. It is live while its request waits. After that, the result has the plan and the status.
function planCard(it: ToolItem, widgets: Rec[], onWidgetAnswer: OnWidgetAnswer) {
  const req = it.running ? widgets.find((w) => w.title.startsWith(`${WIDGET_PREFIX}{"type":"plan"`)) : undefined;
  let spec: PlanSpec | undefined;
  let result: { submitted?: boolean; plan?: PlanSpec } | undefined;
  try { spec = req ? JSON.parse(req.title.slice(WIDGET_PREFIX.length)) : undefined; } catch { /* Not JSON. */ }
  const text = resultText(it.result) ?? "";
  try { result = text.includes("{") ? JSON.parse(text.slice(text.indexOf("{"))) : undefined; } catch { /* Not JSON. */ }
  spec ??= result?.plan;
  // A call that stopped early (for example the app closed) has no plan in the result. Use the arguments.
  if (!spec && Array.isArray(it.args?.terms)) {
    spec = planFromArgs(it.args as PlanArgs);
    if (!it.running) {
      result ??= { submitted: false };
    }
  }
  if (!spec) {
    return undefined;
  }
  const onSubmit = req ? (data: unknown) => onWidgetAnswer(req, data) : undefined;
  return <PlanCard spec={spec} result={result} running={it.running} onSubmit={onSubmit} />;
}

// The plan spec from the tool arguments. Each course counts as 3 credits.
// The advising_submit_plan arguments.
interface PlanArgs { terms: { term: string; courses?: string[] }[]; message?: string }
function planFromArgs(args: PlanArgs): PlanSpec {
  const terms = args.terms.map((t) => {
    const courses = t.courses ?? [];
    return { term: t.term, credits: courses.length * 3, courses: courses.map((c: string) => ({ course: c, title: "", credits: 3 })) };
  });
  return { advisor: "your advisor", message: args.message, warnings: [], terms };
}

// open_view (views.ts): a card with a button that opens Advising, Classes, or one class chat.
function viewCard(it: ToolItem, onOpenView?: OnOpenView) {
  const { view, course, reason } = it.args;
  const isAdvising = view === "advising";
  let title = "Classes";
  if (isAdvising) {
    title = "Advising";
  } else if (course) {
    title = `${course} class chat`;
  }
  return (
    <div className={`view-card view-${view}`}>
      {isAdvising ? <AdvisingIcon /> : <ClassIcon />}
      <span className="view-card-text">
        <strong>{title}</strong>
        {reason && <span>{reason}</span>}
      </span>
      <button className="btn primary" disabled={!onOpenView} onClick={() => onOpenView?.(view, course)}>Open {title}</button>
    </div>
  );
}

// show_preview: a card with the page and a button that opens it in the side panel (again).
function previewCard(it: ToolItem, onOpenWeb?: (url: string) => void) {
  const url = /The preview of (\S+) is open/.exec(resultText(it.result) ?? "")?.[1];
  if (!url) {
    return undefined;
  }
  return (
    <div className="preview-card">
      <GlobeIcon />
      <span className="preview-card-url" title={url}><bdi>{url.replace(/^file:\/\/.*\//, "")}</bdi></span>
      <button className="btn small" onClick={() => onOpenWeb?.(url)}>Show preview</button>
    </div>
  );
}

// show_widget: draw the widget. It is live while its request waits (the same JSON, or the only waiting widget).
function widgetCard(it: ToolItem, widgets: Rec[], onWidgetAnswer: OnWidgetAnswer) {
  let req: Rec;
  if (it.running) {
    const sameJson = widgets.find((w) => w.title === `${WIDGET_PREFIX}${JSON.stringify(it.args)}`);
    const onlyWidget = widgets.length === 1 ? widgets[0] : undefined;
    req = sameJson ?? onlyWidget;
  }
  const onSubmit = req ? (data: unknown) => onWidgetAnswer(req, data) : undefined;
  return <Widget spec={it.args as WidgetSpec} answer={widgetAnswer(it.result)} onSubmit={onSubmit} />;
}

// The card for a tool call that has its own look, or undefined for the plain tool row.
function toolCard(it: ToolItem, { widgets, onWidgetAnswer, onOpenWeb, onOpenView, onFixA11y }: ItemProps) {
  const ok = !it.isError;
  const hasAudit = it.running || it.result?.details?.files;
  if (it.name === "a11y_check" && ok && hasAudit) {
    return <A11yCard it={it} onFix={onFixA11y} />;
  }
  if (it.name === "advising_submit_plan") {
    const card = planCard(it, widgets, onWidgetAnswer);
    if (card) {
      return card;
    }
  }
  if (it.name === "open_view" && it.args?.view && ok) {
    return viewCard(it, onOpenView);
  }
  if (it.name === "show_preview" && !it.running && ok) {
    const card = previewCard(it, onOpenWeb);
    if (card) {
      return card;
    }
  }
  if (it.name === "show_widget" && it.args?.type) {
    return widgetCard(it, widgets, onWidgetAnswer);
  }
  return undefined;
}

// A user message that attaches project files: one file card for each file.
function fileCards(it: UserItem, { changed, fileTick, onShowChanges, onPin, onRemove }: ItemProps) {
  // The hidden heading: a screen reader user can go from message to message with the heading keys.
  const paths = it.text.split("\n").filter((l) => l.startsWith(FILE_PREFIX)).map((l) => l.slice(FILE_PREFIX.length));
  // A diff only for a file that git shows as modified (not new or deleted). FileCard also checks that it is text.
  const isModified = (p: string) => changed?.git && ["M", "R"].includes(changed.status?.[p]);
  const canRemove = it.ts !== undefined && onRemove;
  return (
    <div className="file-cards">
      <h2 className="sr-only">You added {paths.length === 1 ? "a file" : `${paths.length} files`}</h2>
      {paths.map((p) => <FileCard key={p} path={p} tick={fileTick} onShowChanges={isModified(p) ? () => onShowChanges(p) : undefined}
        onPin={() => onPin(p)} onRemove={canRemove ? () => onRemove({ ts: it.ts! }) : undefined} />)}
    </div>
  );
}

function isRemoved(it: ChatItem) {
  const removedUser = it.kind === "user" && it.text === "[removed]";
  const removedAssistant = it.kind === "assistant" && it.blocks.length && it.blocks.every((b) => b.text === "[removed]");
  return removedUser || removedAssistant;
}

function noticeRow(it: NoticeItem, onReport: OnReport | undefined, last: boolean) {
  const alert = it.level === "error" && last ? "alert" : undefined;
  if (it.level === "error" && onReport) {
    return (
      <div className="notice-row">
        <pre className="notice error" role={alert}>{plain(it.text)}</pre>
        <ReportButton onClick={() => onReport(it.report ?? { text: plain(it.text) })} />
      </div>
    );
  }
  return <pre className={`notice ${it.level}`} role={alert}>{plain(it.text)}</pre>;
}

// The error of an assistant turn. "Stopped." has no report button.
function assistantError(it: AssistantItem, onReport: OnReport | undefined, model: string | undefined, last: boolean) {
  if (it.error === "Stopped." || !onReport) {
    return <div className="notice error" role={last ? "alert" : undefined}>{it.error}</div>;
  }
  const modelText = model ? ` (model ${model})` : "";
  return (
    <div className="notice-row">
      <ModelError text={it.error ?? ""} alert={last} />
      {last && networkFailed(it.error) && <TryAgainButton />}
      <ReportButton onClick={() => onReport({ text: `Model or server error${modelText}:\n${it.error}` }, it.ts)} />
    </div>
  );
}

function assistantMessage(it: AssistantItem, { onReport, model, live, last }: ItemProps) {
  const lastIndex = it.blocks.length - 1;
  return (
    <article className="msg assistant">
      <h2 className="sr-only">CatChat said</h2>
      {it.blocks.map((b, i) =>
        b.type === "thinking" ? (
          <details key={i} className="thinking"><summary>Thinking{live && i === lastIndex && <Dots />}</summary><div>{b.text}</div></details>
        ) : (
          <div key={i} className="md" dangerouslySetInnerHTML={{ __html: marked.parse(b.text) as string }} />
        ),
      )}
      {it.retry && (
        <div className="notice info">{it.retry}{it.retryError && <details className="error-details"><summary>Details</summary><pre>{it.retryError}</pre></details>}</div>
      )}
      {it.error && assistantError(it, onReport, model, last)}
    </article>
  );
}

function Item(props: ItemProps) {
  const { it } = props;
  if (it.kind === "tool") {
    return toolCard(it, props) ?? <Tool it={it} />;
  }
  if (it.kind === "user" && it.text.startsWith(FILE_PREFIX)) {
    return fileCards(it, props);
  }
  if (isRemoved(it)) {
    return <div className={`msg removed ${it.kind}`}>Removed</div>;
  }
  if (it.kind === "user") {
    return <article className="msg user"><h2 className="sr-only">You said</h2>{it.text}</article>;
  }
  if (it.kind === "notice") {
    return noticeRow(it, props.onReport, props.last);
  }
  return assistantMessage(it, props);
}

// The feedback form. Nothing goes out before Send. Each attachment is off until the student ticks it.
// The preview (the conversation or the screenshot) is beside the form, not below it.
export function ReportButton({ onClick }: { onClick: () => void }) {
  return <button className="btn small report-btn" onClick={onClick} title="Send this error to the course staff. You see the report before it goes.">Report this error</button>;
}

// The preview that the form shows first: the error, else the conversation, else the screenshot.
function firstFeedbackPreview(data: FeedbackData): Preview | undefined {
  if (data.trace) {
    return "error";
  }
  if (data.conversation) {
    return "conversation";
  }
  if (data.screenshot) {
    return "screenshot";
  }
  return undefined;
}

const FEEDBACK_PREVIEW_LABEL: Record<string, string> = { error: "Error preview", requests: "Request log preview", raw: "Raw stream preview", conversation: "Conversation preview", screenshot: "Screenshot preview" };
const FEEDBACK_PREVIEW_LINES = 30;

// One attachment of the feedback: a checkbox and a Preview button. Ticking the box also shows the preview.
function feedbackAttachment({ label, checked, busy, setChecked, onPreview }: {
  label: string; checked: boolean; busy: boolean; setChecked: (checked: boolean) => void; onPreview: () => void;
}) {
  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setChecked(e.target.checked);
    if (e.target.checked) {
      onPreview();
    }
  };
  return (
    <div className="feedback-check"><label><input type="checkbox" checked={checked} disabled={busy} onChange={onChange} />{label}</label> <button type="button" className="btn small" onClick={onPreview}>Preview</button></div>
  );
}

// The preview beside the form: the error trace, the conversation (the first 30 lines or all), or the screenshot.
function feedbackPreview({ show, data, expanded, setExpanded }: { show: Preview; data: FeedbackData; expanded: boolean; setExpanded: Dispatch<SetStateAction<boolean>> }) {
  if (show === "error") {
    return <pre className="feedback-trace">{data.trace}</pre>;
  }
  if (show === "requests") {
    return <pre className="feedback-trace">{data.requestLog}</pre>;
  }
  if (show === "raw") {
    return <pre className="feedback-trace">{data.samples}</pre>;
  }
  if (show !== "conversation") {
    return <img src={data.screenshot} alt="Screenshot of this window" />;
  }
  const lines = (data.conversation ?? "").split("\n");
  const isLong = lines.length > FEEDBACK_PREVIEW_LINES;
  let preview = data.conversation;
  if (!expanded) {
    preview = lines.slice(0, FEEDBACK_PREVIEW_LINES).join("\n") + (isLong ? "\n..." : "");
  }
  const toggleText = expanded ? "Show less" : `Show all (${lines.length} lines)`;
  return <>
    <pre>{preview}</pre>
    {isLong && <button type="button" className="btn small" onClick={() => setExpanded((v) => !v)}>{toggleText}</button>}
  </>;
}

export function FeedbackForm({ data, onClose }: { data: FeedbackData; onClose: () => void }) {
  const [text, setText] = useState("");
  const [conv, setConv] = useState(false);
  const [shot, setShot] = useState(false);
  const [contact, setContact] = useState(false);
  // The request log has no text, so it is ticked at the start. The raw stream has model output, so it is not.
  const [reqLog, setReqLog] = useState(!!data.requestLog);
  const [raw, setRaw] = useState(false);
  const [show, setShow] = useState(firstFeedbackPreview(data));
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState<string | undefined>(undefined);
  const isError = data.kind === "error";
  const send = async () => {
    setBusy(true);
    setError("");
    const r = await api.feedbackSend({ text, conversation: conv, screenshot: shot, contact, requestLog: reqLog, samples: raw });
    setBusy(false);
    // A failed send keeps the text, so the student can try again.
    if (r.error) {
      setError(r.error);
    } else {
      setSent(r.id);
      announce(`Thank you. Report ${r.id} sent.`);
    }
  };
  // Escape closes the form, but not while it sends.
  const ref = useModal(() => { if (!busy) onClose(); });
  const title = isError ? "Report This Error" : "Send Feedback";
  const textLabel = isError ? "What did you do when the error came? (You can leave this empty.)" : "Your feedback for the course staff (what worked, what did not work):";
  const canSend = isError || text.trim();
  return (
    <div className="overlay">
      <div className="window feedback" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="window-title"><img src={logo} alt="" /><span>{title}</span></div>
        {sent ? (
          <div className="window-body"><p>Thank you. Report {sent} sent.</p></div>
        ) : (
          <div className="feedback-cols">
            <div className="feedback-form">
              <label htmlFor="feedback-text">{textLabel}</label>
              <textarea id="feedback-text" className="input-field" autoFocus rows={7} maxLength={5000} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} />
              {isError && (
                <div className="feedback-check"><span>The error is always in this report.</span> <button type="button" className="btn small" onClick={() => setShow("error")}>Show the error</button></div>
              )}
              {data.conversation && feedbackAttachment({ label: "Attach this conversation", checked: conv, busy, setChecked: setConv, onPreview: () => setShow("conversation") })}
              {data.screenshot && feedbackAttachment({ label: "Attach a screenshot of this window", checked: shot, busy, setChecked: setShot, onPreview: () => setShow("screenshot") })}
              {data.requestLog && feedbackAttachment({ label: "Attach the request log (timing only, no messages)", checked: reqLog, busy, setChecked: setReqLog, onPreview: () => setShow("requests") })}
              {data.samples && feedbackAttachment({ label: "Attach the raw stream of the last requests (has model output)", checked: raw, busy, setChecked: setRaw, onPreview: () => setShow("raw") })}
              {data.netid && (
                <div className="feedback-check"><label><input type="checkbox" checked={contact} disabled={busy} onChange={(e) => setContact(e.target.checked)} />
                  You can contact me (NetID: {data.netid})</label></div>
              )}
              <p className="muted small">Only the parts that you tick go to the course staff, with {isError ? "the error, " : ""}the CatChat Desktop version, your system, and the model.</p>
              <ErrorText text={error} />
            </div>
            {show && (
              <div className="feedback-preview" aria-label={FEEDBACK_PREVIEW_LABEL[show]}>
                {feedbackPreview({ show, data, expanded, setExpanded })}
              </div>
            )}
          </div>
        )}
        <div className="window-buttons">
          <span className="spacer" />
          {sent ? <button className="btn primary default" autoFocus onClick={onClose}>Close</button> : <>
            <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
            <button className="btn primary default" onClick={send} disabled={busy || !canSend}>{busy ? "Sending..." : "Send"}</button>
          </>}
        </div>
      </div>
    </div>
  );
}

// The app that opens a file type, for the "Open in ..." button. The computer's default app for the type opens it.
// The actions on a project file. The same buttons are on the file card in the chat, in the side panel, and in the
// right-click menu of the tree. A pane leaves out its own action (for example no "View" in the file view).
const FileActions = createContext<FileActionSet | undefined>(undefined);
const isTextPath = (p: string) => !/\.(xlsx?|docx?|pptx?|pdf|png|jpe?g|gif|webp|ico|zip|gz)$/i.test(p);
// The file that starts the server app of the project (webapp.ts), so "Launch" is on it.
function serverEntry(server?: Server) {
  if (!server) return undefined;
  if (server.tool === "Django") return "manage.py";
  const flask = /--app (\S+)/.exec(server.command)?.[1];
  if (flask) return `${flask}.py`;
  return "package.json";
}
const launchable = (p: string, webApp?: WebApp) => /\.html?$/i.test(p) || (!!webApp?.server && p === serverEntry(webApp.server));

function FileButtons({ path, except = [], compact = false }: { path?: string; except?: string[]; compact?: boolean }) {
  const a = useContext(FileActions);
  if (!a || !path) return null;
  const show = (k: string) => !except.includes(k);
  return <>
    {show("launch") && a.canLaunch(path) && <button className="btn small" onClick={() => a.launch(path)} title="Run the page or app in the preview, next to the chat">Launch</button>}
    {show("view") && <button className="btn small" onClick={() => a.view(path)} title="Open the file in CatChat Desktop, in the side panel">Open</button>}
    {show("open") && (compact
      ? <button className="btn small icon-only" onClick={() => a.open(path)} title="Show in Folder" aria-label="Show in Folder">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M12 9.5v3.5a.5.5 0 0 1-.5.5h-8a.5.5 0 0 1-.5-.5v-8a.5.5 0 0 1 .5-.5H7" /></svg>
        </button>
      : <button className="btn small" onClick={() => a.open(path)}>Show in Folder</button>)}
    {show("diff") && a.canDiff(path) && <button className="btn small" onClick={() => a.diff(path)} title="Show the changes since the last commit">Changes</button>}
  </>;
}

const sizeText = (n: number) => (n < 1024 ? `${n} bytes` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

// A file that the student selected: the type icon, the name, a preview of a text file, and buttons.
// Binary files (Excel, Word, PDF) get a type icon.
function FileCard({ path, tick, onShowChanges, onPin, onRemove }: { path: string; tick: string; onShowChanges?: () => void; onPin: () => void; onRemove?: () => void }) {
  const [p, setP] = useState<FileCardData | undefined>(undefined);
  useEffect(() => { api.filePreview(path).then(setP); }, [path, tick]);
  const name = path.split("/").pop()!;
  const meta = [path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "", p && !p.error ? sizeText(p.size) : ""].filter(Boolean).join(" - ");
  // A page: a small header, then the first lines of a text file (like a thumbnail), or a large icon.
  return (
    <div className="file-card" title={path}>
      <div className="file-card-head">
        <FileIcon name={name} />
        <span className="file-card-name">{name}</span>
        <span className="file-card-tools">
          {onRemove && <button className="icon-btn" data-tip="Remove from the chat" aria-label="Remove from the chat" onClick={onRemove}>&times;</button>}
        </span>
      </div>
      <div className="file-card-page">
        {p?.error && <div className="file-card-msg">{p.error}</div>}
        {/* The text is a small picture of the page (.55rem). The name and Open are the real content. */}
        {p && !p.error && !p.binary && <pre className="file-card-text" aria-hidden="true">{p.text}</pre>}
        {p?.image && <img className="file-card-image" src={p.image} alt={name} />}
        {p?.binary && !p.image && <div className="file-card-big"><FileIcon name={name} /></div>}
      </div>
      <div className="file-card-foot">
        <span className="menu-note">{meta}</span>
        <span className="file-card-buttons">
          {p && !p.error && <FileButtons path={path} compact />}
        </span>
      </div>
    </div>
  );
}

function Tool({ it }: { it: ToolItem }) {
  const text = resultText(it.result);
  const diff = it.result?.details?.diff;
  return (
    <details className={`tool ${it.isError ? "failed" : ""}`}>
      <summary>
        <span className="tool-name">{it.name}</span>
        <span className="tool-what">{toolSummary(it.name, it.args, PROJECT)}</span>
        <span className="tool-state">{it.running ? "running" : it.isError ? "failed" : "done"}</span>
      </summary>
      {diff ? <pre className="diff">{diff}</pre> : text && <pre>{text.length > 8000 ? `${text.slice(0, 8000)}\n...` : text}</pre>}
    </details>
  );
}

// The message box, with a toolbar under it: the model, the mode, and Undo (children), and Send or Stop.
interface ComposerProps {
  busy: boolean; onSend: (text: string) => unknown; onStop: () => unknown; editorText?: string; clearEditorText: () => void;
  canUndo: boolean; onUndo: () => void; below: ReactNode; context: string;
}
function Composer({ busy, onSend, onStop, editorText, clearEditorText, canUndo, onUndo, below, context }: ComposerProps) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  // The suggestion: the rest of the message in gray after the text. Tab accepts it, Escape hides it.
  // It shows only when the cursor is at the end, after a pause of 450 ms in typing. Not for /commands.
  const [hint, setHint] = useState("");
  const ghost = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setHint("");
    const el = ref.current;
    if (text.trim().length < 3 || text.startsWith("/") || !el || el.selectionStart !== text.length) return;
    const t = setTimeout(async () => {
      const h = await api.suggest(text, context);
      if (ref.current?.value === text && ref.current.selectionStart === text.length) {
        setHint(h);
        // The gray text is not read by a screen reader, so say it.
        if (h) announce(`Suggestion: ${h}. Press Tab to accept it.`);
      }
    }, 450);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => {
    if (editorText === undefined) return;
    setText(editorText);
    clearEditorText();
    ref.current?.focus();
  }, [editorText]);

  const submit = () => {
    const t = text.trim();
    if (!t) return;
    onSend(t);
    setText("");
    setHint("");
  };
  return (
    <section className="composer" aria-label="Message box">
      <div className="composer-left composer-field">
        {/* The gray suggestion: a copy of the text (invisible) and the suggestion, under the text field. */}
        <div className="input-field composer-ghost" ref={ghost} aria-hidden="true">
          <span className="ghost-text">{text}</span><span className="ghost-hint">{hint}</span>
          {hint && <span className="ghost-key">Tab</span>}
        </div>
        <span id="composer-help" className="sr-only">Enter sends. Shift+Enter is a new line.{busy ? " The agent is working. Your message waits until it is done. Escape stops the agent." : ""}{hint ? ` Suggestion: ${hint}. Tab accepts it, Escape hides it.` : ""}</span>
        <textarea className="input-field" ref={ref} value={text} autoFocus rows={Math.min(8, Math.max(3, (text + hint).split("\n").length))}
          aria-label="Message to CatChat" aria-describedby="composer-help"
          placeholder={busy ? "The agent is working. Your message waits until it is done." : "Ask CatChat Desktop. Enter sends, Shift+Enter is a new line."}
          onChange={(e) => setText(e.target.value)}
          onScroll={(e) => { if (ghost.current) ghost.current.scrollTop = (e.target as HTMLElement).scrollTop; }}
          onSelect={(e) => { if (hint && (e.target as HTMLTextAreaElement).selectionStart !== text.length) setHint(""); }}
          onKeyDown={(e) => {
            // Tab accepts a suggestion. With no suggestion, Tab and Shift+Tab move the focus.
            if (e.key === "Tab" && hint && !e.shiftKey) { e.preventDefault(); setText(text + hint); setHint(""); return; }
            if (e.key === "Escape" && hint) { e.preventDefault(); setHint(""); return; }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
            if (e.key === "Escape" && busy) onStop();
          }} />
      </div>
      <div className="composer-right">
        {busy
          ? <button className="btn danger send" onClick={onStop} title="The agent is working. Click or press Escape to stop it."><span className="spinner" aria-hidden="true" />Stop</button>
          : <button className="btn primary send" onClick={submit} disabled={!text.trim()}>Send</button>}
        <button className="btn" onClick={() => { if (!busy && canUndo) onUndo(); }} aria-disabled={busy || !canUndo}
          title={busy ? "Wait until the agent is done" : canUndo ? "Put back the files the agent changed in your last request" : "Nothing to undo yet"}>Undo</button>
        <div className="below-send">{below}</div>
      </div>
    </section>
  );
}

// ".", "..", "...", "." again: the model is still working.
const Dots = () => <span className="dots" aria-hidden="true">...</span>;

// A model error in plain words, with the full text under "Details". explainError (chat.ts) knows the CatChat errors.
function ModelError({ text, alert }: { text: string; alert?: boolean }) {
  const plainText = explainError(text);
  const role = alert ? "alert" : undefined;
  if (!plainText) return <div className="notice error" role={role}>{text}</div>;
  return (
    <div className="notice error" role={role}>
      <div>{plainText}</div>
      <details className="error-details"><summary>Details</summary><pre>{text}</pre></details>
    </div>
  );
}

// A re-render each second while the component shows.
function useTick(ms = 1000) {
  const [, setT] = useState(0);
  useEffect(() => { const id = setInterval(() => setT((t) => t + 1), ms); return () => clearInterval(id); }, [ms]);
}
const clock = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

// "Working 0:42". If CatChat CLI sends nothing for 20 seconds, say so: the model is slow, or the stream stopped.
// The student can then use Stop, or Help > Diagnostics. A running tool sends no events, so then there is no warning.
// After RETRY_MS with no data, "Stop and Retry" stops the request and asks the model to continue.
const QUIET_MS = 20_000;
// Before pi's 90 s idle timeout (bin/settings.js), so the student can act first.
const RETRY_MS = 60_000;
export const RETRY_PROMPT = "Continue. Your last answer stopped before it was complete.";
// Stop the request, wait until pi stops (else pi queues the prompt), then ask the model to continue.
async function sendContinue() {
  await api.command({ type: "abort" });
  for (let i = 0; i < 40 && (await api.command({ type: "get_state" })).data?.isStreaming; i++) await new Promise((ok) => setTimeout(ok, 250));
  await api.command({ type: "prompt", message: RETRY_PROMPT });
}

// After a network error: ask the model to continue. The student does not type the message again.
function TryAgainButton({ onDone }: { onDone?: () => void }) {
  const [sending, setSending] = useState(false);
  return <button className="btn small" disabled={sending} onClick={async () => { setSending(true); await sendContinue(); setSending(false); onDone?.(); }}>{sending ? "Sending..." : "Try Again"}</button>;
}

function Working({ toolRunning, compacting }: { toolRunning: boolean; compacting?: Compacting }) {
  useTick();
  const [retrying, setRetrying] = useState(false);
  const now = Date.now();
  const quiet = activity.last ? now - activity.last : 0;
  // A screen reader does not see the stall text appear. Say it one time when "Stop and Retry" shows.
  const stalled = quiet >= RETRY_MS && !toolRunning && !compacting;
  useEffect(() => { if (stalled) announce("The model stopped sending. Use Stop and Retry."); }, [stalled]);
  const retry = async () => {
    setRetrying(true);
    await sendContinue();
    setRetrying(false);
  };
  // A compaction sends no events. It is not a stall, so no warning and no Stop and Retry.
  if (compacting) {
    return <div className="working">Compacting the chat, so that it fits the model {clock(now - compacting.since)}<Dots /></div>;
  }
  return (
    <div className="working">Working{activity.since ? ` ${clock(now - activity.since)}` : ""}<Dots />
      {quiet >= QUIET_MS && !toolRunning && <span className="working-quiet"> No data from the model for {clock(quiet)}. The model can be busy. To stop, use Stop. For details, use Help &gt; Diagnostics.</span>}
      {quiet >= RETRY_MS && !toolRunning && (
        <span className="working-retry">The model stopped sending. <button className="btn small" disabled={retrying} onClick={retry}>{retrying ? "Retrying..." : "Stop and Retry"}</button></span>
      )}
    </div>
  );
}

const ms = (v: number | undefined) => (v == null ? "" : v >= 10_000 ? `${(v / 1000).toFixed(0)} s` : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${v} ms`);
const num = (v: number | undefined) => (v == null ? "" : v >= 10_000 ? `${Math.round(v / 1000)}k` : String(v));
const rawThinking = (r: DiagRequest) => Object.entries(r.fields ?? {}).filter(([k]) => k.startsWith("reasoning")).reduce((n, [, v]) => n + v, 0);
// A request with a problem: an error, a long stop in the stream, or thinking from the server that the screen did not get.
function requestFlag(r: DiagRequest) {
  if (r.error || (r.status && r.status >= 400)) return "bad";
  if (r.maxGapMs >= 20_000 || (rawThinking(r) > 200 && r.uiThinkingChars < rawThinking(r) / 2)) return "warn";
  return "";
}
const samplesText = (samples: DiagSample[]) => samples.map((s) => [`== ${s.t} id=${s.id} model=${s.model}`, ...s.first,
  ...(s.dropped ? [`... ${s.dropped} chunks not kept ...`] : []), ...s.last].join("\n")).join("\n\n");
// The same line as requestLine in src/catchat/diag.ts.
function requestText(r: DiagRequest) {
  const f = Object.entries(r.fields ?? {}).map(([k, v]) => `${k}=${v}`).join(" ");
  return `${r.t} id=${r.id ?? "-"} ${r.live ? "RUNNING " : ""}model=${r.model} status=${r.status ?? "-"} max_tokens=${r.maxTokens} window=${r.contextWindow ?? "-"} payload=${r.payloadKB}KB msgs=${r.messages} ` +
    `ttfb=${r.ttfbMs ?? "-"} first=${r.firstChunkMs ?? "-"} thinking@${r.firstThinkingMs ?? "-"} text@${r.firstTextMs ?? "-"} total=${r.durationMs ?? "-"} ` +
    `chunks=${r.chunks} maxGap=${r.maxGapMs} ${f} tools=${r.toolCallDeltas} ui_thinking=${r.uiThinkingChars} ui_text=${r.uiTextChars} ` +
    `finish=${r.finish ?? "-"} tokens=${r.promptTokens ?? "-"}/${r.completionTokens ?? "-"} stop=${r.stopReason ?? "-"}${r.error ? ` error=${r.error}` : ""}`;
}

// Help > Diagnostics: the model requests (reqlog.ts), the errors, and a network test. See src/md/features/diagnostics.md.
// "Copy all" puts a text report on the clipboard, for a message to the course staff. It has no message text.
function Diagnostics({ model, log, onClose }: { model: Model | undefined; log: string; onClose: () => void }) {
  const [tab, setTab] = useState("requests");
  const [data, setData] = useState<DiagData>({ requests: [], live: [], mainErrors: [] });
  const [net, setNet] = useState<Awaited<ReturnType<CatChatBridge["diagNetwork"]>> | undefined>(undefined);
  const [testing, setTesting] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let on = true;
    const read = async () => { const d = await api.diagRead(); if (on) setData(d); };
    read();
    const id = setInterval(read, 1000);
    return () => { on = false; clearInterval(id); };
  }, []);
  const rows = [...data.live, ...data.requests.slice().reverse()];
  const errors = [...windowErrors.map((e) => ({ ...e, from: "window" })), ...(data.mainErrors ?? []).map((e) => ({ ...e, from: "app" }))]
    .sort((a, b) => (a.at < b.at ? 1 : -1));
  const test = async () => { setTesting(true); setNet(await api.diagNetwork(model?.id)); setTesting(false); };
  const report = () => [
    `CatChat Desktop diagnostics ${new Date().toISOString()}`, `model: ${model?.id ?? "-"}`, `log folder: ${data.dir}`, "",
    "== Requests (newest first) ==", ...rows.slice(0, 50).map(requestText), "",
    "== Network ==", ...(net?.results ?? []).map((r) => `${r.label}: ${r.ms} ms ${r.status ?? ""} ${r.error ?? r.note ?? ""}`), net?.error ?? "", "",
    "== Raw stream ==", samplesText(data.samples ?? []), "",
    "== Errors ==", ...errors.map((e) => `${e.at} [${e.from}] ${e.text}`), data.crash ? `last crash: ${data.crash}` : "", "",
    "== CatChat CLI stderr (last lines) ==", log.split("\n").slice(-40).join("\n"),
  ].join("\n");
  const copy = async () => { await navigator.clipboard.writeText(report()); setCopied(true); setTimeout(() => setCopied(false), 2000); };
  const ref = useModal(onClose);
  return (
    <div className="overlay">
      <div className="window diagnostics" role="dialog" aria-modal="true" aria-label="Diagnostics" ref={ref}>
        <div className="window-title"><img src={logo} alt="" /><span>Diagnostics</span></div>
        <div className="diag-tabs" role="tablist" aria-label="Diagnostics" onKeyDown={tabKeys}>
          {[["requests", `Requests (${rows.length})`], ["errors", `Errors (${errors.length})`], ["network", "Network"], ["raw", "Raw stream"], ["stderr", "CatChat CLI output"]].map(([k, label]) => (
            <button key={k} id={`diag-tab-${k}`} role="tab" aria-selected={tab === k} aria-controls="diag-panel" tabIndex={tab === k ? 0 : -1} className={`btn small${tab === k ? " primary" : ""}`} onClick={() => setTab(k)}>{label}</button>
          ))}
        </div>
        <div className="window-body diag-body" id="diag-panel" role="tabpanel" aria-labelledby={`diag-tab-${tab}`} tabIndex={0}>
          {tab === "requests" && (rows.length === 0 ? <p>No model requests yet. Send a message, then look again.</p> : (
            <table className="diag-table">
              <thead><tr><th>Start</th><th title="X-CatChat-Request-Id: give it to the CatChat staff to find the request">ID</th><th>Model</th><th>Status</th><th title="Time to the HTTP answer">Answer</th><th title="Time to the first chunk">First</th><th>Total</th><th title="The longest time with no chunk">Max gap</th><th>Chunks</th><th title="Thinking characters: from the server / on the screen">Thinking</th><th>Text</th><th>Max tokens</th><th>Result</th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className={`${requestFlag(r)}${r.live ? " live" : ""}`} title={requestText(r)}>
                    <td>{new Date(r.t).toLocaleTimeString()}</td><td className="diag-id">{r.id ?? ""}</td><td>{r.model}</td><td>{r.status ?? (r.live ? "..." : "")}</td>
                    <td>{ms(r.ttfbMs)}</td><td>{ms(r.firstChunkMs)}</td><td>{ms(r.durationMs)}</td><td>{ms(r.maxGapMs)}{r.live && (r.gapMs ?? 0) >= 5000 ? ` (now ${ms(r.gapMs)})` : ""}</td><td>{r.chunks}</td>
                    <td>{num(rawThinking(r))} / {num(r.uiThinkingChars)}</td><td>{num(r.fields?.content ?? 0)}</td><td>{num(r.maxTokens)}</td>
                    <td className="diag-result">{requestFlag(r) && <strong>{requestFlag(r) === "bad" ? "Error: " : "Check: "}</strong>}{r.live ? "Running" : r.error ? r.error.slice(0, 160) : `${r.stopReason ?? ""}${r.finish ? ` (${r.finish})` : ""}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
          {tab === "errors" && (errors.length === 0 && !data.crash ? <p>No errors since CatChat Desktop started.</p> : (
            <div className="diag-errors">
              {data.crash && <pre className="notice error">{data.crash}</pre>}
              {errors.map((e, i) => <pre key={i} className="notice error">{new Date(e.at).toLocaleTimeString()} [{e.from}] {e.text}</pre>)}
            </div>
          ))}
          {tab === "network" && (
            <div className="diag-net">
              <p>The test gets the model list 3 times, then asks {model?.id ?? "the model"} for a 1-token answer. The 1-token time includes the wait on the model server.</p>
              <div><button className="btn primary" onClick={test} disabled={testing}>{testing ? "Testing..." : "Test the connection"}</button></div>
              <ErrorText text={net?.error} />
              {net?.results && (
                <table className="diag-table"><tbody>
                  {net.results.map((r, i) => {
                    const flag = r.error || (r.status ?? 0) >= 400 ? "bad" : r.ms > 5000 ? "warn" : "";
                    return <tr key={i} className={flag}><td>{r.label}</td><td>{ms(r.ms)}</td><td>{r.status ?? ""}</td><td className="diag-result">{flag && <strong>{flag === "bad" ? "Error: " : "Slow: "}</strong>}{r.error ?? r.note}</td></tr>;
                  })}
                </tbody></table>
              )}
              {net?.api && <p className="muted small">Server: {net.api}</p>}
            </div>
          )}
          {tab === "raw" && (
            <div className="diag-net">
              <p>The first and the last 20 raw chunks from CatChat for the last 5 requests. They contain the model output. They stay on this computer, unless you attach them to a report.</p>
              <pre className="feedback-trace diag-stderr">{samplesText(data.samples ?? []) || "(no requests yet)"}</pre>
            </div>
          )}
          {tab === "stderr" && <pre className="feedback-trace diag-stderr">{log || "(no output)"}</pre>}
        </div>
        <div className="window-buttons">
          <button className="btn" onClick={() => api.diagOpenFolder()}>Open the Log Folder</button>
          <span className="spacer" />
          <button className="btn" onClick={copy}>{copied ? "Copied" : "Copy All"}</button>
          <button className="btn primary default" autoFocus onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

// The text of the last answer, for the suggestions (the student often answers it).
function lastAssistantText(items: ChatItem[]) {
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].kind === "assistant") return (items[i] as AssistantItem).blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n").slice(-600);
  }
  return "";
}

// A question from CatChat CLI: allow a change, pick an option, or type a value.
// It looks like a normal dialog window: the question in the title bar, the details in a box, buttons at the bottom right.
// The first option (for example "Yes") is the default: it has the focus, so Enter picks it. Escape cancels.
// An option like "Yes, and do not ask again for ..." shows as a checkbox, so the buttons stay short.
function Dialog({ req, onAnswer }: { req: Rec; onAnswer: (resp: object) => void }) {
  const [value, setValue] = useState(req.prefill ?? "");
  const [always, setAlways] = useState(false);
  const cancel = () => onAnswer({ id: req.id, cancelled: true });
  const ref = useModal(cancel);

  const lines = plain(req.title ?? "").split("\n");
  const question = lines[0];
  const detail = lines.slice(1).join("\n").replace(/^\n+|\s+$/g, "").replace(/^ {2}/gm, "");
  const isCommand = /^Run this command/.test(question);
  const options: string[] = req.method === "select" ? req.options.map(plain) : [];
  const alwaysOption = options.find((o) => /^Yes, and /.test(o));
  const buttons = options.filter((o) => o !== alwaysOption);
  const pick = (o: string) => onAnswer({ id: req.id, value: always && o === "Yes" && alwaysOption ? alwaysOption : o });

  return (
    <div className="overlay">
      {/* The description has the command, the warning, and the message, so a screen reader says them with the question. */}
      <div className="window dialog-window" role="dialog" aria-modal="true" aria-label={question} ref={ref}
        aria-describedby={[detail && "dialog-detail", isCommand && "dialog-warning", req.message && "dialog-message"].filter(Boolean).join(" ") || undefined}>
        <div className="window-title">
          <img src={logo} alt="" />
          <span>{question}</span>
        </div>
        <div className="window-body">
          {detail && <pre id="dialog-detail" className="dialog-detail">{detail}</pre>}
          {isCommand && <div id="dialog-warning" className="what-note change">This command can change files on your computer. Allow it only if you trust it.</div>}
          {req.message && <p id="dialog-message">{plain(req.message)}</p>}
          {(req.method === "input" || req.method === "editor") && (
            <textarea className="input-field" autoFocus rows={req.method === "editor" ? 10 : 2} value={value} placeholder={req.placeholder}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && req.method === "input") { e.preventDefault(); onAnswer({ id: req.id, value }); } }} />
          )}
        </div>
        <div className="window-buttons">
          {alwaysOption && (
            <label className="always">
              <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />
              {alwaysOption.replace(/^Yes, and d/, "D")}
            </label>
          )}
          <span className="spacer" />
          <span className="key-hint">Enter: {buttons[0] ?? "OK"} | Esc: Cancel</span>
          {/* The default button (the first option) is on the right. */}
          {req.method === "select" && buttons.map((o, i) => ({ o, i })).reverse().map(({ o, i }) => (
            <button key={o} className={`btn ${i === 0 ? "primary default" : ""}`} autoFocus={i === 0} onClick={() => pick(o)}>{o}</button>
          ))}
          {req.method === "confirm" && (
            <>
              <button className="btn" onClick={() => onAnswer({ id: req.id, confirmed: false })}>No</button>
              <button className="btn primary default" autoFocus onClick={() => onAnswer({ id: req.id, confirmed: true })}>Yes</button>
            </>
          )}
          {(req.method === "input" || req.method === "editor") && (
            <>
              <button className="btn" onClick={cancel}>Cancel</button>
              <button className="btn primary default" onClick={() => onAnswer({ id: req.id, value })}>OK</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
