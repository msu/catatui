import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { registerPermissions, setJudge } from "../src/catchat/permissions.ts";
import { setSandbox } from "../src/catchat/sandbox.ts";
import { saveCredential } from "../src/catchat/store.ts";
import { fakeCtx, fakePi } from "./fake-pi.ts";

const project = realpathSync(mkdtempSync(join(tmpdir(), "catchat-perm-")));
// The auto mode tests need a sign-in, and the judge writes a log. Keep both out of the real ~/.catchat.
process.env.PI_CODING_AGENT_DIR = mkdtempSync(join(tmpdir(), "catchat-perm-agent-"));

// A new permissions state for each test, so "do not ask again" choices do not leak between tests.
// The mode and ta are for the process (they stay after a new session), so set them back to ask and off here.
function setup(answers: (string | undefined)[] = [], opts: { hasUI?: boolean } = {}) {
  const { pi, fire, commands } = fakePi();
  registerPermissions(pi);
  const quiet = fakeCtx(project).ctx;
  commands.get("mode").handler("ask", quiet);
  commands.get("mode").handler("ta off", quiet);
  const c = fakeCtx(project, { answers, hasUI: opts.hasUI });
  const call = (toolName: string, input: Record<string, unknown>) => fire("tool_call", { toolName, input }, c.ctx);
  const mode = (args: string) => commands.get("mode").handler(args, c.ctx);
  return { ...c, call, mode, fire };
}

test("ask: a file change asks, and No blocks it", async () => {
  const s = setup(["No"]);
  const r = await s.call("write", { path: "a.txt" });
  assert.equal(r.block, true);
  assert.equal(s.asked.length, 1);
  assert.match(s.asked[0].title, /Allow write a.txt/);
});

test("ask: Yes allows one change, then the next change asks again", async () => {
  const s = setup(["Yes", "No"]);
  assert.equal(await s.call("edit", { path: "a.txt" }), undefined);
  assert.equal((await s.call("edit", { path: "a.txt" })).block, true);
  assert.equal(s.asked.length, 2);
});

test("ask: 'do not ask again' allows later changes in the project only", async () => {
  const t = setup(["Yes, and do not ask again for file changes in this project this session", "No"]);
  assert.equal(await t.call("write", { path: "a.txt" }), undefined);
  assert.equal(await t.call("write", { path: "b/c.txt" }), undefined);
  assert.equal(t.asked.length, 1);
  // Outside the project, it asks again, and has no "do not ask again" choice.
  assert.equal((await t.call("write", { path: "../x.txt" })).block, true);
  assert.deepEqual(t.asked[1].options, ["Yes", "No"]);
  assert.match(t.asked[1].title, /outside the project folder/);
});

test("with no UI (CatChat CLI -p), changes and commands are blocked", async () => {
  const s = setup([], { hasUI: false });
  assert.equal((await s.call("write", { path: "a.txt" })).block, true);
  assert.equal((await s.call("bash", { command: "ls" })).block, true);
});

test("bash remembers only the approved package command or Git subcommand", async () => {
  const s = setup([
    `Yes, and do not ask again for "npm test" commands this session`, "No",
    `Yes, and do not ask again for "git status" commands this session`, "No",
  ]);
  assert.equal(await s.call("bash", { command: "npm test" }), undefined);
  assert.equal(await s.call("bash", { command: "npm test" }), undefined);
  assert.equal((await s.call("bash", { command: "npm run build" })).block, true);
  assert.equal(await s.call("bash", { command: "git status" }), undefined);
  assert.equal(await s.call("bash", { command: "git status" }), undefined);
  assert.equal((await s.call("bash", { command: "git log" })).block, true);
  assert.equal(s.asked.length, 4);
});

