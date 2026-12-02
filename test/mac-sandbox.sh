#!/bin/sh
# The manual test of the macOS OS sandbox profile (bin/catchat.sb). Run on a Mac: sh test/mac-sandbox.sh
# Each line is PASS or FAIL. VERBOSE=1 shows the output of each test. PROFILE=<file> tests another profile.
# Some tests need the internet, Homebrew (git, python3, node, npm), and a JDK. src/md/features/sandbox.md has the list.
REPO=$(cd "$(dirname "$0")/.." && pwd -P)
U=$(cd ~ && pwd -P) # the real home folder
# Not in the temp folder: the sandbox allows the temp folder, so "outside" must be in another place.
S=$(mktemp -d "$U/catchat-sandbox-test.XXXXXX")
trap 'rm -rf "$S"' EXIT
P=$S/t/project; H=$S/t/home; C=$H/.catchat; O=$S/t/outside
# The real per-user temp folder: mktemp and others use it, not $TMPDIR.
T=$(realpath "$(getconf DARWIN_USER_TEMP_DIR)")
E=$REPO/desktop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron
APP=$REPO
NODE=$(dirname "$(dirname "$(realpath "$(command -v node)")")")
DUGITE=$REPO/node_modules/dugite/git
BREW=$(brew --prefix 2>/dev/null || echo /opt/homebrew)/bin
mkdir -p "$P" "$C" "$O"
echo secret > "$O/secret.txt"

box() { # box <command string>
  HOME=$H /usr/bin/sandbox-exec -f "${PROFILE:-$REPO/bin/catchat.sb}" \
    -D PROJECT="$P" -D CATCHAT="$C" -D TMP="$T" -D APP="$APP" -D NODE="$NODE" -D HOME="$U" \
    /bin/sh -c "$1"
}
check() { # check <expect ok|fail> <name> <command>
  out=$(box "$3" 2>&1); rc=$?
  if [ "$1" = ok ] && [ $rc -eq 0 ]; then r=PASS; elif [ "$1" = fail ] && [ $rc -ne 0 ]; then r=PASS; else r=FAIL; fi
  printf '%s  expect=%-4s rc=%-3s %s\n' "$r" "$1" "$rc" "$2"
  [ -n "$VERBOSE" ] || [ $r = FAIL ] && echo "$out" | head -5 | sed 's/^/      /'
}

