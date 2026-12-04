// project.ts: the new_project tool. A temporary HOME, so the folders go in a temporary Documents/CatChat.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { registerNewProject } from "../src/catchat/project.ts";
import { fakeCtx, fakePi } from "./fake-pi.ts";

let home = "";
let oldHome: string | undefined;
const root = () => join(home, "Documents", "CatChat");

// The hooks are in a describe block, so they run only for these tests (also with --test-isolation=none).
describe("new_project", () => {
  beforeEach(() => {
    oldHome = process.env.HOME;
    home = realpathSync(mkdtempSync(join(tmpdir(), "catchat-home-")));
    process.env.HOME = home;
  });
  afterEach(() => { process.env.HOME = oldHome; });

  function run(params: { name: string; goal: string }, opts: Parameters<typeof fakeCtx>[1] = {}) {
    const { pi, tools } = fakePi();
    registerNewProject(pi);
    const c = fakeCtx(home, opts);
    const result = tools.get("new_project").execute("id", params, undefined, undefined, c.ctx);
    return { result, ...c };
  }

  test("No makes no folder", async () => {
    const r = run({ name: "Plan", goal: "Plan the semester." }, { answers: ["No"] });
    const res = await r.result;
    assert.match(res.content[0].text, /did not want a new project/);
    assert.equal(existsSync(root()), false);
    assert.match(r.asked[0].title, /Make a new project\?/);
    assert.deepEqual(r.asked[0].options, ["Make the project", "No"]);
  });

  test("no UI (print mode) makes no folder", async () => {
    const r = run({ name: "Plan", goal: "g" }, { hasUI: false });
    assert.match((await r.result).content[0].text, /did not want a new project/);
    assert.equal(r.asked.length, 0);
    assert.equal(existsSync(root()), false);
  });

  test("CLI: Yes makes the folder with a README and tells the student to cd there", async () => {
    const r = run({ name: "Semester Plan", goal: "Plan the fall semester." }, { answers: ["Make the project"] });
    const res = await r.result;
    const path = join(root(), "Semester Plan");
    assert.equal(readFileSync(join(path, "README.md"), "utf8"), "# Semester Plan\n\nPlan the fall semester.\n");
    assert.deepEqual(res.details, { path });
    assert.match(res.content[0].text, new RegExp(`cd "${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
    assert.equal(r.status["catchat-switch"], undefined);
  });

  test("desktop (RPC): Yes makes the folder and tells the app to switch to it", async () => {
    const r = run({ name: "Lab 3", goal: "Do lab 3." }, { mode: "rpc", answers: ["Make the project and move there"] });
    const res = await r.result;
    const path = join(root(), "Lab 3");
    assert.deepEqual(JSON.parse(r.status["catchat-switch"] ?? "{}"), { path, goal: "Do lab 3." });
    assert.match(res.content[0].text, /The app will move to it/);
    assert.ok(r.asked[0].title.includes("move this work there"));
  });

  test("an existing folder is not used again: the new folder gets a number", async () => {
    mkdirSync(join(root(), "Plan"), { recursive: true });
    mkdirSync(join(root(), "Plan 2"), { recursive: true });
    const res = await run({ name: "Plan", goal: "g" }, { answers: ["Make the project"] }).result;
    assert.equal(res.details.path, join(root(), "Plan 3"));
    assert.deepEqual(readdirSync(join(root(), "Plan")), []);
  });

  test("the name becomes a safe folder name in Documents/CatChat", async () => {
    const cases: [string, string][] = [
      ["a/b\\c:d*e?", "a b c d e"],
      ["...hidden", "hidden"],
      ["   ", "New Project"],
      ["CSCI 132: Lab #3", "CSCI 132 Lab 3"],
      ["x".repeat(100), "x".repeat(60)],
      // No space or dot at the start or the end.
      ["../../etc", "etc"],
      [" . Notes . ", "Notes"],
      ["Plan...", "Plan"],
      [`${"x".repeat(59)} yz`, "x".repeat(59)],
    ];
    for (const [name, folder] of cases) {
      const res = await run({ name, goal: "g" }, { answers: ["Make the project"] }).result;
      assert.equal(res.details.path, join(root(), folder), name);
      assert.ok(existsSync(join(root(), folder, "README.md")), name);
    }
    assert.deepEqual(readdirSync(home), ["Documents"]);
  });

  test("a name with .. stays in Documents/CatChat", async () => {
    for (const name of ["../../etc", "..", "../x/../../y"]) {
      const res = await run({ name, goal: "g" }, { answers: ["Make the project"] }).result;
      assert.equal(join(res.details.path, ".."), root(), name);
    }
    assert.deepEqual(readdirSync(home), ["Documents"]);
  });
});
