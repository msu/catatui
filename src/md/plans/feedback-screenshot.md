# Plan: Feedback With a Screenshot, and Error Collection (CatChat Desktop)

Status: not started (2026-12-03). The items in "What Exists" are built. The Steps are not built. The main process file is now `desktop/main.ts`.
Migration 0002 is now `0002_diagnostics.sql` (0.9.2), so the `source` migration needs a different number.

## What Exists

The base is done. See src/md/features/feedback.md and src/md/infrastructure/feedback.md.

- Worker `feedback/src/index.ts`: `POST /v1/report`, D1 table `reports`, R2 bucket `catai-feedback-shots` for the PNG.
- Limits: body 7 MB, screenshot 4 MB (decoded PNG), conversation 1 MB, error 64 KB. 10 reports per hour per IP hash.
- Help > Send Feedback... and "Report this error" open one form (desktop/src/App.jsx).
- main.js `feedback-open` takes the screenshot with `webContents.capturePage()` before the form draws.
  If the PNG is larger than 4 MB, main.js makes it smaller.
- The screenshot, the conversation, and the NetID are opt-in boxes. No box is ticked at the start.
- The renderer gets only a preview. The data stays in main.js until Send.
- Error sources that the form can attach now:
  - a model or server error (the renderer sends the text);
  - a catatui child crash (`c.lastCrash`: exit code, signal, last 100 stderr lines);
  - a main process `uncaughtException` or `unhandledRejection` (`lastMainError`);
  - a renderer `error`, `unhandledrejection`, or React error boundary (App.jsx, main.jsx).
- `cleanTrace()` changes the home folder to `~`.

## Gaps

1. The student cannot cover a part of the screenshot. It is all or nothing.
2. The `render-process-gone` handler in main.js only writes to the log. The student gets no report button.
   If the renderer is gone, the renderer cannot show a notice. main.js must show it.
3. No `app.on('child-process-gone')` handler (GPU, network service, utility processes).
4. No native crash dumps. main.js does not start `crashReporter`.
5. A hard crash of the main process loses `lastMainError`. Nothing is on disk for the next start.

## Options: Screenshot

- `webContents.capturePage()`: captures only the app window. No OS permission. The app uses it now. Keep it.
- `desktopCapturer.getSources()`: main process only. It captures screens and other windows.
  On macOS 10.15 and later, it needs the screen recording consent of the user.
  Source: https://www.electronjs.org/docs/latest/api/desktop-capturer
  Do not use it. It can capture other apps (email, grades), and it adds an OS permission dialog.
- Review and redact before Send:
  - Show the PNG on a `<canvas>` in the form. The student drags boxes. Each box is solid black.
  - Do not use blur. Text can show through a blur.
  - The renderer makes the covered PNG. main.js accepts it only if it is a PNG with the same width and
    height as the capture, and not larger than 4 MB. This is simpler than drawing in main.js.
  - The renderer then holds the send data for the screenshot. This is a small change to the current rule
    ("the data stays in main.js"). The student made the image, so the risk is low.

## Options: Size and Storage

- Workers request body: 100 MB on the Free and Pro plans. The 7 MB app limit is well below it.
  Source: https://developers.cloudflare.com/workers/platform/limits/
- D1: the max row, string, or BLOB is 2 MB. The max database is 10 GB (paid) or 500 MB (free).
  Source: https://developers.cloudflare.com/d1/platform/limits/
  So images must stay in R2, as now. A 1 MB conversation and a 64 KB error fit in one row.
- R2: a single upload can be up to 5 GiB. Source: https://developers.cloudflare.com/r2/platform/limits/
- Keep the 4 MB PNG cap. Optional later: JPEG or WebP to cut size. The Worker accepts only PNG now.

## Options: Error Collection

- `crashReporter.start({ submitURL, uploadToServer, compress, globalExtra })`. Call it early in main.js,
  before `ready`. The upload is a multipart POST with the minidump in the field `upload_file_minidump`, gzip by default.
  With `uploadToServer: false`, the dumps stay in `app.getPath('crashDumps')`.
  `crashReporter.getUploadedReports()` and `getLastCrashReport()` list them.
  Source: https://www.electronjs.org/docs/latest/api/crash-reporter