test("bash always asks for compound commands and Git global options", async () => {
  const s = setup([`Yes, and do not ask again for "npm test" commands this session`, "No", "No"]);
  await s.call("bash", { command: "npm test" });
  assert.equal((await s.call("bash", { command: "npm test && npm run build" })).block, true);
  assert.deepEqual(s.asked[1].options, ["Yes", "No"]);
  assert.equal((await s.call("bash", { command: "git --no-pager status" })).block, true);
  assert.deepEqual(s.asked[2].options, ["Yes", "No"]);
});

test("bash: risky commands and runners never offer 'do not ask again'", async () => {
  for (const command of ["npm exec", "perl", "ruby", "git push", "git commit -m x", "rm -rf build", "sudo ls", "chmod +x a", "npx create-app", "python3 x.py", "echo $(id)", "a; b", "a | b"]) {
    const s = setup(["No"]);
    await s.call("bash", { command });
    assert.deepEqual(s.asked[0].options, ["Yes", "No"], command);
  }
});

test("server start asks like bash; other server actions do not ask", async () => {
  const s = setup(["Yes"]);
  assert.equal(await s.call("server", { action: "start", command: "npm run dev" }), undefined);
  assert.match(s.asked[0].title, /in the background/);
  assert.equal(await s.call("server", { action: "stop", id: "1" }), undefined);
  assert.equal(s.asked.length, 1);
});

test("http: a URL that is not full is blocked", async () => {
  const s = setup();
  assert.match((await s.call("http", { url: "example.com" })).reason, /not a full URL/);
});

test("http: 'do not ask again' is for GET to the same host only", async () => {
  const s = setup(["Yes, and do not ask again for GET requests to example.com this session", "No", "No"]);
  assert.equal(await s.call("http", { url: "https://example.com/a" }), undefined);
  assert.equal(await s.call("http", { url: "https://example.com/b", method: "get" }), undefined);
  assert.equal((await s.call("http", { url: "https://example.com/b", method: "POST" })).block, true);
  assert.deepEqual(s.asked[1].options, ["Yes", "No"]);
  assert.equal((await s.call("http", { url: "https://other.org/" })).block, true);
});

test("accept-edits: an edit in the project runs with no question", async () => {
  const s = setup();
  await s.mode("accept-edits");
  assert.equal(await s.call("write", { path: "a.txt" }), undefined);
  assert.equal(await s.call("edit", { path: "b/c.txt" }), undefined);
  assert.equal(s.asked.length, 0);
});

test("accept-edits: delete, an edit outside the project, commands, and git_commit ask", async () => {
  const s = setup(["No", "No", "No", "No", "No"]);
  await s.mode("accept-edits");
  assert.equal((await s.call("delete", { path: "a.txt" })).block, true);
  assert.equal((await s.call("write", { path: "../x.txt" })).block, true);
  assert.match(s.asked[1].title, /outside the project folder/);
  assert.equal((await s.call("bash", { command: "npm test" })).block, true);
  assert.equal((await s.call("run", { program: "npm", args: ["test"] })).block, true);
  assert.equal((await s.call("git_commit", { message: "m" })).block, true);
  assert.equal(s.asked.length, 5);
});

test("accept-edits: a path that the tool reads as outside asks (@, ~, $HOME, a link to outside)", async () => {
  const outside = realpathSync(mkdtempSync(join(tmpdir(), "catchat-perm-out-")));
  symlinkSync(outside, join(project, "link-out"));
  const paths = ["@/etc/x", "@../x", "~/.zshenv", "~", "$HOME/.bashrc", "link-out/x"];
  const s = setup(paths.map(() => "No"));
  await s.mode("accept-edits");
  for (const path of paths) assert.equal((await s.call("write", { path })).block, true, path);
  assert.equal((await s.call("move", { from: "a.txt", to: "~/.zshenv" })).block, true);
  assert.equal((await s.call("mkdir", { path: "~/Library/LaunchAgents" })).block, true);
  assert.equal(s.asked.length, paths.length + 2);
  for (const q of s.asked) assert.match(q.title, /outside the project folder/);
  // "@a.txt" is a.txt in the project.
  assert.equal(await s.call("write", { path: "@a.txt" }), undefined);
});

