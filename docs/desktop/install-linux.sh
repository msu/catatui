#!/bin/sh
# CatChat Desktop installer for Linux, fast channel (test builds from GitHub). Run it in a terminal:
#
#   curl -fsSL https://catatui.cs.montana.edu/desktop/install-linux.sh | sh
#
# To update, run the same command again. Quit CatChat Desktop first. The app's update button (card-40) runs this script with
# CATCHAT_DESKTOP_RELAUNCH=1: then the script starts the app again at the end.
# The script builds the new version next to the old one, and swaps them at the end. If a step fails, the old version stays.
#
# The fast channel is not the signed CatChat Desktop app from UIT. It gets newer versions sooner.
# The installer puts all files in ~/.catchat-desktop (not in ~/.catchat: the agent can write there):
#   node/     a private copy of Node.js, for the install and the build
#   npm/      the CatChat CLI package (the agent that CatChat Desktop starts)
#   desktop/  the CatChat Desktop app (the desktop folder of the repository), built on this computer
#   bin/      the catchat-desktop command (also an item in the application menu)
# It adds ~/.catchat-desktop/bin to the PATH in your shell profile.
# It does not need git, sudo, or an installed Node.js. It needs curl and unzip.
# CatChat Desktop keeps your sign-in, settings, and chats in ~/.catchat, the same as the UIT app.
# To remove the fast channel: delete ~/.catchat-desktop, ~/.local/share/applications/catchat-desktop.desktop,
# and the "# CatChat Desktop" lines in your shell profile.

set -eu

# The commit to install. The CLI and the app come from the same commit. To release a new version, change it.
# Keep it the same as in install.sh and install.ps1.
COMMIT="960f54c42cc4b1df1dfc08e81b2a792a3367cc4d"
NODE_LINE="latest-v24.x" # Node.js LTS line
APP="${CATCHAT_DESKTOP_APP:-$HOME/.catchat-desktop}"
DESKTOP="$APP/desktop"
# The new version builds in these folders. The swap at the end moves them to npm/ and desktop/.
NEW_NPM="$APP/npm.new"
NEW_DESKTOP="$APP/desktop.new"

say() { printf '%s\n' "$*"; }
fail() { say "Install failed: $*" >&2; exit 1; }
if [ -n "${CATCHAT_DESKTOP_COMMIT:-}" ]; then
  COMMIT="$CATCHAT_DESKTOP_COMMIT"
  case "$COMMIT" in
    *[!0123456789abcdef]*) fail "the update commit must be a full Git commit SHA." ;;
  esac
  [ "${#COMMIT}" -eq 40 ] || fail "the update commit must be a full Git commit SHA."
fi
REPO="${CATCHAT_REPO:-https://codeload.github.com/msu/catatui/tar.gz/$COMMIT}"

[ "$(uname -s)" = Linux ] || fail "this script works only on Linux. On macOS, use install.sh. On Windows, use install.ps1."
case "$(uname -m)" in
  x86_64 | amd64) arch=x64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) fail "CatChat Desktop does not support the CPU type $(uname -m)." ;;
esac
command -v curl >/dev/null || fail "curl is not installed. Install curl (for example: sudo apt install curl), then run this script again."
command -v unzip >/dev/null || fail "unzip is not installed. Install unzip (for example: sudo apt install unzip), then run this script again."
if command -v sha256sum >/dev/null; then sha() { sha256sum "$1" | cut -d' ' -f1; }
else sha() { shasum -a 256 "$1" | cut -d' ' -f1; }; fi

tmp="$(mktemp -d)"
lock="$APP/.installing"
mkdir -p "$APP"
if ! mkdir "$lock" 2>/dev/null; then
  rm -rf "$tmp"
  fail "another CatChat Desktop install is running."
fi
trap 'rm -rf "$tmp"; rmdir "$lock"' EXIT

# 1. Node.js. Download it only if the version changed.
say "Looking for the newest Node.js ($NODE_LINE)..."
dist="https://nodejs.org/dist/$NODE_LINE"
curl -fsSL "$dist/SHASUMS256.txt" -o "$tmp/sums" || fail "cannot get the Node.js file list. Check your network connection."
file="$(grep " node-v.*-linux-$arch.tar.gz\$" "$tmp/sums" | awk '{print $2}')"
want="$(grep " $file\$" "$tmp/sums" | awk '{print $1}')"
[ -n "$file" ] || fail "no Node.js download for linux-$arch."
version="${file#node-}"
version="${version%%-*}"
if [ -x "$APP/node/bin/node" ] && [ "$("$APP/node/bin/node" --version)" = "$version" ]; then
  say "Node.js $version is already installed."