- `app` event `child-process-gone`: `details.type` (GPU, Utility, ...), `reason` (crashed, oom, killed,
  launch-failed, ...), `exitCode`, `name`. It does not include renderers.
  Source: https://www.electronjs.org/docs/latest/api/app
- `render-process-gone`: `details.reason` and `exitCode`, with the same reason values.
  Source: https://www.electronjs.org/docs/latest/api/structures/render-process-gone-details
- Sentry Electron SDK: main, renderer, and utility capture, User Feedback, and Session Replay.
  Source: https://docs.sentry.io/platforms/javascript/guides/electron/
- Self-hosted Sentry: 4 cores, 16 GB RAM (32 GB recommended), 20 GB disk. License FSL.
  Source: https://develop.sentry.dev/self-hosted/
- Sentry is not a fit. Either MSU runs a large server, or student data goes to a third party.
  Session Replay records the screen, so it is a FERPA risk.

## Privacy (FERPA)

- FERPA protects education records and the personally identifiable information in them.
  Source: https://studentprivacy.ed.gov/faq/what-ferpa
- A screenshot can show a student name, grades, code, or advising data (demo mode has Advising).
- I am not certain how MSU classifies these reports. Ask the MSU registrar or IT security.
- Rules for the design:
  - Nothing goes out without a click on Send. Keep this rule for errors and crashes too.
  - Each attachment is a separate box. No box is ticked at the start.
  - The student sees the exact screenshot (after the cover boxes) and the exact trace before Send.
  - Minidumps hold process memory, so they can hold chat text. Do not upload them by default.
  - Add a retention rule: delete reports and R2 objects after N days (for example 180).
  - Keep the data in the MSU Cloudflare account. If MSU wants on-premise, the Worker logic ports to a small Node server.

## Recommended Design

Extend the existing form and Worker. No new service.

1. Screenshot cover tool in the form: black boxes on a canvas, "Undo", "Clear".
2. main.js handles `render-process-gone` and `app.on('child-process-gone')` when the reason is not `clean-exit`.
   It keeps the details in a crash record. It shows `dialog.showMessageBox` with "Report this error" and "Close".
   On "Report this error", it reloads the window and opens the form with the crash record.
3. main.js writes the crash record to `userData/last-crash.json`. At the next start, the app shows one notice:
   "CatChat stopped the last time. Report this error?". This also covers hard main process crashes.
4. `crashReporter.start({ uploadToServer: false })`. The dumps stay local. v1 does not attach them.
   The crash record names the dump file, so staff can ask the student for it.
5. Worker: add a `source` field and column (model, renderer, child, main, catatui). Keep the kind `error`.
   Migration `0002_source.sql`.
6. Worker: add a daily Cron Trigger that deletes rows and R2 objects older than the retention period.
7. Keep the 10 per hour limit. The client shows one crash notice per crash type per session.

## Steps

1. Add the cover tool to the feedback form, and the PNG size check to `feedback-send` in main.js.
2. Add the `child-process-gone` and `render-process-gone` handlers and the dialog in main.js.
3. Add the `last-crash.json` write and the notice at the next start.
4. Add `crashReporter.start({ uploadToServer: false })` at the top of main.js.
5. Add migration 0002 and the `source` field to feedback.ts, the Worker, and the tests.
6. Add the retention Cron Trigger to wrangler.toml and the Worker.
7. Update src/md/features/feedback.md and src/md/infrastructure/feedback.md.
8. Ask MSU IT security about FERPA, the retention period, and the privacy text in the form.

## Not Verified

- Whether `dialog.showMessageBox` works while the only window has a dead renderer. Test it.
- Whether a minidump can hold chat text in practice. I assume yes, because a dump holds process memory.
- The cost of a Cron Trigger and R2 list and delete calls at this volume. Check the Cloudflare pricing pages.
