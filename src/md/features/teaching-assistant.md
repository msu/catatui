# Feature: Teaching Assistant

When `ta` is on, the agent explains and gives hints. It does not write the solution. The code is in `src/catchat/permissions.ts`.

## Behavior

- CatChat CLI adds a teaching-assistant section to the system prompt.
- CatChat CLI blocks all file change tools (`CHANGE_TOOLS` in config.ts), the git tools that change files (`git_init`, `git_commit`, `git_restore`, `git_clone`, `git_pull`), and http requests other than GET and HEAD. This applies in all modes, also in `yolo`.
- The agent can show short general examples, but not the solution to the student's task.
- The agent can read files and run commands, for example tests.
- To turn `ta` on or off, use `/mode ta on|off` or the Teaching Assistant item in the CatChat Desktop menu. While `ta` is on, the footer shows "ta: on".

## Decisions

- `ta` is a learning aid, not an academic integrity control. The student can turn it off.
- `ta` is off by default. In CatChat CLI, the choice lasts for one process. CatChat Desktop keeps it in `state.json` and sets it again at each start.
