// Multi-provider AI client. Default: Groq (free, fast, no card).
// Falls back to Anthropic (paid, best quality) or Google Gemini (free tier).

import { httpFetch } from "./httpClient";
import { getRiotProxyUrl } from "./riotApi";
import { i18n } from "../i18n";
import { trackFeature } from "./reports";

export type AiProvider = "groq" | "anthropic" | "gemini";

export interface AiCallParams {
  provider: AiProvider;
  apiKey: string;
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
  /** Lower = steadier answers (Groq/OpenAI-compatible only). */
  temperature?: number;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
}

const ENDPOINTS: Record<AiProvider, string> = {
  groq: "https://api.groq.com/openai/v1/chat/completions",
  anthropic: "https://api.anthropic.com/v1/messages",
  gemini:
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent",
};

// Groq retires models without notice: llama-3.3-70b-versatile vanished in
// 2026-10 and the AI coach silently stopped answering. Tried in order; a
// "model not found / decommissioned" answer moves on to the next one.
// The hosted worker only forwards these: add any new one to its
// GROQ_ALLOWED_MODELS too (and deploy) or it answers 400.
export const GROQ_MODELS = ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"];

const MODELS: Record<AiProvider, string> = {
  groq: GROQ_MODELS[0],
  anthropic: "claude-sonnet-4-6",
  gemini: "gemini-2.0-flash",
};

// i18n keys (aiProviders.*) — resolved via t()/i18n.t at the call sites so the
// provider dropdown + key-needed error localize.
export const PROVIDER_LABELS: Record<AiProvider, string> = {
  groq: "aiProviders.groq",
  anthropic: "aiProviders.anthropic",
  gemini: "aiProviders.gemini",
};

export const PROVIDER_SIGNUP_URLS: Record<AiProvider, string> = {
  groq: "https://console.groq.com/keys",
  anthropic: "https://console.anthropic.com/settings/keys",
  gemini: "https://aistudio.google.com/app/apikey",
};

/**
 * True when an AI call can go out: the user has a key, or the provider is
 * Groq and a proxy is set (callAi's keyless path). Views pass the stored
 * prefs.riotProxyUrl so React re-renders when it changes.
 */
export function aiReady(
  provider: AiProvider,
  apiKey: string | null | undefined,
  proxyUrl: string | null | undefined = getRiotProxyUrl()
): boolean {
  return !!apiKey?.trim() || (provider === "groq" && !!proxyUrl?.trim());
}

/** The request never reached the AI (no internet, server down, DNS…), as
 * opposed to an answer with an error status. */
function isNetworkError(e: unknown): boolean {
  if (e instanceof TypeError) return true;
  const msg = e instanceof Error ? e.message : String(e);
  return /failed to fetch|error sending request|network ?error|connection (refused|reset|closed)|timed? ?out|dns/i.test(msg);
}

export async function callAi(p: AiCallParams): Promise<string> {
  try {
    const answer = await callAiOnce(p);
    trackFeature(`ai-${p.provider}-ok`);
    return answer;
  } catch (e) {
    trackFeature(`ai-${p.provider}-fail`);
    // "TypeError: Failed to fetch" means nothing to a player: say it plainly.
    if (isNetworkError(e)) throw new Error(i18n.t("serviceErrors.aiOffline"));
    throw e;
  }
}

async function callAiOnce(p: AiCallParams): Promise<string> {
  // Groq via proxy: works WITHOUT user-supplied key. Proxy injects the
  // shared production Groq key (CF secret). This is the "casual user" path.
  const proxyUrl = getRiotProxyUrl();
  if (p.provider === "groq" && proxyUrl) {
    return callGroqViaProxy(p, proxyUrl);
  }
  if (!p.apiKey?.trim()) {
    throw new Error(
      i18n.t("serviceErrors.aiKeyNeeded", { provider: i18n.t(PROVIDER_LABELS[p.provider]) })
    );
  }
  switch (p.provider) {
    case "groq":
      return callOpenAiCompatible(p);
    case "anthropic":
      return callAnthropic(p);
    case "gemini":
      return callGemini(p);
  }
}

/**
 * POST a chat completion to a Groq-compatible endpoint, falling through
 * GROQ_MODELS while the answer says the model is gone or at its rate
 * limit. Returns the last
 * response plus its error body when it was already read.
 */
