// The chat state, built from pi RPC events (pi docs/json.md and docs/rpc-extension-ui.md).
// Pure functions with no React, so a test can run them in Node.
//
// Items:
//   { kind: "user", text }
//   { kind: "assistant", blocks: [{ type: "text" | "thinking", text }], error? }
//   { kind: "tool", id, name, args, result?, isError?, running }
//   { kind: "notice", level: "info" | "warning" | "error", text }

// pi RPC records and messages: their shapes are in the pi docs. They stay `any` here.
type Rec = any;
type Message = any;

interface Block { type: "text" | "thinking"; text: string }
export type Item =
  | { kind: "user"; text: string; ts?: number }
  | { kind: "assistant"; blocks: Block[]; error?: string; ts?: number; retry?: string; retryError?: string }
  | { kind: "tool"; id: string; name: string; args: Record<string, any>; result?: any; isError?: boolean; running: boolean }
  | { kind: "notice"; level: string; text: string; [extra: string]: any };

export interface ChatState {
  items: Item[];
  busy: boolean;
  dialogs: Rec[];
  widgets: Rec[];
  status: Record<string, string>;
  editorText: string | undefined;
  queued: string[];
  editorReqs?: Rec[];
  preview?: { url: string; at: number };
  // A pi compaction that runs now (compaction_start), for the Working line.
  compacting?: Compacting;
}

export interface Compacting { reason?: string; since: number }

export const initialState: ChatState = {
  items: [],
  busy: false,
  dialogs: [], // extension_ui_request records that wait for an answer
  widgets: [], // show_widget requests (input dialogs with a "[widget] " title) that wait for an answer
  status: {}, // setStatus entries, by key
  editorText: undefined, // set_editor_text from CatChat CLI; the input box takes it once
  queued: [], // messages that the student sent while the agent worked; they wait until it is done
};

const DIALOGS = ["select", "confirm", "input", "editor"];

function userText(content: unknown): string {
  if (typeof content === "string") return content;
  return ((content ?? []) as any[]).filter((c) => c.type === "text").map((c) => c.text).join("\n");
}

// Text and thinking blocks of an assistant message. Tool calls show as tool items from the tool events.
function blocksOf(message: Message): Block[] {
  return (message.content ?? [])
    .filter((c: any) => c.type === "text" || c.type === "thinking")
    .map((c: any) => ({ type: c.type, text: c.type === "text" ? c.text : c.thinking ?? c.text ?? "" }));
}

// The index of the last assistant item. Updates go to it.
function lastAssistant(items: Item[]): number {
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === "assistant") return i;
  return -1;
}

function replaceAt(items: Item[], i: number, item: Item): Item[] {
  const next = items.slice();
  next[i] = item;
  return next;
}

// CatChat refused the key (HTTP 401): an old key after the move to MindRouter (2026-12-21), or a revoked key.
// The same test as keyRejected in src/catchat/answer-room.ts. App.tsx then shows a "Sign In" banner.
export const KEY_ERROR = "Your CatChat key does not work. Sign in again.";
export const keyRejected = (error: string | undefined) => /\b401\b|Authentication Error|invalid api key|missing api key|token_not_found/i.test(error ?? "");

// The agent process stopped when the app did not ask. Start it again by itself only if it did not stop in the last
// RESTART_WINDOW_MS: a second stop soon after is not a short problem, so the student gets a "Restart Agent" button.
export const RESTART_WINDOW_MS = 60_000;
export const shouldRestart = (lastExit: number | undefined, now: number) => lastExit === undefined || now - lastExit >= RESTART_WINDOW_MS;

// No connection to CatChat after pi's retries. The same test as networkFailed in src/catchat/answer-room.ts.
// App.tsx then shows "Try Again" on the error. See src/md/plans/network-hardening.md.
export const networkFailed = (error: string | undefined) =>
  /fetch failed|network.?error|connection.?(error|refused|lost)|other side closed|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|getaddrinfo|socket hang up|timed? ?out|terminated/i.test(error ?? "");

// The error text of a finished assistant message, or undefined if it has no error.
function assistantError(message: Message): string | undefined {
  if (message.stopReason === "error") {
    if (keyRejected(message.errorMessage)) return KEY_ERROR;
    return message.errorMessage ?? "The model returned an error.";
  }
  if (message.stopReason === "aborted") {
    return "Stopped.";
  }
  return undefined;
}

