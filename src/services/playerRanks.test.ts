import { describe, it, expect, vi, beforeEach } from "vitest";
import { ranksOf, __testOnly_resetPlayerRanks } from "./playerRanks";
import { getLeagueEntriesByPuuid, type LeagueEntryDto, type RiotConfig } from "./riotApi";

vi.mock("./riotApi", () => ({ getLeagueEntriesByPuuid: vi.fn() }));

const cfg = { apiKey: "", region: "euw1" } as RiotConfig;
const entry = (queueType: string, tier: string, rank: string, lp: number): LeagueEntryDto => ({
  queueType,
  tier,
  rank,
  leaguePoints: lp,
  wins: 10,
  losses: 10,
  hotStreak: false,
  veteran: false,
  freshBlood: false,
});

describe("ranksOf", () => {
  beforeEach(() => {
    __testOnly_resetPlayerRanks();
    vi.mocked(getLeagueEntriesByPuuid).mockReset();
  });

  it("picks Solo/Duo, or Flex in a Flex game, and leaves out unranked players", async () => {
    vi.mocked(getLeagueEntriesByPuuid).mockImplementation(async (_c, puuid) =>
      puuid === "a"
        ? [entry("RANKED_SOLO_5x5", "GOLD", "II", 40), entry("RANKED_FLEX_SR", "SILVER", "I", 10)]
        : []
    );
    const solo = await ranksOf(cfg, ["a", "b"], 420);
    expect(solo.get("a")).toEqual({ tier: "GOLD", division: "II", lp: 40 });
    expect(solo.has("b")).toBe(false);
    const flex = await ranksOf(cfg, ["a"], 440);
    expect(flex.get("a")).toEqual({ tier: "SILVER", division: "I", lp: 10 });
  });

  it("asks Riot once per player, and again after a failure", async () => {
    vi.mocked(getLeagueEntriesByPuuid).mockRejectedValueOnce(new Error("down")).mockResolvedValue([entry("RANKED_SOLO_5x5", "IRON", "IV", 0)]);
    expect((await ranksOf(cfg, ["a"], 420)).size).toBe(0);
    expect((await ranksOf(cfg, ["a"], 420)).get("a")?.tier).toBe("IRON");
    await ranksOf(cfg, ["a"], 420);
    expect(getLeagueEntriesByPuuid).toHaveBeenCalledTimes(2);
  });
});
