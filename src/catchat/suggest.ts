// Suggestions in the message box: while the student types, a fast model completes the message.
// The terminal program (suggest-editor.ts) and the desktop app (desktop/main.ts) use this request.
// See src/md/features/suggest.md.
// This file does not import pi, so the desktop app can load it without loading pi.

import { CATCHAT_API, FAST_MODELS, pickModelId } from "./config.ts";
import { readSettings } from "./settings.ts";
import { knownModelIds } from "./store.ts";

// gemma4 answers in about 0.5 s. Qwen and gpt-oss think first, so they are too slow for this.
// FAST_MODELS: gemma-newest on MindRouter, gemma4-31B-it on LiteLLM.
const suggestModel = () => pickModelId(knownModelIds(), FAST_MODELS);
// The pause in typing before a request.
export const SUGGEST_DELAY_MS = 450;

// "suggest" in catchat.json: off by default. true turns it on.
// Off by default since 0.9.2: on 2026-12-02 a class sent one request for each pause in typing, and it added load
// to CatChat during an exam. The student turns it on with /suggest on or in the CatChat Desktop Settings.
export const suggestOn = () => readSettings().suggest === true;

// Only for a message of 3 or more characters, and not for /commands or !shell commands.
export const wantsSuggestion = (text: string) => text.trim().length >= 3 && !/^\s*[/!]/.test(text);

const SYSTEM = "A student types a message to an AI coding and study assistant at Montana State University. " +
  "Complete the message with the most likely next words (at most 10). Reply with the full message: the student's text exactly as given, then the new words. " +
  "No quotes and no explanation. If the message looks complete, reply with the student's text only.";

// The rest of the message (one line), or "" if there is no suggestion or the request fails.
// context: the last answer of the assistant (the student often answers it).
export async function fetchSuggestion(text: string, context: string | undefined, key: string, signal?: AbortSignal): Promise<string> {
  if (!wantsSuggestion(text)) return "";
  try {
    const res = await fetch(`${CATCHAT_API}/v1/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: suggestModel(), max_tokens: 40, temperature: 0.2,
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: `${context ? `The assistant said before: ${String(context).slice(-600)}\n\n` : ""}The student's text: ${text}` },
        ],
      }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(4000)]) : AbortSignal.timeout(4000),
    });
    if (!res.ok) return "";
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const full = data?.choices?.[0]?.message?.content?.replace(/^["']|["']$/g, "") ?? "";
    // Only a continuation of the exact text. One line.
    return full.startsWith(text) ? full.slice(text.length).split("\n")[0].replace(/\s+$/, "") : "";
  } catch {
    return "";
  }
}
