import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { promisify } from "node:util";
import { test } from "node:test";
import { checkFastUpdate, fastInstall, fastUpdateFor, startFastInstaller, FAST_UPDATE_SITE } from "../desktop/fast-update.ts";

const installedCommit = "a".repeat(40);
const publishedCommit = "b".repeat(40);
const installed = { commit: installedCommit };
const release = { commit: publishedCommit, date: "2026-12-17" };

test("only an explicit fast-channel install with a valid commit opts in", () => {
  assert.deepEqual(fastInstall({ channel: "fast", ...installed }), installed);
  assert.equal(fastInstall({ root: "/legacy", ...installed }), undefined);
  assert.equal(fastInstall({ channel: "uit", ...installed }), undefined);
  assert.equal(fastInstall({ channel: "fast", commit: "a" }), undefined);
  assert.equal(fastInstall(null), undefined);
});

test("a different fast-channel commit is an update", () => {
  assert.deepEqual(fastUpdateFor(installed, { ...release, notes: "Some changes" }), release);
  assert.equal(fastUpdateFor(installed, { ...release, commit: installedCommit }), undefined);
  assert.equal(fastUpdateFor(installed, { ...release, date: "2026-02-30" }), undefined);
  assert.equal(fastUpdateFor(installed, { ...release, commit: "master" }), undefined);
});

test("the fast-channel version check stays on the configured site and ignores failed responses", async () => {
  const valid: typeof fetch = async (url, init) => {
    assert.equal(String(url), `${FAST_UPDATE_SITE}version.json`);
    assert.equal(init?.redirect, "error");
    assert.ok(init?.signal);
    return Response.json(release);
  };
  assert.deepEqual(await checkFastUpdate(installed, valid), release);
  assert.equal(await checkFastUpdate(installed, async () => new Response("not JSON")), undefined);
  assert.equal(await checkFastUpdate(installed, async () => new Response(" ".repeat(8_193))), undefined);
  assert.equal(await checkFastUpdate(installed, async () => new Response(null, { status: 404 })), undefined);
  assert.equal(await checkFastUpdate(installed, async () => { throw new Error("Offline"); }), undefined);
});

test("the fast updater leaves older installations on the browser handoff", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "catchat-fast-legacy-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const desktop = join(root, "desktop");
  const logs = join(root, "logs");
  await mkdir(desktop);
  assert.equal(await startFastInstaller(desktop, publishedCommit, logs), false);
  assert.equal(existsSync(logs), false);
});

test("a local installer waits for Desktop to exit and receives the pinned commit", { skip: process.platform === "win32" }, async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "catchat-fast-install-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const desktop = join(root, "desktop");
  const scripts = join(desktop, "fast-installers");
  const logs = join(root, "logs");
  const marker = join(root, "done");
  await mkdir(scripts, { recursive: true });
  const name = process.platform === "darwin" ? "install.sh" : "install-linux.sh";
  await writeFile(join(scripts, name), [
    'printf "%s %s\n" "$CATCHAT_DESKTOP_COMMIT" "$CATCHAT_DESKTOP_RELAUNCH"',
    'printf "installed" > "$CATCHAT_DESKTOP_APP/done"',
  ].join("\n"));
  const module = new URL("../desktop/fast-update.ts", import.meta.url).href;
  const fixture = `
    import { existsSync } from "node:fs";
    import { startFastInstaller } from ${JSON.stringify(module)};
    const [desktop, commit, logs, marker] = process.argv.slice(1);
    if (!await startFastInstaller(desktop, commit, logs)) throw new Error("Installer missing");
    await new Promise(resolve => setTimeout(resolve, 150));
    if (existsSync(marker)) throw new Error("Installer ran before Desktop quit");
  `;
  await promisify(execFile)(process.execPath, ["--input-type=module", "-e", fixture, desktop, publishedCommit, logs, marker]);
  for (let attempt = 0; attempt < 40 && !existsSync(marker); attempt++) await pause(100);
  assert.equal(await readFile(marker, "utf8"), "installed");
  const [run] = await readdir(logs);
  assert.equal((await readFile(join(logs, run, "update.log"), "utf8")).trim(), `${publishedCommit} 1`);
});
