// moved.ts: the commands that the desktop app sends after a change in the file tree or the editor.
// Each command adds a hidden note to the next turn. Bad input from the app sends nothing.

import assert from "node:assert/strict";
import { test } from "node:test";
import { registerMoved } from "../src/catchat/moved.ts";
import { fakePi } from "./fake-pi.ts";

function setup() {
  const { pi, commands } = fakePi();
  const sent: { msg: any; opts: any }[] = [];
  const api = new Proxy(pi, { get: (t, k) => (k === "sendMessage" ? (msg: unknown, opts: unknown) => sent.push({ msg, opts }) : t[k]) });
  registerMoved(api);
  const run = (name: string, args: string) => commands.get(name).handler(args, {});
  return { run, sent };
}

test("each command sends a hidden note for the next turn, with the paths in details", async () => {
  const s = setup();
  await s.run("catchat-moved", JSON.stringify([{ from: "a.html", to: "Lab/a.html" }]));
  await s.run("catchat-added", JSON.stringify(["notes.pdf"]));
  await s.run("catchat-deleted", JSON.stringify(["old.html", "x.css"]));
  await s.run("catchat-edited", JSON.stringify(["index.html"]));
  assert.deepEqual(s.sent.map((x) => x.msg.customType), ["catchat-moved", "catchat-added", "catchat-deleted", "catchat-edited"]);
  for (const x of s.sent) {
    assert.equal(x.msg.display, false);
    assert.deepEqual(x.opts, { deliverAs: "nextTurn" });
  }
  assert.deepEqual(s.sent[0].msg.details, { moves: [{ from: "a.html", to: "Lab/a.html" }] });
  assert.match(s.sent[0].msg.content, /moved an item .*a\.html -> Lab\/a\.html/);
  assert.match(s.sent[1].msg.content, /added an item .*notes\.pdf/);
  assert.deepEqual(s.sent[2].msg.details, { paths: ["old.html", "x.css"] });
  assert.match(s.sent[2].msg.content, /Do not use them again/);
  assert.match(s.sent[3].msg.content, /edited index\.html in the CatChat Desktop editor\. Read it again before you change it\./);
});

test("two edited files: the note says them", async () => {
  const s = setup();
  await s.run("catchat-edited", JSON.stringify(["a.md", "b.md"]));
  assert.match(s.sent[0].msg.content, /edited a\.md, b\.md .* Read them again before you change them\./);
});

test("bad JSON, an empty list, or a value that is not a list sends nothing", async () => {
  const s = setup();
  for (const name of ["catchat-moved", "catchat-added", "catchat-deleted", "catchat-edited"]) {
    for (const args of ["", "not json", "[]", "{}", '"a.txt"', "null"]) {
      await assert.doesNotReject(s.run(name, args), `${name} ${args}`);
    }
  }
  assert.equal(s.sent.length, 0);
});
