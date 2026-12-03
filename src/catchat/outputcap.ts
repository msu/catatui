// A limit on the text of tool results. A large result stays in the chat, and pi sends the whole chat with each
// request. On 2026-12-02 an exam (51 Excel files) made chats of about 123k tokens, and each answer waited for the
// model to read all of it. This cut keeps the start and the end, and tells the agent what to do in its place.
// - Each result: at most TOOL_OUTPUT_CHARS.
// - All results of one step (one model answer can call many tools at once): at most STEP_OUTPUT_CHARS. On
//   2026-12-02 one answer read 6 CSV files, and the next prompt went from 13k to 93k tokens. Numbers in a CSV are
//   about 1.5 characters for each token, but pi estimates 3.5 to 4, so pi did not see that the chat was full.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const TOOL_OUTPUT_CHARS = 20_000;
export const STEP_OUTPUT_CHARS = 40_000;
// When less than this is left of the step limit, a result is only a note. On 2026-12-02 a review found that a floor
// of 2000 for each result let 51 parallel reads add about 155k characters.
export const MIN_OUTPUT_CHARS = 2_000;
const TAIL_CHARS = 4_000;

export const cutNote = (total: number, limit: number) =>
  `[CatChat CLI cut this output: it has ${total} characters, and the limit is ${limit}` +
  (limit < TOOL_OUTPUT_CHARS ? ", because the other tool results of this step are large" : "") + ". " +
  "Read a smaller part (one sheet, a line range, one page), or write a script that does the work on all the files and prints only a short summary.]";

const textChars = (content: { type: string; text?: string }[]) =>
  content.reduce((n, c) => n + (c.type === "text" ? (c.text ?? "").length : 0), 0);

// The text parts of a result, cut to the limit in total. Images stay. undefined: no change.
export const leftOutNote = (total: number) =>
  `[CatChat CLI left out this output (${total} characters): the other tool results of this step used the limit of ${STEP_OUTPUT_CHARS} characters. ` +
  "Run this tool again in the next step, or write a script that does the work on all the files and prints only a short summary.]";

export function capContent<T extends { type: string; text?: string }>(content: T[], limit = TOOL_OUTPUT_CHARS): T[] | undefined {
  const total = textChars(content);
  if (total <= limit) return undefined;
  if (limit <= 0) return [{ type: "text", text: leftOutNote(total) } as unknown as T, ...content.filter((c) => c.type !== "text")];
  const text = content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
  const tailChars = Math.min(TAIL_CHARS, Math.floor(limit / 4));
  const head = text.slice(0, limit - tailChars);
  const tail = text.slice(-tailChars);
  const cut = { type: "text", text: `${head}\n\n${cutNote(total, limit)}\n\n${tail}` } as unknown as T;
  return [cut, ...content.filter((c) => c.type !== "text")];
}

// The limit for the next result of a step, when the results before it in the step have `used` characters.
// 0: nothing is left, so the result is a note only (capContent).
export function stepLimit(used: number): number {
  const left = STEP_OUTPUT_CHARS - used;
  return left < MIN_OUTPUT_CHARS ? 0 : Math.min(TOOL_OUTPUT_CHARS, left);
}

export function registerOutputCap(pi: ExtensionAPI) {
  let used = 0;
  pi.on("turn_start", () => { used = 0; });
  pi.on("tool_result", (event) => {
    const content = capContent(event.content as { type: string; text?: string }[], stepLimit(used));
    used += textChars((content ?? event.content) as { type: string; text?: string }[]);
    return content ? { content: content as typeof event.content } : undefined;
  });
}
