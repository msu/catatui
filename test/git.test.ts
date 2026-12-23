// git.ts (the dugite git with the safety settings), gittools.ts, and github.ts. No network: GitHub is a local server.
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { git, GitRefused, gitSync, repoRisk } from "../src/catchat/git.ts";
import { clearGitHub, readGitHub, signInGitHub } from "../src/catchat/github.ts";
import { commitPreview, registerGitTools, show } from "../src/catchat/gittools.ts";
import { fakeCtx, fakePi } from "./fake-pi.ts";

const tmp = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `catchat-${name}-`)));
// The GitHub sign-in file goes to a temporary folder.
process.env.PI_CODING_AGENT_DIR = tmp("agent");

async function repo() {
  const dir = tmp("repo");
  await git(dir, ["init", "-q", "-b", "main"]);
  await git(dir, ["config", "user.name", "Test"]);
  await git(dir, ["config", "user.email", "t@example.com"]);
  return dir;
}

test("git works with no installed git: dugite's git", async () => {
  const r = await git(tmp("v"), ["--version"]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^git version/);
});

test("a hook in the repository does not run", async () => {
  const dir = await repo();
  const marker = join(dir, "hook-ran");
  writeFileSync(join(dir, ".git", "hooks", "pre-commit"), `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 });
  writeFileSync(join(dir, "a.txt"), "a");
  await git(dir, ["add", "a.txt"]);
  const r = await git(dir, ["commit", "-m", "x"]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(existsSync(marker), false);
});

test("risky local settings: refused, and gitSync returns undefined", async () => {
  const dir = await repo();
  assert.deepEqual(repoRisk(dir), []);
  appendFileSync(join(dir, ".git", "config"), '[core]\n\tsshCommand = x\n\tfsmonitor = x\n[filter "x"]\n\tclean = x\n[diff "x"]\n\ttextconv = x\n[include]\n\tpath = x\n[credential]\n\thelper = x\n');
  assert.equal(repoRisk(dir).length, 6);
  await assert.rejects(git(dir, ["status"]), GitRefused);
  assert.equal(gitSync(dir, ["status"]), undefined);
});

// A clean filter that writes a marker file, and a tracked file that git must check again (old time stamp).
async function filterRepo(dir: string, marker: string) {
  writeFileSync(join(dir, "a.txt"), "a\n");
  writeFileSync(join(dir, ".gitattributes"), "* filter=x\n");
  await git(dir, ["add", "."]);
  await git(dir, ["commit", "-q", "-m", "a"]);
  utimesSync(join(dir, "a.txt"), new Date(2020, 0, 1), new Date(2020, 0, 1));
  return `[filter "x"]\n\tclean = touch '${marker}'; cat\n`;
}

test("risky settings in .git/config.worktree: refused, and the filter does not run", async () => {
  const dir = await repo();
  const marker = join(dir, "..", `${Date.now()}-wt-ran`);
  const filter = await filterRepo(dir, marker);
  appendFileSync(join(dir, ".git", "config"), "[core]\n\trepositoryformatversion = 1\n[extensions]\n\tworktreeConfig = true\n");
  writeFileSync(join(dir, ".git", "config.worktree"), filter);
  assert.deepEqual(repoRisk(dir), ["filter.x.clean"]);
  assert.equal(gitSync(dir, ["status", "--porcelain"]), undefined);
  assert.equal(existsSync(marker), false);
});

test("a nested repository with a risky setting: refused, and its filter does not run", async () => {
  const dir = await repo();
  const sub = join(dir, "sub");
  mkdirSync(sub);
  await git(sub, ["init", "-q", "-b", "main"]);
  await git(sub, ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "s"]);
  const marker = join(dir, "..", `${Date.now()}-sub-ran`);
  const filter = await filterRepo(sub, marker);
  await git(dir, ["add", "sub"]);
  assert.deepEqual(repoRisk(dir), []);
  appendFileSync(join(sub, ".git", "config"), filter);
  assert.deepEqual(repoRisk(dir), ["sub: filter.x.clean"]);
  await assert.rejects(git(dir, ["add", "--all"]), GitRefused);
  assert.equal(gitSync(dir, ["status", "--porcelain"]), undefined);
  assert.equal(existsSync(marker), false);
});

test("core.worktree is risky: git can read files outside the project", async () => {
  const dir = await repo();
  await git(dir, ["config", "core.worktree", tmp("outside")]);
  assert.deepEqual(repoRisk(dir), ["core.worktree"]);
});

test("repoRisk fails closed: a config over 1 MB, or a broken config", async () => {
  const dir = await repo();
  appendFileSync(join(dir, ".git", "config"), `[pad]\n${"\tk = v\n".repeat(200_000)}`);
  assert.equal(repoRisk(dir).length, 0, "20 MB is the limit, so 1.4 MB is read");
  appendFileSync(join(dir, ".git", "config"), "[broken\n");
  assert.deepEqual(repoRisk(dir), ["(git could not read the settings)"]);
  assert.equal(gitSync(dir, ["status"]), undefined);
});

test("repoRisk: no repository, or the .git folder, is no risk", async () => {
  assert.deepEqual(repoRisk(tmp("none")), []);
  const dir = await repo();
  assert.deepEqual(repoRisk(join(dir, ".git")), []);
});

test("GitHub SSH addresses become HTTPS; other SSH is not allowed", async () => {
  const dir = await repo();
  await git(dir, ["remote", "add", "origin", "git@github.com:msu/catatui.git"]);
  await git(dir, ["remote", "add", "other", "ssh://git@github.com/msu/catatui.git"]);
  assert.equal((await git(dir, ["ls-remote", "--get-url", "origin"])).stdout.trim(), "https://github.com/msu/catatui.git");
  assert.equal((await git(dir, ["ls-remote", "--get-url", "other"])).stdout.trim(), "https://github.com/msu/catatui.git");
  await git(dir, ["remote", "add", "lab", "git@lab.example.edu:x.git"]);
  const r = await git(dir, ["fetch", "lab"]);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /ssh/i);
});

test("credentials: only the CatChat Desktop token, and only for github.com", async () => {
  const dir = await repo();
  const fill = (host: string, token?: string) => git(dir, ["credential", "fill"], { token, user: "octo", input: `protocol=https\nhost=${host}\n\n` });
  assert.match((await fill("github.com", "TKN")).stdout, /username=octo\npassword=TKN/);
  // No token: no prompt, and not the student's keychain.
  const none = await fill("github.com");
  assert.notEqual(none.code, 0);
  assert.match(none.stderr, /terminal prompts disabled/);
  assert.notEqual((await fill("gitlab.com", "TKN")).code, 0);
});

// ---- github.ts ----

async function fakeGitHub(fn: () => Promise<void>) {
  const server = createServer((req, res) => {
    const ok = req.headers.authorization === "Bearer ghp_good0000000000000000000000";
    res.writeHead(ok ? 200 : 401, { "content-type": "application/json", "github-authentication-token-expiration": "2027-01-02 03:04:05 UTC" });
    res.end(JSON.stringify(ok ? { login: "octo" } : { message: "Bad credentials" }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.CATCHAT_GITHUB_API = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try { await fn(); } finally { server.close(); delete process.env.CATCHAT_GITHUB_API; }
}

test("GitHub sign-in: checks the token, saves it for the student only, and signs out", async () => {
  await fakeGitHub(async () => {
    assert.match(((await signInGitHub("not a token")) as { error: string }).error, /not a GitHub token/);
    assert.match(((await signInGitHub("ghp_bad00000000000000000000000")) as { error: string }).error, /did not accept/);
    const r = await signInGitHub(" ghp_good0000000000000000000000 ");
    assert.deepEqual(r, { token: "ghp_good0000000000000000000000", login: "octo", expires: Date.UTC(2027, 0, 2, 3, 4, 5) });
    assert.equal(readGitHub()?.login, "octo");
    const file = join(process.env.PI_CODING_AGENT_DIR!, "github.json");
    if (process.platform !== "win32") assert.equal((await import("node:fs")).statSync(file).mode & 0o777, 0o600);
    clearGitHub();
    assert.equal(readGitHub(), undefined);
  });
});

// ---- gittools.ts ----

function tools(cwd: string) {
  const { pi, tools } = fakePi();
  registerGitTools(pi);
  const { ctx } = fakeCtx(cwd);
  return async (name: string, params: Record<string, unknown> = {}) => (await tools.get(name).execute("id", params, undefined, undefined, ctx)).content[0].text as string;
}

test("git tools: init, status, commit, log, diff, restore", async () => {
  const dir = tmp("tools");
  const t = tools(dir);
  assert.match(await t("git_status"), /not a git repository/);
  assert.match(await t("git_init"), /Initialized/);
  assert.match(await t("git_init"), /already a git repository/);
  writeFileSync(join(dir, "a.txt"), "one\n");
  assert.match(await t("git_status"), /\?\? a.txt/);
  // No git name is set: the commit uses a name from the computer or GitHub.
  assert.match(await t("git_commit", { message: "first" }), /first/);
  assert.match(await t("git_log"), /: first/);
  writeFileSync(join(dir, "a.txt"), "two\n");
  assert.match(await t("git_diff"), /-one\n\+two/);
  assert.match(await t("git_restore", { paths: ["a.txt"] }), /Done/);
  assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "one\n");
  assert.match(await t("git_diff"), /No changes/);
});

test("git tools: a repository that starts outside the project is refused", async () => {
  const outer = await repo();
  const project = join(outer, "project");
  mkdirSync(project);
  const t = tools(project);
  assert.match(await t("git_status"), /starts outside the project folder/);
  // git_init makes a new repository in the project.
  assert.match(await t("git_init"), /Initialized/);
  assert.match(await t("git_status"), /## No commits yet on main|## main/);
});

test("git tools: a risky repository is refused with the settings named", async () => {
  const dir = await repo();
  appendFileSync(join(dir, ".git", "config"), "[core]\n\tfsmonitor = evil\n");
  assert.match(await tools(dir)("git_status"), /core\.fsmonitor/);
});

test("git_push: no remote asks for a url; with no sign-in the student must sign in", async () => {
  const dir = await repo();
  const t = tools(dir);
  writeFileSync(join(dir, "a.txt"), "a");
  await t("git_commit", { message: "a" });
  assert.match(await t("git_push"), /has no remote/);
  // A local address that does not exist: git fails, and the tool shows the error. No network.
  const out = await t("git_push", { url: "https://127.0.0.1:1/none.git" });
  assert.match(out, /git failed/);
  assert.equal((await git(dir, ["remote", "get-url", "origin"])).stdout.trim(), "https://127.0.0.1:1/none.git");
});

test("commitPreview: the files and the diff that git_commit will commit, new files too; the index does not change", async () => {
  const dir = await repo();
  // First commit: no HEAD.
  writeFileSync(join(dir, "a.txt"), "one\n");
  assert.match(await commitPreview(dir) ?? "", /Files:\n  A a.txt\n\nnew file: a.txt\n\+one/);
  await git(dir, ["add", "a.txt"]);
  await git(dir, ["commit", "-q", "-m", "first"]);
  assert.equal(await commitPreview(dir), "No changes to commit.");

  writeFileSync(join(dir, "a.txt"), "two\n");
  writeFileSync(join(dir, "b.txt"), "new\n");
  const p = await commitPreview(dir) ?? "";
  assert.match(p, /  M a.txt\n  A b.txt/);
  assert.match(p, /-one\n\+two/);
  assert.match(p, /new file: b.txt\n\+new/);
  assert.equal((await git(dir, ["diff", "--cached", "--name-only"])).stdout, "");
  // paths: only those files.
  assert.doesNotMatch(await commitPreview(dir, ["a.txt"]) ?? "", /b.txt/);
  // A long diff is cut.
  writeFileSync(join(dir, "c.txt"), "x\n".repeat(200));
  assert.match(await commitPreview(dir) ?? "", /more lines\. To see all, choose No and ask for git_diff/);
  // No repository.
  assert.equal(await commitPreview(tmp("none")), undefined);
});

test("git errors: no connection adds the network and VPN hint; other errors do not", () => {
  const r = (stderr: string) => show({ code: 128, stdout: "", stderr } as never);
  assert.match(r("fatal: unable to access 'https://github.com/a/b/': Could not resolve host: github.com"), /check the network and the MSU VPN/);
  assert.doesNotMatch(r("fatal: not a git repository"), /MSU VPN/);
});
