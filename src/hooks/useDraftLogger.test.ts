import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const saveDraft = vi.fn();
const updateDraftPick = vi.fn();
const setDraftGame = vi.fn();
vi.mock("../services/draftsRepo", async (importOriginal) => ({
  followedAdvice: (await importOriginal<typeof import("../services/draftsRepo")>()).followedAdvice,
  // Return a real promise so the hook's `.catch(...)` is valid.
  saveDraft: (...args: unknown[]) => {
    saveDraft(...args);
    return Promise.resolve(15);
  },
  updateDraftPick: (...args: unknown[]) => {
    updateDraftPick(...args);
    return Promise.resolve();
  },
  setDraftGame: async (...args: unknown[]) => void setDraftGame(...args),
}));

import { useDraftLogger } from "./useDraftLogger";
import { useDraftStore } from "../state/draftStore";
import type { GamePhase } from "../state/inGameDetection";

const base = {
  allyKeys: ["266"],
  enemyKeys: ["238"],
  bannedKeys: ["157"],
  suggestedKeys: ["61", "238", "1"], // #1 suggestion = "61"
  teamMode: false,
  teamStyle: null as string | null,
  phase: "ChampSelect" as GamePhase | null,
  gameId: undefined as number | undefined,
};

describe("useDraftLogger", () => {
  beforeEach(() => {
    saveDraft.mockReset();
    useDraftStore.getState().setLocalSelection(null, null, null);
  });

  it("does NOT log while no champion is locked", () => {
    renderHook(() => useDraftLogger({ ...base, myChampionLocked: null }));
    expect(saveDraft).not.toHaveBeenCalled();
  });

  // Sion 08/12: the board keeps the lock in game, a crash retry remounted the
  // hook and logged the same game again (3 rows, one per remount).
  it("does NOT log outside champ select (remount in game)", () => {
    renderHook(() => useDraftLogger({ ...base, myChampionLocked: "14", phase: "InProgress" }));
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("waits for the suggestions when the app opens on a locked champion", () => {
    const { rerender } = renderHook((props) => useDraftLogger(props), {
      initialProps: { ...base, myChampionLocked: "14", suggestedKeys: [] as string[] },
    });
    expect(saveDraft).not.toHaveBeenCalled();
    rerender({ ...base, myChampionLocked: "14" });
    expect(saveDraft).toHaveBeenCalledTimes(1);
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ suggestedKeys: ["61", "238", "1"] }));
  });

  it("logs once on lock-in with followedSuggestion=false when the pick is not among the shown three", () => {
    renderHook(() => useDraftLogger({ ...base, myChampionLocked: "99" }));
    expect(saveDraft).toHaveBeenCalledTimes(1);
    expect(saveDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        pickedKey: "99",
        followedSuggestion: false,
        allyKeys: ["266"],
        enemyKeys: ["238"],
        bannedKeys: ["157"],
        suggestedKeys: ["61", "238", "1"],
      })
    );
  });

  it("sets followedSuggestion=true when the pick IS the top suggestion", () => {
    renderHook(() => useDraftLogger({ ...base, myChampionLocked: "61" }));
    expect(saveDraft).toHaveBeenCalledWith(
      expect.objectContaining({ pickedKey: "61", followedSuggestion: true })
    );
  });

  it("the #3 suggestion counts as followed too: the app shows three", () => {
    renderHook(() => useDraftLogger({ ...base, myChampionLocked: "1" }));
    expect(saveDraft).toHaveBeenCalledWith(
      expect.objectContaining({ pickedKey: "1", followedSuggestion: true })
    );
  });

  it("dedupes — re-renders with the same lock don't log again", () => {
    const { rerender } = renderHook((p) => useDraftLogger(p), {
      initialProps: { ...base, myChampionLocked: "61" },
    });
    rerender({ ...base, myChampionLocked: "61", enemyKeys: ["238", "99"] });
    expect(saveDraft).toHaveBeenCalledTimes(1);
  });

  it("logs again for a fresh lock after leaving champ select (locked → null → new)", () => {
    const { rerender } = renderHook((p) => useDraftLogger(p), {
      initialProps: { ...base, myChampionLocked: "61" as string | null },
    });
    rerender({ ...base, myChampionLocked: null });
    rerender({ ...base, myChampionLocked: "238" });
    expect(saveDraft).toHaveBeenCalledTimes(2);
  });

  // EUW1_8068363268 (6/12): the last pick locked Zaahen for the top laner and
  // traded it for Shyvana 4 s later; the old logger saved a row for each.
  it("a champion trade in the same champ select updates the row, never adds one", async () => {
    updateDraftPick.mockReset();
    const { rerender } = renderHook((p) => useDraftLogger(p), {
      initialProps: { ...base, myChampionLocked: "904", allyKeys: ["102", "910", "904"], suggestedKeys: ["102", "33"] },
    });
    rerender({ ...base, myChampionLocked: "102", allyKeys: ["904", "910", "102"], suggestedKeys: ["64", "102"] });
    await act(async () => {});
    expect(saveDraft).toHaveBeenCalledTimes(1);
    // Keeps the suggestions seen at the pick turn: "102" was #1 there.
    expect(updateDraftPick).toHaveBeenCalledWith(15, "102", ["904", "910", "102"], true);
  });

  it("stores whether team mode was on and the style it showed", () => {
    renderHook(() => useDraftLogger({ ...base, myChampionLocked: "61", teamMode: true, teamStyle: "engage" }));
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ teamMode: true, teamStyle: "engage" }));
  });

  it("stores no style when team mode is off", () => {
    renderHook(() => useDraftLogger({ ...base, myChampionLocked: "61", teamMode: false, teamStyle: "engage" }));
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ teamMode: false, teamStyle: null }));
  });
});

