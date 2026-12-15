# Plan: Check for Updates and Update (CatChat Desktop)

The current approach is the [custom Desktop updater](desktop-updater.md). The options and phases below document the earlier proposal.

Status: partly done (2026-12-03). Built: Step 3 (electron-builder, unsigned macOS dmg and zip, Windows NSIS, the CLI in `resources/cli` outside asar) and Step 6 (src/md/infrastructure/desktop-release.md).
Not built: Phase A (`latest.json`, Help > Check for Updates...), signing, notarization, electron-updater, a Linux package, and a release host.

## How the App Is Installed Now

See src/md/infrastructure/catai-install.md and distribution.md.

- docs/catai/install.sh (macOS), install.ps1 (Windows), install-linux.sh run the CLI installer first:
  private Node.js, the catatui package, and git from dugite.
- Then they download the GitHub tarball of one pinned commit, keep `desktop/`, run `npm install` and
  `npm run build` on the student's computer, and get Electron from GitHub releases with a checksum.
- root.json points the app at the installed CLI package. main.js starts the CLI with Electron's own Node
  (`spawn(process.execPath, ...)` with `ELECTRON_RUN_AS_NODE=1`).
- No code signing. curl and Invoke-WebRequest do not add the download mark, so Gatekeeper and SmartScreen do not check it.
- Update today: run the same install command again (quit the app first). `catatui --update` reads
  `package.json` from raw.githubusercontent.com (bin/update.js).
- Constraint for the new project: no GitHub hosting. Assume an MSU web server or object storage for static files.

## Options

### update.electronjs.org

- Needs a public GitHub repository and GitHub Releases. Does not fit.
  Source: https://www.electronjs.org/docs/latest/tutorial/updates

### Electron built-in autoUpdater (Squirrel)

- macOS: Squirrel.Mac. "Your application must be signed for automatic updates on macOS."
- Windows: Squirrel.Windows (installer from electron-winstaller or Electron Forge), or MSIX.
- Linux: no built-in support.
  Source: https://www.electronjs.org/docs/latest/api/auto-updater
- Static host works: Squirrel.Mac reads a `releases.json` (the page also writes `RELEASES.json`; check the case).
  Squirrel.Windows reads the `RELEASES` file and the `.nupkg` files.
  Source: https://www.electronjs.org/docs/latest/tutorial/updates

### electron-builder and electron-updater, "generic" provider (recommended)

- Auto-update targets: macOS DMG (with the `zip` target), Windows NSIS, Linux AppImage, DEB, RPM, Pacman.
  "Squirrel.Windows is not supported."
- Generic provider: any HTTPS static server. You upload the files and `latest.yml` / `latest-mac.yml` yourself.
- macOS: "macOS application must be signed in order for auto updating to work."
- Windows NSIS: the updater checks the Authenticode signature of the new installer against `publisherName`.
- Differential download with `.blockmap` files (NSIS and macOS zip).
- Staged rollout: add `stagingPercentage` to `latest.yml` by hand.
  Source: https://www.electron.build/docs/features/auto-update
- Signing config: `CSC_LINK`, `CSC_KEY_PASSWORD`; notarization with `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`,
  `APPLE_TEAM_ID`; Windows `win.sign` type `azure` with `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`.
  Source: https://www.electron.build/docs/features/code-signing
- One tool does the package, the installers, the feed files, and the client. Linux gets AppImage updates too.

### Windows: NSIS or MSIX

- NSIS: one .exe, per-user install with no admin (electron-builder default, not verified for v26), electron-updater support.
- MSIX: Electron autoUpdater supports it ("If your app is running as an MSIX package"). MSIX must be signed
  to install, and campus PCs can block sideload. Not verified for MSU lab PCs.
- Recommend NSIS.

### macOS signing and notarization

- Apple Developer Program: 99 USD per year. Organization enrollment needs a legal entity, a D-U-N-S number
  (not for government entities), and a person with legal authority. Accredited schools can ask for a fee waiver.
  Source: https://developer.apple.com/programs/enroll/
- Squirrel.Mac requires a signed app. Notarization is the Apple check after signing.
  Source: https://www.electronjs.org/docs/latest/tutorial/code-signing
- The bundled CLI and git (dugite) binaries must be signed too, inside the app. Hardened runtime can need
  entitlements for `ELECTRON_RUN_AS_NODE` and JIT. Not verified. Test notarization early.

