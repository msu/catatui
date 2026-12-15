# Feature: run and the file tools

Tools that do the common shell jobs with no shell, the same on Windows, macOS, and Linux. The code is in `src/catchat/run.ts` and `src/catchat/files.ts`.

## run

- Starts a program with a list of arguments, for example `{ program: "python", args: ["main.py"] }`. Optional: `input` (stdin) and `timeout` (seconds, default 120, max 600).
- No shell: no pipes, no `&&`, no wildcards, no variables. An argument with spaces is one argument.
- Gives the exit code and the output (stdout and stderr together). For long output, it keeps the last 30,000 characters.
- Escape (abort) and the timeout stop the program and its child processes (`taskkill /T` on Windows, the process group on macOS and Linux).
- Blocked programs: `ssh`, `scp`, `sftp` (the student's keys), `git` (use the git tools), and shells (`sh`, `bash`, `zsh`, `cmd`, `powershell`, `pwsh`).
- Permissions: approval can be remembered for common read-only programs such as `ls` and `sort` when used without options. Script runners, package managers, wrappers, network programs, and risky commands ask individually. CatChat shows standard input in the approval dialog and includes it in the safety check when the check can judge the program. An interpreter that can run code from standard input requires a student decision.
- The sandbox cannot check inline code in an argument (`python -c`, `node -e`). While the sandbox is on, CatChat CLI asks before such a call in all modes (see [sandbox.md](sandbox.md)).
- Sandbox: the program and each argument (also after `=`) that looks like a path must be in the project. A full program path outside the project (for example `/usr/bin/python3`) is blocked. Use the program name.

## File tools

- `move`, `copy`: `from` and `to`. `to` is the full new path, and it must not exist. A folder cannot go into itself.
- `delete`: a file, or a folder with all its files. Not the project folder.
- `mkdir`: a folder and the folders above it.
- They are in `CHANGE_TOOLS` (config.ts). `toolPaths` gives their paths to the sandbox, permissions, undo, and the CatChat Desktop diff.
- Permissions: like a file change. `delete` asks in all modes, also in `auto` and `accept-edits`.
- `/undo` (undo.ts) keeps a copy of each file in a changed folder, at most 500 files and 50 MB. Above that, `/undo` says that it cannot put back that folder. For a new path in new folders, undo removes the first new folder.

## Decisions

- `cross-spawn` starts the program. Reason: on Windows, `npm` and `npx` are `.cmd` files, and Node refuses to start `.cmd` and `.bat` files without a shell (a 2024 security change). cross-spawn starts them through `cmd.exe` with correct quotes.
- `to` must not exist. Reason: "move into a folder" and "overwrite" are different in each shell, and models confuse them.
