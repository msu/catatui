import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-ignore: plain JavaScript module of the desktop app
import { closeDialog, explainError, initialState, itemsFromMessages, KEY_ERROR, keyRejected, networkFailed, plain, RESTART_WINDOW_MS, shouldRestart, reduce, toolSummary, widgetAnswer } from "../desktop/src/chat.ts";

const run = (records: any[], state: any = initialState) => records.reduce(reduce, state);

test("a streamed answer with thinking and text", () => {
  const s = run([
    { type: "agent_start" },
    { type: "message_start", message: { role: "user", content: [{ type: "text", text: "hi" }], timestamp: 1 } },
    { type: "message_start", message: { role: "assistant", content: [], timestamp: 2 } },
    { type: "message_update", assistantMessageEvent: { type: "thinking_start", contentIndex: 0 } },
    { type: "message_update", assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: "hm" } },
    { type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 1, delta: "Hel" } },
    { type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 1, delta: "lo" } },
  ]);
  assert.equal(s.busy, true);
  assert.deepEqual(s.items[0], { kind: "user", text: "hi", ts: 1 });
  assert.deepEqual(s.items[1].blocks, [{ type: "thinking", text: "hm" }, { type: "text", text: "Hello" }]);
  const done = run([
    { type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "Hello!" }], timestamp: 2 } },
    { type: "agent_settled" },
  ], s);
  assert.equal(done.busy, false);
  assert.deepEqual(done.items[1], { kind: "assistant", blocks: [{ type: "text", text: "Hello!" }], error: undefined, ts: 2 });
});

test("an error and a stop show on the assistant item", () => {
  const start = { type: "message_start", message: { role: "assistant", content: [] } };
  const err = run([start, { type: "message_end", message: { role: "assistant", content: [], stopReason: "error", errorMessage: "500" } }]);
  assert.equal(err.items[0].error, "500");
  const stop = run([start, { type: "message_end", message: { role: "assistant", content: [], stopReason: "aborted" } }]);
  assert.equal(stop.items[0].error, "Stopped.");
});

test("tool start and end update one tool item", () => {
  const s = run([
    { type: "tool_execution_start", toolCallId: "t", toolName: "read", args: { path: "a" } },
    { type: "tool_execution_end", toolCallId: "t", result: { content: [{ type: "text", text: "x" }] }, isError: false },
  ]);
  assert.equal(s.items.length, 1);
  assert.equal(s.items[0].running, false);
  assert.equal(s.items[0].result.content[0].text, "x");
});

test("a queued message leaves the queue when it starts", () => {
  const s = run([{ type: "message_start", message: { role: "user", content: "b", timestamp: 5 } }], { ...initialState, queued: ["a", "b", "b"] });
  assert.deepEqual(s.queued, ["a", "b"]);
  assert.equal(s.items[0].text, "b");
});

test("extension UI: widgets, previews, dialogs, notices, status, editor text", () => {
  const s = run([
    { type: "extension_ui_request", id: "w", method: "input", title: '[widget] {"type":"quiz"}' },
    { type: "extension_ui_request", id: "n", method: "notify", message: "[widget] {}" },
    { type: "extension_ui_request", id: "p", method: "notify", message: "[preview] http://localhost:5173/" },
    { type: "extension_ui_request", id: "d", method: "select", title: "Allow?", options: ["Yes", "No"] },
    { type: "extension_ui_request", id: "i", method: "notify", message: "Saved", notifyType: "warning" },
    { type: "extension_ui_request", id: "s1", method: "setStatus", statusKey: "mode", statusText: "ask" },
    { type: "extension_ui_request", id: "s2", method: "setStatus", statusKey: "ta", statusText: "on" },
    { type: "extension_ui_request", id: "s3", method: "setStatus", statusKey: "ta" },
    { type: "extension_ui_request", id: "e", method: "set_editor_text", text: "/login catchat" },
  ]);
  assert.deepEqual(s.widgets.map((w: any) => w.id), ["w"]);
  assert.equal(s.preview.url, "http://localhost:5173/");
  assert.deepEqual(s.dialogs.map((d: any) => d.id), ["d"]);
  assert.deepEqual(s.items, [{ kind: "notice", level: "warning", text: "Saved" }]);
  assert.deepEqual(s.status, { mode: "ask" });
  assert.equal(s.editorText, "/login catchat");
  const closed = closeDialog(closeDialog(s, "d"), "w");
  assert.equal(closed.dialogs.length + closed.widgets.length, 0);
});

