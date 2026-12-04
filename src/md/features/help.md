# Feature: Help

`/help` and the header tip. The code is in `src/catchat/help.ts`. The header is in `src/catchat/banner.ts`.

## Decisions

- Students do not know what CatChat CLI can do. `/help` shows 4 sections: "What it can do" (with example prompts), "Commands", "Keys", and "Tips".
- pi has no `/help` command, so CatChat CLI can use the name.
- The header has a `/help` line, and a "Try:" line with one example prompt. CatChat CLI selects the example at random from `TIPS` at each start.
- The examples are short, so they fit on the header line.

## Subtleties

- When you add a tool or a command, add it to `/help` and, if useful, to `TIPS`.
- pi removes blank lines from a notice, so `/help` shows the sections with no blank lines between them.
