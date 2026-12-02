# CatChat Desktop

The CatChat Desktop app. See [../src/md/features/desktop.md](../src/md/features/desktop.md).

## Run

```
cd desktop
npm install
npm run dev -- /path/to/project
```

If you do not give a project folder, the app asks for one.

## Build the app

Build on the same system as the target. The CLI package has a git program for one system (dugite).

1. Run `npm install` in the repository root.
2. Run `npm install` in `desktop/`.
3. On a Mac, run `npm run dist:mac`. On Windows, run `npm run dist:win`.

The files are in `desktop/release/`:

- macOS: `CatChat Desktop-<version>-<arch>.dmg` and a `.zip` (the zip is for updates).
- Windows: `CatChat Desktop Setup <version>.exe` (NSIS).

`build.mjs` builds the renderer, copies the CLI package to `.build/cli`, and runs electron-builder (the `build` key in
`package.json`). `after-pack.cjs` copies the CLI package into the app as `resources/cli`.

Signing: without a certificate, the app is not signed. On other computers, macOS blocks the app (right-click, then Open)
and Windows SmartScreen shows a warning. For the signing variables, see the comment at the top of `build.mjs`.
