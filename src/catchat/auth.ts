// CatChat sign-in for pi's /login.
// From the MindRouter switch: the device link (device-link.ts). The student approves the sign-in in the browser.
// Before it, or as a fallback: the student makes a key on the key page (config.ts keyPage) and pastes it.
// MSU SSO in a browser (CatChat App Connect) is off (config.ts ssoOn): catchat-access went away on 2026-12-21.
// See src/md/features/sign-in.md.

import type { OAuthCredentials, OAuthLoginCallbacks } from "@earendil-works/pi-ai/compat";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { CATCHAT_ACCESS, CATCHAT_API, CLIENT_NAME, DEVICE_LINK_APPS, deviceLinkApi, KEY_HELP, keyPage, MINDROUTER_SWITCH, ssoOn } from "./config.ts";
import { deviceLink } from "./device-link.ts";
import type { StoredCredential } from "./store.ts";

const VERSION = (JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }).version;

// A pasted key has no refresh token. Treat it as valid for 180 days (the catchat-access maximum).
const PASTED_KEY_LIFETIME_MS = 180 * 86_400_000;
const SSO_TIMEOUT_MS = 5 * 60 * 1000;

// The connection failed. The cause can be the network, a firewall, or CatChat itself.
const noConnection = (e: unknown) =>
  new Error(`Cannot connect to CatChat (${(e as Error).message}). Check your network connection, then try again. If the problem continues, connect to the MSU VPN.`);

// Text copied from a PDF or a web page often has smart quotes, spaces, or zero-width characters.
export function cleanKey(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(/[​-‍⁠﻿]/g, "")
    .replace(/^\s*(export\s+)?[A-Z_]*API_KEY\s*=\s*/i, "")
    .replace(/^\s*bearer\s+/i, "")
    .replace(/["'`‘-‟«»]/g, "")
    .replace(/\s+/g, "");
}

// No connection on the key check: one more try after retryMs (a short Wi-Fi drop). Tests set retryMs to 0.
export const keyCheck = { retryMs: 2000 };

async function keyWorks(key: string, api = CATCHAT_API): Promise<boolean> {
  const check = async () => (await fetch(`${api}/v1/models`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) })).status === 200;
  try {
    return await check();
  } catch {
    await new Promise((ok) => setTimeout(ok, keyCheck.retryMs));
    try {
      return await check();
    } catch (e) {
      throw noConnection(e);
    }
  }
}

// MindRouter exposes the calling key's username in its limits response. Identity is optional:
// a valid key still signs in if this endpoint is unavailable or returns no username.
async function keyUser(key: string, api: string, signal?: AbortSignal): Promise<string | undefined> {
  try {
    const timeout = AbortSignal.timeout(5_000);
    const res = await fetch(`${api}/v1/me/limits`, {
      headers: { Authorization: `Bearer ${key}` }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect: "error",
    });
    if (!res.ok) return undefined;
    const username: unknown = (await res.json())?.username;
    if (typeof username === "string" && /^[A-Za-z0-9._@+-]{1,254}$/.test(username)) return username;
  } catch { /* Identity lookup is best effort. */ }
  return undefined;
}

type SignInCredential = OAuthCredentials & Pick<StoredCredential, "user" | "signInMethod" | "expiryKnown">;

// The key steps on the key page. Both login dialog steps show them, so the student can follow them (issue #1).
// Before the switch: catchat access. After it: the MindRouter dashboard (the steps from KEY_HELP, 2026-12-22).
export function keySteps(now = Date.now()): string[] {
  if (now < MINDROUTER_SWITCH) {
    return [
      'Click on "API Keys" and then "+ Free Key".',
      'Give the key a unique name and select "Student" as your Team.',
      'Click "Create Key".',
      "You will be shown a key to copy and paste back here.",
    ];
  }
  return [
    'Click "Login" (top right) and sign in with your MSU account.',
    'Click "Dashboard" in the top bar.',
    'Click "+ Create New Key" and follow the prompts.',
    "You will be shown the key one time. Copy it and paste it back here.",
  ];
}
// The name of the key page for the student.
export const keyPageName = (now = Date.now()) => (now < MINDROUTER_SWITCH ? "catchat access" : "the CatChat dashboard");

