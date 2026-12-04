# Feature: Feedback

Students send feedback about CatChat CLI and CatChat Desktop to the course staff. The client is in `src/catchat/feedback.ts`. The terminal command is in `src/catchat/feedback-command.ts`. The server is the feedback Worker. See [../infrastructure/feedback.md](../infrastructure/feedback.md).

## Client (feedback.ts)

- `feedback.ts` does not import pi, so the desktop app can load it.
- `FEEDBACK_URL`: the env var `CATCHAT_FEEDBACK_URL`, or the Worker URL (`https://catai-feedback.tight-wave-3e23.workers.dev`).
- `buildReport()` adds the CatChat CLI version (`package.json`) and the os (`platform release arch`). It checks the same limits as the Worker (`LIMITS`: text 5000 characters, conversation 1 MB, screenshot 4 MB, error 64 KB, diagnostics 256 KB), and throws an error in STE.
- The `app` field is `catchat-cli` or `catchat-desktop`. The Worker also accepts `catatui` and `catai` from old clients.
- The kind `error` needs the `error` field. Its text can be empty.
- `cleanTrace()`: the home folder in each path becomes `~`, so the user name does not go out. The text stops at 64 KB. The start (the message and the first frames) stays.
- `sendReport()` sends `POST /v1/report` with a 30 s timeout. It does not throw. It gives `{ id }` or `{ error }`.
- `netId()`: the part of the CatChat key alias before the first `_`. If it is not a NetID, it gives undefined.
- `conversationText()`: the student and assistant text and the tool calls as markdown. It leaves out thinking and tool results. If the text is larger than 1 MB, it keeps the end.

## Terminal (/feedback)

CatChat CLI keeps the last error in memory:

- A model or provider error: `message_end` with an assistant message that has `stopReason` "error". The text has the provider, the model, the time, and `errorMessage`.
- A failed compaction: `session_compact_failed` that is not aborted.
- pi gives extensions no event for an extension error. A tool error is a normal result for the model. CatChat CLI does not keep these.

The questions:

1. If there is a last error, CatChat CLI shows the cleaned trace and asks "Attach the last error (<first line>)?". If the student attaches it, the report has the kind `error`, and the text can be empty. After a send, CatChat CLI forgets the error.
2. The student types the feedback. If the text is empty and there is no error, CatChat CLI sends nothing.
3. If there is a conversation, CatChat CLI asks "Attach this conversation?". The question shows the size and the first lines.
4. If there is a NetID, CatChat CLI asks "Can we contact you about this? (sends your NetID: x)".
5. CatChat CLI sends the report, then shows "Thank you. Report <id> sent." or the error.

## Decisions

- Nothing goes out before the student answers each question. Escape at a question sends nothing.
- "No" is the first choice in each question, so Enter does not attach private data.
- With no UI (print mode), `/feedback` refuses.
- The conversation and the NetID are opt-in. The version, the os, and the model always go with the report.

## Desktop (CatChat Desktop)

The main process (`desktop/main.ts`) loads `feedback.ts` with jiti, as it loads `store.ts`.

- Help > Send Feedback... opens the form with the kind `feedback`.
- CatChat Desktop has no thumbs-down button. The Worker still accepts the kind `thumbs-down`, and the database keeps the old reports.
- The form has a text box and these boxes. Each box has a Preview button. A tick also shows the preview. Only the request log box is ticked when the form opens:
  - "Attach this conversation". It shows only if there is a conversation. A preview shows the first 30 lines, and "Show all" expands it.
  - "Attach a screenshot of this window". The main process takes the screenshot before the form is drawn, so the form is not in the image. If the PNG is larger than 4 MB, the main process makes it smaller.
  - "Attach the request log (timing only, no messages)": the last 20 requests. It is ticked at the start, because it has no text. See [diagnostics.md](diagnostics.md).
  - "Attach the raw stream of the last requests (has model output)".
  - "You can contact me (NetID: x)". It shows only if there is a NetID.
- The preview is beside the form (a wide layout). In a window narrower than 760 px, it goes below the form.
- Send: the main process calls `buildReport` and `sendReport`. The form shows "Thank you. Report <id> sent." or the error. If the send fails, the form keeps the text.
- Nothing goes out before the student clicks Send. The renderer sends only the ticks and the text. The conversation, the screenshot, and the diagnostics stay in the main process.

## Error Reports (CatChat Desktop)

- Each red error item in the chat has "Report this error". It opens the form with the kind `error` and the title "Report This Error".
- The main process makes the trace with `cleanTrace` (the home folder becomes `~`). The sources:
  - A model or server error: the error text of the answer (the renderer sends it). The conversation stops at that answer.
  - A CatChat CLI crash: the exit code, the signal, and the last 100 lines of the CatChat CLI stderr output (main.ts keeps them).
  - An error in the main process: the stack of the last `uncaughtException` or `unhandledRejection`.
  - An error in the window: the stack from `error`, `unhandledrejection`, or the React error boundary.
- The form shows the trace in the preview column (a wide layout). The trace is always in an error report, because it is the reason for the report. The student reads it before Send.
- The text can be empty. The conversation, the screenshot, the raw stream, and the NetID are opt-in, as in the other reports.
- Nothing opens and nothing is sent automatically. An error shows only a notice with the button.
