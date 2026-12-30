import { describe, expect, it, vi } from "vitest";
import type { Champion, ChampionDb } from "../types/champion";
import type { LiveGamePlayer } from "../services/liveClient";
import { livePurchases } from "./livePurchases";

vi.mock("../services/itemMeta", () => ({
  getItemMeta: (_patch: string, id: number) => {
    const tags: Record<number, string[]> = {
      3031: ["CriticalStrike"], 3089: ["SpellDamage"], 6672: ["AttackSpeed", "OnHit"],
      1042: ["AttackSpeed"], 3143: [], 3110: [], 2504: [], 4401: [],
    };
    return tags[id] && { tags: tags[id], name: String(id), onRift: true, finished: id !== 1042, goldTotal: 3000 };
  },
}));

const tank = { id: "Ornn", name: "Ornn", tags: ["Tank"] } as Champion;
const db = {
  patch: "16.24.1",
  champions: Object.fromEntries(["Jinx", "Caitlyn", "Syndra", "Cassiopeia", "Unknown"].map(id => [id, { name: id, id }])),
} as ChampionDb;
const player = (championName: string, ids: number[], kills = 7, deaths = 1) =>
  ({ championName, scores: { kills, deaths }, items: ids.map(itemID => ({ itemID })) }) as LiveGamePlayer;
const choose = (...enemies: LiveGamePlayer[]) =>
  livePurchases(db, tank, player("Ornn", []), enemies, 900, 11).defense?.itemId;

describe("live tank purchases", () => {
  it("uses the carry's lead as well as crit items", () => {
    expect(choose(player("Jinx", [3031]))).toBe(3143);
    expect(choose(player("Jinx", [3031], 1, 7))).toBeUndefined();
    expect(choose(player("Jinx", [3031], 3, 2), player("Caitlyn", [3031], 3, 1))).toBe(3143);
  });
  it("prefers Frozen Heart against rapid attacks, not a cheap component", () => {
    expect(choose(player("Jinx", [6672]), player("Caitlyn", [3031], 1, 6))).toBe(3110);
    expect(choose(player("Jinx", [1042]))).toBeUndefined();
  });
  it("distinguishes burst and sustained damage even with identical AP items", () => {
    expect(choose(player("Syndra", [3089]))).toBe(2504);
    expect(choose(player("Cassiopeia", [3089]))).toBe(4401);
    expect(choose(player("Unknown", [3089]))).toBeUndefined();
  });
  it("does not break conflicting leads by roster order", () => {
    const a = player("Syndra", [3089]);
    const b = player("Jinx", [3031]);
    expect(choose(a, b)).toBeUndefined();
    expect(choose(b, a)).toBeUndefined();
  });
});
