// Nothing with player data or typed text leaves the PC until the CURRENT legal
// notice is accepted. The real guard and the real senders; only the network is
// fake, and it must stay untouched.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.unmock("./termsConsent");
const net = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: net.fetch }));

import { requireTerms, shareTermsAnswer, termsAccepted, termsAcceptedInMainWindow } from "./termsConsent";
import { getAccountByRiotId, setRiotProxyUrl } from "./riotApi";
import { callAi } from "./aiProvider";
import { syncPersonalData } from "./personalDataSync";
import { trackUsage } from "./reports";
import { DEFAULT_PREFS, usePrefsStore, type Preferences } from "../state/prefsStore";
import { TERMS_VERSION } from "../config";

const initial = usePrefsStore.getState();
function prefs(over: Partial<Preferences>, loaded = true) {
  usePrefsStore.setState({ prefs: { ...DEFAULT_PREFS, ...over }, loaded });
}
const NOW = { termsAcceptedAt: 1, termsAcceptedVersion: TERMS_VERSION };

beforeEach(() => {
  net.fetch.mockReset().mockRejectedValue(new Error("network used"));
  vi.stubGlobal("fetch", net.fetch);
  setRiotProxyUrl("https://proxy.test");
});
afterEach(() => {
  usePrefsStore.setState(initial, true);
  vi.unstubAllGlobals();
});

describe("legal notice guard", () => {
  it.each<[string, Partial<Preferences>, boolean]>([
    ["never accepted", {}, true],
    ["an older notice accepted", { termsAcceptedAt: 1, termsAcceptedVersion: TERMS_VERSION - 1 }, true],
    ["a version without a date", { termsAcceptedVersion: TERMS_VERSION }, true],
    ["preferences not read yet", NOW, false],
  ])("nothing goes out: %s", async (_name, p, loaded) => {
    prefs(p, loaded);
    expect(() => requireTerms()).toThrow(/Legal notice/);
    await expect(getAccountByRiotId({ apiKey: "", region: "euw1" } as never, "Ana", "EUW")).rejects.toThrow(/Legal notice/);
    await expect(callAi({ provider: "groq", apiKey: "", systemPrompt: "s", userPrompt: "hola" })).rejects.toThrow(/Legal notice/);
    await expect(syncPersonalData()).rejects.toThrow(/Legal notice/);
    expect(net.fetch).not.toHaveBeenCalled();
  });

  it("goes out once the current notice is accepted", async () => {
    prefs(NOW);
    expect(termsAccepted(usePrefsStore.getState().prefs)).toBe(true);
    await expect(callAi({ provider: "groq", apiKey: "", systemPrompt: "s", userPrompt: "hola" })).rejects.not.toThrow(/Legal notice/);
    expect(net.fetch).toHaveBeenCalled();
  });

  it("the default preferences accept nothing and share nothing", () => {
    expect(termsAccepted(DEFAULT_PREFS)).toBe(false);
    expect(DEFAULT_PREFS.telemetryEnabled).toBe(false);
  });

  it("the in-game window only follows an acceptance of the current notice", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    expect(termsAcceptedInMainWindow()).toBe(false);
    shareTermsAnswer(true);
    expect(termsAcceptedInMainWindow()).toBe(true);
    store.set("draftboard:terms-ok", String(TERMS_VERSION - 1));
    expect(termsAcceptedInMainWindow()).toBe(false);
    shareTermsAnswer(false);
    expect(store.size).toBe(0);
  });

  it("an old yes to telemetry counts nothing while the new notice waits", () => {
    const store = new Map([["draftboard:telemetry", "true"], ["draftboard:terms-ok", String(TERMS_VERSION - 1)]]);
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    net.fetch.mockResolvedValue({ ok: true });
    trackUsage("open");
    expect(net.fetch).not.toHaveBeenCalled();
    expect(store.has("draftboard:install-id")).toBe(false);
    shareTermsAnswer(true);
    trackUsage("open");
    expect(net.fetch).toHaveBeenCalledTimes(1);
  });
});
