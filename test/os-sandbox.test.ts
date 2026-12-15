// The macOS OS sandbox (bin/os-sandbox.js, bin/catchat.sb) and its warning (src/catchat/os-sandbox.ts).
// The tests that start sandbox-exec run on macOS only. test/mac-sandbox.sh has the full manual test.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { agentCommand, appFolder, osSandboxSupported, SANDBOX_EXEC, sandboxArgs, unsafeProject } from "../bin/os-sandbox.js";
import { osSandboxWarning, registerOsSandbox } from "../src/catchat/os-sandbox.ts";
import { fakeCtx, fakePi } from "./fake-pi.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "catchat-os-sandbox-")));
const project = join(root, "project");
const tmp = join(root, "tmp");
const catchat = join(root, "catchat");
mkdirSync(project);
mkdirSync(tmp);
writeFileSync(join(root, "secret.txt"), "secret");
const opts = { project, catchat, tmp, app: appFolder(), node: join(process.execPath, "..", "..") };

test("sandboxArgs: real paths, and ~/.catchat is made", () => {
  const link = join(root, "project-link");
  symlinkSync(project, link);
  const args = sandboxArgs({ ...opts, project: link });
  assert.ok(args.includes(`PROJECT=${project}`));
  assert.ok(args.includes(`CATCHAT=${catchat}`));
  assert.equal(args[0], "-f");
  assert.ok(args[1].endsWith("catchat.sb"));
});

test("agentCommand: a bad profile starts the agent without the sandbox, with the reason", { skip: !osSandboxSupported() }, () => {
  const bad = join(root, "bad.sb");
  writeFileSync(bad, "(version 1) (this is not sbpl");
  const [cmd, args, env] = agentCommand(process.execPath, ["-v"], { ...opts, profile: bad });
  assert.equal(cmd, process.execPath);
  assert.deepEqual(args, ["-v"]);
  assert.equal(env.CATCHAT_OS_SANDBOX, "failed");
  assert.ok(env.CATCHAT_OS_SANDBOX_ERROR);
});

test("agentCommand: a missing project starts without the sandbox", () => {
  const [cmd, , env] = agentCommand(process.execPath, [], { ...opts, project: join(root, "no-such-folder") });
  assert.equal(cmd, process.execPath);
  assert.equal(env.CATCHAT_OS_SANDBOX, "failed");
});

test("the sandbox: write in the project, no read outside, no open(1)", { skip: !osSandboxSupported() }, () => {
  const script = `const fs = require("fs");
fs.writeFileSync(${JSON.stringify(join(project, "a.txt"))}, "a");
let read = "read";
try { fs.readFileSync(${JSON.stringify(join(root, "secret.txt"))}); } catch (e) { read = e.code; }
let write = "written";
try { fs.writeFileSync(${JSON.stringify(join(root, "new.txt"))}, "x"); } catch (e) { write = e.code; }
const open = require("child_process").spawnSync("/usr/bin/open", ["-g", "-a", "Calculator"]).status;
console.log(JSON.stringify({ read, write, open, env: process.env.CATCHAT_OS_SANDBOX }));`;
  const [cmd, args, env] = agentCommand(process.execPath, ["-e", script], opts);
  assert.equal(cmd, SANDBOX_EXEC);
  const r = spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, ...env } });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.read, "EPERM");
  assert.equal(out.write, "EPERM");
  assert.notEqual(out.open, 0);
  assert.equal(out.env, "on");
  assert.equal(env.npm_config_cache, join(catchat, "cache", "npm"));
});

test("the warning: only when sandbox-exec failed", async () => {
  assert.equal(osSandboxWarning({ CATCHAT_OS_SANDBOX: "on" }), undefined);
  assert.equal(osSandboxWarning({ CATCHAT_OS_SANDBOX: "off" }), undefined);
  assert.match(osSandboxWarning({ CATCHAT_OS_SANDBOX: "failed", CATCHAT_OS_SANDBOX_ERROR: "no profile" })!, /^OS sandbox off: .*no profile/);

  const saved = { CATCHAT_OS_SANDBOX: process.env.CATCHAT_OS_SANDBOX, CATCHAT_OS_SANDBOX_ERROR: process.env.CATCHAT_OS_SANDBOX_ERROR };
  try {
    Object.assign(process.env, { CATCHAT_OS_SANDBOX: "failed", CATCHAT_OS_SANDBOX_ERROR: "no profile" });
    const { pi, fire } = fakePi({});
    registerOsSandbox(pi);
    const { ctx, notices, status } = fakeCtx(project, { hasUI: true });
    await fire("session_start", {}, ctx);
    await fire("session_start", {}, ctx);
    assert.equal(notices.length, 1, "one warning, not one for each session");
    assert.equal(notices[0].level, "warning");
    assert.equal(status["os-sandbox"], "OS sandbox: off");

    process.env.CATCHAT_OS_SANDBOX = "on";
    const on = fakeCtx(project, { hasUI: true });
    const p2 = fakePi({});
    registerOsSandbox(p2.pi);
    await p2.fire("session_start", {}, on.ctx);
    assert.equal(on.status["os-sandbox"], undefined);
  } finally {
    // Put back only these keys. A new process.env object does not change the real environment (os.homedir reads HOME there).
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test("unsafeProject: the home folder, a folder above it, and / are refused; a project in home is not", () => {
  const home = join(root, "home");
  mkdirSync(join(home, "Documents", "lab"), { recursive: true });
  symlinkSync(home, join(root, "home-link"));
  assert.equal(unsafeProject(home, home), true);
  assert.equal(unsafeProject(join(root, "home-link"), home), true, "a link to home");
  assert.equal(unsafeProject(root, home), true, "a folder above home");
  assert.equal(unsafeProject("/", home), true);
  assert.equal(unsafeProject(join(home, "Documents", "lab"), home), false);
  assert.equal(unsafeProject(project, home), false, "a folder next to home");
});

test("bin/catchat.js does not start in the home folder", () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "catchat-home-")));
  const r = spawnSync(process.execPath, [join(import.meta.dirname, "..", "bin", "catchat.js"), "-p", "hi"],
    { cwd: home, env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: "utf8", timeout: 20_000 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Open a project folder, not your home folder/);
});
