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
4. Write `desktop/root.json`: `{ "root": <the catchat-cli package>, "channel": "fast", "commit": <the pinned commit> }`. main.ts loads `bin/catchat.js`, `src/catchat`, and `node_modules` from `root`.
5. Start the app:
   - macOS: the command `~/.catchat-desktop/bin/catchat-desktop [folder]`, and a PATH line in the shell profile.
   - Linux: the same command, and a menu item `~/.local/share/applications/catchat-desktop.desktop`.
   - Windows: a Start menu item "CatChat Desktop (fast)".

## Decisions

- The app files are in `~/.catchat-desktop`, not in `~/.catchat`. On macOS, the agent sandbox (`bin/catchat.sb`) lets the agent write all of `~/.catchat`. The app files have the CLI code and the sandbox profile, so the agent must not write them. The UIT app and the old catai also keep the app outside `~/.catchat` (the boss, 2026-12-17). Do not widen `catchat.sb` for this.
- The fast channel and the UIT app use the same data folder (`~/.catchat`: the sign-in, the settings, the chats). They are separate from catatui and catai (`~/.catatui`).
- Pin one commit (`COMMIT`, `$Commit`) for the CLI and the app, so a push does not change the installs. To release, change the commit in the 3 scripts. The commit must be on GitHub. A script cannot pin its own commit, so pin the commit before the release commit.
- The scripts do not use the catatui installer (`docs/install.sh`): it installs the `catatui` package name from `fall-2026`. On `master` the package is `catchat-cli`.
- No code signing, the same as catai. Downloads by `curl` and `Invoke-WebRequest` do not get the internet download mark.
- No in-app update. The update menu (`desktop/update-config.ts`) is off while `UPDATE_FEED_URL` is empty. An update button for the fast channel is a separate decision.

## Subtleties

- The script needs downloads from nodejs.org, codeload.github.com, and github.com (Electron and dugite releases). It does not use catatui.cs.montana.edu after the start.
- `CATCHAT_REPO` sets a different tarball, and `CATCHAT_DESKTOP_APP` a different install folder. They are for tests.
- The install is about 1.3 GB (Electron, electron-builder, the Vite packages, and the npm cache).
- Windows: the script stops only the programs from `~\.catchat-desktop` before the update. The UIT app keeps running.
- macOS: tested end to end on 2026-12-17 with a temp HOME: the CLI starts (`--version`), dugite git, the build, root.json, and the PATH line. Electron was not started (no window in the test).
- Linux and Windows: not tested. PowerShell was not available to check the syntax of `install.ps1`. `sh -n` checked `install-linux.sh`.
- `catchat --version` reports "GitHub answered 404": `bin/update.js` reads the deleted `catchat` branch.
