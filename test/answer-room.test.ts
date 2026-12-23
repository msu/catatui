import assert from "node:assert/strict";
import { test } from "node:test";
import { lengthStopText, MIN_ANSWER_TOKENS, raiseMaxTokens } from "../src/catchat/answer-room.ts";
import { capContent, MIN_OUTPUT_CHARS, STEP_OUTPUT_CHARS, stepLimit, TOOL_OUTPUT_CHARS } from "../src/catchat/outputcap.ts";
import { DEFAULT_CONTEXT_WINDOW } from "../src/catchat/config.ts";
import { requestLine } from "../src/catchat/diag.ts";
import { newRecord } from "../src/catchat/reqlog.ts";

test("raiseMaxTokens raises max_tokens=1 to the minimum, and keeps a large value", () => {
  assert.deepEqual(raiseMaxTokens({ model: "m", max_tokens: 1 }, 8192), { model: "m", max_tokens: MIN_ANSWER_TOKENS });
  assert.equal(raiseMaxTokens({ max_tokens: 4575 }, 8192), undefined);
  assert.deepEqual(raiseMaxTokens({ max_completion_tokens: 3 }, 8192), { max_completion_tokens: MIN_ANSWER_TOKENS });
  // A model with a small max output: not more than its max.
  assert.deepEqual(raiseMaxTokens({ max_tokens: 1 }, 512), { max_tokens: 512 });
  assert.equal(raiseMaxTokens({ messages: [] }, 8192), undefined);
  assert.equal(raiseMaxTokens(undefined, 8192), undefined);
});

test("lengthStopText: no room, or a long answer", () => {
  assert.match(lengthStopText(1), /too full/);
  assert.match(lengthStopText(undefined), /too full/);
  assert.match(lengthStopText(8192), /Continue/);
});

test("stepLimit: 40k characters for all results of a step, then a note only", () => {
  assert.equal(stepLimit(0), TOOL_OUTPUT_CHARS);
  assert.equal(stepLimit(30_000), STEP_OUTPUT_CHARS - 30_000);
  assert.equal(stepLimit(STEP_OUTPUT_CHARS - MIN_OUTPUT_CHARS), MIN_OUTPUT_CHARS);
  assert.equal(stepLimit(38_500), 0);
  const cut = capContent([{ type: "text", text: "1,2,3\n".repeat(5_000) }], stepLimit(36_000))!;
  assert.match(cut[0].text!, /the limit is 4000, because the other tool results of this step are large/);
  const note = capContent([{ type: "text", text: "1,2,3\n".repeat(5_000) }], stepLimit(39_000))!;
  assert.ok(note[0].text!.length < 400);
  assert.match(note[0].text!, /left out this output \(30000 characters\)/);
  // 51 parallel reads of 30000 characters: at most 40000 plus a short note for each of the others.
  let used = 0;
  for (let i = 0; i < 51; i++) {
    const out = capContent([{ type: "text", text: "x".repeat(30_000) }], stepLimit(used))!;
    used += out[0].text!.length;
  }
  assert.ok(used < STEP_OUTPUT_CHARS + 51 * 400, String(used));
});

test("endText: errors for a length stop and for a thinking-only answer", async () => {
  const { endText, NO_ANSWER_TEXT } = await import("../src/catchat/answer-room.ts");
  assert.match(endText({ stopReason: "length", usage: { output: 1 } })!, /too full/);
  assert.equal(endText({ stopReason: "stop", content: [{ type: "thinking" }] }), NO_ANSWER_TEXT);
  assert.equal(endText({ stopReason: "stop", content: [{ type: "text", text: "  " }] }), NO_ANSWER_TEXT);
  assert.equal(endText({ stopReason: "stop", content: [{ type: "thinking" }, { type: "text", text: "Hi" }] }), undefined);
  assert.equal(endText({ stopReason: "toolUse", content: [{ type: "toolCall" }] }), undefined);
  assert.equal(endText({ stopReason: "error" }), undefined);
  assert.equal(endText(undefined), undefined);
});

