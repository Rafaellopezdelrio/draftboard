import { describe, it, expect, vi, beforeEach } from "vitest";

const mockInvoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

import {
  fetchLiveGameSnapshot,
  findMyPlayer,
  liveChampionKey,
  liveLaneOpponentKey,
  liveRosterKeys,
  attributeObjectives,
  type LiveGameActivePlayer,
  type LiveGameEvent,
  type LiveGamePlayer,
  type LiveGameSnapshot,
} from "./liveClient";
import type { ChampionDb } from "../types/champion";

const mkPlayer = (over: Partial<LiveGamePlayer>): LiveGamePlayer => ({
  championName: "Lux",
  isBot: false,
  isDead: false,
  level: 1,
  position: "",
  rawChampionName: "",
  scores: { assists: 0, creepScore: 0, deaths: 0, kills: 0, wardScore: 0 },
  skinID: 0,
  summonerName: "",
  summonerSpells: {
    summonerSpellOne: { displayName: "Flash", rawDescription: "" },
    summonerSpellTwo: { displayName: "Ignite", rawDescription: "" },
  },
  team: "ORDER",
  items: [],
  ...over,
});

describe("fetchLiveGameSnapshot — what the game answers is checked first", () => {
  const good = () => ({
    activePlayer: { summonerName: "Rafa", currentGold: 500, level: 3 },
    allPlayers: [mkPlayer({ summonerName: "Rafa" }), mkPlayer({ summonerName: "Foe", team: "CHAOS" })],
    events: { Events: [{ EventID: 0, EventName: "GameStart", EventTime: 0 }] },
    gameData: { gameMode: "CLASSIC", gameTime: 120, mapNumber: 11 },
  });
  beforeEach(() => {
    mockInvoke.mockReset();
    vi.stubGlobal("__TAURI_INTERNALS__", {});
  });

  it("a whole answer goes through", async () => {
    mockInvoke.mockResolvedValue(good());
    const snap = await fetchLiveGameSnapshot();
    expect(snap?.allPlayers).toHaveLength(2);
    expect(snap?.activePlayer?.currentGold).toBe(500);
    expect(snap?.events).toHaveLength(1);
  });

  it("half an answer counts as none: no player without score or items reaches a screen", async () => {
    const { scores: _scores, ...noScores } = mkPlayer({});
    const { items: _items, ...noItems } = mkPlayer({});
    for (const bad of [
      {},
      null,
      "",
      { ...good(), allPlayers: undefined },
      { ...good(), allPlayers: [noScores] },
      { ...good(), allPlayers: [noItems] },
      { ...good(), gameData: { gameTime: 120 } },
      { ...good(), events: { Events: "x" } },
    ]) {
      mockInvoke.mockResolvedValue(bad);
      expect(await fetchLiveGameSnapshot()).toBeNull();
    }
  });

  it("watching someone else's game: the match, but no player of mine", async () => {
    mockInvoke.mockResolvedValue({ ...good(), activePlayer: { error: "Spectator mode doesn't currently support this feature" } });
    const snap = await fetchLiveGameSnapshot();
    expect(snap?.allPlayers).toHaveLength(2);
    expect(snap?.activePlayer).toBeNull();
  });
});

