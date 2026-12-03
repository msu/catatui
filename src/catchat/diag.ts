// Diagnostics data that the extension (reqlog.ts) and the desktop app (desktop/main.js) share.
// This file does not import pi, so the desktop app can load it with jiti. See src/md/features/diagnostics.md.

import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { arch, platform, release } from "node:os";
import { join } from "node:path";
import { FEEDBACK_URL } from "./feedback.ts";
import { readSettings, writeSetting } from "./settings.ts";
import { agentDir } from "./store.ts";

export const VERSION = (JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }).version;
export const APP = process.env.CATCHAT_DESKTOP === "1" ? "catchat-desktop" : "catchat-cli";

export const logDir = () => join(agentDir(), "logs");
export const requestLogPath = () => join(logDir(), "requests.jsonl");
// The raw stream sample of the last requests (model output, no prompt). It stays on this computer.
export const samplesPath = () => join(logDir(), "samples.json");

export interface RequestRecord {
  id: string;
  t: string;
  pid: number;
  app?: string;
  version?: string;
  model?: string;
  maxTokens?: number;
  // The context window that catatui uses for the model (models.ts). pi compacts and sets max_tokens from it.
  contextWindow?: number;
  payloadKB?: number;
  messages?: number;
  status?: number;
  ttfbMs?: number;
  firstChunkMs?: number;
  firstThinkingMs?: number;
  firstTextMs?: number;
  lastChunkMs?: number;
  durationMs?: number;
  chunks: number;
  maxGapMs: number;
  // Characters in each raw delta field from the server (reasoning_content, reasoning, content, ...).
  fields: Record<string, number>;
  toolCallDeltas: number;
  // Thinking and text characters that pi gave to the screen (message_update).
  uiThinkingChars: number;
  uiTextChars: number;
  finish?: string;
  promptTokens?: number;
  completionTokens?: number;
  stopReason?: string;
  error?: string;
  // A short error class (errorKind) for the timing upload, with no error text.
  errorKind?: string;
  live?: boolean;
  // Live only: the time since the last data from the server.
  gapMs?: number;
}

// A short class for an error, with no text from the error. The timing upload sends only this.
export function errorKind(error: string | undefined, status?: number): string | undefined {
  if (!error && (!status || status < 400)) return undefined;
  const e = error ?? "";
  if (/ContextWindowExceeded|maximum context length|max_model_len/i.test(e)) return "context_window";
  if (/max_tokens/i.test(e)) return "max_tokens";
  if (/rate.?limit|429/i.test(e)) return "rate_limit";
  if (/timeout|timed out|idle/i.test(e)) return "timeout";
  if (/abort/i.test(e)) return "aborted";
  if (/fetch failed|ECONN|ENOTFOUND|network|socket/i.test(e)) return "network";
  if (status && status >= 400) return `http_${status}`;
  const m = /^(\d{3})\b/.exec(e);
  return m ? `http_${m[1]}` : "other";
}

// One line of text for a record, for the reports and "Copy All".
export function requestLine(r: RequestRecord): string {
  const f = Object.entries(r.fields ?? {}).map(([k, v]) => `${k}=${v}`).join(" ");
  return `${r.t} id=${r.id ?? "-"} ${r.live ? "RUNNING " : ""}model=${r.model} status=${r.status ?? "-"} max_tokens=${r.maxTokens} window=${r.contextWindow ?? "-"} payload=${r.payloadKB}KB msgs=${r.messages} ` +
    `ttfb=${r.ttfbMs ?? "-"} first=${r.firstChunkMs ?? "-"} thinking@${r.firstThinkingMs ?? "-"} text@${r.firstTextMs ?? "-"} total=${r.durationMs ?? "-"} ` +
    `chunks=${r.chunks} maxGap=${r.maxGapMs} ${f} tools=${r.toolCallDeltas} ui_thinking=${r.uiThinkingChars} ui_text=${r.uiTextChars} ` +
    `finish=${r.finish ?? "-"} tokens=${r.promptTokens ?? "-"}/${r.completionTokens ?? "-"} stop=${r.stopReason ?? "-"}${r.error ? ` error=${r.error.slice(0, 500)}` : ""}`;
}

const parse = (line: string) => { try { return JSON.parse(line); } catch { return undefined; } };

// The last n records of the request log, oldest first.
export function readRequests(n = 200): RequestRecord[] {
  try {
    return readFileSync(requestLogPath(), "utf8").trim().split("\n").slice(-n).map(parse).filter(Boolean);
  } catch {
    return [];
  }
}

const isAlive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };

// The records of the requests that run now. A live file of a process that stopped is old, so it is not given.
export function readLive(): RequestRecord[] {
  try {
    return readdirSync(logDir()).filter((f) => /^live-\d+\.json$/.test(f))
      .map((f) => parse(readFileSync(join(logDir(), f), "utf8")))
      .filter((r) => r && isAlive(r.pid));
  } catch {
    return [];
  }
}

export interface Sample { id: string; t: string; model?: string; first: string[]; last: string[]; dropped: number }

export function readSamples(): Sample[] {
  try {
    return existsSync(samplesPath()) ? JSON.parse(readFileSync(samplesPath(), "utf8")) : [];
  } catch {
    return [];
  }
}

export function samplesText(samples: Sample[]): string {
  return samples.map((s) => [`== ${s.t} id=${s.id} model=${s.model}`, ...s.first,
    ...(s.dropped ? [`... ${s.dropped} chunks not kept ...`] : []), ...s.last].join("\n")).join("\n\n");
}

// ---- Timing upload (opt-in) ----
// "shareTimings": true in catchat.json. The upload has no message text, no error text, and no NetID. It has a random
// install id, so the staff can see that the stalls come from one computer or from many.
export const shareTimings = () => readSettings().shareTimings === true;

export function installId(): string {
  const id = readSettings().installId;
  if (typeof id === "string" && /^[0-9a-f-]{36}$/.test(id)) return id;
  const fresh = randomUUID();
  writeSetting("installId", fresh);
  return fresh;
}

export type Timing = Pick<RequestRecord, "t" | "model" | "status" | "ttfbMs" | "firstChunkMs" | "durationMs" | "maxGapMs" | "chunks" |
  "finish" | "stopReason" | "errorKind" | "promptTokens" | "completionTokens" | "maxTokens" | "contextWindow">;

export function timing(r: RequestRecord): Timing {
  const { t, model, status, ttfbMs, firstChunkMs, durationMs, maxGapMs, chunks, finish, stopReason, promptTokens, completionTokens, maxTokens, contextWindow } = r;
  return { t, model, status, ttfbMs, firstChunkMs, durationMs, maxGapMs, chunks, finish, stopReason, promptTokens, completionTokens, maxTokens, contextWindow, errorKind: r.errorKind };
}

// Send the timings. It never throws. false: the upload failed, so the caller can keep the records for the next try.
export async function sendTimings(records: Timing[], url = FEEDBACK_URL): Promise<boolean> {
  if (records.length === 0) return true;
  try {
    const res = await fetch(`${url}/v1/timings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ v: 1, app: APP, version: VERSION, os: `${platform()} ${release()} ${arch()}`, install: installId(), records }),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
