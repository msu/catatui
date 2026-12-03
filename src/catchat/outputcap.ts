// A limit on the text of each tool result. A large result stays in the chat, and pi sends the whole chat with each
// request. On 2026-12-02 an exam (51 Excel files) made chats of about 123k tokens, and each answer waited for the
// model to read all of it. This cut keeps the start and the end, and tells the agent what to do in its place.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const TOOL_OUTPUT_CHARS = 20_000;
const TAIL_CHARS = 4_000;

export const cutNote = (total: number) =>
  `[CatChat CLI cut this output: it has ${total} characters, and the limit is ${TOOL_OUTPUT_CHARS}. ` +
  "Read a smaller part (one sheet, a line range, one page), or write a script that does the work on all the files and prints only a short summary.]";

// The text parts of a result, cut to the limit in total. Images stay. undefined: no change.
export function capContent<T extends { type: string; text?: string }>(content: T[]): T[] | undefined {
  const total = content.reduce((n, c) => n + (c.type === "text" ? (c.text ?? "").length : 0), 0);
  if (total <= TOOL_OUTPUT_CHARS) return undefined;
  const text = content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
  const head = text.slice(0, TOOL_OUTPUT_CHARS - TAIL_CHARS);
  const tail = text.slice(-TAIL_CHARS);
  const cut = { type: "text", text: `${head}\n\n${cutNote(total)}\n\n${tail}` } as unknown as T;
  return [cut, ...content.filter((c) => c.type !== "text")];
}

export function registerOutputCap(pi: ExtensionAPI) {
  pi.on("tool_result", (event) => {
    const content = capContent(event.content as { type: string; text?: string }[]);
    return content ? { content: content as typeof event.content } : undefined;
  });
}
