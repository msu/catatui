# Feature: Models

The values are in `src/catchat/config.ts`. The model list comes from CatChat (`src/catchat/models.ts`).

## Decisions

- MindRouter (the CatChat API from 2026-12-21) has aliases. UIT points each one at the newest model of a family, so the app ids do not change when UIT adds a model. The test server had `-newest` aliases (`qwen-newest`, `gpt-newest`, `gemma-newest`, `mistral-newest`, `meta-newest`, 2026-12-14). The live model page (`MODELS_PAGE`, `https://catchat-api.msu.montana.edu/models`, 2026-12-23) has `-latest` aliases: `qwen-dense-latest` (Qwen3.8-27B), `qwen-moe-latest` (qwen4-35b-a3b), `gpt-latest` (gpt-oss:20b), `gemma-moe-latest` (gemma4-26b-a4b), `glimmer-latest`. The lists have both names. `gpt-oss:120b` and `gemma4-31B-it` are not on the live page.
- The model for a job is the first id in a list that CatChat has (`pickModelId`): `MAIN_MODELS` (`qwen-newest`, `qwen-dense-latest`, then `Qwen3.8-27B`) for the start and desktop chat titles, `FAST_MODELS` (`gemma-newest`, `gemma-moe-latest`, then `gemma4-26b-a4b`) for the auto mode judge and suggestions.
- `/help` links to the model page.
- pi's model after `/login catchat` is the `MAIN_MODELS` pick from the new model list (`refreshModels` sets it).
- At the start, CatChat CLI keeps a model that the student saved with `/model`. If there is none, it uses the first match in `PREFERRED_MODELS` (the aliases, then the old ids). If nothing matches, the first model with tools.
- MindRouter `/v1/models` gives `context_length` and `capabilities` (`tools`, `thinking`, `multimodal`, `embeddings`). CatChat CLI uses them and does not call `/model/info`. It hides embedding models. It lists models with no tools last, with the note "No tools". It has no output limit, so `maxTokens` is half the context window (at most `MAX_OUTPUT_TOKENS`).
- An alias note is "Now <target>." and the note of the target model.
- CatChat CLI hides alias names that are not the real model (for example "opus"). It also hides embedding models, because they cannot chat. The patterns are in `HIDDEN_MODELS`.
- `/model` shows a short note for each model: the maker and type, then the result of a small tool-call test on 2026-10-28. The test is a guide only.
- The note is the pi model name. pi 1.5 shows the name after the id in `/model`, so the name does not repeat the id. Ctrl+P model cycling shows the note, not the id.
- CatChat does not give model descriptions, so the notes are written by hand. The README and the website have the same list.
- CatChat does not tell what `muse-glimmer:30b` and `nimble:9b` are. Their notes say "Unknown Model".
- CatChat CLI does not change the pi thinking default (`medium`).
- Thinking "off" on MindRouter (live test, 2026-12-23): Qwen3.8-27B (`qwen-dense-latest`) thinks on each request. With no thinking request, and also with `enable_thinking: false`, MindRouter puts the thinking in the answer text and removes the `</think>` tag. With `reasoning_effort` or `enable_thinking: true`, it sends the thinking apart (`reasoning_content`). So for the ids in `ALWAYS_THINKS` (config.ts), `thinkingPayload` (answer-room.ts) adds `chat_template_kwargs: {enable_thinking: true}` when thinking is off, and pi shows the thinking as a thinking block. CLI and Desktop both use it.
- `qwen-moe-latest` and `gemma-moe-latest` do not think when thinking is off. `gpt-latest` always sends `reasoning_content`. These get no change.

## Subtleties

