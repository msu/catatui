// The feedback Worker: students send feedback from catai and catatui. The reports are for the course staff only.
// See src/md/infrastructure/feedback.md.
// handle() is a pure function of the request and the bindings, so the tests run it in Node with fake DB and SHOTS objects.

// The parts of the D1 and R2 bindings that handle() uses.
export interface Statement {
  bind(...values: unknown[]): Statement;
  run(): Promise<unknown>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}
export interface Env {
  DB: { prepare(sql: string): Statement };
  SHOTS: { put(key: string, value: Uint8Array, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown> };
  IP_SALT?: string;
  // The key for GET /dashboard (wrangler secret put DASH_KEY). Without it, the dashboard is off.
  DASH_KEY?: string;
}

const MB = 1024 * 1024;
export const LIMITS = {
  text: 5000, // characters
  conversation: MB, // bytes (UTF-8)
  error: 64 * 1024, // bytes (UTF-8): the message, the stack trace, and the last lines of the catatui stderr
  screenshot: 4 * MB, // bytes, after base64 decode
  body: 7 * MB, // bytes: the conversation, the base64 screenshot (4/3 of 4 MB), and the other fields
  contact: 64,
  diagnostics: 256 * 1024, // bytes (UTF-8): the request log lines and, if the student attached it, the raw stream sample
  timings: 100, // records in one POST /v1/timings
  timingsPerHour: 120, // timing posts from one install
  short: 128, // version, os, model
  perHour: 10, // reports from one IP address
};
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// The old names stay for reports from the old apps.
const APPS = ["catchat-desktop", "catchat-cli", "catai", "catatui"];
const KINDS = ["feedback", "thumbs-down", "error"];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// A field that is not correct: the status (400 or 413) and the message.
class Bad extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function shortString(body: Record<string, unknown>, name: string, optional = false): string | undefined {
  const v = body[name];
  if (v === undefined && optional) return undefined;
  if (typeof v !== "string" || !v) throw new Bad(400, `${name} must be a string that is not empty`);
  if (v.length > LIMITS.short) throw new Bad(400, `${name} has more than ${LIMITS.short} characters`);
  return v;
}

function oneOf(body: Record<string, unknown>, name: string, values: string[]): string {
  const v = body[name];
  if (typeof v !== "string" || !values.includes(v)) throw new Bad(400, `${name} must be one of: ${values.join(", ")}`);
  return v;
}

function decodePng(s: unknown): Uint8Array {
  if (typeof s !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) throw new Bad(400, "screenshot must be base64");
  if (Math.floor((s.length * 3) / 4) > LIMITS.screenshot + 2) throw new Bad(413, "screenshot is larger than 4 MB");
  let bin: string;
  try {
    bin = atob(s);
  } catch {
    throw new Bad(400, "screenshot must be base64");
  }
  if (bin.length > LIMITS.screenshot) throw new Bad(413, "screenshot is larger than 4 MB");
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  if (!PNG.every((b, i) => bytes[i] === b)) throw new Bad(400, "screenshot must be a PNG image");
  return bytes;
}

// The checked report. It throws Bad for a field that is not correct.
function parse(body: unknown) {
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Bad(400, "the body must be a JSON object");
  const b = body as Record<string, unknown>;
  if (b.v !== 1) throw new Bad(400, "v must be 1");
  const app = oneOf(b, "app", APPS);
  const kind = oneOf(b, "kind", KINDS);
  const version = shortString(b, "version")!;
  const os = shortString(b, "os")!;
  const model = shortString(b, "model", true);
  // An error report can have empty text: the student does not have to type.
  if (typeof b.text !== "string") throw new Bad(400, "text must be a string");
  if (kind !== "error" && !b.text.trim()) throw new Bad(400, "text must be a string that is not empty");
  if (b.text.length > LIMITS.text) throw new Bad(413, `text has more than ${LIMITS.text} characters`);
  let error: string | undefined;
  if (b.error !== undefined) {
    if (typeof b.error !== "string") throw new Bad(400, "error must be a string");
    if (new TextEncoder().encode(b.error).length > LIMITS.error) throw new Bad(413, "error is larger than 64 KB");
    error = b.error;
  }
  if (kind === "error" && !error?.trim()) throw new Bad(400, "error is necessary for the kind error");
  let conversation: string | undefined;
  if (b.conversation !== undefined) {
    if (typeof b.conversation !== "string") throw new Bad(400, "conversation must be a string");
    if (new TextEncoder().encode(b.conversation).length > LIMITS.conversation) throw new Bad(413, "conversation is larger than 1 MB");
    conversation = b.conversation;
  }
  let netid: string | undefined;
  if (b.contact !== undefined) {
    if (typeof b.contact !== "string" || b.contact.length > LIMITS.contact || !/^[A-Za-z0-9._-]+$/.test(b.contact))
      throw new Bad(400, "contact must be a NetID: at most 64 characters, only A-Z, a-z, 0-9, '.', '_' and '-'");
    netid = b.contact;
  }
  let diagnostics: string | undefined;
  if (b.diagnostics !== undefined) {
    if (typeof b.diagnostics !== "string") throw new Bad(400, "diagnostics must be a string");
    if (new TextEncoder().encode(b.diagnostics).length > LIMITS.diagnostics) throw new Bad(413, "diagnostics is larger than 256 KB");
    diagnostics = b.diagnostics;
  }
  const screenshot = b.screenshot === undefined ? undefined : decodePng(b.screenshot);
  return { app, kind, version, os, model, text: b.text, error, conversation, netid, screenshot, diagnostics };
}

async function ipHash(ip: string, salt: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${ip}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function handle(request: Request, env: Env, now = Date.now()): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "POST" && url.pathname === "/v1/timings") return timings(request, env, now);
  if (request.method === "GET" && url.pathname === "/dashboard") return dashboard(url, env, now);
  if (request.method !== "POST" || url.pathname !== "/v1/report") return json(404, { error: "not found" });
  if (!env.IP_SALT) return json(500, { error: "the server has no IP_SALT. Run: wrangler secret put IP_SALT" });