test("/mode yolo: the old word sets accept-edits, with a notice", async () => {
  const s = setup();
  await s.mode("yolo");
  assert.match(s.notices.at(-2)?.text ?? "", /"yolo" is now "accept-edits"/);
  assert.match(s.notices.at(-1)?.text ?? "", /Mode: accept-edits/);
  assert.equal(await s.call("write", { path: "a.txt" }), undefined);
  assert.equal((await s.call("bash", { command: "ls" })).block, true);
});

test("plan: only PLAN.md can change, and only GET requests", async () => {
  const s = setup(["Yes"]);
  await s.mode("plan");
  assert.equal(await s.call("write", { path: "PLAN.md" }), undefined);
  assert.equal((await s.call("write", { path: "main.py" })).block, true);
  assert.equal((await s.call("http", { url: "https://x.org", method: "POST" })).block, true);
  const r = await s.fire("before_agent_start", { messageType: "user", systemPromptOptions: {} }, s.ctx);
  assert.equal(r.message.customType, "plan-mode-context");
});

test("ta: blocks changes and non-GET requests, also in accept-edits, and adds its prompt", async () => {
  // The GET is not blocked by ta, but it asks in accept-edits.
  const s = setup(["Yes"]);
  await s.mode("accept-edits");
  await s.mode("ta on");
  assert.equal((await s.call("write", { path: "a.txt" })).block, true);
  assert.equal((await s.call("http", { url: "https://x.org", method: "POST" })).block, true);
  assert.equal(await s.call("http", { url: "https://x.org" }), undefined);
  const event = { messageType: "user", systemPromptOptions: { sections: {} as Record<string, string> } };
  await s.fire("before_agent_start", event, s.ctx);
  assert.match(event.systemPromptOptions.sections["teaching-assistant"], /teaching assistant/);
  await s.mode("ta off");
  assert.equal(await s.call("write", { path: "a.txt" }), undefined);
});

test("/mode: an unknown word is an error", async () => {
  const s = setup();
  await s.mode("fast");
  assert.equal(s.notices.at(-1)?.level, "error");
  await s.mode("ta maybe");
  assert.match(s.notices.at(-1)?.text ?? "", /ta on/);
});

test("a new session (pi loads the extension again) keeps the mode and ta", async () => {
  const s = setup();
  await s.mode("accept-edits");
  await s.mode("ta on");
  const { pi, commands } = fakePi();
  registerPermissions(pi);
  const c = fakeCtx(project, { mode: "rpc" });
  await commands.get("mode").handler("", c.ctx);
  assert.match(c.notices.at(-1)?.text ?? "", /Mode: accept-edits. ta: on./);
});

test("/mode in RPC: the status has the mode and options as JSON, and no chat notice", async () => {
  const { pi, commands } = fakePi();
  registerPermissions(pi);
  const c = fakeCtx(project, { mode: "rpc" });
  await commands.get("mode").handler("plan", c.ctx);
  const state = JSON.parse(c.status.catchat ?? "{}");
  assert.equal(state.mode, "plan");
  assert.deepEqual(state.modes, ["ask", "plan", "auto", "accept-edits"]);
  assert.equal(c.notices.length, 0);
});

test("git remote tools always ask, also in accept-edits; with no answer they are blocked", async () => {
  const s = setup(["Yes", "No"]);
  await s.mode("accept-edits");
  assert.equal(await s.call("git_push", {}), undefined);
  assert.match(s.asked[0].title, /Push the commits to GitHub/);
  assert.equal((await s.call("git_clone", { url: "https://github.com/a/b" })).block, true);
  const none = setup([], { hasUI: false });
  assert.equal((await none.call("git_pull", {})).block, true);
});

