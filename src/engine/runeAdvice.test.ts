import { describe, it, expect } from "vitest";
import { adaptRunePage, runeAdvice } from "./runeAdvice";
import type { Champion } from "../types/champion";

function ch(name: string, tags: Champion["tags"]): Champion {
  return {
    id: name,
    key: "1",
    name,
    title: "",
    iconUrl: "",
    splashUrl: "",
    tags,
    roles: [],
    archetypes: [],
  };
}

const me = ch("Ahri", ["Mage"]); // squishy

describe("runeAdvice", () => {
  it("returns nothing before there are enemies", () => {
    expect(runeAdvice(me, [])).toEqual([]);
  });

  it("suggests MR vs an AP-heavy comp", () => {
    const enemies = [ch("Lux", ["Mage"]), ch("Syndra", ["Mage"]), ch("Brand", ["Mage"])];
    expect(runeAdvice(me, enemies)).toContain("runeAdvice.apHeavy");
  });

  it("suggests armor + Bone Plating vs an AD-heavy comp", () => {
    const enemies = [ch("Jinx", ["Marksman"]), ch("Garen", ["Fighter"]), ch("Riven", ["Fighter"])];
    expect(runeAdvice(me, enemies)).toContain("runeAdvice.adHeavy");
  });

  it("suggests sustain vs poke", () => {
    const enemies = [ch("Xerath", []), ch("Ziggs", [])];
    expect(runeAdvice(me, enemies)).toContain("runeAdvice.poke");
  });

  it("suggests tenacity vs heavy CC for a squishy champ", () => {
    const enemies = [ch("Leona", []), ch("Nautilus", [])];
    expect(runeAdvice(me, enemies)).toContain("runeAdvice.ccHeavy");
  });

  it("falls back to a neutral tip for a balanced comp", () => {
    expect(runeAdvice(me, [ch("Garen", ["Fighter"])])[0]).toBe("runeAdvice.balanced");
  });

  it("caps at 3 tips", () => {
    const enemies = [
      ch("Lux", ["Mage"]),
      ch("Syndra", ["Mage"]),
      ch("Brand", ["Mage"]),
      ch("Xerath", []),
      ch("Leona", []),
      ch("Nautilus", []),
    ];
    expect(runeAdvice(me, enemies).length).toBeLessThanOrEqual(3);
  });
});

describe("adaptRunePage", () => {
  // Conqueror page, Resolve secondary: Second Wind + Overgrowth.
  const page = {
    primaryStyleId: 8000,
    subStyleId: 8400,
    selectedPerkIds: [8010, 9111, 9104, 8299, 8444, 8451, 5005, 5008, 5011],
  };
  const poke = [ch("Xerath", ["Mage"]), ch("Ziggs", ["Mage"]), ch("Garen", ["Fighter"])];
  const cc = [ch("Leona", ["Tank", "Support"]), ch("Nautilus", ["Tank", "Support"]), ch("Garen", ["Fighter"])];
  const ad = [ch("Garen", ["Fighter"]), ch("Darius", ["Fighter"]), ch("Jinx", ["Marksman"])];

  it("leaves the page alone with fewer than 3 enemies", () => {
    expect(adaptRunePage(page, poke.slice(0, 2)).changes).toEqual([]);
  });

  it("keeps Second Wind vs poke and swaps the same Resolve row vs heavy AD", () => {
    expect(adaptRunePage(page, poke).changes).toEqual([]);
    const out = adaptRunePage(page, ad);
    expect(out.changes).toEqual([{ from: 8444, to: 8473, reasonKey: "runeAdvice.why.ad" }]);
    expect(out.page.selectedPerkIds[4]).toBe(8473);
  });

  it("takes Unflinching and the tenacity shard vs heavy crowd control", () => {
    const out = adaptRunePage(page, cc);
    expect(out.changes.map((c) => c.to)).toEqual([8242, 5013]);
    expect(out.page.selectedPerkIds).toEqual([8010, 9111, 9104, 8299, 8444, 8242, 5005, 5008, 5013]);
  });

  it("only swaps runes of trees the page uses", () => {
    const noResolve = { ...page, subStyleId: 8300, selectedPerkIds: [8010, 9111, 9104, 8299, 8304, 8347, 5005, 5008, 5011] };
    expect(adaptRunePage(noResolve, cc).changes).toEqual([{ from: 5011, to: 5013, reasonKey: "runeAdvice.why.cc" }]);
  });
});
