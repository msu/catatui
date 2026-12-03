// CatChat endpoints and defaults. Change these for a different deployment.

export const PROVIDER_ID = "catchat";
export const CATCHAT_API = "https://catchat-api.msu.montana.edu";
export const CATCHAT_ACCESS = "https://catchat-access.msu.montana.edu";
// The key name for SSO sign-in. CatChat names the key <username>_catatui.
// TODO: the old name stays until the CatChat team confirms that a new client name works.
export const CLIENT_NAME = "catatui";

// Tools that change a file. sandbox.ts, permissions.ts, and undo.ts treat them all like "write".
// move, copy, delete, and mkdir are in files.ts. toolPaths gives the paths that each one changes.
export const CHANGE_TOOLS = ["edit", "write", "editor_edit", "excel_write", "pptx_write", "pptx_edit", "docx_write", "pdf_write", "move", "copy", "delete", "mkdir"];
// Tools that read a file. The sandbox checks their path.
export const READ_TOOLS = ["read", "grep", "find", "ls", "excel_read", "pptx_read", "pdf_read", "docx_read", "a11y_check"];

// The paths in a file tool call (READ_TOOLS and CHANGE_TOOLS). move and copy have "from" and "to".
// No path: the tool uses the project folder (for example "ls").
export function toolPaths(toolName: string, input: Record<string, unknown>): string[] {
  if (toolName === "move" || toolName === "copy") return [String(input.from ?? ""), String(input.to ?? "")];
  return input.path === undefined ? [] : [String(input.path)];
}

// The git tools (gittools.ts). permissions.ts asks before the change and remote tools.
export const GIT_READ_TOOLS = ["git_status", "git_diff", "git_log"];
export const GIT_CHANGE_TOOLS = ["git_init", "git_commit", "git_restore"];
export const GIT_REMOTE_TOOLS = ["git_clone", "git_pull", "git_push"];

// Used when CatChat does not report model limits. /v1/model/info has no limits for some models (Qwen3.8-27B on
// 2026-12-02). With 32768, the system prompt and the tools (about 10.6k tokens) and pi's compaction reserve (16384)
// left almost no room, compaction could not make the chat fit, and pi sent max_tokens=1. CatChat accepted a
// 93187-token prompt for Qwen3.8-27B, so 65536 is safe for it.
export const DEFAULT_CONTEXT_WINDOW = 65536;
export const DEFAULT_MAX_TOKENS = 8192;

// The most output tokens that CatChat CLI asks for in one request (max_tokens). CatChat reports the full context window
// as the max output, so pi asked for up to 878590 tokens. Then a model with a smaller window (a LiteLLM fallback)
// refused the request, and a thinking loop could run for a very long time.
export const MAX_OUTPUT_TOKENS = 32768;

// The most context tokens that CatChat CLI reports for a model. pi compacts when the context passes the window less
// 16384 (its reserve), so with 80000, pi compacts at about 64k tokens, also in the middle of a run. A large context
// makes each answer slow, because the model reads all of it again: on 2026-12-02, chats of about 123k tokens
// waited many minutes in an exam. This is also the window for the /context grid and the footer percent.
export const MAX_CONTEXT_WINDOW = 80_000;

// pi selects this model after /login catchat.
// This must be the exact CatChat model id. If CatChat renames it, pi asks the student to use /model after /login.
export const DEFAULT_MODEL = "Qwen3.8-27B";

// At startup, the first match in this list becomes the model, if the student did not save one with /model.
// Qwen is first by choice. The rest are in order from a tool-call test on 2026-10-28 (read, edit, and no edit when told not to).
export const PREFERRED_MODELS = [/^qwen3\.\d+-27b$/i, /^gpt-oss:120b$/, /^gemma4-31b/i];

// Notes shown after the model id in /model. Keys are CatChat model ids. Keep them short: /model shows one line.
// Each note gives the maker and type, then the result of a small tool-call test on 2026-10-28. The test is a guide only.
// CatChat does not describe muse-glimmer and nimble. Ask RCI, then update the notes.
// The README and docs/index.html have the same list. Change all three together.
export const MODEL_NOTES: Record<string, string> = {
  "Qwen3.8-27B": "Alibaba. General and coding model, with thinking. Recommended. Passed all tool tests.",
  "gpt-oss:120b": "OpenAI open-weight model, with thinking. Good for coding. Passed all tool tests. Fastest.",
  "gemma4-31B-it": "Google. General model, long context. Good for coding. Passed all tool tests.",
  "muse-glimmer:30b": "Unknown Model. Passed all tool tests, but very slow.",
  "nimble:9b": "Unknown Model.",
  "mistral-small:24b": "Mistral. General chat model. Weak at file edits.",
  "llama3.1:8b": "Meta. Small general model. Can change files when you do not ask.",
  "codegemma:7b": "Google. Code completion model. Not for agent work. Can change files when you do not ask.",
  "medgemma:4b": "Google. Medical model for text and images. Not for coding.",
  "Goedel-Prover-V2": "Theorem prover (Lean). Not for general coding.",
};

// CatChat lists some alias names (for example "opus") that are not the real model. Hide them in /model.
// Add a pattern here if a new alias shows up.
// Embedding models cannot chat, so hide them too.
export const HIDDEN_MODELS = [/claude/i, /opus/i, /sonnet/i, /haiku/i, /embed/i];
