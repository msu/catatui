// The move from catatui and catai to CatChat (bin/migrate.js). It uses a temp home folder.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { migrate, replaceRoot, sessionDirName } from "../bin/migrate.js";

const saved = process.env.PI_CODING_AGENT_DIR;
const home = () => {
  delete process.env.PI_CODING_AGENT_DIR;
  return mkdtempSync(join(tmpdir(), "catchat-migrate-"));
};
const done = (h: string) => { rmSync(h, { recursive: true, force: true }); if (saved !== undefined) process.env.PI_CODING_AGENT_DIR = saved; };

test("migrate: copies ~/.catatui without app/, renames the settings file and Documents/catai, and moves the sessions", () => {
  const h = home();
  try {
    const old = join(h, ".catatui");
    const docs = join(h, "Documents", "catai");
    mkdirSync(join(old, "app", "node"), { recursive: true });
    writeFileSync(join(old, "auth.json"), "{}");
    writeFileSync(join(old, "catatui.json"), '{"suggest":false}');
    mkdirSync(join(docs, "Chats", "c1"), { recursive: true });
    const sdir = join(old, "sessions", sessionDirName(join(docs, "Chats", "c1")));
    mkdirSync(sdir, { recursive: true });
    const other = join(old, "sessions", sessionDirName(join(h, "work")));
    mkdirSync(other, { recursive: true });
    writeFileSync(join(sdir, "s.jsonl"), `${JSON.stringify({ type: "session", cwd: join(docs, "Chats", "c1") })}\n${JSON.stringify({ text: join(h, "Documents", "cataix") })}\n`);

    const log = migrate(h);
    const nu = join(h, ".catchat");
    const newDocs = join(h, "Documents", "CatChat");
    assert.ok(log.length >= 2, log.join("\n"));
    assert.ok(existsSync(join(nu, "auth.json")));
    assert.ok(!existsSync(join(nu, "app")), "the installer folder is not copied");
    assert.equal(readFileSync(join(nu, "catchat.json"), "utf8"), '{"suggest":false}');
    assert.ok(existsSync(join(old, "catatui.json")), "the old folder stays");
    assert.ok(!existsSync(docs) && existsSync(join(newDocs, "Chats", "c1")));
    const moved = join(nu, "sessions", sessionDirName(join(newDocs, "Chats", "c1")));
    assert.ok(existsSync(moved));
    assert.ok(existsSync(join(nu, "sessions", sessionDirName(join(h, "work")))), "other sessions stay");
    const [head, second] = readFileSync(join(moved, "s.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(head.cwd, join(newDocs, "Chats", "c1"));
    assert.equal(second.text, join(h, "Documents", "cataix"), "a longer name is not a match");
    assert.ok(existsSync(join(nu, "migrated-from-catatui.txt")));

    // The second start does nothing.
    assert.deepEqual(migrate(h), []);
  } finally { done(h); }
});

test("migrate: nothing if ~/.catchat is there, or if PI_CODING_AGENT_DIR is set", () => {
  const h = home();
  try {
    mkdirSync(join(h, ".catatui"));
    mkdirSync(join(h, ".catchat"));
    assert.deepEqual(migrate(h), []);
    rmSync(join(h, ".catchat"), { recursive: true });
    process.env.PI_CODING_AGENT_DIR = join(h, "x");
    assert.deepEqual(migrate(h), []);
    assert.ok(!existsSync(join(h, ".catchat")));
  } finally { done(h); }
});

test("replaceRoot: Windows paths in JSON", () => {
  const text = JSON.stringify({ cwd: "C:\\Users\\a\\Documents\\catai\\Chats\\x", b: "C:\\Users\\a\\Documents\\catai", c: "C:\\Users\\a\\Documents\\cataix" });
  const out = JSON.parse(replaceRoot(text, "C:\\Users\\a\\Documents\\catai", "C:\\Users\\a\\Documents\\CatChat"));
  assert.equal(out.cwd, "C:\\Users\\a\\Documents\\CatChat\\Chats\\x");
  assert.equal(out.b, "C:\\Users\\a\\Documents\\CatChat");
  assert.equal(out.c, "C:\\Users\\a\\Documents\\cataix");
});
