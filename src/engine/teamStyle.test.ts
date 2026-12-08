import { describe, it, expect } from "vitest";
import type { Archetype, Champion, Role } from "../types/champion";
import { fitsStyle, gapPicks, isTeamParty, liveStyle, orderByStyle, orderForTeam, styleGaps, suggestStyle } from "./teamStyle";

const c = (...archetypes: Archetype[]) => ({ archetypes });
const party = (size: number, gameMode: string | null = "CLASSIC") => ({ size, gameMode, summonerIds: [] });

describe("isTeamParty", () => {
  it("five in the lobby on Summoner's Rift (Flex, Clash, normal draft, customs)", () => {
    expect(isTeamParty(party(5))).toBe(true);
    expect(isTeamParty(party(5, null))).toBe(true);
  });
  it("not solo, duo or a trio, not ARAM or Arena, not unknown", () => {
    for (const size of [1, 2, 3, 4]) expect(isTeamParty(party(size))).toBe(false);
    expect(isTeamParty(party(5, "ARAM"))).toBe(false);
    expect(isTeamParty(party(5, "CHERRY"))).toBe(false);
    expect(isTeamParty(null)).toBe(false);
  });
});

describe("fitsStyle", () => {
  it("matches by champion kind", () => {
    expect(fitsStyle(c("engage"), "engage")).toBe(true);
    expect(fitsStyle(c("frontline"), "engage")).toBe(true);
    expect(fitsStyle(c("poke"), "engage")).toBe(false);
    expect(fitsStyle(c("peel"), "protect")).toBe(true);
    expect(fitsStyle(c("splitpush"), "split")).toBe(true);
    expect(fitsStyle(undefined, "pick")).toBe(false);
  });
});

describe("orderByStyle", () => {
  const list = [
    { id: "a", champion: c("poke") },
    { id: "b", champion: c("engage") },
    { id: "c", champion: c("burst") },
    { id: "d", champion: c("frontline") },
  ];
  const ids = (l: typeof list) => l.map((x) => x.id).join("");

  it("puts the picks that fit first, each group keeping its order", () => {
    expect(ids(orderByStyle(list, "engage"))).toBe("bdac");
    expect(ids(orderByStyle(list, "pick"))).toBe("cabd");
  });
  it("no style, or nothing / everything fits: unchanged", () => {
    expect(orderByStyle(list, null)).toBe(list);
    expect(orderByStyle(list, "split")).toBe(list);
    expect(orderByStyle([list[1], list[3]], "engage")).toEqual([list[1], list[3]]);
  });
});

describe("orderForTeam", () => {
  const s = (id: string, kinds: Archetype[], winRate?: number) => ({
    id,
    champion: c(...kinds),
    breakdown: { lane: winRate == null ? null : { winRate } },
  });
  const ids = (l: Array<{ id: string }>) => l.map((x) => x.id).join("");

  it("before the lane rival picks: just the style first", () => {
    const list = [s("a", ["poke"]), s("b", ["engage"])];
    expect(ids(orderForTeam(list, "engage"))).toBe("ba");
  });

  it("once they picked: what fits AND beats them leads, the rest keeps its order", () => {
    // a: fits, loses · b: no fit, wins · c: fits, wins · d: no fit, loses
    const list = [s("a", ["engage"], 0.46), s("b", ["poke"], 0.56), s("c", ["frontline"], 0.53), s("d", ["burst"], 0.44)];
    expect(ids(orderForTeam(list, "engage"))).toBe("cabd");
  });

  it("no style: unchanged", () => {
    const list = [s("a", ["poke"], 0.4), s("b", ["engage"], 0.6)];
    expect(orderForTeam(list, null)).toBe(list);
  });
});

