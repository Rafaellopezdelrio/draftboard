import { describe, it, expect } from "vitest";
import type { Archetype, Champion, ChampionDb } from "../types/champion";
import { draftCalls } from "./teamDraftCalls";

const champ = (key: string, name: string, ...archetypes: Archetype[]) =>
  ({ key, name, archetypes }) as unknown as Champion;
const ornn = champ("516", "Ornn", "frontline", "engage");
const ahri = champ("103", "Ahri", "pick", "burst");
const db = { champions: { "516": ornn, "103": ahri } } as unknown as ChampionDb;

const base = {
  db,
  style: "engage" as const,
  pools: [{ summonerId: 1, name: "Ana", champions: [ornn] }],
  freeIds: new Set([1]),
  takenKeys: new Set<string>(),
};

describe("draftCalls", () => {
  it("takes a rival's comfort pick that fits the comp and a free teammate plays", () => {
    const out = draftCalls({ ...base, rivals: [{ player: "Kaito", championId: 516, games: 20, wins: 13 }] });
    expect(out).toEqual([expect.objectContaining({ action: "take", by: "Ana", rival: "Kaito", games: 20, wr: 65 })]);
  });

  it("bans it when it doesn't fit the comp or nobody free plays it", () => {
    const rivals = [{ player: "Nox", championId: 103, games: 10, wins: 7 }];
    expect(draftCalls({ ...base, rivals })[0]).toMatchObject({ action: "ban", rival: "Nox", wr: 70 });
    const ornnRival = [{ player: "Kaito", championId: 516, games: 20, wins: 13 }];
    expect(draftCalls({ ...base, freeIds: new Set(), rivals: ornnRival })[0].action).toBe("ban");
  });

  it("skips few games, low win rate and champions already taken", () => {
    expect(draftCalls({ ...base, rivals: [{ player: "A", championId: 103, games: 3, wins: 3 }] })).toEqual([]);
    expect(draftCalls({ ...base, rivals: [{ player: "A", championId: 103, games: 10, wins: 5 }] })).toEqual([]);
    const taken = { ...base, takenKeys: new Set(["103"]) };
    expect(draftCalls({ ...taken, rivals: [{ player: "A", championId: 103, games: 10, wins: 8 }] })).toEqual([]);
  });
});