describe("findMyPlayer — robust local-player matching across Riot ID shapes", () => {
  it("matches when both sides use plain summonerName", () => {
    const active = { summonerName: "Rafa", currentGold: 0, level: 1 } as LiveGameActivePlayer;
    const all = [
      mkPlayer({ summonerName: "Foe", team: "ORDER" }),
      mkPlayer({ summonerName: "Rafa", team: "CHAOS" }),
    ];
    expect(findMyPlayer(active, all)?.team).toBe("CHAOS");
  });

  it("matches when active has gameName but allPlayers entries use gameName#tag", () => {
    const active = {
      summonerName: "Rafa",
      riotIdGameName: "Rafa",
      currentGold: 0,
      level: 1,
    } as LiveGameActivePlayer;
    const all = [
      mkPlayer({ summonerName: "Rafa#EUW", riotIdGameName: "Rafa", riotIdTagLine: "EUW", team: "CHAOS" }),
      mkPlayer({ summonerName: "Other#NA", riotIdGameName: "Other", riotIdTagLine: "NA", team: "ORDER" }),
    ];
    expect(findMyPlayer(active, all)?.team).toBe("CHAOS");
  });

  it("matches via riotIdGameName when summonerName fields disagree (ARAM CHAOS bug)", () => {
    const active = {
      summonerName: "Rafa#EUW",
      riotIdGameName: "Rafa",
      riotIdTagLine: "EUW",
      currentGold: 0,
      level: 1,
    } as LiveGameActivePlayer;
    const all = [
      mkPlayer({ summonerName: "", riotIdGameName: "Rafa", riotIdTagLine: "EUW", team: "CHAOS" }),
      mkPlayer({ summonerName: "", riotIdGameName: "Mate", riotIdTagLine: "EUW", team: "CHAOS" }),
    ];
    expect(findMyPlayer(active, all)?.team).toBe("CHAOS");
  });

  it("returns null when no match exists", () => {
    const active = { summonerName: "Ghost", currentGold: 0, level: 1 } as LiveGameActivePlayer;
    const all = [mkPlayer({ summonerName: "Other" })];
    expect(findMyPlayer(active, all)).toBeNull();
  });

  it("handles whitespace & case differences", () => {
    const active = { summonerName: "RAFA LOPEZ", currentGold: 0, level: 1 } as LiveGameActivePlayer;
    const all = [mkPlayer({ summonerName: "rafalopez", team: "CHAOS" })];
    expect(findMyPlayer(active, all)?.team).toBe("CHAOS");
  });
});


describe("liveClient.fetchLiveGameSnapshot", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    // Force isTauri() === true so the function actually invokes.
    Object.defineProperty(globalThis, "__TAURI_INTERNALS__", {
      value: {},
      writable: true,
      configurable: true,
    });
  });

  it("returns null when the invoke command throws (not in game)", async () => {
    mockInvoke.mockRejectedValue(new Error("connection refused"));
    const snap = await fetchLiveGameSnapshot();
    expect(snap).toBeNull();
  });

  it("returns null when the response is not an object", async () => {
    mockInvoke.mockResolvedValue("garbage");
    const snap = await fetchLiveGameSnapshot();
    expect(snap).toBeNull();
  });

  it("flattens events.Events[] into a top-level events array", async () => {
    mockInvoke.mockResolvedValue({
      activePlayer: { currentGold: 500, level: 6, summonerName: "MeBoi" },
      allPlayers: [],
      events: {
        Events: [
          { EventID: 1, EventName: "GameStart", EventTime: 0 },
          { EventID: 7, EventName: "DragonKill", EventTime: 305 },
        ],
      },
      gameData: { gameMode: "CLASSIC", gameTime: 312, mapNumber: 11 },
    });
    const snap = await fetchLiveGameSnapshot();
    expect(snap).not.toBeNull();
    expect(snap?.events).toHaveLength(2);
    expect(snap?.events[1].EventName).toBe("DragonKill");
    expect(snap?.gameData.gameTime).toBe(312);
  });

  it("no event list yet is an empty one", async () => {
    mockInvoke.mockResolvedValue({ allPlayers: [], gameData: { gameMode: "CLASSIC", gameTime: 1, mapNumber: 11 } });
    const snap = await fetchLiveGameSnapshot();
    expect(snap?.events).toEqual([]);
    expect(snap?.activePlayer).toBeNull();
  });

  it("preserves activePlayer fields verbatim", async () => {
    mockInvoke.mockResolvedValue({
      activePlayer: {
        currentGold: 1234.5,
        level: 11,
        summonerName: "Yo",
        championStats: { currentHealth: 800, maxHealth: 1000, resourceMax: 400, resourceValue: 200 },
      },
      allPlayers: [],
      events: { Events: [] },
      gameData: { gameMode: "CLASSIC", gameTime: 0, mapNumber: 11 },
    });
    const snap = await fetchLiveGameSnapshot();
    expect(snap?.activePlayer?.currentGold).toBe(1234.5);
    expect(snap?.activePlayer?.championStats?.maxHealth).toBe(1000);
  });
});

