// Tests for the feedback Worker. They run handle() in Node with fake DB and SHOTS objects, with no Cloudflare packages.

import assert from "node:assert/strict";
import { test } from "node:test";
import { dashboardHtml, handle, LIMITS, pct, type Env } from "../src/index.ts";

// A fake D1 that knows only the SQL that handle() sends.
function fakeEnv() {
  const reports: Record<string, unknown>[] = [];
  const timings: Record<string, unknown>[] = [];
  let hits: { ip_hash: string; at: number }[] = [];
  const shots = new Map<string, { value: Uint8Array; type?: string }>();
  const env: Env = {
    IP_SALT: "salt",
    DB: {
      prepare(sql: string) {
        let args: unknown[] = [];
        const st = {
          bind(...a: unknown[]) { args = a; return st; },
          async run() {
            if (sql.startsWith("DELETE FROM hits")) hits = hits.filter((h) => h.at >= (args[0] as number));
            else if (sql.startsWith("INSERT INTO hits")) hits.push({ ip_hash: args[0] as string, at: args[1] as number });
            else if (sql.startsWith("INSERT INTO reports")) {
              const cols = sql.slice(sql.indexOf("(") + 1, sql.indexOf(")")).split(", ");
              reports.push(Object.fromEntries(cols.map((c, i) => [c, args[i]])));
            } else if (sql.startsWith("INSERT INTO timings")) {
              const cols = sql.slice(sql.indexOf("(") + 1, sql.indexOf(")")).split(", ");
              timings.push(Object.fromEntries(cols.map((c, i) => [c, args[i]])));
            } else if (sql.startsWith("DELETE FROM timings")) {
              for (let i = timings.length - 1; i >= 0; i--) if ((timings[i].created as string) < (args[0] as string)) timings.splice(i, 1);
            } else throw new Error(`fake DB: unknown SQL ${sql}`);
            return {};
          },
          async all<T>() {
            if (!sql.startsWith("SELECT install")) throw new Error(`fake DB: unknown SQL ${sql}`);
            return { results: timings.filter((t) => (t.created as string) >= (args[0] as string)) as T[] };
          },
          async first<T>() {
            if (!sql.startsWith("SELECT COUNT(*) AS n FROM hits")) throw new Error(`fake DB: unknown SQL ${sql}`);
            return { n: hits.filter((h) => h.ip_hash === args[0] && h.at > (args[1] as number)).length } as T;
          },
        };
        return st;
      },
    },
    SHOTS: { async put(key, value, options) { shots.set(key, { value, type: options?.httpMetadata?.contentType }); return {}; } },
  };
  return { env, reports, timings, shots, hits: () => hits };
}