else
  say "Downloading Node.js $version..."
  curl -fsSL "$dist/$file" -o "$tmp/node.tar.gz" || fail "cannot download Node.js. Check your network connection."
  [ "$(sha "$tmp/node.tar.gz")" = "$want" ] || fail "the Node.js download is damaged. Run this script again."
  mkdir -p "$tmp/node"
  tar -xzf "$tmp/node.tar.gz" -C "$tmp/node" --strip-components 1
  mkdir -p "$APP"
  rm -rf "$APP/node"
  mv "$tmp/node" "$APP/node"
fi
node="$APP/node/bin"

# 2. The CatChat CLI package. npm uses a private cache: if an earlier "sudo npm" made root the owner of ~/.npm,
# npm cannot write there.
say "Downloading CatChat..."
curl -fsSL "$REPO" -o "$tmp/catchat.tgz" || fail "cannot download CatChat from GitHub. Check your network connection."
say "Installing CatChat CLI..."
for d in npm desktop; do
  if [ ! -e "$APP/$d" ] && [ -e "$APP/$d.old" ]; then
    mv "$APP/$d.old" "$APP/$d" || fail "cannot restore the previous $d folder."
  fi
done
rm -rf "$NEW_NPM" "$NEW_DESKTOP" "$APP/npm.old" "$APP/desktop.old"
PATH="$node:$PATH" npm install --global --prefix "$NEW_NPM" --cache "$APP/npm-cache" --no-fund --no-audit --loglevel=error "$tmp/catchat.tgz" \
  || fail "npm cannot install CatChat CLI. Read the npm error above, then run this script again."
# pkg: the place of the package after the swap. root.json names it.
pkg="$APP/npm/lib/node_modules/catchat-cli"
[ -f "$NEW_NPM/lib/node_modules/catchat-cli/bin/catchat.js" ] || fail "CatChat CLI is not in $NEW_NPM after the install."

# 3. The app files: the desktop folder of the same download.
mkdir "$tmp/src"
tar -xzf "$tmp/catchat.tgz" -C "$tmp/src" --strip-components 1 || fail "cannot unpack the CatChat download."
[ -f "$tmp/src/desktop/main.ts" ] || fail "the CatChat download has no desktop folder."
mv "$tmp/src/desktop" "$NEW_DESKTOP"
installer="$tmp/src/docs/desktop/install-linux.sh"
if [ -f "$installer" ] && [ ! -L "$installer" ]; then
  mkdir -p "$NEW_DESKTOP/fast-installers"
  cp "$installer" "$NEW_DESKTOP/fast-installers/install-linux.sh"
fi

# 4. The packages and the build. npm and Vite need node on the PATH. Electron (about 100 MB) comes from GitHub.
cd "$NEW_DESKTOP"
say "Installing the CatChat Desktop packages (Electron). This can take some minutes..."
PATH="$node:$PATH" npm install --cache "$APP/npm-cache" --no-fund --no-audit --loglevel=error \
  || fail "npm cannot install the CatChat Desktop packages. Read the npm error above, then run this script again."
# Electron has no postinstall script: it downloads its program on first use. So download and unpack Electron
# here, with the checksum from the Electron package. This makes the same files as the Electron install.js: dist/ and path.txt.
epkg="$NEW_DESKTOP/node_modules/electron"
ever="$(PATH="$node:$PATH" node -p 'require("./node_modules/electron/package.json").version')"
ename="electron-v$ever-linux-$arch.zip"
esum="$(PATH="$node:$PATH" node -p "require('./node_modules/electron/checksums.json')['$ename'] || ''")"
[ -n "$esum" ] || fail "the Electron package has no checksum for $ename."
say "Downloading Electron $ever ($arch)..."
curl -fsSL "https://github.com/electron/electron/releases/download/v$ever/$ename" -o "$tmp/$ename" \
  || fail "cannot download Electron. Check that this computer can download from github.com, then run this script again."
[ "$(sha "$tmp/$ename")" = "$esum" ] || fail "the Electron download is damaged. Run this script again."
rm -rf "$epkg/dist"
unzip -q "$tmp/$ename" -d "$epkg/dist" || fail "cannot unpack Electron."
# No line end: the Electron package reads path.txt as it is.
printf '%s' "electron" >"$epkg/path.txt"
say "Building CatChat Desktop..."
PATH="$node:$PATH" npm run build --silent || fail "the CatChat Desktop build failed. Read the error above."

# root.json: the app uses the installed CatChat CLI package (bin, src, node_modules), so both have the same version.
# channel and commit: which build this is (for bug reports).
printf '{ "root": "%s", "channel": "fast", "commit": "%s" }\n' "$pkg" "$COMMIT" >"$NEW_DESKTOP/root.json"

