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
  const pt = (t: number, lp: number) => ({ t, tier: "GOLD", division: "II", lp });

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