describe("liveChampionKey — live player → ChampionDb key", () => {
  const db = {
    champions: {
      "59": { id: "JarvanIV", key: "59", name: "Jarvan IV" },
      "19": { id: "Warwick", key: "19", name: "Warwick" },
      "62": { id: "MonkeyKing", key: "62", name: "Wukong" },
    },
  } as unknown as ChampionDb;

  it("maps via rawChampionName suffix === DDragon id (Jarvan, not the suggestion)", () => {
    expect(
      liveChampionKey(db, { rawChampionName: "game_character_displayname_JarvanIV" })
    ).toBe("59");
  });

  it("maps display-name mismatch via rawChampionName (Wukong → MonkeyKing)", () => {
    expect(
      liveChampionKey(db, { rawChampionName: "game_character_displayname_MonkeyKing", championName: "Wukong" })
    ).toBe("62");
  });

  it("falls back to championName when rawChampionName is empty", () => {
    expect(liveChampionKey(db, { championName: "Warwick", rawChampionName: "" })).toBe("19");
  });

  it("returns null when the champion isn't in the db", () => {
    expect(
      liveChampionKey(db, { rawChampionName: "game_character_displayname_Aatrox" })
    ).toBeNull();
  });
});

describe("attributeObjectives — join event killers to teams", () => {
  const ev = (
    EventName: string,
    KillerName: string,
    EventTime: number
  ): LiveGameEvent => ({ EventID: 1, EventName, KillerName, EventTime });

  it("counts dragons per team by matching killer to player team", () => {
    const players = [
      mkPlayer({ summonerName: "Rafa", team: "CHAOS" }),
      mkPlayer({ summonerName: "Foe", team: "ORDER" }),
    ];
    const events = [
      ev("DragonKill", "Rafa", 305),
      ev("DragonKill", "Rafa", 612),
      ev("DragonKill", "Foe", 900),
    ];
    const r = attributeObjectives(events, players);
    expect(r.dragonsByTeam).toEqual({ ORDER: 1, CHAOS: 2 });
  });

  it("attributes the most recent Baron taker + time", () => {
    const players = [mkPlayer({ summonerName: "Rafa", team: "CHAOS" })];
    const r = attributeObjectives([ev("BaronKill", "Rafa", 1500)], players);
    expect(r.lastBaronTeam).toBe("CHAOS");
    expect(r.lastBaronAt).toBe(1500);
  });

  it("skips unmatched killers rather than mis-attributing", () => {
    const players = [mkPlayer({ summonerName: "Rafa", team: "CHAOS" })];
    const r = attributeObjectives([ev("DragonKill", "SomeMinion", 305)], players);
    expect(r.dragonsByTeam).toEqual({ ORDER: 0, CHAOS: 0 });
  });

  it("matches across Riot-ID name shapes (killer gameName vs summonerName#tag)", () => {
    const players = [
      mkPlayer({
        summonerName: "Rafa#EUW",
        riotIdGameName: "Rafa",
        riotIdTagLine: "EUW",
        team: "ORDER",
      }),
    ];
    const r = attributeObjectives([ev("DragonKill", "Rafa", 305)], players);
    expect(r.dragonsByTeam).toEqual({ ORDER: 1, CHAOS: 0 });
  });

  it("counts elemental drakes only: the Elder is not a Soul drake", () => {
    const players = [mkPlayer({ summonerName: "Rafa", team: "ORDER" })];
    const elder = { ...ev("DragonKill", "Rafa", 1900), DragonType: "Elder" };
    const r = attributeObjectives([ev("DragonKill", "Rafa", 305), elder], players);
    expect(r.dragonsByTeam).toEqual({ ORDER: 1, CHAOS: 0 });
  });

  it("falls back to the assisters when the last hit was not a champion", () => {
    const players = [mkPlayer({ summonerName: "Rafa", team: "CHAOS" })];
    const smite = { ...ev("DragonKill", "SRU_OrderMinionMelee", 305), Assisters: ["Rafa"] };
    const r = attributeObjectives([smite], players);
    expect(r.dragonsByTeam).toEqual({ ORDER: 0, CHAOS: 1 });
  });
});