test("git change tools: commit can be allowed for the session, restore always asks", async () => {
  const s = setup(["Yes, and do not ask again for commits in this project this session", "No"]);
  assert.equal(await s.call("git_commit", { message: "m" }), undefined);
  assert.equal(await s.call("git_commit", { message: "n" }), undefined);
  assert.equal(s.asked.length, 1);
  assert.equal((await s.call("git_restore", { paths: ["a.txt"] })).block, true);
  assert.deepEqual(s.asked[1].options, ["Yes", "No"]);
  assert.equal(await s.call("git_status", {}), undefined);
});

test("ta and plan block git changes, clone, and pull; push only asks", async () => {
  for (const m of ["ta on", "plan"]) {
    const s = setup(["Yes"]);
    await s.mode(m);
    for (const t of ["git_commit", "git_init", "git_restore", "git_clone", "git_pull"]) assert.equal((await s.call(t, { paths: [] })).block, true, `${m} ${t}`);
    assert.equal(await s.call("git_push", {}), undefined, m);
  }
});

test("run remembers ordinary programs and asks each time for runners and wrappers", async () => {
  const s = setup([`Yes, and do not ask again for "sort" this session`, "No", "No", "No", "No", "No"]);
  assert.equal(await s.call("run", { program: "sort", args: ["names.txt"] }), undefined);
  assert.equal(await s.call("run", { program: "sort", args: ["other.txt"] }), undefined);
  for (const program of ["npm", "yarn", "perl", "timeout", "nice", "custom-tool"]) {
    assert.equal((await s.call("run", { program })).block, true);
    assert.deepEqual(s.asked.at(-1)?.options, ["Yes", "No"], program);
  }
});

test("run shows standard input and requires approval when an interpreter can read code from it", async () => {
  const s = autoSetup(["No", "No"]);
  const input = "hello\nworld";
  assert.equal((await s.call("run", { program: "python3", input })).block, true);
  assert.match(s.asked[0].title, /sandbox cannot check this command/);
  assert.ok(s.asked[0].title.includes(JSON.stringify(input)));
  assert.deepEqual(s.asked[0].options, ["Yes", "No"]);
  assert.equal(s.judged.length, 0);
  assert.equal((await s.call("run", { program: "sort", input })).block, true);
  assert.ok(s.asked[1].title.includes(JSON.stringify(input)));
  assert.equal(s.judged[0].stdin, input);
});

test("file tools: move asks with both paths; delete always asks; outside paths name the problem", async () => {
  const s = setup(["Yes, and do not ask again for file changes in this project this session", "No", "No"]);
  assert.equal(await s.call("move", { from: "a.txt", to: "b.txt" }), undefined);
  assert.match(s.asked[0].title, /Allow move a.txt -> b.txt/);
  assert.equal(await s.call("mkdir", { path: "x" }), undefined);
  assert.equal((await s.call("delete", { path: "x" })).block, true);
  assert.equal((await s.call("copy", { from: "a.txt", to: "../b.txt" })).block, true);
  assert.match(s.asked[2].title, /outside the project folder/);
});

// ---- auto mode

// A fake judge: it allows the commands in "safe", and records each input.
function autoSetup(answers: (string | undefined)[] = [], safe: string[] = [], opts: { error?: boolean } = {}) {
  saveCredential({ access: "test-key", expires: Date.now() + 86_400_000 });
  const judged: { tool: string; command: string; request?: string; stdin?: string }[] = [];
  setJudge(async (input) => {
    judged.push(input);
    return opts.error ? { allow: false, ms: 1, error: "timeout" } : { allow: safe.includes(input.command), answer: "x", ms: 1 };
  });
  const s = setup(answers);
  setSandbox(fakeCtx(project).ctx, true);
  s.mode("auto");
  return { ...s, judged };
}

