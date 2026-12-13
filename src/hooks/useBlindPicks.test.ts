import { describe, it, expect, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { ChampionDb, MetaTier } from "../types/champion";

vi.mock("../services/opggMatchups", () => ({
  fetchOpggMatchups: vi.fn(async (id: string) =>
    id === "Lillia"
      ? [{ championId: 64, winRate: 50 }]
      : id === "Warwick"
        ? [{ championId: 64, winRate: 42 }]
        : []
  ),
}));
vi.mock("../services/opggSynergies", () => ({
  fetchOpggSynergies: vi.fn(async () => [{ championId: 154, championName: "Zac", play: 120, win: 70, winRate: 58.33 }]),
}));

import { useBlindPicks } from "./useBlindPicks";
import { fetchOpggSynergies } from "../services/opggSynergies";

const meta = (championKey: string, winRate: number): MetaTier => ({
  championKey,
  role: "JUNGLE",
  tier: "A",
  winRate,
  pickRate: 0.05,
  banRate: 0,
  games: 500,
});

const db = {
  champions: {
    "876": { id: "Lillia", key: "876" },
    "19": { id: "Warwick", key: "19" },
    "154": { id: "Zac", key: "154" },
    "99": { id: "Lux", key: "99" },
  },
  meta: [meta("876", 0.53), meta("19", 0.53), meta("154", 0.53)],
} as unknown as ChampionDb;

describe("useBlindPicks", () => {
  it("drops the pick with a counter at 42 %, marks the synergy with the ally and puts it first", async () => {
    const { result } = renderHook(() => useBlindPicks(db, "JUNGLE", [], [{ key: "99", role: "MIDDLE" }], true));
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current!.map((p) => p.championKey)).toEqual(["154", "876"]);
    expect(result.current![0].synergy).toEqual({ allyKey: "99", winRate: 58.33 });
    expect(result.current![0].worstCounter).toBeNull();
    expect(fetchOpggSynergies).toHaveBeenCalledWith("Lux", "MIDDLE", "JUNGLE");
  });

  it("stays null when off", () => {
    const { result } = renderHook(() => useBlindPicks(db, "JUNGLE", [], [], false));
    expect(result.current).toBeNull();
  });
});