  // Rate limit. The table keeps a hash of the IP address, not the address.
  const hash = await ipHash(request.headers.get("CF-Connecting-IP") ?? "unknown", env.IP_SALT);
  await env.DB.prepare("DELETE FROM hits WHERE at < ?").bind(now - DAY).run();
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM hits WHERE ip_hash = ? AND at > ?").bind(hash, now - HOUR).first<{ n: number }>();
  if ((count?.n ?? 0) >= LIMITS.perHour) return json(429, { error: `more than ${LIMITS.perHour} reports in one hour. Try again later.` });

  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > LIMITS.body) return json(413, { error: "the report is larger than 7 MB" });
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > LIMITS.body) return json(413, { error: "the report is larger than 7 MB" });

  let report;
  try {
    report = parse(JSON.parse(raw));
  } catch (e) {
    if (e instanceof Bad) return json(e.status, { error: e.message });
    return json(400, { error: "the body is not JSON" });
  }

  const id = crypto.randomUUID();
  let key: string | null = null;
  if (report.screenshot) {
    key = `screenshots/${id}.png`;
    await env.SHOTS.put(key, report.screenshot, { httpMetadata: { contentType: "image/png" } });
  }
  await env.DB.prepare(
    "INSERT INTO reports (id, created, app, version, os, model, kind, text, error, conversation, netid, screenshot_key, diagnostics) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(id, new Date(now).toISOString(), report.app, report.version, report.os, report.model ?? null, report.kind, report.text, report.error ?? null,
      report.conversation ?? null, report.netid ?? null, key, report.diagnostics ?? null)
    .run();
  await env.DB.prepare("INSERT INTO hits (ip_hash, at) VALUES (?, ?)").bind(hash, now).run();
  return json(200, { id });
}

// ---- Timings (opt-in, src/md/features/diagnostics.md) ----
// One row for each model request: numbers and short codes only, no text and no NetID. install is a random id.
const TIMING_NUMBERS = ["status", "ttfbMs", "firstChunkMs", "durationMs", "maxGapMs", "chunks", "promptTokens", "completionTokens", "maxTokens"] as const;
const TIMING_COLUMNS = ["status", "ttfb_ms", "first_ms", "duration_ms", "max_gap_ms", "chunks", "prompt_tokens", "completion_tokens", "max_tokens"];
const TIMINGS_DAYS = 30;
const CODE = /^[A-Za-z0-9._:/-]{1,128}$/;

function timingRow(r: unknown) {
  if (typeof r !== "object" || r === null) throw new Bad(400, "each record must be an object");
  const x = r as Record<string, unknown>;
  if (typeof x.t !== "string" || Number.isNaN(Date.parse(x.t))) throw new Bad(400, "t must be an ISO time");
  const code = (name: string) => {
    const v = x[name];
    if (v === undefined || v === null) return null;
    if (typeof v !== "string" || !CODE.test(v)) throw new Bad(400, `${name} must be a short code`);
    return v;
  };
  const nums = TIMING_NUMBERS.map((n) => {
    const v = x[n];
    if (v === undefined || v === null) return null;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1e9) throw new Bad(400, `${n} must be a number`);
    return Math.round(v);
  });
  return [new Date(x.t).toISOString(), code("model"), ...nums, code("finish"), code("stopReason"), code("errorKind")];
}

