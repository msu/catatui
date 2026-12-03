import assert from "node:assert/strict";
import { test } from "node:test";
import { lengthStopText, MIN_ANSWER_TOKENS, raiseMaxTokens } from "../src/catatui/answer-room.ts";
import { capContent, MIN_OUTPUT_CHARS, STEP_OUTPUT_CHARS, stepLimit, TOOL_OUTPUT_CHARS } from "../src/catatui/outputcap.ts";
import { DEFAULT_CONTEXT_WINDOW } from "../src/catatui/config.ts";
import { requestLine } from "../src/catatui/diag.ts";
import { newRecord } from "../src/catatui/reqlog.ts";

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

test("stepLimit: 40k characters for all results of a step, at least 2k for each", () => {
  assert.equal(stepLimit(0), TOOL_OUTPUT_CHARS);
  assert.equal(stepLimit(30_000), STEP_OUTPUT_CHARS - 30_000);
  assert.equal(stepLimit(STEP_OUTPUT_CHARS), MIN_OUTPUT_CHARS);
  const out = capContent([{ type: "text", text: "1,2,3\n".repeat(5_000) }], stepLimit(38_000))!;
  assert.ok(out[0].text!.length < MIN_OUTPUT_CHARS + 400);
  assert.match(out[0].text!, /the limit is 2000, because the other tool results of this step are large/);
});

test("the default context window is 65536, and the log line has the window", () => {
  assert.equal(DEFAULT_CONTEXT_WINDOW, 65536);
  const r = newRecord({ model: "Qwen3.8-27B", max_tokens: 8192 }, "abc");
  r.contextWindow = 65536;
  assert.match(requestLine(r), /window=65536/);
});
