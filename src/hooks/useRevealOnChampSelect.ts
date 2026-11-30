// When champ select starts and the window is hidden in the tray (started
// with Windows) or minimized, bring it up: that is when the app is useful.
// Only on the way in, so closing it during that champ select sticks until
// the next one. Rafael, 30/11: he played a Ranked 5s with the app closed.

import { useEffect, useRef } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** True only on the step into champ select. */
export function entersChampSelect(prev: string | null, next: string | null): boolean {
  return next === "ChampSelect" && prev !== "ChampSelect";
}

export async function revealMainWindow(): Promise<void> {
  if (!isTauri()) return;
  try {
    const w = getCurrentWindow();
    const [visible, minimized] = await Promise.all([w.isVisible(), w.isMinimized()]);
    if (visible && !minimized) return;
    await w.show();
    if (minimized) await w.unminimize();
  } catch {
    // A window API refusal just leaves it where it was.
  }
}

export function useRevealOnChampSelect(phase: string | null): void {
  const prev = useRef<string | null>(phase);
  useEffect(() => {
    if (entersChampSelect(prev.current, phase)) void revealMainWindow();
    prev.current = phase;
  }, [phase]);
}
