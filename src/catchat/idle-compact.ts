// Compact the context while the student is away, so the next prompt does not wait for a compaction.
// See src/md/features/idle-compact.md.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { readSettings } from "./settings.ts";

export const IDLE_DEFAULTS = { enabled: true, minutes: 10, percent: 50 };
// The status while the compaction runs. The desktop app reads this key: a new prompt stops the compaction first.
export const IDLE_STATUS = "idle-compact";
// The status while a compaction for a model change runs. The desktop app waits for it before it sends a prompt.
export const SWITCH_STATUS = "switch-compact";

export type IdleSettings = typeof IDLE_DEFAULTS;

// "idleCompaction" in catchat.json (settings.ts): false, or { enabled, minutes, percent }. A bad value uses the default.
export function idleSettings(raw: unknown): IdleSettings {
  if (raw === false) return { ...IDLE_DEFAULTS, enabled: false };
  const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown, d: number, max: number) => (typeof v === "number" && v > 0 && v <= max ? v : d);
  return {
    enabled: s.enabled !== false,
    minutes: num(s.minutes, IDLE_DEFAULTS.minutes, 24 * 60),
    percent: num(s.percent, IDLE_DEFAULTS.percent, 100),
  };
}

// The most context tokens for a model change with no compaction: the window less room for an answer and a margin.
export const switchLimit = (window: number) => Math.floor(window * 0.75);

// Errors that are not failures: the student stopped it, or there is nothing to compact.
const QUIET = /cancelled|aborted|Already compacted|Nothing to compact/i;

export function registerIdleCompact(pi: ExtensionAPI) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
  };

  function compactIfFull(ctx: ExtensionContext, s: IdleSettings) {
    timer = undefined;
    if (!ctx.isIdle()) return;
    const usage = ctx.getContextUsage();
    if (usage?.percent == null || usage.percent < s.percent) return;
    const before = Math.round(usage.percent);
    ctx.ui.setStatus(IDLE_STATUS, "Compacting while idle...");
    ctx.compact({
      onComplete: (result) => {
        ctx.ui.setStatus(IDLE_STATUS, undefined);
        const after = result.estimatedTokensAfter && usage.contextWindow
          ? ` to ${Math.round((result.estimatedTokensAfter / usage.contextWindow) * 100)}%`
          : "";
        ctx.ui.notify(`Compacted while idle: the context went from ${before}%${after}.`, "info");
      },
      onError: (error) => {
        ctx.ui.setStatus(IDLE_STATUS, undefined);
        if (!QUIET.test(error.message)) ctx.ui.notify(`Idle compaction failed: ${error.message}`, "error");
      },
    });
  }

  // agent_settled: pi does not continue on its own. Start the timer from there.
  pi.on("agent_settled", async (_event, ctx) => {
    stop();
    // Read the file each time: the desktop app can change the setting while CatChat CLI runs.
    const s = idleSettings(readSettings().idleCompaction);
    if (!s.enabled) return;
    timer = setTimeout(() => compactIfFull(ctx, s), s.minutes * 60_000);
    // The timer does not keep CatChat CLI running (for example in print mode).
    timer.unref?.();
  });
  pi.on("input", async () => {
    stop();
    return { action: "continue" };
  });
  pi.on("agent_start", async () => stop());

  // A change to a model with a smaller context window: if the context does not fit with room for an answer, compact
  // now. Else the next request fails with ContextWindowExceededError (seen 2026-12-02, Qwen 1M to Qwen 262k).
  pi.on("model_select", async (event, ctx) => {
    const window = event.model.contextWindow;
    const before = event.previousModel?.contextWindow;
    if (!window || !before || window >= before || !ctx.isIdle()) return;
    const tokens = ctx.getContextUsage()?.tokens;
    if (tokens == null || tokens <= switchLimit(window)) return;
    ctx.ui.setStatus(SWITCH_STATUS, "Compacting for the new model...");
    ctx.ui.notify(`The chat (${Math.round(tokens / 1000)}k tokens) is too large for ${event.model.id}. CatChat CLI compacts it now.`, "info");
    ctx.compact({
      onComplete: () => ctx.ui.setStatus(SWITCH_STATUS, undefined),
      onError: (error) => {
        ctx.ui.setStatus(SWITCH_STATUS, undefined);
        if (!QUIET.test(error.message)) ctx.ui.notify(`Compaction failed: ${error.message}. Start a new chat for ${event.model.id}.`, "error");
      },
    });
  });
  // After a session change, the old ctx is stale.
  pi.on("session_shutdown", async () => stop());
}