async function timings(request: Request, env: Env, now: number): Promise<Response> {
  const raw = await request.text();
  if (raw.length > 256 * 1024) return json(413, { error: "the timings are larger than 256 KB" });
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
  } catch {
    return json(400, { error: "the body is not JSON" });
  }
  let rows: unknown[][];
  let head: unknown[];
  try {
    if (typeof body !== "object" || body === null || body.v !== 1) throw new Bad(400, "v must be 1");
    const app = oneOf(body, "app", APPS);
    const version = shortString(body, "version")!;
    const os = shortString(body, "os")!;
    if (typeof body.install !== "string" || !/^[0-9a-f-]{36}$/.test(body.install)) throw new Bad(400, "install must be a UUID");
    if (!Array.isArray(body.records) || body.records.length > LIMITS.timings) throw new Bad(400, `records must be an array of at most ${LIMITS.timings}`);
    head = [body.install, app, version, os];
    rows = body.records.map(timingRow);
  } catch (e) {
    if (e instanceof Bad) return json(e.status, { error: e.message });
    throw e;
  }
  // The rate limit uses the hits table with the install id, not the IP address: a campus network shares one address.
  const key = `install:${head[0]}`;
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM hits WHERE ip_hash = ? AND at > ?").bind(key, now - HOUR).first<{ n: number }>();
  if ((count?.n ?? 0) >= LIMITS.timingsPerHour) return json(429, { error: "too many timing posts in one hour" });
  await env.DB.prepare("INSERT INTO hits (ip_hash, at) VALUES (?, ?)").bind(key, now).run();
  await env.DB.prepare("DELETE FROM timings WHERE created < ?").bind(new Date(now - TIMINGS_DAYS * DAY).toISOString()).run();
  const cols = ["install", "app", "version", "os", "created", "model", ...TIMING_COLUMNS, "finish", "stop_reason", "error_kind"];
  const sql = `INSERT INTO timings (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`;
  for (const r of rows) await env.DB.prepare(sql).bind(...head, ...r).run();
  return json(200, { saved: rows.length });
}

// ---- Dashboard: GET /dashboard?key=<DASH_KEY>&hours=3 ----
export interface TimingRow {
  install: string; version: string; created: string; model: string | null; status: number | null; ttfb_ms: number | null; first_ms: number | null;
  duration_ms: number | null; max_gap_ms: number | null; chunks: number | null; stop_reason: string | null; error_kind: string | null;
}
const STALL_MS = 30_000;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
export function pct(values: number[], p: number): number | undefined {
  if (values.length === 0) return undefined;
  const v = values.slice().sort((a, b) => a - b);
  return v[Math.min(v.length - 1, Math.floor((p / 100) * v.length))];
}
const secs = (ms: number | undefined) => (ms === undefined ? "-" : ms >= 10_000 ? `${Math.round(ms / 1000)} s` : `${(ms / 1000).toFixed(1)} s`);
const isBad = (r: TimingRow) => !!r.error_kind && r.error_kind !== "aborted";
const isStall = (r: TimingRow) => (r.max_gap_ms ?? 0) >= STALL_MS;

