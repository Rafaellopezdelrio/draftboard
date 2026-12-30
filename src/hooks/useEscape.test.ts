import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useEscape } from "./useKeyboardShortcuts";

// Not fireEvent: it holds redraws back until the key press is over.
const press = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

it("one Escape is enough even if another listener redraws the app first", () => {
  // What a toast does: it hears Escape before the page and redraws everything,
  // so the page gets a new callback in the middle of the key press.
  let redraw = () => {};
  const toast = () => redraw();
  window.addEventListener("keydown", toast);
  const close = vi.fn();
  const { rerender, unmount } = renderHook(({ on }) => useEscape(() => close(), on), { initialProps: { on: true } });
  redraw = () => act(() => rerender({ on: true }));
  press();
  expect(close).toHaveBeenCalledTimes(1);
  redraw = () => {};
  rerender({ on: false });
  press();
  expect(close).toHaveBeenCalledTimes(1);
  unmount();
  window.removeEventListener("keydown", toast);
});

it("calls the latest callback", () => {
  const first = vi.fn(), second = vi.fn();
  const { rerender } = renderHook(({ f }) => useEscape(f), { initialProps: { f: first } });
  rerender({ f: second });
  press();
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledTimes(1);
});
