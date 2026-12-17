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

  it("shows a fast side immediately and ignores the old game's late answer", async () => {
    let finish!: (rows: ScoutedPlayer[]) => void;
    mockScoutTeam.mockResolvedValueOnce([player(0, "a", 5)])
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce([player(0, "a", 7)])
      .mockResolvedValueOnce([player(5, "b", 9)]);
    const { result, rerender } = renderHook(({ gameId }) => useLobbyScout({ ...session, gameId }, "a"), {
      initialProps: { gameId: 1 },
    });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.myTeam[0]?.soloRecent).toBe(5);
    expect(result.current.missing).toMatchObject([{ cellId: 5, pending: true }]);
    rerender({ gameId: 2 });
    await act(() => vi.advanceTimersByTimeAsync(0));
    await act(async () => finish([player(5, "b", 1)]));
    expect(result.current.theirTeam[0]?.soloRecent).toBe(9);
    expect(result.current.missing).toEqual([]);
  });

  it("keeps partial progress if that team's request rejects", async () => {
    const myTeam = [...session.myTeam, { cellId: 1, championId: 0, puuid: "c" }];
    mockScoutTeam.mockImplementationOnce(async (_, progress) => {
      progress([player(0, "a", 5), null]);
      throw new Error("timeout");
    }).mockResolvedValueOnce([player(5, "b", 9)]);
    const { result } = renderHook(() => useLobbyScout({ ...session, myTeam }, "a"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.myTeam[0]?.soloRecent).toBe(5);
    expect(result.current.theirTeam[0]?.soloRecent).toBe(9);
    expect(result.current.missing).toMatchObject([{ cellId: 1, enemy: false, pending: false }]);
  });

  it("degrades on a rejected team and never lists a hidden player's name", async () => {
    mockScoutTeam.mockRejectedValueOnce(new Error("503")).mockResolvedValueOnce([player(5, "b", 0)]);
    const { result } = renderHook(() => useLobbyScout({ ...session, myTeam: [
      { ...session.myTeam[0], gameName: "Visible" },
      { ...session.myTeam[0], cellId: 1, puuid: "c", gameName: "Private", nameVisibilityType: "HIDDEN" },
    ] }, null));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.missing).toEqual([{ cellId: 0, enemy: false, name: "Visible", pending: false }]);
    expect(result.current.loading).toBe(false);
  });

  it("starts fresh after leaving even when game IDs are absent and both rosters repeat", async () => {
    let finish!: (rows: ScoutedPlayer[]) => void;
    mockScoutTeam.mockResolvedValueOnce([player(0, "a", 5)])
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce([player(0, "a", 6)])
      .mockResolvedValueOnce([player(5, "b", 7)]);
    const { result, rerender } = renderHook(({ s }) => useLobbyScout(s, "a"), {
      initialProps: { s: session as LcuChampSelectSession | null },
    });
    await act(() => vi.advanceTimersByTimeAsync(0));
    rerender({ s: null });
    rerender({ s: session });
    await act(async () => finish([player(5, "b", 1)]));
    expect(result.current.theirTeam[0]?.soloRecent).toBe(7);
  });

  // Rafael 13/12: the client was busy when champ select opened and the
  // rivals' history failed; the roster stayed without solo queue.
  it("looks again when someone's history is missing", async () => {
    let call = 0;
    mockScoutTeam.mockImplementation(async (team: Array<{ puuid: string; cellId: number }>) => {
      call++;
      const p = team[0];
      return [player(p.cellId, p.puuid, call <= 2 && p.puuid === "b" ? undefined : 4)];
    });
    const { result } = renderHook(() => useLobbyScout(session, "a"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.theirTeam[0]?.soloRecent).toBeUndefined();
    await act(() => vi.advanceTimersByTimeAsync(RESCOUT_MS));
    expect(result.current.theirTeam[0]?.soloRecent).toBe(4);
    expect(mockScoutTeam).toHaveBeenCalledTimes(4);
    // Complete now: no more lookups.
    for (let i = 0; i < 3; i++) await act(() => vi.advanceTimersByTimeAsync(RESCOUT_MS));
    expect(mockScoutTeam).toHaveBeenCalledTimes(4);
  });

  // Codex review 16/12: a retry wiped op.gg's season when the client failed.
  it("a player with the season from op.gg is not looked up again", async () => {
    mockScoutTeam.mockImplementation(async (team: Array<{ puuid: string; cellId: number }>) => [
      { ...player(team[0].cellId, team[0].puuid, undefined), soloSeason: 120 },
    ]);
    renderHook(() => useLobbyScout(session, "a"));
    for (let i = 0; i < 3; i++) await act(() => vi.advanceTimersByTimeAsync(RESCOUT_MS));
    expect(mockScoutTeam).toHaveBeenCalledTimes(2);
  });

  // Codex review 16/12: B missing -> both teams retried -> op.gg failed for A
  // this time and A lost the season.
  it("a retry for someone else keeps what a player already had", async () => {
    let call = 0;
    mockScoutTeam.mockImplementation(async (team: Array<{ puuid: string; cellId: number }>) => {
      call++;
      const p = team[0];
      if (p.puuid === "a") return [call === 1 ? { ...player(p.cellId, "a", undefined), soloSeason: 120 } : player(p.cellId, "a", undefined)];
      return [player(p.cellId, "b", call <= 2 ? undefined : 4)];
    });
    const { result } = renderHook(() => useLobbyScout(session, "a"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    await act(() => vi.advanceTimersByTimeAsync(RESCOUT_MS));
    expect(result.current.theirTeam[0]?.soloRecent).toBe(4);
    expect(result.current.myTeam[0]?.soloSeason).toBe(120);
  });

  // Codex review 16/12: a failed rank lookup comes back as null and zeros
  // (lobbyScout's defaults), not undefined, and wiped the rank.
  it("a retry keeps rank and streak the new answer lacks", async () => {
    let call = 0;
    const ranked = { soloRank: "GOLD I", soloLp: 40, soloWinRate: 55, soloGames: 80 };
    const unranked = { soloRank: null, soloLp: 0, soloWinRate: 0, soloGames: 0 };
    mockScoutTeam.mockImplementation(async (team: Array<{ puuid: string; cellId: number }>) => {
      call++;
      const p = team[0];
      if (p.puuid === "a")
        return [call === 1 ? { ...player(p.cellId, "a", 6), ...ranked, streak: { win: true, n: 3 } } : { ...player(p.cellId, "a", undefined), ...unranked }];
      return [player(p.cellId, "b", call <= 2 ? undefined : 4)];
    });
    const { result } = renderHook(() => useLobbyScout(session, "a"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    await act(() => vi.advanceTimersByTimeAsync(RESCOUT_MS));
    expect(result.current.myTeam[0]).toMatchObject({ ...ranked, streak: { win: true, n: 3 }, soloRecent: 6 });
    expect(result.current.myTeam[0]?.retained).toBe(true);
    expect(result.current.theirTeam[0]?.retained).toBe(false);
  });

  // Codex review 16/12: a player known only by summonerId whose lookup failed
  // on a retry (null) lost the whole row, and the null counted as complete.
  it("a failed lookup on a retry keeps the earlier row; a failed one is retried", async () => {
    let call = 0;
    const bySummoner = {
      ...session,
      myTeam: [{ cellId: 0, championId: 0, summonerId: 7 }],
    } as LcuChampSelectSession;
    mockScoutTeam.mockImplementation(async (team: Array<{ puuid?: string; cellId: number }>) => {
      call++;
      const p = team[0];
      if (!p.puuid) return [call === 1 ? { ...player(p.cellId, "", undefined), puuid: undefined, summonerId: 7, soloRank: "GOLD I" } : null];
      return [player(p.cellId, "b", call <= 2 ? undefined : 4)];
    });
    const { result } = renderHook(() => useLobbyScout(bySummoner, null));
    await act(() => vi.advanceTimersByTimeAsync(0));
    await act(() => vi.advanceTimersByTimeAsync(RESCOUT_MS));
    expect(result.current.myTeam[0]).toMatchObject({ summonerId: 7, soloRank: "GOLD I" });
    expect(result.current.theirTeam[0]?.soloRecent).toBe(4);

    // A row that comes back null with nothing earlier is looked up again.
    clearLobbyScoutCache();
    mockScoutTeam.mockReset();
    mockScoutTeam.mockImplementation(async () => [null]);
    renderHook(() => useLobbyScout({ ...session, myTeam: [{ cellId: 1, championId: 0, puuid: "c" }] } as LcuChampSelectSession, null));
    await act(() => vi.advanceTimersByTimeAsync(0));
    await act(() => vi.advanceTimersByTimeAsync(RESCOUT_MS));
    expect(mockScoutTeam).toHaveBeenCalledTimes(4);
  });

  // Codex review 16/12: same cells in another order kept the same key, and a
  // failed row was then filled with the wrong player.
  it("a failed row keeps its own player when the team comes in another order", async () => {
    let call = 0;
    const two = (order: Array<[number, string]>) =>
      ({ ...session, myTeam: order.map(([cellId, puuid]) => ({ cellId, championId: 0, puuid })) }) as LcuChampSelectSession;
    mockScoutTeam.mockImplementation(async (team: Array<{ puuid: string; cellId: number }>) => {
      call++;
      if (team[0].puuid === "b") return [player(5, "b", call <= 2 ? undefined : 4)];
      return team.map((p) => (call > 1 && p.puuid === "a" ? null : player(p.cellId, p.puuid, 3)));
    });
    const { result, rerender } = renderHook(({ s }) => useLobbyScout(s, null), {
      initialProps: { s: two([[0, "a"], [1, "c"]]) },
    });
    await act(() => vi.advanceTimersByTimeAsync(0));
    rerender({ s: two([[1, "c"], [0, "a"]]) });
    await act(() => vi.advanceTimersByTimeAsync(RESCOUT_MS));
    expect(result.current.myTeam.map((p) => p?.puuid)).toEqual(["a", "c"]);
  });

  it("the merged scout is what a later visit gets; more recent games win", async () => {
    let call = 0;
    mockScoutTeam.mockImplementation(async (team: Array<{ puuid: string; cellId: number }>) => {
      call++;
      const p = team[0];
      if (p.puuid === "a") return [player(p.cellId, "a", call === 1 ? 10 : 0)];
      return [player(p.cellId, "b", call <= 2 ? undefined : 4)];
    });
    const first = renderHook(() => useLobbyScout(session, "a"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    await act(() => vi.advanceTimersByTimeAsync(RESCOUT_MS));
    expect(first.result.current.myTeam[0]?.soloRecent).toBe(10);
    first.unmount();
    const again = renderHook(() => useLobbyScout(session, "a"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(mockScoutTeam).toHaveBeenCalledTimes(4);
    expect(again.result.current.myTeam[0]?.soloRecent).toBe(10);
  });

  it("gives up after a few tries", async () => {
    mockScoutTeam.mockImplementation(async (team: Array<{ puuid: string; cellId: number }>) => [
      player(team[0].cellId, team[0].puuid, undefined),
    ]);
    renderHook(() => useLobbyScout(session, "a"));
    for (let i = 0; i < RESCOUT_MAX + 3; i++) await act(() => vi.advanceTimersByTimeAsync(RESCOUT_MS));
    expect(mockScoutTeam).toHaveBeenCalledTimes(2 * (RESCOUT_MAX + 1));
  });

  // Codex review 16/12: after giving up, the same group back in champ select
  // (dodge, next game) got the old incomplete scout and no new tries.
  it("the same group back later is looked up again", async () => {
    mockScoutTeam.mockImplementation(async (team: Array<{ puuid: string; cellId: number }>) => [
      player(team[0].cellId, team[0].puuid, undefined),
    ]);
    const { rerender, result } = renderHook(({ s }) => useLobbyScout(s, "a"), {
      initialProps: { s: session as LcuChampSelectSession | null },
    });
    for (let i = 0; i < RESCOUT_MAX + 2; i++) await act(() => vi.advanceTimersByTimeAsync(RESCOUT_MS));
    const before = mockScoutTeam.mock.calls.length;
    rerender({ s: null });
    await act(() => vi.advanceTimersByTimeAsync(0));
    rerender({ s: session });
    // The old incomplete result is not shown while the new one loads.
    expect(result.current.loading).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(mockScoutTeam.mock.calls.length).toBe(before + 2);
    await act(() => vi.advanceTimersByTimeAsync(RESCOUT_MS));
    expect(mockScoutTeam.mock.calls.length).toBe(before + 4);
  });

  // Codex review 16/12: leaving before the answer kept an incomplete scout.
  it("an incomplete scout is dropped even if you left before it arrived", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    mockScoutTeam.mockImplementation(async (team: Array<{ puuid: string; cellId: number }>) => {
      await gate;
      return [player(team[0].cellId, team[0].puuid, undefined)];
    });
    const { rerender } = renderHook(({ s }) => useLobbyScout(s, "a"), {
      initialProps: { s: session as LcuChampSelectSession | null },
    });
    rerender({ s: null });
    release();
    await act(() => vi.advanceTimersByTimeAsync(0));
    rerender({ s: session });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(mockScoutTeam).toHaveBeenCalledTimes(4);
  });

  it("a champ select with nobody in it counts as leaving", async () => {
    mockScoutTeam.mockImplementation(async (team: Array<{ puuid: string; cellId: number }>) => [
      player(team[0].cellId, team[0].puuid, undefined),
    ]);
    const empty = { ...session, myTeam: [], theirTeam: [] } as unknown as LcuChampSelectSession;
    const { rerender, result } = renderHook(({ s }) => useLobbyScout(s, "a"), {
      initialProps: { s: session },
    });
    for (let i = 0; i < RESCOUT_MAX + 2; i++) await act(() => vi.advanceTimersByTimeAsync(RESCOUT_MS));
    const before = mockScoutTeam.mock.calls.length;
    rerender({ s: empty });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.loading).toBe(false);
    rerender({ s: session });
    await act(() => vi.advanceTimersByTimeAsync(RESCOUT_MS));
    expect(mockScoutTeam.mock.calls.length).toBe(before + 4);
  });

  // Codex review 16/12: same group back in other cells reused rows tied to
  // the old cells.
  it("same players in other cells are looked up again", async () => {
    mockScoutTeam.mockImplementation(async (team: Array<{ puuid: string; cellId: number }>) =>
      team.map((p) => player(p.cellId, p.puuid, 4))
    );
    const moved = { ...session, myTeam: [{ cellId: 2, championId: 0, puuid: "a" }] } as LcuChampSelectSession;
    const { rerender, result } = renderHook(({ s }) => useLobbyScout(s, "a"), { initialProps: { s: session } });
    await act(() => vi.advanceTimersByTimeAsync(0));
    rerender({ s: moved });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.myTeam[0]?.cellId).toBe(2);
  });

  // Codex review 16/12: the cell number the client gives for you is wrong for
  // a moment at the start; a hidden player is never looked up because of it.
  it("hidden players are looked up only when they are you, by PUUID", async () => {
    mockScoutTeam.mockResolvedValue([]);
    const hidden = {
      ...session,
      myTeam: [
        { cellId: 0, championId: 0, puuid: "a", nameVisibilityType: "HIDDEN" },
        { cellId: 1, championId: 0, puuid: "c", nameVisibilityType: "HIDDEN" },
      ],
      localPlayerCellId: 1,
    } as LcuChampSelectSession;
    const { result } = renderHook(() => useLobbyScout(hidden, "a"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    const mine = mockScoutTeam.mock.calls[0][0] as Array<{ cellId: number; puuid?: string }>;
    expect(mine.find((p) => p.cellId === 0)?.puuid).toBe("a");
    expect(mine.find((p) => p.cellId === 1)?.puuid).toBeUndefined();
    expect(result.current.hiddenCount).toBe(1);
  });
});
