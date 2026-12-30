import { describe, it, expect, vi } from "vitest";

vi.mock("./gpiEngine", () => ({
  // Score = kills * 10, so the order is easy to read in the tests.
  computeGpi: vi.fn((m: { participants: Array<{ puuid: string; kills: number }> }, puuid: string) => {
    const p = m.participants.find((x) => x.puuid === puuid);
    return p ? { total: p.kills * 10 } : null;
  }),
}));

import type { MatchFull, MatchParticipant, MatchTimeline } from "../services/riotApi";
import {
  byLane,
  damageShare,
  gameTags,
  killMatrix,
  killShare,
  lpChangeFor,
  lpChanges,
  lpOver,
  monsterEvents,
  playerSeries,
  seriesWithData,
  runeStyleIconUrl,
  runesOf,
  scoreAll,
} from "./matchDetail";

const P = (over: Partial<MatchParticipant>) =>
  ({ puuid: "x", participantId: 0, championId: 1, teamId: 100, position: "TOP", win: true, kills: 0, deaths: 0, assists: 0, goldEarned: 0, totalDamageDealtToChampions: 0, ...over }) as MatchParticipant;

const match = (participants: MatchParticipant[], queueId = 420) =>
  ({ matchId: "EUW1_1", durationSec: 1800, endTsMs: 0, queueId, participants, teams: [] }) as MatchFull;

const TEN = [
  P({ puuid: "me", participantId: 1, position: "MIDDLE", kills: 8, assists: 4, goldEarned: 12000, totalDamageDealtToChampions: 30000 }),
  P({ puuid: "a2", participantId: 2, position: "TOP", kills: 2, totalDamageDealtToChampions: 10000 }),
  P({ puuid: "a3", participantId: 3, position: "UTILITY", kills: 1, assists: 9, totalDamageDealtToChampions: 5000 }),
  P({ puuid: "a4", participantId: 4, position: "JUNGLE", kills: 1, totalDamageDealtToChampions: 5000 }),
  P({ puuid: "a5", participantId: 5, position: "BOTTOM", kills: 0, totalDamageDealtToChampions: 0 }),
  P({ puuid: "e1", participantId: 6, teamId: 200, position: "MIDDLE", win: false, kills: 9, goldEarned: 10000 }),
  P({ puuid: "e2", participantId: 7, teamId: 200, position: "TOP", win: false, kills: 3 }),
  P({ puuid: "e3", participantId: 8, teamId: 200, position: "JUNGLE", win: false }),
  P({ puuid: "e4", participantId: 9, teamId: 200, position: "BOTTOM", win: false }),
  P({ puuid: "e5", participantId: 10, teamId: 200, position: "UTILITY", win: false }),
];

describe("runesOf / runeStyleIconUrl", () => {
  it("reads keystone, both trees and shards", () => {
    const r = runesOf({
      styles: [
        { style: 8100, selections: [{ perk: 8112 }, { perk: 8139 }, { perk: 8138 }, { perk: 8135 }] },
        { style: 8200, selections: [{ perk: 8226 }, { perk: 8210 }] },
      ],
      statPerks: { offense: 5008, flex: 5008, defense: 5011 },
    });
    expect(r).toEqual({
      primaryStyle: 8100,
      subStyle: 8200,
      keystone: 8112,
      primary: [8112, 8139, 8138, 8135],
      sub: [8226, 8210],
      shards: [5008, 5008, 5011],
    });
    expect(runeStyleIconUrl(8200)).toContain("7202_sorcery.png");
    expect(runeStyleIconUrl(1)).toBeNull();
  });

  it("is null for missing or broken data", () => {
    expect(runesOf(null)).toBeNull();
    expect(runesOf({ styles: [{ style: 8000, selections: [] }] })).toBeNull();
  });
});

describe("scoreAll", () => {
  it("scores every player and gives places, best first", () => {
    const s = scoreAll(match(TEN), "GOLD");
    expect(s.get("e1")).toEqual({ score: 90, place: 1 });
    expect(s.get("me")).toEqual({ score: 80, place: 2 });
    expect(s.size).toBe(10);
  });

  it("is empty outside Summoner's Rift", () => {
    expect(scoreAll(match(TEN, 450), "GOLD").size).toBe(0);
  });
});