# The swap. The old version stays in npm.old and desktop.old until both new folders are in place.
cd "$APP"
restore_old() {
  for d in desktop npm; do
    if [ -e "$APP/$d.old" ]; then
      mv "$APP/$d.old" "$APP/$d" || say "Backup remains at $APP/$d.old."
    fi
  done
}

for d in npm desktop; do
  if [ -e "$APP/$d" ] && ! mv "$APP/$d" "$APP/$d.old"; then
    restore_old
    fail "cannot move the old $d folder. Quit CatChat Desktop, then run this script again."
  fi
done
if ! mv "$NEW_NPM" "$APP/npm"; then
  restore_old
  fail "cannot move the new CLI in place."
fi
if ! mv "$NEW_DESKTOP" "$DESKTOP"; then
  mv "$APP/npm" "$NEW_NPM" || fail "cannot roll back the CLI. Backup remains at $APP/npm.old."
  restore_old
  fail "cannot move the new Desktop in place."
fi
rm -rf "$APP/npm.old" "$APP/desktop.old"
epkg="$DESKTOP/node_modules/electron"

# 5. The catchat-desktop command. It starts Electron with the app folder, and gives it the folder to open, if any.
# Electron runs in the background, so the terminal is free. Its output goes to catchat-desktop.log.
# The Chromium sandbox on Linux needs chrome-sandbox owned by root with the setuid bit, and this script does not use
# sudo. Without that, the command starts Electron with --no-sandbox. The installer prints the sudo command to fix it.
electron="$epkg/dist/electron"
sandbox="$epkg/dist/chrome-sandbox"
[ -x "$electron" ] || fail "Electron is not in $electron. Run this script again."
mkdir -p "$APP/bin"
cat >"$APP/bin/catchat-desktop" <<END
#!/bin/sh
# Start CatChat Desktop (fast channel). Usage: catchat-desktop [--demo-mode] [project folder]
# A folder becomes a full path, because Electron does not start in this folder. Options stay as they are.
for a in "\$@"; do
  shift
  case "\$a" in
    -*) set -- "\$@" "\$a" ;;
    *) a="\$(cd "\$a" && pwd)" || exit 1; set -- "\$@" "\$a" ;;
  esac
done
if [ "\$(stat -c '%u %a' "$sandbox" 2>/dev/null)" != "0 4755" ]; then set -- --no-sandbox "\$@"; fi
nohup "$electron" "$DESKTOP" "\$@" >"$APP/catchat-desktop.log" 2>&1 &
END
chmod +x "$APP/bin/catchat-desktop"

# The application menu item (freedesktop .desktop file).
apps="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
mkdir -p "$apps"
cat >"$apps/catchat-desktop.desktop" <<END
[Desktop Entry]
Type=Application
Name=CatChat Desktop (fast)
Comment=CatChat Desktop, fast channel: the MSU CatChat agent app
Exec=$APP/bin/catchat-desktop
Icon=$DESKTOP/build/icon.png
Terminal=false
Categories=Development;
END

# 6. The PATH. Add one line to the shell profile, one time only.
line="export PATH=\"$APP/bin:\$PATH\""
case "${SHELL:-}" in
  */bash) profile="$HOME/.bashrc" ;;
  */zsh) profile="$HOME/.zshrc" ;;
  *) profile="$HOME/.profile" ;;
esac
if ! grep -qsF "$APP/bin" "$profile"; then
  printf '\n# CatChat Desktop\n%s\n' "$line" >>"$profile"
  say "Added catchat-desktop to the PATH in $profile."
fi

say ""
say "CatChat Desktop (fast channel, ${COMMIT%"${COMMIT#???????}"}) is installed."
say "To start it, run: catchat-desktop, or open CatChat Desktop (fast) in the application menu."
# This script runs in a child process, so it cannot change the PATH of the student's terminal.
case ":$PATH:" in
  *":$APP/bin:"*) ;;
  *) say "If the terminal cannot find catchat-desktop, open a new terminal, or run: $(printf '%s' "$APP/bin/catchat-desktop" | sed "s|^$HOME|~|")" ;;
esac
say "To open a project folder, run: catchat-desktop <folder>"
# The update button of the app: start the new version.
if [ "${CATCHAT_DESKTOP_RELAUNCH:-}" = 1 ]; then
  say "Starting CatChat Desktop..."
  "$APP/bin/catchat-desktop"
fi
say "If CatChat Desktop does not start, read $(printf '%s' "$APP/catchat-desktop.log" | sed "s|^$HOME|~|")."
say "Optional: to turn on the Chromium sandbox, run:"
say "  sudo chown root:root $sandbox && sudo chmod 4755 $sandbox"
