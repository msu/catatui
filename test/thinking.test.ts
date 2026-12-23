// Qwen3.8-27B on MindRouter thinks on each request. With no thinking request, MindRouter sends the thinking in the answer
// text (live test, 2026-12-23). thinkingPayload asks for thinking, so the thinking comes apart. The fake server copies
// MindRouter; the stream goes through the real pi-ai client.
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, test } from "node:test";
import { complete } from "@earendil-works/pi-ai/compat";
import { thinkingPayload } from "../src/catchat/answer-room.ts";

const THINK = "The user said test. I should answer briefly.";
const ANSWER = "I am here. What can I do for you?";
let server: Server;
let baseUrl = "";
const chunk = (delta: Record<string, string>) => `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", choices: [{ index: 0, delta }] })}\n\n`;

before(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const p = JSON.parse(body);
      const split = p.reasoning_effort !== undefined || p.chat_template_kwargs?.enable_thinking === true;
      res.writeHead(200, { "content-type": "text/event-stream" });
      if (split) {
        res.write(chunk({ role: "assistant", reasoning_content: THINK }));
        res.write(chunk({ content: `\n\n${ANSWER}` }));
      } else {
        // MindRouter removes the </think> tag and keeps the thinking in the content.
        res.write(chunk({ role: "assistant", content: `${THINK}\n\n\n${ANSWER}` }));
      }
      res.write(`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
});
after(() => { server.closeAllConnections(); server.close(); });

async function ask(id: string, fix: boolean, reasoning?: "low") {
  const model = { id, name: id, api: "openai-completions", provider: "catchat", baseUrl, reasoning: true, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 8192, maxTokens: 1024, compat: { supportsDeveloperRole: false, maxTokensField: "max_tokens" } };
  const a = await complete(model as never, { messages: [{ role: "user", content: "test", timestamp: 0 }] }, {
    apiKey: "k", maxRetries: 0, reasoning,
    onPayload: fix ? (p: unknown) => thinkingPayload(p, id) : undefined,
  } as never);
  const text = a.content.filter((c) => c.type === "text").map((c) => (c as { text: string }).text).join("").trim();
  const thinking = a.content.filter((c) => c.type === "thinking").map((c) => (c as { thinking: string }).thinking).join("");
  return { text, thinking };
}

test("without the fix, thinking off: the thinking shows as answer text (the bug)", async () => {
  const r = await ask("qwen-dense-latest", false);
  assert.match(r.text, /The user said test/);
  assert.equal(r.thinking, "");
});

for (const id of ["qwen-dense-latest", "qwen-newest", "Qwen3.8-27B"]) {
  test(`${id}, thinking off: the thinking is a thinking block, the answer is only the answer`, async () => {
    const r = await ask(id, true);
    assert.equal(r.text, ANSWER);
    assert.equal(r.thinking, THINK);
  });
}

test("thinking on (reasoning_effort): no change, pi splits it", async () => {
  const r = await ask("qwen-dense-latest", true, "low");
  assert.equal(r.text, ANSWER);
  assert.equal(r.thinking, THINK);
});

test("thinkingPayload: only the always-thinking Qwen ids, only with thinking off", () => {
  assert.deepEqual(thinkingPayload({ model: "x" }, "qwen-dense-latest"), { model: "x", chat_template_kwargs: { enable_thinking: true } });
  assert.deepEqual(thinkingPayload({ chat_template_kwargs: { enable_thinking: false, a: 1 } }, "Qwen3.8-27B"), { chat_template_kwargs: { enable_thinking: true, a: 1 } });
  assert.equal(thinkingPayload({ reasoning_effort: "high" }, "qwen-dense-latest"), undefined);
  assert.equal(thinkingPayload({ chat_template_kwargs: { enable_thinking: true } }, "qwen-dense-latest"), undefined);
  // These do not think when thinking is off (live test), so no change.
  for (const id of ["qwen-moe-latest", "qwen4-35b-a3b", "gemma-moe-latest", "gpt-latest"]) assert.equal(thinkingPayload({}, id), undefined);
  assert.equal(thinkingPayload(undefined, "qwen-dense-latest"), undefined);
});
