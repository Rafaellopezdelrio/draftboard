import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const m = vi.hoisted(() => ({
  lcuMasteries: vi.fn(),
  lcuRank: vi.fn(),
  lcuFlexRank: vi.fn(),
  loadSettings: vi.fn(),
  getTopMasteries: vi.fn(),
  getLeagueEntriesByPuuid: vi.fn(),
  getRiotProxyUrl: vi.fn(),
  setCoachEloBucket: vi.fn(),
  getCurrentSummoner: vi.fn(),
  setSentryAnonUser: vi.fn(),
}));

vi.mock("../services/lcuPersonalData", () => ({ lcuMasteries: m.lcuMasteries, lcuRank: m.lcuRank, lcuFlexRank: m.lcuFlexRank }));
vi.mock("../services/settingsRepo", () => ({ loadSettings: m.loadSettings }));
vi.mock("../services/riotApi", () => ({
  getTopMasteries: m.getTopMasteries,
  getLeagueEntriesByPuuid: m.getLeagueEntriesByPuuid,
  getRiotProxyUrl: m.getRiotProxyUrl,
}));
vi.mock("../engine/coachEngine", () => ({ setCoachEloBucket: m.setCoachEloBucket }));
vi.mock("../services/lcuService", () => ({ getCurrentSummoner: m.getCurrentSummoner }));
vi.mock("../services/sentry", () => ({ setSentryAnonUser: m.setSentryAnonUser }));

import { useLcuPersonalData } from "./useLcuPersonalData";
import { loadLpHistory, recordLp } from "../services/lpHistory";
import { ACCOUNT_CHANGED_EVENT } from "../services/accountResolve";
import { lpChanges } from "../engine/matchDetail";

const M_LCU = [{ championId: 266, championLevel: 7, championPoints: 300000, lastPlayTime: 1 }];
const M_RIOT = [{ championId: 103, championLevel: 5, championPoints: 50000, lastPlayTime: 2 }];
const CFG = { puuid: "my-puuid", apiKey: "test-key", region: "euw1", riotIdName: "Me", riotIdTag: "QA" };
const ME = { puuid: "client-me", gameName: "Me", tagLine: "QA" };

