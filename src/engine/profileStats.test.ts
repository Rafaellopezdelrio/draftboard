import { describe, it, expect } from "vitest";
import { champTable, currentStreak, dayGroups, mainRole, rollingWinRate } from "./profileStats";
import type { MatchRow } from "../services/matchRepo";

const row = (o: Partial<MatchRow>): MatchRow => ({
  matchId: "EUW1_1",
  championId: 1,
  win: true,
  kills: 0,
  deaths: 0,
  assists: 0,
  cs: 0,
  durationSec: 1800,
  gameEndTimestampMs: 0,
  queueId: 420,
  position: "MIDDLE",
  opponentChampionId: 0,
  visionScore: null,
  goldEarned: null,
  ...o,
});

describe("champTable", () => {
  it("averages per champion, most games first, CS/min without supports", () => {
    const rows = champTable([
      row({ championId: 7, kills: 4, deaths: 2, assists: 6, cs: 240 }),
      row({ championId: 7, win: false, kills: 2, deaths: 4, assists: 0, cs: 180 }),
      row({ championId: 9, position: "UTILITY", cs: 30 }),
    ]);
    expect(rows.map((r) => r.championId)).toEqual([7, 9]);
    expect(rows[0]).toMatchObject({ games: 2, wins: 1, k: 3, d: 3, a: 3, kda: 2, csMin: 7, timePlayed: 3600 });
    expect(rows[1].csMin).toBeNull();
  });
});

describe("dayGroups", () => {
  it("splits newest-first games by local day with the day's wins", () => {
    const d1 = new Date(2026, 10, 30, 20).getTime();
    const d1b = new Date(2026, 10, 30, 1).getTime();
    const d0 = new Date(2026, 10, 29, 23).getTime();
    const g = dayGroups([
      row({ matchId: "a", gameEndTimestampMs: d1 }),
      row({ matchId: "b", gameEndTimestampMs: d1b, win: false }),
      row({ matchId: "c", gameEndTimestampMs: d0 }),
    ]);
    expect(g.map((x) => x.games.map((m) => m.matchId))).toEqual([["a", "b"], ["c"]]);
    expect(g[0].wins).toBe(1);
    expect(g[0].day).toBe(new Date(2026, 10, 30).getTime());
  });
});

describe("mainRole", () => {
  it("is the role with most games, ignoring games without one", () => {
    expect(mainRole([row({ position: "JUNGLE" }), row({ position: "JUNGLE" }), row({ position: "TOP" }), row({ position: "" })])).toBe("JUNGLE");
    expect(mainRole([row({ position: "" })])).toBeNull();
  });
});

describe("rollingWinRate / currentStreak", () => {
  // Newest first, as the app keeps them.
  const games = (results: string) =>
    [...results].map((r, i) => row({ matchId: `m${i}`, win: r === "W", durationSec: r === "R" ? 200 : 1800 }));

  it("win % of each run of games, oldest first, remakes skipped", () => {
    expect(rollingWinRate(games("WWLRL"), 2)).toEqual([0, 50, 100]);
    expect(rollingWinRate(games("WL"), 10)).toEqual([]);
  });

  it("streak from the newest game, remakes ignored, null under 2", () => {
    expect(currentStreak(games("LRLLW"))).toEqual({ win: false, count: 3 });
    expect(currentStreak(games("WL"))).toBeNull();
    expect(currentStreak([])).toBeNull();
  });
});