// The stream events of an assistant message: the block type that each event changes, and its step.
interface Stream { blockType: Block["type"]; step: "start" | "delta" | "end" }
const STREAM_EVENTS = new Map<string, Stream>([
  ["text_start", { blockType: "text", step: "start" }],
  ["text_delta", { blockType: "text", step: "delta" }],
  ["text_end", { blockType: "text", step: "end" }],
  ["thinking_start", { blockType: "thinking", step: "start" }],
  ["thinking_delta", { blockType: "thinking", step: "delta" }],
  ["thinking_end", { blockType: "thinking", step: "end" }],
]);

// The new block after one stream event. "end" carries the full text; without it, the streamed text stays.
function streamedBlock(oldBlock: Block | undefined, event: Rec, stream: Stream): Block {
  const type = stream.blockType;
  if (stream.step === "start") {
    return { type, text: "" };
  }
  if (stream.step === "delta") {
    const base = oldBlock ?? { type, text: "" };
    return { ...base, text: base.text + event.delta };
  }
  const hasFinalText = typeof event.content === "string";
  const text = hasFinalText ? event.content : oldBlock?.text ?? "";
  return { type, text };
}

function onMessageStart(state: ChatState, message: Message): ChatState {
  // ts: the message timestamp. "Remove" uses it to find the message in the session file.
  if (message.role === "user") {
    return onUserMessageStart(state, message);
  }
  if (message.role === "assistant") {
    const item: Item = { kind: "assistant", blocks: [], ts: message.timestamp };
    return { ...state, items: [...state.items, item] };
  }
  return state;
}

// A queued message starts now: take it out of the queue.
function onUserMessageStart(state: ChatState, message: Message): ChatState {
  const text = userText(message.content);
  const queuedIndex = state.queued.indexOf(text);
  let queued = state.queued;
  if (queuedIndex >= 0) {
    queued = state.queued.filter((_q, k) => k !== queuedIndex);
  }
  const item: Item = { kind: "user", text, ts: message.timestamp };
  return { ...state, queued, items: [...state.items, item] };
}

function onMessageUpdate(state: ChatState, event: Rec): ChatState {
  const i = lastAssistant(state.items);
  if (i < 0 || !event) {
    return state;
  }
  const stream = STREAM_EVENTS.get(event.type);
  if (stream === undefined) {
    return state;
  }
  const item = state.items[i] as Extract<Item, { kind: "assistant" }>;
  const blocks = item.blocks.slice();
  const at = event.contentIndex ?? 0;
  blocks[at] = streamedBlock(blocks[at], event, stream);
  return { ...state, items: replaceAt(state.items, i, { ...item, blocks }) };
}

function onMessageEnd(state: ChatState, message: Message): ChatState {
  if (message.role !== "assistant") {
    return state;
  }
  const i = lastAssistant(state.items);
  if (i < 0) {
    return state;
  }
  const item: Item = { kind: "assistant", blocks: blocksOf(message), error: assistantError(message), ts: message.timestamp };
  return { ...state, items: replaceAt(state.items, i, item) };
}

function onToolStart(state: ChatState, rec: Rec): ChatState {
  const item: Item = { kind: "tool", id: rec.toolCallId, name: rec.toolName, args: rec.args ?? {}, running: true };
  return { ...state, items: [...state.items, item] };
}

function onToolEnd(state: ChatState, rec: Rec): ChatState {
  const i = state.items.findIndex((it) => it.kind === "tool" && it.id === rec.toolCallId);
  if (i < 0) {
    return state;
  }
  const item = { ...(state.items[i] as Extract<Item, { kind: "tool" }>), result: rec.result, isError: rec.isError, running: false };
  return { ...state, items: replaceAt(state.items, i, item) };
}

function onUiRequest(state: ChatState, request: Rec): ChatState {
  switch (request.method) {
    case "input":
      return onInputRequest(state, request);
    case "notify":
      return onNotifyRequest(state, request);
    case "setStatus":
      return onSetStatus(state, request);
    case "set_editor_text":
      return { ...state, editorText: request.text ?? "" };
    default:
      if (DIALOGS.includes(request.method)) {
        return addDialog(state, request);
      }
      return state;
  }
}

function onInputRequest(state: ChatState, request: Rec): ChatState {
  const title = String(request.title ?? "");
  // A widget: the chat draws it inline from the show_widget tool item, not as a dialog or a notice.
  if (title.startsWith(WIDGET_PREFIX)) {
    return { ...state, widgets: [...state.widgets, request] };
  }
  // editor_edit (src/catchat/editor.ts): App gives it to the open editor and answers.
  if (title.startsWith(EDITOR_PREFIX)) {
    return { ...state, editorReqs: [...(state.editorReqs ?? []), request] };
  }
  return addDialog(state, request);
}