describe("shares and lane order", () => {
  it("damage share and kill participation are team based", () => {
    const m = match(TEN);
    expect(damageShare(m, TEN[0])).toBeCloseTo(0.6); // 30000 of 50000
    expect(killShare(m, TEN[0])).toBeCloseTo(1); // (8+4) of 12
    expect(killShare(m, TEN[4])).toBe(0);
  });

  it("orders a team top to support", () => {
    expect(byLane(TEN.slice(0, 5)).map((p) => p.position)).toEqual(["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"]);
  });
});

const TL = {
  matchId: "EUW1_1",
  participantToPuuid: {},
  frames: [
    {
      timestamp: 0,
      events: [],
      participantFrames: {
        "1": { totalGold: 500, xp: 0, minionsKilled: 0, jungleMinionsKilled: 0 },
        "6": { totalGold: 500, xp: 0, minionsKilled: 0, jungleMinionsKilled: 0 },
      },
    },
    {
      timestamp: 60_000,
      events: [
        { type: "CHAMPION_KILL", timestamp: 50_000, killerId: 1, victimId: 6 },
        { type: "CHAMPION_KILL", timestamp: 55_000, killerId: 1, victimId: 6 },
        { type: "CHAMPION_KILL", timestamp: 58_000, killerId: 6, victimId: 1 },
        { type: "ELITE_MONSTER_KILL", timestamp: 59_000, killerId: 4, monsterType: "DRAGON", monsterSubType: "FIRE_DRAGON" },
        { type: "ELITE_MONSTER_KILL", timestamp: 52_000, killerId: 0, killerTeamId: 200, monsterType: "HORDE" },
        { type: "ELITE_MONSTER_KILL", timestamp: 59_500, killerId: 8, monsterType: "DRAGON", monsterSubType: "ELDER_DRAGON" },
      ],
      participantFrames: {
        "1": { totalGold: 900, xp: 300, minionsKilled: 8, jungleMinionsKilled: 1 },
        "6": { totalGold: 700, xp: 250, minionsKilled: 6, jungleMinionsKilled: 0 },
      },
    },
  ],
} as unknown as MatchTimeline;

describe("killMatrix", () => {
  it("counts kills and deaths of each of my players against each enemy", () => {
    const m = killMatrix(TL, TEN, 100)!;
    expect(m.rows.map((p) => p.puuid)).toEqual(["a2", "a4", "me", "a5", "a3"]);
    expect(m.cols.map((p) => p.puuid)).toEqual(["e2", "e3", "e1", "e4", "e5"]);
    expect(m.kills[2][2]).toBe(2); // me → e1
    expect(m.deaths[2][2]).toBe(1); // e1 → me
    expect(m.kills[0][0]).toBe(0);
    expect(killMatrix(null, TEN, 100)).toBeNull();
  });
});

describe("playerSeries", () => {
  it("gives one value per minute for gold, XP and CS", () => {
    expect(playerSeries(TL, "gold").get(1)).toEqual([500, 900]);
    expect(playerSeries(TL, "xp").get(6)).toEqual([0, 250]);
    expect(playerSeries(TL, "cs").get(1)).toEqual([0, 9]);
    expect(playerSeries(null, "gold").size).toBe(0);
  });

  it("kills and wards add up the events up to each minute; damage reads Riot's running totals", () => {
    expect(playerSeries(TL, "kills").get(1)).toEqual([0, 2]);
    expect(playerSeries(TL, "kills").get(6)).toEqual([0, 1]);
    const withMore = {
      ...TL,
      frames: TL.frames.map((f, i) => ({
        ...f,
        events: i === 1 ? [...f.events, { type: "WARD_PLACED", timestamp: 30_000, creatorId: 6, wardType: "YELLOW_TRINKET" }, { type: "WARD_PLACED", timestamp: 31_000, creatorId: 6, wardType: "UNDEFINED" }] : f.events,
        participantFrames: Object.fromEntries(
          Object.entries(f.participantFrames).map(([id, pf]) => [id, { ...pf, damageStats: { totalDamageDoneToChampions: i * 1000, totalDamageTaken: i * 400 } }])
        ),
      })),
    } as unknown as MatchTimeline;
    expect(playerSeries(withMore, "wards").get(6)).toEqual([0, 1]); // "UNDEFINED" is not a ward
    expect(playerSeries(withMore, "damage").get(1)).toEqual([0, 1000]);
    expect(playerSeries(withMore, "taken").get(6)).toEqual([0, 400]);
  });

  it("only offers the numbers the game has (no damage on old games)", () => {
    expect(seriesWithData(TL)).toEqual(["gold", "xp", "cs", "kills"]);
  });
});

