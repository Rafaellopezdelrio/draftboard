import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useRetryTick } from "./useRetryTick";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe("useRetryTick", () => {
  it("does nothing while there is nothing to retry", () => {
    const { result } = renderHook(() => useRetryTick(null, "Ahri:MIDDLE"));
    pass(3_600_000);
    expect(result.current).toBe(0);
  });

  it("asks again later and later, and gives up in the end", () => {
    const { result, rerender } = renderHook(({ f }) => useRetryTick(f, "Ahri:MIDDLE"), { initialProps: { f: {} as object } });
    const waits: number[] = [];
    for (let i = 0; i < 7; i++) {
      const before = result.current;
      let waited = 0;
      while (result.current === before && waited < 300_000) {
        pass(5_000);
        waited += 5_000;
      }
      waits.push(waited / 1000);
      rerender({ f: {} }); // it failed again
    }
    expect(waits).toEqual([15, 30, 60, 120, 120, 120, 120]);
    pass(3_600_000);
    expect(result.current).toBe(7);
  });

  it("one failed answer is retried once, not over and over while the new one is on its way", () => {
    const f = {};
    const { result } = renderHook(() => useRetryTick(f, "Ahri:MIDDLE"));
    pass(3_600_000);
    expect(result.current).toBe(1);
  });

  it("stops when it works, and starts counting again for another champion", () => {
    const { result, rerender } = renderHook(({ f, k }) => useRetryTick(f, k), { initialProps: { f: {} as object | null, k: "Ahri:MIDDLE" } });
    pass(15_000);
    expect(result.current).toBe(1);
    rerender({ f: null, k: "Ahri:MIDDLE" });
    pass(3_600_000);
    expect(result.current).toBe(1);
    rerender({ f: {}, k: "Syndra:MIDDLE" });
    pass(15_000);
    expect(result.current).toBe(2);
  });
});
