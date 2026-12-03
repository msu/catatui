// A limit on the text of tool results. A large result stays in the chat, and pi sends the whole chat with each
// request. On 2026-12-02 an exam (51 Excel files) made chats of about 123k tokens, and each answer waited for the
// model to read all of it. This cut keeps the start and the end, and tells the agent what to do in its place.
// - Each result: at most TOOL_OUTPUT_CHARS.
// - All results of one step (one model answer can call many tools at once): at most STEP_OUTPUT_CHARS. On
//   2026-12-02 one answer read 6 CSV files, and the next prompt went from 13k to 93k tokens. Numbers in a CSV are
//   about 1.5 characters for each token, but pi estimates 3.5, so pi did not see that the chat was full.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const TOOL_OUTPUT_CHARS = 20_000;
export const STEP_OUTPUT_CHARS = 40_000;
// A result gets at least this much, also when the other results of the step used the step limit.
export const MIN_OUTPUT_CHARS = 2_000;
const TAIL_CHARS = 4_000;

export const cutNote = (total: number, limit: number) =>
  `[CatChat CLI cut this output: it has ${total} characters, and the limit is ${limit}` +
  (limit < TOOL_OUTPUT_CHARS ? ", because the other tool results of this step are large" : "") + ". " +
  "Read a smaller part (one sheet, a line range, one page), or write a script that does the work on all the files and prints only a short summary.]";

const textChars = (content: { type: string; text?: string }[]) =>
  content.reduce((n, c) => n + (c.type === "text" ? (c.text ?? "").length : 0), 0);

// The text parts of a result, cut to the limit in total. Images stay. undefined: no change.
export function capContent<T extends { type: string; text?: string }>(content: T[], limit = TOOL_OUTPUT_CHARS): T[] | undefined {
  const total = textChars(content);
  if (total <= limit) return undefined;
  const text = content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
  const tailChars = Math.min(TAIL_CHARS, Math.floor(limit / 4));
  const head = text.slice(0, limit - tailChars);
  const tail = text.slice(-tailChars);
  const cut = { type: "text", text: `${head}\n\n${cutNote(total, limit)}\n\n${tail}` } as unknown as T;
  return [cut, ...content.filter((c) => c.type !== "text")];
}

// The limit for the next result of a step, when the results before it in the step have `used` characters.
export const stepLimit = (used: number) => Math.max(MIN_OUTPUT_CHARS, Math.min(TOOL_OUTPUT_CHARS, STEP_OUTPUT_CHARS - used));

export function registerOutputCap(pi: ExtensionAPI) {
  let used = 0;
  pi.on("turn_start", () => { used = 0; });
  pi.on("tool_result", (event) => {
    const content = capContent(event.content as { type: string; text?: string }[], stepLimit(used));
    used += textChars((content ?? event.content) as { type: string; text?: string }[]);
    return content ? { content: content as typeof event.content } : undefined;
  });
}