test("the default context window is 65536, and the log line has the window", () => {
  assert.equal(DEFAULT_CONTEXT_WINDOW, 65536);
  const r = newRecord({ model: "Qwen3.8-27B", max_tokens: 8192 }, "abc");
  r.contextWindow = 65536;
  assert.match(requestLine(r), /window=65536/);
});

test("mergeInfo uses the smallest limit of all entries of a model", async () => {
  const { mergeInfo } = await import("../src/catchat/models.ts");
  const m = mergeInfo([
    { model_name: "gemma4-31B-it", model_info: {} },
    { model_name: "gemma4-31B-it", model_info: { max_input_tokens: 245760, max_tokens: 32768, max_output_tokens: 262144 } },
    { model_name: "gemma4-31B-it", model_info: { max_input_tokens: 262144, max_tokens: 262144, max_output_tokens: 262144, supports_vision: true } },
    { model_name: "x", model_info: { max_input_tokens: null } },
  ]);
  assert.deepEqual(m.get("gemma4-31B-it"), { max_input_tokens: 245760, max_tokens: 32768, max_output_tokens: 262144, supports_vision: true });
  assert.deepEqual(m.get("x"), {});
});

test("fetchModels reads /v2/model/info when /v1 has no limits", async () => {
  const { fetchModels } = await import("../src/catchat/models.ts");
  const orig = globalThis.fetch;
  globalThis.fetch = (async (url: string) => ({
    ok: true,
    json: async () => (String(url).endsWith("/v1/models") ? { data: [{ id: "Qwen3.8-27B" }, { id: "nolimits" }] }
      : String(url).endsWith("/v2/model/info") ? { data: [{ model_name: "Qwen3.8-27B", model_info: { max_input_tokens: 70000, max_output_tokens: 16384 } }] }
      : { data: [{ model_name: "Qwen3.8-27B", model_info: {} }] }),
  })) as unknown as typeof fetch;
  try {
    const [q, n] = await fetchModels("k", new AbortController().signal);
    assert.equal(q.contextWindow, 70000);
    assert.equal(q.maxTokens, 16384);
    assert.equal(n.contextWindow, DEFAULT_CONTEXT_WINDOW);
  } finally {
    globalThis.fetch = orig;
  }
});

test("fetchModels (MindRouter): limits and features from /v1/models, aliases, no /model/info, embeddings hidden", async () => {
  const { fetchModels } = await import("../src/catchat/models.ts");
  const orig = globalThis.fetch;
  const urls: string[] = [];
  // The shape of the MindRouter docs (v2.9.117) and the test server's model catalog (2026-12-14).
  const caps = (tools: boolean, thinking = false, embeddings = false) => ({ multimodal: false, embeddings, structured_output: true, thinking, tools });
  const data = [
    { id: "Qwen3.8-27B", context_length: 1000000, capabilities: { ...caps(true, true), multimodal: true } },
    { id: "codegemma:7b", context_length: 8192, capabilities: caps(false) },
    { id: "gpt-oss:120b", context_length: 32768, capabilities: caps(true, true) },
    { id: "qwen3-embedding:8b", context_length: 32768, capabilities: caps(true, false, true) },
    { id: "qwen-newest", context_length: 1000000, capabilities: caps(true, true), is_alias: true, alias_target: "Qwen3.8-27B" },
  ];
  globalThis.fetch = (async (url: string) => { urls.push(String(url)); return { ok: true, json: async () => ({ object: "list", data }) }; }) as unknown as typeof fetch;
  try {
    const models = await fetchModels("k", new AbortController().signal);
    assert.deepEqual(urls.map((u) => new URL(u).pathname), ["/v1/models"]);
    assert.deepEqual(models.map((m) => m.id), ["Qwen3.8-27B", "gpt-oss:120b", "qwen-newest", "codegemma:7b"]);
    const [q, g, alias, cg] = models;
    assert.equal(q.contextWindow, 80_000);
    assert.equal(q.maxTokens, 32768);
    assert.deepEqual(q.input, ["text", "image"]);
    assert.equal(g.contextWindow, 32768);
    assert.equal(g.maxTokens, 16384);
    assert.equal(g.reasoning, true);
    assert.match(alias.name ?? "", /^Now Qwen3\.8-27B\. Alibaba/);
    assert.equal(cg.reasoning, false);
    assert.match(cg.name ?? "", /No tools/);
  } finally {
    globalThis.fetch = orig;
  }
});

