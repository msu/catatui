import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { test } from "node:test";
import { isWithin, previewFileResponse, readSessionFile, realFolder, replaceSessionFile, sameDirectory } from "../desktop/project-files.ts";

test("static preview serves pages and their own project assets", async (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "catchat-preview-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "assets"));
  writeFileSync(join(root, "index.html"), "<link rel=stylesheet href=assets/site.css>");
  writeFileSync(join(root, "assets", "site.css"), "body { color: blue }");

  const page = previewFileResponse(root, "/", "GET");
  assert.equal(page.headers.get("Content-Type"), "text/html");
  assert.match(await page.text(), /assets\/site.css/);
  const css = previewFileResponse(root, "/assets/site.css", "GET");
  assert.equal(css.headers.get("Content-Type"), "text/css");
  assert.equal(await css.text(), "body { color: blue }");
  assert.equal(previewFileResponse(root, "/missing.html", "GET").status, 404);
  assert.equal(isWithin(root, join(root, "..")), false);
});

test("conversation redaction replaces the saved regular file and cleans up the temporary file", (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "catchat-redact-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "conversation.jsonl");
  writeFileSync(file, "original");
  assert.equal(readSessionFile(root, root), undefined);
  assert.equal(readSessionFile(root, file), "original");
  replaceSessionFile(file, "[removed]");
  assert.equal(readSessionFile(root, file), "[removed]");
  assert.deepEqual(readdirSync(root), ["conversation.jsonl"]);
});

test("Commit All Changes requires the project folder itself to be the repository root", (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "catchat-git-root-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const subfolder = join(root, "lab");
  mkdirSync(subfolder);
  assert.equal(sameDirectory(root, root), true);
  assert.equal(sameDirectory(subfolder, root), false);
  assert.equal(sameDirectory(subfolder, ""), false);
});

// Use a directory junction on Windows so the test needs no symlink privilege.
test("Desktop folder keys resolve aliases to the same existing directory", (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "catchat-folder-key-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, "project");
  const alias = join(root, "alias");
  mkdirSync(folder);
  symlinkSync(folder, alias, process.platform === "win32" ? "junction" : "dir");
  writeFileSync(join(root, "file"), "text");
  const keys = [folder, folder + sep, alias, alias + sep].map(realFolder);
  assert.deepEqual(keys, [folder, folder, folder, folder]);
  assert.equal(new Set(keys).size, 1);
  assert.equal(realFolder(join(root, "file")), undefined);
  assert.equal(realFolder(join(root, "missing")), undefined);
  assert.equal(realFolder(undefined), undefined);
  assert.equal(realFolder(""), undefined);
  rmSync(folder, { recursive: true });
  assert.equal(realFolder(alias), undefined);
});