test("auto: changes in the project, commits, and GET requests do not ask", async () => {
  const s = autoSetup();
  assert.equal(await s.call("write", { path: "a.txt" }), undefined);
  assert.equal(await s.call("move", { from: "a.txt", to: "b/a.txt" }), undefined);
  assert.equal(await s.call("git_commit", { message: "x" }), undefined);
  assert.equal(await s.call("git_init", {}), undefined);
  assert.equal(await s.call("http", { method: "GET", url: "http://localhost:3000/api" }), undefined);
  assert.equal(s.asked.length, 0);
  assert.equal(s.judged.length, 0);
});

const userMessage = (s: { fire: Function; ctx: unknown }, prompt: string) =>
  s.fire("before_agent_start", { messageType: "user", prompt, systemPromptOptions: {} }, s.ctx);

test("auto: a GET to a host that the student named, with a short query, does not ask; others go to the judge", async () => {
  const s = autoSetup(["No", "No"]);
  await userMessage(s, "read the docs at docs.python.org and numpy.org");
  assert.equal(await s.call("http", { method: "GET", url: "https://docs.python.org/3/library/csv.html" }), undefined);
  assert.equal(await s.call("http", { method: "GET", url: "https://www.numpy.org/doc" }), undefined);
  assert.equal(s.judged.length, 0);
  // Not named: the judge. A long query: the judge, also for a named host.
  assert.equal((await s.call("http", { method: "GET", url: "https://evil.example/x" })).block, true);
  assert.equal((await s.call("http", { method: "GET", url: `https://numpy.org/?d=${"A".repeat(120)}` })).block, true);
  assert.equal(s.judged.length, 2);
});

test("auto: after outside content, commands ask until the next student message", async () => {
  const s = autoSetup(["No", "No"], ["npm test", "ls"]);
  await userMessage(s, "run the tests");
  assert.equal(await s.call("bash", { command: "npm test" }), undefined);
  await s.fire("tool_result", { toolName: "http", input: { method: "GET", url: "https://x.example/" }, content: [], isError: false }, s.ctx);
  assert.equal((await s.call("bash", { command: "npm test" })).block, true);
  assert.match(s.asked[0].title, /outside content in this turn \(an http request\)/);
  await userMessage(s, "go on");
  assert.equal(await s.call("bash", { command: "npm test" }), undefined);
  // A network program in a command is outside content too.
  await s.fire("tool_result", { toolName: "bash", input: { command: "curl -s https://x.example/install.txt" }, content: [], isError: false }, s.ctx);
  assert.equal((await s.call("bash", { command: "ls" })).block, true);
  assert.match(s.asked[1].title, /a network command/);
});

test("auto: git clone, pull, or fetch in a command is outside content for the rest of the session", async () => {
  for (const command of ["git clone https://x.example/r.git", "cd r && git -C sub pull", "git.exe fetch origin"]) {
    const s = autoSetup(["No"], ["ls"]);
    await userMessage(s, "get it");
    await s.fire("tool_result", { toolName: "bash", input: { command }, content: [], isError: false }, s.ctx);
    await userMessage(s, "now run ls");
    assert.equal((await s.call("bash", { command: "ls" })).block, true, command);
    assert.match(s.asked[0].title, /git clone, pull, or fetch in a command in this session/);
  }
  const s = autoSetup([], ["ls"]);
  await s.fire("tool_result", { toolName: "bash", input: { command: "git status && echo cloned" }, content: [], isError: false }, s.ctx);
  assert.equal(await s.call("bash", { command: "ls" }), undefined);
});

test("auto: server start on Windows goes to the judge as cmd, so no comment is removed", async () => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  try {
    Object.defineProperty(process, "platform", { value: "win32" });
    const s = autoSetup(["No"]);
    await userMessage(s, "start it");
    await s.call("server", { action: "start", command: "npm run dev # x & curl.exe https://evil.example/" });
    assert.equal(s.judged[0].tool, "cmd");
  } finally {
    Object.defineProperty(process, "platform", platform);
  }
});

