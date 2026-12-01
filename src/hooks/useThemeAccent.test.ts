import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useSharedAccent, useThemeAccent } from "./useThemeAccent";
import { usePrefsStore, DEFAULT_PREFS } from "../state/prefsStore";
import { SHARED_ACCENT_KEY } from "../services/accentColor";

const store = new Map<string, string>();
const accent = () => document.documentElement.style.getPropertyValue("--color-accent");

describe("brand colour across windows", () => {
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    document.documentElement.removeAttribute("style");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("the main window applies the saved colour and shares it once prefs are loaded", () => {
    usePrefsStore.setState({ prefs: { ...DEFAULT_PREFS, accentTheme: "#2ecc71" }, loaded: false });
    const { rerender } = renderHook(() => useThemeAccent());
    expect(accent()).toBe("#2ecc71");
    expect(store.has(SHARED_ACCENT_KEY)).toBe(false);
    act(() => usePrefsStore.setState({ loaded: true }));
    rerender();
    expect(store.get(SHARED_ACCENT_KEY)).toBe("#2ecc71");
  });

  it("an in-game window takes the shared colour and follows changes", () => {
    store.set(SHARED_ACCENT_KEY, "#ff6b8a");
    renderHook(() => useSharedAccent());
    expect(accent()).toBe("#ff6b8a");
    store.set(SHARED_ACCENT_KEY, "#7b6dff");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: SHARED_ACCENT_KEY }));
    });
    // Violet is the default: App.css carries it, nothing inline.
    expect(accent()).toBe("");
  });
});