describe("monsterEvents", () => {
  it("lists big monsters in order with the team that took them", () => {
    expect(monsterEvents(TL, TEN)).toEqual([
      { at: 52_000, kind: "grubs", teamId: 200 },
      { at: 59_000, kind: "dragon", teamId: 100 },
      { at: 59_500, kind: "elder", teamId: 200 },
    ]);
  });
});

describe("gameTags", () => {
  it("MVP, most damage and ahead of lane, at most two", () => {
    const m = match(TEN);
    const scores = new Map([
      ["me", { score: 85, place: 1 }],
      ["a2", { score: 50, place: 4 }],
    ]);
    expect(gameTags(m, TEN[0], scores)).toEqual(["mvp", "mostDamage"]);
  });

  it("carried when best of my team but not of the game; good team from the others' average", () => {
    const m = match(TEN);
    const scores = new Map([
      ["e1", { score: 90, place: 1 }],
      ["me", { score: 70, place: 2 }],
      ["a2", { score: 65, place: 3 }],
      ["a3", { score: 62, place: 4 }],
    ]);
    const a2 = TEN[1];
    expect(gameTags(m, TEN[0], scores)[0]).toBe("carried");
    // a2: not top of team, not top damage; teammates average (70 + 62) / 2 = 66
    expect(gameTags(m, a2, scores)).toEqual(["goodTeam"]);
  });
});

