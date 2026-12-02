// http.ts (the http tool) and web.ts (the server tool). A local http server; no network.
// show_page opens a browser, so it has no test here.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { registerHttpTool } from "../src/catchat/http.ts";
import { registerWebTools } from "../src/catchat/web.ts";
import { fakeCtx, fakePi } from "./fake-pi.ts";

const textOf = (r: { content: { text: string }[] }) => r.content[0].text;

async function withServer(handler: Parameters<typeof createServer>[1], fn: (base: string) => Promise<void>) {
  const server = createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try { await fn(`http://127.0.0.1:${(server.address() as { port: number }).port}`); } finally { server.closeAllConnections(); server.close(); }
}

function httpTool() {
  const { pi, tools } = fakePi();
  registerHttpTool(pi);
  return (params: Record<string, unknown>) => tools.get("http").execute("id", params, undefined);
}

test("http: link-local addresses are blocked with no request", async () => {
  const http = httpTool();
  await assert.rejects(http({ url: "http://169.254.169.254/latest/meta-data/" }), /Blocked: .* link-local/);
  await assert.rejects(http({ url: "http://[fe80::1]/" }), /Blocked/);
  // The URL parser makes a number host a dotted address.
  await assert.rejects(http({ url: "http://2852039166/" }), /Blocked/);
});

test("http: HTML becomes plain text, raw keeps it", async () => {
  const html = "<html><head><title>T</title><style>p{}</style><script>x()</script></head><body><p>A &amp; B&nbsp;&lt;c&gt;</p><div>D</div></body></html>";
  await withServer((_req, res) => { res.writeHead(200, { "Content-Type": "text/html" }); res.end(html); }, async (base) => {
    const http = httpTool();
    const plain = textOf(await http({ url: `${base}/page` }));
    assert.match(plain, /^GET http:\/\/127\.0\.0\.1:\d+\/page\nStatus: 200 OK\nContent-Type: text\/html\n/);
    assert.match(plain, /A & B <c>/);
    assert.doesNotMatch(plain, /x\(\)|p\{\}|<p>/);
    const raw = textOf(await http({ url: `${base}/page`, raw: true }));
    assert.ok(raw.includes(html));
  });
});

test("http: the method, headers, and body go to the server; the result shows the status", async () => {
  let got = { method: "", header: "", body: "" };
  await withServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      got = { method: req.method ?? "", header: String(req.headers["x-test"]), body };
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end('{"ok":true}');
    });
  }, async (base) => {
    const r = await httpTool()({ url: `${base}/api`, method: "post", headers: { "X-Test": "1" }, body: '{"a":1}' });
    assert.deepEqual(got, { method: "POST", header: "1", body: '{"a":1}' });
    assert.match(textOf(r), /^POST .*\nStatus: 201 Created\nContent-Type: application\/json\n\n\{"ok":true\}/);
    assert.deepEqual(r.details, { status: 201 });
  });
});

test("http: a long body is cut, and the result says so", async () => {
  await withServer((_req, res) => { res.writeHead(200, { "Content-Type": "text/plain" }); res.end("x".repeat(60_000)); }, async (base) => {
    const text = textOf(await httpTool()({ url: base }));
    assert.match(text, /\[Body cut at 50000 characters\.\]$/);
    assert.equal(text.split("\n\n")[1].match(/x/g)?.length, 50_000);
  });
});

test("http: a redirect is followed, and the result shows the final URL", async () => {
  await withServer((req, res) => {
    if (req.url === "/old") { res.writeHead(302, { Location: "/new" }); return res.end(); }
    res.writeHead(200); res.end("here");
  }, async (base) => {
    const text = textOf(await httpTool()({ url: `${base}/old` }));
    assert.match(text, new RegExp(`^GET ${base}/new\\n`));
    assert.match(text, /Content-Type: unknown/);
  });
});

// ---- server tool ----

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function waitFor(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  return check();
}

test("server: start, list, logs, and stop a background command and its child process", { skip: process.platform === "win32" }, async () => {
  const { pi, tools, fire } = fakePi();
  registerWebTools(pi);
  const { ctx } = fakeCtx(process.cwd());
  const server = (params: Record<string, unknown>) => tools.get("server").execute("id", params, undefined, undefined, ctx);

  assert.equal(textOf(await server({ action: "list" })), "No servers.");
  await assert.rejects(server({ action: "start" }), /start needs a command/);
  await assert.rejects(server({ action: "logs", id: 999 }), /There is no server 999/);

  // A shell that starts a child node process, like npm run dev. The child prints its pid and a URL.
  const script = "console.log('pid ' + process.pid); console.log('Local: http://localhost:5173/'); console.error('warn'); setInterval(() => {}, 1000)";
  const started = textOf(await server({ action: "start", command: `"${process.execPath}" -e "${script}"; echo never` }));
  const id = Number(started.match(/^Server (\d+):/)?.[1]);
  assert.match(started, /State: running/);
  assert.match(started, /URLs in the output: http:\/\/localhost:5173\//);
  assert.match(started, /warn/);
  const pid = Number(started.match(/pid (\d+)/)?.[1]);
  assert.ok(alive(pid));

  assert.match(textOf(await server({ action: "list" })), new RegExp(`^${id}: running  `, "m"));
  const logs = textOf(await server({ action: "logs", id, lines: 1 }));
  assert.match(logs, /Last output:\nwarn$|Last output:\nLocal: http:\/\/localhost:5173\/$/);

  assert.match(textOf(await server({ action: "stop", id })), new RegExp(`^Server ${id} stopped`));
  assert.ok(await waitFor(() => !alive(pid)), "the child process stopped");
  assert.equal(textOf(await server({ action: "list" })), "No servers.");

  // At shutdown, CatChat CLI stops the servers that still run.
  const again = textOf(await server({ action: "start", command: `"${process.execPath}" -e "${script}"` }));
  const pid2 = Number(again.match(/pid (\d+)/)?.[1]);
  assert.ok(alive(pid2));
  await fire("session_shutdown", {}, ctx);
  assert.ok(await waitFor(() => !alive(pid2)), "shutdown stopped the server");
});

test("server: a command that ends shows its exit code", { skip: process.platform === "win32" }, async () => {
  const { pi, tools } = fakePi();
  registerWebTools(pi);
  const { ctx } = fakeCtx(process.cwd());
  const text = textOf(await tools.get("server").execute("id", { action: "start", command: "echo done; exit 3" }, undefined, undefined, ctx));
  assert.match(text, /State: stopped \(exit code 3\)/);
  assert.match(text, /Last output:\ndone/);
});
