# CatChat Desktop: Release Build

This procedure makes the installers of CatChat Desktop:

- macOS: `CatChat Desktop-<version>-<arch>.dmg`, and a `.zip` for later automatic updates.
- Windows: `CatChat Desktop Setup <version>.exe` (NSIS, per-user install, no admin rights).

Each installer must be built on its own operating system. The app contains the CatChat CLI and a git program (dugite), and that git program is for one operating system and one processor type.

The builds are not signed. On a Mac with no certificate, the build gives the app an ad hoc signature, so it runs on Apple silicon. See "Signing" below.

## 1. Set the Version

1. On a Mac, check out the `catchat` branch.
2. Set `version` in `desktop/package.json`. The installer file names use this version.
3. If the CLI changed, also set `version` in the root `package.json`.
4. Add an entry to `CHANGELOG.md`.
5. Commit the change. Use this message: `CatChat Desktop <version>`.

## 2. Build on a Mac

Requirements: macOS, Node.js 24 or later, and git.

1. In the repository root, run `npm install`.
2. In `desktop/`, run `npm install`.
3. In `desktop/`, run `npm run dist:mac`. The script (`desktop/build.ts`) checks the types, builds the renderer, copies the CLI package, and runs electron-builder.
4. The files are in `desktop/release/`.

The build uses the processor type of the Mac. An Apple silicon Mac makes an `arm64` build. An Intel Mac needs an `x64` build. For an `x64` build, build on an Intel Mac. A build for both types on one Mac is not tested.

## 3. Build on Windows

Requirements:

- Windows 10 or 11, x64.
- Node.js 24 or later, from https://nodejs.org (the LTS installer).
- Git for Windows, from https://git-scm.com, to get the source.

Steps:

1. Open PowerShell.
2. Clone the repository and check out the `catchat` branch, at the same commit as the Mac build.
3. In the repository root, run `npm install`.
4. Make sure that the git program is present: `Test-Path node_modules\dugite\git\cmd\git.exe` must print `True`.
   If it prints `False`, npm did not run the install script of dugite. Run `npm rebuild dugite`, then do this check again.
   If it still prints `False`, run `node node_modules\dugite\script\download-git.js`.
5. In `desktop\`, run `npm install`.
6. In `desktop\`, run `npm run dist:win`.
7. The file is `desktop\release\CatChat Desktop Setup <version>.exe`.

If the path of the repository is long, the build can fail with a path error. Clone to a short path, for example `C:\src\catchat`.

## 4. Test Each Installer

Do these steps on a computer that does not have the source code, if possible.

1. Install the app.
   - macOS: open the DMG and drag the app to Applications. The app is not signed: right-click the app, then click Open.
   - Windows: run the `.exe`. SmartScreen shows a warning: click "More info", then "Run anyway".
2. Start the app. The sign-in screen must show.
3. Sign in with a NetID.
4. Open a project folder and send one message. The agent must answer.
5. Ask the agent to run `git status` in the project. The command must run.
6. Open Help > Send Feedback. The form must open with a screenshot preview. Do not send it.
7. Quit the app. Start it again. The last project must open.

If a step fails, do not publish the installer. Record the step and the error.

## 5. Publish

There is no release host yet. See src/md/plans/desktop-update.md.

1. Put the installers in the agreed place.
2. Record the version, the commit, and the date in `CHANGELOG.md`.

## Signing

Without signing:

- macOS blocks the app until the user right-clicks the app and clicks Open.
- Windows SmartScreen shows a warning.
- Automatic updates cannot work.

To sign, set the variables in the comment at the top of `desktop/build.ts` before the build. MSU must supply an Apple Developer ID certificate and a Windows signing method. See src/md/plans/desktop-update.md.
