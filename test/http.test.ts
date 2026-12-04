// http.ts: the http tool. A local http server; no network. A blocked URL gets no request.

import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import { test } from "node:test";
import { isLinkLocal, registerHttpTool } from "../src/catchat/http.ts";
import { fakePi } from "./fake-pi.ts";

const textOf = (r: { content: { text: string }[] }) => r.content[0].text;

type Seen = { method: string; url: string; body: string; auth?: string };

// A server that answers with reply(), and keeps each request in seen.
async function withServer(reply: (req: IncomingMessage, base: string) => { status: number; headers?: Record<string, string>; body?: string }, fn: (base: string, seen: Seen[]) => Promise<void>) {
  const seen: Seen[] = [];
  let base = "";
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      seen.push({ method: req.method ?? "", url: req.url ?? "", body, auth: req.headers.authorization });
      const r = reply(req, base);
      res.writeHead(r.status, r.headers);
      res.end(r.body ?? "");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try { await fn(base, seen); } finally { server.closeAllConnections(); server.close(); }
}

function httpTool() {
  const { pi, tools } = fakePi();
  registerHttpTool(pi);
  return (params: Record<string, unknown>) => tools.get("http").execute("id", params, undefined);
}

test("isLinkLocal: IPv4, IPv6, and IPv4 in IPv6", () => {
  const host = (u: string) => new URL(u).hostname;
  for (const u of [
    "http://169.254.169.254/", "http://169.254.0.1/", "http://2852039166/", "http://0251.0376.0251.0376/", "http://169.254.169.254./",
    "http://[fe80::1]/", "http://[FE80::1%25en0]/", "http://[febf::1]/",
    "http://[::ffff:169.254.169.254]/", "http://[::ffff:a9fe:a9fe]/", "http://[0:0:0:0:0:ffff:a9fe:1]/", "http://[::169.254.169.254]/",
  ]) {
    let h: string;
    try { h = host(u); } catch { continue; } // A URL that the parser refuses cannot be fetched either.
    assert.equal(isLinkLocal(h), true, `${u} (${h})`);
  }
  for (const u of ["http://127.0.0.1/", "http://169.255.0.1/", "http://example.com/", "http://[::1]/", "http://[fec0::1]/", "http://[::ffff:127.0.0.1]/", "http://[::ffff:a9ff:1]/", "http://169.254.example.com/"]) {
    assert.equal(isLinkLocal(host(u)), false, u);
  }
});

test("a link-local URL is blocked with no request", async () => {
  const http = httpTool();
  for (const url of ["http://169.254.169.254/latest/meta-data/", "http://[fe80::1]/", "http://2852039166/", "http://[::ffff:169.254.169.254]/"]) {
    await assert.rejects(http({ url }), /Blocked: .* link-local/, url);
  }
});

test("a redirect to a link-local address is blocked, and the blocked URL gets no request", async () => {
  for (const to of ["http://169.254.169.254/latest/meta-data/", "http://[::ffff:a9fe:a9fe]/", "http://[fe80::1]/x"]) {
    await withServer(() => ({ status: 302, headers: { Location: to } }), async (base, seen) => {
      await assert.rejects(httpTool()({ url: `${base}/go` }), /Blocked: .* link-local/, to);
      assert.equal(seen.length, 1);
    });
  }
});

test("a blocked URL after two good redirects is blocked too", async () => {
  await withServer((req) => {
    if (req.url === "/a") return { status: 301, headers: { Location: "/b" } };
    if (req.url === "/b") return { status: 307, headers: { Location: "http://169.254.169.254/" } };
    return { status: 200 };
  }, async (base, seen) => {
    await assert.rejects(httpTool()({ url: `${base}/a` }), /Blocked/);
    assert.deepEqual(seen.map((s) => s.url), ["/a", "/b"]);
  });
});

