import { describe, it, expect, vi, beforeEach } from "vitest";

const mockInvoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

const riot = vi.hoisted(() => ({
  ids: vi.fn(async (..._a: unknown[]) => [] as string[]),
  load: vi.fn(async (..._a: unknown[]) => [] as unknown[]),
  account: vi.fn(async (..._a: unknown[]) => ({ puuid: "riot-p" })),
  proxy: "https://proxy",
}));
vi.mock("./riotApi", () => ({
  getAccountByRiotId: (...a: unknown[]) => riot.account(...a),
  getRecentMatchIds: (...a: unknown[]) => riot.ids(...a),
  getRiotProxyUrl: () => riot.proxy,
}));
vi.mock("./matchCache", () => ({ loadMatches: (...a: unknown[]) => riot.load(...a) }));
const opgg = vi.hoisted(() => ({ fetch: vi.fn(async (_url: string): Promise<unknown> => { throw new Error("off"); }) }));
vi.mock("./proxyFetch", () => ({ fetchProxyJson: (url: string) => opgg.fetch(url) }));
vi.mock("./accountResolve", () => ({
  settingsOrDefault: async () => ({ apiKey: "", region: "euw1", riotIdName: "", riotIdTag: "" }),
}));

const terms = vi.hoisted(() => ({ require: vi.fn() }));
vi.mock("./termsConsent", () => ({ requireTerms: () => terms.require() }));

import { ENRICH_MS, HISTORY_RETRY_MS, HISTORY_TRIES, RIOT_SOLO_GAMES, RIOT_TEAM_MATCHES, habitsOf, onlyPlayer, scoutPlayer, scoutTeam, soloChampsOf } from "./lobbyScout";

describe("scoutPlayer", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    Object.defineProperty(globalThis, "__TAURI_INTERNALS__", {
      value: {},
      writable: true,
      configurable: true,
    });
  });

  it("returns null when LCU lookup throws (client closed)", async () => {
    mockInvoke.mockRejectedValue(new Error("LCU down"));
    expect(await scoutPlayer(0, 266, 12345)).toBeNull();
  });

  it("returns a populated player with rank when LCU answers", async () => {
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "lcu_summoner_by_id") {
        return {
          summonerId: 12345,
          gameName: "Faker",
          summonerLevel: 800,
          puuid: "abc",
        };
      }
      if (cmd === "lcu_get_json") {
        return {
          queueMap: {
            RANKED_SOLO_5x5: {
              tier: "CHALLENGER",
              division: "I",
              leaguePoints: 1234,
              wins: 80,
              losses: 60,
            },
          },
        };
      }
      return null;
    });
    const p = await scoutPlayer(0, 64, 12345);
    expect(p).not.toBeNull();
    expect(p?.summonerName).toBe("Faker");
    expect(p?.level).toBe(800);
    expect(p?.soloRank).toBe("CHALLENGER I");
    expect(p?.soloLp).toBe(1234);
    expect(p?.soloGames).toBe(140);
    expect(p?.soloWinRate).toBeCloseTo(80 / 140, 3);
  });

  it("leaves soloRank null for UNRANKED entries (start-of-season state)", async () => {
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "lcu_summoner_by_id") {
        return { summonerId: 1, gameName: "New", summonerLevel: 30, puuid: "x" };
      }
      if (cmd === "lcu_get_json") {
        return {
          queueMap: {
            RANKED_SOLO_5x5: { tier: "UNRANKED", division: "", leaguePoints: 0, wins: 0, losses: 0 },
          },
        };
      }
      return null;
    });
    const p = await scoutPlayer(0, 1, 1);
    expect(p?.soloRank).toBeNull();
  });

  it("survives ranked endpoint failure (404) and still returns profile", async () => {
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "lcu_summoner_by_id") {
        return { summonerId: 9, gameName: "Foo", summonerLevel: 50, puuid: "p" };
      }
      throw new Error("ranked 404");
    });
    const p = await scoutPlayer(0, 1, 9);
    expect(p?.summonerName).toBe("Foo");
    expect(p?.soloRank).toBeNull();
  });
});

