import { describe, it, expect } from "vitest";
import type { Champion } from "../types/champion";
import { liveBuildContext, type ItemInfo, type LivePlayerLike } from "./liveBuildContext";

const champ = (name: string, tags: string[]) => ({ name, tags }) as unknown as Champion;
const me = champ("Garen", ["Fighter", "Tank"]);
const ahri = champ("Ahri", ["Mage", "Assassin"]);
const player = (championName: string, kills: number, deaths: number, items: number[] = []): LivePlayerLike => ({
  championName,
  scores: { kills, deaths },
  items: items.map((itemID) => ({ itemID })),
});
// Maw of Malmortius (3156) = Hexdrinker-like part (3155, 1300) + Long Sword (1036, 350).
const ITEMS: Record<number, ItemInfo> = {
  3156: { goldTotal: 2800, from: [3155, 1036], onRift: true },
  3155: { goldTotal: 1300, from: [1036], onRift: true },
  1036: { goldTotal: 350, from: [], onRift: true },
  4401: { goldTotal: 2800, from: [], onRift: true },
  6333: { goldTotal: 3300, from: [], onRift: true },
};
const base = {
  me: player("Garen", 1, 1),
  myChampion: me,
  myTeamKills: 10,
  theirKills: 10,
  enemies: [] as LivePlayerLike[],
  championOf: (p: LivePlayerLike) => (p.championName === "Ahri" ? ahri : undefined),
  gold: 0,
  target: null,
  itemInfo: (id: number) => ITEMS[id] ?? null,
};

describe("liveBuildContext", () => {
  it("reads ahead / behind from the kill lead", () => {
    expect(liveBuildContext({ ...base, myTeamKills: 16 }).state).toBe("ahead");
    expect(liveBuildContext({ ...base, theirKills: 15 }).state).toBe("behind");
    expect(liveBuildContext(base).state).toBe("even");
  });

  it("answers a fed enemy by the damage their items deal", () => {
    // Ahri with Rabadon (3089) deals magic damage; Garen (Fighter first) gets Maw.
    const ctx = liveBuildContext({ ...base, enemies: [player("Ahri", 8, 1, [3089])] });
    expect(ctx.fed).toMatchObject({ name: "Ahri", kills: 8, deaths: 1, damage: "ap" });
    expect(ctx.defensive).toEqual({ itemId: 3156, vs: "ap" });
  });

  it("buys the biggest piece of the target the gold pays for", () => {
    const ctx = liveBuildContext({ ...base, enemies: [player("Ahri", 8, 1, [3089])], gold: 1400 });
    expect(ctx.nextBuy).toEqual({ itemId: 3155, price: 1300, target: 3156 });
    const owned = liveBuildContext({ ...base, me: player("Garen", 1, 1, [3155]), enemies: [player("Ahri", 8, 1, [3089])], gold: 400 });
    expect(owned.nextBuy).toEqual({ itemId: 1036, price: 350, target: 3156 });
  });

  it("says nothing defensive when even and nobody is fed", () => {
    const ctx = liveBuildContext({ ...base, enemies: [player("Ahri", 2, 2, [3089])] });
    expect(ctx.fed).toBeNull();
    expect(ctx.defensive).toBeNull();
    expect(ctx.nextBuy).toBeNull();
  });
});