async function pasteLogin(cb: OAuthLoginCallbacks): Promise<OAuthCredentials> {
  const name = keyPageName();
  // Step 1 of the login dialog. The browser opens only after the student presses Enter.
  const intro = ["To use CatChat CLI, you need an API key.", `Press <enter> and I will open ${name}.`, ...keySteps(), "", `Hit <enter> to open ${name}.`];
  await cb.onPrompt({ message: intro.join("\n"), allowEmpty: true });
  // Step 2: shown under the URL, after the browser opens.
  const help = Date.now() >= MINDROUTER_SWITCH ? [`The steps are also at ${KEY_HELP}`] : [];
  const after = [...keySteps(), "", ...help, "If the page does not open, Cmd+click or Ctrl+click the URL above.",
    "The page works only on the MSU network. If the page does not load, connect to the MSU VPN."];
  cb.onAuth({ url: keyPage(), instructions: after.join("\n") });
  return pastedKey(await cb.onPrompt({ message: "Paste your key, then press <enter>:" }));
}

// Clean a pasted key, test it with CatChat, and return the credential. The desktop app uses this too.
export async function pastedKey(raw: string, api = CATCHAT_API): Promise<SignInCredential> {
  const key = cleanKey(raw);
  if (!key) throw new Error(`The key is empty. Copy your key from ${keyPageName()}, then paste it again.`);
  if (!(await keyWorks(key, api))) throw new Error(`CatChat did not accept the key. Make a new key at ${keyPageName()}, then try again.`);
  const user = await keyUser(key, api);
  return { access: key, refresh: "", expires: Date.now() + PASTED_KEY_LIFETIME_MS, signInMethod: "paste", expiryKnown: false, ...(user ? { user } : {}) };
}

// ---- MindRouter device link ----

// Get a key with the device link (device-link.ts), and test it. The desktop app calls this with its own callbacks.
export async function linkLogin(
  cb: { onUrl: (url: string) => void; onProgress?: (m: string) => void; signal?: AbortSignal },
  opts: { api: string; app: string; version: string },
): Promise<SignInCredential> {
  const got = await deviceLink({ ...opts, ...cb });
  if (!(await keyWorks(got.key, opts.api))) throw new Error("CatChat did not accept the new key. Sign in again.");
  const user = await keyUser(got.key, opts.api, cb.signal);
  if (cb.signal?.aborted) throw new Error("The sign-in was cancelled.");
  return { access: got.key, refresh: "", expires: got.expires, signInMethod: "link", expiryKnown: got.expiryKnown, ...(user ? { user } : {}) };
}

// The CLI sign-in, one step at a time (src/md/features/sign-in.md):
// 1. The steps. Enter opens the browser. "p" goes to the paste step.
// 2. pi's onAuth clears the dialog, shows the URL (with its own Cmd+click or Ctrl+click line), and opens the browser.
//    The app waits for the approval. "p" stops the wait and goes to the paste step.
// The VPN hint shows only if CatChat does not answer (device-link.ts). The key steps show only in the paste step.
export const LINK_STEP = "Press Enter to open the browser. Sign in with your MSU account, then click Approve.";
export const PASTE_CHOICE = "Type p, then Enter, to paste a key instead.";
export const WAITING = "Waiting for the approval in the browser...";

// The text that the student typed: "" (Enter), "p" (paste), else a key (pasted at once).
const choice = (raw: string) => (raw.trim().toLowerCase() === "p" ? "p" : raw.trim());

async function cliLinkLogin(cb: OAuthLoginCallbacks, api: string): Promise<OAuthCredentials> {
  const first = choice(await cb.onPrompt({ message: `${LINK_STEP}\n\n${PASTE_CHOICE}`, allowEmpty: true }));
  if (first === "p") return pasteStep(cb, api);
  if (first) return pastedKey(first, api);

  const stop = new AbortController();
  const signal = cb.signal ? AbortSignal.any([cb.signal, stop.signal]) : stop.signal;
  let shown!: () => void;
  const urlShown = new Promise<void>((ok) => { shown = ok; });
  const link = linkLogin({
    onUrl: (url) => { cb.onAuth({ url, instructions: WAITING }); shown(); },
    onProgress: cb.onProgress,
    signal,
  }, { api, app: DEVICE_LINK_APPS.cli, version: VERSION });
  // The prompt comes after the URL: pi's onAuth clears the dialog. An empty Enter asks again.
  const typed = urlShown.then(async () => {
    for (;;) {
      const raw = choice(await cb.onPrompt({ message: PASTE_CHOICE, allowEmpty: true }));
      if (raw) return raw;
    }
  });
  typed.catch(() => {});
  try {
    const next = await Promise.race([link.then((cred) => ({ cred })), typed.then((raw) => ({ raw }))]);
    if ("cred" in next) return next.cred;
    stop.abort();
    link.catch(() => {});
    return next.raw === "p" ? await pasteStep(cb, api) : await pastedKey(next.raw, api);
  } finally {
    stop.abort();
  }
}

