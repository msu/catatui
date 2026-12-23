// Room for the answer. pi sets max_tokens to the free part of the context window, with a minimum of 1. On 2026-12-02
// a full chat got max_tokens=1: the model wrote 1 thinking token, the answer stopped for length, and the run ended
// with nothing on the screen ("stuck on thinking").
// - Each request asks for at least MIN_ANSWER_TOKENS. pi compacts before this point (at the window less 16384), so
//   this is a safety net. If the chat is really too large, CatChat refuses it with an error that the student sees.
// - When the run is fully done (agent_settled), a last answer that stopped for length, or that has no text and no
//   tool call (only thinking), shows an error with what to do. Not at message_end: pi retries most length stops once
//   by itself (compact and continue), and then the message is not true.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { ALWAYS_THINKS, PROVIDER_ID } from "./config.ts";

export const MIN_ANSWER_TOKENS = 2048;
// An answer that stops for length with fewer output tokens than this had no room: the chat is too full.
const NO_ROOM_TOKENS = 100;

// The payload with max_tokens raised to the minimum. undefined: no change.
export function raiseMaxTokens(payload: unknown, modelMax?: number): unknown {
  const p = payload as { max_tokens?: number; max_completion_tokens?: number } | undefined;
  const key = typeof p?.max_tokens === "number" ? "max_tokens" : typeof p?.max_completion_tokens === "number" ? "max_completion_tokens" : undefined;
  if (!p || !key) return undefined;
  const floor = Math.min(MIN_ANSWER_TOKENS, modelMax ?? MIN_ANSWER_TOKENS);
  return (p[key] as number) < floor ? { ...p, [key]: floor } : undefined;
}

// A model in ALWAYS_THINKS with thinking off: ask for thinking (enable_thinking), so the thinking does not show as
// the answer. undefined: no change. Thinking on (reasoning_effort): no change.
export function thinkingPayload(payload: unknown, modelId: string | undefined): unknown {
  const p = payload as { reasoning_effort?: unknown; chat_template_kwargs?: Record<string, unknown> } | undefined;
  if (!p || typeof p !== "object" || !modelId || !ALWAYS_THINKS.some((re) => re.test(modelId))) return undefined;
  // enable_thinking false does not stop the thinking, so it changes to true too.
  if (p.reasoning_effort !== undefined || p.chat_template_kwargs?.enable_thinking === true) return undefined;
  return { ...p, chat_template_kwargs: { ...p.chat_template_kwargs, enable_thinking: true } };
}

export function lengthStopText(outputTokens: number | undefined): string {
  return (outputTokens ?? 0) < NO_ROOM_TOKENS
    ? "The answer stopped because the chat is too full for the model. Use /compact, or start a new chat. Then send your message again."
    : "The answer stopped because it got too long. To get the rest, send \"Continue\".";
}

export const NO_ANSWER_TEXT = "The model gave no answer. Send your message again, or select a different model.";

interface Last { stopReason?: string; errorMessage?: string; usage?: { output?: number }; content?: { type: string; text?: string }[] }

// CatChat refused the key (HTTP 401): an old key after the move to MindRouter (2026-12-21), or a revoked key.
// The OpenAI client puts the status first ("401 ..."). desktop/src/chat.ts has the same test.
export const KEY_TEXT = "Your CatChat key does not work. Sign in again: press Enter to open the sign-in.";
// No connection to CatChat after pi's retries (bin/settings.js: 5 tries, 90 s idle timeout). The same test as
// networkFailed in desktop/src/chat.ts. See src/md/plans/network-hardening.md.
export const NETWORK_TEXT = "Cannot connect to CatChat. Check your network and the MSU VPN, then press Enter to try again.";
// The same text as RETRY_PROMPT in desktop/src/App.tsx.
export const CONTINUE_PROMPT = "Continue. Your last answer stopped before it was complete.";
export const networkFailed = (error: string | undefined) =>
  /fetch failed|network.?error|connection.?(error|refused|lost)|other side closed|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|getaddrinfo|socket hang up|timed? ?out|terminated/i.test(error ?? "");

export const keyRejected = (error: string | undefined) => /\b401\b|Authentication Error|invalid api key|missing api key|token_not_found/i.test(error ?? "");

// The error for the last answer of a run that is done. undefined: no error.
export function endText(m: Last | undefined): string | undefined {
  if (!m) return undefined;
  if (m.stopReason === "error" && keyRejected(m.errorMessage)) return KEY_TEXT;
  if (m.stopReason === "error" && networkFailed(m.errorMessage)) return NETWORK_TEXT;
  if (m.stopReason === "length") return lengthStopText(m.usage?.output);
  const content = m.content ?? [];
  const answered = content.some((c) => (c.type === "text" && (c.text ?? "").trim()) || c.type === "toolCall");
  if (m.stopReason === "stop" && !answered) return NO_ANSWER_TEXT;
  return undefined;
}

export function registerAnswerRoom(pi: ExtensionAPI) {
  let last: Last | undefined;
  pi.on("before_provider_request", (event, ctx) => raiseMaxTokens(event.payload, ctx.model?.maxTokens));
  pi.on("before_provider_request", (event, ctx) => (ctx.model?.provider === PROVIDER_ID ? thinkingPayload(event.payload, ctx.model.id) : undefined));
  pi.on("agent_start", () => { last = undefined; });
  pi.on("message_end", (event) => {
    const m = event.message as Last & { role?: string };
    if (m.role === "assistant") last = m;
  });
  pi.on("agent_settled", (event, ctx) => {
    const text = event.aborted ? undefined : endText(last);
    last = undefined;
    // The desktop app (RPC mode) shows its own text and buttons for these two: "Sign In" and "Try Again" on the error.
    // A notice after the error hides them, because the app shows them only on the last item.
    if (ctx.mode === "rpc" && (text === KEY_TEXT || text === NETWORK_TEXT)) return;
    if (text) ctx.ui.notify(text, "error");
    if (text === KEY_TEXT && ctx.hasUI) ctx.ui.setEditorText(`/login ${PROVIDER_ID}`);
    if (text === NETWORK_TEXT && ctx.hasUI && !ctx.ui.getEditorText().trim()) ctx.ui.setEditorText(CONTINUE_PROMPT);
  });
}