/** In-memory localStorage: the last rank seen is kept there. */
class MemStorage {
  private data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

beforeEach(() => {
  vi.stubGlobal("localStorage", new MemStorage());
  for (const fn of Object.values(m)) fn.mockReset();
  m.loadSettings.mockResolvedValue(null);
  m.lcuMasteries.mockResolvedValue([]);
  m.lcuRank.mockResolvedValue(null);
  m.lcuFlexRank.mockResolvedValue(null);
  m.getRiotProxyUrl.mockReturnValue(null);
  m.getCurrentSummoner.mockResolvedValue(null);
});

/** Resolves once the async effect reached its last step (summoner lookup). */
async function settled() {
  await waitFor(() => expect(m.getCurrentSummoner).toHaveBeenCalled());
}

describe("useLcuPersonalData", () => {
  it("records the solo season with the fresh rank", async () => {
    m.loadSettings.mockResolvedValue(CFG);
    m.getCurrentSummoner.mockResolvedValue(ME);
    m.lcuMasteries.mockResolvedValue(M_LCU);
    m.lcuRank.mockResolvedValue({ tier: "IRON", division: "IV", leaguePoints: 0, seasonId: 8 });
    renderHook(() => useLcuPersonalData(true));
    await waitFor(() => expect(loadLpHistory(CFG.puuid, "solo")).toMatchObject([{ lp: 0, seasonId: 8 }]));
  });

  it("someone else in and out between the Solo and the Flex read: neither counts", async () => {
    m.loadSettings.mockResolvedValue({ ...CFG, apiKey: "" });
    m.getCurrentSummoner.mockResolvedValue(ME);
    const other = { tier: "GOLD", division: "II", leaguePoints: 83 };
    m.lcuRank.mockImplementation(async () => {
      m.getCurrentSummoner.mockResolvedValue({ puuid: "x", gameName: "Other", tagLine: "QA" });
      return other;
    });
    m.lcuFlexRank.mockImplementation(async () => {
      m.getCurrentSummoner.mockResolvedValue(ME);
      return other;
    });
    const { result } = renderHook(() => useLcuPersonalData(true));
    await waitFor(() => expect(result.current.rankMissing).toBe("unread"));
    expect(result.current.rank).toBeNull();
    for (const q of ["solo", "flex"] as const) expect(loadLpHistory(CFG.puuid, q)).toEqual([]);
  });

  it.each(["lcuRank", "lcuFlexRank"] as const)("someone else in and out during %s itself: neither counts, and the next read does", async (during) => {
    m.loadSettings.mockResolvedValue({ ...CFG, apiKey: "" });
    const mine = { tier: "SILVER", division: "II", leaguePoints: 21 };
    let session = 1;
    let crossed = false;
    m.getCurrentSummoner.mockImplementation(async () => ({ ...ME, session }));
    m.lcuRank.mockResolvedValue(mine);
    m.lcuFlexRank.mockResolvedValue(mine);
    m[during].mockImplementation(async () => {
      if (crossed) return mine;
      crossed = true;
      session += 2; // B logged in, and out again before anyone asked who was there
      return { tier: "GOLD", division: "II", leaguePoints: 83 };
    });
    const { result, rerender } = renderHook(({ key }) => useLcuPersonalData(true, key), { initialProps: { key: "a" } });
    await waitFor(() => expect(result.current.rankMissing).toBe("unread"));
    expect(result.current.rank).toBeNull();
    for (const q of ["solo", "flex"] as const) expect(loadLpHistory(CFG.puuid, q)).toEqual([]);
    rerender({ key: "b" });
    await waitFor(() => expect(result.current.rank).toMatchObject({ lp: 21 }));
    for (const q of ["solo", "flex"] as const) expect(loadLpHistory(CFG.puuid, q)).toMatchObject([{ lp: 21 }]);
  });

  it("an account saved without a name: the client's data isn't taken as its own", async () => {
    m.loadSettings.mockResolvedValue({ ...CFG, apiKey: "", riotIdName: "", riotIdTag: "" });
    m.getCurrentSummoner.mockResolvedValue(ME);
    m.lcuMasteries.mockResolvedValue(M_LCU);
    m.lcuRank.mockResolvedValue({ tier: "GOLD", division: "II", leaguePoints: 45 });
    const { result } = renderHook(() => useLcuPersonalData(true));
    await waitFor(() => expect(result.current.rankMissing).toBe("unread"));
    expect(result.current.masteries).toEqual([]);
    expect(loadLpHistory(CFG.puuid, "solo")).toEqual([]);
  });

  it("uses LCU masteries and rank without touching the Riot API", async () => {
    m.loadSettings.mockResolvedValue(CFG);
    m.getCurrentSummoner.mockResolvedValue(ME);
    m.lcuMasteries.mockResolvedValue(M_LCU);
    m.lcuRank.mockResolvedValue({ tier: "GOLD", division: "II", leaguePoints: 45 });
    const { result } = renderHook(() => useLcuPersonalData(true));
    await waitFor(() => expect(result.current.rankTier).toBe("GOLD"));
    expect(result.current.rank).toEqual({ tier: "GOLD", division: "II", lp: 45 });
    expect(result.current.masteries).toEqual(M_LCU);
    expect(m.setCoachEloBucket).toHaveBeenCalledWith("GOLD");
    expect(m.getTopMasteries).not.toHaveBeenCalled();
    expect(m.getLeagueEntriesByPuuid).not.toHaveBeenCalled();
  });

  it("falls back to the Riot API (personal key) for masteries and solo-queue rank", async () => {
    m.loadSettings.mockResolvedValue(CFG);
    m.getTopMasteries.mockResolvedValue(M_RIOT);
    m.getLeagueEntriesByPuuid.mockResolvedValue([
      { queueType: "RANKED_FLEX_SR", tier: "DIAMOND" },
      { queueType: "RANKED_SOLO_5x5", tier: "PLATINUM", rank: "III", leaguePoints: 12 },
    ]);
    const { result } = renderHook(() => useLcuPersonalData(false));
    await waitFor(() => expect(result.current.masteries).toEqual(M_RIOT));
    await waitFor(() => expect(result.current.rankTier).toBe("PLATINUM"));
    expect(result.current.rank).toEqual({ tier: "PLATINUM", division: "III", lp: 12 });
    expect(m.getTopMasteries).toHaveBeenCalledWith(CFG, "my-puuid", 20);
    expect(m.getLeagueEntriesByPuuid).toHaveBeenCalledWith(CFG, "my-puuid");
    expect(m.setCoachEloBucket).toHaveBeenCalledWith("PLATINUM");
  });

  it("treats the shared proxy as Riot access when there is no personal key", async () => {
    const cfg = { puuid: "my-puuid", apiKey: "" };
    m.loadSettings.mockResolvedValue(cfg);
    m.getRiotProxyUrl.mockReturnValue("https://proxy.example.test");
    m.getTopMasteries.mockResolvedValue(M_RIOT);
    m.getLeagueEntriesByPuuid.mockResolvedValue([]);
    const { result } = renderHook(() => useLcuPersonalData(false));
    await waitFor(() => expect(result.current.masteries).toEqual(M_RIOT));
    await settled();
    expect(result.current.rankTier).toBeNull();
    expect(m.setCoachEloBucket).not.toHaveBeenCalled();
  });

  it("skips Riot fallback without a PUUID or without key/proxy", async () => {
    m.loadSettings.mockResolvedValue({ apiKey: "k" }); // no puuid
    const { result, rerender } = renderHook(({ c }) => useLcuPersonalData(c), {
      initialProps: { c: false },
    });
    await settled();
    expect(m.getTopMasteries).not.toHaveBeenCalled();
    expect(result.current).toEqual({ masteries: [], rankTier: null, rank: null });

    m.getCurrentSummoner.mockClear();
    m.loadSettings.mockResolvedValue({ puuid: "p", apiKey: "" }); // no key, no proxy
    rerender({ c: true });
    await settled();
    expect(m.getTopMasteries).not.toHaveBeenCalled();
    expect(m.getLeagueEntriesByPuuid).not.toHaveBeenCalled();
  });

  it("swallows Riot fallback failures and leaves defaults", async () => {
    m.loadSettings.mockResolvedValue(CFG);
    m.getTopMasteries.mockRejectedValue(new Error("429"));
    m.getLeagueEntriesByPuuid.mockRejectedValue(new Error("403"));
    const { result } = renderHook(() => useLcuPersonalData(false));
    expect(result.current.rankMissing).toBe("reading");
    await settled();
    expect(result.current).toEqual({ masteries: [], rankTier: null, rank: null, rankMissing: "unread" });
  });

  it("client open but no rank to read: couldn't be read, not 'open the client'", async () => {
    const { result } = renderHook(() => useLcuPersonalData(true));
    await settled();
    expect(result.current).toMatchObject({ rank: null, rankMissing: "unread" });
  });

  it("tags Sentry with the current summoner's PUUID when known", async () => {
    m.getCurrentSummoner.mockResolvedValue({ puuid: "lcu-puuid" });
    renderHook(() => useLcuPersonalData(true));
    await waitFor(() => expect(m.setSentryAnonUser).toHaveBeenCalledWith("lcu-puuid"));
  });

  it("leaves Sentry untouched when there is no summoner or the lookup throws", async () => {
    const { rerender } = renderHook(({ c }) => useLcuPersonalData(c), {
      initialProps: { c: true },
    });
    await settled();
    m.getCurrentSummoner.mockReset().mockRejectedValue(new Error("LCU offline"));
    rerender({ c: false });
    await settled();
    await Promise.resolve();
    expect(m.setSentryAnonUser).not.toHaveBeenCalled();
  });

  it("refetches on every connection flip and ignores a stale earlier run", async () => {
    let resolveFirst!: (v: typeof M_LCU) => void;
    m.lcuMasteries
      .mockReturnValueOnce(new Promise((r) => (resolveFirst = r)))
      .mockResolvedValueOnce(M_RIOT);
    const { result, rerender } = renderHook(({ c }) => useLcuPersonalData(c), {
      initialProps: { c: false },
    });
    await waitFor(() => expect(m.lcuMasteries).toHaveBeenCalledTimes(1));
    rerender({ c: true });
    await waitFor(() => expect(result.current.masteries).toEqual(M_RIOT));

    // Older run finishes late; act() flushes its continuation and any render.
    await act(async () => {
      resolveFirst(M_LCU);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(result.current.masteries).toEqual(M_RIOT);
    expect(m.lcuRank).toHaveBeenCalledTimes(1);
    expect(m.lcuMasteries).toHaveBeenCalledTimes(2);
  });

  it("reads the rank again when the refresh key changes (end of a game), with the new LP", async () => {
    m.lcuRank
      .mockResolvedValueOnce({ tier: "GOLD", division: "II", leaguePoints: 45 })
      .mockResolvedValueOnce({ tier: "GOLD", division: "II", leaguePoints: 66 });
    const { result, rerender } = renderHook(({ k }) => useLcuPersonalData(true, k), {
      initialProps: { k: null as string | null },
    });
    await waitFor(() => expect((result.current.rank as { lp: number } | null)?.lp).toBe(45));
    rerender({ k: "ended" });
    await waitFor(() => expect((result.current.rank as { lp: number } | null)?.lp).toBe(66));
  });

  it("an unranked client (tier NONE) is known unranked, not unknown", async () => {
    m.lcuRank.mockResolvedValue({ tier: "NONE", division: "NA", leaguePoints: 0 });
    const { result } = renderHook(() => useLcuPersonalData(true));
    await waitFor(() => expect(result.current.rank).toBe("unranked"));
    expect(result.current.rankTier).toBeNull();
    expect(m.setCoachEloBucket).not.toHaveBeenCalled();
  });

  it("client closed and no Riot access: shows the last rank seen", async () => {
    m.lcuRank.mockResolvedValueOnce({ tier: "GOLD", division: "II", leaguePoints: 45, wins: 26, losses: 27 });
    const first = renderHook(() => useLcuPersonalData(true));
    await waitFor(() => expect(first.result.current.rank).toEqual({ tier: "GOLD", division: "II", lp: 45, wins: 26, losses: 27 }));
    first.unmount();

    // Later session: client closed (lcuRank null), no saved account.
    const { result } = renderHook(() => useLcuPersonalData(false));
    await waitFor(() => expect(result.current.rank).toEqual({ tier: "GOLD", division: "II", lp: 45, wins: 26, losses: 27 }));
    expect(result.current.rankTier).toBe("GOLD");
  });

  it("stops after unmount while settings are loading", async () => {
    let resolveSettings!: (v: unknown) => void;
    m.loadSettings.mockReturnValue(new Promise((r) => (resolveSettings = r)));
    const { unmount } = renderHook(() => useLcuPersonalData(true));
    unmount();
    await act(async () => {
      resolveSettings(CFG);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(m.lcuMasteries).not.toHaveBeenCalled();
  });
});

// Flex used to be recorded only when the Profile was opened: ranked Flex games were left without LP.
describe("Flex LP at the end of each game", () => {
  const ME = { puuid: "main", apiKey: "", region: "euw1", riotIdName: "Main", riotIdTag: "EUW" };
  const SMURF = { ...ME, puuid: "smurf", riotIdName: "Smurf" };
  const flex = (leaguePoints: number, wins: number, losses: number, division = "III") => ({ tier: "GOLD", division, leaguePoints, wins, losses, hotStreak: false });
  const solo = (leaguePoints: number) => ({ ...flex(leaguePoints, 20, 20, "II") });
  const entry = (queueType: string, r: ReturnType<typeof flex>) => ({ queueType, tier: r.tier, rank: r.division, leaguePoints: r.leaguePoints, wins: r.wins, losses: r.losses });
  const lp = (account: string, queue: "solo" | "flex" = "flex") => loadLpHistory(account, queue).map((p) => p.lp);
  const start = (key: string | null = null, connected = true) =>
    renderHook(({ c, k }) => useLcuPersonalData(c, k), { initialProps: { c: connected, k: key } });
  /** Lets one whole read finish. */
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });

  beforeEach(() => {
    vi.useRealTimers();
    m.loadSettings.mockResolvedValue(ME);
    m.getCurrentSummoner.mockResolvedValue({ puuid: "client-format", gameName: "Main", tagLine: "EUW" });
    m.lcuRank.mockResolvedValue(solo(50));
  });

  it("a win and a loss: each game keeps its own LP, and Solo/Duo does not move", async () => {
    const now = vi.spyOn(Date, "now");
    now.mockReturnValue(1_000_000);
    m.lcuFlexRank.mockResolvedValue(flex(40, 10, 9));
    const { rerender } = start();
    await flush();
    now.mockReturnValue(3_000_000);
    m.lcuFlexRank.mockResolvedValue(flex(61, 11, 9));
    rerender({ c: true, k: "ended" });
    await flush();
    now.mockReturnValue(6_000_000);
    m.lcuFlexRank.mockResolvedValue(flex(43, 11, 10));
    rerender({ c: true, k: "playing" });
    await flush();
    now.mockRestore();
    expect(lp("main")).toEqual([40, 61, 43]);
    expect(lp("main", "solo")).toEqual([50]);
    const games = [
      { matchId: "loss", gameEndTimestampMs: 5_900_000, win: false, queueId: 440, durationSec: 1800 },
      { matchId: "win", gameEndTimestampMs: 2_900_000, win: true, queueId: 440, durationSec: 1800 },
    ];
    expect(Object.fromEntries(lpChanges(loadLpHistory("main", "flex"), games))).toEqual({ win: 21, loss: -18 });
  });

  it("two games with no read between them: no LP is made up for either", async () => {
    const now = vi.spyOn(Date, "now");
    now.mockReturnValue(1_000_000);
    m.lcuFlexRank.mockResolvedValue(flex(40, 10, 9));
    const { rerender } = start();
    await flush();
    now.mockReturnValue(6_000_000);
    m.lcuFlexRank.mockResolvedValue(flex(82, 12, 9));
    rerender({ c: true, k: "ended" });
    await flush();
    now.mockRestore();
    const g = (matchId: string, gameEndTimestampMs: number) => ({ matchId, gameEndTimestampMs, win: true, queueId: 440, durationSec: 1800 });
    expect(lpChanges(loadLpHistory("main", "flex"), [g("b", 5_900_000), g("a", 2_900_000)]).size).toBe(0);
  });

  it("the same rank read again, or the app started again, adds nothing", async () => {
    m.lcuFlexRank.mockResolvedValue(flex(40, 10, 9));
    const first = start();
    await flush();
    first.rerender({ c: true, k: "ended" });
    await flush();
    first.unmount();
    start();
    await flush();
    expect(lp("main")).toEqual([40]);
  });

  it("client closed: Flex comes from Riot's answer, once", async () => {
    m.getRiotProxyUrl.mockReturnValue("https://proxy.example.test");
    m.lcuRank.mockResolvedValue(null);
    m.getTopMasteries.mockResolvedValue([]);
    m.getLeagueEntriesByPuuid.mockResolvedValue([entry("RANKED_SOLO_5x5", solo(50)), entry("RANKED_FLEX_SR", flex(61, 11, 9))]);
    start(null, false);
    await flush();
    expect(lp("main")).toEqual([61]);
    expect(lp("main", "solo")).toEqual([50]);
    expect(m.getLeagueEntriesByPuuid).toHaveBeenCalledTimes(1);
  });

  it("client and Riot both fail: nothing is recorded and the old readings stay", async () => {
    recordLp("main", "flex", { tier: "GOLD", division: "III", lp: 40 }, 1);
    m.getRiotProxyUrl.mockReturnValue("https://proxy.example.test");
    m.lcuRank.mockRejectedValue(new Error("closed"));
    m.lcuFlexRank.mockRejectedValue(new Error("closed"));
    m.getTopMasteries.mockRejectedValue(new Error("offline"));
    m.getLeagueEntriesByPuuid.mockRejectedValue(new Error("offline"));
    start("ended");
    await flush();
    expect(lp("main")).toEqual([40]);
    expect(lp("main", "solo")).toEqual([]);
  });

  it("only the Flex read fails: Solo/Duo is recorded as always", async () => {
    m.lcuFlexRank.mockRejectedValue(new Error("busy"));
    const { result } = start("ended");
    await flush();
    expect(lp("main", "solo")).toEqual([50]);
    expect(lp("main")).toEqual([]);
    expect(result.current.rankTier).toBe("GOLD");
  });

  it("no Solo/Duo rank: Flex is still recorded", async () => {
    m.lcuRank.mockResolvedValue({ tier: "NONE", division: "NA", leaguePoints: 0, wins: 0, losses: 0, hotStreak: false });
    m.lcuFlexRank.mockResolvedValue(flex(40, 10, 9));
    start("ended");
    await flush();
    expect(lp("main")).toEqual([40]);
    expect(lp("main", "solo")).toEqual([]);
  });

  it("another account logged in and Riot not answering: its LP never lands on the saved account", async () => {
    recordLp("main", "flex", { tier: "GOLD", division: "III", lp: 40 }, 1);
    localStorage.setItem("draftboard:last-solo-rank:main", '{"tier":"GOLD"}');
    m.getCurrentSummoner.mockResolvedValue({ puuid: "x", gameName: "Smurf", tagLine: "EUW" });
    m.lcuRank.mockResolvedValue({ ...solo(3), tier: "IRON" });
    m.lcuFlexRank.mockResolvedValue({ ...flex(7, 1, 1), tier: "IRON" });
    start();
    await flush();
    expect(lp("main")).toEqual([40]);
    expect(lp("main", "solo")).toEqual([]);
    expect(localStorage.getItem("draftboard:last-solo-rank:main")).toBe('{"tier":"GOLD"}');
    // Riot answers later and the app switches: now it is recorded, on its own account.
    m.loadSettings.mockResolvedValue(SMURF);
    act(() => void window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT)));
    await flush();
    expect(lp("smurf")).toEqual([7]);
    expect(lp("smurf", "solo")).toEqual([3]);
    expect(lp("main")).toEqual([40]);
  });

  it("the client does not say who is logged in: nothing is recorded", async () => {
    m.getCurrentSummoner.mockResolvedValue(null);
    m.lcuFlexRank.mockResolvedValue(flex(40, 10, 9));
    start();
    await flush();
    expect(lp("main")).toEqual([]);
    expect(lp("main", "solo")).toEqual([]);
  });
});

describe("Riot or the server not answering well", () => {
  const A = { ...CFG, puuid: "cuenta-a" };
  const SOLO = [{ queueType: "RANKED_SOLO_5x5", tier: "PLATINUM", rank: "III", leaguePoints: 12, wins: 3, losses: 2 }];
  const down = () => {
    m.getTopMasteries.mockRejectedValue(new Error("bad answer"));
    m.getLeagueEntriesByPuuid.mockRejectedValue(new Error("bad answer"));
  };
  const up = () => {
    m.getTopMasteries.mockResolvedValue(M_RIOT);
    m.getLeagueEntriesByPuuid.mockResolvedValue(SOLO);
  };
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  const change = async () => {
    act(() => void window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT)));
    await flush();
  };
  beforeEach(() => m.loadSettings.mockResolvedValue(A));