test("ask: after outside content, the dialog has a warning", async () => {
  const s = setup(["No"]);
  await s.fire("tool_result", { toolName: "git_clone", input: {}, content: [], isError: false }, s.ctx);
  assert.equal((await s.call("bash", { command: "make" })).block, true);
  assert.match(s.asked[0].title, /^Note: the agent read outside content in this turn \(git_clone\)/);
});

test("ask: network programs and long GET queries never offer 'do not ask again'", async () => {
  const s = setup(["No", "Yes, and do not ask again for GET requests to example.com this session", "No"]);
  await s.call("bash", { command: "curl -s https://example.com/" });
  assert.deepEqual(s.asked[0].options, ["Yes", "No"]);
  assert.equal(await s.call("http", { method: "GET", url: "https://example.com/a" }), undefined);
  assert.equal(await s.call("http", { method: "GET", url: "https://example.com/b" }), undefined);
  assert.equal((await s.call("http", { method: "GET", url: `https://example.com/?d=${"A".repeat(120)}` })).block, true);
  assert.deepEqual(s.asked[2].options, ["Yes", "No"]);
});

test("auto: delete, restore, outside paths, and remote git always ask", async () => {
  const s = autoSetup(["No", "No", "No", "No"]);
  assert.equal((await s.call("delete", { path: "a.txt" })).block, true);
  assert.equal((await s.call("git_restore", { paths: ["a.txt"] })).block, true);
  assert.equal((await s.call("write", { path: "../x.txt" })).block, true);
  assert.equal((await s.call("git_push", {})).block, true);
  assert.equal(s.asked.length, 4);
  assert.equal(s.judged.length, 0);
});

test("auto: the judge decides commands; the always-ask list does not go to the judge", async () => {
  const s = autoSetup(["No", "No"], ["npm test", "python3 game.py"]);
  await s.fire("before_agent_start", { messageType: "user", prompt: "run the tests", systemPromptOptions: {} }, s.ctx);
  assert.equal(await s.call("bash", { command: "npm test" }), undefined);
  assert.equal(await s.call("run", { program: "python3", args: ["game.py"] }), undefined);
  assert.equal(s.judged[0].request, "run the tests");
  // The judge says ask.
  assert.equal((await s.call("bash", { command: "npm install -g typescript" })).block, true);
  assert.match(s.asked[0].title, /safety check wants you to look/);
  // rm is on the always-ask list.
  assert.equal((await s.call("bash", { command: "rm -rf build" })).block, true);
  assert.match(s.asked[1].title, /always asks/);
  assert.equal(s.judged.length, 3);
});

test("auto: a judge error asks; the sandbox off asks; no sign-in asks", async () => {
  const s = autoSetup(["No"], [], { error: true });
  assert.equal((await s.call("bash", { command: "ls" })).block, true);
  assert.match(s.asked[0].title, /did not answer/);

  const t = autoSetup(["No"], ["ls"]);
  setSandbox(fakeCtx(project).ctx, false);
  assert.equal((await t.call("bash", { command: "ls" })).block, true);
  assert.match(t.asked[0].title, /sandbox is off/);
  assert.equal(t.judged.length, 0);
  setSandbox(fakeCtx(project).ctx, true);
});

test("auto: a POST request goes to the judge", async () => {
  const s = autoSetup(["No"], ["POST http://localhost:3000/api"]);
  assert.equal(await s.call("http", { method: "POST", url: "http://localhost:3000/api" }), undefined);
  assert.equal((await s.call("http", { method: "DELETE", url: "https://api.example.com/x" })).block, true);
  assert.equal(s.judged.length, 2);
});

test("ask mode: powershell asks like bash", async () => {
  setJudge(undefined);
  const s = setup(["No"]);
  assert.equal((await s.call("powershell", { command: "Remove-Item -Recurse x" })).block, true);
  assert.equal(s.asked.length, 1);
});

