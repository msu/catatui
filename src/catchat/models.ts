// Read the model list from CatChat (LiteLLM). /v1/models gives only ids.
// /v1/model/info and /v2/model/info can give limits and features. Both are optional: they can be hidden from
// students. On 2026-12-02 a student got no limits for Qwen3.8-27B, and the CatChat staff said that /v2 has the real
// data. So CatChat CLI reads both.
// A model name can have more than one entry (LiteLLM deployments and fallbacks), with different limits. A request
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

export async function fetchModels(key: string, signal: AbortSignal): Promise<ProviderModelConfig[]> {
  const list = await getJson<{ data: { id: string }[] }>("/v1/models", key, signal);
  if (!list) throw new Error("CatChat did not return a model list. Run /login again.");
  const [v2, v1] = await Promise.all(["/v2/model/info", "/v1/model/info"].map((path) =>
    getJson<{ data: ModelInfo[] }>(path, key, signal).catch(() => null)));
  const byName = mergeInfo([...(v2?.data ?? []), ...(v1?.data ?? [])]);

  const real = list.data.filter(({ id }) => !HIDDEN_MODELS.some((re) => re.test(id)));
  return real.map(({ id }) => {
    const i = byName.get(id) ?? {};
    return {
      id,
      // pi 1.5 shows the name after the id in /model, so the name is the note only. Without a note, pi shows the id only.
      name: MODEL_NOTES[id] ?? id,
      reasoning: i.supports_reasoning ?? /gpt-oss|qwen3|deepseek-r1/i.test(id),
      input: i.supports_vision ? ["text", "image"] : ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: Math.min(i.max_input_tokens ?? DEFAULT_CONTEXT_WINDOW, MAX_CONTEXT_WINDOW),
      maxTokens: Math.min(i.max_output_tokens ?? i.max_tokens ?? DEFAULT_MAX_TOKENS, MAX_OUTPUT_TOKENS),
      compat: { supportsDeveloperRole: false, maxTokensField: "max_tokens" },
    } satisfies ProviderModelConfig;
  });
}