test("pickModelId: the first choice that CatChat has, else the first choice", async () => {
  const { pickModelId, MAIN_MODELS, FAST_MODELS } = await import("../src/catchat/config.ts");
  assert.equal(pickModelId(["Qwen3.8-27B", "qwen-newest"], MAIN_MODELS), "qwen-newest");
  // The live MindRouter list (2026-12-23): -latest aliases.
  const live = ["Qwen3.8-27B", "gemma4-26b-a4b", "gpt-oss:20b", "qwen-dense-latest", "gemma-moe-latest", "gpt-latest"];
  assert.equal(pickModelId(live, MAIN_MODELS), "qwen-dense-latest");
  assert.equal(pickModelId(live, FAST_MODELS), "gemma-moe-latest");
  assert.equal(pickModelId(["Qwen3.8-27B", "gemma4-26b-a4b"], MAIN_MODELS), "Qwen3.8-27B");
  assert.equal(pickModelId(["Qwen3.8-27B", "gemma4-26b-a4b"], FAST_MODELS), "gemma4-26b-a4b");
  assert.equal(pickModelId([], FAST_MODELS), "gemma-newest");
});

test("endText: a refused key (401, LiteLLM or MindRouter) tells the student to sign in again", async () => {
  const { endText, KEY_TEXT } = await import("../src/catchat/answer-room.ts");
  assert.equal(endText({ stopReason: "error", errorMessage: '401 {"detail":"Invalid API key"}' }), KEY_TEXT);
  assert.equal(endText({ stopReason: "error", errorMessage: "401 Authentication Error, Invalid proxy server token passed." }), KEY_TEXT);
  assert.equal(endText({ stopReason: "error", errorMessage: "503 No healthy backends available for this model" }), undefined);
});

test("endText: no connection after the retries says to check the network and the VPN; a 503 does not", async () => {
  const { endText, NETWORK_TEXT } = await import("../src/catchat/answer-room.ts");
  for (const e of ["Connection error.", "fetch failed", "getaddrinfo ENOTFOUND catchat-api.msu.montana.edu", "Request timed out.", "terminated", "Body Timeout Error"]) {
    assert.equal(endText({ stopReason: "error", errorMessage: e }), NETWORK_TEXT, e);
  }
  assert.equal(endText({ stopReason: "error", errorMessage: "503 Service Unavailable" }), undefined);
});

test("agent_settled: a network error in RPC mode (Desktop) adds no notice and no editor text, so Try Again stays on the last item", async () => {
  const { registerAnswerRoom, NETWORK_TEXT, NO_ANSWER_TEXT } = await import("../src/catchat/answer-room.ts");
  const { fakeCtx, fakePi } = await import("./fake-pi.ts");
  for (const mode of ["rpc", "tui"]) {
    const { pi, fire } = fakePi();
    registerAnswerRoom(pi);
    const f = fakeCtx("/tmp", { mode });
    let editor = "";
    Object.assign(f.ctx.ui, { getEditorText: () => editor, setEditorText: (t: string) => { editor = t; } });
    const settle = async (message: object) => {
      await fire("agent_start", {}, f.ctx);
      await fire("message_end", { message: { role: "assistant", ...message } }, f.ctx);
      await fire("agent_settled", { aborted: false }, f.ctx);
    };
    await settle({ stopReason: "error", errorMessage: "Connection error." });
    assert.deepEqual(f.notices.map((n) => n.text), mode === "rpc" ? [] : [NETWORK_TEXT], mode);
    assert.equal(editor === "", mode === "rpc", mode);
    // Other end texts still show in RPC mode.
    await settle({ stopReason: "stop", content: [] });
    assert.equal(f.notices.at(-1)?.text, NO_ANSWER_TEXT);
  }
});
