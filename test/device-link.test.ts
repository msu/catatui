// device-link.ts and the CLI device link sign-in (auth.ts login). A fake MindRouter on 127.0.0.1. No real network.

import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, afterEach, before, describe, test } from "node:test";
import { keyCheck, LINK_STEP, linkLogin, login, PASTE_CHOICE, WAITING } from "../src/catchat/auth.ts";
import { DEVICE_LINK_APPS, deviceLinkApi, MINDROUTER_SWITCH, MINDROUTER_TEST } from "../src/catchat/config.ts";
import { deviceLink, deviceLinkTiming, devicePlatform } from "../src/catchat/device-link.ts";

type Handler = (req: IncomingMessage, body: string, res: ServerResponse) => void;
let handler: Handler = (_q, _b, res) => { res.writeHead(500).end(); };
const seen: { method: string; path: string; body: string }[] = [];
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => { body += c; });
  req.on("end", () => { seen.push({ method: req.method ?? "", path: req.url ?? "", body }); handler(req, body, res); });
});
let api = "";
const send = (res: ServerResponse, status: number, data: unknown) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
const TOKEN = "tok/en";
const link = (extra: Record<string, unknown> = {}) => ({ request_id: 1, approval_token: TOKEN, approval_url: `${api}/dashboard/device-link/x`, device_code: "dc-secret", expires_at: new Date(Date.now() + 3_600_000).toISOString(), ...extra });

// A fake MindRouter: the request, then the status replies in order (the last one repeats), then the claim.
function mindRouter(statuses: (number | string | "drop")[], claim: (res: ServerResponse) => void = (res) => send(res, 200, { apikey: "mr2-key", expires_at: "2027-02-01T00:00:00Z" })) {
  let n = 0;
  handler = (req, _body, res) => {
    const path = req.url ?? "";
    if (path === "/api/v1/device-link/request") return send(res, 200, link());
    if (path.endsWith("/status")) {
      const s = statuses[Math.min(n++, statuses.length - 1)];
      if (s === "drop") return res.destroy();
      if (typeof s === "number") return send(res, s, { detail: "x" });
      return send(res, 200, { status: s });
    }
    if (path.endsWith("/claim")) return claim(res);
    if (path === "/v1/models") return send(res, 200, { data: [] });
    if (path === "/v1/me/limits") return send(res, 200, { username: "j_doe", user_id: 42 });
    send(res, 404, { detail: "not found" });
  };
}

const run = (extra: Partial<Parameters<typeof deviceLink>[0]> = {}) => {
  const urls: string[] = [];
  const progress: string[] = [];
  const result = deviceLink({ api, app: "catchat-cli", version: "9.9.9", onUrl: (u) => urls.push(u), onProgress: (m) => progress.push(m), ...extra });
  result.catch(() => {});
  return { result, urls, progress };
};

