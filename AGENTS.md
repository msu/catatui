# CatChat CLI

CatChat CLI is a terminal coding agent for MSU students. It is an extension to the pi coding agent, and it uses the MSU CatChat models.

See src/md/README.md for more information.

## Branches

- `master`: the only development branch, for CatChat CLI, CatChat Desktop and CatChat Mobile. It is on GitHub (msu/catatui) and goes to the MSU GitLab (catchat-related/catchat-harnesses).
- `catchat`: old name of the development branch. Do not use it.
- `fall-2026`: closed (2026-12-14). It has the live website and the student installers. Do not change it.

Make all changes on `master`. See src/md/infrastructure/distribution.md.

## Fixes and the rewrite

CatChat CLI is the live product until the switch to tau-harness and cat-chat-harness. After each fix commit in CatChat CLI, add a line to "Fixes to port" in ../cat-chat-harness/PLAN.md.