describe("LP change per game", () => {
  it("E5 does not assign large gaps over weeks to one game in either direction", () => {
    const gold = { tier: "GOLD", division: "IV", lp: 50 };
    const silver = { tier: "SILVER", division: "IV", lp: 0 };
    const t = 20 * 86400000;
    expect.soft(lpChangeFor([{ ...silver, t: 1 }, { ...gold, t }], t - 5000)).toBeNull();
    expect(lpChangeFor([
      { ...gold, division: "II", lp: 40, t: 1, seasonId: 8 },
      { ...silver, division: "I", lp: 3, t, seasonId: 8 },
    ], t - 5000)).toBeNull();
  });

  it("E5 does not assign an impossible gap within one day to one game", () => {
    const at = (tier: string, division: string, lp: number, t: number) => ({ tier, division, lp, t });
    const hour = 3_600_000;
    expect.soft(lpChangeFor([at("SILVER", "IV", 0, hour), at("GOLD", "IV", 50, 20 * hour)], 19 * hour)).toBeNull();
    expect.soft(lpChangeFor([at("GOLD", "II", 40, hour), at("SILVER", "I", 3, 20 * hour)], 19 * hour)).toBeNull();
    // Large January wins and ordinary demotions still show.
    expect(lpChangeFor([at("IRON", "IV", 0, hour), at("IRON", "III", 20, 20 * hour)], 19 * hour)).toBe(120);
    expect(lpChangeFor([at("GOLD", "III", 5, hour), at("GOLD", "IV", 75, 20 * hour)], 19 * hour)).toBe(-30);
  });

  it("E4 withholds LP that may include games older than the loaded list", () => {
    const points = [
      { t: 10, tier: "SILVER", division: "I", lp: 45 },
      { t: 210, tier: "SILVER", division: "I", lp: 13 },
      { t: 310, tier: "SILVER", division: "I", lp: 33 },
    ];
    const games = [
      { matchId: "win", gameEndTimestampMs: 300, win: true, queueId: 420 },
      { matchId: "loss", gameEndTimestampMs: 200, win: false, queueId: 420 },
    ];
    expect(lpChanges(points, games)).toEqual(new Map([["win", 20], ["loss", -32]]));
    expect(lpChanges(points, games, 100)).toEqual(new Map([["win", 20]]));
    const floor = { tier: "IRON", division: "IV", lp: 0, seasonId: 8, t: 10 };
    expect(lpChanges([floor, { ...floor, lp: 38, t: 310 }], games)).toEqual(new Map([["win", 38]]));
    expect(lpChanges([floor, { ...floor, lp: 38, t: 310 }], games, 100).size).toBe(0);
  });

  it("E3 keeps a verified win crossing divisions after the only floor loss", () => {
    const floor = { tier: "IRON", division: "IV", lp: 0, seasonId: 8, t: 10 };
    const win = { ...floor, division: "III", lp: 20, t: 210 };
    const games = [
      { matchId: "win", gameEndTimestampMs: 200, win: true, queueId: 420 },
      { matchId: "loss", gameEndTimestampMs: 100, win: false, queueId: 420 },
    ];
    expect(lpChanges([floor, win], games)).toEqual(new Map([["win", 120]]));
    expect(lpChanges([floor, { ...win, seasonId: 9 }], games).size).toBe(0);
    expect(lpChangeFor([floor, { ...win, division: "II" }], 200)).toBe(220);
  });

  it("S11 withholds a cumulative -450 Flex gap even when only one game is in the review", () => {
    const points = [
      { t: 10, tier: "GOLD", division: "IV", lp: 50 },
      { t: 310, tier: "SILVER", division: "IV", lp: 0 },
    ];
    const games = [{ matchId: "flex", gameEndTimestampMs: 300, win: false, queueId: 440 }];
    expect(lpChanges(points, games).size).toBe(0);
    expect(lpChanges(points.map(p => ({ ...p, seasonId: 8 })), games).size).toBe(0);
  });

  it("S9 withholds an ambiguous Iron II reset but keeps the next win", () => {
    const points = [
      { t: 10, tier: "IRON", division: "II", lp: 50 },
      { t: 110, tier: "IRON", division: "IV", lp: 0, seasonId: 8 },
      { t: 210, tier: "IRON", division: "IV", lp: 38, seasonId: 8 },
    ];
    expect(lpChanges(points, [
      { matchId: "win", gameEndTimestampMs: 200, win: true },
      { matchId: "reset", gameEndTimestampMs: 100, win: false },
    ])).toEqual(new Map([["win", 38]]));
  });

  it("S10 preserves the sole win from the floor, without inferring a zero for the loss", () => {
    const floor = { tier: "IRON", division: "IV", lp: 0, seasonId: 8, t: 10 };
    const win = { ...floor, t: 210, lp: 38 };
    const games = [
      { matchId: "win", gameEndTimestampMs: 200, win: true, queueId: 420 },
      { matchId: "loss", gameEndTimestampMs: 100, win: false, queueId: 420 },
    ];
    expect(lpChanges([floor, win], games)).toEqual(new Map([["win", 38]]));
    expect(lpChanges([{ ...floor, zeroConfirmedAt: 110 }, win], games)).toEqual(new Map([["win", 38], ["loss", 0]]));
    expect(lpChanges([{ ...floor, zeroConfirmedAt: 90 }, win], games).has("loss")).toBe(false);
    expect(lpChanges([{ ...floor, zeroConfirmedAt: 205 }, win], games).has("loss")).toBe(false);
    const extraLoss = { ...games[1], matchId: "other", gameEndTimestampMs: 50 };
    expect(lpChanges([{ ...floor, zeroConfirmedAt: 110 }, win], [...games, extraLoss])).toEqual(new Map([["win", 38]]));
    expect(lpChanges([{ ...floor, seasonId: undefined }, win], games).size).toBe(0);
    expect(lpChanges([{ ...floor, lp: 10 }, win], games).size).toBe(0);
    expect(lpChanges([floor, { ...win, seasonId: 9 }], games).size).toBe(0);
    expect(lpChanges([floor, win], [...games, extraLoss]).size).toBe(0);
    expect(lpChanges([floor, win], games.map(g => ({ ...g, win: !g.win }))).size).toBe(0);
    expect(lpChanges([floor, win], games.map(g => ({ ...g, queueId: 440 }))).size).toBe(0);
  });

  it("attributes only the observed win and normal loss after placement", () => {
    const iron = { tier: "IRON", division: "IV" };
    const points = [
      { t: 10, tier: "GOLD", division: "II", lp: 40 },
      { t: 110, ...iron, lp: 0 },
      { t: 210, ...iron, lp: 38 },
      { t: 310, ...iron, lp: 21 },
    ];
    const games = [
      { matchId: "loss", gameEndTimestampMs: 300, win: false },
      { matchId: "win", gameEndTimestampMs: 200, win: true },
      { matchId: "placement", gameEndTimestampMs: 100, win: false },
    ];
    expect.soft(lpChanges(points, games)).toEqual(new Map([["loss", -17], ["win", 38]]));
    expect.soft(lpChanges(points.filter(p => p.t !== 110), games).has("win")).toBe(false);
    expect(lpChanges(points, games.map(g => ({ ...g, win: false }))).has("win")).toBe(false);
  });

  const pt = (t: number, lp: number) => ({ t, tier: "GOLD", division: "II", lp });

  it("excludes even small season resets but keeps earlier and later games", () => {
    const rank = { tier: "GOLD", division: "II" };
    const points = [20, 40, 22, 60].map((lp, i) => ({ ...rank, t: 10 + i * 100, lp, seasonId: i < 2 ? 7 : 8 }));
    expect(lpChangeFor(points, 100)).toBe(20);
    expect(lpChangeFor(points, 200)).toBeNull();
    expect(lpChangeFor(points, 300)).toBe(38);
  });

  it("does not guess which game reset when a Riot-only reading separates different season IDs", () => {
    const points = [
      { ...pt(10, 40), seasonId: 7 },
      pt(110, 22),
      { ...pt(210, 10), seasonId: 8 },
      { ...pt(310, 48), seasonId: 8 },
    ];
    expect(lpChangeFor(points, 100)).toBeNull();
    expect(lpChangeFor(points, 200)).toBeNull();
    expect(lpChangeFor(points, 300)).toBe(38);
  });

  it("is the gap between the last point before the game ended and the first after", () => {
    expect(lpChangeFor([pt(100, 40), pt(250, 62)], 200)).toBe(22);
    expect(lpChangeFor([pt(100, 40), pt(250, 25)], 200)).toBe(-15);
  });

  it("is null when the points would mix two games", () => {
    // the point before is older than the previous game
    expect(lpChangeFor([pt(100, 40), pt(250, 62)], 200, 150)).toBeNull();
    // the point after is newer than the next game
    expect(lpChangeFor([pt(100, 40), pt(250, 62)], 200, null, 220)).toBeNull();
    expect(lpChangeFor([pt(100, 40)], 200)).toBeNull();
  });

  it("maps each game (newest first) to its change", () => {
    const points = [pt(10, 0), pt(110, 20), pt(210, 5)];
    const games = [
      { matchId: "B", gameEndTimestampMs: 200 },
      { matchId: "A", gameEndTimestampMs: 100 },
    ];
    expect(lpChanges(points, games)).toEqual(new Map([["B", -15], ["A", 20]]));
  });
});

