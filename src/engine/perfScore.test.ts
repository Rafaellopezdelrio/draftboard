import { describe, it, expect } from "vitest";
import type { MatchRow } from "../services/matchRepo";
import { baselineFor } from "./rankBenchmarks";
import { gameScore, perfScore, perfTargets } from "./perfScore";

const MIN = 30;
const game = (over: Partial<MatchRow> = {}): MatchRow => ({
  matchId: "m",
  championId: 1,
  win: true,
  kills: 0,
  deaths: 0,
  assists: 0,
  cs: 0,
  durationSec: MIN * 60,
  gameEndTimestampMs: 0,
  queueId: 420,
  position: "MIDDLE",
  opponentChampionId: 0,
  visionScore: null,
  goldEarned: null,
  ...over,
});

/** A game exactly like the average player of the bracket and role. */
const average = (position: "MIDDLE" | "UTILITY", over: Partial<MatchRow> = {}) => {
  const b = baselineFor("gold-plat", position);
  const deaths = b.dpm * MIN;
  return game({ position, cs: b.cspm * MIN, visionScore: b.vspm * MIN, deaths, kills: b.kda * deaths, ...over });
};

describe("gameScore", () => {
  it("50 for a game like the average of the rank and role", () => {
    expect(gameScore(average("MIDDLE"), "gold-plat")).toBeCloseTo(50);
  });

  it("better numbers score higher, worse lower", () => {
    const b = baselineFor("gold-plat", "MIDDLE");
    expect(gameScore(average("MIDDLE", { cs: b.cspm * MIN * 2 }), "gold-plat")!).toBeGreaterThan(55);
    expect(gameScore(average("MIDDLE", { cs: b.cspm * MIN * 0.5 }), "gold-plat")!).toBeLessThan(45);
  });

  it("support CS is left out", () => {
    expect(gameScore(average("UTILITY", { cs: 0 }), "gold-plat")).toBeCloseTo(50);
  });

  it("no score for ARAM, games without a role and remakes", () => {
    expect(gameScore(average("MIDDLE", { queueId: 450 }), "gold-plat")).toBeNull();
    expect(gameScore(average("MIDDLE", { position: "" }), "gold-plat")).toBeNull();
    expect(gameScore(average("MIDDLE", { durationSec: 200 }), "gold-plat")).toBeNull();
  });
});

describe("perfScore", () => {
  it("averages the games that can be judged and says how many", () => {
    const r = perfScore([average("MIDDLE"), average("MIDDLE", { queueId: 450 })], "gold-plat");
    expect(r).toEqual({ score: 50, games: 1 });
    expect(perfScore([game({ position: "" })], "gold-plat")).toBeNull();
  });
});

describe("perfTargets", () => {
  it("the average of the rank and role; no CS target for supports; null without a role", () => {
    const b = baselineFor("gold-plat", "MIDDLE");
    expect(perfTargets("gold-plat", "MIDDLE")).toEqual({ csMin: b.cspm, visionMin: b.vspm, kda: b.kda });
    expect(perfTargets("gold-plat", "UTILITY")!.csMin).toBeNull();
    expect(perfTargets("gold-plat", null)).toBeNull();
    expect(perfTargets("gold-plat", "ARENA")).toBeNull();
  });
});
