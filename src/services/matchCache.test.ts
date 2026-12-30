import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./riotApi", () => ({ getMatchFull: vi.fn() }));

// The test DOM has no localStorage here: a plain in-memory one.
const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

import { getMatchFull, type MatchFull } from "./riotApi";
import { __testOnly_resetMatchCache, cachedMatch, forgetMatches, getMatchFullCached, loadMatches, riotMatchId } from "./matchCache";

const cfg = { apiKey: "", region: "euw1" as const, riotIdName: "", riotIdTag: "" };
const PLAYER = {
  puuid: "p", participantId: 1, championId: 1, teamId: 100, win: true, kills: 0, deaths: 0, assists: 0, cs: 0, goldEarned: 0,
  champLevel: 1, totalDamageDealtToChampions: 0, totalDamageTaken: 0, visionScore: 0, items: [],
};
const full = (matchId: string) => ({ matchId, durationSec: 1, endTsMs: 1, queueId: 420, participants: [PLAYER], teams: [] }) as unknown as MatchFull;

beforeEach(() => {
  store.clear();
  __testOnly_resetMatchCache();
  vi.mocked(getMatchFull).mockReset();
});

describe("matchCache", () => {
  it("turns LoL client ids into Riot ids", () => {
    expect(riotMatchId(cfg, "LCU_42")).toBe("EUW1_42");
    expect(riotMatchId(cfg, "EUW1_42")).toBe("EUW1_42");
  });

  it("asks Riot once, then reads from this PC (also after a restart)", async () => {
    vi.mocked(getMatchFull).mockResolvedValue(full("EUW1_42"));
    await getMatchFullCached(cfg, "LCU_42");
    await getMatchFullCached(cfg, "EUW1_42");
    expect(getMatchFull).toHaveBeenCalledTimes(1);
    __testOnly_resetMatchCache(); // memory gone, storage kept
    expect(cachedMatch(cfg, "LCU_42")?.matchId).toBe("EUW1_42");
    expect(cachedMatch(cfg, "EUW1_7")).toBeNull();
  });

  it("forgets deleted games across restarts and ignores late writes", async () => {
    vi.mocked(getMatchFull).mockImplementation(async (_cfg, id) => full(id));
    await getMatchFullCached(cfg, "EUW1_1");
    await getMatchFullCached(cfg, "EUW1_2");
    const pending = getMatchFullCached(cfg, "EUW1_3");
    forgetMatches(["EUW1_1", "EUW1_3"]);
    await pending;
    expect(cachedMatch(cfg, "EUW1_1")).toBeNull();
    expect(cachedMatch(cfg, "EUW1_3")).toBeNull();
    expect(store.get("draftboard:match-index")).toBe('["EUW1_2"]');
    __testOnly_resetMatchCache();
    expect(cachedMatch(cfg, "EUW1_1")).toBeNull();
    expect(cachedMatch(cfg, "EUW1_2")?.matchId).toBe("EUW1_2");
  });

  it("keeps other players' games in memory only, not on this PC", async () => {
    vi.mocked(getMatchFull).mockResolvedValue(full("EUW1_9"));
    await loadMatches(cfg, ["EUW1_9"], 4, false);
    expect(cachedMatch(cfg, "EUW1_9")?.matchId).toBe("EUW1_9");
    __testOnly_resetMatchCache();
    expect(cachedMatch(cfg, "EUW1_9")).toBeNull();
  });

  it("shares one call between two readers at the same time", async () => {
    vi.mocked(getMatchFull).mockResolvedValue(full("EUW1_1"));
    await Promise.all([getMatchFullCached(cfg, "EUW1_1"), getMatchFullCached(cfg, "EUW1_1")]);
    expect(getMatchFull).toHaveBeenCalledTimes(1);
  });

  it("loads several games, leaving out the ones that fail", async () => {
    vi.mocked(getMatchFull).mockImplementation(async (_c, id) => {
      if (id === "EUW1_2") throw new Error("429");
      return full(id);
    });
    const got = await loadMatches(cfg, ["EUW1_1", "EUW1_2", "EUW1_3"], 2);
    expect(got.map((m) => m.matchId)).toEqual(["EUW1_1", "EUW1_3"]);
  });

  it("ignores broken stored copies", () => {
    store.set("draftboard:match:EUW1_9", "{oops");
    expect(cachedMatch(cfg, "EUW1_9")).toBeNull();
  });
});
