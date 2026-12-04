# Feature: Undo

`/undo` puts back the files that the agent changed for the last request. The code is in `src/catchat/undo.ts`.

## Behavior

- Before each allowed file change (`CHANGE_TOOLS` in config.ts: `edit`, `write`, `editor_edit`, `excel_write`, `pptx_write`, `pptx_edit`, `docx_write`, `pdf_write`, `move`, `copy`, `delete`, `mkdir`), CatChat CLI keeps a copy of each path. It notes a path that did not exist.
- For a folder (`delete` or `move` of a folder), CatChat CLI keeps a copy of each file in it, at most 500 files and 50 MB. Above that, `/undo` says that it cannot put back those files.
- For a new path in new folders (for example `mkdir a/b/c`), CatChat CLI notes the first new folder, so `/undo` removes all of it.
- One request is one undo step. CatChat CLI keeps 20 steps.
- `/undo` shows the files and asks the student to confirm. It warns if the student changed a file after the agent.
- `/undo` is not available while the agent works.

## Subtleties

- `/undo` does not undo changes from commands or from the git tools. The README tells students to use git.
- The copies stay in memory, so they last for one session only.
- After an undo, CatChat CLI tells the model which files changed, with the next request. If not, the model can use old file contents.
