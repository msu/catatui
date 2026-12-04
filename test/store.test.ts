// store.ts: the CatChat key on disk (auth.json), sign-out, and the expiry warning. A temporary PI_CODING_AGENT_DIR.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { PROVIDER_ID } from "../src/catchat/config.ts";
import { clearSignIn, expiryDays, readCredential, saveCredential, savedDefaultProvider } from "../src/catchat/store.ts";

let dir = "";
let old: string | undefined;
const read = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"));
const write = (name: string, data: unknown) => writeFileSync(join(dir, name), JSON.stringify(data));

// The hooks are in a describe block, so they run only for these tests (also with --test-isolation=none).
describe("store", () => {
  beforeEach(() => {
    old = process.env.PI_CODING_AGENT_DIR;
    dir = join(mkdtempSync(join(tmpdir(), "catchat-store-")), "agent");
    process.env.PI_CODING_AGENT_DIR = dir;
  });
  afterEach(() => {
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = old;
  });

  test("no auth.json: no credential, no default provider", () => {
    assert.equal(readCredential(), undefined);
    assert.equal(savedDefaultProvider(), undefined);
    assert.equal(expiryDays(), undefined);
  });

  test("saveCredential makes the folder, keeps other providers, and only the student can read the file", () => {
    saveCredential({ access: "sk-1", expires: 123 });
    write("auth.json", { ...read("auth.json"), other: { type: "api_key", key: "x" } });
    saveCredential({ access: "sk-2", refresh: "r", expires: 456, user: "jdoe" });
    const data = read("auth.json");
    assert.deepEqual(data[PROVIDER_ID], { type: "oauth", access: "sk-2", refresh: "r", expires: 456, user: "jdoe" });
    assert.deepEqual(data.other, { type: "api_key", key: "x" });
    assert.deepEqual(readCredential(), data[PROVIDER_ID]);
    if (process.platform !== "win32") assert.equal(statSync(join(dir, "auth.json")).mode & 0o777, 0o600);
  });

  test("saveCredential with no user writes no user field", () => {
    saveCredential({ access: "sk-1", expires: 1 });
    assert.equal("user" in read("auth.json")[PROVIDER_ID], false);
    assert.equal(read("auth.json")[PROVIDER_ID].refresh, "");
  });

  test("readCredential ignores an entry with no access key", () => {
    saveCredential({ access: "sk-1", expires: 1 });
    write("auth.json", { [PROVIDER_ID]: { type: "oauth" } });
    assert.equal(readCredential(), undefined);
  });

  test("clearSignIn removes only the CatChat key, model list, and CatChat default model", () => {
    saveCredential({ access: "sk-1", expires: 1 });
    write("auth.json", { ...read("auth.json"), other: { key: "keep" } });
    write("models-store.json", { [PROVIDER_ID]: ["m"], other: ["keep"] });
    write("settings.json", { defaultProvider: PROVIDER_ID, defaultModel: "m", theme: "dark" });
    clearSignIn();
    assert.deepEqual(read("auth.json"), { other: { key: "keep" } });
    assert.deepEqual(read("models-store.json"), { other: ["keep"] });
    assert.deepEqual(read("settings.json"), { theme: "dark" });
  });

  test("clearSignIn keeps a default model of a different provider", () => {
    saveCredential({ access: "sk-1", expires: 1 });
    write("settings.json", { defaultProvider: "other", defaultModel: "m" });
    clearSignIn();
    assert.deepEqual(read("settings.json"), { defaultProvider: "other", defaultModel: "m" });
    assert.equal(savedDefaultProvider(), "other");
  });

  test("clearSignIn makes no files when there are none", () => {
    clearSignIn();
    assert.equal(existsSync(join(dir, "auth.json")), false);
    assert.equal(existsSync(join(dir, "settings.json")), false);
  });

  test("expiryDays: no warning before the last 14 days, then the days left, then 0 or less", () => {
    const day = 86_400_000;
    const cred = (ms: number) => ({ type: "oauth" as const, access: "a", refresh: "", expires: Date.now() + ms });
    assert.equal(expiryDays(cred(30 * day)), undefined);
    assert.equal(expiryDays(cred(14 * day + 60_000)), undefined);
    assert.equal(expiryDays(cred(10 * day - 60_000)), 10);
    assert.equal(expiryDays(cred(60_000)), 1);
    assert.ok((expiryDays(cred(-2 * day)) ?? 1) <= 0);
    assert.equal(expiryDays({ access: "a" } as never), undefined);
  });

  test("expiryDays reads the saved key", () => {
    saveCredential({ access: "sk-1", expires: Date.now() + 3 * 86_400_000 - 60_000 });
    assert.equal(expiryDays(), 3);
  });
});
