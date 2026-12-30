import { describe, it, expect, vi, beforeEach } from "vitest";

// Control the HTTP layer. aiProvider's httpFetch routes through
// @tauri-apps/plugin-http's `fetch` when running under Tauri, and the test
// setup marks __TAURI_INTERNALS__ present — so override that module here with
// a controllable mock (this file's vi.mock wins over the setup's).
const httpFetchMock = vi.fn();
vi.mock("@tauri-apps/plugin-http", () => ({
  fetch: (...args: unknown[]) => httpFetchMock(...args),
}));

// Proxy URL drives the keyless Groq-via-proxy path; default off (direct).
let proxyUrl: string | null = null;
vi.mock("./riotApi", () => ({
  getRiotProxyUrl: () => proxyUrl,
}));

import { callAi, aiReady, type AiCallParams } from "./aiProvider";

describe("aiReady — can an AI call go out?", () => {
  beforeEach(() => {
    proxyUrl = null;
  });

  it("any provider is ready with a non-blank key", () => {
    expect(aiReady("groq", "gsk", "")).toBe(true);
    expect(aiReady("gemini", "gem", "")).toBe(true);
    expect(aiReady("anthropic", "sk-ant", "")).toBe(true);
    expect(aiReady("groq", "   ", "")).toBe(false);
  });

  it("groq is ready without a key when a proxy is set; other providers are not", () => {
    expect(aiReady("groq", "", "https://proxy.test")).toBe(true);
    expect(aiReady("groq", null, "  ")).toBe(false);
    expect(aiReady("gemini", "", "https://proxy.test")).toBe(false);
    expect(aiReady("anthropic", "", "https://proxy.test")).toBe(false);
  });

  it("falls back to the live proxy URL when none is passed", () => {
    expect(aiReady("groq", "")).toBe(false);
    proxyUrl = "https://proxy.test";
    expect(aiReady("groq", "")).toBe(true);
  });
});

/** Build a minimal Response-shaped object the provider code reads. */
function res(status: number, body: unknown) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

const base: Omit<AiCallParams, "provider"> = {
  apiKey: "k-123",
  systemPrompt: "sys",
  userPrompt: "hi",
};

describe("callAi — provider dispatch + parsing + error mapping", () => {
  beforeEach(() => {
    proxyUrl = null;
    httpFetchMock.mockReset();
  });

  it("groq (direct): posts to the Groq endpoint with a Bearer key and returns the content", async () => {
    httpFetchMock.mockResolvedValue(
      res(200, { choices: [{ message: { content: "groq says hi" } }] })
    );
    const out = await callAi({ ...base, provider: "groq" });
    expect(out).toBe("groq says hi");
    const [url, init] = httpFetchMock.mock.calls[0];
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer k-123");
  });

  it("no connection: plain message instead of 'TypeError: Failed to fetch'", async () => {
    proxyUrl = "https://proxy.test";
    httpFetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(callAi({ ...base, apiKey: "", provider: "groq" })).rejects.toThrow(
      "No hay conexión con la IA. Revisa tu internet o inténtalo en un rato."
    );
    httpFetchMock.mockRejectedValue("error sending request for url (https://proxy.test/groq/...)");
    await expect(callAi({ ...base, apiKey: "", provider: "groq" })).rejects.toThrow("No hay conexión con la IA");
  });

  it("an answer with an error status keeps its own message", async () => {
    httpFetchMock.mockResolvedValue(res(401, { error: "bad key" }));
    await expect(callAi({ ...base, provider: "groq" })).rejects.not.toThrow("No hay conexión");
  });

  it("anthropic: posts to the Anthropic endpoint with x-api-key and joins text blocks", async () => {
    httpFetchMock.mockResolvedValue(
      res(200, {
        content: [
          { type: "text", text: "line1" },
          { type: "thinking", text: "ignored" },
          { type: "text", text: "line2" },
        ],
      })
    );
    const out = await callAi({ ...base, provider: "anthropic" });
    expect(out).toBe("line1\nline2");
    const [url, init] = httpFetchMock.mock.calls[0];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("k-123");
  });

  it("gemini: sends the key in a header, never in the address, and extracts candidate text", async () => {
    httpFetchMock.mockResolvedValue(
      res(200, { candidates: [{ content: { parts: [{ text: "gemini out" }] } }] })
    );
    const out = await callAi({ ...base, provider: "gemini" });
    expect(out).toBe("gemini out");
    const [url, init] = httpFetchMock.mock.calls[0];
    expect(url).toContain("generativelanguage.googleapis.com");
    expect(url).not.toContain("k-123");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("k-123");
  });

  it("maps 401 to an invalid-key error and 429 to a rate-limit error (groq)", async () => {
    httpFetchMock.mockResolvedValue(res(401, {}));
    await expect(callAi({ ...base, provider: "groq" })).rejects.toThrow(/Groq inválida/i);

    httpFetchMock.mockResolvedValue(res(429, {}));
    await expect(callAi({ ...base, provider: "groq" })).rejects.toThrow(/Rate limit Groq/i);
  });

  it("throws a 'need an API key' error when no key and no proxy", async () => {
    await expect(
      callAi({ ...base, apiKey: "", provider: "groq" })
    ).rejects.toThrow(/Necesitas una API key/i);
    expect(httpFetchMock).not.toHaveBeenCalled();
  });

  it("uses the keyless proxy path for groq when a proxy URL is set", async () => {
    proxyUrl = "https://proxy.example";
    httpFetchMock.mockResolvedValue(
      res(200, { choices: [{ message: { content: "via proxy" } }] })
    );
    const out = await callAi({ ...base, apiKey: "", provider: "groq" });
    expect(out).toBe("via proxy");
    const [url] = httpFetchMock.mock.calls[0];
    expect(url).toBe("https://proxy.example/groq/openai/v1/chat/completions");
  });
});