function onNotifyRequest(state: ChatState, request: Rec): ChatState {
  const message = String(request.message ?? "");
  if (message.startsWith(WIDGET_PREFIX)) {
    return state;
  }
  // show_preview (preview.ts): the side panel opens the page. No notice in the chat.
  if (message.startsWith(PREVIEW_PREFIX)) {
    const url = message.slice(PREVIEW_PREFIX.length);
    return { ...state, preview: { url, at: Date.now() } };
  }
  return notice(state, request.notifyType ?? "info", request.message ?? "");
}

// An empty status text removes the entry.
function onSetStatus(state: ChatState, request: Rec): ChatState {
  const status = { ...state.status };
  if (request.statusText) {
    status[request.statusKey] = request.statusText;
  } else {
    delete status[request.statusKey];
  }
  return { ...state, status };
}

function addDialog(state: ChatState, request: Rec): ChatState {
  return { ...state, dialogs: [...state.dialogs, request] };
}

// The switch only picks the handler for the event type.
export function reduce(state: ChatState, rec: Rec): ChatState {
  switch (rec.type) {
    case "agent_start":
      return { ...state, busy: true };
    case "agent_settled": {
      // A retry that did not end (Stop): the error of the try is final again. If a later try has its own row
      // (all tries failed), that row has the final error, so remove the row of the earlier try.
      const retrying = (it: Item) => it.kind === "assistant" && !!it.retry?.includes("Retrying");
      const lastAi = lastAssistant(state.items);
      const items = state.items.some(retrying)
        ? state.items
          .filter((it, j) => !(retrying(it) && j < lastAi))
          .map((it) => (it.kind === "assistant" && retrying(it) ? { ...it, retry: undefined, error: it.retryError } : it))
        : state.items;
      return { ...state, items, busy: false, compacting: undefined };
    }

    // A compaction (pi): before a prompt it runs before agent_start, so the app shows it, else the student sees
    // nothing. The idle compactions (idle-compact.ts) have their own status. See src/md/features/idle-compact.md.
    case "compaction_start":
      return { ...state, compacting: { reason: rec.reason, since: Date.now() } };
    case "compaction_end": {
      const next = { ...state, compacting: undefined };
      // Only pi's automatic compactions. A manual one (/compact, ctx.compact in idle-compact.ts) shows its own errors.
      const auto = rec.reason === "threshold" || rec.reason === "overflow";
      return auto && rec.errorMessage && !rec.aborted ? notice(next, "error", `Compaction failed: ${rec.errorMessage}`) : next;
    }

    // pi retries a failed request (5 times, bin/settings.js). The error of the failed try is not final.
    case "auto_retry_start": {
      const i = lastAssistant(state.items);
      const it = state.items[i];
      if (i < 0 || it.kind !== "assistant") return state;
      const retry = `The model had an error. Retrying (${rec.attempt} of ${rec.maxAttempts})...`;
      // One row for all tries: each try is a new assistant message, so remove the rows of the earlier tries.
      const items = replaceAt(state.items, i, { ...it, retry, retryError: it.error ?? rec.errorMessage, error: undefined });
      return { ...state, items: items.filter((x, j) => j === i || !(x.kind === "assistant" && x.retry?.includes("Retrying"))) };
    }
    case "auto_retry_end": {
      if (!rec.success) return state;
      const items = state.items.map((it) => (it.kind === "assistant" && it.retry ? { ...it, retry: "The model had an error. CatChat Desktop tried again, and it worked." } : it));
      return { ...state, items };
    }
    case "message_start":
      return onMessageStart(state, rec.message);
    case "message_update":
      return onMessageUpdate(state, rec.assistantMessageEvent);
    case "message_end":
      return onMessageEnd(state, rec.message);
    case "tool_execution_start":
      return onToolStart(state, rec);
    case "tool_execution_end":
      return onToolEnd(state, rec);
    case "extension_error":
      return notice(state, "error", `Extension error (${rec.event}): ${rec.error}`);
    case "extension_ui_request":
      return onUiRequest(state, rec);
    default:
      return state;
  }
}

// extra: more fields for the item, for example report ({ crash: true }) for "Report this error".
export const notice = (state: ChatState, level: string, text: string, extra?: Record<string, any>): ChatState => ({ ...state, items: [...state.items, { kind: "notice", level, text, ...extra }] });

export const closeDialog = (state: ChatState, id: string): ChatState => ({ ...state, dialogs: state.dialogs.filter((d) => d.id !== id), widgets: state.widgets.filter((w) => w.id !== id) });

// The same prefix as WIDGET_PREFIX in src/catchat/widget.ts.
export const WIDGET_PREFIX = "[widget] ";
// The same prefix as EDITOR_PREFIX in src/catchat/editor.ts.
export const EDITOR_PREFIX = "[editor] ";
// The same prefix as PREVIEW_PREFIX in src/catchat/preview.ts.
const PREVIEW_PREFIX = "[preview] ";