test("stream end events keep or replace the streamed text", () => {
  const s = run([
    { type: "message_start", message: { role: "assistant", content: [] } },
    { type: "message_update", assistantMessageEvent: { type: "text_start", contentIndex: 0 } },
    { type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "ab" } },
    { type: "message_update", assistantMessageEvent: { type: "text_end", contentIndex: 0 } },
    { type: "message_update", assistantMessageEvent: { type: "thinking_end", contentIndex: 1, content: "full" } },
    { type: "message_update", assistantMessageEvent: { type: "toolcall_delta", contentIndex: 2 } },
  ]);
  assert.deepEqual(s.items[0].blocks, [{ type: "text", text: "ab" }, { type: "thinking", text: "full" }]);
  const err = run([{ type: "message_end", message: { role: "assistant", content: [], stopReason: "error" } }], s);
  assert.equal(err.items[0].error, "The model returned an error.");
});

test("extension UI: editor requests, input dialogs, extension errors, unknown methods", () => {
  const s = run([
    { type: "extension_ui_request", id: "ed", method: "input", title: "[editor] {}" },
    { type: "extension_ui_request", id: "in", method: "input", title: "Name?" },
    { type: "extension_ui_request", id: "c", method: "confirm", title: "Sure?" },
    { type: "extension_ui_request", id: "x", method: "unknown" },
    { type: "extension_error", event: "tool_call", error: "boom" },
  ]);
  assert.deepEqual(s.editorReqs.map((r: any) => r.id), ["ed"]);
  assert.deepEqual(s.dialogs.map((d: any) => d.id), ["in", "c"]);
  assert.deepEqual(s.items, [{ kind: "notice", level: "error", text: "Extension error (tool_call): boom" }]);
});

test("itemsFromMessages joins tool calls and their results", () => {
  const items = itemsFromMessages([
    { role: "user", content: "go", timestamp: 1 },
    { role: "assistant", timestamp: 2, content: [{ type: "text", text: "ok" }, { type: "toolCall", id: "t", name: "bash", arguments: { command: "ls" } }] },
    { role: "toolResult", toolCallId: "t", content: [{ type: "text", text: "a.txt" }], isError: false },
    { role: "assistant", timestamp: 3, content: [], stopReason: "aborted" },
  ]);
  assert.deepEqual(items.map((i: any) => i.kind), ["user", "assistant", "tool", "assistant"]);
  assert.equal(items[2].result.content[0].text, "a.txt");
  assert.equal(items[3].error, "Stopped.");
});

test("itemsFromMessages skips empty answers and results without a call", () => {
  const items = itemsFromMessages([
    { role: "assistant", timestamp: 1, content: [] },
    { role: "toolResult", toolCallId: "none", content: [], isError: true },
    { role: "assistant", timestamp: 2, content: [], stopReason: "error" },
  ]);
  assert.deepEqual(items, [{ kind: "assistant", blocks: [], error: "The model returned an error.", ts: 2 }]);
});

test("widgetAnswer, toolSummary, plain", () => {
  assert.deepEqual(widgetAnswer({ content: [{ type: "text", text: 'The student answered: {"a":1}' }] }), { a: 1 });
  assert.equal(widgetAnswer({ content: [{ type: "text", text: "The student answered: B" }] }), "B");
  assert.equal(widgetAnswer({ content: [{ type: "text", text: "other" }] }), undefined);
  assert.equal(toolSummary("read", { path: "/p/src/a.py" }, "/p"), "src/a.py");
  assert.equal(toolSummary("server", { action: "start", command: "npm run dev" }), "start: npm run dev");
  assert.equal(toolSummary("http", { url: "https://x.org" }), "GET https://x.org");
  assert.equal(plain("\x1b[33mwarn\x1b[0m"), "warn");
});

test("explainError: plain words for the CatChat errors of 2026-12-02", () => {
  assert.match(explainError("400: litellm.BadRequestError: max_tokens=878590 cannot be greater than max_model_len=max_total_tokens=262144")!, /answer length/);
  assert.match(explainError("400: litellm.ContextWindowExceededError: This model's maximum context length is 262144 tokens.")!, /too large for the model/);
  assert.match(explainError("429 Too Many Requests")!, /Wait one minute/);
  assert.match(explainError("TypeError: fetch failed")!, /cannot connect/);
  assert.equal(explainError("Something new"), undefined);
});

