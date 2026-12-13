import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { LcuChampSelectSession } from "../services/lcuService";
import type { ScoutedPlayer } from "../services/lobbyScout";

const mockScoutTeam = vi.fn();
vi.mock("../services/lobbyScout", () => ({
  scoutTeam: (...args: unknown[]) => mockScoutTeam(...args),
}));

import { RESCOUT_MAX, RESCOUT_MS, clearLobbyScoutCache, useLobbyScout } from "./useLobbyScout";

const session = {
  myTeam: [{ cellId: 0, championId: 0, puuid: "a" }],
  theirTeam: [{ cellId: 5, championId: 0, puuid: "b" }],
  bans: { myTeamBans: [], theirTeamBans: [] },
  localPlayerCellId: 0,
} as LcuChampSelectSession;

const player = (cellId: number, puuid: string, soloRecent?: number) =>
  ({ cellId, puuid, summonerName: puuid, soloRecent, soloChamps: [] }) as unknown as ScoutedPlayer;

describe("useLobbyScout", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearLobbyScoutCache();
    mockScoutTeam.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  // Rafael 13/12: the client was busy when champ select opened and the
  // rivals' history failed; the roster stayed without solo queue.
  it("looks again when someone's history is missing", async () => {
    let call = 0;
    mockScoutTeam.mockImplementation(async (team: Array<{ puuid: string; cellId: number }>) => {
      call++;
      const p = team[0];
      return [player(p.cellId, p.puuid, call <= 2 && p.puuid === "b" ? undefined : 4)];
    });
    const { result } = renderHook(() => useLobbyScout(session, 0));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.theirTeam[0]?.soloRecent).toBeUndefined();
    await act(() => vi.advanceTimersByTimeAsync(RESCOUT_MS));
    expect(result.current.theirTeam[0]?.soloRecent).toBe(4);
    expect(mockScoutTeam).toHaveBeenCalledTimes(4);
    // Complete now: no more lookups.
    for (let i = 0; i < 3; i++) await act(() => vi.advanceTimersByTimeAsync(RESCOUT_MS));
    expect(mockScoutTeam).toHaveBeenCalledTimes(4);
  });

  it("gives up after a few tries", async () => {
    mockScoutTeam.mockImplementation(async (team: Array<{ puuid: string; cellId: number }>) => [
      player(team[0].cellId, team[0].puuid, undefined),
    ]);
    renderHook(() => useLobbyScout(session, 0));
    for (let i = 0; i < RESCOUT_MAX + 3; i++) await act(() => vi.advanceTimersByTimeAsync(RESCOUT_MS));
    expect(mockScoutTeam).toHaveBeenCalledTimes(2 * (RESCOUT_MAX + 1));
  });
});