// The paste step: open the key page, show the key steps and the MSU page with the steps, then wait for the key.
async function pasteStep(cb: OAuthLoginCallbacks, api: string): Promise<OAuthCredentials> {
  cb.onAuth({ url: keyPage(), instructions: [...keySteps(), "", `The steps are also at ${KEY_HELP}`].join("\n") });
  return pastedKey(await cb.onPrompt({ message: "Paste your key, then press Enter:" }), api);
}

// ---- MSU SSO: CatChat App Connect ----
// The portal makes a free 180-day key after an MSU sign-in, and sends it back to the app. There is no refresh token.
// Flow: OAuth loopback redirect with PKCE S256 (RFC 8252, RFC 7636). See src/md/features/sign-in.md.

interface ConnectResult { key: string; key_alias: string; team_id: string; team_alias: string; expires_at: string }

const b64url = (b: Buffer) => b.toString("base64url");

const LOGO = `data:image/png;base64,${readFileSync(new URL("../../assets/logo.png", import.meta.url)).toString("base64")}`;

// The page that the browser shows after the redirect to the loopback. MSU colors, light and dark.
// The script removes the one-time code from the address bar.
function page(title: string, text: string, ok: boolean): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>CatChat CLI: ${title}</title>
<style>
:root { --bg: #f4f4f2; --card: #ffffff; --fg: #1a1a1a; --muted: #5a5a5a; --blue: #002f87; --gold: #d4a017; --mark: ${ok ? "#1a7f37" : "#b42318"}; }
@media (prefers-color-scheme: dark) { :root { --bg: #101317; --card: #1a1f26; --fg: #f4f4f2; --muted: #a8adb4; --blue: #8fb3ff; --mark: ${ok ? "#4ac26b" : "#ff7b72"}; } }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--fg); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; }
main { max-width: 26rem; margin: 1rem; padding: 2rem 2.25rem; background: var(--card); border-top: 4px solid var(--gold); border-radius: 8px; box-shadow: 0 6px 24px rgba(0, 0, 0, .15); text-align: center; }
img { width: 96px; height: auto; }
h1 { margin: .75rem 0 .5rem; font-size: 1.4rem; color: var(--blue); }
h1 span { color: var(--mark); }
p { margin: 0; color: var(--muted); line-height: 1.5; }
code { font-family: ui-monospace, Menlo, Consolas, monospace; color: var(--fg); }
</style></head>
<body><main>
<img src="${LOGO}" alt="CatChat CLI logo">
<h1><span>${ok ? "&#10003;" : "&#10007;"}</span> ${title}</h1>
<p>${text}</p>
</main>
<script>history.replaceState(null, "", location.pathname);</script>
</body></html>`;
}

// Wait for the browser to come back to http://127.0.0.1:<port>/callback with our state.
// If the signal aborts (the student cancels), stop the wait and close the server.
function startLoopback(state: string, signal?: AbortSignal): Promise<{ redirectUri: string; code: Promise<string>; close: () => void }> {
  let resolve!: (c: string) => void;
  let reject!: (e: Error) => void;
  const code = new Promise<string>((res, rej) => { resolve = res; reject = rej; });
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const reply = (status: number, html: string) => { res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" }); res.end(html); };
    if (url.pathname !== "/callback") return reply(404, page("Not found", "This page does not exist.", false));
    if (url.searchParams.get("state") !== state) {
      return reply(400, page("Sign-in does not match", "This response is from a different sign-in. CatChat CLI still waits for the sign-in.", false));
    }
    const error = url.searchParams.get("error");
    if (error) {
      reply(200, page("Key not approved", "CatChat CLI did not get a key. Close this tab and go back to CatChat CLI to try again.", false));
      return reject(new Error(`The key was not approved: ${url.searchParams.get("error_description") ?? error}. To sign in, run /catchat login.`));
    }
    const c = url.searchParams.get("code");
    if (!c) return reply(400, page("No code", "The response has no code. CatChat CLI still waits for the sign-in.", false));
    reply(200, page("Signed in to CatChat", "Close this tab and go back to CatChat CLI.", true));
    resolve(c);
  });
  // Close the server and settle the code (a no-op if it is settled), so the 5-minute timer stops.
  // An SSH paste wins the race with no browser redirect: without this, the timer kept the process open.
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    server.close();
    reject(new Error("The sign-in loopback is closed."));
  };
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => {
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const timer = setTimeout(() => reject(new Error("The sign-in timed out after 5 minutes. Run /catchat login again.")), SSO_TIMEOUT_MS);
    const onAbort = () => reject(new Error("The sign-in was cancelled."));
    signal?.addEventListener("abort", onAbort);
    code.finally(() => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); close(); }).catch(() => {});
    ok({ redirectUri: `http://127.0.0.1:${port}/callback`, code, close });
  }));
}

