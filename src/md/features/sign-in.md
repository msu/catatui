# Feature: Sign-in

The code is in `src/catchat/auth.ts` and `src/catchat/device-link.ts`. From the MindRouter switch, the student approves the sign-in in the browser (the device link). Before the switch, the student makes a key on the key page and pastes it.

## Device link (MindRouter, from 2026-12-21)

The MindRouter device link is from UIT (Travis, 2026-12-17). The test server is `https://catchat-mindrouter.msu.montana.edu`.

1. `POST /api/v1/device-link/request` with `device_name` (the host name), `platform` (`mac`, `windows`, or `linux`), `client_version`, and `app_slug`. The reply has `approval_url`, `approval_token`, `device_code`, and `expires_at`.
2. The app opens `approval_url` in the browser and shows it. The student signs in with the MSU account and clicks Approve. After a sign-in, MindRouter sends the student back to the approval page (a cookie for 10 minutes).
3. The app polls `GET /api/v1/device-link/{approval_token}/status` every 3 seconds. The reply is `pending`, `approved`, `denied`, or `expired`. It has no key.
4. At `approved`, the app sends `POST /api/v1/device-link/{approval_token}/claim` with the `device_code`. The reply is `{apikey, expires_at}`. MindRouter makes the key at this time and gives it one time only. The key name is `Device: <device_name>`.
5. The app tests the key at `/v1/models`, then asks `/v1/me/limits` for the authenticated username. It saves the username when available, marks the credential as a device link, and uses `expires_at` as the expiry. If the date is missing, the app uses the 45-day estimate. A failed identity lookup does not prevent sign-in.

- App names (`DEVICE_LINK_APPS` in config.ts): `catchat-cli` and `catchat-desktop`. MindRouter refuses an app that is not on its allowlist (403).
- The gate (`deviceLinkApi` in config.ts): the device link starts at `MINDROUTER_SWITCH`, at `CATCHAT_API`. Before it, the old sign-in stays. `CATCHAT_DEVICE_LINK=test` uses the test server for a test before the switch. The host is fixed in the code, so a key cannot go to a different server.
- Limits: the link expires after 1 hour. The claim must come in 15 minutes after the approval. MindRouter refuses more than 10 requests in one minute from one address (429). The key uses the group expiry (45 days by default) and the group key limit.
- No connection while the app polls: the app tells the student one time, then tries again, each time later (up to 30 seconds). The claim gets 5 tries.
- The CLI sign-in has one step at a time (the human, 2026-12-23: the old screen showed the URL, the paste box, the VPN text, and the steps link at once):
  1. "Press Enter to open the browser. Sign in with your MSU account, then click Approve." and "Type p, then Enter, to paste a key instead." No URL, no link request yet.
  2. After Enter: the app asks for the link. pi's `onAuth` clears the dialog, shows the URL with its own "Cmd+click to open" line (Ctrl+click on Windows and Linux), and opens the browser. Under it: "Waiting for the approval in the browser..." and the "p" line. The URL shows only at this step, because the app calls `onAuth` only after Enter.
  3. "p" (at step 1 or 2) stops the wait and shows the paste step: the dashboard URL, the key steps, the MSU page with the steps (`KEY_HELP`), and the paste box. Other text at a prompt counts as a pasted key.
- The VPN text shows only if CatChat does not answer (the "No connection" notice, or the error of the link request).
- pi draws the dialog title ("Login to MSU CatChat") and the "(escape/ctrl+c to cancel, enter to submit)" line. The app cannot change them, so the step text has no "Press Esc to cancel".
- At the start, the CLI shows no "Sign in to CatChat to start" notice above the open sign-in. If the student closes the sign-in (Esc), `bin/catchat.js` shows it, and the editor has `/login catchat`.
- The desktop app has "Paste a key instead".
- Never log the approval token, the device code, or the key. The device code stays in the app.
- 2026-12-17 test: the first version gave the key only in the browser. UIT then added the claim step.

## The move to MindRouter (2026-12-21)

