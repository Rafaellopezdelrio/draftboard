import { describe, expect, it } from "vitest";
import { clockMs, goldDiffSeries, groupFights, killEvents } from "./postGame";
import type { MatchTimeline } from "../services/riotApi";

// 1-2 blue (100), 3-4 red (200). Player = 1, top; opponent = 3, top.
const P = [
  { participantId: 1, teamId: 100, position: "TOP" },
  { participantId: 2, teamId: 100, position: "JUNGLE" },
  { participantId: 3, teamId: 200, position: "TOP" },
  { participantId: 4, teamId: 200, position: "JUNGLE" },
];
const kill = (timestamp: number, killerId: number, victimId: number) => ({
  type: "CHAMPION_KILL" as const,
  timestamp,
  killerId,
  victimId,
});
const frame = (timestamp: number, gold: number[], events: unknown[] = []) => ({
  timestamp,
  events,
  participantFrames: Object.fromEntries(gold.map((g, i) => [String(i + 1), { totalGold: g }])),
});
const TL = {
  matchId: "X",
  participantToPuuid: {},
  frames: [
    frame(0, [500, 500, 500, 500]),
    frame(60_000, [900, 800, 700, 800], [kill(50_000, 1, 3)]),
    frame(120_000, [1500, 1200, 1300, 1600], [kill(70_000, 4, 1), kill(65_000, 2, 4), kill(110_000, 0, 2)]),
  ],
} as unknown as MatchTimeline;

describe("killEvents + groupFights", () => {
  it("sorts kills and groups those under 20 s apart, counting from my side", () => {
    const kills = killEvents(TL);
    expect(kills.map((k) => k.at)).toEqual([50_000, 65_000, 70_000, 110_000]);
    const fights = groupFights(kills, P, 100);
    expect(fights).toHaveLength(2);
    expect(fights[0]).toMatchObject({ start: 50_000, end: 70_000, mine: 2, theirs: 1 });
    // Executed by a tower: still a death on my side.
    expect(fights[1]).toMatchObject({ mine: 0, theirs: 1 });
    expect(killEvents(null)).toEqual([]);
  });
});

describe("goldDiffSeries", () => {
  it("team and lane gold gap per minute from my side", () => {
    expect(goldDiffSeries(TL, P, 1)).toEqual([
      { min: 0, team: 0, lane: 0 },
      { min: 1, team: 200, lane: 200 },
      { min: 2, team: -200, lane: 200 },
    ]);
    expect(goldDiffSeries(TL, P, 9)).toEqual([]);
    expect(goldDiffSeries(TL, [{ ...P[0], position: "" }, ...P.slice(1)], 1)[1].lane).toBeNull();
  });
});

describe("clockMs", () => {
  it("formats mm:ss", () => {
    expect(clockMs(65_400)).toBe("1:05");
    expect(clockMs(-5)).toBe("0:00");
  });
});
