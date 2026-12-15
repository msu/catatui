import assert from "node:assert/strict";
import { test } from "node:test";
import { catchatSettings, IDLE_TIMEOUT_MS, MAX_RETRIES } from "../bin/settings.js";

test("catchatSettings: a new file gets the CatChat defaults (90 s idle timeout, 5 retries)", () => {
  assert.deepEqual(catchatSettings({}, "1.0.0"), { hideThinkingBlock: true, httpIdleTimeoutMs: IDLE_TIMEOUT_MS, retry: { maxRetries: MAX_RETRIES } });
  assert.equal(IDLE_TIMEOUT_MS, 90_000);
  assert.equal(MAX_RETRIES, 5);
});

test("catchatSettings: the student's values stay; other retry keys stay; the changelog version moves", () => {
  const s = { hideThinkingBlock: false, httpIdleTimeoutMs: 0, retry: { maxRetries: 1, baseDelayMs: 500 }, lastChangelogVersion: "0.9" };
  assert.deepEqual(catchatSettings(s, "1.0.0"), { ...s, lastChangelogVersion: "1.0.0" });
  assert.deepEqual(catchatSettings({ retry: { enabled: false } }, "1").retry, { enabled: false, maxRetries: MAX_RETRIES });
});
