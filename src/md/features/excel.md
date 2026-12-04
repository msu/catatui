# Feature: Excel Files

The `excel_read` and `excel_write` tools read and write `.xlsx` files. The code is in `src/catchat/excel.ts`.

## Decisions

- Many students (for example business students) do not have Python. Without these tools, the model uses Python and openpyxl to write Excel files, and this fails.
- The tools use exceljs, a Node library. Node is already in the CatChat CLI install, so the student installs nothing more.
- `excel_read` returns each sheet as tab-separated rows, with the row number first. The model can then name cells (A1, B2). A formula shows as `=FORMULA -> last result`. The `sheet` parameter reads one sheet. The limit is 500 rows per sheet and 20,000 characters.
- `excel_write` writes a full workbook: sheets of rows of values. A string that starts with `=` is a formula. The first row is bold and frozen by default (`header`). The column width comes from the longest value (8 to 50 characters). A sheet name has at most 31 characters.
- Models often send numbers as strings (`"1.50"`). Excel keeps a string as text, and SUM skips text. So `excel_write` makes a number from a string that is a number. A string with a leading zero (a zip code, `007`) stays text.
- `excel_write` sets "full calculation on load", because exceljs does not calculate formulas. Excel calculates them when the student opens the file.
- `excel_write` is a file change. `CHANGE_TOOLS` in `config.ts` has it, so the sandbox, the ask prompt, plan mode, the `ta` option, and `/undo` treat it like `write`. `excel_read` is in `READ_TOOLS`.
- `/undo` keeps file copies as bytes, so it can put back `.xlsx` files.
- Each tool has `promptGuidelines` that tell the model to use it and not Python.

## Subtleties

- `excel_write` replaces the file. Formatting, charts, and pivot tables in the old file are lost. The tool description tells the model this.
- After `excel_write`, `excel_read` shows formulas with no result, because no program calculated them yet.
- exceljs 4.4.0 brings 9 moderate `npm audit` findings (uuid, minimatch, from archiver). CatChat CLI does not give student input to the affected functions.

## Grid view in the desktop app

- "View" on an `.xlsx` file opens a grid in the side panel (`ExcelGrid` in `desktop/src/App.tsx`). It has sheet tabs, column letters, and row numbers, and the headers stay in place when the grid scrolls.
- main.ts reads the workbook with `excelGrid` (`excel.ts`): the shown value, the formula, number (right aligned), and bold for each cell. At most 500 rows and 52 columns for each sheet.
- Like Excel, the grid shows empty cells after the data: at least 12 columns and 40 rows. So an empty sheet shows empty cells.
- The grid reads the file again after each tool, so it shows the changes of `excel_write`.
- exceljs does not calculate formulas. A formula with no saved result (for example from `excel_write`) shows the formula in gray, with a note. Excel calculates it when the student opens the file.