describe("LP and the games Riot counted", () => {
  const H = 3_600_000;
  const pt = (t: number, lp: number, wins?: number, losses?: number) => ({ t, tier: "GOLD", division: "II", lp, wins, losses });
  const game = (matchId: string, end: number, win: boolean, extra = {}) => ({ matchId, gameEndTimestampMs: end, win, queueId: 420, durationSec: 1800, ...extra });

  it("gives no LP to a game when another one was counted between the same reads", () => {
    const g = [game("A", 2 * H, true)];
    expect(lpChanges([pt(H, 40, 10, 9), pt(3 * H, 61, 11, 9)], g).get("A")).toBe(21);
    // A hidden win: +41 is two games.
    expect(lpChanges([pt(H, 40, 10, 9), pt(3 * H, 81, 12, 9)], g).size).toBe(0);
    // A hidden loss: +3 is two games.
    expect(lpChanges([pt(H, 40, 10, 9), pt(3 * H, 43, 11, 10)], g).size).toBe(0);
  });

  it("still works with old reads, and when the client reports no losses", () => {
    const g = [game("A", 2 * H, false)];
    expect(lpChanges([pt(H, 40), pt(3 * H, 23)], g).get("A")).toBe(-17);
    // The first read with counts: nothing says it is still that season.
    expect(lpChanges([pt(H, 40), pt(3 * H, 23, 10, 10)], g).size).toBe(0);
    const known = (p: ReturnType<typeof pt>) => ({ ...p, seasonId: 12 });
    expect(lpChanges([known(pt(H, 40, 10, 0)), known(pt(3 * H, 23, 10, 0))], g).get("A")).toBe(-17);
  });

  it("a demotion and a promotion are that game's own change", () => {
    const silver = { t: 3 * H, tier: "SILVER", division: "I", lp: 75, wins: 10, losses: 10 };
    const gold = { t: H, tier: "GOLD", division: "IV", lp: 0, wins: 10, losses: 9 };
    expect(lpChanges([gold, silver], [game("A", 2 * H, false)]).get("A")).toBe(-25);
    expect(lpChanges([{ ...silver, t: H }, { ...gold, t: 3 * H, lp: 4, wins: 11, losses: 10 }], [game("A", 2 * H, true)]).get("A")).toBe(29);
  });

  it("a remake never takes the LP of the game next to it", () => {
    const games = [game("win", 3 * H, true), game("remake", 2 * H, false, { durationSec: 120 })];
    const map = lpChanges([pt(H, 40, 10, 9), pt(4 * H, 60, 11, 9)], games);
    expect(map.has("remake")).toBe(false);
    // Riot counted one win and nothing else, so the +20 is the win's.
    expect(map.get("win")).toBe(20);
    // Without counters nobody can tell.
    expect(lpChanges([pt(H, 40), pt(4 * H, 60)], games).size).toBe(0);
  });

  it("inactivity: LP lost with no game goes to none", () => {
    const decay = [pt(H, 60, 10, 9), pt(3 * H, 81, 11, 9), pt(400 * H, 6, 11, 9)];
    const games = [game("A", 2 * H, true)];
    expect(lpChanges(decay, games).get("A")).toBe(21);
    expect(lpOver(decay, games, 0, Infinity)).toBe(21);
  });

  it("a day's total needs reads around exactly that day's games", () => {
    const games = [game("C", 30 * H, true), game("B", 28 * H, false), game("A", 5 * H, true)];
    const day = (points: Parameters<typeof lpOver>[0]) => lpOver(points, games, 24 * H, 48 * H);
    expect(day([pt(H, 10), pt(6 * H, 30), pt(31 * H, 33)])).toBe(3);
    // The base is older than yesterday's game: that LP is not today's.
    expect(day([pt(H, 10), pt(31 * H, 33)])).toBeNull();
    // Nothing read since the last game.
    expect(day([pt(H, 10), pt(6 * H, 30), pt(29 * H, 13)])).toBeNull();
    // Riot counted three games, the app has two.
    expect(day([pt(H, 10), pt(6 * H, 30, 5, 5), pt(31 * H, 13, 6, 7)])).toBeNull();
    // A new season in between.
    expect(day([pt(6 * H, 30), { t: 29 * H, tier: "IRON", division: "IV", lp: 0 }, { t: 31 * H, tier: "IRON", division: "IV", lp: 38 }])).toBeNull();
  });

  it("a read after midnight still belongs to the day of its games", () => {
    const games = [game("B", 47.9 * H, true), game("A", 46 * H, true)];
    expect(lpOver([pt(40 * H, 10), pt(48.2 * H, 52)], games, 24 * H, 48 * H)).toBe(42);
  });
});
