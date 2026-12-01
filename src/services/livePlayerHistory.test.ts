import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./riotApi", () => ({ getRecentMatchIds: vi.fn(), getMatchFull: vi.fn() }));

import { getMatchFull, getRecentMatchIds, type MatchFull } from "./riotApi";
import {
  __testOnly_resetLiveHistory,
  opggProfileUrl,
  recentGamesOf,
  standOuts,
  summarizeHistory,
  type RecentGame,
} from "./livePlayerHistory";

const cfg = { apiKey: "", region: "euw1" as const, riotIdName: "", riotIdTag: "" };
const full = (matchId: string, endTsMs: number, durationSec = 1800, win = true, championId = 1) =>
  ({
    matchId,
    endTsMs,
    durationSec,
    queueId: 420,
    teams: [],
    participants: [{ puuid: "p", championId, win, kills: 3, deaths: 4, assists: 5 }],
  }) as unknown as MatchFull;

beforeEach(() => {
  __testOnly_resetLiveHistory();
  vi.mocked(getRecentMatchIds).mockReset();
  vi.mocked(getMatchFull).mockReset();
});

describe("recentGamesOf", () => {
  it("reads the games newest first, leaves out remakes and failures, and keeps them for a while", async () => {
    vi.mocked(getRecentMatchIds).mockResolvedValue(["A", "B", "C", "D"]);
    vi.mocked(getMatchFull).mockImplementation(async (_c, id) => {
      if (id === "C") throw new Error("429");
      if (id === "D") return full("D", 400, 200); // remake
      return full(id, id === "A" ? 100 : 300);
    });
    const games = await recentGamesOf(cfg, "p", 420);
    expect(getRecentMatchIds).toHaveBeenCalledWith(cfg, "p", 12, 420);
    expect(games!.map((g) => g.matchId)).toEqual(["B", "A"]);
    expect(games![0]).toEqual({ matchId: "B", championId: 1, win: true, kills: 3, deaths: 4, assists: 5, endTs: 300 });
    await recentGamesOf(cfg, "p", 420);
    expect(getRecentMatchIds).toHaveBeenCalledTimes(1);
  });

  it("is null when Riot fails, and asks again next time", async () => {
    vi.mocked(getRecentMatchIds).mockRejectedValue(new Error("403"));
    expect(await recentGamesOf(cfg, "p")).toBeNull();
    expect(await recentGamesOf(cfg, "p")).toBeNull();
    expect(getRecentMatchIds).toHaveBeenCalledTimes(2);
  });
});

const g = (championId: number, win: boolean, deaths = 2): RecentGame => ({ matchId: "x", championId, win, kills: 4, deaths, assists: 6, endTs: 0 });

describe("summarizeHistory", () => {
  it("record, games on the champion, most played and the streak from the newest game", () => {
    const s = summarizeHistory([g(1, false), g(1, false), g(2, true), g(1, true), g(3, true)], 1);
    expect(s).toMatchObject({ games: 5, wins: 3, onChamp: { games: 3, wins: 1 }, streak: { win: false, n: 2 }, avgDeaths: 2 });
    expect(s.onChamp!.kda).toBeCloseTo(5); // (12 + 18) / 6
    expect(s.mostPlayed.map((c) => c.championId)).toEqual([1, 2, 3]);
  });

  it("no games on the champion and no games at all", () => {
    expect(summarizeHistory([g(2, true)], 1).onChamp).toBeNull();
    expect(summarizeHistory([], 1)).toMatchObject({ games: 0, streak: null, avgDeaths: 0 });
  });
});

describe("standOuts", () => {
  it("one-trick, good on the champion and a win streak", () => {
    const keys = standOuts(summarizeHistory([g(1, true), g(1, true), g(1, true), g(1, false), g(2, true)], 1)).map((n) => n.key);
    expect(keys).toEqual(["oneTrick", "goodOnChamp", "winStreak"]);
  });

  it("new on the champion, losing and dying a lot", () => {
    const games = Array.from({ length: 8 }, (_, i) => g(2, i >= 6, 9));
    const notes = standOuts(summarizeHistory(games, 1));
    expect(notes.map((n) => n.key)).toEqual(["firstTimeRecent", "lossStreak", "manyDeaths"]);
    expect(notes.find((n) => n.key === "manyDeaths")!.n).toBe(9);
  });

  it("form over the last games when there is no streak", () => {
    const hot = [g(2, true), g(2, false), g(2, true), g(2, true), g(2, true), g(2, false), g(2, true), g(2, true), g(2, true), g(2, true)];
    expect(standOuts(summarizeHistory(hot, 2)).map((n) => n.key)).toContain("hotForm");
  });

  it("says nothing with fewer than three games", () => {
    expect(standOuts(summarizeHistory([g(1, true), g(1, true)], 1))).toEqual([]);
  });
});

describe("opggProfileUrl", () => {
  it("builds the page from region and Riot ID", () => {
    expect(opggProfileUrl("euw1", "Señor Ñu#EUW")).toBe("https://op.gg/lol/summoners/euw/Se%C3%B1or%20%C3%91u-EUW");
    expect(opggProfileUrl("la2", "a#LAS")).toBe("https://op.gg/lol/summoners/las/a-LAS");
    expect(opggProfileUrl("euw1", "NoTag")).toBeNull();
    expect(opggProfileUrl("xx9", "a#B")).toBeNull();
  });
});
