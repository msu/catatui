// Request log: one JSON line for each model request, in ~/.catchat/logs/requests.jsonl (diag.ts has the shared parts).
// It records the timing and the size of the stream from CatChat, not the message text.
// - Each request gets an id. The X-CatChat-Request-Id header sends it to CatChat, so the staff can find the request in
//   the LiteLLM logs. The User-Agent has the app and the version.
// - While a request runs, logs/live-<pid>.json has the same record, written once a second, also while no data comes.
//   Its gapMs is the time since the last data, so a stall shows while it happens.
// - samples.json keeps the first and the last raw chunks of the last requests (model output, no prompt).
// - If the student allows it ("shareTimings"), the timing goes to the feedback Worker, with no text.
// The CatChat Desktop Diagnostics window (desktop/main.ts) reads the files.
// Use: a stall shows as a large maxGapMs. A display problem shows as raw thinking chars with few uiThinkingChars.

import { type ExtensionAPI, VERSION as PI_VERSION } from "@earendil-works/pi-coding-agent";
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { APP, VERSION, errorKind, logDir, readSamples, requestLogPath, type RequestRecord, type Sample, samplesPath, sendTimings, shareTimings, type Timing, timing } from "./diag.ts";

export type { RequestRecord } from "./diag.ts";

const livePath = () => join(logDir(), `live-${process.pid}.json`);

// The log rolls to requests.1.jsonl at this size.
const MAX_LOG_BYTES = 2 * 1024 * 1024;
// The raw sample: this many chunks at the start and at the end, each cut to CHUNK_CHARS, for the last SAMPLES requests.
const SAMPLE_CHUNKS = 20;
const CHUNK_CHARS = 500;
const SAMPLES = 5;
// The timing upload: send when this many records wait, or after this time.
const UPLOAD_BATCH = 10;
const UPLOAD_MS = 60_000;

export const newRequestId = () => randomBytes(6).toString("hex");

let cur: { rec: RequestRecord; start: number; last: number; timer: ReturnType<typeof setInterval>; sample: Sample } | undefined;
// pi sends the headers (before_provider_headers) before the payload (before_provider_request).
let nextId: string | undefined;
let pending: Timing[] = [];
let uploadTimer: ReturnType<typeof setTimeout> | undefined;

function write(line: RequestRecord) {
  try {
    mkdirSync(logDir(), { recursive: true });
    try {
      if (statSync(requestLogPath()).size > MAX_LOG_BYTES) renameSync(requestLogPath(), join(logDir(), "requests.1.jsonl"));
    } catch { /* no log yet */ }
    appendFileSync(requestLogPath(), JSON.stringify(line) + "\n");
  } catch { /* The log must never stop a request. */ }
}

function writeSample(sample: Sample) {
  try {
    const all = [...readSamples().filter((s) => s.id !== sample.id), sample].slice(-SAMPLES);
    writeFileSync(samplesPath(), JSON.stringify(all));
  } catch { /* ignore */ }
}

function writeLive() {
  if (!cur) return;
  const now = Date.now();
  try {
    mkdirSync(logDir(), { recursive: true });
    writeFileSync(livePath(), JSON.stringify({ ...cur.rec, durationMs: now - cur.start, gapMs: now - cur.last, maxGapMs: Math.max(cur.rec.maxGapMs, now - cur.last), live: true }));
  } catch { /* ignore */ }
}

async function upload() {
  if (uploadTimer) clearTimeout(uploadTimer);
  uploadTimer = undefined;
  const batch = pending;
  pending = [];
  // A failed upload keeps the records for the next try, but at most 100.
  if (!(await sendTimings(batch))) pending = [...batch, ...pending].slice(-100);
}

function queueTiming(rec: RequestRecord) {
  if (!shareTimings()) return;
  pending.push(timing(rec));
  if (pending.length >= UPLOAD_BATCH) void upload();
  else if (!uploadTimer) {
    uploadTimer = setTimeout(() => void upload(), UPLOAD_MS);
    uploadTimer.unref?.();
  }
}

function finish(fields: Partial<RequestRecord>) {
  if (!cur) return;
  const rec: RequestRecord = { ...cur.rec, ...fields, durationMs: Date.now() - cur.start };
  rec.errorKind = errorKind(rec.error, rec.status);
  clearInterval(cur.timer);
  const sample = cur.sample;
  cur = undefined;
  try { rmSync(livePath(), { force: true }); } catch { /* ignore */ }
  write(rec);
  writeSample(sample);
  queueTiming(rec);
}

