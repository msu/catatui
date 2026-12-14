# CatChat CLI

CatChat CLI is a terminal coding agent for MSU students. It is an extension to the pi coding agent, and it uses the MSU CatChat models.

See src/md/README.md for more information.

## Branches

- `catchat`: the only development branch, for CatChat CLI and CatChat Desktop. It is on GitHub (msu/catatui) and goes to the MSU GitLab (catchat-related/catchat-harnesses).

Make all changes on `catchat`. `fall-2026` is closed (2026-12-14): do not change it. Do not merge into `master`. See src/md/infrastructure/distribution.md.

## Fixes and the rewrite

CatChat CLI is the live product until the switch to tau-harness and cat-chat-harness. After each fix commit in CatChat CLI, add a line to "Fixes to port" in ../cat-chat-harness/PLAN.md.
