// CatChat defaults for pi settings.json. pi has no command-line options for these.
// A key that is already in the file is the student's choice, so it stays (except lastChangelogVersion).
// See src/md/plans/network-hardening.md.

// A stream with no data for 90 s ends with a timeout, and pi retries it (pi default: 300 s).
export const IDLE_TIMEOUT_MS = 90_000;
// pi retries a network error, 429, or 5xx 5 times: 2, 4, 8, 16, 32 s, about one minute (pi default: 3).
export const MAX_RETRIES = 5;

export function catchatSettings(settings, version) {
  const changed = { ...settings };
  // Hide the thinking blocks. Ctrl+T shows them. pi writes this key only when the student presses Ctrl+T.
  if (!("hideThinkingBlock" in changed)) changed.hideThinkingBlock = true;
  // Do not show the pi changelog after a CatChat CLI update changes the pi version. It is about pi, not CatChat CLI.
  // If the key is not there, this is a new install. pi does not show the changelog then, so do not add the key.
  if ("lastChangelogVersion" in changed) changed.lastChangelogVersion = version;
  if (!("httpIdleTimeoutMs" in changed)) changed.httpIdleTimeoutMs = IDLE_TIMEOUT_MS;
  const retry = typeof changed.retry === "object" && changed.retry !== null ? changed.retry : {};
  if (!("maxRetries" in retry)) changed.retry = { ...retry, maxRetries: MAX_RETRIES };
  return changed;
}
