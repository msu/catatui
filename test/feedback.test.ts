// Tests for the feedback client (feedback.ts) and /feedback (feedback-command.ts). No real feedback server: a local http server.

import assert from "node:assert/strict";
import { mkdtempSync, realpathSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// A temp agent folder, so the tests never read the real ~/.catchat.
process.env.PI_CODING_AGENT_DIR = realpathSync(mkdtempSync(join(tmpdir(), "catchat-feedback-")));
const { buildReport, cleanTrace, conversationText, LIMITS, netId, sendReport } = await import("../src/catchat/feedback.ts");
const { registerFeedback } = await import("../src/catchat/feedback-command.ts");
const { fakeCtx, fakePi } = await import("./fake-pi.ts");

const cred = (user?: string) => ({ type: "oauth" as const, access: "k", refresh: "", expires: 0, user });

test("buildReport: version and os, opt-in fields only when given, and the limits", () => {
  const r = buildReport({ app: "catchat-cli", kind: "feedback", text: "  hi  " });
  assert.equal(r.v, 1);
  assert.equal(r.text, "hi");
  assert.match(r.version, /^\d+\.\d+\.\d+/);
  assert.match(r.os, /^\S+ \S+ \S+$/);
  assert.deepEqual(Object.keys(r).sort(), ["app", "kind", "os", "text", "v", "version"]);
  const full = buildReport({ app: "catchat-desktop", kind: "thumbs-down", text: "x", conversation: "c", contact: "a1b2", screenshot: "iVBORw0KGgo=", model: "m" });
  assert.equal(full.contact, "a1b2");
  assert.equal(full.model, "m");
  assert.throws(() => buildReport({ app: "catchat-cli", kind: "feedback", text: " " }), /empty/);
  assert.throws(() => buildReport({ app: "catchat-cli", kind: "feedback", text: "x".repeat(LIMITS.text + 1) }), /more than 5000/);
  assert.throws(() => buildReport({ app: "catchat-cli", kind: "feedback", text: "x", conversation: "x".repeat(LIMITS.conversation + 1) }), /larger than 1 MB/);
  assert.throws(() => buildReport({ app: "catchat-cli", kind: "feedback", text: "x", contact: "no spaces" }), /NetID/);
  const big = Buffer.alloc(LIMITS.screenshot + 1).toString("base64");
  assert.throws(() => buildReport({ app: "catchat-cli", kind: "feedback", text: "x", screenshot: big }), /4 MB/);
});

test("netId: the part before the first _, or undefined", () => {
  assert.equal(netId(cred("a12b345_catchat_key")), "a12b345");
  assert.equal(netId(cred("a12b345")), "a12b345");
  assert.equal(netId({ ...cred("j_doe"), signInMethod: "link" }), "j_doe");
  assert.equal(netId(cred(undefined)), undefined);
  assert.equal(netId(cred("_x")), undefined);
  assert.equal(netId(cred("bad name_x")), undefined);
  assert.equal(netId(undefined), undefined);
  // No sign-in in the temp folder.
  assert.equal(netId(), undefined);
});

test("conversationText: text and tool calls, no thinking and no tool results; clipped at 1 MB from the start", () => {
  const md = conversationText([
    { role: "user", content: "Fix main.py" },
    { role: "assistant", content: [{ type: "thinking", thinking: "SECRET THOUGHT" }, { type: "text", text: "I read it." }, { type: "toolCall", id: "1", name: "read", arguments: { path: "main.py" } }] },
    { role: "toolResult", content: [{ type: "text", text: "TOOL OUTPUT" }] },
    { role: "user", content: [{ type: "text", text: "thanks" }, { type: "image", data: "x", mimeType: "image/png" }] },
  ]);
  assert.match(md, /^## Student\n\nFix main.py\n\n## Assistant\n\nI read it.\n\nTool call: `read`\n\n```json\n\{\n  "path": "main.py"\n\}\n```/);
  assert.match(md, /## Student\n\nthanks\n\n\[image\]$/);
  assert.doesNotMatch(md, /SECRET THOUGHT|TOOL OUTPUT/);
  assert.equal(conversationText([]), "");

  const long = conversationText([{ role: "user", content: "OLD" + "\u00e9".repeat(LIMITS.conversation) }, { role: "assistant", content: [{ type: "text", text: "NEWEST" }] }]);
  assert.ok(Buffer.byteLength(long) <= LIMITS.conversation);
  assert.match(long, /^\[\.\.\. the start of the conversation is removed/);
  assert.match(long, /NEWEST$/);
  assert.doesNotMatch(long, /OLD/);
});

async function server(reply: (req: IncomingMessage, body: string, res: ServerResponse) => void) {
  const s = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d)).on("end", () => reply(req, body, res));
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address() as { port: number };
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise((r) => s.close(r)) };
}

test("sendReport: POST /v1/report gives the id; errors say what failed and the fix", async () => {
  const seen: { method?: string; url?: string; body?: string }[] = [];
  let status = 200;
  const s = await server((req, body, res) => {
    seen.push({ method: req.method, url: req.url, body });
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(status === 200 ? { id: "abc" } : { error: "text must be a string" }));
  });
  try {
    const report = buildReport({ app: "catchat-cli", kind: "feedback", text: "hello" });
    assert.deepEqual(await sendReport(report, `${s.url}/`), { id: "abc" });
    assert.equal(seen[0].method, "POST");
    assert.equal(seen[0].url, "/v1/report");
    assert.equal(JSON.parse(seen[0].body!).text, "hello");
    for (const [code, re] of [[429, /too many reports/], [413, /too large .*Do not attach/], [400, /refused the report \(text must be a string\)/], [500, /status 500/]] as const) {
      status = code;
      const r = await sendReport(report, s.url);
      assert.ok("error" in r);
      assert.match(r.error, /^The feedback did not send: /);
      assert.match(r.error, re);
    }
  } finally {
    await s.close();
  }
  const down = await sendReport(buildReport({ app: "catchat-cli", kind: "feedback", text: "x" }), s.url);
  assert.ok("error" in down);
  assert.match(down.error, /cannot connect to the feedback server\. Check your internet connection/);
});