describe("suggestStyle", () => {
  it("the style most players can play", () => {
    const pools = [[c("engage")], [c("frontline"), c("poke")], [c("poke")], [c("poke"), c("peel")], [c("burst")]];
    expect(suggestStyle(pools)).toBe("poke");
  });
  it("not engage by default: five pick players get pick even if each has one engage main", () => {
    const pool = [c("engage", "frontline"), c("pick", "burst"), c("peel", "sustain-dps"), c("pick"), c("burst")];
    expect(suggestStyle([pool, pool, pool, pool, pool])).toBe("pick");
  });
  it("the most played main weighs more", () => {
    expect(suggestStyle([[c("poke"), c("engage")], [c("poke"), c("engage")]])).toBe("poke");
    expect(suggestStyle([[c("engage"), c("poke")], [c("engage"), c("poke")]])).toBe("engage");
  });
  it("only styles at least half the players can play", () => {
    expect(suggestStyle([[c("splitpush")], [c("engage")], [c("engage")], [c("pick")]])).toBe("engage");
  });
  it("needs at least two players with known champions", () => {
    expect(suggestStyle([[c("engage")], [], []])).toBeNull();
    expect(suggestStyle([])).toBeNull();
  });
});

describe("liveStyle", () => {
  it("no champion yet: the group's suggestion (or nothing)", () => {
    expect(liveStyle([], "poke")).toBe("poke");
    expect(liveStyle([undefined, c()], null)).toBeNull();
  });
  it("follows the picks when the draft goes another way", () => {
    expect(liveStyle([c("engage"), c("frontline"), c("poke")], "poke")).toBe("engage");
  });
  it("a tie keeps the suggestion, so it does not flip on every pick", () => {
    expect(liveStyle([c("engage"), c("poke")], "poke")).toBe("poke");
    expect(liveStyle([c("engage"), c("poke")], null)).toBe("engage");
  });
  it("champions with no known kind: the suggestion stays", () => {
    expect(liveStyle([{ archetypes: [] }], "pick")).toBe("pick");
  });
});

describe("styleGaps", () => {
  it("the kinds the style needs that nobody brings yet", () => {
    expect(styleGaps("engage", [c("engage")])).toEqual(["frontline"]);
    expect(styleGaps("engage", [c("engage"), c("frontline", "peel")])).toEqual([]);
    expect(styleGaps("protect", [undefined])).toEqual(["peel", "sustain-dps"]);
  });
});

describe("gapPicks", () => {
  const champ = (key: string, ...archetypes: Archetype[]) => ({ key, name: key, archetypes }) as unknown as Champion;
  const ornn = champ("Ornn", "frontline", "engage");
  const lux = champ("Lux", "poke", "pick");
  const leona = champ("Leona", "engage");
  const pools = [
    { summonerId: 1, name: "Ana", champions: [lux, ornn] },
    { summonerId: 2, name: "Pepe", champions: [leona] },
  ];

  it("says who covers each gap with one of their mains", () => {
    const out = gapPicks(["frontline", "engage"], pools, new Set([1, 2]), new Set());
    expect(out.map((p) => [p.kind, p.player, p.champion.key])).toEqual([
      ["frontline", "Ana", "Ornn"],
      ["engage", "Pepe", "Leona"],
    ]);
  });

  it("skips players who already have a champion and champions already taken", () => {
    expect(gapPicks(["frontline"], pools, new Set([2]), new Set())).toEqual([]);
    expect(gapPicks(["engage"], pools, new Set([1, 2]), new Set(["Ornn"])).map((p) => p.player)).toEqual(["Pepe"]);
  });

  it("with champ select roles, only mains of the player's role", () => {
    const top = { key: "Ornn", name: "Ornn", archetypes: ["engage"], roles: ["TOP"] } as unknown as Champion;
    const sup = { key: "Leona", name: "Leona", archetypes: ["engage"], roles: ["UTILITY"] } as unknown as Champion;
    const byRole = [
      { summonerId: 1, name: "Ana", champions: [sup] },
      { summonerId: 2, name: "Pepe", champions: [top] },
    ];
    const free = new Set([1, 2]);
    expect(gapPicks(["engage"], byRole, free, new Set()).map((p) => p.player)).toEqual(["Ana"]);
    const roles = new Map<number, Role>([[1, "BOTTOM"], [2, "TOP"]]);
    expect(gapPicks(["engage"], byRole, free, new Set(), roles).map((p) => [p.player, p.champion.key])).toEqual([["Pepe", "Ornn"]]);
  });

  it("one player per gap", () => {
    const solo = [{ summonerId: 1, name: "Ana", champions: [ornn] }];
    expect(gapPicks(["frontline", "engage"], solo, new Set([1]), new Set())).toHaveLength(1);
  });
});
