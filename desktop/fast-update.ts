import { spawn } from "node:child_process";
import { accessSync, closeSync, constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

// The hidden installer feed for the fast-channel Desktop builds.
export const FAST_UPDATE_SITE = "https://catatui.cs.montana.edu/desktop/";
const MAX_VERSION_BYTES = 8_192;
const COMMIT = /^[a-f0-9]{40}$/;
const RELEASE_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface FastInstall {
  commit: string;
}

export interface FastRelease {
  commit: string;
  date: string;
}

export function fastInstall(value: unknown): FastInstall | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { channel, commit } = value as Record<string, unknown>;
  if (channel !== "fast" || typeof commit !== "string" || !COMMIT.test(commit)) return undefined;
  return { commit };
}

export function fastUpdateFor(installed: FastInstall, metadata: unknown): FastRelease | undefined {
  if (!metadata || typeof metadata !== "object") return undefined;
  const { commit, date } = metadata as Record<string, unknown>;
  if (typeof commit !== "string" || !COMMIT.test(commit) || installed.commit === commit) return undefined;
  if (typeof date !== "string" || !RELEASE_DATE.test(date)) return undefined;
  const day = new Date(date);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) return undefined;
  return { commit, date };
}

export async function checkFastUpdate(installed: FastInstall, request = fetch): Promise<FastRelease | undefined> {
  try {
    const url = new URL("version.json", FAST_UPDATE_SITE);
    const response = await request(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5_000) });
    if (!response.ok || !response.body) return undefined;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > MAX_VERSION_BYTES) {
          await reader.cancel();
          return undefined;
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return fastUpdateFor(installed, JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } catch {
    return undefined;
  }
}

const INSTALLER_NAMES: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "install.sh",
  linux: "install-linux.sh",
  win32: "install.ps1",
};

export function fastUpdateLogFolder(userData: string) {
  return join(userData, "updates");
}

// Start the copy shipped in the installed app. Only the validated commit comes from the feed.
export async function startFastInstaller(directory: string, commit: string, logFolder: string): Promise<boolean> {
  if (!COMMIT.test(commit)) throw new Error("The update commit is invalid.");
  const filename = INSTALLER_NAMES[process.platform];
  if (!filename) return false;

  const install = dirname(directory);
  const scripts = join(directory, "fast-installers");
  const source = join(scripts, filename);
  if (!lstatSync(source, { throwIfNoEntry: false })?.isFile() ||
      realpathSync(scripts) !== scripts || realpathSync(source) !== source) return false;
  accessSync(install, constants.W_OK);
  mkdirSync(logFolder, { recursive: true, mode: 0o700 });
  const run = mkdtempSync(join(logFolder, "install-"));
  const script = join(run, filename);
  let launched = false;
  try {
    copyFileSync(source, script, constants.COPYFILE_EXCL);
    const log = openSync(join(run, "update.log"), "wx", 0o600);
    try {
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        CATCHAT_DESKTOP_APP: install,
        CATCHAT_DESKTOP_COMMIT: commit,
        CATCHAT_DESKTOP_RELAUNCH: "1",
        CATCHAT_DESKTOP_UPDATE_PID: String(process.pid),
        CATCHAT_DESKTOP_UPDATE_SCRIPT: script,
      };
      delete env.CATCHAT_REPO;
      const windows = process.platform === "win32";
      const program = windows
        ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
        : "/bin/sh";
      const args = windows
        ? ["-NoProfile", "-NonInteractive", "-Command", [
          '$appProcess = Get-Process -Id ([int]$env:CATCHAT_DESKTOP_UPDATE_PID) -ErrorAction SilentlyContinue',
          'if ($appProcess) { try { Wait-Process -InputObject $appProcess -Timeout 60 -ErrorAction Stop } catch { Write-Error "Desktop did not exit. Start the update again."; exit 1 } }',
          '& $env:CATCHAT_DESKTOP_UPDATE_SCRIPT',
          '$result = $LASTEXITCODE',
          'Remove-Item -LiteralPath $env:CATCHAT_DESKTOP_UPDATE_SCRIPT -Force',
          'exit $result',
        ].join("\n")]
        : ["-c", [
          'waited=0',
          'while kill -0 "$CATCHAT_DESKTOP_UPDATE_PID" 2>/dev/null; do',
          '  if [ "$waited" -ge 60 ]; then echo "Desktop did not exit. Start the update again." >&2; exit 1; fi',
          '  sleep 1',
          '  waited=$((waited + 1))',
          'done',
          '/bin/sh "$CATCHAT_DESKTOP_UPDATE_SCRIPT"',
          'result=$?',
          'rm -f "$CATCHAT_DESKTOP_UPDATE_SCRIPT"',
          'exit "$result"',
        ].join("\n")];
      const child = spawn(program, args, { detached: true, stdio: ["ignore", log, log], windowsHide: true, env });
      await new Promise<void>((resolve, reject) => {
        child.once("spawn", resolve);
        child.once("error", reject);
      });
      launched = true;
      child.unref();
      return true;
    } finally {
      closeSync(log);
    }
  } finally {
    if (!launched) rmSync(run, { recursive: true, force: true });
  }
}
