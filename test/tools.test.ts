// Which tools load where, and the mock data tools (classes, advising).
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { registerAdvising } from "../src/catchat/advising.ts";
import { CLASSES, grade, registerClasses, summaries, TERM, upcoming } from "../src/catchat/classes.ts";
import catchat from "../src/catchat/index.ts";
import { registerWindows } from "../src/catchat/windows.ts";
import { fakeCtx, fakePi } from "./fake-pi.ts";

const APP_TOOLS = ["new_project", "show_widget", "show_preview", "open_view"];

async function toolsWith(env: Record<string, string>) {
  const keys = ["CATCHAT_DESKTOP", "CATCHAT_DEMO", "CATCHAT_ADVISING", "CATCHAT_CLASSES", "CATCHAT_CLASS"];
  const old = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  Object.assign(process.env, env);
  try {
    const { pi, tools } = fakePi();
    await catchat(pi);
    return [...tools.keys()];
  } finally {
    for (const k of keys) if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k];
  }
}

test("the CLI does not load the app-only tools", async () => {
  const tools = await toolsWith({});
  for (const t of APP_TOOLS) assert.equal(tools.includes(t), false, t);
  assert.ok(tools.includes("http"));
  for (const t of ["run", "move", "copy", "delete", "mkdir", "git_status", "git_commit", "git_push", "pdf_write", "a11y_check"]) assert.ok(tools.includes(t), t);
  assert.equal(tools.some((t) => t.startsWith("advising_") || t.startsWith("class")), false);
});

test("CATCHAT_DESKTOP=1 loads the app-only tools; open_view (Advising and Classes) only with CATCHAT_DEMO=1", async () => {
  const tools = await toolsWith({ CATCHAT_DESKTOP: "1" });
  for (const t of APP_TOOLS.filter((x) => x !== "open_view")) assert.ok(tools.includes(t), t);
  assert.equal(tools.includes("open_view"), false);
  assert.ok((await toolsWith({ CATCHAT_DESKTOP: "1", CATCHAT_DEMO: "1" })).includes("open_view"));
});

test("the area variables load the advising and classes tools", async () => {
  assert.ok((await toolsWith({ CATCHAT_ADVISING: "1" })).includes("advising_submit_plan"));
  assert.ok((await toolsWith({ CATCHAT_CLASSES: "1" })).includes("classes_deadlines"));
  const one = await toolsWith({ CATCHAT_CLASS: "CSCI 305" });
  assert.ok(one.includes("class_assignments"));
  assert.equal(one.includes("classes_deadlines"), false);
});

test("grade: weights only the categories with grades", () => {
  const c = {
    ...CLASSES[0],
    weights: { Homework: 50, Exams: 50 },
    assignments: [
      { name: "a", category: "Homework", due: "2026-01-01", points: 10, score: 9, status: "graded" },
      { name: "b", category: "Homework", due: "2026-01-02", points: 10, score: 7, status: "graded" },
      { name: "c", category: "Exams", due: "2026-12-01", points: 100, status: "open" },
    ],
  } as any;
  const g = grade(c);
  assert.equal(g.percent, 80);
  assert.equal(g.letter, "B-");
  assert.equal(grade({ ...c, assignments: [] }).percent, undefined);
});

test("upcoming: open work in the window and late work, soonest first", () => {
  const { today, work } = upcoming(7);
  assert.equal(today, TERM.today);
  assert.ok(work.length > 0);
  assert.deepEqual(work.map((w) => w.due), work.map((w) => w.due).sort());
  for (const w of work) assert.ok(w.status === "late" || (w.in_days >= 0 && w.in_days <= 7), w.name);
  assert.ok(work.some((w) => w.status === "late"));
});

test("summaries: one row for each class, with a grade", () => {
  const s = summaries();
  assert.equal(s.length, CLASSES.length);
  for (const row of s) assert.equal(typeof row.grade, "number", row.code);
});

test("class tools: any spacing and case works; an unknown course is an error in the overview only", async () => {
  const exec = async (course: string | undefined, params: any) => {
    const { pi, tools } = fakePi();
    registerClasses(pi, course);
    return (await tools.get("class_assignments").execute("id", params)).content[0].text as string;
  };
  assert.match(await exec(undefined, { course: "csci305" }), /"course": "CSCI 305"/);
  assert.match(await exec(undefined, { course: "XYZ 1" }), /^Unknown course "XYZ 1"/);
  assert.match(await exec(undefined, {}), /^Unknown course ""/);
  // In a class chat, the class is the default.
  assert.match(await exec("M 221", {}), /"course": "M 221"/);
});

test("advising: the transcript has a GPA, and the requirements have a status", async () => {
  const { pi, tools } = fakePi();
  registerAdvising(pi);
  const data = async (name: string) => JSON.parse((await tools.get(name).execute("id", {})).content[0].text.split("\n").slice(1).join("\n"));
  const t = await data("advising_transcript");
  assert.ok(t.gpa > 0 && t.gpa <= 4);
  const r = await data("advising_requirements");
  const reqs = r.requirements ?? r;
  assert.ok(Array.isArray(reqs) && reqs.every((x: any) => ["complete", "in progress", "needed"].includes(x.status)));
});

test("advising_submit_plan: No saves nothing; Send saves a copy with warnings", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "catchat-advising-")));
  const { pi, tools } = fakePi();
  registerAdvising(pi);
  const params = { terms: [{ term: "Spring 2027", courses: ["CSCI 476", "CSCI 127"] }] };
  const no = await tools.get("advising_submit_plan").execute("id", params, undefined, undefined, fakeCtx(dir, { answers: ["No"] }).ctx);
  assert.match(no.content[0].text, /did not send/);
  assert.equal(existsSync(join(dir, "Submitted plans")), false);
  const rpc = fakeCtx(dir, { mode: "rpc", answers: ['{"send":true}'] }).ctx;
  const yes = await tools.get("advising_submit_plan").execute("id", params, undefined, undefined, rpc);
  const out = JSON.parse(yes.content[0].text.split("\n").slice(1).join("\n"));
  assert.equal(out.submitted, true);
  assert.ok(existsSync(out.saved_copy));
  assert.ok(out.warnings.includes("CSCI 476 is full in Spring 2027."));
  assert.ok(out.warnings.includes("CSCI 127 is already complete."));
});

test("Windows: bash becomes powershell, and the prompt says so; CATCHAT_SHELL=bash keeps bash", async () => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { value: "win32" });
  try {
    for (const [shell, want] of [[undefined, ["read", "edit", "powershell"]], ["bash", ["read", "bash", "edit"]]] as const) {
      if (shell) process.env.CATCHAT_SHELL = shell; else delete process.env.CATCHAT_SHELL;
      let active = ["read", "bash", "edit"];
      const { pi, fire } = fakePi();
      pi.getActiveTools = () => active;
      pi.setActiveTools = (t: string[]) => { active = t; };
      registerWindows(pi);
      await fire("session_start", {}, {});
      assert.deepEqual(active, want);
      const event = { systemPromptOptions: { sections: {} as Record<string, string> } };
      await fire("before_agent_start", event, {});
      assert.equal(!!event.systemPromptOptions.sections.windows, !shell);
    }
  } finally {
    Object.defineProperty(process, "platform", platform);
    delete process.env.CATCHAT_SHELL;
  }
});
