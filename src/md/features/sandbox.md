# Feature: Sandbox

The agent can use only files in the folder where CatChat CLI started. There are two layers:

- The text checks, on all platforms: `src/catchat/sandbox.ts`.
- The OS sandbox, on macOS only: `bin/os-sandbox.js` and the profile `bin/catchat.sb`. See "OS sandbox (macOS)".

## Behavior

- The sandbox is on by default and applies in all modes.
- CatChat CLI does not start in the home folder, a folder above it, or the top folder of a disk (`unsafeProject` in bin/os-sandbox.js). It tells the student to open a project folder. This also applies with `--no-sandbox` and in the desktop app. Reason: there the agent can change shell start files and login items (the human's decision, 2026-12-14).
- The change-tool question (permissions.ts) reads each path like the tools do: no leading `@`, `~` and `$HOME` expanded, real paths (`projectRel` in sandbox.ts). So `~/.zshenv` or a link to a folder outside counts as outside the project, and auto and accept-edits mode ask.
- To turn it off, use `/mode sandbox off`, the Sandbox item in the CatChat Desktop menu, or `catchat --no-sandbox`. The footer then shows "sandbox: off".
- File tools (`read`, `write`, `edit`, `grep`, `find`, `ls`): CatChat CLI blocks a path outside the folder.
- Shell tools (`bash`, `powershell`, and `server start`): CatChat CLI blocks a command that contains a path outside the folder (`shellOutside`):
  - `/x`, `~`, `~name`, `C:\`, and `..` anywhere in a path (`src/../../x`);
  - variables: `$NAME` and `${NAME}` get their value from the environment. `${NAME:-x}` and other forms with an operator, `$OLDPWD`, and `$CDPATH` count as outside;
  - `\/`, quotes, and one level of braces (`{/etc,x}`) are removed or expanded before the check;
  - a bare `cd`, `cd -`, and `popd` count as outside, because they go to the home folder or the last folder.
- Commands that the text check cannot judge (`uncheckable`): `$(...)`, backticks, `eval`, `$IFS`, escape codes (`\057`, `\x2f`, `$'...'`), and inline interpreter code (`python -c`, `node -e`, `perl -e`, `ruby -e`, `osascript -e`, `deno eval`, and others). CatChat CLI asks the student before each of these, in all modes (permissions.ts). The question starts with "The sandbox cannot check this command".
- File change tools (`move`, `copy`, `delete`, `mkdir`): CatChat CLI checks each path (`toolPaths` in config.ts), for example both `from` and `to`.
- `run`: CatChat CLI checks the program and each argument that looks like a path, also after `=`. There is no shell, so this check is exact for the arguments. A program can still open other files itself.
- git tools: CatChat CLI checks `path`, `paths`, and `folder`. gittools.ts also refuses a repository that starts outside the folder.

## Decisions

- The check is a text check, not an OS sandbox, because an OS sandbox is different on each platform. It is a best-effort filter, not a guard.
- On macOS, the OS sandbox is the guard, and the text checks stay as a second layer.
- A command that the check cannot judge asks, because a text check can never be complete (security audit 2026-12-02, F1).

## Subtleties

- The shell check reads only the command text, so a command can get around it. The README tells students this.
- The check uses the real path, so a symbolic link in the project cannot point outside. For a new file, the check uses the real path of the nearest folder that exists, so a new file in a linked folder outside the project is blocked too.
- CatChat CLI reads `--no-sandbox` at the first start only, so a new session (`/new`) keeps the choice from `/mode`.

## OS sandbox (macOS)

The agent process and all its children run in `/usr/bin/sandbox-exec` with the profile `bin/catchat.sb`.

### Behavior

- Write: only the project folder, `~/.catchat`, and the per-user temp folder.
- Read: those folders, the app (CatChat CLI and Electron, or Node.js in a terminal), system folders, Homebrew, `~/.gitconfig`, `~/.config/git`, and toolchain folders in the home folder (`~/.nvm`, `~/.pyenv`, conda, and others), read only.
- Blocked: other files in the home folder, `open`, Apple Events, the Keychain, the clipboard, screen capture, and Unix sockets outside the project (ssh-agent, docker).
- Network: allowed (the CatChat API, npm, pip, local servers).
- npm and pip keep their caches in `~/.catchat/cache`, because `~/.npm` is outside the sandbox.
- CatChat Desktop: `spawnEntry` (desktop/main.ts) starts each CatChat CLI process in the sandbox, with the folder of its window.
- CatChat CLI in a terminal: `bin/catchat.js` starts itself again in the sandbox, after the update step and the move from catatui, before pi loads.
- `CATCHAT_OS_SANDBOX` in the agent environment: `on`, `off`, or `failed`.
- Before the start, `sandboxCheck` runs `/usr/bin/true` in the sandbox. If `sandbox-exec` does not start, the agent starts without it, with `CATCHAT_OS_SANDBOX_ERROR` set to the reason.
- `src/catchat/os-sandbox.ts`: if the value is `off` or `failed`, the footer shows "OS sandbox: off". If it is `failed`, a warning also tells the student to report the error.

### Turn it off (teacher)

- Terminal: `catchat --no-sandbox` turns off both layers. `CATCHAT_OS_SANDBOX=off` turns off only the OS sandbox.
- CatChat Desktop: `"osSandbox": false` in `state.json` in the app data folder (`~/Library/Application Support/CatChat Desktop`). There is no menu item.
- `/mode` changes only the text checks. A running process cannot leave the OS sandbox.

### Decisions

- Deny default, not allow default: with allow default, `open` and other system services can start programs outside the sandbox.
- One sandbox for the whole agent, not one for each command: the pi file tools run in the agent process.
- The opt-out is in the app data folder, not in `~/.catchat`, because the agent can write `~/.catchat`.
- If `sandbox-exec` fails, start without it and show a warning (the user's decision, 2026-12-02).
- Remote git works in the sandbox: git.ts uses the CatChat GitHub token over HTTPS, not the Keychain or SSH.
- Only `/usr/bin/sandbox-exec`, never a program from `PATH`.

### Subtleties

- `sandbox-exec` is deprecated, and Apple does not document the profile language. Run `sh test/mac-sandbox.sh` on each new macOS version.
- All paths in the profile parameters must be real paths (`/private/var`, not `/var`).
- The agent can read `~/.catchat/auth.json`, because pi needs it.
- Terminal sign-in: pi cannot open the browser in the sandbox. pi shows the sign-in link, and the student opens it. (Not tested.)
- A project inside a git repository that starts above the project folder: git cannot read the parent `.git`, and says "not a git repository".
- `stat` works on all paths, so the agent can see if a file exists. It cannot read the file or list the folder.
- The research and the full test list: `test/mac-sandbox.sh` (49 tests).