describe("liveRosterKeys — in-game roster from the Live Client player list", () => {
  const db = {
    champions: {
      "72": { id: "Skarner", key: "72", name: "Skarner" },
      "64": { id: "LeeSin", key: "64", name: "Lee Sin" },
      "99": { id: "Lux", key: "99", name: "Lux" },
    },
  } as unknown as ChampionDb;

  const snap = (
    activeName: string | null,
    players: LiveGamePlayer[]
  ): LiveGameSnapshot => ({
    activePlayer: activeName
      ? ({ summonerName: activeName, currentGold: 0, level: 1 } as LiveGameActivePlayer)
      : null,
    allPlayers: players,
    events: [],
    gameData: { gameMode: "CLASSIC", gameTime: 60, mapNumber: 11 },
  });

  it("splits ally/enemy by the local player's team (me on CHAOS)", () => {
    const r = liveRosterKeys(
      db,
      snap("Rafa", [
        mkPlayer({ summonerName: "Rafa", team: "CHAOS", championName: "Skarner" }),
        mkPlayer({ summonerName: "Mate", team: "CHAOS", championName: "Lee Sin" }),
        mkPlayer({ summonerName: "Foe", team: "ORDER", championName: "Lux" }),
      ])
    );
    expect(r.allyKeys.sort()).toEqual(["64", "72"]);
    expect(r.enemyKeys).toEqual(["99"]);
  });

  it("falls back to ORDER=ally when the local player can't be resolved", () => {
    const r = liveRosterKeys(
      db,
      snap(null, [
        mkPlayer({ summonerName: "A", team: "ORDER", championName: "Skarner" }),
        mkPlayer({ summonerName: "B", team: "CHAOS", championName: "Lux" }),
      ])
    );
    expect(r.allyKeys).toEqual(["72"]);
    expect(r.enemyKeys).toEqual(["99"]);
  });

  it("skips champions the db can't map instead of nulling them", () => {
    const r = liveRosterKeys(
      db,
      snap("Rafa", [
        mkPlayer({ summonerName: "Rafa", team: "ORDER", championName: "Skarner" }),
        mkPlayer({ summonerName: "New", team: "ORDER", championName: "BrandNewChamp" }),
      ])
    );
    expect(r.allyKeys).toEqual(["72"]);
  });

  it("returns empty arrays for a null or empty snapshot", () => {
    expect(liveRosterKeys(db, null)).toEqual({ allyKeys: [], enemyKeys: [] });
    expect(liveRosterKeys(db, snap("Rafa", []))).toEqual({ allyKeys: [], enemyKeys: [] });
  });
});

describe("liveLaneOpponentKey — the enemy really in my position", () => {
  const db = {
    champions: {
      "59": { id: "JarvanIV", key: "59", name: "Jarvan IV" },
      "19": { id: "Warwick", key: "19", name: "Warwick" },
      "62": { id: "MonkeyKing", key: "62", name: "Wukong" },
    },
  } as unknown as ChampionDb;
  const raw = (id: string) => `game_character_displayname_${id}`;
  const active = { summonerName: "Me#EUW" } as LiveGameActivePlayer;
  const me = mkPlayer({ summonerName: "Me#EUW", team: "ORDER", position: "JUNGLE", rawChampionName: raw("Warwick") });

  it("picks the enemy with my position, not the first enemy or an ally", () => {
    const allPlayers = [
      me,
      mkPlayer({ summonerName: "ally", team: "ORDER", position: "TOP", rawChampionName: raw("MonkeyKing") }),
      mkPlayer({ summonerName: "e1", team: "CHAOS", position: "TOP", rawChampionName: raw("MonkeyKing") }),
      mkPlayer({ summonerName: "e2", team: "CHAOS", position: "JUNGLE", rawChampionName: raw("JarvanIV") }),
    ];
    expect(liveLaneOpponentKey(db, { activePlayer: active, allPlayers })).toBe("59");
  });

  it("null without positions (ARAM), without me, or with no enemy in my position", () => {
    const aram = [{ ...me, position: "" }, mkPlayer({ summonerName: "e", team: "CHAOS", position: "", rawChampionName: raw("JarvanIV") })];
    expect(liveLaneOpponentKey(db, { activePlayer: active, allPlayers: aram })).toBeNull();
    const others = [mkPlayer({ summonerName: "x", team: "CHAOS", position: "JUNGLE", rawChampionName: raw("JarvanIV") })];
    expect(liveLaneOpponentKey(db, { activePlayer: active, allPlayers: others })).toBeNull();
    const noOpp = [me, mkPlayer({ summonerName: "e", team: "CHAOS", position: "TOP", rawChampionName: raw("JarvanIV") })];
    expect(liveLaneOpponentKey(db, { activePlayer: active, allPlayers: noOpp })).toBeNull();
  });
});
