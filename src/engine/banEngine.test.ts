import { describe, it, expect, vi } from "vitest";
import { suggestBans } from "./banEngine";
import { i18n } from "../i18n";
import type { ChampionDb, Champion, MetaTier, Role } from "../types/champion";
import type { PersonalMatchupStat } from "../services/matchRepo";

function ch(key: string, name: string): Champion {
  return {
    id: name, key, name, title: "", iconUrl: `${name}.png`, splashUrl: "",
    tags: [], roles: ["MIDDLE"], archetypes: [],
  };
}

function meta(key: string, role: Role, wr: number, tier: MetaTier["tier"] = "S"): MetaTier {
  return { championKey: key, role, tier, winRate: wr, pickRate: 0.05, banRate: 0 };
}

function matchup(opponentChampionId: number, winRate: number, games = 5, position = "MIDDLE"): PersonalMatchupStat {
  return { opponentChampionId, position, winRate, games, wins: Math.round(games * winRate) };
}

const db: ChampionDb = {
  patch: "16.10",
  champions: {
    "1": ch("1", "PersonalNightmare"),
    "2": ch("2", "GlobalSTier"),
    "3": ch("3", "AlsoSTier"),
    "4": ch("4", "DTier"),
  },
  meta: [
    meta("2", "MIDDLE", 0.555, "S"),
    meta("3", "MIDDLE", 0.535, "S"),
    meta("4", "MIDDLE", 0.45, "D"),
  ],
  counters: [],
  fetchedAt: 0,
};

describe("suggestBans", () => {
  it("returns personal nightmare bans first (high severity)", () => {
    const result = suggestBans({
      db,
      role: "MIDDLE",
      matchups: [matchup(1, 0.25, 8)],
      bannedKeys: [],
      pickedKeys: [],
    });
    expect(result[0].source).toBe("personal");
    expect(result[0].severity).toBe("high");
    expect(result[0].championKey).toBe("1");
  });

  it("ignores matchups with fewer than 2 games (noise)", () => {
    const result = suggestBans({
      db,
      role: "MIDDLE",
      matchups: [matchup(1, 0.0, 1)], // 0% WR but only 1 game
      bannedKeys: [],
      pickedKeys: [],
    });
    expect(result.find((s) => s.championKey === "1")).toBeUndefined();
  });

  it("ignores matchups with >=45% WR (not bad enough)", () => {
    const result = suggestBans({
      db,
      role: "MIDDLE",
      matchups: [matchup(1, 0.47, 10)],
      bannedKeys: [],
      pickedKeys: [],
    });
    expect(result.find((s) => s.championKey === "1")).toBeUndefined();
  });

  it("falls through to global S-tier threats when no personal data", () => {
    const result = suggestBans({
      db,
      role: "MIDDLE",
      matchups: [],
      bannedKeys: [],
      pickedKeys: [],
    });
    const keys = result.map((s) => s.championKey);
    expect(keys).toContain("2"); // S-tier mid
    expect(keys).toContain("3"); // S-tier mid
    expect(keys).not.toContain("4"); // D-tier — too weak to ban
  });

  it("excludes already-banned or already-picked champions", () => {
    const result = suggestBans({
      db,
      role: "MIDDLE",
      matchups: [matchup(1, 0.2, 5)],
      bannedKeys: ["2"],
      pickedKeys: ["3"],
    });
    const keys = result.map((s) => s.championKey);
    expect(keys).not.toContain("2");
    expect(keys).not.toContain("3");
  });

  it("respects limit param", () => {
    const result = suggestBans({
      db,
      role: "MIDDLE",
      matchups: [
        matchup(1, 0.1, 5),
        matchup(101, 0.2, 5),
      ],
      bannedKeys: [],
      pickedKeys: [],
      limit: 1,
    });
    expect(result.length).toBeLessThanOrEqual(1);
  });

  it("does NOT suggest global threats when no role is selected", () => {
    const result = suggestBans({
      db,
      role: null,
      matchups: [],
      bannedKeys: [],
      pickedKeys: [],
    });
    // No personal, no role → no global S-tier suggestions
    expect(result.length).toBe(0);
  });

  it("suggests banning a high-mastery enemy main (scout source)", () => {
    const result = suggestBans({
      db,
      role: "MIDDLE",
      matchups: [],
      bannedKeys: [],
      pickedKeys: [],
      enemyMains: [{ championId: 2, points: 350_000, summonerName: "Faker" }],
    });
    const hit = result.find((s) => s.championKey === "2");
    expect(hit?.source).toBe("scout");
    expect(hit?.severity).toBe("high");
    expect(hit?.reason).toMatch(/Faker/);
  });

  it("an enemy main from another lane is not suggested (jungler is not told to ban a top laner)", () => {
    const withTop: ChampionDb = {
      ...db,
      champions: { ...db.champions, "75": ch("75", "Nasus"), "64": ch("64", "LeeSin") },
      meta: [...db.meta, meta("75", "TOP", 0.53, "A"), meta("64", "JUNGLE", 0.5, "A")],
    };
    const result = suggestBans({
      db: withTop,
      role: "JUNGLE",
      matchups: [],
      bannedKeys: [],
      pickedKeys: [],
      enemyMains: [
        { championId: 75, points: 500_000 },
        { championId: 64, points: 200_000 },
      ],
    });
    const keys = result.map((s) => s.championKey);
    expect(keys).not.toContain("75");
    expect(keys).toContain("64");
  });

  it("ignores low-mastery enemy picks (not a real main)", () => {
    const result = suggestBans({
      db,
      role: "MIDDLE",
      matchups: [],
      bannedKeys: [],
      pickedKeys: [],
      enemyMains: [{ championId: 1, points: 40_000 }],
    });
    expect(result.find((s) => s.championKey === "1")).toBeUndefined();
  });

  it("does not suggest an enemy main that's already banned", () => {
    const result = suggestBans({
      db,
      role: "MIDDLE",
      matchups: [],
      bannedKeys: ["2"],
      pickedKeys: [],
      enemyMains: [{ championId: 2, points: 350_000 }],
    });
    expect(result.find((s) => s.championKey === "2")).toBeUndefined();
  });

  it("severity escalates with worse personal WR", () => {
    const result = suggestBans({
      db: {
        ...db,
        champions: {
          "10": ch("10", "ChampA"),
          "11": ch("11", "ChampB"),
          "12": ch("12", "ChampC"),
        },
      },
      role: "MIDDLE",
      matchups: [
        matchup(10, 0.28, 5), // high severity (<30%)
        matchup(11, 0.35, 5), // medium severity (30-40%)
        matchup(12, 0.42, 5), // low severity (40-45%)
      ],
      bannedKeys: [],
      pickedKeys: [],
    });
    const a = result.find((s) => s.championKey === "10");
    const b = result.find((s) => s.championKey === "11");
    const c = result.find((s) => s.championKey === "12");
    expect(a?.severity).toBe("high");
    expect(b?.severity).toBe("medium");
    expect(c?.severity).toBe("low");
  });

  it("personal reason passes the LOSS rate ('you lose X%'), not the win rate", () => {
    const spy = vi.spyOn(i18n, "t");
    suggestBans({
      db,
      role: "MIDDLE",
      matchups: [matchup(1, 0.2, 5)], // 1W/4L
      bannedKeys: [],
      pickedKeys: [],
    });
    expect(spy).toHaveBeenCalledWith(
      "engine.banPersonal",
      expect.objectContaining({ wr: "80", games: 5 })
    );
    spy.mockRestore();
  });
});

