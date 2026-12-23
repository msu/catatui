// web.ts: the server tool. The http tool tests are in http.test.ts.
// show_page opens a browser, so it has no test here.

import assert from "node:assert/strict";
import { test } from "node:test";
import { registerWebTools } from "../src/catchat/web.ts";
import { fakeCtx, fakePi } from "./fake-pi.ts";

const textOf = (r: { content: { text: string }[] }) => r.content[0].text;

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
