// onlyRealItems: summoner spells op.gg sends in the item shape never reach
// the build (they showed as blank slots in the in-game item set).

import { describe, it, expect } from "vitest";
import { onlyRealItems, type OpggBuild, type OpggBuildPath } from "./opggBuilds";

const path = (ids: number[]): OpggBuildPath => ({ ids, names: [], play: 100, win: 50, pickRate: 0.2 });

describe("onlyRealItems", () => {
  it("drops options holding a summoner spell id and keeps the real items", () => {
    const build = {
      coreItems: [path([3078, 3071, 6333])],
      boots: [path([3047])],
      starterItems: [path([1102, 2003])],
      fourthItems: [path([3026])],
      fifthItems: [path([3031])],
      sixthItems: [path([4, 11]), path([3142])],
      runes: [],
      skills: [],
      strongCounters: [],
      weakCounters: [],
      summonerSpells: [{ ids: [4, 11], pickRate: 0.9 }],
    } as unknown as OpggBuild;
    const out = onlyRealItems(build);
    expect(out.sixthItems.map((p) => p.ids)).toEqual([[3142]]);
    expect(out.coreItems).toEqual(build.coreItems);
    expect(out.starterItems).toEqual(build.starterItems);
    // Spells themselves stay where they belong.
    expect(out.summonerSpells).toEqual(build.summonerSpells);
  });

  it("copes with a list the server left out", () => {
    const out = onlyRealItems({ coreItems: [path([3078, 3071, 6333])] } as unknown as OpggBuild);
    expect(out.sixthItems).toEqual([]);
  });
});
