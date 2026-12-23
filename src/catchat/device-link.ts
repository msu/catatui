// MindRouter device link: the app gets a CatChat key after the student approves it in the browser.
// 1. POST /api/v1/device-link/request gives approval_url, approval_token, and device_code (only the app knows it).
// 2. The student opens approval_url, signs in, and clicks Approve.
// 3. The app polls GET /api/v1/device-link/{approval_token}/status until it is not "pending".
// 4. POST /api/v1/device-link/{approval_token}/claim with the device_code gives the key, one time only.
// The link expires after 1 hour, and the claim must come in 15 minutes after the approval.
// Never log the approval token, the device code, or the key. See src/md/features/sign-in.md.
// This file does not import pi, so the desktop app can load it.

import { hostname } from "node:os";

export interface DeviceLinkOptions {
  api: string;
  app: string;
  version: string;
  // Open the approval page in the browser and show its address.
  onUrl: (url: string) => void;
  // A change of state for the student, for example "No connection".
  onProgress?: (message: string) => void;
  signal?: AbortSignal;
}

export interface DeviceLinkKey { key: string; expires: number; expiryKnown: boolean }

// Tests set pollMs to a small value.
export const deviceLinkTiming = { pollMs: 3000, maxBackoffMs: 30_000 };
// MindRouter keys use the group expiry: 45 days by default.
const DEFAULT_KEY_LIFETIME_MS = 45 * 86_400_000;
const LINK_LIFETIME_MS = 60 * 60_000;

export const devicePlatform = (p = process.platform) => (p === "darwin" ? "mac" : p === "win32" ? "windows" : "linux");

export const NO_CONNECTION = "Cannot connect to CatChat. Check your network and the MSU VPN, then try again.";
const RESTART = "To try again, sign in again.";

function cancelled() { return new Error("The sign-in was cancelled."); }

// Wait ms, or stop at once if the student cancels.
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((ok, fail) => {
    if (signal?.aborted) return fail(cancelled());
    const done = () => { signal?.removeEventListener("abort", stop); ok(); };
    const timer = setTimeout(done, ms);
    const stop = () => { clearTimeout(timer); fail(cancelled()); };
    signal?.addEventListener("abort", stop, { once: true });
  });
}

// One request with a 15 s limit. A network failure gives undefined (the caller tries again), a cancel throws.
async function call(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response | undefined> {
  if (signal?.aborted) throw cancelled();
  const limit = AbortSignal.timeout(15_000);
  try {
    return await fetch(url, { ...init, signal: signal ? AbortSignal.any([signal, limit]) : limit });
  } catch {
    if (signal?.aborted) throw cancelled();
    return undefined;
  }
}

const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function detail(res: Response): Promise<string> {
  try { return String(((await res.json()) as { detail?: unknown }).detail ?? ""); } catch { return ""; }
}

export async function deviceLink(o: DeviceLinkOptions): Promise<DeviceLinkKey> {
  const base = `${o.api}/api/v1/device-link`;

  // 1. Ask for a link. No retry: the student is at the screen and can try again.
  const res = await call(`${base}/request`, json({ device_name: hostname() || "Computer", platform: devicePlatform(), client_version: o.version, app_slug: o.app }), o.signal);
  if (!res) throw new Error(NO_CONNECTION);
  if (res.status === 429) throw new Error("CatChat got too many sign-in requests. Wait one minute, then try again.");
  if (res.status === 403) throw new Error(`CatChat does not allow the sign-in from this app now (${await detail(res)}). Paste a key instead.`);
  if (!res.ok) throw new Error(`CatChat could not start the sign-in (HTTP ${res.status}). Try again later, or paste a key instead.`);
  const link = (await res.json()) as { approval_url?: string; approval_token?: string; device_code?: string; expires_at?: string };
  if (!link.approval_url || !link.approval_token || !link.device_code) throw new Error("CatChat sent an incomplete sign-in reply. Paste a key instead.");
  const token = encodeURIComponent(link.approval_token);
  const end = Date.parse(link.expires_at ?? "") || Date.now() + LINK_LIFETIME_MS;

  o.onUrl(link.approval_url);

  // 2. Poll. On no connection, wait longer each time (to maxBackoffMs), and tell the student once.
  let wait = deviceLinkTiming.pollMs;
  let offline = false;
  for (;;) {
    await sleep(wait, o.signal);
    if (Date.now() > end) throw new Error(`The sign-in link expired after 1 hour. ${RESTART}`);
    const r = await call(`${base}/${token}/status`, {}, o.signal);
    if (!r || r.status >= 500) {
      if (!offline) o.onProgress?.("No connection to CatChat. CatChat tries again. Check your network and the MSU VPN.");
      offline = true;
      wait = Math.min(wait * 2, deviceLinkTiming.maxBackoffMs);
      continue;
    }
    if (offline) o.onProgress?.("Connected again. Waiting for the approval in the browser.");
    offline = false;
    wait = deviceLinkTiming.pollMs;
    if (r.status === 404) throw new Error(`CatChat does not know this sign-in link. ${RESTART}`);
    if (!r.ok) throw new Error(`CatChat could not check the sign-in (HTTP ${r.status}). ${RESTART}`);
    const status = ((await r.json()) as { status?: string }).status;
    if (status === "pending") continue;
    if (status === "denied") throw new Error(`The sign-in was denied in the browser. ${RESTART}`);
    if (status === "expired") throw new Error(`The sign-in link expired. ${RESTART}`);
    if (status === "approved") break;
    throw new Error(`CatChat sent an unknown sign-in state (${status}). ${RESTART}`);
  }

  // 3. Claim the key. Try again on no connection: the claim stays open for 15 minutes.
  o.onProgress?.("Approved. Getting your CatChat key...");
  for (let i = 0; ; i++) {
    const r = await call(`${base}/${token}/claim`, json({ device_code: link.device_code }), o.signal);
    if (r?.ok) {
      const got = (await r.json()) as { apikey?: string; api_key?: string; expires_at?: string };
      const key = got.apikey ?? got.api_key;
      if (!key) throw new Error(`CatChat approved the sign-in but sent no key. ${RESTART}`);
      const expires = Date.parse(got.expires_at ?? "");
      return { key, expires: Number.isFinite(expires) ? expires : Date.now() + DEFAULT_KEY_LIFETIME_MS, expiryKnown: Number.isFinite(expires) };
    }
    if (r && r.status < 500) {
      const why = await detail(r);
      throw new Error(`CatChat did not give the key (HTTP ${r.status}${why ? `: ${why}` : ""}). ${RESTART}`);
    }
    if (i >= 4) throw new Error(NO_CONNECTION);
    await sleep(Math.min(deviceLinkTiming.pollMs * 2 ** i, deviceLinkTiming.maxBackoffMs), o.signal);
  }
}
