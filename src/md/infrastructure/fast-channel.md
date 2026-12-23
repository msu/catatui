# CatChat Desktop fast channel

Hidden command-line installers for CatChat Desktop from GitHub, next to the signed UIT app. Testers get new versions sooner. The site does not link to them (the human, 2026-12-17). This is the catai installer for CatChat ([catai-install.md](catai-install.md)).

    irm https://catatui.cs.montana.edu/desktop/install.ps1 | iex              # Windows
    curl -fsSL https://catatui.cs.montana.edu/desktop/install.sh | sh        # macOS
    curl -fsSL https://catatui.cs.montana.edu/desktop/install-linux.sh | sh  # Linux

The scripts are `docs/desktop/install.ps1`, `docs/desktop/install.sh`, and `docs/desktop/install-linux.sh`. GitHub Pages publishes them from `master` `/docs`.

## Steps

1. Install a private Node.js 24 LTS in `~/.catchat-desktop/node` (SHA-256 check against nodejs.org). The same steps as `docs/install.sh`.
2. Download the repository tarball of the pinned commit. `npm install --global` it into `~/.catchat-desktop/npm`: the `catchat-cli` package, with git from dugite.
3. Take `desktop/` from the same tarball into `~/.catchat-desktop/desktop`. `npm install`, then download Electron with the checksum from the Electron package, then `npm run build`.
4. The CLI installs into `npm.new` and the app builds in `desktop.new`. Write `desktop.new/root.json`: `{ "root": <the catchat-cli package>, "channel": "fast", "commit": <the pinned commit> }`. main.ts loads `bin/catchat.js`, `src/catchat`, and `node_modules` from `root`.
5. Swap: move `npm` and `desktop` to `.old`, move the new folders in place, then delete the `.old` folders. If a step before the swap fails, the old version stays and works. The next run deletes the left `.new` folders.
6. Start the app:
   - macOS: the command `~/.catchat-desktop/bin/catchat-desktop [folder]`, and a PATH line in the shell profile.
   - Linux: the same command, and a menu item `~/.local/share/applications/catchat-desktop.desktop`.
   - Windows: a Start menu item "CatChat Desktop (fast)".

## The update button (card-40)

- `docs/desktop/version.json`: `{ "commit": <the pinned commit>, "date": <the release date> }`. The app compares `commit` with `commit` in its `root.json`. Each release changes the 3 scripts and version.json together.
- The installer bundles the matching script from the pinned source in `desktop/fast-installers/`. Desktop hands the local script the published `CATCHAT_DESKTOP_COMMIT` and `CATCHAT_DESKTOP_RELAUNCH=1`. The script waits for Desktop to quit, stages the build, then restarts the app after a successful swap. Help → **Show Update Logs** opens the installation logs. Installations without the bundled helper open the installer instructions in the browser.
- On Windows an update started in Desktop waits for the fast-channel processes to release their files. The manual installer can close the fast-channel processes.

## Decisions

- The app files are in `~/.catchat-desktop`, not in `~/.catchat`. On macOS, the agent sandbox (`bin/catchat.sb`) lets the agent write all of `~/.catchat`. The app files have the CLI code and the sandbox profile, so the agent must not write them. The UIT app and the old catai also keep the app outside `~/.catchat` (the boss, 2026-12-17). Do not widen `catchat.sb` for this.
- The fast channel and the UIT app use the same data folder (`~/.catchat`: the sign-in, the settings, the chats). They are separate from catatui and catai (`~/.catatui`).
- Pin one commit (`COMMIT`, `$Commit`) for the CLI and the app, so a push does not change the installs. To release, change the commit in the three scripts and in `docs/desktop/version.json` together. The commit must be on GitHub. A script cannot pin its own commit, so pin the commit before the release commit.
- The scripts do not use the catatui installer (`docs/install.sh`): it installs the `catatui` package name from `fall-2026`. On `master` the package is `catchat-cli`.
- No code signing, the same as catai. Downloads by `curl` and `Invoke-WebRequest` do not get the internet download mark.

## Subtleties

- The script needs downloads from nodejs.org, codeload.github.com, and github.com (Electron and dugite releases). It does not use catatui.cs.montana.edu after the start.
- `CATCHAT_REPO` sets a different tarball, and `CATCHAT_DESKTOP_APP` a different install folder. They are for tests.
- The install is about 1.3 GB (Electron, electron-builder, the Vite packages, and the npm cache).
- Windows: the script stops only the programs from `~\.catchat-desktop` before the update. The UIT app keeps running.
- macOS: tested end to end on 2026-12-17 with a temp HOME: the CLI starts (`--version`), dugite git, the build, root.json, and the PATH line. An update with a build that fails keeps the old version; the next good update replaces it. Electron was not started (no window in the test), so the relaunch is not tested.
- Linux and Windows: not tested. PowerShell was not available to check the syntax of `install.ps1`. `sh -n` checked `install-linux.sh`.
- `catchat --update` in the fast channel shows the fast-channel install command (`updateCommand` in bin/update.js), because that installer updates the CLI and the app together.
