import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { registerSandbox, sandboxOn, setSandbox, uncheckable } from "../src/catchat/sandbox.ts";
import { fakeCtx, fakePi } from "./fake-pi.ts";

// The real path, like process.cwd() in pi. On macOS, tmpdir() is a symbolic link (/var -> /private/var).
const root = realpathSync(mkdtempSync(join(tmpdir(), "catchat-sandbox-")));
const project = join(root, "project");
mkdirSync(project);
writeFileSync(join(root, "secret.txt"), "x");
symlinkSync(join(root, "secret.txt"), join(project, "link.txt"));

const { pi, fire } = fakePi({ "no-sandbox": false });
registerSandbox(pi);
const { ctx } = fakeCtx(project, { hasUI: false });
await fire("session_start", {}, ctx);

const call = (toolName: string, input: Record<string, unknown>) => fire("tool_call", { toolName, input }, ctx);
const blocked = async (toolName: string, input: Record<string, unknown>) => (await call(toolName, input))?.block === true;

test("file tools: paths in the project are allowed", async () => {
  assert.equal(await blocked("read", { path: "src/a.py" }), false);
  assert.equal(await blocked("write", { path: join(project, "b.txt") }), false);
  assert.equal(await blocked("ls", {}), false);
  assert.equal(await blocked("read", { path: "@notes.md" }), false);
});

test("file tools: paths outside the project are blocked", async () => {
  assert.equal(await blocked("read", { path: "/etc/passwd" }), true);
  assert.equal(await blocked("read", { path: "../secret.txt" }), true);
  assert.equal(await blocked("edit", { path: "~/.bashrc" }), true);
  assert.equal(await blocked("write", { path: join(root, "x") }), true);
});

test("file tools: a symbolic link to a file outside the project is blocked", async () => {
  assert.equal(await blocked("read", { path: "link.txt" }), true);
});

test("file tools: a new file in a linked folder outside the project is blocked", async () => {
  mkdirSync(join(root, "outside"), { recursive: true });
  symlinkSync(join(root, "outside"), join(project, "linkdir"));
  assert.equal(await blocked("write", { path: "linkdir/new.txt" }), true);
  assert.equal(await blocked("write", { path: "linkdir/a/b/new.txt" }), true);
});

test("a project path with a symbolic link in it: new files are allowed", async () => {
  const linked = join(root, "linked-project");
  symlinkSync(project, linked);
  const r = await fire("tool_call", { toolName: "write", input: { path: "new/file.txt" } }, fakeCtx(linked, { hasUI: false }).ctx);
  assert.equal(r, undefined);
});

test("shell: commands with paths outside the project are blocked", async () => {
  for (const command of ["cat /etc/passwd", "cd .. && ls", "ls ~", "cat $HOME/.ssh/id_rsa", "cp a.txt ${HOME}/b", "echo x > /tmp/y"]) {
    assert.equal(await blocked("bash", { command }), true, command);
  }
  assert.equal(await blocked("server", { action: "start", command: "python3 -m http.server -d /" }), true);
});

test("shell: commands in the project are allowed", async () => {
  for (const command of ["npm test", "python3 main.py", "ls -la src", "node x.js > /dev/null 2>&1", "git status"]) {
    assert.equal(await blocked("bash", { command }), false, command);
  }
  assert.equal(await blocked("server", { action: "stop", id: "1" }), false);
});

test("the block reason names the path and the fix", async () => {
  const r = await call("read", { path: "/etc/passwd" });
  assert.match(r.reason, /\/etc\/passwd is outside the project folder/);
  assert.match(r.reason, /--no-sandbox/);
});

test("with the sandbox off, nothing is blocked", async () => {
  setSandbox(ctx as any, false);
  try {
    assert.equal(sandboxOn(), false);
    assert.equal(await blocked("read", { path: "/etc/passwd" }), false);
    assert.equal(await blocked("bash", { command: "cat /etc/passwd" }), false);
  } finally {
    setSandbox(ctx as any, true);
  }
});

test("move and copy: both paths are checked", async () => {
  assert.equal(await blocked("move", { from: "a.txt", to: "../a.txt" }), true);
  assert.equal(await blocked("copy", { from: "/etc/passwd", to: "p.txt" }), true);
  assert.equal(await blocked("move", { from: "a.txt", to: "b/a.txt" }), false);
});

test("git tools: paths and the clone folder are checked", async () => {
  assert.equal(await blocked("git_restore", { paths: ["a.txt", "../x"] }), true);
  assert.equal(await blocked("git_clone", { url: "https://github.com/a/b", folder: "~/b" }), true);
  assert.equal(await blocked("git_diff", { path: "src" }), false);
});

test("run: the program and each argument are checked", async () => {
  assert.equal(await blocked("run", { program: "python3", args: ["main.py", "--out=build/x"] }), false);
  assert.equal(await blocked("run", { program: "cat", args: ["/etc/passwd"] }), true);
  assert.equal(await blocked("run", { program: "python3", args: ["src/../../x.py"] }), true);
  assert.equal(await blocked("run", { program: "node", args: ["--out=../x"] }), true);
  assert.equal(await blocked("run", { program: "/usr/bin/python3", args: [] }), true);
  assert.equal(await blocked("run", { program: "curl", args: ["https://example.com/a/b"] }), false);
});

// The bypasses from the security audit (tmp/security-audit.md, F1).
test("shell: path forms that got around the check are blocked", async () => {
  const commands = [
    "cat ~someone/.ssh/id_rsa", "cd && cat .ssh/id_rsa", "cd; cat x", "cd -; cat x", "cat $OLDPWD/x", "popd",
    "cat src/../../x", "cat x/../../../etc/passwd", "cat \"${HOME:-}/.ssh/id_rsa\"", "cat ${HOME}/x",
    "cat \\/etc/passwd", "cat {/etc,x}/passwd", "cat $TMPDIR/x", "cp a $HOME", "X=/etc; cat x",
  ];
  const saved = process.env.TMPDIR;
  process.env.TMPDIR = "/tmp";
  try {
    for (const command of commands) assert.equal(await blocked("bash", { command }), true, command);
  } finally {
    if (saved === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = saved;
  }
});

test("shell: normal commands in the project still pass", async () => {
  const commands = [
    "ls", "cat src/a.ts", "npm test", "git status", "python3 main.py", "node app.js", "cd src && ls",
    "echo hi > out.txt", "cat a/../b.txt", "sed -i 's/a/b/' x.txt", "curl https://example.com/a/b", "grep -r \"\\1\" src",
    "cd src", "echo $USER",
  ];
  for (const command of commands) assert.equal(await blocked("bash", { command }), false, command);
});

test("uncheckable: commands that the text check cannot judge", () => {
  for (const command of [
    "cat $(printf '\\57etc\\57passwd')", "cat `echo /etc/passwd`", "eval \"$X\"", "printf '\\057etc'",
    "cat $'\\x2fetc'", "python3 -c \"print(open(chr(47)+'etc/passwd').read())\"", "node -e \"require('fs')\"",
    "ls && perl -e 'print 1'", "cat${IFS}/etc/passwd", "ruby -e 'x'", "osascript -e 'x'", "node -pe 1", "deno eval 'x'",
  ]) assert.ok(uncheckable(command), command);
  for (const command of ["python3 main.py", "node app.js", "npm test", "sed 's/\\(a\\)/\\1/' x", "ls -la", "python3 -m pytest"]) {
    assert.equal(uncheckable(command), undefined, command);
  }
});