function run(answers: (string | undefined)[], opts: { conv?: string; netid?: string; hasUI?: boolean } = {}) {
  const sent: any[] = [];
  const { pi, commands, fire } = fakePi();
  registerFeedback(pi, { send: async (r) => (sent.push(r), { id: "r-1" }), conversation: () => opts.conv ?? "", netId: () => opts.netid });
  const f = fakeCtx("/tmp", { answers, hasUI: opts.hasUI });
  return { go: () => commands.get("feedback").handler("", f.ctx), fire: (name: string, ev: any) => fire(name, ev, f.ctx), sent, ...f };
}

test("/feedback: asks each question, and sends only what the student allows", async () => {
  const yes = run(["It is slow.", "Yes, attach it", "Yes, send my NetID"], { conv: "## Student\n\nhi", netid: "a1b2" });
  await yes.go();
  assert.equal(yes.sent.length, 1);
  assert.equal(yes.sent[0].text, "It is slow.");
  assert.equal(yes.sent[0].conversation, "## Student\n\nhi");
  assert.equal(yes.sent[0].contact, "a1b2");
  assert.match(yes.asked[0].title, /^Attach this conversation\? \(\d+ bytes\)\n\n  ## Student/);
  assert.match(yes.asked[1].title, /sends your NetID: a1b2/);
  assert.match(yes.notices.at(-1)!.text, /Thank you\. Report r-1 sent\./);

  const no = run(["It is slow.", "No", "No"], { conv: "c", netid: "a1b2" });
  await no.go();
  assert.equal(no.sent[0].conversation, undefined);
  assert.equal(no.sent[0].contact, undefined);

  // No NetID: no contact question. No conversation: no attach question.
  const none = run(["ok"]);
  await none.go();
  assert.equal(none.asked.length, 0);
  assert.equal(none.sent.length, 1);
});

test("/feedback: empty text, Escape, or no UI sends nothing", async () => {
  for (const r of [run([""]), run([undefined]), run(["x", undefined], { conv: "c" }), run(["x", "No", undefined], { conv: "c", netid: "a" }), run(["x"], { hasUI: false })]) {
    await r.go();
    assert.equal(r.sent.length, 0);
  }
});

test("cleanTrace: the home folder becomes ~, also in JSON Windows paths; clipped at 64 KB", () => {
  assert.equal(cleanTrace("at /Users/ann/p/a.js:1 and /Users/ann/q", "/Users/ann"), "at ~/p/a.js:1 and ~/q");
  assert.equal(cleanTrace('{"path":"C:\\\\Users\\\\ann\\\\x"} C:\\Users\\ann\\y', "C:\\Users\\ann"), '{"path":"~\\\\x"} ~\\y');
  const big = cleanTrace("E: boom\n" + "x".repeat(LIMITS.error * 2), "/nohome");
  assert.ok(Buffer.byteLength(big) <= LIMITS.error);
  assert.match(big, /^E: boom\n/);
  assert.match(big, /the rest is removed, because the error is larger than 64 KB/);
});

test("buildReport: kind error needs the error; its text can be empty", () => {
  const r = buildReport({ app: "catchat-cli", kind: "error", text: "", error: "E: boom" });
  assert.equal(r.kind, "error");
  assert.equal(r.text, "");
  assert.equal(r.error, "E: boom");
  assert.throws(() => buildReport({ app: "catchat-cli", kind: "error", text: "x" }), /has no error/);
  assert.throws(() => buildReport({ app: "catchat-cli", kind: "error", text: "", error: "x".repeat(LIMITS.error + 1) }), /64 KB/);
  assert.throws(() => buildReport({ app: "catchat-cli", kind: "feedback", text: "", error: "E" }), /empty/);
});

test("/feedback: the last model error is the first question; attached, it makes an error report", async () => {
  const r = run(["Yes, attach it", "", "No"], { conv: "c" });
  await r.fire("message_end", { message: { role: "assistant", stopReason: "error", errorMessage: "429 rate limit", provider: "catchat", model: "m1" } });
  // A good answer does not replace the error.
  await r.fire("message_end", { message: { role: "assistant", stopReason: "stop" } });
  await r.go();
  assert.match(r.asked[0].title, /^Attach the last error \(429 rate limit\)\?\n\n  Model error from catchat\/m1/);
  assert.match(r.asked[1].title, /^Attach this conversation/);
  assert.equal(r.sent.length, 1);
  assert.equal(r.sent[0].kind, "error");
  assert.equal(r.sent[0].text, "");
  assert.match(r.sent[0].error, /429 rate limit/);
  // After the send, the error is gone: the next /feedback does not ask about it.
  await r.go();
  assert.ok(r.asked.slice(2).every((q) => !q.title.startsWith("Attach the last error")));
});

test("/feedback: No to the error makes a normal report, and empty text then sends nothing", async () => {
  const no = run(["No", "It is slow."]);
  await no.fire("session_compact_failed", { reason: "threshold", aborted: false, errorMessage: "overflow" });
  await no.go();
  assert.match(no.asked[0].title, /Compaction failed \(threshold\)/);
  assert.equal(no.sent[0].kind, "feedback");
  assert.equal(no.sent[0].error, undefined);

  const empty = run(["No", ""]);
  await empty.fire("message_end", { message: { role: "assistant", stopReason: "error", errorMessage: "boom" } });
  await empty.go();
  assert.equal(empty.sent.length, 0);
  // An aborted compaction is not an error.
  const aborted = run(["ok"]);
  await aborted.fire("session_compact_failed", { reason: "manual", aborted: true });
  await aborted.go();
  assert.equal(aborted.asked.length, 0);
});

test("/feedback: a failed send asks Send again, with the same report; Cancel stops", async () => {
  const sent: any[] = [];
  const { pi, commands } = fakePi();
  registerFeedback(pi, { send: async (r) => (sent.push(r), sent.length === 1 ? { error: "CatChat Desktop cannot connect to the feedback server." } : { id: "r-2" }), conversation: () => "", netId: () => undefined });
  const f = fakeCtx("/tmp", { answers: ["It is slow.", "Send again"] });
  await commands.get("feedback").handler("", f.ctx);
  assert.equal(sent.length, 2);
  assert.equal(sent[1], sent[0]);
  assert.match(f.asked[0].title, /not sent: .*cannot connect.*\nSend it again\?/);
  assert.match(f.notices.at(-1)!.text, /Report r-2 sent/);

  const down = fakePi();
  let n = 0;
  registerFeedback(down.pi, { send: async () => (n++, { error: "down" }), conversation: () => "", netId: () => undefined });
  const g = fakeCtx("/tmp", { answers: ["x", "Cancel"] });
  await down.commands.get("feedback").handler("", g.ctx);
  assert.equal(n, 1);
  assert.match(g.notices.at(-1)!.text, /No feedback sent/);
});