// Count one raw chunk of an OpenAI-compatible stream.
export function countChunk(rec: RequestRecord, data: unknown, ms: number) {
  rec.chunks++;
  rec.firstChunkMs ??= ms;
  rec.lastChunkMs = ms;
  const d = data as { choices?: { delta?: Record<string, unknown>; finish_reason?: string | null }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  for (const c of d?.choices ?? []) {
    for (const [k, v] of Object.entries(c.delta ?? {})) {
      if (typeof v === "string" && v.length > 0 && k !== "role") {
        rec.fields[k] = (rec.fields[k] ?? 0) + v.length;
        if (k === "content") rec.firstTextMs ??= ms;
        else if (k.startsWith("reasoning")) rec.firstThinkingMs ??= ms;
      }
      if (k === "tool_calls" && Array.isArray(v)) rec.toolCallDeltas += v.length;
    }
    if (c.finish_reason) rec.finish = c.finish_reason;
  }
  if (d?.usage) {
    rec.promptTokens = d.usage.prompt_tokens ?? rec.promptTokens;
    rec.completionTokens = d.usage.completion_tokens ?? rec.completionTokens;
  }
}

// Keep the first and the last raw chunks. ms: the time from the start of the request.
export function sampleChunk(sample: Sample, data: unknown, ms: number) {
  let text: string;
  try { text = JSON.stringify(data); } catch { text = String(data); }
  const line = `+${ms}ms ${text.length > CHUNK_CHARS ? `${text.slice(0, CHUNK_CHARS)}...` : text}`;
  if (sample.first.length < SAMPLE_CHUNKS) return void sample.first.push(line);
  sample.last.push(line);
  if (sample.last.length > SAMPLE_CHUNKS) {
    sample.last.shift();
    sample.dropped++;
  }
}

export function newRecord(payload: unknown, id = newRequestId()): RequestRecord {
  const p = payload as { model?: string; max_tokens?: number; max_completion_tokens?: number; messages?: unknown[] };
  let size = 0;
  try { size = JSON.stringify(payload).length; } catch { /* ignore */ }
  return {
    id, t: new Date().toISOString(), pid: process.pid, app: APP, version: VERSION, model: p?.model, maxTokens: p?.max_tokens ?? p?.max_completion_tokens,
    payloadKB: Math.round(size / 1024), messages: Array.isArray(p?.messages) ? p.messages.length : undefined,
    chunks: 0, maxGapMs: 0, fields: {}, toolCallDeltas: 0, uiThinkingChars: 0, uiTextChars: 0,
  };
}

export function registerRequestLog(pi: ExtensionAPI) {
  pi.on("before_provider_headers", (event) => {
    nextId = newRequestId();
    event.headers["X-CatChat-Request-Id"] = nextId;
    const ua = event.headers["User-Agent"] ?? event.headers["user-agent"];
    // With this header, pi does not send its own "pi/<version>" (seen in a test), so add the pi version here.
    event.headers["User-Agent"] = `${APP}/${VERSION} ${typeof ua === "string" && ua ? ua : `pi/${PI_VERSION}`}`;
    if ("user-agent" in event.headers) event.headers["user-agent"] = null;
  });

  pi.on("before_provider_request", (event, ctx) => {
    if (cur) finish({ error: "The next request started before this one ended." });
    const now = Date.now();
    const timer = setInterval(writeLive, 1000);
    // The timer does not keep CatChat CLI running.
    timer.unref?.();
    const rec = newRecord(event.payload, nextId);
    rec.contextWindow = ctx.model?.contextWindow;
    nextId = undefined;
    cur = { rec, start: now, last: now, timer, sample: { id: rec.id, t: rec.t, model: rec.model, first: [], last: [], dropped: 0 } };
    writeLive();
    return undefined;
  });

  pi.on("after_provider_response", (event) => {
    if (!cur) return;
    cur.rec.status = event.status;
    cur.rec.ttfbMs = Date.now() - cur.start;
    cur.last = Date.now();
    writeLive();
  });

  pi.on("provider_stream_event", (event) => {
    if (!cur) return;
    const now = Date.now();
    cur.rec.maxGapMs = Math.max(cur.rec.maxGapMs, now - cur.last);
    cur.last = now;
    countChunk(cur.rec, event.data, now - cur.start);
    sampleChunk(cur.sample, event.data, now - cur.start);
    if (cur.rec.chunks === 1) writeLive();
  });

  pi.on("message_update", (event) => {
    if (!cur) return;
    const ev = event.assistantMessageEvent as { type?: string; delta?: string };
    if (ev?.type === "thinking_delta") cur.rec.uiThinkingChars += ev.delta?.length ?? 0;
    if (ev?.type === "text_delta") cur.rec.uiTextChars += ev.delta?.length ?? 0;
  });

  pi.on("message_end", (event) => {
    const m = event.message as { role?: string; stopReason?: string; errorMessage?: string };
    if (!cur || m.role !== "assistant") return;
    finish({ stopReason: m.stopReason, error: m.errorMessage ? m.errorMessage.slice(0, 2000) : undefined });
  });

  pi.on("session_shutdown", async () => {
    finish({ error: "CatChat CLI stopped before the request ended." });
    await upload();
  });
}
