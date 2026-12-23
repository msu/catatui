// bin/old-key.js: a CatChat key from before the MindRouter switch counts as signed out. A temp agent folder only.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isOldSignIn, removeOldSignIn, SWITCH } from "../bin/old-key.js";
import { MINDROUTER_SWITCH } from "../src/catchat/config.ts";

const AFTER = MINDROUTER_SWITCH + 1;
const oldCred = { type: "oauth", access: "sk-litellm", refresh: "", expires: AFTER + 86_400_000, user: "abc123_catatui" };
const newCred = { ...oldCred, access: "mr2-new", signInMethod: "link", expiryKnown: true };

function folder(files: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), "old-key-"));
  for (const [name, data] of Object.entries(files)) writeFileSync(join(dir, name), JSON.stringify(data));
  return dir;
}
const read = (dir: string, name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"));

test("the switch time is the same as config.ts", () => assert.equal(SWITCH, MINDROUTER_SWITCH));

test("isOldSignIn: after the switch, a CatChat sign-in with no signInMethod", () => {
  assert.equal(isOldSignIn(oldCred, AFTER), true);
  assert.equal(isOldSignIn(oldCred, MINDROUTER_SWITCH - 1), false);
  assert.equal(isOldSignIn(newCred, AFTER), false);
  assert.equal(isOldSignIn({ ...newCred, signInMethod: "paste" }, AFTER), false);
  assert.equal(isOldSignIn(undefined, AFTER), false);
  assert.equal(isOldSignIn({ type: "oauth" }, AFTER), false);
});

test("removeOldSignIn: removes only the CatChat entries; other providers and settings stay", () => {
  const dir = folder({
    "auth.json": { catchat: oldCred, "openai-codex": { type: "oauth", access: "other" } },
    "models-store.json": { catchat: { models: [{ id: "Qwen3.8-27B", contextWindow: 983_000 }] }, other: { models: [{ id: "x" }] } },
    "settings.json": { defaultProvider: "catchat", defaultModel: "Qwen3.8-27B", hideThinkingBlock: true },
  });
  try {
    assert.equal(removeOldSignIn(dir, AFTER), true);
    assert.deepEqual(read(dir, "auth.json"), { "openai-codex": { type: "oauth", access: "other" } });
    assert.deepEqual(read(dir, "models-store.json"), { other: { models: [{ id: "x" }] } });
    assert.deepEqual(read(dir, "settings.json"), { hideThinkingBlock: true });
    if (process.platform !== "win32") assert.equal(statSync(join(dir, "auth.json")).mode & 0o777, 0o600);
    // A second start: nothing to remove.
    assert.equal(removeOldSignIn(dir, AFTER), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("removeOldSignIn: no change for a new sign-in, before the switch, or with no files", () => {
  const dir = folder({ "auth.json": { catchat: newCred }, "settings.json": { defaultProvider: "catchat", defaultModel: "qwen-dense-latest" } });
  try {
    assert.equal(removeOldSignIn(dir, AFTER), false);
    assert.equal(read(dir, "auth.json").catchat.access, "mr2-new");
    assert.equal(read(dir, "settings.json").defaultProvider, "catchat");
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const before = folder({ "auth.json": { catchat: oldCred } });
  try {
    assert.equal(removeOldSignIn(before, MINDROUTER_SWITCH - 1), false);
    assert.equal(read(before, "auth.json").catchat.access, "sk-litellm");
  } finally { rmSync(before, { recursive: true, force: true }); }
  const empty = folder({});
  try { assert.equal(removeOldSignIn(empty, AFTER), false); } finally { rmSync(empty, { recursive: true, force: true }); }
  assert.equal(removeOldSignIn(join(tmpdir(), "no-such-folder-old-key"), AFTER), false);
});