// Live 2026-10-29: Groq retired llama-3.3-70b-versatile and the AI coach went
// silent ("The model ... does not exist"). The model list now falls through.
describe("callAi — Groq model fallback", () => {
  beforeEach(() => {
    proxyUrl = "https://proxy.test";
    httpFetchMock.mockReset();
  });

  const modelOf = (call: unknown[]) => JSON.parse((call[1] as { body: string }).body).model;

  it("moves to the next model when one is retired", async () => {
    httpFetchMock
      .mockResolvedValueOnce(res(404, { error: { code: "model_not_found", message: "The model `openai/gpt-oss-120b` does not exist" } }))
      .mockResolvedValueOnce(res(200, { choices: [{ message: { content: "qwen answers" } }] }));
    await expect(callAi({ ...base, provider: "groq" })).resolves.toBe("qwen answers");
    expect(httpFetchMock.mock.calls.map(modelOf)).toEqual(["openai/gpt-oss-120b", "qwen/qwen3.8-27b"]);
  });

  it("asks reasoning models for short thinking", async () => {
    httpFetchMock.mockResolvedValue(res(200, { choices: [{ message: { content: "ok" } }] }));
    await callAi({ ...base, provider: "groq" });
    expect(JSON.parse(httpFetchMock.mock.calls[0][1].body).reasoning_effort).toBe("low");
  });

  it("moves to the next model when Groq's per-model limit is hit (limits are per model)", async () => {
    httpFetchMock
      .mockResolvedValueOnce(res(429, { error: { code: "rate_limit_exceeded", message: "Rate limit reached ... tokens per minute (TPM): Limit 8000" } }))
      .mockResolvedValueOnce(res(200, { choices: [{ message: { content: "second model" } }] }));
    await expect(callAi({ ...base, provider: "groq" })).resolves.toBe("second model");
    expect(httpFetchMock.mock.calls.map(modelOf)).toEqual(["openai/gpt-oss-120b", "qwen/qwen3.8-27b"]);
  });

  it("stops at our proxy's own per-IP limit (another model would not help)", async () => {
    httpFetchMock.mockResolvedValue(res(429, { error: "Rate limit exceeded. Slow down.", retryAfter: 60 }));
    await expect(callAi({ ...base, provider: "groq" })).rejects.toThrow();
    expect(httpFetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends a temperature only when asked", async () => {
    httpFetchMock.mockResolvedValue(res(200, { choices: [{ message: { content: "ok" } }] }));
    await callAi({ ...base, provider: "groq" });
    await callAi({ ...base, provider: "groq", temperature: 0.3 });
    expect(JSON.parse(httpFetchMock.mock.calls[0][1].body).temperature).toBeUndefined();
    expect(JSON.parse(httpFetchMock.mock.calls[1][1].body).temperature).toBe(0.3);
  });

  it("does not fall through on other 400s and surfaces the error", async () => {
    httpFetchMock.mockResolvedValue(res(400, { error: { code: "context_length_exceeded" } }));
    await expect(callAi({ ...base, provider: "groq" })).rejects.toThrow(/AI Coach \(400\).*context_length_exceeded/);
    expect(httpFetchMock).toHaveBeenCalledTimes(1);
  });
});
