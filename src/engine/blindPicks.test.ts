import { describe, it, expect } from "vitest";
import type { MetaTier } from "../types/champion";
import { blindCandidates, lanePickRates, rankBlindPicks, worstMatchup } from "./blindPicks";

const row = (championKey: string, winRate: number, pickRate: number, games?: number): MetaTier => ({
  championKey,
  role: "JUNGLE",
  tier: "A",
  winRate,
  pickRate,
  banRate: 0,
  games,
});

describe("lanePickRates", () => {
  it("works the rate out from games when op.gg rounded it", () => {
    // 1000 games at 10 % -> 10 000 lane games; 130 games = 1.3 %, sent as 0.01.
    const rates = lanePickRates([row("1", 0.5, 0.1, 1000), row("2", 0.5, 0.01, 130)]);
    expect(rates.get("2")).toBeCloseTo(0.013);
  });

  it("keeps op.gg's rate when there are no games", () => {
    expect(lanePickRates([row("1", 0.5, 0.02)]).get("1")).toBe(0.02);
  });
});

describe("blindCandidates", () => {
  it("keeps 1.25 %+ picks over 51.7 % in the lane, best first, without taken ones", () => {
    const meta = [
      row("1", 0.53, 0.1, 1000), // passes
      row("2", 0.55, 0.01, 110), // 1.1 %: too rare
      row("3", 0.51, 0.05, 500), // 51 %: too low
      row("4", 0.54, 0.02, 200), // passes, better win rate
      row("5", 0.6, 0.05, 500), // taken
      { ...row("6", 0.6, 0.05, 500), role: "TOP" as const },
    ];
    expect(blindCandidates(meta, "JUNGLE", new Set(["5"])).map((c) => c.championKey)).toEqual(["4", "1"]);
  });
});

describe("rankBlindPicks", () => {
  const cands = [
    { championKey: "1", winRate: 0.55, pickRate: 0.05 },
    { championKey: "2", winRate: 0.54, pickRate: 0.05 },
    { championKey: "3", winRate: 0.53, pickRate: 0.05 },
  ];

  it("drops a pick whose worst counter is 43 % or less; no data keeps it unchecked", () => {
    const counters = new Map([
      ["1", { opponentId: 9, winRate: 43, matchups: 5 }],
      ["2", { opponentId: 9, winRate: 44, matchups: 5 }],
    ]);
    const picks = rankBlindPicks(cands, counters, []);
    expect(picks.map((p) => p.championKey)).toEqual(["2", "3"]);
    expect(picks[0].worstCounter).toEqual({ opponentId: 9, winRate: 44, matchups: 5 });
    expect(picks[1].worstCounter).toBeNull();
  });

  it("under 5 matchups names no worst counter, but a known one at 43 % still drops it", () => {
    // Elise jungle: one 77-game row, Lee Sin 69 %, is not "her worst counter".
    const counters = new Map([
      ["1", { opponentId: 64, winRate: 69, matchups: 1 }],
      ["2", { opponentId: 9, winRate: 42, matchups: 2 }],
    ]);
    const picks = rankBlindPicks(cands, counters, []);
    expect(picks.map((p) => p.championKey)).toEqual(["1", "3"]);
    expect(picks[0].worstCounter).toBeNull();
  });

  it("puts picks with a duo over 50 % first, naming the ally", () => {
    const duos = [
      { allyKey: "99", championKey: "3", winRate: 56 },
      { allyKey: "98", championKey: "3", winRate: 58 },
      { allyKey: "99", championKey: "2", winRate: 50 },
    ];
    const picks = rankBlindPicks(cands, new Map(), duos);
    expect(picks.map((p) => p.championKey)).toEqual(["3", "1", "2"]);
    expect(picks[0].synergy).toEqual({ allyKey: "98", winRate: 58 });
    expect(picks[2].synergy).toBeNull();
  });
});

describe("worstMatchup", () => {
  it("returns the lowest win rate, null without rows", () => {
    expect(worstMatchup([{ championId: 1, winRate: 50 }, { championId: 2, winRate: 44 }, { winRate: 30 }])).toEqual({
      opponentId: 2,
      winRate: 44,
      matchups: 2,
    });
    expect(worstMatchup([])).toBeNull();
  });
});