// Accept a bare code or the full redirect URL. Over SSH, the loopback is on a different computer.
function codeFromPaste(input: string, state: string): string {
  const text = input.trim();
  if (!text.includes("://")) return text;
  const url = new URL(text);
  if (url.searchParams.get("state") !== state) throw new Error("The pasted URL is from a different sign-in. Run /catchat login again.");
  const c = url.searchParams.get("code");
  if (!c) throw new Error("The pasted URL has no code. Copy the full address from the browser.");
  return c;
}

// The desktop app calls this with its own callbacks: onAuth opens the browser, and signal cancels.
export async function ssoLogin(cb: Pick<OAuthLoginCallbacks, "onAuth" | "onProgress" | "onManualCodeInput" | "signal">): Promise<OAuthCredentials> {
  const state = b64url(randomBytes(32));
  const verifier = b64url(randomBytes(64));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const loop = await startLoopback(state, cb.signal);

  try {
    cb.onAuth({
      url: `${CATCHAT_ACCESS}/connect?${new URLSearchParams({
        name: CLIENT_NAME,
        redirect_uri: loop.redirectUri,
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
      })}`,
      instructions: [
        'Sign in with your MSU account, then click "Create key".',
        "If the page does not open, Cmd+click or Ctrl+click the URL above.",
        "The page works only on the MSU network. If the page does not load, connect to the MSU VPN.",
        "If the browser is on a different computer (SSH), paste the final redirect URL here.",
      ].join("\n"),
    });

    const manual = cb.onManualCodeInput?.().then((input) => codeFromPaste(input, state));
    const code = await (manual ? Promise.race([loop.code, manual]) : loop.code);

    cb.onProgress?.("Getting your CatChat key...");
    let res: Response;
    try {
      res = await fetch(`${CATCHAT_ACCESS}/connect/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, code_verifier: verifier, redirect_uri: loop.redirectUri }),
        signal: cb.signal ?? AbortSignal.timeout(30_000),
      });
    } catch (e) {
      throw noConnection(e);
    }
    const text = await res.text();
    if (res.status !== 200) throw new Error(`CatChat did not give a key (HTTP ${res.status}): ${text.slice(0, 200)}. Run /catchat login again.`);
    const r = JSON.parse(text) as ConnectResult;
    return { access: r.key, refresh: "", expires: Date.parse(r.expires_at) || Date.now() + PASTED_KEY_LIFETIME_MS, user: r.key_alias };
  } finally {
    loop.close();
  }
}

// ---- pi entry points ----

export async function login(cb: OAuthLoginCallbacks): Promise<OAuthCredentials> {
  const api = deviceLinkApi();
  if (api) return cliLinkLogin(cb, api);
  if (!ssoOn()) return pasteLogin(cb);
  const method = await cb.onSelect({
    message: "How do you want to sign in to CatChat?",
    options: [
      { id: "sso", label: "Sign in with your MSU account in a browser" },
      { id: "paste", label: "Make a key at catchat access and paste it" },
    ],
  });
  if (method === "sso") return ssoLogin(cb);
  if (method === "paste") return pasteLogin(cb);
  throw new Error("The sign-in was cancelled. To sign in, run /catchat login.");
}

// Pasted keys, device link keys, and App Connect keys have no refresh token. The student must sign in again.
export async function refreshToken(_cred: OAuthCredentials): Promise<OAuthCredentials> {
  throw new Error("Your CatChat key expired. Run /catchat login to get a new key.");
}
