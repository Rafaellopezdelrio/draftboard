import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const win = {
  isVisible: vi.fn(async () => false),
  isMinimized: vi.fn(async () => false),
  show: vi.fn(async () => {}),
  unminimize: vi.fn(async () => {}),
};
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win }));

import { entersChampSelect, revealMainWindow, useRevealOnChampSelect } from "./useRevealOnChampSelect";

describe("entersChampSelect", () => {
  it("only on the step into champ select", () => {
    expect(entersChampSelect("Lobby", "ChampSelect")).toBe(true);
    expect(entersChampSelect(null, "ChampSelect")).toBe(true);
    expect(entersChampSelect("ChampSelect", "ChampSelect")).toBe(false);
    expect(entersChampSelect("ChampSelect", "InProgress")).toBe(false);
    expect(entersChampSelect("Lobby", "Matchmaking")).toBe(false);
  });
});

describe("revealMainWindow", () => {
  beforeEach(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    for (const f of Object.values(win)) f.mockClear();
    win.isVisible.mockResolvedValue(false);
    win.isMinimized.mockResolvedValue(false);
  });
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("hidden in the tray: shows it", async () => {
    await revealMainWindow();
    expect(win.show).toHaveBeenCalledTimes(1);
    expect(win.unminimize).not.toHaveBeenCalled();
  });

  it("minimized: brings it back", async () => {
    win.isVisible.mockResolvedValue(true);
    win.isMinimized.mockResolvedValue(true);
    await revealMainWindow();
    expect(win.unminimize).toHaveBeenCalledTimes(1);
  });

  it("already on screen: leaves it alone", async () => {
    win.isVisible.mockResolvedValue(true);
    await revealMainWindow();
    expect(win.show).not.toHaveBeenCalled();
  });

  it("the hook reveals once per champ select, so closing it sticks", async () => {
    const { rerender } = renderHook(({ phase }) => useRevealOnChampSelect(phase), {
      initialProps: { phase: "Lobby" as string | null },
    });
    await act(async () => rerender({ phase: "ChampSelect" }));
    await act(async () => rerender({ phase: "ChampSelect" }));
    expect(win.show).toHaveBeenCalledTimes(1);
    await act(async () => rerender({ phase: "Lobby" }));
    await act(async () => rerender({ phase: "ChampSelect" }));
    expect(win.show).toHaveBeenCalledTimes(2);
  });
});
