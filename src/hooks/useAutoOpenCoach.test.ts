// The review opens only after a game that is known to be over: not while
// reconnecting, not when the client stops answering, not for another account.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GamePhase } from "../state/inGameDetection";

const h = vi.hoisted(() => ({ speak: vi.fn(), sync: vi.fn(async () => {}), saved: [] as string[] }));
vi.mock("../services/voiceCoach", () => ({ voiceCoach: { speak: h.speak } }));
vi.mock("../services/personalDataSync", () => ({ syncPersonalData: h.sync }));
vi.mock("../services/matchRepo", async (original) => ({
  ...(await original<typeof import("../services/matchRepo")>()),
  recentMatches: vi.fn(async () => h.saved.map((matchId) => ({ matchId }))),
}));

import { useAutoOpenCoach } from "./useAutoOpenCoach";

const open = vi.fn();
const base = { phase: null as GamePhase | null, gameId: undefined as number | undefined, account: 0, draftActive: false, coachAfterMatch: true, showCoach: false, setShowCoach: open };
let hook: ReturnType<typeof renderHook<number | null | undefined, typeof base>>;
let props = base;

/** What the 5 s poll reads: a phase, and for how long. */
async function step(phase: string | null, gameId?: number, ms = 5000, more: Partial<typeof base> = {}) {
  props = { ...props, ...more, phase: phase as GamePhase | null, gameId };
  hook.rerender(props);
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
const opened = () => open.mock.calls.filter(([v]) => v === true).length;

beforeEach(() => {
  vi.useFakeTimers();
  h.speak.mockClear();
  h.sync.mockClear();
  h.saved = [];
  open.mockReset();
  open.mockImplementation((showCoach: boolean) => {
    if (showCoach === props.showCoach) return;
    props = { ...props, showCoach };
    hook.rerender(props);
  });
  props = base;
  hook = renderHook((p: typeof base) => useAutoOpenCoach(p), { initialProps: base });
});
afterEach(() => {
  hook.unmount();
  vi.useRealTimers();
});

describe("not over yet", () => {
  it.each([["reconnecting", "Reconnect"], ["the client stops answering", null], ["an error phase", "TerminatedInError"], ["a phase the app does not know", "Otra"], ["loading again", "GameStart"]])(
    "stays quiet for minutes: %s", async (_, phase) => {
      await step("InProgress", 7);
      await step(phase, 7, 10 * 60_000);
      expect(opened()).toBe(0);
      expect(h.sync).not.toHaveBeenCalled();
      await step("InProgress", 7, 60_000);
      expect(opened()).toBe(0);
      expect(h.speak).toHaveBeenCalledTimes(1); // "game started", not again on the way back
      await step("EndOfGame", 7);
      await step("None", 0, 10_000);
      expect(opened()).toBe(1);
      expect(hook.result.current).toBe(7);
    });

  it("a client opened again in the middle of the game says None first: that is not the end", async () => {
    await step("InProgress", 7);
    await step(null, undefined, 30_000);
    await step("None", 0, 60_000);
    expect(opened()).toBe(0);
    await step("Reconnect", 7, 60_000);
    await step("InProgress", 7, 60_000);
    expect(opened()).toBe(0);
    expect(h.speak).toHaveBeenCalledTimes(1);
    await step("WaitingForStats", 7);
    await step("Lobby", 0, 10_000);
    expect(opened()).toBe(1);
    expect(hook.result.current).toBe(7);
    await step("ChampSelect", 8, 5000, { draftActive: true });
    await step("InProgress", 8, 5000, { draftActive: false });
    expect(h.speak).toHaveBeenCalledTimes(2); // the next game is announced
  });

  it("another account never gets the review of the first one", async () => {
    await step("InProgress", 7);
    await step(null, undefined, 10_000);
    h.saved = ["EUW1_7"];
    await step("None", 0, 1000, { account: 1 });
    await step("Lobby", 0, 60_000);
    expect(opened()).toBe(0);
    await step("InProgress", 8);
    await step("Lobby", 0, 10_000);
    expect(hook.result.current).toBe(8);
  });

  it("the account changes while the review was about to open", async () => {
    await step("EndOfGame", 7);
    await step("None", 0, 3000);
    await step("None", 0, 60_000, { account: 1 });
    expect(opened()).toBe(0);
  });
});

describe("over", () => {
  it.each(["PreEndOfGame", "EndOfGame", "WaitingForStats"])("%s, and then the client is closed", async (phase) => {
    await step("InProgress", 7);
    await step(phase, 7);
    await step(null, undefined, 10_000);
    expect(opened()).toBe(1);
    expect(hook.result.current).toBe(7);
  });

  it.each(["None", "Lobby", "Matchmaking", "ReadyCheck"])("the poll skipped the end screens: straight to %s", async (phase) => {
    await step("InProgress", 7);
    await step(phase, 0, 10_000);
    expect(opened()).toBe(1);
    expect(hook.result.current).toBe(7);
  });

  it("moving on quickly from None to the lobby and the queue does not lose the review", async () => {
    await step("EndOfGame", 7);
    await step("None", 0);
    await step("Lobby", 0);
    await step("Matchmaking", 0, 10_000);
    expect(opened()).toBe(1);
    expect(hook.result.current).toBe(7);
  });

  it("ended while the client was closed: opens once the game is in the history", async () => {
    await step("InProgress", 7);
    await step(null, undefined, 60_000);
    h.saved = ["EUW1_7", "EUW1_6"];
    await step("None", 0, 10_000);
    expect(opened()).toBe(1);
    expect(hook.result.current).toBe(7);
  });

  it("ended while reconnecting: in a lobby there is no game to go back to", async () => {
    await step("InProgress", 7);
    await step("Reconnect", 7, 60_000);
    await step("Lobby", 0, 10_000);
    expect(opened()).toBe(1);
  });

  it("only once, and never on top of the next draft", async () => {
    await step("InProgress", 7);
    await step("EndOfGame", 7);
    await step("Lobby", 0, 10_000);
    open(false);
    await step("None", 0, 60_000);
    await step("Lobby", 0, 60_000);
    expect(opened()).toBe(1);
    await step("InProgress", 8);
    await step(null, undefined, 10_000);
    await step("ChampSelect", 9, 60_000, { draftActive: true });
    await step("Lobby", 0, 60_000, { draftActive: false });
    expect(opened()).toBe(1);
  });

  it("the client drops out and comes back on the end screen: one review", async () => {
    await step("InProgress", 7);
    await step("EndOfGame", 7);
    await step(null, undefined, 10_000);
    open(false);
    await step("EndOfGame", 7, 10_000);
    await step("None", 0, 10_000);
    expect(opened()).toBe(1);
    await step("InProgress", 8);
    await step("Lobby", 0, 10_000);
    expect(opened()).toBe(2);
    expect(hook.result.current).toBe(8);
  });

  it("respects the preference", async () => {
    await step("InProgress", 7, 5000, { coachAfterMatch: false });
    await step("EndOfGame", 7);
    await step("Lobby", 0, 60_000);
    expect(opened()).toBe(0);
  });
});

describe("the game reaches the history late", () => {
  const synced = () => act(async () => {
    window.dispatchEvent(new CustomEvent("draftboard:matches-synced"));
    await vi.advanceTimersByTimeAsync(1);
  });
  /** Closed in the middle of game 7, and back on "None" with nothing saved yet. */
  const pending = async () => {
    await step("InProgress", 7);
    await step(null, undefined, 60_000);
    await step("None", 0, 30_000);
    expect(opened()).toBe(0);
  };

  it("opens when a sync brings it, and only once", async () => {
    await pending();
    h.saved = ["EUW1_6"];
    await synced();
    expect(opened()).toBe(0);
    h.saved = ["EUW1_7", "EUW1_6"];
    await act(async () => {
      for (let i = 0; i < 3; i++) window.dispatchEvent(new CustomEvent("draftboard:matches-synced"));
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(opened()).toBe(1);
    expect(hook.result.current).toBe(7);
    open(false);
    await synced();
    await step("None", 0, 60_000);
    await step("Lobby", 0, 60_000);
    expect(opened()).toBe(1);
  });

  it.each([
    ["another account", "None", { account: 1 }],
    ["a new draft", "ChampSelect", { draftActive: true }],
    ["the game was still on", "Reconnect", {}],
  ])("%s: no review", async (_, phase, more) => {
    await pending();
    await step(phase, phase === "Reconnect" ? 7 : 0, 1000, more);
    h.saved = ["EUW1_7"];
    await synced();
    expect(opened()).toBe(0);
  });

  it("the account changes while the history is being read: no review", async () => {
    await pending();
    h.saved = ["EUW1_7"];
    window.dispatchEvent(new CustomEvent("draftboard:matches-synced"));
    await step("None", 0, 1000, { account: 1 });
    expect(opened()).toBe(0);
  });
});
