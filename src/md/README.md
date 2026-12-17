# CatChat CLI

CatChat CLI is a terminal coding agent for MSU students. It is an extension to the pi coding agent (`@earendil-works/pi-coding-agent`). It uses the MSU CatChat models. CatVibes is the MSU GUI client.

## Stack

- TypeScript extension in `src/catchat/`. pi loads it with jiti, so the project has no build step.
- `bin/catchat.js` starts pi with the extension, themes, and skills.
- Tests in `test/` use the Node test runner (`node:test`). They use no model and no network. To test the UI, run CatChat CLI in a terminal.

## Run

- To install the packages, run `npm install`.
- To run CatChat CLI, run `node bin/catchat.js`.
- To run the tests, run `npm test`.

## Files

- `bin/catchat.js`: the `catchat` command
- `bin/update.js`: `catchat --version` update check and `catchat --update`
- `bin/migrate.js`: the one-time move from `~/.catatui` to `~/.catchat` at the first start
- `bin/os-sandbox.js`, `bin/catchat.sb`: the macOS OS sandbox (see [features/sandbox.md](features/sandbox.md))
- `src/catchat/`: the pi extension. `index.ts` is the entry point.
- `src/md/`: the intent of this project
- `desktop/`: CatChat Desktop, the Electron app (see [features/desktop.md](features/desktop.md))
- `feedback/`: the feedback Worker (see [infrastructure/feedback.md](infrastructure/feedback.md))
- `mobile/`: the Flutter phone app for iOS and Android (see [features/mobile.md](features/mobile.md))
- `skills/`: the `simplified-technical-english` skill
- `themes/`: the `msu` and `msu-light` themes
- `assets/`: the logo (`logo.svg` is the source; `logo.png` is 256x256)
- `docs/`: the GitHub Pages site, the install scripts `install.sh` and `install.ps1`, and the hidden catai installers in `docs/catai/`
- `install.sh`, `install.ps1`: forwarders to the site for old installs
- `scripts/`: the public release script, the auto mode evaluation, the demo data, and the health report
- `test/`: the tests. `fake-pi.ts` is a small stand-in for the pi extension API.
- `tmp/`: scratch work, plans, and TODOs. Git ignores this folder.

## Rules

- Change `src/md` first, then change the code.
- Use STE (ASD-STE100 Simplified Technical English) for all files in `src/md`, and for comments and error messages.
- Increase the version in `package.json` for each release. `catchat --version` compares this value with GitHub.

## Subtleties

- CatChat CLI changes three pi internals. See [infrastructure/pi-harness.md](infrastructure/pi-harness.md) before you update pi.
- The order of the `tool_call` handlers is important: sandbox, then permissions, then undo. The first block stops the chain, so undo sees only allowed calls.
- The extension changes pi behavior only when `CATCHAT_CLI=1`. As a plain pi package, it does not change the theme, the model, or the permissions.

## File Index

- [features/sign-in.md](features/sign-in.md): SSO and pasted key sign-in, and the first start
- [features/models.md](features/models.md): default model, hidden models, and model notes
- [features/modes.md](features/modes.md): ask, plan, auto, and accept-edits modes, and the `/mode` panel
- [features/auto-mode.md](features/auto-mode.md): auto mode and the safety check (judge.ts), and the evaluation
- [features/sandbox.md](features/sandbox.md): limit on files outside the project folder
- [features/teaching-assistant.md](features/teaching-assistant.md): the `ta` option
- [features/ste.md](features/ste.md): Simplified Technical English option
- [features/undo.md](features/undo.md): the `/undo` command
- [features/context.md](features/context.md): the `/context` grid
- [features/idle-compact.md](features/idle-compact.md): compaction while the student is away
- [features/suggest.md](features/suggest.md): suggestions in the message box (Tab accepts)
- [features/excel.md](features/excel.md): the `excel_read` and `excel_write` tools
- [features/pptx.md](features/pptx.md): the `pptx_read`, `pptx_write`, and `pptx_edit` tools (MSU theme)
- [features/documents.md](features/documents.md): the `pdf_read`, `pdf_write`, `docx_read`, and `docx_write` tools
- [features/accessibility.md](features/accessibility.md): accessible documents, the `a11y_check` tool, and the accessible-documents skill
- [features/web.md](features/web.md): the `show_page` and `server` tools
- [features/help.md](features/help.md): the `/help` command and the header tip
- [features/feedback.md](features/feedback.md): the `/feedback` command and the feedback client
- [features/diagnostics.md](features/diagnostics.md): the request log and the CatChat Desktop Diagnostics window
- [features/desktop.md](features/desktop.md): the Electron desktop app
- [features/mobile.md](features/mobile.md): the Flutter phone app for iOS and Android (a CatChat chat client)
- [features/mobile-demo.md](features/mobile-demo.md): the plan for the phone app demo with mock data, and the demo video
- [features/mobile-demo-video.md](features/mobile-demo-video.md): the shot list, the voice script, the setup, and how to record the iPhone screen for the demo video
- [features/msu.md](features/msu.md): MSU context in the system prompt, and the class schedule question
- [features/new-project.md](features/new-project.md): the `new_project` tool
- [features/widgets.md](features/widgets.md): the `show_widget` tool and the inline widgets
- [features/advising.md](features/advising.md): the academic advising demo (mock transcript, requirements, and classes)
- [features/classes.md](features/classes.md): the classes demo (mock assignments, grades, syllabus, and course materials)
- [features/git.md](features/git.md): the git tools (dugite), the GitHub token, and the git safety settings
- [features/run.md](features/run.md): the `run` tool and the file tools (`move`, `copy`, `delete`, `mkdir`)
- [features/windows.md](features/windows.md): Windows with no Git for Windows (PowerShell in place of bash)
- [features/http-tool.md](features/http-tool.md): the `http` tool
- [features/screen.md](features/screen.md): header, footer, themes, and name
- [features/website.md](features/website.md): the GitHub Pages site
- [infrastructure/pi-harness.md](infrastructure/pi-harness.md): why pi, the launcher, and changes to pi internals
- [infrastructure/distribution.md](infrastructure/distribution.md): install scripts and updates
- [infrastructure/catai-install.md](infrastructure/catai-install.md): the hidden catai installers (Windows, macOS, Linux) for internal tests of CatChat Desktop
- [infrastructure/desktop-release.md](infrastructure/desktop-release.md): the release build of the CatChat Desktop installers (macOS and Windows)
- [infrastructure/fast-channel.md](infrastructure/fast-channel.md): the hidden CatChat Desktop fast channel (install from GitHub into `~/.catchat-desktop`)
- [infrastructure/feedback.md](infrastructure/feedback.md): the feedback Worker (Cloudflare, D1, R2), the request timings, and the dashboard

## Plans

- [plans/auto-mode.md](plans/auto-mode.md): the auto mode plan and the evaluation results (built, see features/auto-mode.md)
- [plans/desktop-update.md](plans/desktop-update.md): check for updates and update in CatChat Desktop (the earlier proposal; replaced by desktop-updater.md)
- [plans/desktop-updater.md](plans/desktop-updater.md): the custom Desktop updater with a signed feed (built, card-36; off until UIT gives the feed)
- [plans/network-hardening.md](plans/network-hardening.md): network failures in CLI and Desktop (built, card-35 and card-38)
- [plans/feedback-screenshot.md](plans/feedback-screenshot.md): feedback with a screenshot, and error collection in CatChat Desktop (not started)
