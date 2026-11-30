import { describe, expect, it } from "vitest";
import { planFromBuild, planNextPurchase, type RecipeItem } from "./buildPath";

// A small shop: Archangel's-like staff from Tear + Lost Chapter (Amp Tome
// inside), plus boots.
const SHOP: Record<number, RecipeItem> = {
  1001: { goldTotal: 300, from: [] }, // Boots
  3020: { goldTotal: 1100, from: [1001] }, // Sorcerer's Shoes (combine 800)
  1052: { goldTotal: 400, from: [] }, // Amplifying Tome
  3070: { goldTotal: 400, from: [] }, // Tear
  3802: { goldTotal: 1200, from: [1052] }, // Lost Chapter (combine 800)
  3003: { goldTotal: 2900, from: [3070, 3802] }, // Staff (combine 1300)
  3089: { goldTotal: 3600, from: [] }, // Rabadon (no recipe in this fake shop)
};
const recipe = (id: number) => SHOP[id] ?? null;

describe("planNextPurchase", () => {
  it("targets the first planned item not owned and marks owned parts", () => {
    const r = planNextPurchase({ plan: [3003, 3020, 3089], owned: [3070], gold: 500, recipe })!;
    expect(r.target).toBe(3003);
    expect(r.parts).toEqual([
      { id: 3070, cost: 0, owned: true, buyNow: false },
      { id: 3802, cost: 1200, owned: false, buyNow: false },
    ]);
    // 1300 combine + 1200 Lost Chapter - 500 gold
    expect(r.toGo).toBe(2000);
    expect(r.route.map((s) => s.current)).toEqual([true, false, false]);
  });

  it("counts an owned sub-part inside a missing part", () => {
    const r = planNextPurchase({ plan: [3003], owned: [1052], gold: 0, recipe })!;
    // Lost Chapter only needs its 800 combine on top of the owned Tome.
    expect(r.parts.find((p) => p.id === 3802)?.cost).toBe(800);
    expect(r.toGo).toBe(1300 + 400 + 800);
  });

  it("lists the parts the gold buys now, in recipe order", () => {
    const r = planNextPurchase({ plan: [3003], owned: [], gold: 1700, recipe })!;
    expect(r.parts.map((p) => p.buyNow)).toEqual([true, true]);
    expect(r.buyNowTotal).toBe(1600);
    expect(r.toGo).toBe(2900 - 1700);
  });

  it("skips finished items and moves on (boots after the first item)", () => {
    const r = planNextPurchase({ plan: [3003, 3020], owned: [3003, 1001], gold: 900, recipe })!;
    expect(r.target).toBe(3020);
    expect(r.parts).toEqual([{ id: 1001, cost: 0, owned: true, buyNow: false }]);
    expect(r.toGo).toBe(0);
    expect(r.route).toEqual([
      { id: 3003, owned: true, current: false },
      { id: 3020, owned: false, current: true },
    ]);
  });

  it("an item with no recipe is its own part", () => {
    const r = planNextPurchase({ plan: [3089], owned: [], gold: 4000, recipe })!;
    expect(r.parts).toEqual([{ id: 3089, cost: 3600, owned: false, buyNow: true }]);
    expect(r.toGo).toBe(0);
  });

  it("returns null when the whole plan is owned or the item is unknown", () => {
    expect(planNextPurchase({ plan: [3003], owned: [3003], gold: 0, recipe })).toBeNull();
    expect(planNextPurchase({ plan: [9999], owned: [], gold: 0, recipe })).toBeNull();
  });
});

describe("planFromBuild", () => {
  it("orders first core item, boots, rest of core, then 4th-6th", () => {
    expect(
      planFromBuild({
        core: { ids: [1, 2, 3] },
        boots: { ids: [9] },
        fourth: { ids: [4, 40] },
        fifth: { ids: [5] },
        sixth: null,
      })
    ).toEqual([1, 9, 2, 3, 4, 5]);
  });
});