describe("scoutTeam", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    riot.ids.mockReset().mockResolvedValue([]);
    riot.load.mockReset().mockResolvedValue([]);
    riot.account.mockReset().mockResolvedValue({ puuid: "riot-p" });
    opgg.fetch.mockReset().mockRejectedValue(new Error("off"));
    Object.defineProperty(globalThis, "__TAURI_INTERNALS__", {
      value: {},
      writable: true,
      configurable: true,
    });
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "lcu_summoner_by_id") {
        return { summonerId: 1, gameName: "X", summonerLevel: 30, puuid: "p" };
      }
      return null;
    });
  });

  describe("season mains from op.gg", () => {
    const oneSoloGame = () =>
      mockInvoke.mockImplementation(async (_cmd: string, args?: { path?: string }) => {
        if (args?.path?.startsWith("/lol-summoner/v2/summoners/puuid/")) return { gameName: "Amigo", tagLine: "EUW" };
        if (args?.path?.includes("match-history")) {
          return {
            games: {
              games: [{ gameId: 1, queueId: 420, gameDuration: 1800, participants: [{ puuid: "abc", championId: 7, stats: { win: true } }] }],
            },
          };
        }
        return null;
      });
    const season = (soloGames: number, rankedGames: number) => ({
      soloGames,
      rankedGames,
      champions: [
        { championId: 60, play: 90, win: 50 },
        { championId: 59, play: 40, win: 20 },
        { championId: 56, play: 30, win: 18 },
        { championId: 121, play: 10, win: 5 },
      ],
    });

    it("mostly solo queue -> the season's three most played, Riot not asked", async () => {
      oneSoloGame();
      opgg.fetch.mockResolvedValue(season(170, 180));
      const [p] = await scoutTeam([{ cellId: 0, championId: 0, puuid: "abc", gameName: "Amigo" }]);
      expect(opgg.fetch.mock.calls[0][0]).toBe("https://proxy/opgg/summoner?name=Amigo&tag=EUW&region=euw");
      expect(p?.soloSeason).toBe(170);
      expect(p?.soloChamps).toEqual([
        { championId: 60, games: 90, wins: 50 },
        { championId: 59, games: 40, wins: 20 },
        { championId: 56, games: 30, wins: 18 },
      ]);
      expect(riot.ids).not.toHaveBeenCalled();
    });

    it("mostly Flex or 5s -> keeps the recent solo games and asks Riot", async () => {
      oneSoloGame();
      opgg.fetch.mockResolvedValue(season(20, 180));
      const [p] = await scoutTeam([{ cellId: 0, championId: 0, puuid: "abc", gameName: "Amigo" }]);
      expect(p?.soloSeason).toBeUndefined();
      expect(p?.soloChamps).toEqual([{ championId: 7, games: 1, wins: 1 }]);
      expect(riot.ids).toHaveBeenCalled();
    });

    it("legal notice not accepted -> no name goes to op.gg", async () => {
      oneSoloGame();
      opgg.fetch.mockResolvedValue(season(170, 180));
      terms.require.mockImplementation(() => { throw new Error("Legal notice not accepted yet"); });
      try {
        await scoutTeam([{ cellId: 0, championId: 0, puuid: "abc", gameName: "Amigo" }]);
      } finally {
        terms.require.mockReset();
      }
      expect(opgg.fetch).not.toHaveBeenCalled();
    });

    it("no tag from the client -> op.gg not asked", async () => {
      await scoutTeam([{ cellId: 0, championId: 0, puuid: "abc", gameName: "Amigo" }]);
      expect(opgg.fetch).not.toHaveBeenCalled();
    });
  });

  it("skips entries without a real summonerId (bots / hidden enemies)", async () => {
    const out = await scoutTeam([
      { cellId: 0, championId: 1, summonerId: 0 },
      { cellId: 1, championId: 2, summonerId: undefined },
      { cellId: 2, championId: 3, summonerId: 99 },
    ]);
    expect(out).toHaveLength(1);
  });

  it("uses the PUUID and name champ select gives, without the summoner lookup", async () => {
    const out = await scoutTeam([{ cellId: 3, championId: 0, summonerId: 0, puuid: "abc", gameName: "Amigo" }]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ cellId: 3, puuid: "abc", summonerName: "Amigo", loaded: true });
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "lcu_summoner_by_id")).toBe(false);
  });

  it("runs lookups in parallel (single batch via Promise.all)", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    mockInvoke.mockImplementation(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight--;
      return { summonerId: 1, gameName: "X", summonerLevel: 30, puuid: "p" };
    });
    await scoutTeam([
      { cellId: 0, championId: 1, summonerId: 1 },
      { cellId: 1, championId: 2, summonerId: 2 },
      { cellId: 2, championId: 3, summonerId: 3 },
    ]);
    // At least 2 lookups inflight at the same time -> parallel.
    expect(maxInFlight).toBeGreaterThan(1);
  });

  it("publishes local rows while a teammate hangs and counts LCU time in the 12s budget", async () => {
    vi.useFakeTimers();
    try {
      const progress = vi.fn();
      mockInvoke.mockImplementation(async (_cmd, { path }) => {
        if (path.includes("ranked-stats/slow")) {
          await new Promise((resolve) => setTimeout(resolve, ENRICH_MS + 100));
        }
        return null;
      });
      const request = scoutTeam([
        { cellId: 0, championId: 0, puuid: "fast" },
        { cellId: 1, championId: 0, puuid: "slow" },
      ], progress);
      await vi.advanceTimersByTimeAsync(1);
      expect(progress).toHaveBeenCalledWith([expect.objectContaining({ soloRecent: 0 }), null]);
      await vi.advanceTimersByTimeAsync(ENRICH_MS - 1);
      const rows = await request;
      expect(rows[1]).toBeNull();
      await vi.advanceTimersByTimeAsync(200);
      expect(rows[1]).toBeNull();
      expect(progress).toHaveBeenCalledTimes(1);
      expect(mockInvoke.mock.calls.some(([, a]) => a.path.includes("/slow/matches"))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  // A 5s / Flex group: the newest pages hold no solo games (Rafael, 13/12).
  const historyMock = (pageOf: (beg: number) => Array<{ gameId: number; queueId: number }>) => {
    const paths: string[] = [];
    mockInvoke.mockImplementation(async (cmd: string, args?: { path?: string }) => {
      if (cmd === "lcu_summoner_by_id") return { summonerId: 1, gameName: "X", summonerLevel: 30, puuid: "p" };
      if (args?.path?.startsWith("/lol-summoner/v2/summoners/puuid/")) return { gameName: "X", tagLine: "EUW" };
      if (!args?.path?.includes("match-history")) return null;
      paths.push(args.path);
      const beg = Number(/begIndex=(\d+)/.exec(args.path)![1]);
      const games = pageOf(beg).map((g) => ({ ...g, gameDuration: 1800, participants: [{ championId: 7, stats: { win: true } }] }));
      return { games: { games } };
    });
    return paths;
  };
  const page = (beg: number, queueId: number, n = 20) =>
    Array.from({ length: n }, (_, i) => ({ gameId: beg + i, queueId }));

  it("looks past the newest 20 games until it finds enough solo games", async () => {
    const paths = historyMock((beg) => page(beg, beg < 40 ? 710 : 420));
    const [p] = await scoutTeam([{ cellId: 0, championId: 1, summonerId: 1 }]);
    expect(paths).toHaveLength(3);
    expect(p?.soloRecent).toBe(20);
    expect(p?.soloChamps?.[0]).toEqual({ championId: 7, games: 20, wins: 20 });
    // Position and streak come from the newest page only.
    expect(p?.champGames?.[7]).toBe(20);
  });

  it("stops at the end of the history and at a page the client repeats", async () => {
    const short = historyMock((beg) => (beg === 0 ? page(0, 710) : page(beg, 710, 5)));
    let [p] = await scoutTeam([{ cellId: 0, championId: 1, summonerId: 1 }]);
    expect(short).toHaveLength(2);
    expect(p?.soloRecent).toBe(0);
    const repeated = historyMock(() => page(0, 440));
    [p] = await scoutTeam([{ cellId: 0, championId: 1, summonerId: 1 }]);
    expect(repeated).toHaveLength(2);
    expect(p?.soloChamps).toEqual([]);
  });

  it("gives up after five pages", async () => {
    const paths = historyMock((beg) => page(beg, 710));
    await scoutTeam([{ cellId: 0, championId: 1, summonerId: 1 }]);
    expect(paths).toHaveLength(5);
  });

  // Rafael 13/12: the client was slow at the start of champ select and a
  // whole team came back without solo queue.
  it("retries a history page the client fails to answer", async () => {
    vi.useFakeTimers();
    try {
      let fails = 2;
      mockInvoke.mockImplementation(async (_cmd: string, args?: { path?: string }) => {
        if (!args?.path?.includes("match-history")) return null;
        if (fails-- > 0) throw new Error("LCU GET request");
        return { games: { games: page(0, 420, 5).map((g) => ({ ...g, gameDuration: 1800, participants: [{ championId: 7, stats: { win: true } }] })) } };
      });
      const done = scoutTeam([{ cellId: 0, championId: 1, puuid: "p" }]);
      await vi.advanceTimersByTimeAsync(2 * HISTORY_RETRY_MS);
      const [p] = await done;
      expect(p?.soloRecent).toBe(5);
    } finally {
      vi.useRealTimers();
    }
  });

  // Rafael 13/12: "son 3 personajes no 2". The client gives other players'
  // newest 21 games only; Riot's solo queue list fills in.
  it("fills in from Riot's solo queue list when the client gives under three champions", async () => {
    riot.ids.mockReset().mockResolvedValue(["EUW1_1", "EUW1_2", "EUW1_3", "EUW1_4"]);
    // Riot's API takes its own PUUID, not the client's ("p"), so the Riot ID
    // is resolved first (Codex review, 16/12).
    riot.load.mockReset().mockResolvedValue([
      { matchId: "EUW1_2", durationSec: 1800, participants: [{ puuid: "riot-p", championId: 8, win: true }] },
      { matchId: "EUW1_3", durationSec: 1700, participants: [{ puuid: "riot-p", championId: 9, win: false }] },
      { matchId: "EUW1_4", durationSec: 200, participants: [{ puuid: "riot-p", championId: 10, win: false }] }, // remake
    ]);
    historyMock(() => [{ gameId: 1, queueId: 420 }, { gameId: 50, queueId: 440 }]);
    const [p] = await scoutTeam([{ cellId: 0, championId: 1, puuid: "p" }]);
    expect(riot.account).toHaveBeenCalledWith(expect.anything(), "X", "EUW", true);
    expect(riot.ids).toHaveBeenCalledWith(expect.anything(), "riot-p", RIOT_SOLO_GAMES, 420);
    // Game 1 came from the client: not asked to Riot again.
    expect(riot.load.mock.calls[0][1]).toEqual(["EUW1_2", "EUW1_3", "EUW1_4"]);
    expect(p?.soloRecent).toBe(3);
    expect(p?.soloChamps?.map((c) => c.championId)).toEqual([7, 8, 9]);
  });

  it("does not ask Riot when the client already gives three champions", async () => {
    riot.ids.mockReset().mockResolvedValue([]);
    mockInvoke.mockImplementation(async (_cmd: string, args?: { path?: string }) => {
      if (!args?.path?.includes("match-history")) return null;
      const games = [7, 8, 9].map((championId, i) => ({ gameId: i, queueId: 420, gameDuration: 1800, participants: [{ championId, stats: { win: true } }] }));
      return { games: { games } };
    });
    const [p] = await scoutTeam([{ cellId: 0, championId: 1, puuid: "p" }]);
    expect(p?.soloChamps).toHaveLength(3);
    expect(riot.ids).not.toHaveBeenCalled();
  });

  it("publishes Riot games while another season is pending and preserves the earlier snapshot", async () => {
    vi.useFakeTimers();
    try {
      historyMock(() => [{ gameId: 1, queueId: 420 }]);
      opgg.fetch.mockImplementationOnce(() => new Promise(() => {}));
      riot.ids.mockResolvedValue(["EUW1_2"]);
      riot.load.mockResolvedValue([
        { matchId: "EUW1_2", durationSec: 1800, participants: [{ puuid: "riot-p", championId: 8, win: true }] },
      ]);
      const progress = vi.fn();
      const request = scoutTeam([
        { cellId: 0, championId: 0, puuid: "p" },
        { cellId: 1, championId: 0, puuid: "q" },
      ], progress);
      await vi.advanceTimersByTimeAsync(1);
      expect(progress.mock.calls[1][0][1].soloRecent).toBe(1);
      expect(progress).toHaveBeenLastCalledWith([
        expect.objectContaining({ puuid: "p", soloRecent: 1 }),
        expect.objectContaining({ puuid: "q", soloRecent: 2 }),
      ]);
      await vi.advanceTimersByTimeAsync(ENRICH_MS);
      expect(await request).toEqual(progress.mock.lastCall?.[0]);
      expect(riot.account).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reuses only the same player's stats and keeps the current pick on retry", async () => {
    historyMock(() => [{ gameId: 1, queueId: 420 }]);
    const previous = await scoutTeam([
      { cellId: 0, championId: 0, puuid: "a" },
      { cellId: 1, championId: 0, puuid: "b" },
    ]);
    mockInvoke.mockClear();
    const rows = await scoutTeam([
      { cellId: 1, championId: 7, puuid: "b" },
      { cellId: 0, championId: 8, puuid: "c" },
    ], undefined, previous);
    expect(rows).toMatchObject([{ puuid: "b", championId: 7 }, { puuid: "c", championId: 8 }]);
    expect(previous[1]?.championId).toBe(0);
    expect(mockInvoke.mock.calls.filter(([, args]) => args.path.includes("ranked-stats")).map(([, args]) => args.path))
      .toEqual(["/lol-ranked/v1/ranked-stats/c"]);
  });

  it("continues the Riot queue when reporting the first player's progress throws", async () => {
    historyMock(() => [{ gameId: 1, queueId: 420 }]);
    riot.ids.mockResolvedValue(["EUW1_2"]);
    riot.load.mockResolvedValue([
      { matchId: "EUW1_2", durationSec: 1800, participants: [{ puuid: "riot-p", championId: 8, win: true }] },
    ]);
    let failed = false;
    const rows = await scoutTeam([
      { cellId: 0, championId: 0, puuid: "p" },
      { cellId: 1, championId: 0, puuid: "q" },
    ], ([first, second]) => {
      if (first?.soloRecent === 2 && second?.soloRecent !== 2) {
        failed = true;
        throw new Error("progress failed");
      }
    });
    expect(failed).toBe(true);
    expect(rows.map((p) => p?.soloRecent)).toEqual([2, 2]);
    expect(riot.load).toHaveBeenCalledTimes(2);
  });

  it("downloads at most RIOT_TEAM_MATCHES games per team", async () => {
    riot.ids.mockReset().mockResolvedValue(Array.from({ length: 40 }, (_, i) => `EUW1_${100 + i}`));
    historyMock(() => [{ gameId: 1, queueId: 420 }]);
    await scoutTeam([
      { cellId: 0, championId: 1, puuid: "p" },
      { cellId: 1, championId: 1, puuid: "q" },
    ]);
    const loaded = riot.load.mock.calls.reduce((n, c) => n + (c[1] as string[]).length, 0);
    expect(loaded).toBe(RIOT_TEAM_MATCHES);
    // Four at a time, so the deadline can stop it between groups.
    expect(riot.load.mock.calls.every((c) => (c[1] as string[]).length <= 4)).toBe(true);
  });

  it("no Riot ID from the client -> Riot not asked", async () => {
    mockInvoke.mockImplementation(async (_cmd: string, args?: { path?: string }) => {
      if (!args?.path?.includes("match-history")) return null;
      return { games: { games: [{ gameId: 1, queueId: 420, gameDuration: 1800, participants: [{ championId: 7, stats: { win: true } }] }] } };
    });
    const [p] = await scoutTeam([{ cellId: 0, championId: 1, puuid: "p" }]);
    expect(p?.soloRecent).toBe(1);
    expect(riot.account).not.toHaveBeenCalled();
    expect(riot.ids).not.toHaveBeenCalled();
  });

  it("a stuck op.gg / Riot never holds the client's data back", async () => {
    vi.useFakeTimers();
    try {
      historyMock(() => [{ gameId: 1, queueId: 420 }]);
      const profile = { soloGames: 90, rankedGames: 100, champions: [{ championId: 99, name: "Lux", play: 50, win: 30 }] };
      opgg.fetch.mockImplementation(() => new Promise((r) => setTimeout(() => r(profile), ENRICH_MS + 1000)));
      let done = false;
      const out = scoutTeam([{ cellId: 0, championId: 1, puuid: "p" }]).then((r) => ((done = true), r));
      await vi.advanceTimersByTimeAsync(ENRICH_MS - 100);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      const [p] = await out;
      expect(p?.soloChamps?.[0].championId).toBe(7);
      // A late op.gg answer changes nothing already on screen, and Riot is
      // not asked afterwards (Codex review 16/12).
      await vi.advanceTimersByTimeAsync(2000);
      expect(opgg.fetch).toHaveBeenCalled();
      expect(p?.soloSeason).toBeUndefined();
      expect(p?.soloChamps?.[0].championId).toBe(7);
      expect(riot.account).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a slow Riot stops asking once the scout is on screen", async () => {
    vi.useFakeTimers();
    try {
      historyMock(() => [{ gameId: 1, queueId: 420 }]);
      riot.account.mockImplementation(() => new Promise((r) => setTimeout(() => r({ puuid: "riot-p" }), ENRICH_MS + 1000)));
      const out = scoutTeam([{ cellId: 0, championId: 1, puuid: "p" }]);
      await vi.advanceTimersByTimeAsync(ENRICH_MS + 100);
      const [p] = await out;
      await vi.advanceTimersByTimeAsync(2000);
      expect(riot.account).toHaveBeenCalled();
      expect(riot.ids).not.toHaveBeenCalled();
      expect(p?.soloRecent).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the client's games when Riot fails", async () => {
    riot.ids.mockReset().mockRejectedValue(new Error("429"));
    historyMock(() => [{ gameId: 1, queueId: 420 }]);
    const [p] = await scoutTeam([{ cellId: 0, championId: 1, puuid: "p" }]);
    expect(p?.soloRecent).toBe(1);
    expect(p?.soloChamps?.[0].championId).toBe(7);
  });

  it("stops retrying after three failures", async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      mockInvoke.mockImplementation(async (_cmd: string, args?: { path?: string }) => {
        if (!args?.path?.includes("match-history")) return null;
        calls++;
        throw new Error("LCU GET request");
      });
      const done = scoutTeam([{ cellId: 0, championId: 1, puuid: "p" }]);
      await vi.advanceTimersByTimeAsync(HISTORY_TRIES * HISTORY_RETRY_MS);
      const [p] = await done;
      expect(calls).toBe(HISTORY_TRIES);
      expect(p?.soloRecent).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("soloChampsOf", () => {
  const game = (queueId: number, championId: number, win: boolean, gameDuration = 1800) => ({
    queueId,
    gameDuration,
    participants: [{ championId, stats: { win } }],
  });

  it("counts solo queue games per champion, most played first, with wins", () => {
    const out = soloChampsOf([
      game(420, 1, true),
      game(420, 2, false),
      game(420, 1, false),
      game(440, 3, true), // Flex: left out
      game(710, 3, true), // 5s: left out
      game(420, 4, true, 200), // remake: left out
    ]);
    expect(out.recent).toBe(3);
    expect(out.champs).toEqual([
      { championId: 1, games: 2, wins: 1 },
      { championId: 2, games: 1, wins: 0 },
    ]);
  });

  it("keeps the top three and handles no solo queue at all", () => {
    expect(soloChampsOf([1, 2, 3, 4].map((c) => game(420, c, true))).champs).toHaveLength(3);
    expect(soloChampsOf([game(440, 1, true)])).toEqual({ recent: 0, champs: [] });
  });
});

describe("habitsOf", () => {
  const g = (championId: number, win: boolean, lane: string, role = "SOLO", gameDuration = 1800) => ({
    queueId: 420,
    gameDuration,
    participants: [{ championId, stats: { win }, timeline: { lane, role } }],
  });

  it("usual position, streak from the newest game and games per champion", () => {
    const out = habitsOf([
      g(1, true, "JUNGLE", "NONE"),
      g(1, true, "JUNGLE", "NONE"),
      g(2, true, "JUNGLE", "NONE"),
      g(2, false, "NONE", "SUPPORT"),
      g(1, false, "JUNGLE", "NONE"),
      g(3, true, "JUNGLE", "NONE"),
      g(3, true, "TOP", "SOLO", 100), // remake: ignored
    ]);
    expect(out.mainRole).toBe("JUNGLE");
    expect(out.streak).toEqual({ win: true, n: 3 });
    expect(out.champGames).toEqual({ 1: 3, 2: 2, 3: 1 });
  });

  it("no position when mixed or few games, no streak under three", () => {
    const out = habitsOf([g(1, true, "TOP"), g(1, false, "MIDDLE"), g(1, true, "BOTTOM", "CARRY")]);
    expect(out.mainRole).toBeNull();
    expect(out.streak).toBeNull();
    expect(habitsOf([]).streak).toBeNull();
  });
});

describe("onlyPlayer", () => {
  const ten = Array.from({ length: 10 }, (_, i) => ({ participantId: i + 1, championId: 100 + i }));

  it("finds the player among ten by participantIdentities", () => {
    const g = { participants: ten, participantIdentities: [{ participantId: 7, player: { puuid: "me" } }] };
    expect(onlyPlayer(g, "me")?.participants).toEqual([{ participantId: 7, championId: 106 }]);
  });

  it("finds the player by the puuid on the participant", () => {
    const g = { participants: ten.map((p, i) => ({ ...p, puuid: i === 3 ? "me" : `x${i}` })) };
    expect(onlyPlayer(g, "me")?.participants?.[0].championId).toBe(103);
  });

  it("a single participant is the player; ten without a match are skipped", () => {
    expect(onlyPlayer({ participants: [{ championId: 5 }] }, "me")?.participants?.[0].championId).toBe(5);
    expect(onlyPlayer({ participants: ten }, "me")).toBeNull();
  });
});