describe("suggestBans — second ban phase (Ranked 5s, Clash)", () => {
  // Real DDragon ids: the enemy positions are guessed from them.
  const real: ChampionDb = {
    patch: "16.10",
    champions: {
      "122": { ...ch("122", "Darius"), id: "Darius" },
      "64": { ...ch("64", "LeeSin"), id: "LeeSin" },
      "103": { ...ch("103", "Ahri"), id: "Ahri" },
      "134": { ...ch("134", "Syndra"), id: "Syndra" },
      "222": { ...ch("222", "Jinx"), id: "Jinx" },
      "51": { ...ch("51", "Caitlyn"), id: "Caitlyn" },
      "412": { ...ch("412", "Thresh"), id: "Thresh" },
      "111": { ...ch("111", "Nautilus"), id: "Nautilus" },
      "254": { ...ch("254", "Vi"), id: "Vi" },
    },
    meta: [
      meta("254", "JUNGLE", 0.56, "S"),
      meta("134", "MIDDLE", 0.54, "S"),
      meta("51", "BOTTOM", 0.535, "S+"),
      meta("111", "UTILITY", 0.53, "S"),
      meta("222", "BOTTOM", 0.51, "S"), // below 52 %: not a ban
    ],
    counters: [],
    fetchedAt: 0,
  };

  it("my lane rival already picked → bans for the positions the enemy still needs", () => {
    // Enemy locked top, jungle and mid; I am the jungler.
    const result = suggestBans({
      db: real,
      role: "JUNGLE",
      matchups: [matchup(254, 0.2, 8, "JUNGLE")], // my jungle nightmare: pointless now
      bannedKeys: [],
      pickedKeys: ["122", "64", "103"],
      enemyKeys: ["122", "64", "103"],
    });
    expect(result.map((s) => s.championKey)).toEqual(["51", "111"]);
    expect(result.map((s) => s.forRole)).toEqual(["BOTTOM", "UTILITY"]);
  });

  it("my lane still open → the usual bans for my lane", () => {
    const result = suggestBans({
      db: real,
      role: "MIDDLE",
      matchups: [],
      bannedKeys: [],
      pickedKeys: ["122", "64"],
      enemyKeys: ["122", "64"],
    });
    expect(result.map((s) => s.championKey)).toEqual(["134"]);
    expect(result[0].forRole).toBeUndefined();
  });

  it("no enemy picks (first ban phase) → unchanged", () => {
    const withEmpty = suggestBans({ db: real, role: "JUNGLE", matchups: [], bannedKeys: [], pickedKeys: [], enemyKeys: [] });
    const without = suggestBans({ db: real, role: "JUNGLE", matchups: [], bannedKeys: [], pickedKeys: [] });
    expect(withEmpty).toEqual(without);
    expect(withEmpty.map((s) => s.championKey)).toEqual(["254"]);
  });
});