describe("device link", () => {
  before(async () => {
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    deviceLinkTiming.pollMs = 5;
    deviceLinkTiming.maxBackoffMs = 20;
    keyCheck.retryMs = 0;
  });
  after(() => { server.close(); deviceLinkTiming.pollMs = 3000; deviceLinkTiming.maxBackoffMs = 30_000; keyCheck.retryMs = 2000; });
  afterEach(() => { seen.length = 0; delete process.env.CATCHAT_DEVICE_LINK; });

  test("the gate: off before the switch, the CatChat API after it, the fixed test server with CATCHAT_DEVICE_LINK=test", () => {
    assert.equal(deviceLinkApi(MINDROUTER_SWITCH - 1, {}), undefined);
    assert.equal(deviceLinkApi(MINDROUTER_SWITCH, {}), "https://catchat-api.msu.montana.edu");
    assert.equal(deviceLinkApi(MINDROUTER_SWITCH - 1, { CATCHAT_DEVICE_LINK: "test" }), MINDROUTER_TEST);
    assert.equal(deviceLinkApi(MINDROUTER_SWITCH - 1, { CATCHAT_DEVICE_LINK: "https://evil.example" }), undefined);
    assert.deepEqual([devicePlatform("darwin"), devicePlatform("win32"), devicePlatform("linux")], ["mac", "windows", "linux"]);
  });

  test("pending, then approved: the claim sends the device code and gives the key and its expiry", async () => {
    mindRouter(["pending", "pending", "approved"]);
    const { result, urls, progress } = run();
    const got = await result;
    assert.equal(got.key, "mr2-key");
    assert.equal(got.expires, Date.parse("2027-02-01T00:00:00Z"));
    assert.equal(got.expiryKnown, true);
    assert.deepEqual(urls, [`${api}/dashboard/device-link/x`]);
    const req = JSON.parse(seen[0].body);
    assert.equal(req.app_slug, "catchat-cli");
    assert.equal(req.client_version, "9.9.9");
    assert.equal(req.platform, devicePlatform());
    assert.ok(req.device_name);
    assert.equal(seen.filter((s) => s.path.endsWith("/status")).length, 3);
    // The token is part of the path, so it is encoded.
    assert.ok(seen.some((s) => s.path === "/api/v1/device-link/tok%2Fen/claim" && JSON.parse(s.body).device_code === "dc-secret"));
    assert.match(progress.join(" "), /Approved/);
  });

  test("a claim reply with api_key and no expiry: the key is valid for 45 days", async () => {
    mindRouter(["approved"], (res) => send(res, 200, { api_key: "mr2-other" }));
    const got = await run().result;
    assert.equal(got.key, "mr2-other");
    assert.equal(got.expiryKnown, false);
    assert.ok(Math.abs(got.expires - (Date.now() + 45 * 86_400_000)) < 60_000);
  });

  test("denied and expired give a plain message", async () => {
    mindRouter(["pending", "denied"]);
    await assert.rejects(run().result, /denied in the browser/);
    mindRouter(["expired"]);
    await assert.rejects(run().result, /link expired/);
  });

  test("the link expires_at passes while pending: stop", async () => {
    mindRouter(["pending"]);
    handler = ((h) => (req, b, res) => (req.url?.endsWith("/request") ? send(res, 200, link({ expires_at: new Date(Date.now() + 30).toISOString() })) : h(req, b, res)))(handler);
    await assert.rejects(run().result, /expired after 1 hour/);
  });

  test("a network drop while polling: tell the student once, try again, and go on", async () => {
    mindRouter(["pending", "drop", 503, "drop", "approved"]);
    const { result, progress } = run();
    assert.equal((await result).key, "mr2-key");
    assert.equal(progress.filter((m) => /No connection/.test(m)).length, 1);
    assert.ok(progress.some((m) => /Connected again/.test(m)));
  });

  test("a network drop at the claim: try again", async () => {
    let n = 0;
    mindRouter(["approved"], (res) => (n++ < 2 ? res.destroy() : send(res, 200, { apikey: "mr2-late" })));
    assert.equal((await run().result).key, "mr2-late");
  });

  test("request errors: no connection, app not allowed (403), too many requests (429)", async () => {
    await assert.rejects(deviceLink({ api: "http://127.0.0.1:1", app: "a", version: "1", onUrl: () => {} }), /Cannot connect to CatChat/);
    handler = (_q, _b, res) => send(res, 403, { detail: "App 'catchat-cli' is not allowed to request device links" });
    await assert.rejects(run().result, /does not allow the sign-in.*not allowed.*Paste a key instead/);
    handler = (_q, _b, res) => send(res, 429, {});
    await assert.rejects(run().result, /too many sign-in requests/);
  });

  test("a claim refused (for example after 15 minutes) and an unknown link (404)", async () => {
    mindRouter(["approved"], (res) => send(res, 410, { detail: "Claim window expired" }));
    await assert.rejects(run().result, /did not give the key \(HTTP 410: Claim window expired\)/);
    mindRouter([404]);
    await assert.rejects(run().result, /does not know this sign-in link/);
  });

  test("cancel stops the wait at once", async () => {
    mindRouter(["pending"]);
    const stop = new AbortController();
    deviceLinkTiming.pollMs = 10_000;
    try {
      const { result, urls } = run({ signal: stop.signal });
      while (!urls.length) await new Promise((ok) => setTimeout(ok, 5));
      stop.abort();
      await assert.rejects(result, /cancelled/);
    } finally { deviceLinkTiming.pollMs = 5; }
  });

  test("linkLogin tests the new key at the same server and gives a credential", async () => {
    mindRouter(["approved"]);
    const cred = await linkLogin({ onUrl: () => {} }, { api, app: DEVICE_LINK_APPS.desktop, version: "1" });
    assert.equal(cred.access, "mr2-key");
    assert.equal(cred.refresh, "");
    assert.equal(cred.user, "j_doe");
    assert.equal(cred.signInMethod, "link");
    assert.equal(cred.expiryKnown, true);
    assert.ok(seen.some((s) => s.path === "/v1/me/limits"));
    assert.equal(JSON.parse(seen[0].body).app_slug, "catchat-desktop");
    assert.ok(seen.some((s) => s.path === "/v1/models"));
  });

  test("linkLogin succeeds without identity or a confirmed expiry", async () => {
    mindRouter(["approved"], (res) => send(res, 200, { apikey: "mr2-key" }));
    handler = ((h) => (req, b, res) => req.url === "/v1/me/limits" ? send(res, 404, {}) : h(req, b, res))(handler);
    const cred = await linkLogin({ onUrl: () => {} }, { api, app: DEVICE_LINK_APPS.desktop, version: "1" });
    assert.equal(cred.user, undefined);
    assert.equal(cred.signInMethod, "link");
    assert.equal(cred.expiryKnown, false);
  });

  // ---- the CLI (pi's /login): the device link at the test server, with the paste box at the same time ----

  // Send MINDROUTER_TEST to the fake server.
  function viaFake<T>(fn: () => Promise<T>): Promise<T> {
    const real = globalThis.fetch;
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => real(String(input).replace(MINDROUTER_TEST, api), init)) as typeof fetch;
    process.env.CATCHAT_DEVICE_LINK = "test";
    return fn().finally(() => { globalThis.fetch = real; });
  }

  // A stand-in for pi's login dialog. answers: what the student types at each prompt, in order. A missing answer waits.
  function dialog(answers: (string | Error)[], signal?: AbortSignal) {
    const shown: { url: string; instructions?: string }[] = [];
    const prompts: string[] = [];
    const progress: string[] = [];
    const cb = {
      onAuth: (a: { url: string; instructions?: string }) => shown.push(a),
      onPrompt: (p: { message: string }) => {
        prompts.push(p.message);
        const a = answers.shift();
        if (a instanceof Error) return Promise.reject(a);
        return a === undefined ? new Promise(() => {}) : Promise.resolve(a);
      },
      onProgress: (m: string) => progress.push(m),
      onSelect: async () => assert.fail("no choice"),
      signal,
    };
    return { cb, shown, prompts, progress };
  }
  const all = (d: ReturnType<typeof dialog>) => [...d.prompts, ...d.shown.map((a) => `${a.url} ${a.instructions}`), ...d.progress].join("\n");

  test("CLI step 1: the steps only, no link and no URL before Enter; Esc cancels", async () => {
    mindRouter(["pending"]);
    const d = dialog([new Error("Login cancelled")]);
    await assert.rejects(viaFake(() => login(d.cb as never)), /cancelled/);
    assert.equal(d.prompts[0], `${LINK_STEP}\n\n${PASTE_CHOICE}`);
    assert.equal(d.shown.length, 0);
    assert.equal(seen.length, 0);
  });

  test("CLI Enter, then approve: the URL shows at step 2 with the wait text; no VPN text or key steps", async () => {
    mindRouter(["pending", "approved"]);
    const d = dialog([""]);
    const cred = await viaFake(() => login(d.cb as never));
    assert.equal(cred.access, "mr2-key");
    assert.equal(cred.user, "j_doe");
    assert.equal(cred.signInMethod, "link");
    assert.deepEqual(d.shown, [{ url: `${api}/dashboard/device-link/x`, instructions: WAITING }]);
    assert.equal(d.prompts[1], PASTE_CHOICE);
    assert.doesNotMatch(all(d), /VPN|api-access/);
    assert.equal(JSON.parse(seen[0].body).app_slug, "catchat-cli");
  });

  test("CLI Enter, no connection while waiting: the VPN hint shows then", async () => {
    mindRouter(["drop", "approved"]);
    const d = dialog([""]);
    await viaFake(() => login(d.cb as never));
    assert.match(d.progress.join(" "), /MSU VPN/);
  });

  test("CLI Enter, then p: the wait stops; the paste step shows the key steps and the MSU page", async () => {
    mindRouter(["pending"]);
    const d = dialog(["", "P", " mr2-pasted "]);
    const cred = await viaFake(() => login(d.cb as never));
    assert.equal(cred.access, "mr2-pasted");
    assert.equal(cred.signInMethod, "paste");
    assert.equal(d.shown.length, 2);
    assert.match(d.shown[1].instructions ?? "", /Create New Key[\s\S]*api-access\.html/);
    assert.match(d.prompts[2], /Paste your key/);
    const polls = seen.filter((s) => s.path.endsWith("/status")).length;
    await new Promise((ok) => setTimeout(ok, 50));
    assert.equal(seen.filter((s) => s.path.endsWith("/status")).length, polls);
  });

  test("CLI p at step 1: no link request, the paste step at once", async () => {
    mindRouter(["pending"]);
    const d = dialog(["p", "mr2-pasted"]);
    const cred = await viaFake(() => login(d.cb as never));
    assert.equal(cred.access, "mr2-pasted");
    assert.equal(seen.filter((s) => s.path.startsWith("/api/v1/device-link")).length, 0);
    assert.match(d.shown[0].instructions ?? "", /api-access\.html/);
  });

  test("CLI Esc while waiting: the wait stops", async () => {
    mindRouter(["pending"]);
    const stop = new AbortController();
    const d = dialog([""], stop.signal);
    const result = viaFake(() => login(d.cb as never));
    while (!d.shown.length) await new Promise((ok) => setTimeout(ok, 5));
    stop.abort();
    await assert.rejects(result, /cancelled/);
    const polls = seen.filter((s) => s.path.endsWith("/status")).length;
    await new Promise((ok) => setTimeout(ok, 50));
    assert.equal(seen.filter((s) => s.path.endsWith("/status")).length, polls);
  });
});
