// Regression: the my-turn OS notification was hardcoded Spanish while the
// voice line next to it followed the UI locale ("Your turn to ban" spoken,
// "Tu turno de banear" shown).

import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";

const nativeNotify = vi.fn();
vi.mock("../services/nativeNotify", () => ({
  nativeNotify: (...args: unknown[]) => nativeNotify(...args),
}));

import { __testOnly_applySession as applySession } from "./lcuSync";
import { useDraftStore } from "./draftStore";
import { i18n } from "../i18n";
import enBundle from "../i18n/locales/en.json";

type Session = Parameters<typeof applySession>[0];

const turnSession = (type: "ban" | "pick"): Session =>
  ({
    localPlayerCellId: 0,
    myTeam: [
      { cellId: 0, championId: 0, championPickIntent: 0, assignedPosition: "", summonerId: 1 },
    ],
    theirTeam: [],
    bans: { myTeamBans: [], theirTeamBans: [] },
    actions: [[{ id: 7, actorCellId: 0, championId: 0, completed: false, isInProgress: true, type }]],
    timer: { phase: "BAN_PICK", adjustedTimeLeftInPhase: 30000 },
  }) as unknown as Session;

describe("lcuSync — my-turn notification language", () => {
  beforeEach(async () => {
    applySession(null); // resets the once-per-action dedup
    useDraftStore.getState().reset();
    nativeNotify.mockReset();
    i18n.addResourceBundle("en", "translation", enBundle, true, true);
    await i18n.changeLanguage("en");
  });

  afterAll(async () => {
    await i18n.changeLanguage("es");
  });

  it.each([
    ["ban", "voice.banTurn", "notify.banTurnBody"],
    ["pick", "voice.pickTurn", "notify.pickTurnBody"],
  ] as const)("%s turn uses the UI locale", (type, titleKey, bodyKey) => {
    applySession(turnSession(type));
    expect(nativeNotify).toHaveBeenCalledTimes(1);
    const arg = nativeNotify.mock.calls[0][0] as { title: string; body: string };
    expect(arg.title).toBe(i18n.t(titleKey, { lng: "en" }));
    expect(arg.title).not.toBe(i18n.t(titleKey, { lng: "es" }));
    expect(arg.body).toBe(i18n.t(bodyKey));
  });
});

describe("lcuSync — my-turn alert only on the turn in progress", () => {
  beforeEach(() => {
    applySession(null);
    useDraftStore.getState().reset();
    nativeNotify.mockReset();
  });

  // Ranked 5s draft (real shape, 30/11): every turn is listed from the start.
  // I am cell 1: ban in group 3, pick in group 11.
  const act = (id: number, actorCellId: number, type: string, inProgress: boolean) => ({
    id,
    actorCellId,
    championId: 0,
    completed: false,
    isInProgress: inProgress,
    isAllyAction: actorCellId < 5,
    type,
  });
  const draft = (current: number): Session =>
    ({
      localPlayerCellId: 1,
      myTeam: [{ cellId: 1, championId: 0, championPickIntent: 0, assignedPosition: "jungle", summonerId: 1 }],
      theirTeam: [],
      bans: { myTeamBans: [], theirTeamBans: [] },
      actions: [
        [act(1, 0, "ban", current === 1)],
        [act(2, 5, "ban", current === 2)],
        [act(3, 1, "ban", current === 3)],
        [act(11, 1, "pick", current === 11)],
      ],
      timer: { phase: "BAN_PICK", adjustedTimeLeftInPhase: 30000 },
    }) as unknown as Session;

  it("stays quiet while someone else bans, then alerts once on each of my turns", () => {
    applySession(draft(1));
    applySession(draft(2));
    expect(nativeNotify).not.toHaveBeenCalled();
    applySession(draft(3));
    expect(nativeNotify).toHaveBeenCalledTimes(1);
    expect((nativeNotify.mock.calls[0][0] as { title: string }).title).toBe(i18n.t("voice.banTurn"));
    applySession(draft(11));
    expect(nativeNotify).toHaveBeenCalledTimes(2);
    expect((nativeNotify.mock.calls[1][0] as { title: string }).title).toBe(i18n.t("voice.pickTurn"));
  });
});
