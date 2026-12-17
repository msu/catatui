// bin/update.js: the version check source and the update command for each kind of install.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compare, updateCommand } from "../bin/update.js";

test("update.js checks master, not a deleted branch", () => {
  const src = readFileSync(new URL("../bin/update.js", import.meta.url), "utf8");
  assert.match(src, /raw\.githubusercontent\.com\/msu\/catatui\/master"/);
  assert.doesNotMatch(src, /catatui\/catchat|#catchat/);
});

test("updateCommand: the fast channel uses its installer for the platform; other installs use npm from master", () => {
  assert.match(updateCommand("/Users/s/.catchat-desktop/npm/lib/node_modules/catchat-cli/", "darwin").command, /desktop\/install\.sh \| sh$/);
  assert.match(updateCommand("/home/s/.catchat-desktop/npm/lib/node_modules/catchat-cli/", "linux").command, /desktop\/install-linux\.sh/);
  assert.match(updateCommand("C:\\Users\\s\\.catchat-desktop\\npm\\node_modules\\catchat-cli\\", "win32").command, /desktop\/install\.ps1 \| iex$/);
  assert.deepEqual(updateCommand("/usr/local/lib/node_modules/catchat-cli/", "darwin"), { kind: "npm", command: "npm install -g github:msu/catatui#master" });
});

test("compare: versions by number", () => {
  assert.equal(compare("0.10.0", "0.9.4"), 1);
  assert.equal(compare("0.9.4", "0.9.4"), 0);
  assert.equal(compare("0.9.4", "1.0.0"), -1);
});
