// The macOS OS sandbox (bin/os-sandbox.js) starts the agent. This part shows the student when it is off.
// - "failed": sandbox-exec did not start, so the agent runs without it (the user's decision, 2026-12-02).
// - "off": the teacher turned it off (desktop setting, --no-sandbox, or CATCHAT_OS_SANDBOX=off).
// The text checks (sandbox.ts) work in all cases. See src/md/features/sandbox.md.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export function osSandboxWarning(env: NodeJS.ProcessEnv): string | undefined {
  if (env.CATCHAT_OS_SANDBOX !== "failed") return undefined;
  return `OS sandbox off: the macOS sandbox did not start (${env.CATCHAT_OS_SANDBOX_ERROR || "no reason"}). ` +
    "The agent can use files outside the project folder in commands. Report this error.";
}

export function registerOsSandbox(pi: ExtensionAPI) {
  let shown = false;
  pi.on("session_start", async (_event, ctx) => {
    const state = process.env.CATCHAT_OS_SANDBOX;
    if (!ctx.hasUI || (state !== "failed" && state !== "off")) return;
    ctx.ui.setStatus("os-sandbox", `${ctx.ui.theme.fg("dim", "OS sandbox:")} ${ctx.ui.theme.fg("warning", "off")}`);
    const warning = osSandboxWarning(process.env);
    if (warning && !shown) ctx.ui.notify(warning, "warning");
    shown = true;
  });
}