test("compaction shows while it runs, and a failed compaction shows an error", () => {
  let s = reduce(initialState, { type: "compaction_start", reason: "threshold" });
  assert.equal(s.compacting.reason, "threshold");
  s = reduce(s, { type: "compaction_end", reason: "threshold", errorMessage: "Summary failed" });
  assert.equal(s.compacting, undefined);
  assert.equal(s.items.at(-1).text, "Compaction failed: Summary failed");
  s = reduce(reduce(s, { type: "compaction_start" }), { type: "compaction_end", reason: "threshold", aborted: true, errorMessage: "aborted" });
  assert.equal(s.items.length, 1);
  s = reduce(reduce(s, { type: "compaction_start" }), { type: "compaction_end", reason: "manual", errorMessage: "Nothing to compact" });
  assert.equal(s.items.length, 1);
  s = reduce(reduce(s, { type: "compaction_start" }), { type: "agent_settled", aborted: false });
  assert.equal(s.compacting, undefined);
});

test("a retried error is not final; Stop makes it final again", () => {
  const fail = (s) => reduce(reduce(s, { type: "message_start", message: { role: "assistant", timestamp: 1 } }),
    { type: "message_end", message: { role: "assistant", content: [], stopReason: "error", errorMessage: "503", timestamp: 1 } });
  let s = fail(reduce(initialState, { type: "agent_start" }));
  s = reduce(s, { type: "auto_retry_start", attempt: 1, maxAttempts: 3, delayMs: 2000, errorMessage: "503" });
  assert.equal(s.items[0].error, undefined);
  assert.match(s.items[0].retry, /Retrying \(1 of 3\)/);
  const ok = reduce(s, { type: "auto_retry_end", success: true, attempt: 2 });
  assert.match(ok.items[0].retry, /it worked/);
  const stopped = reduce(s, { type: "agent_settled", aborted: true });
  assert.equal(stopped.items[0].error, "503");
  assert.equal(stopped.items[0].retry, undefined);
});

test("a refused key (401): the error says to sign in again, and App shows the Sign In banner", () => {
  const msg = { role: "assistant", content: [], stopReason: "error", errorMessage: '401 {"detail":"Missing or invalid API key"}', timestamp: 1 };
  const [item] = itemsFromMessages([msg] as never) as { error?: string }[];
  assert.equal(item.error, KEY_ERROR);
  assert.equal(keyRejected("503 Service Unavailable"), false);
  assert.equal(explainError("401 Unauthorized"), KEY_ERROR);
});

test("networkFailed: connection errors and timeouts, not a 401 or a context error", () => {
  assert.equal(networkFailed("Connection error."), true);
  assert.equal(networkFailed("read ECONNRESET"), true);
  assert.equal(networkFailed("401 Invalid API key"), false);
  assert.equal(networkFailed("400 maximum context length is 262144 tokens"), false);
});

test("shouldRestart: the first stop restarts the agent; a second stop in 60 s does not", () => {
  assert.equal(shouldRestart(undefined, 1000), true);
  assert.equal(shouldRestart(1000, 1000 + RESTART_WINDOW_MS - 1), false);
  assert.equal(shouldRestart(1000, 1000 + RESTART_WINDOW_MS), true);
});

test("5 failed tries of one message show one error row, not one row for each try", () => {
  const fail = (s) => reduce(reduce(s, { type: "message_start", message: { role: "assistant", timestamp: 1 } }),
    { type: "message_end", message: { role: "assistant", content: [], stopReason: "error", errorMessage: "Connection error.", timestamp: 1 } });
  let s = reduce(initialState, { type: "agent_start" });
  for (let n = 1; n <= 5; n++) s = reduce(fail(s), { type: "auto_retry_start", attempt: n, maxAttempts: 5, delayMs: 0, errorMessage: "Connection error." });
  s = reduce(fail(s), { type: "auto_retry_end", success: false, attempt: 5 });
  s = reduce(s, { type: "agent_settled", aborted: false });
  const errors = s.items.filter((it) => it.kind === "assistant" && it.error);
  assert.equal(errors.length, 1);
  assert.equal(s.items.at(-1).error, "Connection error.");
});