  it("keeps the last good masteries and rank with their date, also after a restart, and drops the date on recovery", async () => {
    up();
    const t0 = Date.now();
    const { result, unmount } = renderHook(() => useLcuPersonalData(false));
    await flush();
    expect(result.current).toMatchObject({ masteries: M_RIOT, rankTier: "PLATINUM", masteriesSavedAt: undefined, rankSavedAt: undefined });
    down();
    await change();
    expect(result.current).toMatchObject({ masteries: M_RIOT, rankTier: "PLATINUM" });
    expect(result.current.masteriesSavedAt).toBeGreaterThanOrEqual(t0);
    expect(result.current.rankSavedAt).toBeGreaterThanOrEqual(t0);
    unmount();
    const again = renderHook(() => useLcuPersonalData(false));
    await flush();
    expect(again.result.current).toMatchObject({ masteries: M_RIOT, rankTier: "PLATINUM" });
    expect(again.result.current.masteriesSavedAt).toBeGreaterThanOrEqual(t0);
    up();
    await change();
    expect(again.result.current).toMatchObject({ masteries: M_RIOT, masteriesSavedAt: undefined, rankSavedAt: undefined });
  });

  it("changing account with the server down shows nothing of the previous one", async () => {
    up();
    const { result } = renderHook(() => useLcuPersonalData(false));
    await flush();
    down();
    m.loadSettings.mockResolvedValue({ ...CFG, puuid: "cuenta-b" });
    await change();
    expect(result.current).toEqual({ masteries: [], rankTier: null, rank: null, rankMissing: "unread" });
    m.loadSettings.mockResolvedValue(A);
    await change();
    expect(result.current).toMatchObject({ masteries: M_RIOT, rankTier: "PLATINUM" });
  });

