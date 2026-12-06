// Regression guard for report #14: picking an autofill suggestion fires a
// keydown whose `key` is undefined, which used to throw in the handler.

import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useGlobalShortcut } from "./useKeyboardShortcuts";

describe("useGlobalShortcut", () => {
  it("ignores keydown events without a key (autofill)", () => {
    const cb = vi.fn();
    renderHook(() => useGlobalShortcut({ key: "k", ctrl: true }, cb));
    const ev = new KeyboardEvent("keydown");
    Object.defineProperty(ev, "key", { value: undefined });
    expect(() => window.dispatchEvent(ev)).not.toThrow();
    expect(cb).not.toHaveBeenCalled();
  });

  it("still fires on the matching combo", () => {
    const cb = vi.fn();
    renderHook(() => useGlobalShortcut({ key: "k", ctrl: true }, cb));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "K", ctrlKey: true }));
    expect(cb).toHaveBeenCalledTimes(1);
  });
});
