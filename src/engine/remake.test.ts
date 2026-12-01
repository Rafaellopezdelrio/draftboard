import { describe, expect, it } from "vitest";
import { isRemake, played, resultOf, REMAKE_SEC } from "./remake";
import { champTable, dayGroups } from "./profileStats";
import type { MatchRow } from "../services/matchRepo";

const game = (over: Partial<MatchRow>): MatchRow =>
  ({
    matchId: "x",
    championId: 1,
    win: false,
    kills: 1,
    deaths: 1,
    assists: 1,
    cs: 100,
    durationSec: 1800,
    gameEndTimestampMs: new Date(2026, 10, 30, 20).getTime(),
    queueId: 420,
    position: "MIDDLE",
    opponentChampionId: 0,
    ...over,
  }) as MatchRow;

describe("remakes", () => {
  it("a game under five minutes is a remake, whatever its win flag", () => {
    expect(resultOf(game({ durationSec: 200, win: true }))).toBe("remake");
    expect(resultOf(game({ durationSec: 200, win: false }))).toBe("remake");
    expect(resultOf(game({ durationSec: REMAKE_SEC, win: true }))).toBe("win");
    expect(resultOf(game({ durationSec: 900, win: false }))).toBe("loss");
  });

  it("an unknown duration (0) is not a remake", () => {
    expect(isRemake({ durationSec: 0 })).toBe(false);
  });

  it("played() drops remakes only", () => {
    const gs = [game({ matchId: "a" }), game({ matchId: "b", durationSec: 180 }), game({ matchId: "c" })];
    expect(played(gs).map((g) => g.matchId)).toEqual(["a", "c"]);
  });

  it("champion lines and day groups count a remake as neither win nor loss", () => {
    const gs = [
      game({ matchId: "a", win: true }),
      game({ matchId: "b", win: false, durationSec: 190 }),
      game({ matchId: "c", win: false }),
    ];
    expect(champTable(gs)[0]).toMatchObject({ games: 2, wins: 1 });
    const [day] = dayGroups(gs);
    expect(day.games).toHaveLength(3); // still listed
    expect(day).toMatchObject({ wins: 1, losses: 1 });
  });
});
