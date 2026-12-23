// Network failures (src/md/plans/network-hardening.md). A fake CatChat server drops the connection, stops a stream,
// or answers 503. The errors come from the real pi-ai client, so a pi update that changes the error text fails here.
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, test } from "node:test";
import { complete, isRetryableAssistantError } from "@earendil-works/pi-ai/compat";
import { SettingsManager } from "@earendil-works/pi-coding-agent";
import { catchatSettings, IDLE_TIMEOUT_MS, MAX_RETRIES } from "../bin/settings.js";
import { endText, NETWORK_TEXT, networkFailed } from "../src/catchat/answer-room.ts";
import { networkFailed as desktopNetworkFailed } from "../desktop/src/chat.ts";
// pi's HTTP dispatcher: the idle timeout (httpIdleTimeoutMs) is its bodyTimeout. pi does not export it.
import { configureHttpDispatcher } from "../node_modules/@earendil-works/pi-coding-agent/dist/core/http-dispatcher.js";

type Mode = "503" | "drop" | "middrop" | "stall";
let mode: Mode = "503";
let server: Server;
let baseUrl = "";
const chunk = (content: string) => `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content } }] })}\n\n`;

before(async () => {
  configureHttpDispatcher(500);
  server = createServer((req, res) => {
    req.resume();
    if (mode === "503") { res.writeHead(503, { "content-type": "application/json" }); return res.end('{"detail":"No healthy backends"}'); }
    if (mode === "drop") return req.socket.destroy();
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(chunk("Hel"));
    if (mode === "middrop") setTimeout(() => res.socket?.destroy(), 50);
    // stall: no more data, so the idle timeout ends the stream.
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
});
after(() => { server.closeAllConnections(); server.close(); configureHttpDispatcher(); });

async function ask(m: Mode) {
  mode = m;
  const model = { id: "m", name: "m", api: "openai-completions", provider: "catchat", baseUrl, reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 8192, maxTokens: 1024 };
  return complete(model as never, { messages: [{ role: "user", content: "hi", timestamp: 0 }] }, { apiKey: "k", maxRetries: 0 });
}

for (const m of ["drop", "middrop", "stall"] as const) {
  test(`no connection (${m}): pi retries it, and after the retries CLI and Desktop say to check the network`, async () => {
    const a = await ask(m);
    assert.equal(a.stopReason, "error");
    assert.equal(isRetryableAssistantError(a), true, a.errorMessage);
    assert.equal(networkFailed(a.errorMessage), true, a.errorMessage);
    assert.equal(desktopNetworkFailed(a.errorMessage), true, a.errorMessage);
    assert.equal(endText(a), NETWORK_TEXT);
  });
}

test("503: pi retries it; it is not a network error (Desktop says the server is busy)", async () => {
  const a = await ask("503");
  assert.equal(isRetryableAssistantError(a), true);
  assert.equal(networkFailed(a.errorMessage), false);
});

test("pi reads the CatChat settings: 5 retries and the 90 s idle timeout", () => {
  const s = SettingsManager.inMemory(catchatSettings({}, "1") as never);
  assert.equal(s.getRetrySettings().maxRetries, MAX_RETRIES);
  assert.equal(s.getHttpIdleTimeoutMs(), IDLE_TIMEOUT_MS);
});
