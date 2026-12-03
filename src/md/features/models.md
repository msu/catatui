# Feature: Models

The values are in `src/catchat/config.ts`. The model list comes from CatChat (`src/catchat/models.ts`).

## Decisions

- The default model is `Qwen3.8-27B`. It passed all tool-call tests.
- At the start, CatChat CLI keeps a model that the student saved with `/model`. If there is none, it uses the first match in `PREFERRED_MODELS`.
- CatChat CLI hides alias names that are not the real model (for example "opus"). It also hides embedding models, because they cannot chat.
- `/model` shows a short note for each model: the maker and type, then the result of a small tool-call test on 2026-10-28. The test is a guide only.
- The note is the pi model name. pi 1.5 shows the name after the id in `/model`, so the name does not repeat the id. Ctrl+P model cycling shows the note, not the id.
- CatChat does not give model descriptions, so the notes are written by hand. The README and the website have the same list.
- CatChat does not tell what `muse-glimmer:30b` and `nimble:9b` are. Their notes say "Unknown Model".
- CatChat CLI does not change the pi thinking default (`medium`).

## Subtleties

- If CatChat does not give a context window, CatChat CLI uses 32768 tokens.
- CatChat reports 983k for Qwen. This value is not confirmed.
- It is not confirmed that CatChat sends the thinking level to the model.

## Max output

CatChat CLI limits `maxTokens` to `MAX_OUTPUT_TOKENS` (32768, `config.ts`). CatChat reports the full context window as the max output. pi then asked for up to the full window less the input, for example `max_tokens=878590`. A LiteLLM fallback model with a 262144-token window refused it (2026-12-02). pi's input estimate is also lower than the real count, so a request near the window can go 1 token over.

## Context window

CatChat CLI reports at most `MAX_CONTEXT_WINDOW` (80000, `config.ts`) as the context window of a model. pi compacts when the context passes the window less its reserve (16384), so pi compacts at about 64k tokens. pi also checks this before each answer in a run, not only at the end. pi sends the whole chat with each request, and the model reads all of it before the first token. On 2026-12-02, exam chats of about 123k tokens waited many minutes for each answer.

## Tool output

`outputcap.ts` cuts the text of each tool result to 20000 characters (`TOOL_OUTPUT_CHARS`). It keeps the start and the last 4000 characters, with a note that tells the agent to read a smaller part or to write a script. `excel_read` gives at most 20000 characters, and its description tells the agent to use a script for many files.
