# Plan: network failure hardening (CLI and Desktop)

Status: built (card-35). The human approved the plan as written on 2026-12-15. Mobile is out of scope (Zach).

Where the code is:
- `bin/settings.js`: 5 retries, 90 s idle timeout (pi settings.json; a value that the student set stays).
- `src/catchat/answer-room.ts`: the CLI final network line and "Continue" in the editor (`networkFailed`, `NETWORK_TEXT`).
- `desktop/src/chat.ts` and `App.tsx`: `networkFailed`, "Try Again", the offline banner, "Stop and Retry" at 60 s, the typed text back on a failed send, `shouldRestart` and "Restart Agent".
- `src/catchat/models.ts` (`modelsOrSaved`), `auth.ts` (`keyCheck`), `feedback-command.ts` ("Send again"), `gittools.ts` (`show`: the network hint).
- `test/network.test.ts`: the fake server (drop, stop in a stream, stall, 503) with the real pi-ai client.

Found in the tests: pi's idle timeout is also the time to the first byte (undici `headersTimeout`). A slow model that sends nothing for 90 s before the first token gets a timeout and a retry.
Source: the 2026-12-14 meeting with UIT (Travis, Zach): "handling network failures" before the beta.

## What happens now (catchat cec7a32)

- Model requests: pi retries 3 times (2 s, 4 s, 8 s) on connect errors, 429, and 5xx. The idle timeout for a stream is 300 s (pi default). CatChat CLI changes neither.
- Desktop: after 20 s with no data, a note. After 120 s, "The model stopped sending" with a "Stop and Retry" button. Final errors get plain words (`explainError`).
- Lost input:
  - Desktop: if the agent is not running, the typed message is lost (the box clears before the send result).
  - CLI `/feedback`: if the send fails, the answers are lost.
- The model list (`models.ts`): a network error at start stops with "Run /login again". It does not use the saved list.
- Key check and SSO: no retry. Plain message with the VPN hint.
- Desktop agent process: if it stops, the app says "Close the app and open it again". There is no restart.
- Desktop: no offline status.
- git remote tools and the http tool: no retry. The error goes to the student or the model.
- No test uses a server that drops, stalls, or returns 5xx in a stream.

## Changes

### 1. Model requests

1. Idle timeout 90 s, not 300 s (pi `httpIdleTimeoutMs`, set by bin/catchat.js and the desktop). A dead stream then ends with a timeout, and pi retries it.
2. pi retry: 5 tries, not 3 (2, 4, 8, 16, 32 s: about 1 minute). This covers a short Wi-Fi drop on campus. The CLI shows pi's retry line, and Escape stops it. The desktop shows "Retrying (n of 5)".
3. Desktop "Stop and Retry" at 60 s, not 120 s. Then it shows before the 90 s timeout.
4. A final network error (after all tries):
   - CLI: one plain line: "Cannot connect to CatChat. Check your network and the MSU VPN, then press Enter to try again." The editor gets "Continue." (the same text as the desktop retry).
   - Desktop: the error has a "Try Again" button. It sends the same "Continue" message as "Stop and Retry".

### 2. Offline, VPN off, Wi-Fi drop

1. Desktop: the window listens for `online` and `offline` events. When offline, a banner says "No network connection. CatChat Desktop waits for the network." When the network comes back, the banner goes. If the last answer ended with a network error, the banner offers "Try Again".
2. CLI: no offline detection. The final error line (1.4) is the message.
3. Start with no network: CatChat CLI uses the saved model list, so the student can open the project and read the old chat. The first message then gets the network error.

### 3. Other calls

| Call | Change |
|------|--------|
| Key check (paste) | One retry after 2 s on a connect error. Then the current message. |
| Model list | On a network error, the saved list (see 2.3). |
| `/feedback` (CLI) | On a failed send, ask "Send again?" with the same answers. |
| Desktop: typed message | If the send fails, put the text back in the message box. |
| Update check, judge, suggestions, titles | No change. They fail quietly or ask, and that is correct. |
| git clone, pull, push | No retry (a partial push or pull is not safe to repeat). For "Could not resolve host" or a time-out, add "Check your network and the MSU VPN." |
| http tool | No retry. The model decides. |

### 4. Desktop agent process

1. If the agent process stops when it does not have to, the app starts it again one time, with the same chat (pi `--continue`, or the session file). Notice: "The agent stopped. CatChat Desktop started it again."
2. If it stops again in 60 s, the app shows the error with a "Restart Agent" button, not "Close the app and open it again".
3. A pure function decides the restart (`shouldRestart(exits, now)`), so a test can check it.

### 5. Tests

- A fake CatChat server (node:http, in test/) that can: drop the connection, stop a stream after some chunks, answer 503 and 429 (with Retry-After), and answer slowly.
- Tests:
  - an idle stream ends and is retried;
  - 5 tries, then the final message;
  - the saved model list on a network error;
  - the key check retry;
  - `/feedback` "Send again";
  - the desktop reducer messages and "Try Again";
  - the desktop typed message comes back;
  - `shouldRestart`.

## Decisions for the human

- The numbers: 90 s idle timeout, 5 tries, "Stop and Retry" at 60 s.
- The desktop restarts the agent process one time by itself.
- "Try Again" sends "Continue. Your last answer stopped before it was complete." (the current retry text). It does not send the last message again.
