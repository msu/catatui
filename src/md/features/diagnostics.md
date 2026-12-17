# Feature: request log and Diagnostics

The request log records the timing of each model request. The CatChat Desktop Diagnostics window shows the log, the errors, and a network test. Use them to find the cause when a model is slow or stops ("Thinking" with no more text).

## Request log

- The code is in `src/catchat/reqlog.ts`. Only the CatChat CLI command loads it (`CATCHAT_CLI=1`), also in the desktop app.
- File: `~/.catchat/logs/requests.jsonl`, one JSON line for each request. At 2 MB, it moves to `requests.1.jsonl`.
- While a request runs, `logs/live-<pid>.json` has the same record. CatChat CLI writes it once a second, also while no data comes.
- The log has no message text. It has the app (`catchat-cli` or `catchat-desktop`), the version, the model, `max_tokens`, the payload size, the number of messages, and these values:
  - `ttfbMs`: the time to the HTTP answer. `firstChunkMs`, `firstThinkingMs`, `firstTextMs`: the time to the first chunk, thinking, and text.
  - `maxGapMs`: the longest time with no chunk. In a live record, `gapMs` is the time since the last chunk.
  - `fields`: the characters in each raw delta field from the server (`reasoning_content`, `reasoning`, `content`).
  - `toolCallDeltas`: the number of tool call chunks.
  - `uiThinkingChars`, `uiTextChars`: the characters that pi gave to the screen.
  - `status`, `durationMs`, `finish`, `promptTokens`, `completionTokens`, `stopReason`, `error` (at most 2000 characters).
  - `contextWindow` (`window=` in the text line): the context window that CatChat CLI uses for the model.
- `id`: the request id. CatChat CLI sends it to CatChat in the `X-CatChat-Request-Id` header. The User-Agent is `catchat-desktop/<version>` (or `catchat-cli/<version>` in the terminal), then the User-Agent of pi, or `pi/<pi version>`. Give the id to the CatChat staff, so they can find the request in the LiteLLM logs. Ask the CatChat staff if the LiteLLM logs show this header.
- `errorKind`: a short code for the error (`context_window`, `max_tokens`, `rate_limit`, `timeout`, `aborted`, `network`, `http_<status>`, `other`).
- `logs/samples.json`: the first 20 and the last 20 raw chunks of the last 5 requests, each cut to 500 characters. They contain the model output, not the prompt. They stay on the computer, unless the student attaches them to a report.
- pi stops a stream after 5 minutes with no data (`httpIdleTimeoutMs`, default 300000).
- The hooks are the pi events `before_provider_headers`, `before_provider_request`, `after_provider_response`, `provider_stream_event`, `message_update`, and `message_end`.

## How to read it

- A large `maxGapMs`: the server sent nothing for that time. The cause is on the server (queue or load).
- Many raw thinking characters, but few `uiThinkingChars`: pi or the app lost the text. The cause is in the client.
- `status` 400 with `max_tokens` near the context window: see "Max output" in [models.md](models.md).
- `finish=length` with `max_tokens` very small and `promptTokens` near `window`: the chat was full. See "Answer room" in [models.md](models.md). If `promptTokens` is much more than `window`, the window in CatChat CLI is too small for the model.

## Diagnostics window (CatChat Desktop)

Help > Diagnostics. It reads the files once a second (`diag-read` in `desktop/main.ts`).

- Requests: one row for each request (the last 200, and the requests that run now), newest first. Red: an error. Amber: a gap of 20 seconds or more, or thinking that did not get to the screen.
- Errors: the errors of this window, of the main process (the last 50), and the last CatChat CLI crash.
- Network: "Test the connection" gets the model list 3 times, then asks the current model for a 1-token answer. The 1-token time includes the wait on the model server. Each request stops after 120 seconds. The test sends no chat text.
- Raw stream: `samples.json`.
- CatChat CLI output: the last stderr lines of CatChat CLI.
- "Copy All" puts a text report on the clipboard. "Open the Log Folder" opens `~/.catchat/logs`.

## Working timer and Stop and Retry

- While the agent works, the chat shows "Working 0:42". If no event comes for 20 seconds and no tool runs, it shows "No data from the model for 0:20".
- After 60 seconds with no data, the "Stop and Retry" button shows (before pi's 90-second idle timeout, `bin/settings.js`). A screen reader hears "The model stopped sending. Use Stop and Retry." one time. It stops the request, waits until pi stops, then sends "Continue. Your last answer stopped before it was complete."
- While a pi compaction runs, the line shows "Compacting the chat" with a timer, and no stall note and no "Stop and Retry".
- pi retries a failed request 5 times (after 2, 4, 8, 16, and 32 seconds; `bin/settings.js`). The answer shows "The model had an error. Retrying (1 of 5)...". All tries share one row. If a retry works, it says so. If all tries fail or the run ends first, the error shows again. See [../plans/network-hardening.md](../plans/network-hardening.md).

## Model errors in plain words

`explainError` (`desktop/src/chat.ts`) changes the known CatChat errors (context window, `max_tokens`, 429, 502 to 504, 401, network, timeout) to one line that says what to do. The full error is under "Details".

## Reports (Send Feedback and Report this error)

- "Attach the request log (timing only, no messages)": the last 20 lines of the log. It is ticked at the start.
- "Attach the raw stream of the last requests (has model output)": `samples.json`. It is not ticked at the start.
- The two go in the `diagnostics` field of the report. The main process cuts it to 200000 characters, and the Worker takes at most 256 KB. An old Worker ignores the field. Deploy the Worker first (see [../infrastructure/feedback.md](../infrastructure/feedback.md)).

## Timing upload and dashboard

- Opt-in: "Share request timing with the course staff" (Request timing) in the CatChat Desktop Settings (`"shareTimings": true` in `catchat.json`). Off by default.
- After each request, CatChat CLI keeps the timing. It sends the timings to the feedback Worker (`POST /v1/timings`) when 10 wait, after 60 seconds, and when CatChat CLI stops. A failed upload keeps at most 100 records for the next try.
- The upload has the numbers, the model, and `errorKind`. It has no message text, no error text, and no NetID. It has a random install id (`installId` in `catchat.json`), so the staff can see if the stalls come from one computer or from many.
- The Worker keeps the timings for 30 days.
- Dashboard: `GET /dashboard?key=<DASH_KEY>&hours=3` on the Worker. It shows the requests by model (p50 and p95 time to the first chunk, stalls of 30 s or more, errors), a bar for each 5 minutes, and the last errors and stalls. It refreshes each 30 seconds.
