# CatChat Desktop accessibility audit and fixes

The audit was a code review (no runtime test). Each finding has a "Status" line: Fixed, Partly fixed, or Not fixed, with a one-line note.
The fixes are on the branch `a11y`. Shared helpers are in desktop/src/a11y.tsx: the live region (`announce`), the modal hook (`useModal`), `ErrorText`, and `tabKeys`. The CSS fixes are in the "Accessibility" block at the end of desktop/src/styles.css.
Contrast ratios in the notes are WCAG 2.x relative luminance ratios, computed from the hex values (no alpha blending, except where the note says "opacity").
Line numbers in the findings are from before the fixes.

## Status

| Status | Count |
|--------|-------|
| Fixed | 46 |
| Partly fixed (the rest needs a decision) | 0 |
| Not fixed | 0 |

## Visible changes for the human to confirm

1. Thinking level: Shift+Tab in the message box moves the focus back. The level uses Cmd+Shift+T (Ctrl+Shift+T on Windows), the existing menu shortcut. The agent menu shows that key (M13).
2. Tree: a git status letter (M, A, D, R, U) after changed file names, and a dot on folders with changes (M11).
3. Focus rings: a darker gold in the light theme (#a77e12). The message box focus is a solid ring, not the soft halo (M6). A default button gets an outer ring with the focus (M7).
4. Dark theme: selected rows have dark text on the light blue (M19).
5. Field and list box borders: a little darker (light) or lighter (dark) (M20).
6. Menus stay open when the pointer leaves them (m11).
7. Editor in Changes mode: the bar lists the keys F7, Shift+F7, Cmd/Ctrl+Shift+Enter (keep), Cmd/Ctrl+Shift+Backspace (revert) (M14).
8. Windows narrower than 40rem (or high zoom): the tree, the chat, and the side panel go under each other (M21).
9. Suggestion text and queued messages are a little darker; a new file on the current row is a little darker green (m2).
10. Diagnostics: "Error:", "Check:", "Slow:" before the result (m17). The audit card Fix button is beside the row (m18).
11. While the agent works, Conversation, Session, and Undo look disabled but keep the focus (m10).
12. Tree: a "..." on the hovered, focused, or selected row opens the tree menu (M15). The tree menu has "Move to..." with a folder dialog (m19).
13. The .65rem to .72rem labels are .75rem (m23).
14. While the agent works, the advising and class task buttons look disabled, keep the focus, and a note at the top of the panel says why (m10).

## Decisions that are open

None. The human approved M15, m19, m23, and the rest of m10 (2026-12-14, card-28).

Target: WCAG 2.1 AA. Source: desktop/src/App.tsx, widgets.tsx, editor.tsx, icons.tsx, main.tsx, styles.css, index.html, and the window, menu, and dialog parts of main.ts.
Method: code reading only. No runtime test. Items that need a runtime test are in "Needs a manual test" at the end.
Paths below are relative to desktop/. "App" = src/App.tsx, "css" = src/styles.css.

## Counts (audit)

| Severity | Count |
|----------|-------|
| Blocker  | 1     |
| Major    | 22    |
| Minor    | 23    |
| Total    | 46    |
| Needs a manual test | 14 |

## Blocker

### B1. Folder picker: keyboard cannot select or open a folder
- WCAG: 2.1.1 Keyboard
- Where: App:2458-2461 (also 2439)
- What: Each folder row is a `div` with `onClick` (select) and `onDoubleClick` (open). It has no role, no tabIndex, and no key handler. A keyboard user can use the places on the left and "New project", but cannot select a folder or go into a subfolder. "Open Project" then opens only the current folder. This is the "New Project..." and "Open a folder..." path, so a keyboard-only student cannot open an existing project that is not in the recent list.
- Fix: Make the list a `role="listbox"` with a name and `role="option"` rows (roving tabIndex or `aria-activedescendant`). Up/Down select, Enter opens the folder, Backspace goes up.
- Status: Fixed. The folder list is a `listbox` named "Folders in <folder>" with `option` rows and a roving tabindex. Up, Down, Home, End select; Enter opens the folder (or "New project"); Backspace goes up. After a move, the focus goes to the first row.

## Major

### M1. Chat replies, tool calls, notices, and waiting widgets are not announced
- WCAG: 4.1.3 Status Messages
- Where: App:3024 (main.chat), 3060 (Working), 3280-3290 (notices), 3306-3323 (assistant message), 3221-3230 (live widget)
- What: The chat has no `role="log"` and no live region. A screen reader user gets no announcement when a reply is complete, when an error notice comes, when the agent starts or stops, or when a widget waits for an answer. The only live regions in the app are the editor bar and the Excel note.
- Fix: Add one visually hidden `aria-live="polite"` region. Write to it at `message_end` only (for example "CatChat replied" plus the first sentence), not per token. Put error notices in `role="alert"`. Announce "CatChat is waiting for your answer" when a live widget or plan card shows. Do not put `aria-live` on the streaming container.
- Status: Fixed. One hidden polite region (`LiveRegion`, a11y.tsx). It says "CatChat is working." at agent_start and "CatChat replied: <first sentence>" at message_end (not per token). New error notices and model errors are `role="alert"` (only the newest item, so an old chat does not say all its errors). A new widget or plan card says "CatChat is waiting for your answer in the chat." The streaming container has no `aria-live`.

### M2. Chat messages do not say who wrote them
- WCAG: 1.3.1 Info and Relationships
- Where: App:3309, 3337, 3063
- What: User and assistant messages are plain `div`s. Only the alignment and the background color show the author. A screen reader reads one stream of text.
- Fix: Put each message in an `article` (or `li` in a list) with an accessible name or a visually hidden heading, for example "You said" and "CatChat said".
- Status: Fixed. User and assistant messages are `article` elements with a hidden `h2` ("You said", "CatChat said", "You added N files").

### M3. Error text in forms and dialogs is not announced
- WCAG: 4.1.3 Status Messages, 3.3.1 Error Identification
- Where: App:1227, 1265, 1355, 2319, 2445, 2450, 2554, 2819, 2986, 3470, 3787
- What: Errors show as `<p className="error">`. No `role="alert"`, no `aria-live`, no `aria-describedby` or `aria-invalid` on the field. Focus stays on the field or button, so the user does not hear the error (for example a bad CatChat key or GitHub token).
- Fix: Render errors with `role="alert"`. Link the error to its field with `aria-describedby` and set `aria-invalid="true"`.
- Status: Fixed. `ErrorText` renders errors with `role="alert"`. Fields with an error get `aria-invalid` and `aria-describedby` (commit, new file, project name, GitHub address, CatChat key, GitHub token).

### M4. Modal dialogs do not trap focus and do not return focus
- WCAG: 2.4.3 Focus Order
- Where: App:1220, 1255, 2210, 2279, 2356, 2426, 2522, 2975, 3449, 3754, 3848
- What: Each dialog has `role="dialog"`, `aria-modal="true"`, a label, and `autoFocus` on a field or button. But Tab and Shift+Tab can go to the page behind the overlay, and no dialog saves the opener and puts focus back on close. After a permission dialog closes, focus goes to `body`.
- Fix: Use one shared Modal component: save `document.activeElement` on open, keep Tab inside (or set `inert` on `.app`), and focus the opener on close.
- Status: Fixed. `useModal` (a11y.tsx) on all 11 dialogs: Tab and Shift+Tab stay in the top dialog, Escape closes it, focus goes back to the opener (or to the message box if the opener is gone). The permission dialog has a key per request, so each request returns focus.

### M5. Permission dialog: the command text is not part of the dialog description
- WCAG: 1.3.1 Info and Relationships, 4.1.2 Name, Role, Value
- Where: App:3848-3856, 3874-3879
- What: Focus goes to the default button ("Yes"). The dialog name is only the question. The command and the warning ("This command can change files...") are not linked, so a screen reader user can approve a command without hearing it.
- Fix: Add `aria-describedby` that points to the detail `pre`, the warning, and the message.
- Status: Fixed. `aria-describedby` points to the command, the warning, and the message.

### M6. Gold focus rings have low contrast in the light theme
- WCAG: 1.4.11 Non-text Contrast (focus indicator)
- Where: css:65, 261, 289, 430, 444, 589, 590
- What: `--gold` #d4a017 on #ffffff = 2.38:1, on #f4f4f2 = 2.16:1. The composer halo (gold at 25%) = 1.23:1. The tree search inset (gold at 55%) = 1.59:1. The tree rows, menu items, list boxes, diff view, and message box use these rings. In the dark theme, gold on #1a1f26 = 6.97:1 (pass).
- Fix: In the light theme use `--blue` #002f87 (11.96:1 on white) or a darker gold for focus rings. Use `outline`, not only `box-shadow`, so the ring stays in forced-colors mode.
- Status: Fixed. New `--focus`: light #a77e12 (3.73 on #ffffff, 3.38 on #f4f4f2, 3.20 on #e8eef9, 3.01 on #e7e7e3, 3.21 on #002f87). Dark keeps the gold #d4a017 (6.97 on #1a1f26, 6.03 on #1d2a44). The message box, tree search, list boxes, tree rows, menu items, diff view, chat, and editor use an `outline`, so the ring stays in forced-colors mode. Visible change: the message box focus is a solid ring, not the soft gold halo.

### M7. Default buttons look focused all the time
- WCAG: 2.4.7 Focus Visible
- Where: css:312-313; used at App:1232, 1270, 1360, 2323, 2376, 2470, 2567, 2992, 3481, 3483, 3808, 3874, 3879
- What: `.btn.default` has the same 2px blue outline with and without focus. When focus moves to or from a default button (for example the autofocused "Yes" in the permission dialog), nothing changes on screen.
- Fix: Use a different idle style for the default button (for example a thicker border), and keep the outline for `:focus-visible` only.
- Status: Fixed. The idle look is the same. With the focus, a default button also gets an outer ring (`--focus`, 3.38 on #f4f4f2). Visible change (focus only).

### M8. History "Delete" button is invisible when it has focus
- WCAG: 2.4.7 Focus Visible
- Where: css:814-815; App:2298
- What: `.history-delete` has `opacity: 0` and shows only on row `:hover`. There is no `:focus-visible` rule (the other hover buttons have one, css:700, 746, 808, 857). A keyboard user tabs to an invisible delete button.
- Fix: Add `.history-delete:focus-visible { opacity: 1; }`.
- Status: Fixed. `.history-delete:focus-visible { opacity: 1 }`.

### M9. Menu buttons do not expose open or closed state
- WCAG: 4.1.2 Name, Role, Value
- Where: App:1467 (Conversation), 2136 (Session), 2658 (Agent), 2936 (Account)
- What: The buttons that open the dropdowns have no `aria-expanded` and no `aria-haspopup`. The open state is only the "pressed" style.
- Fix: Add `aria-expanded={open}` and `aria-controls` (or `aria-haspopup="true"`). The keyboard handling in useMenuKeys (App:1404) is good; keep it.
- Status: Fixed. Conversation, Session, Agent, and Account buttons have `aria-expanded` and `aria-controls` (also the unused Mode and Model menus).

### M10. File tree has no tree semantics and no expanded state
- WCAG: 4.1.2 Name, Role, Value, 1.3.1 Info and Relationships
- Where: App:1129-1149, 1185
- What: Folders and files are flat `button`s. Folders have no `aria-expanded`. There is no `role="tree"`, no level, and no set size. The caret glyphs (U+25BE, U+25B8) are read as text. The keyboard model (arrows, Home, End, Enter) is a tree model, but the screen reader does not know it.
- Fix: Use `role="tree"` on the body, `role="treeitem"` with `aria-expanded`, `aria-level`, and `aria-selected` on rows, `role="group"` for children, and `aria-hidden` on the caret.
- Status: Fixed. `role="tree"` ("Project files") with `treeitem` rows: `aria-level`, `aria-setsize`, `aria-posinset`, `aria-expanded` on folders, `aria-selected` on files, `role="group"` for children. The caret is `aria-hidden`. A hidden description lists the keys.

### M11. Git status in the tree and tabs uses color only
- WCAG: 1.4.1 Use of Color
- Where: App:1133, 1148, 1565; css:346-353, 1107-1110
- What: New, modified, and deleted files differ only by text color (deleted also has a line-through). A folder with changes is only blue. The status letter (`.tree-status`, css:158-162) is not rendered. The `title` on the name is the only text.
- Fix: Show a status letter or icon (M, A, D, U) after the name, and add it to the accessible name, for example "index.html, modified".
- Status: Fixed. A status letter after the file name (M, A, D, R, U for untracked), in the name color, and hidden words (", modified"). A folder with changes gets a dot and ", has changes". The side tab dot has hidden words too. Visible change: the letters and the folder dot are new. Confirm.

### M12. Lists that select with arrow keys do not expose the selection
- WCAG: 4.1.2 Name, Role, Value
- Where: Projects App:1332-1353; History App:2268-2313; Link project App:2361-2370
- What: Up/Down change a selected row, but focus stays in the search field and nothing tells the screen reader. The Projects `listbox` has no name, its options are not focusable, it has no `aria-activedescendant`, and the column header row is inside the listbox. Link project rows are `div`s with no role and only click handlers.
- Fix: Use the combobox pattern (search field with `aria-controls` and `aria-activedescendant`) or a real listbox with focusable options. Move the header out of the listbox. Give each list a name.
- Status: Fixed. Projects and Link project: the search field is a `combobox` with `aria-controls` and `aria-activedescendant`; the list is a named `listbox` with `option` rows; the Projects column header is `aria-hidden`. History: the rows have other buttons in them, so a listbox is not valid there. The search field says the selected row in the live region ("<title>, <type and time>, 3 of 20"), and the list is a named region.

### M13. Shift+Tab in the message box does not move focus back
- WCAG: 2.1.1 Keyboard
- Where: App:3631
- What: When the model has more than one thinking level, Shift+Tab changes the thinking level and calls `preventDefault`. A keyboard user cannot go back from the message box with Shift+Tab. Tab also accepts a suggestion when one shows (App:3629). The app tells the user about neither key in the field.
- Fix: Use a different shortcut for the thinking level (the menu already has Cmd/Ctrl+Shift+T, main.ts:1645). Keep Tab for the suggestion only if the hint text says so, and announce the suggestion.
- Status: Fixed. Shift+Tab in the message box moves the focus back. The thinking level uses the existing menu shortcut Cmd+Shift+T (Ctrl+Shift+T on Windows); no new key. The "Thinking" head in the agent menu shows that key now (was Shift+Tab). The message box has a hidden description: Enter sends, Shift+Enter new line, the suggestion and "Tab accepts it". A new suggestion is said in the live region. Visible change: the shortcut moved. Confirm.

### M14. Editor "Revert" and "Keep" buttons do not work with the keyboard
- WCAG: 2.1.1 Keyboard
- Where: src/editor.tsx:182-188
- What: The merge buttons act on `onmousedown` only. Enter and Space fire `click`, not `mousedown`, so they do nothing. The buttons are inside the CodeMirror content, where Tab indents, so they are also hard to reach.
- Fix: Use `onclick`. Add editor commands (for example next change, revert change, keep change) with keys, and list them in the editor bar.
- Status: Fixed. Revert and Keep act on `click` (mousedown only keeps the focus), so Enter and Space work. While Changes is on, the editor is read-only, so Tab moves to the buttons. New keys (only in Changes mode): F7 / Shift+F7 next / previous change, Cmd/Ctrl+Shift+Enter keep, Cmd/Ctrl+Shift+Backspace revert. No menu item or CodeMirror default uses them. The editor bar lists them. Visible change: the key text in the bar. Confirm the keys.

### M15. Tree actions need a right click
- WCAG: 2.1.1 Keyboard
- Where: App:1029-1046, 1129-1146, 1185
- What: "Add to Chat", "New", "Launch", "Audit accessibility", "Roll Back", "Open in Terminal", and "Copy path" are only in the native context menu, opened by `onContextMenu`. The tree key handler (App:1093-1120) has no ContextMenu or Shift+F10 key. On macOS there is no keyboard key that fires `contextmenu` without VoiceOver.
- Fix: In `onTreeKeys`, open the menu on "ContextMenu" and Shift+F10, and add a visible "..." button on the focused row. Pass the row position to `Menu.popup` so the menu opens at the row.
- Status: Fixed (keyboard). Shift+F10 and the Menu key open the tree menu at the row (main.ts multiplies the row position by the zoom). A guard stops a second menu from the native `contextmenu` event. A "..." on the hovered, focused, or selected row opens the same menu under the dots (card-28). It is a span in the row button (a button cannot contain a button), so it is mouse only; the rows have `aria-keyshortcuts="Shift+F10"`.

### M16. Many text fields have only a placeholder as a label
- WCAG: 3.3.2 Labels or Instructions, 1.3.1 Info and Relationships
- Where: App:3623 (message box), 1177 (tree search), 1332 (projects search), 1811 (preview address), 2282 (history search), 2359 (link search), 2813 (CatChat key), 2984 (GitHub token); widgets.tsx:97 (text widget)
- What: These fields have no `label` and no `aria-label`. The placeholder is the only name, and it goes away when the user types. The message box placeholder also changes with the busy state. The key and token fields are the most important: the user pastes a secret with no visible label.
- Fix: Add a visible `label` or `aria-label` to each field, for example "Message to CatChat", "CatChat key", "GitHub token", "Search files".
- Status: Fixed. `aria-label` on the message box ("Message to CatChat"), tree search, project search, preview address, history search, link search, CatChat key, GitHub token, conversation rename field, and the text widget (its title).

### M17. Chart widget has no text alternative
- WCAG: 1.1.1 Non-text Content
- Where: src/widgets.tsx:189-215
- What: The chart is a `canvas` with no role, no name, and no fallback. A screen reader user gets nothing.
- Fix: Add `role="img"` and an `aria-label` with the title and a summary, and render the data as a visually hidden table (the Table widget already exists).
- Status: Fixed. The canvas has `role="img"` and a name (type, title, counts). A hidden table with a caption has the data.

### M18. Slider widget has no accessible name
- WCAG: 4.1.2 Name, Role, Value
- Where: src/widgets.tsx:113
- What: The `input type="range"` has no label and no `aria-label`. The min, max, and value spans are not linked to it. The unit is not in `aria-valuetext`.
- Fix: Add `aria-label={spec.title}` (or a `label`) and `aria-valuetext` with the unit.
- Status: Fixed. `aria-label` (the widget title) and `aria-valuetext` with the unit.

### M19. Dark theme: selected rows have white text on light blue
- WCAG: 1.4.3 Contrast (Minimum)
- Where: css:298-299, 491, 501, 795-796 (dark `--blue` #8fb3ff at css:11)
- What: The selected row uses `background: var(--blue); color: #fff`. In the dark theme this is #ffffff on #8fb3ff = 2.09:1, and the path text #dfe6f5 on #8fb3ff = 1.67:1. This is the Projects list, the folder picker, the folder places, and the link list.
- Fix: In the dark theme use a dark selection color (for example #2a3b5c, as `.segmented button.on` does) with white text, or dark text on #8fb3ff.
- Status: Fixed. Dark theme only: the selected row keeps #8fb3ff, and the text is dark: #101317 (8.92), path and time #1a1f26 (7.93). Also the folder picker places. The light theme is the same. Visible change (dark).

### M20. Input and button borders are below 3:1
- WCAG: 1.4.11 Non-text Contrast
- Where: css:258, 288, 180, 339, 429 (colors at css:270-271)
- What: `--btn-border` #a9a69d on #ffffff = 2.43:1 (light). Dark #56606d on field #0d1014 = 2.99:1, on panel #1a1f26 = 2.59:1. The border is the only edge of text fields, list boxes, and icon buttons.
- Fix: Use a darker border for fields in the light theme (for example #767676, 4.54:1 on white) and a lighter one in the dark theme (for example #6b7685 or lighter; check the ratio).
- Status: Fixed for fields and list boxes: new `--field-border`, light #908d85 (3.32 on #ffffff, 3.01 on #f4f4f2), dark #606a76 (3.01 on #1a1f26, 3.47 on #0d1014). On the message box, list boxes, and the tree search. Not changed: button and icon-button borders; the text or the icon identifies a button (1.4.11 does not need the border). Visible change: field borders are a little darker (light) or lighter (dark).

### M21. Layout does not reflow at high zoom
- WCAG: 1.4.10 Reflow, 1.4.4 Resize Text
- Where: css:593 (`.main-col { min-width: 26rem }`), 887, 246 (`.tree { width: 17rem }`), 435 (`.composer-right { min-width: 15rem }`), 604-620 (fixed-width session button), 23 and 389 (header with no wrap)
- What: At 400% zoom (320 CSS px) the chat column alone needs 416 px. At 200% in a 1000 px window (500 CSS px), the tree (272 px) plus the chat (416 px) is wider than the window. The header does not wrap. Expect horizontal scroll or cut-off controls. A runtime test is necessary to confirm the result.
- Fix: Below about 40rem, hide the tree and the side panel behind buttons, drop the `min-width` on `.main-col`, and let the header wrap.
- Status: Fixed in CSS, not tested. Below 40rem the tree, the chat, and the side panel go under each other, `min-width` on the chat goes away, and the header and project bar wrap. A runtime test at 200% and 400% zoom is still necessary (manual test 5).

### M22. "Show the files" strip button has the name "&raquo;" (U+00BB)
- WCAG: 4.1.2 Name, Role, Value, 2.4.6 Headings and Labels
- Where: App:819
- What: The button text is "&raquo;" (U+00BB). The only words are in `title`. A screen reader announces "right-pointing double angle quotation mark, button".
- Fix: Add `aria-label="Show the files"`.
- Status: Fixed. `aria-label="Show the files"`.

## Minor

### m1. Dark theme: due-date colors are not changed for dark
- WCAG: 1.4.3 Contrast (Minimum)
- Where: css:767-768
- What: `.soon` #9a6a00 on #1a1f26 = 3.50:1. `.late` #c62828 on #1a1f26 = 2.95:1. The text is .72rem to .78rem.
- Fix: Add dark overrides, for example `--warn` #e3b341 (8.51:1) and `--err` #ff7b72 (6.57:1).
- Status: Fixed. Dark overrides: soon #e3b341 (8.51 on #1a1f26), late #ff7b72 (6.57).

### m2. Light theme: some text is just below 4.5:1
- WCAG: 1.4.3 Contrast (Minimum)
- Where: css:879 (suggestion text, muted at 75% = 3.79:1); css:346 with 154 (new-file green #1a7f37 on the current-row color #e8eef9 = 4.36:1); css:918 (queued message at 60% = 4.33:1)
- Fix: Remove the opacity on `.ghost-hint` and `.queued-msg`, or use a darker color. Use a darker green on the current row.
- Status: Fixed. Suggestion opacity .75 to .85 (4.74 light, 6.34 dark). Queued message .6 to .65 (5.02 light, 6.46 dark). New file on the current or hover row: #197c36 (4.53 on #e8eef9). Visible change: slightly darker text.

### m3. Each tree row is a separate Tab stop
- WCAG: 2.4.3 Focus Order (efficiency); 2.4.1 is met by F6
- Where: App:1129, 1142
- What: A project with many files needs many Tab presses to go past the tree. F6 helps, but a user must know it.
- Fix: Use a roving tabIndex: one row has `tabIndex=0`, the others `-1`.
- Status: Fixed. Roving tabindex: one row is in the Tab order (the last focused row, else the selected file, else the first row).

### m4. Side panel resize is mouse only; tree separator has no value
- WCAG: 2.1.1 Keyboard, 4.1.2 Name, Role, Value
- Where: App:1555 (side panel), App:1158 (tree separator)
- What: The side panel edge has no role, no tabIndex, and no keys. The tree separator is focusable and works with arrows, but has no `aria-valuenow`, `aria-valuemin`, or `aria-valuemax`.
- Fix: Copy the tree separator to the side panel. Add the value attributes to both.
- Status: Fixed. The side panel edge is a focusable `separator` with Left and Right keys. Both separators have `aria-valuenow`, `aria-valuemin`, `aria-valuemax` (pixels).

### m5. Tab lists are not complete
- WCAG: 4.1.2 Name, Role, Value
- Where: App:1556-1568 (side tabs), 1718-1719 (Excel sheets), 3756-3759 (Diagnostics)
- What: No `tabpanel`, no `aria-controls`, no arrow-key movement. In the side panel, the close button is inside the `tablist`, and its name is only "Close" (not which file).
- Fix: Add `role="tabpanel"` with `aria-labelledby`, roving tabIndex with Left/Right. Move close buttons out of the tablist role or name them "Close index.html".
- Status: Fixed. Side tabs, Excel sheets, and Diagnostics: `tabpanel` with `aria-labelledby`, `aria-controls`, roving tabindex, Left, Right, Home, End (`tabKeys`). Close buttons are named "Close <file>". They stay in the tab list, so they stay in the Tab order.

### m6. History type filter: radio group without arrow keys
- WCAG: 2.1.1 Keyboard (expected pattern), 4.1.2
- Where: App:2283-2287
- What: `role="radiogroup"` with `role="radio"` buttons, but each is a Tab stop and Left/Right do nothing.
- Fix: Add roving tabIndex and arrow keys, or use plain toggle buttons with `aria-pressed`.
- Status: Fixed. Roving tabindex and arrow keys in the radio group.

### m7. Escape works only from the text field in two dialogs
- WCAG: 2.1.1 Keyboard
- Where: App:1226 (Commit), 1262 (New file)
- What: Escape closes the dialog only when focus is in the input. On the Cancel or Create button, Escape does nothing.
- Fix: Put the Escape handler on the overlay, as the other dialogs do.
- Status: Fixed. Escape comes from `useModal` for any focus in the dialog.

### m8. Code editor: Tab indents, focus ring removed, exit key not told
- WCAG: 2.1.2 No Keyboard Trap (user must be told the exit method), 2.4.7 Focus Visible
- Where: src/editor.tsx:125 (`indentWithTab`), 130 (aria-label); css:1068
- What: Tab and Shift+Tab indent. I am not certain of the exit keys in @codemirror/view 6.43.15; recent CodeMirror versions document Escape then Tab, and a tab-focus-mode toggle. Verify this in the current CodeMirror docs. F6 (View > Next Area) also moves focus out, if the menu accelerator fires while the editor has focus. The app does not tell the user any of these. The editor focus outline is removed.
- Fix: Add an `aria-describedby` hint ("Tab indents. Press Escape, then Tab, to leave the editor. F6 moves to the next area."). Keep a visible focus ring on `.cm-editor.cm-focused`.
- Status: Fixed. Checked in @codemirror/view 6.43.15 (dist/index.js): Escape sets tab-focus mode for 2 seconds, so Escape then Tab leaves the editor. The editor has `aria-describedby` with "Tab indents. To leave the editor, press Escape, then Tab. F6 moves to the next area." The focused editor has a `--focus` outline. Whether F6 fires in the editor is still manual test 8.

### m9. Editor status bar is a noisy live region
- WCAG: 4.1.3 Status Messages (noise)
- Where: src/editor.tsx:222-228
- What: Autosave runs 1 second after each pause. Each cycle changes the text "Edited", "Saving...", "Saved" inside `aria-live="polite"`, so a screen reader user hears it while typing.
- Fix: Announce only errors, conflicts, and the lock. Keep "Saved" visible but outside the live region, or announce it at most once per minute.
- Status: Fixed. The editor bar is not a live region. Errors and conflicts are `role="alert"`. The lock is said in the live region only when the editor has the focus.

### m10. Tooltips show on hover only; some info is only in `title`
- WCAG: 1.4.13 Content on Hover or Focus, 2.1.1 Keyboard
- Where: css:706-707 (`[data-tip]:hover::after`); App:1468, 2137, 3641-3642 (titles on buttons that are disabled)
- What: The `data-tip` tooltip shows on `:hover` only, not on `:focus-visible`. Disabled buttons cannot get focus, so "Wait until the agent is done" and "Nothing to undo yet" are mouse-only.
- Fix: Add `[data-tip]:focus-visible::after`. Put the reason for a disabled state in visible text or use `aria-disabled` so the button stays focusable.
- Status: Fixed. `[data-tip]` tooltips show on `:focus-visible`. Conversation, Session, and Undo use `aria-disabled` (not `disabled`) while busy, so they keep the focus and a screen reader says the reason (title). The advising and class task buttons (and "All classes") use `aria-disabled` while busy, and `aria-describedby` points to a visible note at the top of the panel ("Wait until the agent is done.", `BusyNote`) (card-28).

### m11. Dropdown menus close when the pointer leaves them
- WCAG: related to 1.4.13 (best practice for magnifier users)
- Where: App:1472, 2141, 2663, 2941, 2609, 2843
- What: `onMouseLeave` closes the menu. A screen magnifier user who moves the pointer to read loses the menu.
- Fix: Close on click outside, Escape, and blur only.
- Status: Fixed. Menus do not close on mouse leave. They close on a click outside (blur), Escape, and Tab out (useMenuKeys). The Mode and Model menus (not used now) got useMenuKeys too. Visible change: behavior for mouse users. Confirm.

### m12. Agent menu radio groups have no group label
- WCAG: 1.3.1 Info and Relationships
- Where: App:2668-2695
- What: "Permissions" and "Model" are `div.menu-head` text. The radio inputs are not in a `fieldset` or `role="radiogroup"` with a name.
- Fix: Wrap each group in `role="radiogroup"` with `aria-labelledby` on the head.
- Status: Fixed. Permissions and Model are `radiogroup`s and Options is a `group`, each with `aria-labelledby` on its head.

### m13. Main window has no heading structure; landmarks have no names
- WCAG: 1.3.1 Info and Relationships, 2.4.6 Headings and Labels
- Where: App:781-784 (app name is `strong`), 1157, 1554, 1948, 2048 (`aside` with no name), 3616 (`footer` = contentinfo), 2429 (`nav` with no name)
- Fix: Use `h1` for the app name (or a visually hidden h1 with the chat name). Add `aria-label` to each `aside` and `nav` ("Files", "Side panel", "Advising tasks"). Use `div` or `section aria-label="Message box"` for the composer.
- Status: Fixed. The app name is an `h1` (same look). Names on the asides ("Files", "Side panel", "Advising tasks", "Classes"), the places `nav`, and the chat `main`. The message box is a `section` named "Message box" (was `footer`).

### m14. Chat area has no visible focus
- WCAG: 2.4.7 Focus Visible
- Where: css:588
- What: F6 moves focus to `main.chat`, but `outline: none` hides it and no `:focus-visible` style replaces it (the diff and files panes have one at css:589).
- Fix: Add `main.chat:focus-visible { box-shadow: inset 0 0 0 2px <ring color>; }`.
- Status: Fixed. `main.chat:focus-visible` has a `--focus` outline.

### m15. Animations ignore reduced motion; endless spinners
- WCAG: 2.2.2 Pause, Stop, Hide (2.3.3 is AAA)
- Where: css:403 (Stop spinner), 234 (loading pulse), 903-905 (dots, only these respect `prefers-reduced-motion`), 711 (recent strip), 1042 (tree flash), 1048, 1096
- What: The spinner and the "Thinking..." dots run for the full agent turn, often more than 5 seconds, next to other content. Only `.dots` checks `prefers-reduced-motion`.
- Fix: Add one `@media (prefers-reduced-motion: reduce)` block that stops the spinner, pulse, flash, and transitions.
- Status: Fixed. One `prefers-reduced-motion` block stops the spinner, the loading pulse, the tree flash, the sign-in animation (the check shows at once), and the transitions.

### m16. Widget answers and quiz results
- WCAG: 1.4.1 Use of Color, 1.3.1, 4.1.2
- Where: src/widgets.tsx:73 (picked choice only by `primary` color), 159-171 (quiz radios with no fieldset or legend), 168-169 (right/wrong only as glyphs and color), 61 (widget title is a `div`), 245 (iframe `title` can be empty)
- Fix: Add `aria-pressed` and a text "(your answer)" to the picked choice. Wrap each quiz question in `fieldset`/`legend`. Add visually hidden "Correct" and "Wrong". Make the title a heading. Default the iframe title to "Widget".
- Status: Fixed. The picked choice has `aria-pressed` and hidden "(your answer)". Each quiz question is a `fieldset` with a `legend` (same look). Hidden "Correct answer" and "Your answer, wrong". The widget title is an `h3`. The iframe title defaults to "Widget".

### m17. Diagnostics rows mark problems by color only
- WCAG: 1.4.1 Use of Color
- Where: App:3767, 3790; css:1148-1149
- Fix: Add a text column or prefix ("Error", "Slow").
- Status: Fixed. A text prefix in the result cell: "Error:" and "Check:" (requests), "Error:" and "Slow:" (network). Visible change (Diagnostics window).

### m18. Button inside `summary` in the audit card
- WCAG: 4.1.2 Name, Role, Value
- Where: App:3123-3130
- What: A "Fix" button is inside `summary`, which is itself interactive. Screen readers handle nested controls badly.
- Fix: Move the Fix button out of the `summary`.
- Status: Fixed. The Fix button is next to the `summary`, not in it, named "Fix <file>". Visible change: it sits beside the row, not in it.

### m19. Some actions are drag-only or right-click-only
- WCAG: 2.1.1 Keyboard
- Where: App:967-992 and 1144 (move a file to a folder by drag), 1185 (import from Finder by drop), 3025-3031 (remove selected text from the chat by right click)
- What: There is no keyboard way to move a file to another folder or to remove a selected text. The student can ask the agent, but the UI has no keyboard path.
- Fix: Add "Move to..." in the tree menu, and a keyboard command for "Remove selected text".
- Status: Fixed. Shift+F10 and the Menu key open the chat selection menu (Copy, Remove). The tree menu has "Move to..." (card-28): a native folder dialog (main.ts `pick-move-folder`) that starts in the folder of the item. A folder outside the project gives an error. The move uses the same code as drag and drop (`moveItem`), so the agent gets a note.

### m20. Excel view: cell selection by click only; scroll region has no name
- WCAG: 2.1.1 Keyboard, 4.1.2
- Where: App:1723, 1735
- Fix: Give `.xl-scroll` `role="region"` and `aria-label` with the sheet name. Cell selection only shows a note, so keyboard support is optional.
- Status: Fixed. `.xl-scroll` is a `tabpanel` (several sheets) or a `region` named "Sheet <name>". Cell selection stays mouse only (it only shows a note).

### m21. Icon buttons have names that do not say what they act on
- WCAG: 2.4.6 Headings and Labels
- Where: App:1493, 1496 ("Rename", "Delete" for each conversation), 2298 ("Delete" in History), 1568 ("Close" on each tab)
- Fix: Add the item name, for example `aria-label={"Delete " + title}`.
- Status: Fixed. Rename, Delete, Open in a new window, and Close have the item name in `aria-label`.

### m22. Status changes outside the chat are not announced
- WCAG: 4.1.3 Status Messages
- Where: App:789 (header status chips), 2786-2795 (signed-in screen), 3452 (feedback "Report sent")
- Fix: Put these in `role="status"`.
- Status: Fixed. Header status chips are in `role="status"`. Sign-in success and "Report sent" are said in the live region (the live region is in main.tsx, so it is there on all screens).

### m23. Very small text
- WCAG: no AA failure (readability note)
- Where: css:366 (file card preview .55rem = 8.8 px), 1090 (.65rem), 673 and 800 (.65rem to .7rem)
- Fix: Keep labels at .75rem or more. The file card preview is a thumbnail; mark it `aria-hidden` if it is only decoration.
- Status: Fixed. The file card preview text is `aria-hidden` (a thumbnail). The .65rem, .7rem, and .72rem labels (badges, menu heads, key hints, tooltips) are .75rem (card-28).

## Things that pass in the code (no finding)

- `html lang="en"`; window title is "CatChat Desktop - <folder>" (main.ts:1729).
- Icon SVGs and the logo next to text use `aria-hidden` or `alt=""`. File icons are hidden, and the file name is in the text.
- Icon-only buttons in the tree header, web pane, file cards, conversation rows, and remove buttons have `aria-label`.
- Dropdown menus: focus moves into the menu, Up/Down move, Escape closes and puts focus back on the opener (App:1404-1435).
- F6 and Shift+F6 move between areas (main.ts:1616-1617, App:263).
- Zoom In, Zoom Out, and Actual Size are in the View menu (main.ts:1619). Font sizes are in rem/em except `body` (15px); Electron zoom scales px too.
- Native confirm dialogs (trash, remove, roll back) use `dialog.showMessageBox`, which the OS makes accessible.
- Fixed `Dots` are `aria-hidden`; the progress bar for GitHub clone has `role="progressbar"` with values.
- No time limits found in the renderer. The sign-in success screen moves on after 1.8 s, which is not a limit on user input.
- Electron 44 means scrollable `pre` blocks get keyboard focus by default (Chromium keyboard-focusable scrollers).

## Needs a manual test

1. Real screen reader output (VoiceOver on macOS, NVDA and Narrator on Windows) for the chat, the tree, the menus, and the dialogs.
2. Whether `aria-modal="true"` hides the page behind the dialog in this Electron version, and where Tab goes.
3. Default placeholder color. styles.css sets no `::placeholder` color. If Chromium uses #757575, light = 4.61:1 (pass). If it uses darkgray #a9a9a9, light = 2.35:1 (fail). Measure in light and dark.
4. Chromium default focus ring on `.btn` gradient backgrounds and on `.btn.primary` gold.
5. Reflow at 200% and 400% zoom in a 1000 x 760 window and at the 520 px minimum width (see M21).
6. Zoom keys: Cmd/Ctrl+"=" (no Shift) and Ctrl+Plus on Windows US and non-US keyboards. Zoom in the web preview `webview`.
7. Windows forced-colors (High Contrast) mode. Several focus indicators are `box-shadow` only (css:261, 430, 444, 589), and forced-colors mode removes box shadows.
8. CodeMirror exit keys (Escape then Tab, tab-focus-mode toggle) in @codemirror/view 6.43.15, and whether F6 fires while the editor has focus.
9. Shift+F10 and the Context Menu key on a tree row on Windows; where the native menu opens.
10. Chart.js widget output with a screen reader.
11. The `webview` web preview and the sandboxed `iframe` widget: whether a screen reader can go in and come back out.
12. App menu accelerators (F6, Cmd+.) while focus is in the `webview`.
13. SSO sign-in: whether the main process has a timeout while the student signs in in the browser (not visible in the renderer code).
14. Speech recognition (Voice Control, Dragon): names that differ from visible text, for example the account button and the agent menu button.
