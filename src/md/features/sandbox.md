# Feature: Sandbox

The agent can use only files in the folder where CatChat CLI started. The code is in `src/catchat/sandbox.ts`.

## Behavior

- The sandbox is on by default and applies in all modes, also in `yolo`.
- To turn it off, use `/mode` or `catchat --no-sandbox`.
- File tools (`read`, `write`, `edit`, `grep`, `find`, `ls`): CatChat CLI blocks a path outside the folder.
- Shell tools (`bash`, `powershell`): CatChat CLI blocks a command that contains a path outside the folder (`shellOutside`):
  - `/x`, `~`, `~name`, `C:\`, and `..` anywhere in a path (`src/../../x`);
  - variables: `$NAME` and `${NAME}` get their value from the environment. `${NAME:-x}` and other forms with an operator, `$OLDPWD`, and `$CDPATH` count as outside;
  - `\/`, quotes, and one level of braces (`{/etc,x}`) are removed or expanded before the check;
  - a bare `cd`, `cd -`, and `popd` count as outside, because they go to the home folder or the last folder.
- Commands that the text check cannot judge (`uncheckable`): `$(...)`, backticks, `eval`, escape codes (`\057`, `\x2f`, `$'...'`), and inline interpreter code (`python -c`, `node -e`, `perl -e`, `osascript -e`, `deno eval`). CatChat CLI asks the student before each of these, in all modes, also in `yolo` (permissions.ts). The question starts with "The sandbox cannot check this command".
- File change tools (`move`, `copy`, `delete`, `mkdir`): CatChat CLI checks each path (`toolPaths` in config.ts), for example both `from` and `to`.
- `run`: CatChat CLI checks the program and each argument that looks like a path, also after `=`. There is no shell, so this check is exact for the arguments. A program can still open other files itself.
- git tools: CatChat CLI checks `path`, `paths`, and `folder`. gittools.ts also refuses a repository that starts outside the folder.

## Decisions

- The check is a text check, not an OS sandbox, because an OS sandbox is different on each platform. It is a best-effort filter, not a guard.
- An OS sandbox for macOS (`sandbox-exec`) is planned. A test of it is in `tmp/mac-sandbox/`.
- A command that the check cannot judge asks, because a text check can never be complete (security audit 2026-12-02, F1).

## Subtleties

- The shell check reads only the command text, so a command can get around it. The README tells students this.
- The check uses the real path, so a symbolic link in the project cannot point outside. For a new file, the check uses the real path of the nearest folder that exists, so a new file in a linked folder outside the project is blocked too.
- CatChat CLI reads `--no-sandbox` at the first start only, so a new session (`/new`) keeps the choice from `/mode`.
