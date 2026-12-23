// auth.ts: the pasted key and the MSU SSO sign-in (loopback redirect with PKCE). No network: a stand-in fetch for CatChat.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { afterEach, describe, mock, test } from "node:test";
import { cleanKey, keyCheck, keyPageName, keySteps, login, pastedKey, refreshToken, ssoLogin } from "../src/catchat/auth.ts";
import { CATCHAT_ACCESS, CATCHAT_API, keyPage, MINDROUTER_SWITCH, ssoOn } from "../src/catchat/config.ts";

const realFetch = globalThis.fetch;
type Call = { url: string; init?: RequestInit };
let calls: Call[] = [];

// Send the CatChat URLs to reply(). Other URLs (the loopback) use the real fetch.
function fakeCatChat(reply: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  calls = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith(CATCHAT_API) && !url.startsWith(CATCHAT_ACCESS)) return realFetch(input, init);
    calls.push({ url, init });
    return reply(url, init);
  }) as typeof fetch;
}

// The hooks are in a describe block, so they run only for these tests (also with --test-isolation=none).
describe("auth", () => {
  afterEach(() => { globalThis.fetch = realFetch; mock.timers.reset(); });
  // The old sign-in (paste, SSO) is for the time before the MindRouter switch. From the switch, login uses the device link
  // (device-link.test.ts). Only Date is fake, so the timers still run.
  const beforeSwitch = () => mock.timers.enable({ apis: ["Date"], now: MINDROUTER_SWITCH - 60_000 });

  test("cleanKey removes smart quotes, zero-width characters, spaces, and export and Bearer prefixes", () => {
    assert.equal(cleanKey("  sk-abc123  "), "sk-abc123");
    assert.equal(cleanKey("“sk-abc123”"), "sk-abc123");
    assert.equal(cleanKey("sk-abc​123﻿"), "sk-abc123");
    assert.equal(cleanKey("export CATCHAT_API_KEY='sk-abc123'"), "sk-abc123");
    assert.equal(cleanKey("Bearer sk-abc123"), "sk-abc123");
    assert.equal(cleanKey("sk-abc\n123"), "sk-abc123");
    assert.equal(cleanKey("“ ”"), "");
  });

  test("pastedKey: an empty key fails with no request", async () => {
    fakeCatChat(() => new Response("", { status: 200 }));
    await assert.rejects(pastedKey(" “” "), /The key is empty/);
    assert.equal(calls.length, 0);
  });

  test("pastedKey: a key that CatChat accepts gives a credential for 180 days", async () => {
    fakeCatChat(() => new Response("{}", { status: 200 }));
    const before = Date.now();
    const cred = await pastedKey("Bearer sk-good");
    assert.equal(cred.access, "sk-good");
    assert.equal(cred.refresh, "");
    assert.equal(cred.signInMethod, "paste");
    assert.equal(cred.expiryKnown, false);
    assert.equal(cred.user, undefined);
    const days = (cred.expires - before) / 86_400_000;
    assert.ok(days > 179.9 && days < 180.1, `days: ${days}`);
    assert.equal(calls[0].url, `${CATCHAT_API}/v1/models`);
    assert.equal((calls[0].init?.headers as Record<string, string>).Authorization, "Bearer sk-good");
  });

  test("pastedKey saves the authenticated MindRouter username", async () => {
    fakeCatChat((url) => new Response(JSON.stringify(url.endsWith("/v1/me/limits") ? { username: "j_doe", user_id: 42 } : { data: [] })));
    const cred = await pastedKey("mr2-good");
    assert.equal(cred.user, "j_doe");
    assert.equal(calls[1].url, `${CATCHAT_API}/v1/me/limits`);
    assert.equal((calls[1].init?.headers as Record<string, string>).Authorization, "Bearer mr2-good");
    assert.equal(calls[1].init?.redirect, "error");
  });

  test("pastedKey succeeds when identity is unavailable or malformed", async () => {
    for (const reply of [() => new Response("{}", { status: 404 }), () => new Response("not JSON"),
      () => new Response(JSON.stringify({ username: 42 })), () => new Response(JSON.stringify({ username: "bad\nname" })),
      () => { throw new TypeError("fetch failed"); }]) {
      fakeCatChat((url) => url.endsWith("/v1/me/limits") ? reply() : new Response("{}"));
      const cred = await pastedKey("mr2-good");
      assert.equal(cred.user, undefined);
      assert.equal(cred.signInMethod, "paste");
    }
  });

  test("pastedKey: a key that CatChat refuses fails with a plain message", async () => {
    fakeCatChat(() => new Response("no", { status: 401 }));
    await assert.rejects(pastedKey("sk-bad"), /CatChat did not accept the key/);
  });

  test("pastedKey: no connection (2 tries) tells the student to check the network and the VPN", async () => {
    keyCheck.retryMs = 0;
    fakeCatChat(() => { throw new TypeError("fetch failed"); });
    await assert.rejects(pastedKey("sk-x"), /Cannot connect to CatChat \(fetch failed\).*MSU VPN/);
    assert.equal(calls.length, 2);
  });

  test("pastedKey: one dropped connection, then the second try works", async () => {
    keyCheck.retryMs = 0;
    let n = 0;
    fakeCatChat(() => { if (n++ === 0) throw new TypeError("fetch failed"); return new Response("{}", { status: 200 }); });
    assert.equal((await pastedKey("sk-x")).access, "sk-x");
  });

  test("login with CATCHAT_SSO=1: no choice cancels the sign-in", async () => {
    process.env.CATCHAT_SSO = "1";
    beforeSwitch();
    try {
      await assert.rejects(login({ onSelect: async () => undefined } as never), /The sign-in was cancelled/);
    } finally {
      delete process.env.CATCHAT_SSO;
    }
  });

  test("SSO is off unless CATCHAT_SSO=1; the key page is catchat access before the switch, the dashboard after", () => {
    assert.equal(ssoOn({}), false);
    assert.equal(ssoOn({ CATCHAT_SSO: "1" }), true);
    assert.equal(keyPage(MINDROUTER_SWITCH - 1), CATCHAT_ACCESS);
    assert.equal(keyPage(MINDROUTER_SWITCH), `${CATCHAT_API}/dashboard`);
    assert.equal(keyPageName(MINDROUTER_SWITCH - 1), "catchat access");
    assert.match(keySteps(MINDROUTER_SWITCH - 1).join(" "), /Free Key/);
    assert.match(keySteps(MINDROUTER_SWITCH).join(" "), /Dashboard/);
    assert.match(keySteps(MINDROUTER_SWITCH).join(" "), /"\+ Create New Key"/);
  });

  test("login (no SSO): no choice; the browser opens the key page, then the pasted key is tested", async () => {
    fakeCatChat(() => new Response("{}", { status: 200 }));
    const prompts: string[] = [];
    let opened = "";
    beforeSwitch();
    const cred = await login({
      onSelect: async () => assert.fail("no choice without SSO"),
      onPrompt: async (p: { message: string }) => { prompts.push(p.message); return prompts.length === 1 ? "" : " sk-pasted "; },
      onAuth: (a: { url: string }) => { opened = a.url; },
    } as never);
    assert.equal(opened, keyPage());
    assert.match(prompts[0], /Press <enter>/);
    assert.match(prompts[1], /Paste your key/);
    assert.equal(cred.access, "sk-pasted");
  });

  test("refreshToken: an expired key tells the student to sign in again", async () => {
    await assert.rejects(refreshToken({ access: "a", refresh: "", expires: 0 }), /Run \/catchat login/);
  });

  // ---- SSO ----

  // Start ssoLogin. auth: the connect URL and its parameters, when the app opens the browser.
  // manual: the text that the student pastes (SSH), made from the connect URL.
  function startSso(opts: { manual?: (u: URL) => string } = {}) {
    const abort = new AbortController();
    const progress: string[] = [];
    let gotAuth!: (u: URL) => void;
    const auth = new Promise<URL>((r) => { gotAuth = r; });
    const result = ssoLogin({
      onAuth: (a: { url: string }) => gotAuth(new URL(a.url)),
      onProgress: (m: string) => progress.push(m),
      onManualCodeInput: opts.manual ? () => auth.then(opts.manual) : undefined,
      signal: abort.signal,
    } as never);
    // A test can await the result late. Mark it handled now.
    result.catch(() => {});
    // Stop the loopback after the test, so its 5-minute timer does not keep the test process open.
    const stop = () => abort.abort();
    return { result, auth, progress, stop };
  }

  const sha256url = (s: string) => createHash("sha256").update(s).digest("base64url");

  test("sso: the connect URL has the loopback redirect, a state, and an S256 challenge", async () => {
    fakeCatChat(() => new Response("{}", { status: 500 }));
    const s = startSso();
    try {
      const u = await s.auth;
      assert.equal(`${u.origin}${u.pathname}`, `${CATCHAT_ACCESS}/connect`);
      assert.match(u.searchParams.get("redirect_uri") ?? "", /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
      assert.equal(u.searchParams.get("code_challenge_method"), "S256");
      assert.ok((u.searchParams.get("state") ?? "").length >= 40);
      assert.ok((u.searchParams.get("code_challenge") ?? "").length >= 40);
    } finally { s.stop(); }
  });

  test("sso: the loopback refuses other paths, a wrong state, and no code, and still waits", async () => {
    fakeCatChat(() => Response.json({ key: "sk-sso", key_alias: "jdoe", team_id: "t", team_alias: "Student", expires_at: "2027-06-01T00:00:00Z" }));
    const s = startSso();
    try {
      const u = await s.auth;
      const cb = u.searchParams.get("redirect_uri")!;
      const state = u.searchParams.get("state")!;
      const other = await fetch(cb.replace("/callback", "/other"));
      assert.equal(other.status, 404);
      const wrong = await fetch(`${cb}?state=not-ours&code=c1`);
      assert.equal(wrong.status, 400);
      assert.match(await wrong.text(), /different sign-in/);
      const noCode = await fetch(`${cb}?state=${state}`);
      assert.equal(noCode.status, 400);
      const ok = await fetch(`${cb}?state=${state}&code=c1`);
      assert.equal(ok.status, 200);
      assert.match(await ok.text(), /Signed in to CatChat/);
      const cred = await s.result;
      assert.deepEqual(cred, { access: "sk-sso", refresh: "", expires: Date.parse("2027-06-01T00:00:00Z"), user: "jdoe" });
      assert.match(s.progress[0], /Getting your CatChat key/);
      // The token request sends the code, the redirect, and a verifier that matches the challenge.
      const token = calls.find((c) => c.url === `${CATCHAT_ACCESS}/connect/token`)!;
      const body = JSON.parse(String(token.init?.body));
      assert.equal(body.code, "c1");
      assert.equal(body.redirect_uri, cb);
      assert.equal(sha256url(body.code_verifier), u.searchParams.get("code_challenge"));
    } finally { s.stop(); }
  });

  test("sso: an error from the portal stops the sign-in with its description", async () => {
    fakeCatChat(() => new Response("{}", { status: 500 }));
    const s = startSso();
    try {
      const u = await s.auth;
      const res = await fetch(`${u.searchParams.get("redirect_uri")}?state=${u.searchParams.get("state")}&error=access_denied&error_description=Denied+by+user`);
      assert.match(await res.text(), /Key not approved/);
      await assert.rejects(s.result, /The key was not approved: Denied by user/);
      assert.equal(calls.length, 0);
    } finally { s.stop(); }
  });

  test("sso: a token error shows the HTTP status", async () => {
    fakeCatChat(() => new Response("bad code", { status: 400 }));
    const s = startSso();
    try {
      const u = await s.auth;
      await fetch(`${u.searchParams.get("redirect_uri")}?state=${u.searchParams.get("state")}&code=c2`);
      await assert.rejects(s.result, /CatChat did not give a key \(HTTP 400\): bad code/);
    } finally { s.stop(); }
  });

  test("sso: no connection for the token tells the student to check the network", async () => {
    fakeCatChat(() => { throw new TypeError("fetch failed"); });
    const s = startSso();
    try {
      const u = await s.auth;
      await fetch(`${u.searchParams.get("redirect_uri")}?state=${u.searchParams.get("state")}&code=c3`);
      await assert.rejects(s.result, /Cannot connect to CatChat/);
    } finally { s.stop(); }
  });

  test("sso: cancel stops the wait", async () => {
    fakeCatChat(() => new Response("{}", { status: 500 }));
    const s = startSso();
    await s.auth;
    s.stop();
    await assert.rejects(s.result, /The sign-in was cancelled/);
  });

  test("sso: a pasted redirect URL (SSH) works, and a URL from a different sign-in fails", async () => {
    fakeCatChat(() => Response.json({ key: "sk-ssh", key_alias: "a", team_id: "t", team_alias: "s", expires_at: "not a date" }));
    const ok = startSso({ manual: (u) => `http://127.0.0.1:1/callback?state=${u.searchParams.get("state")}&code=c4` });
    try {
      const cred = await ok.result;
      assert.equal(cred.access, "sk-ssh");
      // No date from the portal: 180 days.
      assert.ok(cred.expires > Date.now() + 179 * 86_400_000);
      assert.equal(JSON.parse(String(calls[0].init?.body)).code, "c4");
    } finally { ok.stop(); }

    const bad = startSso({ manual: () => "http://127.0.0.1:1/callback?state=other&code=c5" });
    try {
      await assert.rejects(bad.result, /different sign-in/);
    } finally { bad.stop(); }

    const bare = startSso({ manual: () => "  c6  " });
    try {
      await bare.result;
      assert.equal(JSON.parse(String(calls.at(-1)?.init?.body)).code, "c6");
    } finally { bare.stop(); }
  });

  test("sso: after an SSH paste, no timer keeps the process open", () => {
    // A child process signs in with a pasted code and a stand-in fetch, then must exit by itself.
    // Before the fix, the 5-minute loopback timer kept it open.
    const script = `
      import { ssoLogin } from ${JSON.stringify(new URL("../src/catchat/auth.ts", import.meta.url).href)};
      globalThis.fetch = async () => Response.json({ key: "k", key_alias: "a", expires_at: "2030-01-01T00:00:00Z" });
      const cred = await ssoLogin({ onAuth: () => {}, onManualCodeInput: async () => "code" });
      console.log(cred.access);
    `;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 15_000 });
    assert.equal(r.signal, null, "the process did not exit in 15 seconds");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), "k");
  });
});
