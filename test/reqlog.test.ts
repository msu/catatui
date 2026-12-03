import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { countChunk, newRecord, sampleChunk } from "../src/catchat/reqlog.ts";
import { errorKind, requestLine, timing } from "../src/catchat/diag.ts";
import { switchLimit } from "../src/catchat/idle-compact.ts";
import { fetchModels } from "../src/catchat/models.ts";
import { MAX_CONTEXT_WINDOW, MAX_OUTPUT_TOKENS } from "../src/catchat/config.ts";
import { capContent, TOOL_OUTPUT_CHARS } from "../src/catchat/outputcap.ts";

test("newRecord reads the payload, with no message text", () => {
  const r = newRecord({ model: "Qwen3.8-27B", max_tokens: 32768, messages: [{ role: "user", content: "secret" }] });
  assert.equal(r.model, "Qwen3.8-27B");
  assert.equal(r.maxTokens, 32768);
  assert.equal(r.messages, 1);
  assert.ok(!JSON.stringify(r).includes("secret"));
});

test("countChunk counts the raw fields, finish reason, and usage", () => {
  const r = newRecord({});
  countChunk(r, { choices: [{ delta: { role: "assistant", reasoning_content: "The" } }] }, 100);
  countChunk(r, { choices: [{ delta: { reasoning: "abcd" } }] }, 200);
  countChunk(r, { choices: [{ delta: { content: "OK", tool_calls: [{}] }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } }, 300);
  assert.deepEqual(r.fields, { reasoning_content: 3, reasoning: 4, content: 2 });
  assert.equal(r.chunks, 3);
  assert.equal(r.firstChunkMs, 100);
  assert.equal(r.firstThinkingMs, 100);
  assert.equal(r.firstTextMs, 300);
  assert.equal(r.toolCallDeltas, 1);
  assert.equal(r.finish, "stop");
  assert.equal(r.promptTokens, 10);
});

test("the model max output and the context window are limited", async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = (async (url: string) => ({
    ok: true,
    json: async () => (String(url).endsWith("/v1/models")
      ? { data: [{ id: "Qwen3.8-27B" }] }
      : { data: [{ model_name: "Qwen3.8-27B", model_info: { max_input_tokens: 1048576, max_output_tokens: 1048576 } }] }),
  })) as unknown as typeof fetch;
  try {
    const [m] = await fetchModels("k", new AbortController().signal);
    assert.equal(m.maxTokens, MAX_OUTPUT_TOKENS);
    assert.equal(m.contextWindow, MAX_CONTEXT_WINDOW);
  } finally {
    globalThis.fetch = orig;
  }
});

test("switchLimit leaves room for an answer", () => {
  assert.equal(switchLimit(262144), 196608);
});

test("sampleChunk keeps the first 20 and the last 20 chunks", () => {
  const sample = { id: "a", t: "", first: [] as string[], last: [] as string[], dropped: 0 };
  for (let i = 0; i < 100; i++) sampleChunk(sample, { i }, i);
  assert.equal(sample.first.length, 20);
  assert.equal(sample.last.length, 20);
  assert.equal(sample.dropped, 60);
  assert.match(sample.first[0], /^\+0ms \{"i":0\}$/);
  assert.match(sample.last[19], /"i":99/);
});

test("errorKind gives a short code with no error text", () => {
  assert.equal(errorKind("400 litellm.ContextWindowExceededError: This model's maximum context length is 262144"), "context_window");
  assert.equal(errorKind("max_tokens=878590 cannot be greater than"), "max_tokens");
  assert.equal(errorKind(undefined, 503), "http_503");
  assert.equal(errorKind(undefined, 200), undefined);
  assert.equal(errorKind("Something"), "other");
});

test("timing has no text fields, and requestLine has the id", () => {
  const r = { ...newRecord({ model: "m" }, "abc123"), error: "secret error text", errorKind: "other" };
  const t = timing(r);
  assert.ok(!JSON.stringify(t).includes("secret"));
  assert.equal(t.errorKind, "other");
  assert.match(requestLine(r), /id=abc123/);
});

test("capContent keeps a small result, and cuts a large one with a note", () => {
  assert.equal(capContent([{ type: "text", text: "short" }]), undefined);
  const big = "a".repeat(30_000) + "END";
  const out = capContent([{ type: "text", text: big }, { type: "image", data: "x" } as { type: string; text?: string }])!;
  assert.equal(out.length, 2);
  assert.ok(out[0].text!.length < TOOL_OUTPUT_CHARS + 400);
  assert.match(out[0].text!, /CatChat CLI cut this output: it has 30003 characters/);
  assert.ok(out[0].text!.endsWith("END"));
  assert.equal(out[1].type, "image");
});