### Windows signing and SmartScreen

- The Electron page says Azure Artifact Signing (was Trusted Signing) is the cheapest option and removes
  SmartScreen warnings. It also says OV certificates no longer help since June 2023, and that EV keys need
  a hardware module. I am not certain these claims are current. Verify with Microsoft.
  Source: https://www.electronjs.org/docs/latest/tutorial/code-signing
- Artifact Signing FAQ: a paid Azure subscription is necessary (not free, trial, or sponsored). It does not
  issue EV certificates. "SmartScreen reputation builds up automatically" by download history.
  Source: https://learn.microsoft.com/en-us/azure/artifact-signing/faq
- Price: approximately 9.99 USD per month (Basic). Not verified: from a search result, not from a fetched page.

### Fallback with no signing: notice only

- The app fetches `https://<msu-host>/catchat/desktop/latest.json` at start and from Help > Check for Updates...
- If the version is newer, it shows one notice: the version, the notes, and the install command (or a link).
- An unsigned DMG or EXE from a browser gets the download mark, so Gatekeeper blocks it and SmartScreen warns.
  So, while unsigned, the notice shows the current install command (curl or irm), not a download link.
- This needs only a static JSON file. It works with the build-from-source install of today.

## Notes: the CLI Inside the App

- Today the app uses the CLI package from root.json. A packaged app must carry the CLI, pi, jiti, and dugite.
- Put them in `extraResources` (outside asar), because jiti loads .ts files and dugite runs a git binary.
  Not verified that asar breaks jiti. Test it.
- Keep `ELECTRON_RUN_AS_NODE`. Do not turn off the RunAsNode fuse, or the CLI child cannot start.
- One update then updates the app and the CLI together. The pinned commit goes away.
- The terminal `catatui` command can become a small script that runs the app binary with `ELECTRON_RUN_AS_NODE=1`.
  Then the CLI needs no private Node.js. Not verified on Windows.

## Recommended Design

Two phases.

Phase A (now, no signing):

1. Publish `latest.json` ({ version, notes, date, mac, win, linux commands }) on the MSU static host.
2. Add Help > Check for Updates... and a quiet check at start (once per day, 5 s timeout).
3. If newer, show one notice with the version and a "Copy install command" button. Nothing downloads.
4. Move `bin/update.js` to read the same file, not raw.githubusercontent.com.

Phase B (after MSU provides certificates):

1. Package with electron-builder: macOS dmg + zip (signed, notarized), Windows NSIS (signed), Linux AppImage.
2. Bundle the CLI in `extraResources`. Keep the CLI and app versions the same.
3. electron-updater with `provider: generic`, `url: https://<msu-host>/catchat/desktop/`.
4. Flow: check at start and on demand, download in the background, then a notice "Restart to update".
   The student clicks it, and the app calls `quitAndInstall()`. No forced restart during a chat.
5. Release: build on CI (a Mac for macOS), upload the installers, blockmaps, and `latest*.yml` to the host.
   Upload the yml files last, so clients never see a feed before the files exist.
6. Use `stagingPercentage` for the first releases of a semester.
7. Keep the Phase A JSON for old installs, so they see "Install the new app" once.

## What MSU Must Provide

- An Apple Developer Program membership for MSU (organization), or a fee waiver. A Developer ID Application certificate.
- Windows signing: an Azure Artifact Signing account (paid Azure subscription, MSU identity validation),
  or an EV certificate on a hardware or cloud HSM.
- A static HTTPS host under an MSU domain (for example catatui.cs.montana.edu), with write access from CI.
  It must send correct `Content-Length` and support range requests for blockmap downloads (not verified as a must).
- A macOS build machine (CI or a staff Mac) for signing and notarization.

## Steps

1. Add `latest.json` and the Phase A check (main.js, Help menu, notice). Point bin/update.js at it.
2. Ask MSU for the Apple membership, the Windows signing account, and the static host.
3. Add electron-builder config. Build unsigned packages first. Test the bundled CLI and git.
4. Add signing and notarization. Test the first signed macOS build on a clean Mac.
5. Add electron-updater with the generic provider. Test an update from version N to N+1 on each OS.
6. Write src/md/infrastructure/desktop-release.md with the release steps.