async function postGroq(
  url: string,
  headers: Record<string, string>,
  p: AiCallParams
): Promise<{ res: Response; errText?: string }> {
  const messages = [
    { role: "system", content: p.systemPrompt },
    ...(p.history ?? []),
    { role: "user", content: p.userPrompt },
  ];
  let last!: { res: Response; errText?: string };
  for (const model of GROQ_MODELS) {
    const res = await httpFetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        max_tokens: p.maxTokens ?? 700,
        messages,
        ...(p.temperature !== undefined ? { temperature: p.temperature } : {}),
        // Reasoning models: keep the thinking short so the answer fits
        // max_tokens and arrives fast (draft decisions are time-boxed).
        ...(model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low" } : {}),
        ...(model.startsWith("qwen/") ? { reasoning_effort: "none" } : {}),
      }),
    });
    if (res.status !== 400 && res.status !== 404 && res.status !== 429) return { res };
    const errText = await res.text();
    last = { res, errText };
    // Gone model → next one. Groq's own per-model limit (8000 tokens a
    // minute on the free tier, ~2 coach reviews) → next model too: limits
    // are per model. Our proxy's per-IP limit says "Slow down" → stop.
    const next =
      /model_not_found|model_decommissioned|does not exist|decommissioned/i.test(errText) ||
      (res.status === 429 && /rate_limit_exceeded|tokens per minute|TPM/i.test(errText));
    if (!next) return last;
  }
  return last;
}

async function callGroqViaProxy(p: AiCallParams, proxyUrl: string): Promise<string> {
  const { res, errText } = await postGroq(
    `${proxyUrl}/groq/openai/v1/chat/completions`,
    { "Content-Type": "application/json" },
    p
  );
  if (res.status === 429) throw new Error(i18n.t("serviceErrors.proxyRateLimit"));
  if (!res.ok)
    throw new Error(
      `AI Coach (${res.status}): ${(errText ?? (await res.text())).slice(0, 200)}`
    );
  const json = (await res.json()) as {
    choices: Array<{ message: { content: string } }>;
  };
  return json.choices[0]?.message?.content ?? "";
}

async function callOpenAiCompatible(p: AiCallParams): Promise<string> {
  const { res, errText } = await postGroq(
    ENDPOINTS.groq,
    { "Content-Type": "application/json", Authorization: `Bearer ${p.apiKey.trim()}` },
    p
  );
  if (res.status === 401) throw new Error(i18n.t("serviceErrors.groqInvalid"));
  if (res.status === 429) throw new Error(i18n.t("serviceErrors.groqRateLimit"));
  if (!res.ok) throw new Error(`Groq ${res.status}: ${(errText ?? (await res.text())).slice(0, 200)}`);
  const json = (await res.json()) as {
    choices: Array<{ message: { content: string } }>;
  };
  return json.choices[0]?.message?.content ?? "";
}

async function callAnthropic(p: AiCallParams): Promise<string> {
  const messages = [
    ...(p.history ?? []),
    { role: "user" as const, content: p.userPrompt },
  ];
  const res = await httpFetch(ENDPOINTS.anthropic, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": p.apiKey.trim(),
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({
      model: MODELS.anthropic,
      max_tokens: p.maxTokens ?? 700,
      system: p.systemPrompt,
      messages,
    }),
  });
  if (res.status === 401) throw new Error(i18n.t("serviceErrors.anthropicInvalid"));
  if (res.status === 429) throw new Error(i18n.t("serviceErrors.anthropicRateLimit"));
  if (!res.ok) throw new Error(`Anthropic ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = (await res.json()) as {
    content: Array<{ type: string; text?: string }>;
  };
  return json.content
    .filter((c) => c.type === "text" && c.text)
    .map((c) => c.text)
    .join("\n");
}

async function callGemini(p: AiCallParams): Promise<string> {
  const url = `${ENDPOINTS.gemini}?key=${encodeURIComponent(p.apiKey.trim())}`;
  const contents = [
    ...(p.history ?? []).map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    })),
    { role: "user", parts: [{ text: p.userPrompt }] },
  ];
  const res = await httpFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: p.systemPrompt }] },
      contents,
      generationConfig: { maxOutputTokens: p.maxTokens ?? 700 },
    }),
  });
  if (res.status === 401 || res.status === 403) throw new Error(i18n.t("serviceErrors.geminiInvalid"));
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text: string }> } }>;
  };
  return json.candidates?.[0]?.content?.parts?.map((p) => p.text).join("\n") ?? "";
}
