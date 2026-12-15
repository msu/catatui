# Feature: Sign-in

The code is in `src/catchat/auth.ts`. The student makes a key on the key page and pastes it.

## The move to MindRouter (2026-12-21)

- On the evening of 2026-12-21 the CatChat API moves to MindRouter (UIT). The `/v1` API stays at `catchat-api.msu.montana.edu`. All keys stop. catchat-access (its keys and App Connect) goes away.
- The key page (`keyPage` in config.ts): catchat access before `MINDROUTER_SWITCH` (17:00 Mountain time), then `https://catchat-api.msu.montana.edu/dashboard`. The key steps change at the same time (`keySteps`). UIT did not confirm the dashboard address; the MindRouter docs name `/dashboard` for API keys.
- MSU SSO (App Connect) is off (`ssoOn`). MindRouter has no app sign-in yet; UIT must build it, and it needs a server for the app credential. `CATCHAT_SSO=1` turns the old flow on (CLI menu with two options, desktop SSO button). It works only until the switch.
- A 401 from CatChat in a chat (an old key after the switch, or a revoked key): CatChat CLI says "Your CatChat key does not work. Sign in again" and types `/catchat login`. The desktop app shows the same text and a "Sign In" banner.
- Not known: how long a MindRouter key is valid. CatChat CLI still treats a pasted key as valid for 180 days, so the expiry warning can be wrong after the switch.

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
