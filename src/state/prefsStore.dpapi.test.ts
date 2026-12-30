import { describe, it, expect, vi, beforeEach } from "vitest";

// The DPAPI at-rest seam lives in loadAll/persistOne; exercise it through the
// store's public API with the Tauri layer mocked.
const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

const selectMock = vi.fn();
const executeMock = vi.fn();
vi.mock("../db/client", () => ({
  isTauri: () => true,
  getDb: async () => ({ select: selectMock, execute: executeMock }),
}));

import { usePrefsStore } from "./prefsStore";

const row = (key: string, value: unknown) => ({ key, value: JSON.stringify(value) });

describe("prefs BYO-key encryption at rest (DPAPI seam)", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    selectMock.mockReset();
    executeMock.mockReset();
    executeMock.mockResolvedValue({});
  });

  it("decrypts dpapi:-prefixed keys on load and passes legacy plaintext through", async () => {
    selectMock.mockResolvedValue([
      row("groqApiKey", "dpapi:QkxPQg=="),
      row("geminiApiKey", "gsk_legacy_plain"), // pre-migration row
      row("showSuggestions", true),
    ]);
    invokeMock.mockImplementation(async (cmd: unknown) =>
      cmd === "dpapi_unprotect" ? "gsk_decrypted" : ""
    );

    await usePrefsStore.getState().load();
    const p = usePrefsStore.getState().prefs;
    expect(p.groqApiKey).toBe("gsk_decrypted");
    expect(p.geminiApiKey).toBe("gsk_legacy_plain");
    expect(invokeMock).toHaveBeenCalledWith("dpapi_unprotect", {
      ciphertextB64: "QkxPQg==",
    });
  });

  // A key saved in plaintext by an older version stayed readable on disk until
  // the player saved it again (found on a real install, 2026-11-18).
  it("encrypts a legacy plaintext key on load, and leaves encrypted ones alone", async () => {
    selectMock.mockResolvedValue([
      row("groqApiKey", "gsk_legacy_plain"),
      row("geminiApiKey", "dpapi:QkxPQg=="),
      row("anthropicApiKey", ""),
    ]);
    invokeMock.mockImplementation(async (cmd: unknown) =>
      cmd === "dpapi_protect" ? "RU5D" : "decrypted"
    );

    await usePrefsStore.getState().load();

    expect(usePrefsStore.getState().prefs.groqApiKey).toBe("gsk_legacy_plain");
    expect(executeMock.mock.calls.filter(([, v]) => /ApiKey/.test(JSON.stringify(v)))).toHaveLength(1);
    expect(executeMock).toHaveBeenCalledWith("UPDATE preferences SET value = $1 WHERE key = $2", [
      JSON.stringify("dpapi:RU5D"),
      "groqApiKey",
    ]);
  });

  it("resets the key to empty when the blob can't be decrypted (fail closed)", async () => {
    selectMock.mockResolvedValue([row("groqApiKey", "dpapi:corrupt")]);
    invokeMock.mockRejectedValue(new Error("CryptUnprotectData: bad blob"));

    await usePrefsStore.getState().load();
    expect(usePrefsStore.getState().prefs.groqApiKey).toBe("");
  });

  it("encrypts a secret pref on save (dpapi: marker lands in the DB)", async () => {
    selectMock.mockResolvedValue([]);
    await usePrefsStore.getState().load();
    invokeMock.mockResolvedValue("RU5DUllQVEVE");

    await usePrefsStore.getState().set("groqApiKey", "gsk_new_secret");

    expect(invokeMock).toHaveBeenCalledWith("dpapi_protect", {
      plaintext: "gsk_new_secret",
    });
    const calls = executeMock.mock.calls;
    const [, params] = calls[calls.length - 1];
    expect(params[0]).toBe("groqApiKey");
    expect(JSON.parse(params[1])).toBe("dpapi:RU5DUllQVEVE");
  });

  it("does NOT encrypt non-secret prefs", async () => {
    selectMock.mockResolvedValue([]);
    await usePrefsStore.getState().load();

    await usePrefsStore.getState().set("showSuggestions", false);

    expect(invokeMock).not.toHaveBeenCalledWith("dpapi_protect", expect.anything());
    const calls = executeMock.mock.calls;
    const [, params] = calls[calls.length - 1];
    expect(JSON.parse(params[1])).toBe(false);
  });
});

describe("Windows can't encrypt right now", () => {
  const KEY = "canario-groq-0000";
  beforeEach(() => {
    selectMock.mockReset().mockResolvedValue([]);
    executeMock.mockReset().mockResolvedValue({});
    invokeMock.mockReset().mockRejectedValue(new Error(`CryptProtectData: ${KEY}`));
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("the key is not written, and neither the error nor the console repeats it", async () => {
    await usePrefsStore.getState().load();
    executeMock.mockClear();
    const e = (await usePrefsStore.getState().set("groqApiKey", KEY).catch((x: unknown) => x)) as Error;
    expect(e).toBeInstanceOf(Error);
    expect(e.message + e.stack).not.toContain(KEY);
    expect(vi.mocked(console.warn).mock.calls.flat().map(String).join()).not.toContain(KEY);
    expect(executeMock).not.toHaveBeenCalled();
  });

  it("an empty answer is a failure too", async () => {
    invokeMock.mockReset().mockResolvedValue("");
    await usePrefsStore.getState().load();
    executeMock.mockClear();
    await expect(usePrefsStore.getState().set("groqApiKey", `${KEY}-2`)).rejects.toThrow();
    expect(executeMock).not.toHaveBeenCalled();
  });

  it("a bare key of an older version still loads, and the row is left alone", async () => {
    selectMock.mockResolvedValue([row("groqApiKey", KEY), row("showSuggestions", false)]);
    await usePrefsStore.getState().load();
    expect(usePrefsStore.getState().prefs).toMatchObject({ groqApiKey: KEY, showSuggestions: false });
    expect(JSON.stringify(executeMock.mock.calls)).not.toContain(KEY);
  });
});