// The answer in a show_widget tool result: "The student answered: <JSON>".
export function widgetAnswer(result: any): unknown {
  const t = resultText(result);
  const m = /^The student answered: ([\s\S]*)$/.exec(t);
  if (!m) return undefined;
  try { return JSON.parse(m[1]); } catch { return m[1]; }
}

// Remove ANSI color codes. CatChat CLI notices use the terminal theme colors.
export const plain = (s: unknown): string => String(s ?? "").replace(/\x1b\[[0-9;]*m/g, "");

// One line that says what a tool call does, for the tool card title. Paths in the project show without the project folder.
export function toolSummary(name: string, args: Record<string, any> | undefined, project = ""): string {
  const a: Record<string, any> = { ...(args ?? {}) };
  if (project && typeof a.path === "string" && a.path.startsWith(`${project}/`)) a.path = a.path.slice(project.length + 1);
  if (a.command) return a.action ? `${a.action}: ${a.command}` : a.command;
  if (a.url) return `${a.method ?? "GET"} ${a.url}`;
  if (a.path) return a.path;
  if (a.pattern) return a.pattern;
  if (a.action) return a.id ? `${a.action} ${a.id}` : a.action;
  if (a.title) return a.title;
  return "";
}

// The text of a tool result.
export function resultText(result: any): string {
  return (result?.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
}

// Chat items from saved messages (get_messages), when the student opens an old chat.
// Tool calls are in the assistant messages. Their results are in later "toolResult" messages.
export function itemsFromMessages(messages: Message[] | undefined): Item[] {
  const items: Item[] = [];
  const toolsById = new Map<string, Item>();
  for (const message of messages ?? []) {
    if (message.role === "user") {
      items.push({ kind: "user", text: userText(message.content), ts: message.timestamp });
    } else if (message.role === "assistant") {
      addSavedAssistant(items, toolsById, message);
    } else if (message.role === "toolResult") {
      addSavedToolResult(toolsById, message);
    }
  }
  return items;
}

// An assistant item, if it has text or an error, then one tool item for each tool call.
function addSavedAssistant(items: Item[], toolsById: Map<string, Item>, message: Message): void {
  const blocks = blocksOf(message);
  const error = assistantError(message);
  if (blocks.length || error) {
    items.push({ kind: "assistant", blocks, error, ts: message.timestamp });
  }
  const toolCalls = (message.content ?? []).filter((c: any) => c.type === "toolCall");
  for (const call of toolCalls) {
    const item: Item = { kind: "tool", id: call.id, name: call.name, args: call.arguments ?? {}, running: false };
    toolsById.set(call.id, item);
    items.push(item);
  }
}

// The result goes on the tool item of the same call. A result without a call is ignored.
function addSavedToolResult(toolsById: Map<string, Item>, message: Message): void {
  const item = toolsById.get(message.toolCallId);
  if (item) {
    Object.assign(item, { result: { content: message.content, details: message.details }, isError: message.isError });
  }
}

// A model error from CatChat in plain words: what failed and what to do. undefined: no known error, so the app
// shows the full text only. The full text stays under "Details" (App.tsx ModelError).
const EXPLAIN: [RegExp, string][] = [
  // Before the context rule: this error also names max_model_len.
  [/max_tokens=\d+ cannot be greater|max_tokens.*too large/i,
    "The model refused the answer length. Update CatChat Desktop. If the error stays, start a new chat."],
  [/ContextWindowExceeded|maximum context length|max_model_len|context_length_exceeded/i,
    "This chat is too large for the model. Use /compact, or start a new chat. If you changed the model, change back or start a new chat."],
  [/\b429\b|rate.?limit|too many requests/i,
    "CatChat has too many requests now. Wait one minute, then try again."],
  [/\b(502|503|504)\b|bad gateway|service unavailable|gateway time-?out|overloaded/i,
    "The CatChat model server is busy or down. Wait one minute, then try again, or select a different model."],
  [/\b401\b|Authentication Error|invalid api key|missing api key|token_not_found/i, KEY_ERROR],
  [/fetch failed|ECONNRESET|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|network|socket hang up/i,
    "CatChat Desktop cannot connect to CatChat. Check your internet connection (and the MSU VPN, if you use it), then try again."],
  [/idle timeout|timed out|timeout/i,
    "The model stopped sending data. Try again. If it happens again, select a different model, and use Help > Diagnostics."],
];
export function explainError(text: unknown): string | undefined {
  const t = String(text ?? "");
  for (const [re, msg] of EXPLAIN) {
    if (re.test(t)) {
      return msg;
    }
  }
  return undefined;
}
