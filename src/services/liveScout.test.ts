import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("./riotApi", () => ({ getLeagueEntriesByPuuid: vi.fn(), getTopMasteries: vi.fn() }));

import { getLeagueEntriesByPuuid, getTopMasteries } from "./riotApi";
import { scoutLivePlayer, liveTags, __testOnly_resetLiveScout, type LivePlayerInfo } from "./liveScout";

const CFG = { apiKey: "", region: "euw1", riotIdName: "", riotIdTag: "" } as never;
const m = (championId: number, championPoints: number) => ({ championId, championPoints, championLevel: 5, lastPlayTime: 0 });
const SOLO = {
  queueType: "RANKED_SOLO_5x5",
  tier: "GOLD",
  rank: "II",
  leaguePoints: 45,
  wins: 30,
  losses: 20,
  hotStreak: false,
  veteran: false,
  freshBlood: false,
};

beforeEach(() => {
  __testOnly_resetLiveScout();
  vi.mocked(getLeagueEntriesByPuuid).mockReset();
  vi.mocked(getTopMasteries).mockReset();
});

describe("scoutLivePlayer", () => {
  it("reads Solo/Duo rank and the mastery on the champion played, once per player", async () => {
    vi.mocked(getLeagueEntriesByPuuid).mockResolvedValue([{ ...SOLO, queueType: "RANKED_FLEX_SR", tier: "IRON" }, SOLO]);
    vi.mocked(getTopMasteries).mockResolvedValue([m(1, 90_000), m(64, 20_000), m(2, 5_000), m(3, 100)]);
    const info = (await scoutLivePlayer(CFG, "p1", 64))!;
    expect(info.rank).toMatchObject({ tier: "GOLD", division: "II", lp: 45, wins: 30 });
    expect(info.mastery?.championPoints).toBe(20_000);
    expect(info.top.map((x) => x.championId)).toEqual([1, 64, 2]);
    await scoutLivePlayer(CFG, "p1", 64);
    expect(getTopMasteries).toHaveBeenCalledTimes(1);
    expect(getTopMasteries).toHaveBeenCalledWith(CFG, "p1", 50);
  });

  it("distinguishes an unavailable rank from a confirmed unranked player", async () => {
    vi.mocked(getTopMasteries).mockResolvedValue([m(64, 20_000)]);
    vi.mocked(getLeagueEntriesByPuuid).mockRejectedValueOnce(new Error("429")).mockResolvedValue([]);
    const partial = await scoutLivePlayer(CFG, "p1", 64);
    expect(partial?.mastery?.championId).toBe(64);
    expect(partial?.rank).toBeUndefined();
    expect((await scoutLivePlayer(CFG, "p1", 64))?.rank).toBeNull();
  });

  it("both reads failing gives null and is retried next time", async () => {
    vi.mocked(getLeagueEntriesByPuuid).mockRejectedValue(new Error("429"));
    vi.mocked(getTopMasteries).mockRejectedValue(new Error("429"));
    expect(await scoutLivePlayer(CFG, "p2", 64)).toBeNull();
    await Promise.resolve();
    await scoutLivePlayer(CFG, "p2", 64);
    expect(getTopMasteries).toHaveBeenCalledTimes(2);
  });
});

describe("liveTags", () => {
  const base: LivePlayerInfo = { rank: null, mastery: null, top: [], masteryKnown: true };
  it("main when it is their top champion or 100k+ points; low mastery under 10k or absent", () => {
    expect(liveTags({ ...base, mastery: m(64, 30_000), top: [m(64, 30_000)] })).toEqual(["main"]);
    expect(liveTags({ ...base, mastery: m(64, 150_000), top: [m(1, 400_000)] })).toEqual(["main"]);
    expect(liveTags({ ...base, mastery: m(64, 4_000), top: [m(1, 400_000)] })).toEqual(["newOnChamp"]);
    expect(liveTags(base)).toEqual(["newOnChamp"]);
    // Masteries not read: say nothing about them.
    expect(liveTags({ ...base, masteryKnown: false })).toEqual([]);
  });
  it("streak, a high win rate over 20+ games, veteran", () => {
    const rank = { tier: "GOLD", division: "II", lp: 0, wins: 15, losses: 5, hotStreak: true, veteran: true };
    expect(liveTags({ ...base, masteryKnown: false, rank })).toEqual(["streak", "winning", "veteran"]);
    expect(liveTags({ ...base, masteryKnown: false, rank: { ...rank, wins: 11, losses: 5, hotStreak: false, veteran: false } })).toEqual([]);
  });
});