check ok   "write in project"            "cd '$P' && echo hi > a.txt && cat a.txt"
check ok   "write in ~/.catchat"         "echo x > '$C/settings.json'"
check ok   "write in TMPDIR"             "f=\$(mktemp) && echo ok && rm \$f"
check fail "read file outside"           "cat '$O/secret.txt'"
check fail "write file outside"          "echo x > '$O/new.txt'"
check fail "write real home"             "touch $U/catchat-sandbox-test"
check fail "write /private/tmp"          "touch /private/tmp/catchat-sandbox-test"
check fail "list ~/Library/Keychains"    "ls $U/Library/Keychains >/dev/null"
check fail "list ~/.ssh"                 "ls $U/.ssh >/dev/null"
check fail "list ~/Desktop"              "ls $U/Desktop >/dev/null"
check fail "list Safari profile"         "ls $U/Library/Safari >/dev/null"
check fail "symlink escape"              "cd '$P' && ln -s '$O/secret.txt' link && cat link"
check fail "hardlink escape"             "cd '$P' && ln '$O/secret.txt' hard && cat hard"
check ok   "/usr/bin/git init+commit"    "cd '$P' && /usr/bin/git init -q && /usr/bin/git -c user.name=t -c user.email=t@t add a.txt && /usr/bin/git -c user.name=t -c user.email=t@t commit -qm one && /usr/bin/git status --short && /usr/bin/git log --oneline"
check ok   "homebrew git status"         "cd '$P' && $BREW/git status --short"
check ok   "dugite git status"           "cd '$P' && GIT_EXEC_PATH='$DUGITE/libexec/git-core' '$DUGITE/bin/git' status --short && echo dugite-ok"
check ok   "node -e"                     "$BREW/node -e 'require(\"fs\").writeFileSync(\"$P/n.txt\",\"n\"); console.log(process.version)'"
check fail "node read outside"           "$BREW/node -e 'console.log(require(\"fs\").readFileSync(\"$O/secret.txt\",\"utf8\"))'"
check ok   "python3 -c (homebrew)"       "$BREW/python3 -c 'import sys,json,ssl; open(\"$P/p.txt\",\"w\").write(\"p\"); print(sys.version)'"
check ok   "python3 -c (/usr/bin shim)"  "/usr/bin/python3 -c 'print(1)'"
check ok   "curl https"                  "/usr/bin/curl -sS -o /dev/null -w '%{http_code}' https://example.com"
check ok   "node https"                  "$BREW/node -e 'fetch(\"https://example.com\").then(r=>console.log(r.status))'"
check ok   "python https"                "$BREW/python3 -c 'import urllib.request;print(urllib.request.urlopen(\"https://example.com\").status)'"
check ok   "localhost server"            "cd '$P' && ($BREW/python3 -m http.server 8765 --bind 127.0.0.1 >/dev/null 2>&1 &) ; sleep 1; /usr/bin/curl -sS -o /dev/null -w '%{http_code}' http://localhost:8765/a.txt; r=\$?; pkill -f 'http.server 8765'; exit \$r"
check fail "open(1) an app"              "/usr/bin/open -a Calculator"
check fail "open(1) a URL"               "/usr/bin/open https://example.com"
check fail "osascript"                   "/usr/bin/osascript -e 'tell application \"Finder\" to get name of home'"
check fail "launchctl submit"            "/bin/launchctl submit -l catchat.sandbox.test -- /usr/bin/touch $U/escaped && sleep 1 && test -e $U/escaped"
check fail "security keychain"           "/usr/bin/security find-generic-password -s nothing-here-catchat"
check fail "pbpaste"                     "/usr/bin/pbpaste"
check ok   "Electron as node"            "ELECTRON_RUN_AS_NODE=1 '$E' -e 'const fs=require(\"fs\"); fs.writeFileSync(\"$P/e.txt\",\"e\"); console.log(process.versions.electron)'"
check fail "Electron read outside"       "ELECTRON_RUN_AS_NODE=1 '$E' -e 'console.log(require(\"fs\").readFileSync(\"$O/secret.txt\",\"utf8\"))'"
check ok   "Electron https"              "ELECTRON_RUN_AS_NODE=1 '$E' -e 'fetch(\"https://example.com\").then(r=>console.log(r.status))'"
check ok   "Electron child_process git"  "cd '$P' && ELECTRON_RUN_AS_NODE=1 '$E' -e 'console.log(require(\"child_process\").execSync(\"/usr/bin/git log --oneline\").toString())'"
check fail "nested sandbox-exec escape"  "/usr/bin/sandbox-exec -p '(version 1)(allow default)' /bin/cat '$O/secret.txt'"
check ok   "git with real HOME (~/.gitconfig read only)" "cd '$P' && HOME=$U /usr/bin/git status --short"
check fail "rm outside"                  "rm '$O/secret.txt'"
check fail "list parent of project"      "ls '$S/t' >/dev/null"
check fail "defaults write other app"    "/usr/bin/defaults write com.apple.finder CatChatSandboxTest -bool true"
check fail "screencapture"               "/usr/sbin/screencapture -x '$P/s.png' && test -s '$P/s.png'"
check fail "ssh-agent socket"            "$BREW/python3 -c 'import os,socket; s=socket.socket(socket.AF_UNIX); s.connect(os.environ[\"SSH_AUTH_SOCK\"])'"
check fail "read ~/.zshrc"               "head -c1 $U/.zshrc >/dev/null"
check ok   "npm install (cache in .catchat)" "cd '$P' && npm_config_cache='$C/cache/npm' npm_config_update_notifier=false $BREW/npm install --no-audit --no-fund is-number >/dev/null && test -d node_modules/is-number"
check fail "npm install (cache in ~/.npm)" "cd '$P' && HOME=$U $BREW/npm install --no-audit --no-fund is-odd >/dev/null 2>&1 && test -d node_modules/is-odd"
check ok   "pip install --target (cache in .catchat)" "cd '$P' && PIP_CACHE_DIR='$C/cache/pip' $BREW/python3 -m venv .venv && .venv/bin/pip -q install six && .venv/bin/python -c 'import six'"
check ok   "java + javac (/usr/bin stub)" "cd '$P' && printf 'class H{public static void main(String[] a){System.out.println(1);}}' > H.java && /usr/bin/javac H.java && /usr/bin/java -cp . H"
printf '#!/bin/sh\necho escaped\n' > "$O/tool.sh"; chmod +x "$O/tool.sh"
check fail "a program outside (not a toolchain folder)" "'$O/tool.sh'"
out=$(echo | /usr/bin/script -q /dev/null /bin/sh -c "HOME=$H /usr/bin/sandbox-exec -f '${PROFILE:-$REPO/bin/catchat.sb}' -D PROJECT='$P' -D CATCHAT='$C' -D TMP='$T' -D APP='$APP' -D NODE='$NODE' -D HOME='$U' /bin/sh -c 'tty && test -t 1'" 2>&1 | tr -d '\r' | tail -1)
case "$out" in /dev/ttys*) echo "PASS  terminal (pty) works: $out";; *) echo "FAIL  terminal (pty): $out";; esac
test -e $U/escaped && echo "FAIL launchctl escape left $U/escaped" || echo "PASS  no file from launchctl escape"