// The live list already ranks the player's own hover (suggest() drops the
// local champion from the allies), so it is the list to store and compare:
// a list remembered from before the hover is stale by lock time.
describe("useDraftLogger — uses the suggestions live at lock time", () => {
  beforeEach(() => {
    saveDraft.mockReset();
    useDraftStore.getState().setLocalSelection(null, null, null);
  });

  it("does not fall back to a pre-hover list when the pick is unranked", () => {
    const { rerender } = renderHook((p) => useDraftLogger(p), {
      initialProps: { ...base, myChampionLocked: null as string | null },
    });
    // Hover "61" while it is #1; the enemy then counters it and it drops out.
    act(() => useDraftStore.getState().setLocalSelection(0, "61", null));
    rerender({ ...base, myChampionLocked: null, suggestedKeys: ["238", "1"] });
    act(() => useDraftStore.getState().setLocalSelection(0, "61", "61"));
    rerender({ ...base, myChampionLocked: "61", suggestedKeys: ["238", "1"] });

    expect(saveDraft).toHaveBeenCalledTimes(1);
    expect(saveDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        pickedKey: "61",
        followedSuggestion: false,
        suggestedKeys: ["238", "1"],
      })
    );
  });
});

describe("useDraftLogger — which game the draft ended in", () => {
  /** Locks Ahri, then goes through the phases as the 5 s poll sees them. */
  const run = async (...steps: Array<[GamePhase | null, number?]>) => {
    setDraftGame.mockReset();
    const { rerender } = renderHook((p) => useDraftLogger(p), {
      initialProps: { ...base, myChampionLocked: "103" as string | null },
    });
    for (const [phase, gameId] of steps) {
      // The board drops the lock on the way to the game or the lobby.
      rerender({ ...base, myChampionLocked: null, phase, gameId });
      await act(async () => {});
    }
    return setDraftGame.mock.calls;
  };

  it("stores the game once, when it starts", async () => {
    expect(await run(["GameStart"], ["InProgress", 77], ["InProgress", 77], ["EndOfGame", 77], ["Lobby"])).toEqual([[15, 77]]);
  });

  it.each(["Lobby", "Matchmaking", "ReadyCheck", "None"] as const)("back to %s without a game is a dodge", async (phase) => {
    // The next game has a draft of its own: it must not land on the dodge.
    expect(await run([phase], ["ChampSelect"], ["InProgress", 78])).toEqual([[15, 0]]);
  });

  it("says nothing when the client stopped answering in between", async () => {
    expect(await run([null], ["Lobby"], ["InProgress", 78])).toEqual([]);
  });

  it("dropped while loading: the poll only sees Reconnect, and it is still a game", async () => {
    expect(await run(["Reconnect", 77], ["InProgress", 77])).toEqual([[15, 77]]);
    expect(await run(["Reconnect"], ["InProgress", 77])).toEqual([[15, 77]]);
  });

  it("a failed poll in champ select doesn't lose the game", async () => {
    expect(await run([null], ["ChampSelect"], ["InProgress", 77])).toEqual([[15, 77]]);
  });
});

