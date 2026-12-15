# Feature: Modes

The code is in `src/catchat/permissions.ts`. The `/mode` command opens a panel. Space or Enter changes a line. The panel stays open until Escape.

## Behavior

| Mode | Behavior |
|---|---|
| `ask` | The agent asks before each file change, command, and http request. This is the start mode. |
| `plan` | The agent writes `PLAN.md` and changes no other file. It sends only GET and HEAD requests. |
| `auto` | The agent asks only when an action can do damage. A safety check decides the commands (auto-mode.md). |
| `accept-edits` | Like `ask`, but a file change in the project runs with no question. `delete`, a change outside the project, the git tools, commands, and http requests still ask. |

`ta`, `sandbox`, and `ste` are options, not modes, because each one works with all modes.

- `ta` (teaching assistant): the agent explains and gives hints. In all modes, it blocks the file change tools, the git change tools, `git_clone`, `git_pull`, and http requests other than GET and HEAD.
- `sandbox`: the agent can use only the files in the project folder (sandbox.md). It is on by default.
- `ste`: Simplified Technical English (ste.md). It is on by default.

## Decisions

- The modes are like the permission modes in Claude Code.
- `ask` is the start mode, because new users do not know what the agent can do.
- No mode asks nothing. `accept-edits` is like `acceptEdits` in Claude Code: edits run with no question, commands still ask.
- 2026-12-14: yolo replaced by accept-edits. `/mode yolo` and a saved desktop mode "yolo" set `accept-edits`.
- The mode and `ta` last until CatChat CLI stops. The "do not ask again" choices last for one session.
- `ste` stays on or off after CatChat CLI stops (the `ste` key in `catchat.json`).
- `/mode ask`, `/mode plan`, `/mode auto`, and `/mode accept-edits` set the mode. `/mode ta`, `/mode sandbox`, and `/mode ste` turn an option on or off. Add `on` or `off` to set a value, for example `/mode sandbox off`. The desktop app uses `on` and `off`, so it does not depend on the old value.
- In RPC mode (the desktop app), CatChat CLI sends the mode, the options, and their help text as JSON in the status `catchat`. The app builds its mode menu from this. `/mode` adds no notice to the chat in RPC mode, because the menu shows the change.
- The command name is `/mode`, not `/safety` or `/config`, because the panel holds more than safety settings. pi already has `/settings`.

## Subtleties

- The mode and ta are for the CatChat CLI process, not for one session. pi loads the extension again for a new session, a resume, or a fork. Before this, a new conversation went back to ask, and the desktop app then saved ask.
- CatChat CLI loads the modes only when `bin/catchat.js` starts it (`CATCHAT_CLI=1`). As a plain pi package, the extension has no modes.

"Do not ask again" is not available for these commands:

- Commands that can run other commands (`npx`, `sh`, `python`, `sudo`, and more). "Do not ask again for npx" allows all programs.
- Commands with `;`, `&`, `|`, a backtick, `$(`, or a newline. A chain can hide a second command after an allowed first word.
- Network programs (`curl`, `wget`, `scp`, `Invoke-WebRequest`, and more). A later command can send data out.
- GET requests with a query of more than 100 characters. The URL can carry data out.

- Risky commands (`RISKY`): `rm`, `sudo`, `chmod`, `chown`, `curl | sh`, and `git commit`, `push`, `reset`, `rebase`, `clean`, `restore`, and `checkout --`.
- A change outside the project folder, and `delete`.

After outside content in a turn (an `http` request, `git_clone`, `git_pull`, or a network program), the ask dialog starts with a warning: text in that content can tell the agent to do harmful things. Auto mode asks for each command until the next student message (auto-mode.md).

The shell remembers approved Git and package-manager subcommands individually. An approval for a package script applies only to that script. The `run` tool asks each time for script runners, package managers, wrappers, and commands with standard input. Each tool remembers its own approvals. Common read-only commands can be remembered when used without options.

Other tools:

- `git_restore` and `delete` always ask in ask, auto, and accept-edits mode, because they can lose work.
- `git_clone`, `git_pull`, and `git_push` always ask in all modes, because they get from or send to GitHub (git.md).
- With the sandbox on, a command that the sandbox cannot check always asks in all modes (sandbox.md).
- `new_project` and `advising_submit_plan` always ask in all modes (new-project.md, advising.md).
- ta and plan mode block the git change tools, `git_clone`, and `git_pull`.
