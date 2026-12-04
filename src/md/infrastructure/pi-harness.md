# pi Harness

## Decisions

- CatChat CLI is an extension to pi, not a new agent. pi has a terminal UI, tools, sessions, and an extension API for providers, commands, tools, flags, and events.
- `package.json` sets an exact pi version, because CatChat CLI uses pi internals. Update pi on purpose, then test.
- `bin/catchat.js` sets the pi agent folder to `~/.catchat`, so a plain pi install keeps its own settings. At the first start, `bin/migrate.js` copies `~/.catatui` to `~/.catchat`.
- `bin/catchat.js` sets `CATCHAT_CLI=1`. The extension changes pi behavior only with this value.
- `bin/catchat.js` gives pi `--use-theme msu-light/msu`. pi then selects `msu-light` on a light terminal and `msu` on a dark terminal.
- `bin/catchat.js` sets `hideThinkingBlock` in `settings.json` if the key is not there. Ctrl+T shows the thinking blocks.
- `catchat update` and `catchat --update` run the CatChat CLI update. Without this, pi runs `pi update`, which does not work for CatChat CLI.
- `bin/catchat.js` sets `PI_SKIP_VERSION_CHECK=1`, so pi does not show "Update Available ... Run pi update". Students cannot update pi, because `package.json` sets the pi version.
- After a CatChat CLI update changes the pi version, pi shows its changelog one time. `bin/catchat.js` sets `lastChangelogVersion` in `settings.json` to the pi version, so pi does not show it. The changelog is about pi, not CatChat CLI.
- pi sends one anonymous request with its version to pi.dev at the first start of a new install (`enableInstallTelemetry`). pi also sends it when it shows the changelog, so CatChat CLI stops that second request. CatChat CLI does not change the first request.

## Changes to pi Internals

pi has no public API for these behaviors. If a pi update removes an internal, CatChat CLI falls back to the normal pi behavior.

| Internal | File | Change |
|---|---|---|
| `defaultModelPerProvider` | `src/catchat/index.ts` | Add `catchat`. Without it, pi shows "no default model is configured" after `/login`. |
| `InteractiveMode.prototype.showWarning` | `bin/catchat.js` | Hide "No models available" and open `/login catchat` at once. |
| `InteractiveMode.prototype.showError` | `bin/catchat.js` | Hide "This operation was aborted" when the student closes the sign-in with Escape. |

## Subtleties

- pi shows the extension under `[Extensions]` with the name of the folder that holds `index.ts`. So the folder name is `src/catchat`.