const good = { v: 1, app: "catatui", version: "0.7.1", os: "darwin 25.0.0 arm64", kind: "feedback", text: "The diff is too small." };
const post = (body: unknown, ip = "10.0.0.1", path = "/v1/report") =>
  new Request(`https://feedback.example${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "CF-Connecting-IP": ip },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("rest")]);

test("a good report: 200 with an id, one row, no opt-in fields, and no plain IP", async () => {
  const f = fakeEnv();
  const res = await handle(post(good), f.env);
  assert.equal(res.status, 200);
  const { id } = await res.json();
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.equal(f.reports.length, 1);
  const r = f.reports[0];
  assert.equal(r.id, id);
  assert.equal(r.app, "catatui");
  assert.equal(r.conversation, null);
  assert.equal(r.netid, null);
  assert.equal(r.screenshot_key, null);
  assert.equal(r.model, null);
  assert.equal(f.shots.size, 0);
  assert.equal(f.hits().length, 1);
  assert.match(f.hits()[0].ip_hash, /^[0-9a-f]{64}$/);
  assert.doesNotMatch(JSON.stringify(f.hits()), /10\.0\.0\.1/);
});

test("each opt-in field: model, conversation, contact, screenshot in R2", async () => {
  const f = fakeEnv();
  const body = { ...good, kind: "thumbs-down", model: "gpt-oss", conversation: "## User\nhi", contact: "a12b345", screenshot: png.toString("base64") };
  const res = await handle(post(body), f.env);
  assert.equal(res.status, 200);
  const { id } = await res.json();
  const r = f.reports[0];
  assert.equal(r.kind, "thumbs-down");
  assert.equal(r.model, "gpt-oss");
  assert.equal(r.conversation, "## User\nhi");
  assert.equal(r.netid, "a12b345");
  assert.equal(r.screenshot_key, `screenshots/${id}.png`);
  const shot = f.shots.get(`screenshots/${id}.png`);
  assert.equal(shot?.type, "image/png");
  assert.deepEqual(Buffer.from(shot!.value), png);
});

test("a bad field: 400 with an error, and nothing saved", async () => {
  const cases: unknown[] = [
    "not json",
    [1],
    { ...good, v: 2 },
    { ...good, app: "other" },
    { ...good, kind: "praise" },
    { ...good, version: "" },
    { ...good, text: "  " },
    { ...good, contact: "bad netid" },
    { ...good, contact: "x".repeat(65) },
    { ...good, conversation: 5 },
    { ...good, screenshot: "not base64!" },
    { ...good, screenshot: Buffer.from("GIF89a").toString("base64") },
  ];
  for (const body of cases) {
    const f = fakeEnv();
    const res = await handle(post(body), f.env);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.ok((await res.json()).error);
    assert.equal(f.reports.length, 0);
    assert.equal(f.hits().length, 0);
  }
});

test("too large: 413 for text, conversation, screenshot, and the body", async () => {
  const big = Buffer.concat([png, Buffer.alloc(LIMITS.screenshot)]).toString("base64");
  const cases: unknown[] = [
    { ...good, text: "x".repeat(LIMITS.text + 1) },
    { ...good, conversation: "x".repeat(LIMITS.conversation + 1) },
    { ...good, screenshot: big },
    { ...good, conversation: "x".repeat(LIMITS.body) },
  ];
  for (const body of cases) {
    const f = fakeEnv();
    const res = await handle(post(body), f.env);
    assert.equal(res.status, 413);
    assert.equal(f.reports.length, 0);
  }
  // A text of exactly 5000 characters is accepted.
  assert.equal((await handle(post({ ...good, text: "x".repeat(LIMITS.text) }), fakeEnv().env)).status, 200);
});

test("the rate limit: 10 reports per IP per hour; old hits are deleted", async () => {
  const f = fakeEnv();
  const t0 = Date.UTC(2026, 10, 16);
  for (let i = 0; i < 10; i++) assert.equal((await handle(post(good), f.env, t0 + i)).status, 200);
  assert.equal((await handle(post(good), f.env, t0 + 10)).status, 429);
  // Another IP is not limited.
  assert.equal((await handle(post(good, "10.0.0.2"), f.env, t0 + 11)).status, 200);
  // After one hour, the first IP can send again.
  assert.equal((await handle(post(good), f.env, t0 + 60 * 60 * 1000 + 1)).status, 200);
  // After one day, the old hits are gone.
  await handle(post(good, "10.0.0.3"), f.env, t0 + 26 * 60 * 60 * 1000);
  assert.equal(f.hits().length, 1);
});

test("a wrong path or method: 404", async () => {
  const f = fakeEnv();
  assert.equal((await handle(post(good, "10.0.0.1", "/v1/other"), f.env)).status, 404);
  assert.equal((await handle(post(good, "10.0.0.1", "/"), f.env)).status, 404);
  assert.equal((await handle(new Request("https://feedback.example/v1/report"), f.env)).status, 404);
  assert.equal(f.reports.length, 0);
});

test("no IP_SALT: 500 with the fix", async () => {
  const f = fakeEnv();
  f.env.IP_SALT = undefined;
  const res = await handle(post(good), f.env);
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /wrangler secret put IP_SALT/);
});

test("error reports: kind error needs the error field; the text can be empty; 64 KB limit", async () => {
  const f = fakeEnv();
  const trace = "TypeError: x is undefined\n    at run (~/app/main.js:10:5)";
  const res = await handle(post({ ...good, kind: "error", text: "", error: trace }), f.env);
  assert.equal(res.status, 200);
  assert.equal(f.reports[0].kind, "error");
  assert.equal(f.reports[0].text, "");
  assert.equal(f.reports[0].error, trace);
  // Other kinds have no error column value unless they send one.
  await handle(post(good), f.env);
  assert.equal(f.reports[1].error, null);

  for (const [body, status, re] of [
    [{ ...good, kind: "error", text: "" }, 400, /error is necessary/],
    [{ ...good, kind: "error", text: "it broke" }, 400, /error is necessary/],
    [{ ...good, kind: "error", text: "", error: "  " }, 400, /error is necessary/],
    [{ ...good, kind: "error", text: "", error: 5 }, 400, /error must be a string/],
    [{ ...good, kind: "error", text: "", error: "x".repeat(LIMITS.error + 1) }, 413, /64 KB/],
    [{ ...good, text: "" }, 400, /not empty/],
  ] as const) {
    const g = fakeEnv();
    const r = await handle(post(body), g.env);
    assert.equal(r.status, status, JSON.stringify(body).slice(0, 80));
    assert.match((await r.json()).error, re);
    assert.equal(g.reports.length, 0);
  }
  // Exactly 64 KB is accepted.
  assert.equal((await handle(post({ ...good, kind: "error", text: "", error: "x".repeat(LIMITS.error) }), fakeEnv().env)).status, 200);
});

const INSTALL = "0f8f1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b";
const timingBody = (records: unknown[]) => ({ v: 1, app: "catai", version: "0.9.2", os: "darwin 25 arm64", install: INSTALL, records });
const rec = { t: "2026-12-02T20:00:00.000Z", model: "Qwen3.8-27B", status: 200, ttfbMs: 900, firstChunkMs: 1200, durationMs: 60000, maxGapMs: 45000, chunks: 180, finish: "stop", stopReason: "stop" };

test("timings: saved as rows with no text, and old rows removed", async () => {
  const f = fakeEnv();
  const now = Date.parse("2026-12-02T21:00:00Z");
  const res = await handle(post(timingBody([rec, { ...rec, errorKind: "context_window", status: 400 }]), "10.0.0.1", "/v1/timings"), f.env, now);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { saved: 2 });
  assert.equal(f.timings.length, 2);
  assert.equal(f.timings[0].install, INSTALL);
  assert.equal(f.timings[0].max_gap_ms, 45000);
  assert.equal(f.timings[1].error_kind, "context_window");
});

test("timings: bad fields and text are refused", async () => {
  const f = fakeEnv();
  for (const body of [timingBody([{ ...rec, errorKind: "a message with spaces" }]), timingBody([{ ...rec, durationMs: "x" }]), { ...timingBody([rec]), install: "netid" },
    timingBody(Array(LIMITS.timings + 1).fill(rec))]) {
    const res = await handle(post(body, "10.0.0.1", "/v1/timings"), f.env);
    assert.equal(res.status, 400, JSON.stringify(body).slice(0, 80));
  }
  assert.equal(f.timings.length, 0);
});

test("timings: rate limit for each install, not for each IP address", async () => {
  const f = fakeEnv();
  for (let i = 0; i < LIMITS.timingsPerHour; i++) assert.equal((await handle(post(timingBody([]), "10.0.0.1", "/v1/timings"), f.env)).status, 200);
  assert.equal((await handle(post(timingBody([]), "10.0.0.1", "/v1/timings"), f.env)).status, 429);
  // A report from the same IP address is not limited by the timings.
  assert.equal((await handle(post(good), f.env)).status, 200);
});

test("dashboard: 404 without the key, HTML with the key", async () => {
  const f = fakeEnv();
  const now = Date.parse("2026-12-02T21:00:00Z");
  await handle(post(timingBody([rec]), "10.0.0.1", "/v1/timings"), f.env, now);
  const get = (q: string) => handle(new Request(`https://feedback.example/dashboard${q}`), f.env, now);
  assert.equal((await get("")).status, 404);
  f.env.DASH_KEY = "k";
  assert.equal((await get("?key=bad")).status, 404);
  const res = await get("?key=k&hours=3");
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /Qwen3\.8-27B/);
  assert.match(html, /Stalls \(30 s or more with no data\): 1/);
});

test("dashboard: the text is escaped, and pct works", () => {
  const html = dashboardHtml([{ install: INSTALL, version: "0.9.2", created: "2026-12-02T20:59:00.000Z", model: "<b>x</b>", status: 200, ttfb_ms: 1, first_ms: 1, duration_ms: 1,
    max_gap_ms: 0, chunks: 1, stop_reason: "stop", error_kind: null }], 1, Date.parse("2026-12-02T21:00:00Z"));
  assert.ok(!html.includes("<b>x</b>"));
  assert.equal(pct([1, 2, 3, 4], 50), 3);
  assert.equal(pct([], 50), undefined);
});

test("a report can have diagnostics", async () => {
  const f = fakeEnv();
  const res = await handle(post({ ...good, diagnostics: "id=abc ttfb=900" }), f.env);
  assert.equal(res.status, 200);
  assert.equal(f.reports[0].diagnostics, "id=abc ttfb=900");
});