- On the evening of 2026-12-21 the CatChat API moved to MindRouter (UIT). The `/v1` API stayed at `catchat-api.msu.montana.edu`. All old keys stopped. catchat-access (its keys and App Connect) went away.
- The key page (`keyPage` in config.ts): catchat access before `MINDROUTER_SWITCH` (17:00 Mountain time), then `https://catchat-api.msu.montana.edu/dashboard`. Signed out, `/dashboard` goes to `/login` (2026-12-22). The key steps change at the same time (`keySteps`).
- The key steps are from the MSU page `https://www.montana.edu/catchat/api-access.html` (`KEY_HELP`, Travis, 2026-12-22): click "Login" (top right), sign in, click "Dashboard" in the top bar, click "+ Create New Key". The CLI paste text and the desktop key screen link to this page.
- MSU SSO (App Connect) is off (`ssoOn`). The device link replaced it. `CATCHAT_SSO=1` turns the old flow on (CLI menu with two options, desktop SSO button), but it does not work now: catchat-access went away.
- An old key (2026-12-23 test: an `auth.json` from 2026-11-03): after the switch, a CatChat sign-in with no `signInMethod` is old (`bin/old-key.js`). Each sign-in after the switch saves `signInMethod` (`link` or `paste`). The old sign-ins (catchat-access keys, App Connect) have none. At the start, CatChat CLI (`bin/catchat.js`, before pi loads) and CatChat Desktop (`info`) remove the CatChat entry of `auth.json`, the saved CatChat model list (`models-store.json`), and a CatChat default model. The entries of other providers stay. Then the CLI has no CatChat models and opens the new sign-in, and Desktop shows the sign-in screen. Both say once: "CatChat moved to a new server. Your old key does not work. Sign in again."
- Without this, the old saved model list made the CLI look signed in ("model: Qwen3.8-27B ... of 983k"). The 983k was from a list saved before the context cap. A saved list now gets the cap too (`MAX_CONTEXT_WINDOW`, index.ts `refreshModels`).
- A 401 from CatChat in a chat (a revoked or expired key): CatChat CLI says "Your CatChat key does not work. Sign in again: press Enter to open the sign-in." and types `/login catchat`, so one Enter opens the sign-in. The desktop app shows the same text and a "Sign In" banner. The new sign-in replaces only the CatChat entry.
- Pasted keys also look up the username at `/v1/me/limits`. The saved sign-in method distinguishes a pasted key from a browser sign-in even if the identity lookup fails.
- A device link key has its expiry from MindRouter (45 days by default). CatChat CLI still treats a pasted key as valid for 180 days, so the expiry warning can be wrong for a pasted MindRouter key.

The old sign-in menu (with `CATCHAT_SSO=1`) has two options:

1. MSU SSO in a browser (CatChat App Connect). CatChat CLI gets the key with no copy and paste.
2. The student makes a key at catchat access and pastes it. CatChat CLI shows the key steps only for this option.

## Decisions

- SSO uses CatChat App Connect on catchat-access: `GET /connect` in the browser, a loopback redirect to `127.0.0.1` with a code, then `POST /connect/token` with the code and the PKCE S256 verifier. The reply is a normal free key.
- The App Connect key expires after 180 days and has no refresh token. CatChat CLI saves `expires_at` as the expiry. After that, the student signs in again.
- Each App Connect sign-in makes a new key named `<username>_catatui` (then `-2`, `-3`). The name comes from `CLIENT_NAME` in `config.ts`. It stays `catatui` until the CatChat team confirms that a new client name works. The student signs in with Microsoft and MFA each time.
- CatChat CLI does not send `team`, so the approval page preselects the Student team. Student is the correct team for students.
- CatChat CLI no longer uses the LiteLLM SSO flow (`/.well-known/litellm-cli-auth`). Students do not have access to that CatChat app in Azure (error AADSTS50105).
- At the first start, CatChat CLI opens the sign-in at once. The student does not type `/login`.
- For a pasted key, the browser opens only after the student presses Enter, so the student can read the steps first.
- The paste steps tell the student to select the team "Student".
- CatChat CLI sends the key to `/v1/models` before it saves the key. A bad key gives an error at sign-in, not at the first prompt.
- A pasted key has no refresh token. CatChat CLI treats it as valid for 180 days, the catchat-access maximum.

## Subtleties

- After the redirect, the browser shows a page with the MSU colors and the logo, in light or dark mode. The logo is inline, so the page works with no network. A script removes the one-time code from the address bar.
- Over SSH, the browser is on a different computer, so the loopback redirect fails. The student pastes the final redirect URL from the browser.
- The key page (catchat-access) works only on the MSU network or the MSU VPN. The sign-in text says this.
- The SSO sign-in stops after 5 minutes. The key test (`/v1/models`) stops after 15 seconds.
- `cleanKey` removes smart quotes, spaces, zero-width characters, `export X_API_KEY=`, and `Bearer`. Text copied from a web page or a PDF often has these.
- If the student types a prompt before the sign-in, an `input` handler shows "Sign in to CatChat first" and puts `/login catchat` in the editor. pi shows an error with links to the pi docs in this case. The handler replaces the text that the student typed.
- After the sign-in, a `model_select` handler removes `/login catchat` from the editor.
- `store.ts` reads and writes the sign-in in `~/.catchat/auth.json` (mode 0600). `PI_CODING_AGENT_DIR` changes the folder. Both CatChat CLI and Desktop update regular files in a real agent directory using private temporary files.
- `/catchat logout` removes the key, the model list, and the saved CatChat model, then stops CatChat CLI. pi keeps these values in memory, so a restart is necessary. pi's `/logout` removes only the key. `/catchat reset` is the old name, and it still works.
- `/catchat login` types `/login catchat` in the editor, and the student presses Enter. pi has no public API to open the sign-in from an extension.
- At start, if the CatChat key expires in 14 days or less, CatChat CLI shows a warning that tells the student to run `/catchat login`. CatChat CLI reads `expires` from `auth.json`. App Connect keys and pasted keys have no refresh token.