  it("tries again on its own every minute, five times at most, and stops once it works", async () => {
    vi.useFakeTimers();
    try {
      down();
      const minutes = (n: number) => act(() => vi.advanceTimersByTimeAsync(n * 60_000 + 100));
      const { result, unmount } = renderHook(() => useLcuPersonalData(false));
      await minutes(0);
      expect(m.getTopMasteries).toHaveBeenCalledTimes(1);
      for (let i = 0; i < 15; i++) await minutes(1);
      expect(m.getTopMasteries).toHaveBeenCalledTimes(6);
      expect(m.getLeagueEntriesByPuuid).toHaveBeenCalledTimes(6);
      // The end of a game reads again; this time the server comes back a minute later.
      act(() => void window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT)));
      await minutes(0);
      up();
      await minutes(1);
      expect(result.current).toMatchObject({ masteries: M_RIOT, rankTier: "PLATINUM", rankSavedAt: undefined });
      const calls = m.getTopMasteries.mock.calls.length;
      for (let i = 0; i < 5; i++) await minutes(1);
      expect(m.getTopMasteries).toHaveBeenCalledTimes(calls);
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a rank kept by an older version has no known date, and damaged copies are ignored", async () => {
    down();
    localStorage.setItem("draftboard:last-solo-rank:cuenta-a", '{"tier":"GOLD"}');
    localStorage.setItem("draftboard:last-masteries:cuenta-a", '{"at":1,"list":{}}');
    const { result } = renderHook(() => useLcuPersonalData(false));
    await flush();
    expect(result.current).toMatchObject({ masteries: [], rankTier: "GOLD", rankSavedAt: null, masteriesSavedAt: undefined });
  });
});

