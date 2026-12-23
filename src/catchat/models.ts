// Read the model list from CatChat.
// MindRouter (the CatChat API from 2026-12-21): each /v1/models entry has context_length and capabilities (tools,
// thinking, multimodal, embeddings). An alias (for example qwen-dense-latest) has is_alias and alias_target.
// LiteLLM (before the move): /v1/models gives only ids. /v1/model/info and /v2/model/info can give limits and
// features. Both are optional: they can be hidden from students. On 2026-12-02 a student got no limits for
// Qwen3.8-27B, and the CatChat staff said that /v2 has the real data. So CatChat CLI reads both, but only when
// /v1/models has no context_length. Remove the LiteLLM part after the move.
// A model name can have more than one LiteLLM entry (deployments and fallbacks), with different limits. A request
// can go to any of them, so CatChat CLI uses the smallest limit.

import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { CATCHAT_API, DEFAULT_CONTEXT_WINDOW, DEFAULT_MAX_TOKENS, HIDDEN_MODELS, MAX_CONTEXT_WINDOW, MAX_OUTPUT_TOKENS, MODEL_NOTES } from "./config.ts";

interface ModelInfo {
  model_name?: string;
  model_info?: {
    max_input_tokens?: number | null;
    max_tokens?: number | null;
    max_output_tokens?: number | null;
    supports_vision?: boolean | null;
    supports_reasoning?: boolean | null;
  };
}

// A model list request that does not answer in this time fails, so the start does not wait forever.
const INFO_TIMEOUT_MS = 20_000;

async function getJson<T>(path: string, key: string, signal: AbortSignal): Promise<T | null> {
  const res = await fetch(`${CATCHAT_API}${path}`, {
    headers: { Authorization: `Bearer ${key}` },
    signal: AbortSignal.any([signal, AbortSignal.timeout(INFO_TIMEOUT_MS)]),
  });
  if (!res.ok) return null;
  return (await res.json()) as T;
}

type Limits = NonNullable<ModelInfo["model_info"]>;
const LIMIT_KEYS = ["max_input_tokens", "max_tokens", "max_output_tokens"] as const;

// The limits of each model name from all entries: the smallest number for each limit, and a feature if any entry has it.
export function mergeInfo(entries: ModelInfo[]): Map<string, Limits> {
  const out = new Map<string, Limits>();
  for (const e of entries) {
    if (!e.model_name) continue;
    const i = e.model_info ?? {};
    const m = out.get(e.model_name) ?? {};
    for (const k of LIMIT_KEYS) {
      const v = i[k];
      if (typeof v === "number" && v > 0) m[k] = m[k] == null ? v : Math.min(m[k] as number, v);
    }
    if (i.supports_vision) m.supports_vision = true;
    if (i.supports_reasoning) m.supports_reasoning = true;
    out.set(e.model_name, m);
  }
  return out;
}

// A /v1/models entry. MindRouter adds the fields after id. LiteLLM gives only id.
export interface ListEntry {
  id: string;
  context_length?: number | null;
  capabilities?: { tools?: boolean; thinking?: boolean; multimodal?: boolean; embeddings?: boolean };
  is_alias?: boolean;
  alias_target?: string;
}

// The note in /model. An alias: "Now <target>." and the note of the target.
function note(e: ListEntry): string {
  const own = MODEL_NOTES[e.id] ?? (e.alias_target ? MODEL_NOTES[e.alias_target] : undefined);
  const parts = [e.is_alias && e.alias_target ? `Now ${e.alias_target}.` : "", own ?? "", e.capabilities?.tools === false ? "No tools: it cannot read or change files." : ""];
  return parts.filter(Boolean).join(" ") || e.id;
}

export const NO_LIST_TEXT = "CatChat did not return a model list. Run /login again.";

// The model list from CatChat. With no network (no answer, a timeout), the saved list, so that CatChat CLI
// starts and the student can read the old chat. The first message then gets the network error.
// An answer that is not OK (for example a refused key) is not a network error: it still fails.
// undefined: use the saved list.
export async function modelsOrSaved<T>(get: () => Promise<T[]>, haveSaved: boolean, signal?: AbortSignal): Promise<T[] | undefined> {
  try {
    return await get();
  } catch (e) {
    if (signal?.aborted || !haveSaved || (e as Error)?.message === NO_LIST_TEXT) throw e;
    return undefined;
  }
}

export async function fetchModels(key: string, signal: AbortSignal): Promise<ProviderModelConfig[]> {
  const list = await getJson<{ data: ListEntry[] }>("/v1/models", key, signal);
  if (!list) throw new Error(NO_LIST_TEXT);
  const mindRouter = list.data.some((e) => typeof e.context_length === "number");
  const [v2, v1] = mindRouter ? [null, null] : await Promise.all(["/v2/model/info", "/v1/model/info"].map((path) =>
    getJson<{ data: ModelInfo[] }>(path, key, signal).catch(() => null)));
  const byName = mergeInfo([...(v2?.data ?? []), ...(v1?.data ?? [])]);

  const real = list.data.filter((e) => !e.capabilities?.embeddings && !HIDDEN_MODELS.some((re) => re.test(e.id)));
  // Models with tools first: with no PREFERRED_MODELS match, the first model becomes the model at the start.
  const ordered = [...real.filter((e) => e.capabilities?.tools !== false), ...real.filter((e) => e.capabilities?.tools === false)];
  return ordered.map((e) => {
    const i = byName.get(e.id) ?? {};
    const caps = e.capabilities ?? {};
    const contextWindow = Math.min(e.context_length ?? i.max_input_tokens ?? DEFAULT_CONTEXT_WINDOW, MAX_CONTEXT_WINDOW);
    // MindRouter gives no output limit. Half the window leaves room for the input (a 32768 window gives 16384).
    const maxOutput = typeof e.context_length === "number" ? Math.floor(contextWindow / 2) : i.max_output_tokens ?? i.max_tokens ?? DEFAULT_MAX_TOKENS;
    return {
      id: e.id,
      // pi 1.5 shows the name after the id in /model, so the name is the note only. Without a note, pi shows the id only.
      name: note(e),
      reasoning: caps.thinking ?? i.supports_reasoning ?? /gpt-oss|qwen3|deepseek-r1/i.test(e.id),
      input: caps.multimodal ?? i.supports_vision ? ["text", "image"] : ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow,
      maxTokens: Math.min(maxOutput, MAX_OUTPUT_TOKENS),
      compat: { supportsDeveloperRole: false, maxTokensField: "max_tokens" },
    } satisfies ProviderModelConfig;
  });
}