test("a normal redirect works, and the result shows the final URL", async () => {
  await withServer((req) => (req.url === "/old" ? { status: 302, headers: { Location: "/new" } } : { status: 200, headers: { "Content-Type": "text/plain" }, body: "here" }), async (base) => {
    const text = textOf(await httpTool()({ url: `${base}/old` }));
    assert.match(text, new RegExp(`^GET ${base}/new\\nStatus: 200 OK\\nContent-Type: text/plain\\n\\nhere`));
  });
});

test("303, and 302 after a POST, become GET with no body; 307 keeps the method and the body", async () => {
  await withServer((req) => {
    if (req.url === "/303") return { status: 303, headers: { Location: "/done" } };
    if (req.url === "/302") return { status: 302, headers: { Location: "/done" } };
    if (req.url === "/307") return { status: 307, headers: { Location: "/done" } };
    return { status: 200, body: "ok" };
  }, async (base, seen) => {
    const http = httpTool();
    for (const path of ["/303", "/302"]) {
      seen.length = 0;
      const text = textOf(await http({ url: `${base}${path}`, method: "POST", body: "x=1" }));
      assert.deepEqual(seen.map((s) => [s.method, s.url, s.body]), [["POST", path, "x=1"], ["GET", "/done", ""]], path);
      assert.match(text, /^GET /);
    }
    seen.length = 0;
    await http({ url: `${base}/307`, method: "POST", body: "x=1" });
    assert.deepEqual(seen.map((s) => [s.method, s.url, s.body]), [["POST", "/307", "x=1"], ["POST", "/done", "x=1"]]);
  });
});

test("too many redirects fail with a plain message", async () => {
  await withServer((req) => ({ status: 302, headers: { Location: `/r${Number(req.url?.slice(2) || 0) + 1}` } }), async (base, seen) => {
    await assert.rejects(httpTool()({ url: `${base}/r0` }), /Too many redirects: more than 5/);
    assert.equal(seen.length, 6);
  });
});

test("the Authorization header does not go to a different origin after a redirect", async () => {
  await withServer((req) => (req.url === "/same" ? { status: 200, body: "ok" } : { status: 200, body: "ok" }), async (other, otherSeen) => {
    await withServer((req) => {
      if (req.url === "/a") return { status: 302, headers: { Location: "/same" } };
      if (req.url === "/same") return { status: 302, headers: { Location: `${other}/x` } };
      return { status: 200 };
    }, async (base, seen) => {
      await httpTool()({ url: `${base}/a`, headers: { Authorization: "Bearer t" } });
      assert.deepEqual(seen.map((s) => s.auth), ["Bearer t", "Bearer t"]);
      assert.deepEqual(otherSeen.map((s) => s.auth), [undefined]);
    });
  });
});

test("a 3xx with no Location and a 304 are results, not redirects", async () => {
  await withServer((req) => (req.url === "/304" ? { status: 304 } : { status: 300, body: "choices" }), async (base) => {
    assert.match(textOf(await httpTool()({ url: `${base}/304` })), /Status: 304/);
    assert.match(textOf(await httpTool()({ url: `${base}/300` })), /Status: 300 .*\n.*\n\nchoices/);
  });
});

test("HTML becomes plain text, raw keeps it, and a long body is cut", async () => {
  const html = "<html><head><style>p{}</style><script>x()</script></head><body><p>A &amp; B</p></body></html>";
  await withServer((req) => (req.url === "/long"
    ? { status: 200, headers: { "Content-Type": "text/plain" }, body: "y".repeat(60_000) }
    : { status: 200, headers: { "Content-Type": "text/html" }, body: html }), async (base) => {
    const http = httpTool();
    const plain = textOf(await http({ url: `${base}/p` }));
    assert.match(plain, /A & B/);
    assert.doesNotMatch(plain, /x\(\)|<p>/);
    assert.ok(textOf(await http({ url: `${base}/p`, raw: true })).includes(html));
    const long = textOf(await http({ url: `${base}/long` }));
    assert.match(long, /\[Body cut at 50000 characters\.\]$/);
    assert.equal(long.split("\n\n")[1].length, 50_000);
  });
});