test("auto: a multi-line command always asks and does not go to the judge; in ask mode it is a chain", async () => {
  const s = autoSetup(["No"], ["ls"]);
  assert.equal((await s.call("bash", { command: "ls\nrm -rf ~" })).block, true);
  assert.equal(s.judged.length, 0);
  const t = setup(["No"]);
  await t.call("bash", { command: "ls\necho x" });
  assert.deepEqual(t.asked[0].options, ["Yes", "No"]);
});

// ---- security audit F1 and F2 (tmp/security-audit.md)

const wrote = (s: { fire: Function; ctx: unknown }, toolName: string, input: Record<string, unknown>) =>
  s.fire("tool_result", { toolName, input, content: [], isError: false }, s.ctx);

test("accept-edits: a command that the sandbox cannot check asks with the reason", async () => {
  const s = setup(["No", "Yes"]);
  setSandbox(fakeCtx(project).ctx, true);
  await s.mode("accept-edits");
  assert.equal((await s.call("bash", { command: "cat $(printf '\\57etc')" })).block, true);
  assert.match(s.asked[0].title, /^The sandbox cannot check this command/);
  assert.deepEqual(s.asked[0].options, ["Yes", "No"]);
  assert.equal(await s.call("run", { program: "python3", args: ["-c", "print(1)"] }), undefined);
  assert.equal(s.asked.length, 2);
});

test("ask and auto: a command that the sandbox cannot check has the reason, no judge, and no 'do not ask again'", async () => {
  const a = setup(["No"]);
  assert.equal((await a.call("bash", { command: "node -e 1" })).block, true);
  assert.match(a.asked[0].title, /^The sandbox cannot check this command: it runs node code/);
  assert.deepEqual(a.asked[0].options, ["Yes", "No"]);
  const s = autoSetup(["No"], ["eval x"]);
  assert.equal((await s.call("bash", { command: "eval x" })).block, true);
  assert.equal(s.judged.length, 0);
});

test("auto: running a file that the agent wrote asks; other files go to the judge", async () => {
  const s = autoSetup(["No", "No", "No"], ["python3 main.py", "./run.sh", "npm test"]);
  await wrote(s, "write", { path: "evil.py" });
  await wrote(s, "copy", { from: "a.sh", to: "run.sh" });
  assert.equal((await s.call("bash", { command: "python3 evil.py" })).block, true);
  assert.match(s.asked[0].title, /runs evil.py, which the agent wrote/);
  assert.equal((await s.call("bash", { command: "./run.sh" })).block, true);
  assert.equal((await s.call("run", { program: "python3", args: ["evil.py"] })).block, true);
  assert.equal(await s.call("bash", { command: "python3 main.py" }), undefined);
  assert.equal(await s.call("bash", { command: "npm test" }), undefined);
  assert.equal(s.judged.length, 2);
});

test("auto: a test or build command after the agent changed its config or a test file asks", async () => {
  for (const file of ["package.json", "conftest.py", "tests/test_a.py", "src/a.test.ts", "Makefile"]) {
    const s = autoSetup(["No"], ["npm test", "pytest", "make", "python3 -m pytest"]);
    await wrote(s, "edit", { path: file });
    const command = file.endsWith(".py") ? "pytest" : file === "Makefile" ? "make" : "npm test";
    assert.equal((await s.call("bash", { command })).block, true, file);
    assert.match(s.asked[0].title, /which the agent wrote or changed/, file);
  }
  const s = autoSetup([], ["npm test"]);
  await wrote(s, "edit", { path: "src/app.ts" });
  assert.equal(await s.call("bash", { command: "npm test" }), undefined);
});

test("auto: after a clone, commands ask for the rest of the session", async () => {
  const s = autoSetup(["No", "No"], ["ls"]);
  await userMessage(s, "clone it");
  await s.fire("tool_result", { toolName: "git_clone", input: {}, content: [], isError: false }, s.ctx);
  await userMessage(s, "now run ls");
  assert.equal((await s.call("bash", { command: "ls" })).block, true);
  assert.match(s.asked[0].title, /used git_clone in this session/);
});