// X18: the client on B, the app on A. Nothing of B next to A's games.
describe("the client has another account logged in", () => {
  const A = { puuid: "a", apiKey: "", region: "euw1", riotIdName: "A", riotIdTag: "QA" };
  const OF_B = { tier: "DIAMOND", division: "I", leaguePoints: 19, wins: 9, losses: 1, hotStreak: false };
  const who = (gameName: string) => ({ puuid: "x", gameName, tagLine: "QA" });
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  beforeEach(() => {
    m.loadSettings.mockResolvedValue(A);
    m.lcuMasteries.mockResolvedValue(M_LCU);
    m.lcuRank.mockResolvedValue(OF_B);
    m.lcuFlexRank.mockResolvedValue({ ...OF_B, leaguePoints: 83 });
    m.getCurrentSummoner.mockResolvedValue(who("B"));
  });
  const nothingOfB = () => {
    expect(m.setCoachEloBucket).not.toHaveBeenCalledWith("DIAMOND");
    expect(loadLpHistory("a", "solo").concat(loadLpHistory("a", "flex")).map((p) => p.lp)).not.toContain(19);
    expect(loadLpHistory("a", "flex").map((p) => p.lp)).not.toContain(83);
    expect(JSON.stringify(localStorage.getItem("draftboard:last-solo-rank:a"))).not.toContain("DIAMOND");
  };

  it("no one else to ask and nothing remembered: says it couldn't be read", async () => {
    const { result } = renderHook(() => useLcuPersonalData(true));
    await flush();
    expect(result.current).toMatchObject({ masteries: [], rank: null, rankTier: null, rankMissing: "unread" });
    nothingOfB();
  });

  it("the last rank seen of A, with its date", async () => {
    localStorage.setItem("draftboard:last-solo-rank:a", '{"tier":"GOLD","division":"II","lp":45}');
    localStorage.setItem("draftboard:last-solo-rank-at:a", "7");
    const { result } = renderHook(() => useLcuPersonalData(true));
    await flush();
    expect(result.current).toMatchObject({ rank: { tier: "GOLD", lp: 45 }, rankSavedAt: 7, masteries: [] });
    expect(m.setCoachEloBucket).toHaveBeenCalledWith("GOLD");
    nothingOfB();
  });

  it("with Riot to ask: A's own rank and masteries", async () => {
    m.loadSettings.mockResolvedValue({ ...A, apiKey: "k" });
    m.getTopMasteries.mockResolvedValue(M_RIOT);
    m.getLeagueEntriesByPuuid.mockResolvedValue([{ queueType: "RANKED_SOLO_5x5", tier: "PLATINUM", rank: "III", leaguePoints: 12, wins: 3, losses: 2 }]);
    const { result } = renderHook(() => useLcuPersonalData(true));
    await flush();
    expect(result.current).toMatchObject({ masteries: M_RIOT, rank: { tier: "PLATINUM", lp: 12 } });
    expect(m.getLeagueEntriesByPuuid).toHaveBeenCalledWith(expect.anything(), "a");
    nothingOfB();
  });

  it.each(["lcuMasteries", "lcuRank", "lcuFlexRank"] as const)("B logs in while %s is being read", async (read) => {
    let logged = "A";
    m.getCurrentSummoner.mockImplementation(async () => who(logged));
    const answer = read === "lcuMasteries" ? M_LCU : OF_B;
    m[read].mockImplementation(async () => {
      logged = "B";
      return answer;
    });
    const { result } = renderHook(() => useLcuPersonalData(true));
    await flush();
    expect(result.current.rank).toBeNull();
    if (read === "lcuMasteries") expect(result.current.masteries).toEqual([]);
    nothingOfB();
  });

  it.each([null, {}, { puuid: "x", gameName: "", tagLine: "" }, { puuid: "x", gameName: "A", tagLine: "OTRO" }])("the client doesn't say who, or not quite the same (%j): not shown", async (me) => {
    m.getCurrentSummoner.mockResolvedValue(me);
    const { result } = renderHook(() => useLcuPersonalData(true));
    await flush();
    expect(result.current).toMatchObject({ masteries: [], rank: null });
    nothingOfB();
  });

  it("A comes back: A's again", async () => {
    const { result, rerender } = renderHook(({ k }) => useLcuPersonalData(true, k), { initialProps: { k: "1" } });
    await flush();
    m.getCurrentSummoner.mockResolvedValue(who("a "));
    m.lcuRank.mockResolvedValue({ ...OF_B, tier: "GOLD", leaguePoints: 50 });
    rerender({ k: "2" });
    await flush();
    expect(result.current).toMatchObject({ masteries: M_LCU, rank: { tier: "GOLD", lp: 50 } });
  });
});

