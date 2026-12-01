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

import { getMatchFull } from "./riotApi";
import { groupFriends, loadGameMates, type GameMates } from "./friends";
import { __testOnly_resetMatchCache } from "./matchCache";

const mate = (puuid: string, championId = 1) => ({ puuid, riotId: `${puuid}#EUW`, championId });

describe("groupFriends", () => {
  it("keeps teammates seen twice or more and splits games with/without them", () => {
    const games: GameMates[] = [
      { matchId: "1", win: true, endTs: 300, mates: [mate("ana", 10), mate("x1")] },
      { matchId: "2", win: false, endTs: 200, mates: [mate("ana", 20), mate("x2")] },
      { matchId: "3", win: true, endTs: 100, mates: [mate("ana", 10), mate("bob")] },
      { matchId: "4", win: false, endTs: 50, mates: [mate("bob"), mate("x3")] },
      { matchId: "5", win: true, endTs: 10, mates: [mate("x4")] },
    ];
    const r = groupFriends(games);
    expect(r.friends.map((f) => f.puuid)).toEqual(["ana", "bob"]);
    expect(r.friends[0]).toMatchObject({ games: 3, wins: 2, lastTs: 300, champions: [10, 20] });
    expect(r.withFriends).toEqual({ games: 4, wins: 2 });
    expect(r.alone).toEqual({ games: 1, wins: 1 });
  });
});

describe("loadGameMates", () => {
  beforeEach(() => {
    localStorage.clear();
    __testOnly_resetMatchCache();
    vi.mocked(getMatchFull).mockReset();
  });

  const cfg = { apiKey: "", region: "euw1" as const, riotIdName: "", riotIdTag: "" };

  it("reads my team from match-v5 once per game, LCU ids turned into Riot ids", async () => {
    vi.mocked(getMatchFull).mockResolvedValue({
      matchId: "EUW1_42",
      endTsMs: 999,
      participants: [
        { puuid: "me", teamId: 100, win: true, championId: 1 },
        { puuid: "ana", teamId: 100, win: true, championId: 2, riotId: "Ana#EUW", profileIcon: 7 },
        { puuid: "foe", teamId: 200, win: false, championId: 3 },
      ],
    } as never);
    const first = await loadGameMates(cfg, "me", ["LCU_42"]);
    const again = await loadGameMates(cfg, "me", ["LCU_42"]);
    expect(getMatchFull).toHaveBeenCalledTimes(1);
    expect(vi.mocked(getMatchFull).mock.calls[0][1]).toBe("EUW1_42");
    expect(first).toEqual([{ matchId: "EUW1_42", win: true, endTs: 999, mates: [{ puuid: "ana", riotId: "Ana#EUW", profileIcon: 7, championId: 2 }] }]);
    expect(again).toEqual(first);
  });

  it("skips games that fail and asks again later", async () => {
    vi.mocked(getMatchFull).mockRejectedValue(new Error("429"));
    expect(await loadGameMates(cfg, "me", ["EUW1_1"])).toEqual([]);
    expect(await loadGameMates(cfg, "me", ["EUW1_1"])).toEqual([]);
    expect(getMatchFull).toHaveBeenCalledTimes(2);
  });
});