- If CatChat does not give a context window, CatChat CLI uses 65536 tokens (`DEFAULT_CONTEXT_WINDOW`). On 2026-12-02, `/v1/model/info` had no limits for Qwen3.8-27B. With the old value 32768, the system prompt and the tools (about 10.6k tokens) and the compaction reserve (16384) left almost no room, and pi sent `max_tokens=1`. CatChat accepted a 93187-token prompt for this model.
- If CatChat does not give a max output, CatChat CLI uses 8192 tokens (`DEFAULT_MAX_TOKENS`).
- CatChat reports 983k for Qwen. This value is not confirmed.
- LiteLLM (before the switch): CatChat CLI reads the limits from `/v2/model/info` and `/v1/model/info`, only when `/v1/models` has no `context_length`. Both are optional. The CatChat staff said that `/v2` has the real data. On 2026-12-02, a staff key got the Qwen limits from `/v1`, but a student key did not.
- A model name can have more than one entry (LiteLLM deployments and fallbacks) with different limits, for example `gemma4-31B-it`: 245760 and 262144. CatChat CLI uses the smallest value of each limit (`mergeInfo`), because a request can go to any entry.
- Each model info request stops after 20 seconds.
- pi sends the thinking level as `reasoning_effort`. On 2026-11-03, gpt-oss followed it and Qwen did not (see desktop.md).

## Max output

CatChat CLI limits `maxTokens` to `MAX_OUTPUT_TOKENS` (32768, `config.ts`). CatChat reports the full context window as the max output. pi then asked for up to the full window less the input, for example `max_tokens=878590`. A LiteLLM fallback model with a 262144-token window refused it (2026-12-02). pi's input estimate is also lower than the real count, so a request near the window can go 1 token over.

## Context window

CatChat CLI reports at most `MAX_CONTEXT_WINDOW` (80000, `config.ts`) as the context window of a model. pi compacts when the context passes the window less its reserve (16384), so pi compacts at about 64k tokens. pi also checks this before each answer in a run, not only at the end. pi sends the whole chat with each request, and the model reads all of it before the first token. On 2026-12-02, exam chats of about 123k tokens waited many minutes for each answer. The `/context` grid and the footer percent use this window too.

## Tool output

`outputcap.ts` cuts the text of each tool result to 20000 characters (`TOOL_OUTPUT_CHARS`). It keeps the start and the last 4000 characters, with a note that tells the agent to read a smaller part or to write a script. `excel_read` gives at most 20000 characters, and its description tells the agent to use a script for many files.

All tool results of one step (one answer can call many tools at once) get at most 40000 characters in total (`STEP_OUTPUT_CHARS`). When less than 2000 (`MIN_OUTPUT_CHARS`) is left, the next results of the step are only a note: "CatChat CLI left out this output". A floor of 2000 for each result let 51 parallel reads add about 155k characters. The count starts again at `turn_start`. On 2026-12-02 one answer read 6 CSV files, and the next prompt went from 13k to 93k tokens. Numbers in a CSV are about 1.5 characters for each token, but pi estimates 3.5 (pi-ai, for `max_tokens`) or 4 (compaction), so pi did not see that the chat was full.

## Answer room

pi sets `max_tokens` to the free part of the context window less 4096, with a minimum of 1. On 2026-12-02 a full chat got `max_tokens=1`. The model wrote 1 thinking token, the answer stopped for length, and the run ended with nothing on the screen. Students saw this as "stuck on thinking".

- `answer-room.ts` raises `max_tokens` to at least 2048 (`MIN_ANSWER_TOKENS`), but not more than the max output of the model. pi compacts before this point, so this is a safety net. If the chat is really too large, CatChat refuses it with an error that the student sees.
- When the run is fully done (`agent_settled`, not aborted), CatChat CLI checks the last answer:
  - It stopped for length: an error. With fewer than 100 output tokens, the error says that the chat is too full (use /compact). Else it says to send "Continue".
  - It stopped with no text and no tool call (only thinking): "The model gave no answer".
- The check is not at `message_end`, because pi retries most length stops once by itself: it compacts and continues (`isRecoverableLength`). Then the message is not true.
- `answer-room.ts` runs before the request log, so the log shows the `max_tokens` that goes to CatChat.
