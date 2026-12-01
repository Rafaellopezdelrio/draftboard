// Regression tests for the ARAM-CHAOS "picks invisible" bug.
//
// Original failure mode: when the LCU emitted an ARAM session payload
// (no `bans` field), applySession() crashed on `s.bans.myTeamBans` at the
// end of the function. The crash was silently swallowed by Tauri's event
// listener wrapper, so the only visible symptom was that the next
// session update never made it into the store — picks stayed empty.
//
// These tests pin down the defensive guards so an ARAM-shaped payload
// always writes picks into the draftStore.

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  __testOnly_applySession as applySession,
  __testOnly_setLocalPuuid as setLocalPuuid,
} from "./lcuSync";
import { useDraftStore } from "./draftStore";

const player = (cellId: number, championId: number, opts: Partial<Record<string, unknown>> = {}) => ({
  cellId,
  championId,
  championPickIntent: 0,
  assignedPosition: "",
  summonerId: 1000 + cellId,
  ...opts,
});

describe("lcuSync.applySession — defensive parsing", () => {
  beforeEach(() => {
    useDraftStore.getState().reset();
  });

  it("is a no-op when payload is null (Delete event from LCU)", () => {
    expect(() => applySession(null)).not.toThrow();
    const s = useDraftStore.getState();
    expect(s.ally.every((slot) => slot.championKey === null)).toBe(true);
    expect(s.enemy.every((slot) => slot.championKey === null)).toBe(true);
  });

  it("never passes on the id of an enemy the game hides", () => {
    applySession({
      localPlayerCellId: 0,
      myTeam: [player(0, 266)],
      theirTeam: [player(5, 23, { nameVisibilityType: "HIDDEN" }), player(6, 157)],
      timer: { phase: "BAN_PICK", adjustedTimeLeftInPhase: 30000 },
    } as unknown as Parameters<typeof applySession>[0]);
    expect(useDraftStore.getState().enemySummonerIds).toEqual([0, 1006]);
  });

  it("is a no-op when payload is undefined", () => {
    expect(() => applySession(undefined)).not.toThrow();
  });

  it("null session CLEARS a populated board (dodge / queue exit / game start)", () => {
    // Seed a full draft + local selection + phase.
    applySession({
      localPlayerCellId: 0,
      myTeam: [player(0, 266), player(1, 157)],
      theirTeam: [player(5, 23)],
      bans: { myTeamBans: [1, 2], theirTeamBans: [3, 4] },
      timer: { phase: "BAN_PICK", adjustedTimeLeftInPhase: 30000 },
    } as unknown as Parameters<typeof applySession>[0]);
    const seeded = useDraftStore.getState();
    expect(seeded.ally[0].championKey).toBe("266");
    expect(seeded.bans.ally[0]).toBe("1");
    expect(seeded.myChampionLocked).toBe("266");
    expect(seeded.phase).toBe("BAN_PICK");

    // Leaving champ select → null payload → board fully wiped so the dead
    // draft doesn't linger on screen. myRole is the only field preserved.
    applySession(null);
    const s = useDraftStore.getState();
    expect(s.ally.every((sl) => sl.championKey === null)).toBe(true);
    expect(s.enemy.every((sl) => sl.championKey === null)).toBe(true);
    expect(s.bans.ally.every((b) => !b)).toBe(true);
    expect(s.bans.enemy.every((b) => !b)).toBe(true);
    expect(s.myChampionLocked).toBe(null);
    expect(s.myChampionIntent).toBe(null);
    expect(s.myCellId).toBe(null);
    expect(s.phase).toBe(null);
    expect(s.enemySummonerIds).toEqual([]);
  });

  it("resolves the local player by PUUID, not the transiently-wrong cellId", () => {
    // Playtest bug: on Shyvana the BUILD panel showed Warwick. Root cause —
    // the LCU reported localPlayerCellId pointing at a TEAMMATE (Warwick)
    // during early PLANNING before it settled. Keying resolution off the cell
    // resolved the teammate. With a stable PUUID we must resolve OURSELVES.
    setLocalPuuid("ME");
    applySession({
      localPlayerCellId: 4, // WRONG: points at the Warwick teammate
      myTeam: [
        player(2, 102, { puuid: "ME" }), // us: Shyvana
        player(4, 19, { puuid: "MATE" }), // teammate: Warwick (the bad cell)
      ],
      theirTeam: [player(5, 23)],
      timer: { phase: "BAN_PICK", adjustedTimeLeftInPhase: 30000 },
    } as unknown as Parameters<typeof applySession>[0]);
    const s = useDraftStore.getState();
    expect(s.myChampionLocked).toBe("102"); // Shyvana, resolved by puuid
    expect(s.myCellId).toBe(2); // the puuid-resolved cell, not 4
    setLocalPuuid(null); // cleanup — don't leak into later tests
  });

  it("PRESERVES the board when the game is starting (FINALIZATION → null)", () => {
    // Draft finished (last phase FINALIZATION); the LCU session then goes null
    // because the loading screen takes over. The board must STAY so the draft
    // + matchup remain visible through the whole game — not vanish on load.
    applySession({
      localPlayerCellId: 0,
      myTeam: [player(0, 266), player(1, 157)],
      theirTeam: [player(5, 23)],
      bans: { myTeamBans: [1, 2], theirTeamBans: [3, 4] },
      timer: { phase: "FINALIZATION", adjustedTimeLeftInPhase: 5000 },
    } as unknown as Parameters<typeof applySession>[0]);
    expect(useDraftStore.getState().ally[0].championKey).toBe("266");

    applySession(null); // game loading screen → session gone
    const s = useDraftStore.getState();
    expect(s.ally[0].championKey).toBe("266"); // preserved
    expect(s.myChampionLocked).toBe("266"); // preserved
    expect(s.bans.ally[0]).toBe("1"); // preserved

    // Cleanup: re-enter a non-final phase so module phase state doesn't leak
    // into later tests that expect a reset on leave.
    applySession({
      localPlayerCellId: 0,
      myTeam: [player(0, 266)],
      theirTeam: [player(5, 23)],
      timer: { phase: "BAN_PICK", adjustedTimeLeftInPhase: 30000 },
    } as unknown as Parameters<typeof applySession>[0]);
  });

  it("keeps the board when the client repeats the empty frame on game start", () => {
    // Real log: "last phase GAME_STARTING → board kept" and, one second later,
    // "last phase none → board reset". The repeat must not wipe the draft.
    applySession({
      localPlayerCellId: 0,
      myTeam: [player(0, 266), player(1, 157)],
      theirTeam: [player(5, 23)],
      bans: { myTeamBans: [1, 2], theirTeamBans: [3, 4] },
      timer: { phase: "GAME_STARTING", adjustedTimeLeftInPhase: 1000 },
    } as unknown as Parameters<typeof applySession>[0]);
    const empty = { localPlayerCellId: -1, myTeam: [], theirTeam: [] };
    applySession(empty as unknown as Parameters<typeof applySession>[0]);
    applySession(empty as unknown as Parameters<typeof applySession>[0]);
    applySession(null);
    const s = useDraftStore.getState();
    expect(s.ally[0].championKey).toBe("266");
    expect(s.bans.ally[0]).toBe("1");

    // Cleanup: a live non-final frame ends the "kept for game" state.
    applySession({
      localPlayerCellId: 0,
      myTeam: [player(0, 266)],
      theirTeam: [player(5, 23)],
      timer: { phase: "BAN_PICK", adjustedTimeLeftInPhase: 30000 },
    } as unknown as Parameters<typeof applySession>[0]);
  });

  it("does NOT preserve a dead draft on a dodge right after a finalized game (F3)", () => {
    // 1. A game finalizes — phase recorded as FINALIZATION.
    applySession({
      localPlayerCellId: 0,
      myTeam: [player(0, 266)],
      theirTeam: [player(5, 23)],
      timer: { phase: "FINALIZATION", adjustedTimeLeftInPhase: 5000 },
    } as unknown as Parameters<typeof applySession>[0]);

    // 2. Game starts (session null) → board preserved (correct) AND the
    //    one-shot FINALIZATION phase is consumed.
    applySession(null);
    expect(useDraftStore.getState().ally[0].championKey).toBe("266");

    // 3. A NEW champ select begins but its first frame arrives mid-transition
    //    WITHOUT a timer (so phase stays null), seeding a different champ.
    applySession({
      localPlayerCellId: 0,
      myTeam: [player(0, 99)], // Lux — a fresh, different draft
      theirTeam: [player(5, 23)],
    } as unknown as Parameters<typeof applySession>[0]);
    expect(useDraftStore.getState().ally[0].championKey).toBe("99");

    // 4. User DODGES this new select (FINALIZATION never reached for it).
    //    Pre-fix, leaveChampSelect saw the stale "FINALIZATION" left over from
    //    step 1 and wrongly PRESERVED this abandoned draft. The board clears.
    applySession(null);
    const s = useDraftStore.getState();
    expect(s.ally.every((sl) => sl.championKey === null)).toBe(true);
    expect(s.phase).toBe(null);
  });

  it("empty session (cell -1, no players) CLEARS the board like a leave", () => {
    // Rust filters the null Delete event, so leaving champ select arrives as
    // an EMPTIED session object — not null. Seed a draft, then send the
    // empty frame and assert the board is wiped (the production leave path).
    applySession({
      localPlayerCellId: 0,
      myTeam: [player(0, 266)],
      theirTeam: [player(5, 23)],
      bans: { myTeamBans: [1, 2], theirTeamBans: [3, 4] },
      timer: { phase: "BAN_PICK", adjustedTimeLeftInPhase: 30000 },
    } as unknown as Parameters<typeof applySession>[0]);
    expect(useDraftStore.getState().ally[0].championKey).toBe("266");

    applySession({
      localPlayerCellId: -1,
      myTeam: [],
      theirTeam: [],
    } as unknown as Parameters<typeof applySession>[0]);
    const s = useDraftStore.getState();
    expect(s.ally.every((sl) => sl.championKey === null)).toBe(true);
    expect(s.enemy.every((sl) => sl.championKey === null)).toBe(true);
    expect(s.bans.ally.every((b) => !b)).toBe(true);
    expect(s.bans.enemy.every((b) => !b)).toBe(true);
    expect(s.phase).toBe(null);
  });

  it("ARAM session with no bans field still writes picks (the regression)", () => {
    // Howling Abyss session: 5 vs 5, all locked, NO bans object at all.
    const aramSession = {
      localPlayerCellId: 2,
      myTeam: [
        player(0, 266), // Aatrox
        player(1, 157), // Yasuo
        player(2, 64), // Lee Sin
        player(3, 81), // Ezreal
        player(4, 412), // Thresh
      ],
      theirTeam: [
        player(5, 23),
        player(6, 99),
        player(7, 91),
        player(8, 51),
        player(9, 25),
      ],
      // bans intentionally missing — this is what crashed before.
    } as unknown as Parameters<typeof applySession>[0];

    expect(() => applySession(aramSession)).not.toThrow();
    const s = useDraftStore.getState();
    expect(s.ally.map((sl) => sl.championKey)).toEqual([
      "266", "157", "64", "81", "412",
    ]);
    expect(s.enemy.map((sl) => sl.championKey)).toEqual([
      "23", "99", "91", "51", "25",
    ]);
  });

  it("ARAM CHAOS (user on enemy side) — picks still mapped correctly", () => {
    // LCU's `myTeam` is always the local user's team, regardless of which
    // map side (ORDER vs CHAOS) they're on. Verify we don't accidentally
    // flip them when the user is on CHAOS.
    const session = {
      localPlayerCellId: 5, // user cell is in myTeam[0]
      myTeam: [
        player(5, 64),
        player(6, 23),
        player(7, 99),
        player(8, 91),
        player(9, 51),
      ],
      theirTeam: [
        player(0, 266),
        player(1, 157),
        player(2, 64),
        player(3, 81),
        player(4, 412),
      ],
    } as unknown as Parameters<typeof applySession>[0];

    applySession(session);
    const s = useDraftStore.getState();
    expect(s.ally[0].championKey).toBe("64"); // user's pick
    expect(s.enemy[0].championKey).toBe("266");
  });

  it("missing theirTeam (mid-transition frame) doesn't crash, just leaves enemy slots", () => {
    const partial = {
      localPlayerCellId: 0,
      myTeam: [player(0, 266)],
    } as unknown as Parameters<typeof applySession>[0];

    expect(() => applySession(partial)).not.toThrow();
    const s = useDraftStore.getState();
    expect(s.ally[0].championKey).toBe("266");
  });

  it("bans with missing arrays inside (partial bans object) survives", () => {
    const session = {
      localPlayerCellId: 0,
      myTeam: [player(0, 266)],
      theirTeam: [],
      bans: { myTeamBans: undefined, theirTeamBans: undefined },
    } as unknown as Parameters<typeof applySession>[0];
    expect(() => applySession(session)).not.toThrow();
    expect(useDraftStore.getState().ally[0].championKey).toBe("266");
  });

  it("intent fallback fires when championId is 0 but pickIntent is set", () => {
    // Blind pick / ARAM hover before lock: championId=0, intent has the
    // hover champion. We want to see that hover so users can prep counters.
    const session = {
      localPlayerCellId: 0,
      myTeam: [player(0, 0, { championPickIntent: 64 })],
      theirTeam: [],
    } as unknown as Parameters<typeof applySession>[0];
    applySession(session);
    expect(useDraftStore.getState().ally[0].championKey).toBe("64");
  });

  it("normal SR session with bans still works after refactor", () => {
    const sr = {
      localPlayerCellId: 0,
      myTeam: [player(0, 266)],
      theirTeam: [player(5, 23)],
      bans: { myTeamBans: [1, 2], theirTeamBans: [3, 4] },
    } as unknown as Parameters<typeof applySession>[0];
    applySession(sr);
    const s = useDraftStore.getState();
    expect(s.ally[0].championKey).toBe("266");
    expect(s.enemy[0].championKey).toBe("23");
    expect(s.bans.ally[0]).toBe("1");
    expect(s.bans.enemy[1]).toBe("4");
  });

  it("BLIND PICK: myTeam fields stay 0 but actions[][] has the pick → still rendered", () => {
    // Regression for blind-pick bug — Riot's queue 430 leaves
    // myTeam[].championId AND championPickIntent at 0 while the pick
    // action holds the real champion. We must fall back to actions[][].
    const blind = {
      localPlayerCellId: 2,
      myTeam: [
        player(0, 0),
        player(1, 0),
        player(2, 0), // me, blind pick — myTeam fields all zero
        player(3, 0),
        player(4, 0),
      ],
      theirTeam: [player(5, 0), player(6, 0), player(7, 0), player(8, 0), player(9, 0)],
      actions: [
        // hovers + locks come on actorCellId
        [
          { type: "pick", actorCellId: 2, championId: 266, completed: false, id: 1 }, // me hover
          { type: "pick", actorCellId: 0, championId: 157, completed: true, id: 2 },  // ally locked
          { type: "pick", actorCellId: 5, championId: 64, completed: true, id: 3 },   // enemy locked
        ],
      ],
      bans: { myTeamBans: [], theirTeamBans: [] }, // explicit empty so the
      // post-pick preservation guard doesn't return early
    } as unknown as Parameters<typeof applySession>[0];

    applySession(blind);
    const s = useDraftStore.getState();
    expect(s.ally[2].championKey).toBe("266"); // me — from actions hover
    expect(s.ally[0].championKey).toBe("157"); // ally — from actions lock
    expect(s.enemy[0].championKey).toBe("64"); // enemy — from actions lock
  });

  it("ANONYMIZED champ select (2026 shape): obfuscated fields + red-side cells still resolve via actions", () => {
    // Live-log regression (2026-06-25): Riot's anonymized champ select ships
    // obfuscatedPuuid/obfuscatedSummonerId/playerAlias/nameVisibilityType,
    // leaves puuid empty and every myTeam/theirTeam championId at 0. The pick
    // truth only exists in actions[][]. Red side (cells 5-9), me at cell 9,
    // exactly as captured in the live session.
    setLocalPuuid("ME"); // real puuid cached, but session carries none → cellId fallback
    const anon = (cellId: number) =>
      player(cellId, 0, {
        puuid: "",
        obfuscatedPuuid: `obf-${cellId}`,
        obfuscatedSummonerId: 90000 + cellId,
        playerAlias: "",
        nameVisibilityType: "HIDDEN",
        gameName: "",
        internalName: "",
        isAutofilled: false,
        isHumanoid: true,
        pickMode: 0,
        pickTurn: 1,
        playerType: "PLAYER",
        selectedSkinId: 0,
        spell1Id: 4,
        spell2Id: 11,
        tagLine: "",
        team: 2,
        wardSkinId: -1,
      });
    const session = {
      localPlayerCellId: 9,
      myTeam: [anon(5), anon(6), anon(7), anon(8), anon(9)],
      theirTeam: [anon(0), anon(1), anon(2), anon(3), anon(4)],
      actions: [
        [
          { type: "pick", actorCellId: 9, championId: 72, completed: true, id: 10 }, // me — Skarner locked
          { type: "pick", actorCellId: 5, championId: 64, completed: true, id: 11 }, // ally — Lee Sin
          { type: "pick", actorCellId: 0, championId: 157, completed: false, id: 12 }, // enemy hover
        ],
      ],
      bans: { myTeamBans: [], theirTeamBans: [] },
      timer: { phase: "BAN_PICK", adjustedTimeLeftInPhase: 30000 },
    } as unknown as Parameters<typeof applySession>[0];

    applySession(session);
    const s = useDraftStore.getState();
    expect(s.ally[4].championKey).toBe("72"); // me (cell 9 = idx 4) — from actions
    expect(s.myChampionLocked).toBe("72"); // build panel path
    expect(s.ally[0].championKey).toBe("64"); // ally lock via actions
    expect(s.enemy[0].championKey).toBe("157"); // enemy hover via actions
  });

  // The [lcu-shape] dump is throttled to one per 10s on a module-level clock.
  // Each test that expects a dump jumps further ahead than any earlier one,
  // so the result does not depend on test order.
  let fakeNow = Date.now();
  const pastDumpThrottle = () => (fakeNow += 1e9);

  it("[lcu-shape] dump keeps the pick actions after a full ban phase (compact tokens)", () => {
    // Live log 2026-10-27: the raw JSON dump was sliced inside the 10 bans,
    // so the pick actions — where the unresolved champ should be — never
    // reached the disk log.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const now = vi.spyOn(Date, "now").mockReturnValue(pastDumpThrottle());
    const bans = Array.from({ length: 10 }, (_, i) => ({
      type: "ban", actorCellId: i, championId: 100 + i, completed: true,
      isAllyAction: i < 5, isInProgress: false, id: i, duration: 0, pickTurn: 0,
    }));
    applySession({
      localPlayerCellId: 3,
      myTeam: [player(0, 777), player(1, 0), player(2, 0), player(3, 0), player(4, 0)],
      theirTeam: [],
      actions: [
        bans,
        [{ type: "pick", actorCellId: -1, championId: 59, completed: false, isAllyAction: false, isInProgress: true, id: 100 }],
      ],
      bans: { myTeamBans: [], theirTeamBans: [] },
      timer: { phase: "BAN_PICK", adjustedTimeLeftInPhase: 30000 },
    } as unknown as Parameters<typeof applySession>[0]);

    const dump = warn.mock.calls.find((c) => String(c[0]).startsWith("[lcu-shape]"));
    expect(dump?.[1]).toContain("0:ban:0:100+A");
    expect(dump?.[1]).toContain("100:pick:-1:59*");
    warn.mockRestore();
    now.mockRestore();
  });

  // 29/10 live logs: every dump was the normal pre-hover state (my pick
  // action pending with champ 0), never a parse gap. Only dump real gaps.
  it.each([
    ["pending (not my turn yet)", { completed: false, isInProgress: false }, false],
    ["in progress, not hovered yet", { completed: false, isInProgress: true }, false],
    ["completed with no champion", { completed: true, isInProgress: false }, true],
  ])("[lcu-shape] dump decision when my pick action is %s", (_n, flags, expected) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const now = vi.spyOn(Date, "now").mockReturnValue(pastDumpThrottle());
    applySession({
      localPlayerCellId: 9,
      myTeam: [player(5, 0), player(6, 0), player(7, 0), player(8, 0), player(9, 0)],
      theirTeam: [],
      actions: [
        [
          { type: "pick", actorCellId: 0, championId: 39, completed: true, isAllyAction: false, isInProgress: false, id: 10 },
          { type: "pick", actorCellId: 9, championId: 0, isAllyAction: true, id: 19, ...flags },
        ],
      ],
      bans: { myTeamBans: [], theirTeamBans: [] },
      timer: { phase: "BAN_PICK", adjustedTimeLeftInPhase: 30000 },
    } as unknown as Parameters<typeof applySession>[0]);
    const dumped = warn.mock.calls.some((c) => String(c[0]).startsWith("[lcu-shape]"));
    expect(dumped).toBe(expected);
    warn.mockRestore();
    now.mockRestore();
  });

  it("logs whether leaving champ select kept or reset the board", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    applySession({
      localPlayerCellId: 0,
      myTeam: [player(0, 72)],
      theirTeam: [],
      actions: [],
      bans: { myTeamBans: [], theirTeamBans: [] },
      timer: { phase: "FINALIZATION", adjustedTimeLeftInPhase: 5000 },
    } as unknown as Parameters<typeof applySession>[0]);
    applySession(null);
    expect(info).toHaveBeenCalledWith(
      "[lcuSync] left champ select — last phase FINALIZATION → board kept"
    );
    info.mockRestore();
  });

  it("BLIND PICK: locked over hover when both present for same cell", () => {
    const blind = {
      localPlayerCellId: 0,
      myTeam: [player(0, 0)],
      theirTeam: [],
      actions: [
        [
          { type: "pick", actorCellId: 0, championId: 266, completed: false, id: 1 }, // hover
          { type: "pick", actorCellId: 0, championId: 157, completed: true, id: 2 },  // locked
        ],
      ],
      bans: { myTeamBans: [], theirTeamBans: [] },
    } as unknown as Parameters<typeof applySession>[0];

    applySession(blind);
    expect(useDraftStore.getState().ally[0].championKey).toBe("157");
  });

  it("live bans render from ban actions while s.bans arrays stay empty (mid-draft)", () => {
    // Live-log pin (2026-07-16 game): s.bans.myTeamBans/theirTeamBans stayed
    // [] through FINALIZATION (diag `b0+0`) while actions carried all 10 bans
    // (`ab10`). The board must render bans from the actions fallback.
    const frame = {
      localPlayerCellId: 0,
      myTeam: [player(0, 266)],
      theirTeam: [player(5, 23)],
      bans: { myTeamBans: [], theirTeamBans: [] },
      actions: [
        [
          { type: "ban", actorCellId: 0, championId: 11, completed: true, id: 1, isAllyAction: true },
          { type: "ban", actorCellId: 1, championId: 22, completed: true, id: 2, isAllyAction: true },
          { type: "ban", actorCellId: 5, championId: 33, completed: true, id: 3, isAllyAction: false },
          // hovered (not yet locked) enemy ban must render too
          { type: "ban", actorCellId: 6, championId: 44, completed: false, id: 4, isAllyAction: false },
        ],
      ],
    } as unknown as Parameters<typeof applySession>[0];
    applySession(frame);
    const s = useDraftStore.getState();
    expect(s.bans.ally[0]).toBe("11");
    expect(s.bans.ally[1]).toBe("22");
    expect(s.bans.enemy[0]).toBe("33");
    expect(s.bans.enemy[1]).toBe("44"); // hover included
  });

  it("transition frame (no bans field, no actions) preserves previously-set bans", () => {
    // Regression for surrender-vote / post-pick frame: LCU sometimes
    // pushes a frame with neither s.bans nor s.actions while the user
    // is still in champ select. Naively iterating 5 slots and writing
    // null would nuke bans the user can still see in the client.
    //
    // First frame: real ban data lands.
    const realFrame = {
      localPlayerCellId: 0,
      myTeam: [player(0, 266)],
      theirTeam: [player(5, 23)],
      bans: { myTeamBans: [1, 2, 3, 4, 5], theirTeamBans: [6, 7, 8, 9, 10] },
    } as unknown as Parameters<typeof applySession>[0];
    applySession(realFrame);
    expect(useDraftStore.getState().bans.ally[0]).toBe("1");

    // Second frame: transition — bans field gone, actions[] empty.
    // Without the preservation guard the store would clear all 5 bans.
    const transitionFrame = {
      localPlayerCellId: 0,
      myTeam: [player(0, 266)],
      theirTeam: [player(5, 23)],
      // bans + actions intentionally absent
    } as unknown as Parameters<typeof applySession>[0];
    applySession(transitionFrame);
    const after = useDraftStore.getState();
    expect(after.bans.ally[0]).toBe("1"); // preserved
    expect(after.bans.enemy[4]).toBe("10"); // preserved
  });
});