export function dashboardHtml(rows: TimingRow[], hours: number, now: number): string {
  const models = [...new Set(rows.map((r) => r.model ?? "?"))].sort();
  const stat = (rs: TimingRow[]) => {
    const first = rs.map((r) => r.first_ms).filter((v): v is number => v !== null);
    const dur = rs.map((r) => r.duration_ms).filter((v): v is number => v !== null);
    return { n: rs.length, installs: new Set(rs.map((r) => r.install)).size, errors: rs.filter(isBad).length, stalls: rs.filter(isStall).length,
      p50: pct(first, 50), p95: pct(first, 95), d95: pct(dur, 95) };
  };
  const modelRows = models.map((m) => {
    const s = stat(rows.filter((r) => (r.model ?? "?") === m));
    return `<tr><td>${esc(m)}</td><td>${s.n}</td><td>${s.installs}</td><td>${secs(s.p50)}</td><td>${secs(s.p95)}</td><td>${secs(s.d95)}</td>` +
      `<td class="${s.stalls ? "warn" : ""}">${s.stalls}</td><td class="${s.errors ? "bad" : ""}">${s.errors}</td></tr>`;
  }).join("");
  // 5-minute buckets: one bar for each bucket, its height the p95 time to the first chunk, red for errors and stalls.
  const BUCKET = 5 * 60_000;
  const start = now - hours * HOUR;
  const n = Math.ceil((hours * HOUR) / BUCKET);
  const buckets = Array.from({ length: n }, (_, i) => rows.filter((r) => {
    const t = Date.parse(r.created);
    return t >= start + i * BUCKET && t < start + (i + 1) * BUCKET;
  }));
  const p95s = buckets.map((b) => pct(b.map((r) => r.first_ms).filter((v): v is number => v !== null), 95) ?? 0);
  const max = Math.max(10_000, ...p95s);
  const W = 900, H = 160, bw = W / n;
  const bars = buckets.map((b, i) => {
    const h = Math.round((p95s[i] / max) * (H - 20));
    const bad = b.some((r) => isBad(r) || isStall(r));
    const t = new Date(start + i * BUCKET).toISOString().slice(11, 16);
    return `<rect x="${(i * bw).toFixed(1)}" y="${H - h}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${h}" fill="${bad ? "#b42318" : "#002f87"}"><title>${t} UTC: ${b.length} requests, p95 first ${secs(p95s[i])}, ${b.filter(isBad).length} errors, ${b.filter(isStall).length} stalls</title></rect>`;
  }).join("");
  const problems = rows.filter((r) => isBad(r) || isStall(r)).slice(-50).reverse().map((r) =>
    `<tr><td>${esc(r.created.slice(11, 19))}</td><td>${esc(r.model)}</td><td>${esc(r.install.slice(0, 8))}</td><td>${esc(r.version)}</td><td>${esc(r.status)}</td>` +
    `<td>${secs(r.first_ms ?? undefined)}</td><td>${secs(r.max_gap_ms ?? undefined)}</td><td>${secs(r.duration_ms ?? undefined)}</td><td>${esc(r.error_kind ?? "stall")}</td></tr>`).join("");
  const all = stat(rows);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="30"><title>catai requests</title>
<style>body{font:14px system-ui,sans-serif;margin:1.5rem;color:#1a1a1a}table{border-collapse:collapse;margin:.5rem 0 1.5rem}td,th{padding:.25rem .6rem;border-bottom:1px solid #d8d8d4;text-align:left}
.bad{color:#b42318;font-weight:600}.warn{color:#9a6700;font-weight:600}.muted{color:#5a5a5a}svg{border:1px solid #d8d8d4;background:#fafaf8}</style></head><body>
<h1>catai model requests: last ${hours} h</h1>
<p>${all.n} requests from ${all.installs} installs. Time to first chunk: p50 ${secs(all.p50)}, p95 ${secs(all.p95)}. Stalls (${STALL_MS / 1000} s or more with no data): ${all.stalls}. Errors: ${all.errors}.
<span class="muted">Only students who turned on "Share request timing" send data. The page refreshes each 30 s. Times are UTC.</span></p>
<h2>By model</h2><table><tr><th>Model</th><th>Requests</th><th>Installs</th><th>First chunk p50</th><th>First chunk p95</th><th>Total p95</th><th>Stalls</th><th>Errors</th></tr>${modelRows}</table>
<h2>First chunk p95, each 5 minutes</h2><svg width="${W}" height="${H}" role="img" aria-label="p95 time to first chunk for each 5 minutes">${bars}</svg>
<p class="muted">Bar height: p95 time to the first chunk (top: ${secs(max)}). Red: the 5 minutes had an error or a stall.</p>
<h2>Last errors and stalls</h2><table><tr><th>Time</th><th>Model</th><th>Install</th><th>Version</th><th>Status</th><th>First</th><th>Max gap</th><th>Total</th><th>Kind</th></tr>${problems}</table>
</body></html>`;
}

async function dashboard(url: URL, env: Env, now: number): Promise<Response> {
  if (!env.DASH_KEY || url.searchParams.get("key") !== env.DASH_KEY) return json(404, { error: "not found" });
  const hours = Math.min(72, Math.max(1, Number(url.searchParams.get("hours")) || 3));
  const { results } = await env.DB.prepare(
    "SELECT install, version, created, model, status, ttfb_ms, first_ms, duration_ms, max_gap_ms, chunks, stop_reason, error_kind FROM timings WHERE created >= ? ORDER BY created",
  ).bind(new Date(now - hours * HOUR).toISOString()).all<TimingRow>();
  return new Response(dashboardHtml(results, hours, now), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handle(request, env);
    } catch (e) {
      console.error(e);
      return json(500, { error: "the server failed to save the report. Try again later." });
    }
  },
};