describe("Flex on its own", () => {
  const FLEX = { tier: "SILVER", division: "II", leaguePoints: 83, wins: 4, losses: 1 };
  const NAMED = { ...CFG, riotIdName: "A", riotIdTag: "QA" };
  const lp = (q: "solo" | "flex") => loadLpHistory(CFG.puuid, q).map((p) => p.lp);
  const me = (gameName: string) => m.getCurrentSummoner.mockResolvedValue({ puuid: "x", gameName, tagLine: "QA" });
  const read = async () => {
    renderHook(() => useLcuPersonalData(true));
    await waitFor(() => expect(m.setSentryAnonUser).toHaveBeenCalled());
  };

  it("is kept when the client gives no SoloQ, and SoloQ gets nothing made up", async () => {
    m.loadSettings.mockResolvedValue({ ...NAMED, apiKey: "" });
    m.lcuFlexRank.mockResolvedValue(FLEX);
    me("A");
    await read();
    expect(lp("flex")).toEqual([83]);
    expect(lp("solo")).toEqual([]);
  });

  it("of another account is not the saved one's; Riot's answer is", async () => {
    m.loadSettings.mockResolvedValue(NAMED);
    m.lcuFlexRank.mockResolvedValue(FLEX);
    m.getTopMasteries.mockResolvedValue([]);
    m.getLeagueEntriesByPuuid.mockResolvedValue([
      { queueType: "RANKED_FLEX_SR", tier: "GOLD", rank: "I", leaguePoints: 7 },
      { queueType: "RANKED_SOLO_5x5", tier: "GOLD", rank: "I", leaguePoints: 9 },
    ]);
    me("B");
    await read();
    expect(lp("flex")).toEqual([7]);
    expect(lp("solo")).toEqual([9]);
  });

  it("the client can't be read: nothing is recorded", async () => {
    m.loadSettings.mockResolvedValue({ ...NAMED, apiKey: "" });
    m.lcuFlexRank.mockRejectedValue(new Error("LCU offline"));
    me("A");
    await read();
    expect([lp("flex"), lp("solo")]).toEqual([[], []]);
  });
});
