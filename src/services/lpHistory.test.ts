import { describe, it, expect, beforeEach, vi } from "vitest";
import { ladderValue, loadLpHistory, lpSummary, recordLp } from "./lpHistory";

// The test DOM has no localStorage here: a plain in-memory one.
const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

describe("lpHistory", () => {
  beforeEach(() => localStorage.clear());

  it("puts every rank on one LP scale", () => {
    expect(ladderValue({ tier: "IRON", division: "IV", lp: 0 })).toBe(0);
    expect(ladderValue({ tier: "GOLD", division: "II", lp: 50 })).toBe(3 * 400 + 200 + 50);
    expect(ladderValue({ tier: "MASTER", division: "I", lp: 120 })).toBe(2800 + 120);
    expect(ladderValue({ tier: "GRANDMASTER", division: "I", lp: 500 })).toBe(2800 + 500);
  });

  it("stores a point only when the rank changed, per account and queue", () => {
    recordLp("me", "solo", { tier: "GOLD", division: "IV", lp: 80 }, 1);
    recordLp("me", "solo", { tier: "GOLD", division: "IV", lp: 80 }, 2);
    recordLp("me", "solo", { tier: "GOLD", division: "III", lp: 10 }, 3);
    recordLp("me", "flex", { tier: "SILVER", division: "I", lp: 5 }, 4);
    recordLp("smurf", "solo", { tier: "IRON", division: "I", lp: 5 }, 5);
    recordLp("me", "solo", { tier: "NONE", division: "", lp: 0 }, 6);
    expect(loadLpHistory("me", "solo").map((p) => p.t)).toEqual([1, 3]);
    expect(loadLpHistory("me", "flex")).toHaveLength(1);
    expect(loadLpHistory("smurf", "solo")).toHaveLength(1);
  });

  it("sums up the change since the first point and the peak", () => {
    const pts = [
      { t: 1, tier: "GOLD", division: "IV", lp: 80 },
      { t: 2, tier: "GOLD", division: "III", lp: 30 },
      { t: 3, tier: "GOLD", division: "IV", lp: 90 },
    ];
    expect(lpSummary(pts)).toEqual({ delta: 10, since: 1, changes: 2, peak: pts[1] });
    expect(lpSummary([])).toBeNull();
  });

  it("ignores broken stored data", () => {
    localStorage.setItem("draftboard:lp-history:solo:me", "{oops");
    expect(loadLpHistory("me", "solo")).toEqual([]);
  });
});