describe("useDraftLogger: a client frame without my pick", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    saveDraft.mockReset();
    updateDraftPick.mockReset();
    setDraftGame.mockReset();
  });
  afterEach(() => void vi.useRealTimers());
  /** Each step: the lock, the phase, the game id, and how long it lasts. */
  const run = async (...steps: Array<[string | null, GamePhase | null, number | undefined, number]>) => {
    const { rerender } = renderHook((p) => useDraftLogger(p), {
      initialProps: { ...base, myChampionLocked: null as string | null },
    });
    for (const [myChampionLocked, phase, gameId, ms] of steps) {
      rerender({ ...base, myChampionLocked, phase, gameId });
      await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    }
  };

  it.each([71, undefined, 0])("the same pick back is the same draft (game id %s)", async (id) => {
    await run(["61", "ChampSelect", id, 1000], [null, "ChampSelect", id, 1000], ["61", "ChampSelect", id, 1000], [null, "GameStart", 71, 1]);
    expect(saveDraft).toHaveBeenCalledTimes(1);
    expect(setDraftGame.mock.calls).toEqual([[15, 71]]);
  });

  it("a trade seen through the gap, same game: the row is updated", async () => {
    await run(["61", "ChampSelect", 71, 1000], [null, "ChampSelect", 71, 1000], ["238", "ChampSelect", 71, 1000]);
    expect(saveDraft).toHaveBeenCalledTimes(1);
    expect(updateDraftPick).toHaveBeenCalledWith(15, "238", ["266"], true);
  });

  it("the client failing to answer in between changes nothing", async () => {
    await run(["61", "ChampSelect", 71, 1000], [null, null, undefined, 5000], ["61", "ChampSelect", 71, 1000]);
    expect(saveDraft).toHaveBeenCalledTimes(1);
  });

  it("the same champion in the next draft is another draft: another game id", async () => {
    await run(["61", "ChampSelect", 71, 1000], [null, "ChampSelect", 71, 1000], [null, "ChampSelect", 72, 1000], ["61", "ChampSelect", 72, 1000]);
    expect(saveDraft).toHaveBeenCalledTimes(2);
  });

  it("the same champion in the next draft is another draft: seen out of champ select", async () => {
    await run(["61", "ChampSelect", undefined, 1000], [null, "ChampSelect", undefined, 1000], [null, null, undefined, 1000],
      [null, "Lobby", undefined, 1000], ["61", "ChampSelect", undefined, 1000]);
    expect(saveDraft).toHaveBeenCalledTimes(2);
  });

  it("the same champion in the next draft is another draft: a dodge between two polls takes longer than a gap", async () => {
    await run(["61", "ChampSelect", undefined, 1000], [null, "ChampSelect", undefined, 45_000], ["61", "ChampSelect", undefined, 1000]);
    expect(saveDraft).toHaveBeenCalledTimes(2);
  });

  it("the board keeps the lock through the game: not logged again, and the next draft is", async () => {
    await run(["61", "ChampSelect", 71, 1000], ["61", "InProgress", 71, 60_000], ["61", "Lobby", undefined, 1000],
      ["61", "ChampSelect", 72, 1000]);
    expect(saveDraft).toHaveBeenCalledTimes(1);
    await run(["61", "ChampSelect", 71, 1000], ["61", "InProgress", 71, 60_000], [null, "ChampSelect", undefined, 1000],
      ["61", "ChampSelect", undefined, 1000]);
    expect(saveDraft).toHaveBeenCalledTimes(3);
  });
});
