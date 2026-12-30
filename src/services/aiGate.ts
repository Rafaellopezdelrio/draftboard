// No AI advice while a game is running (played or watched), nor while nobody can
// tell. Every AI request goes through requireAiGate (aiProvider.ts), which looks
// again each time; the screens follow useAiGate. The app's own advice (what to
// pick, buy or do) has its own way out, useAiGate(true): hidden, and its voice
// cut, whenever the AI is stopped by a game or a doubt, but back sooner when
// everybody agrees that the game is over. It is never off with the AI on.

import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./httpClient";
import { i18n } from "../i18n";
import { voiceCoach } from "./voiceCoach";

/** "game": one is running. "unknown": nobody can tell, so the AI waits too. */
export type AiGate = "open" | "game" | "unknown";

const BEFORE_OR_AFTER = [
  "None", "Lobby", "Matchmaking", "CheckedIntoTournament", "ReadyCheck", "ChampSelect",
  "WaitingForStats", "PreEndOfGame", "EndOfGame",
];
const PLAYING = ["GameStart", "InProgress", "Reconnect"];
const POLL_MS = 5000;
/** Only right before a game or once it is over, never with one running. */
const NO_GAME = ["ChampSelect", "PreEndOfGame", "EndOfGame"];
/** Client closed in the middle of a game: that game is over by then at the latest. */
const LONGEST_GAME_MS = 60 * 60_000;
/** Nobody on the game's port says so within a second; a game that hangs takes 4. */
const HANGS_MS = 3000;
/** The client can say anything for a moment (opened again in the middle of a
 * game, "None" before "Reconnect"), and one failed look at the game's port is
 * not its end: after any sign of a game, the calm has to last this long. */
const SETTLES_MS = 20_000;
/** For the app's own advice, what has to pass between two looks that agree. */
const AGREES_MS = 1000;

/** Measured with timers, not with the PC's clock, which can be changed. */
interface Wait { up: boolean; id: ReturnType<typeof setTimeout> }
function wait(ms: number, then?: () => void): Wait {
  const w: Wait = { up: false, id: setTimeout(() => { w.up = true; then?.(); }, ms) };
  return w;
}

let gate: AiGate = "unknown";
let adviceOpen = false;
/** There has been a sign of a game, or a doubt, since it was last safe. */
let wary = false;
/** Since the last reliable sign (the client's phase, the game's port or App). */
let longest: Wait | null = null;
/** What the client says, and for how long, with no sign of a game at all. */
let calm: (Wait & { phase: string }) | null = null;
/** Since everybody agreed that there is no game. */
let agreed: Wait | null = null;
/** What the client was saying with the game itself running (one being watched). */
let saidMeanwhile: string | null = null;
/** App itself sees a game: whoever says there is none contradicts it. */
let appPlaying = false;
/** Only with the screens following it (useAiGatePoll). */
let lookAgain: (() => void) | undefined;
let reads = 0;
let shown = 0;
const listeners = new Set<() => void>();

function publish(next: AiGate, read: number, advice = next === "open") {
  if (read < shown) return; // a newer look already answered
  shown = read;
  if (next === gate && advice === adviceOpen) return;
  if (adviceOpen && !advice) voiceCoach.silence();
  gate = next;
  adviceOpen = advice;
  listeners.forEach((l) => l());
}

function notCalm() {
  clearTimeout(calm?.id);
  calm = null;
}
function notAgreed() {
  clearTimeout(agreed?.id);
  agreed = null;
}
function gameSeen() {
  wary = true;
  clearTimeout(longest?.id);
  longest = wait(LONGEST_GAME_MS);
  notCalm();
  notAgreed();
}

/** The client's phase, "closed" when LoL is not open, null when it can't be told. */
async function clientPhase(): Promise<string | null> {
  try {
    const phase = await invoke<unknown>("lcu_get_json", { path: "/lol-gameflow/v1/gameflow-phase" });
    return typeof phase === "string" ? phase : null;
  } catch (e) {
    return /lockfile not found/.test(String(e)) ? "closed" : null;
  }
}

/** Is there a game on this PC? Anything but "nobody there" counts: also a game
 * still loading, one being watched or a replay (they look the same from here).
 * "maybe": nobody answered in time, a game that hangs or just a slow PC. */
async function gameAnswers(): Promise<"yes" | "maybe" | "no"> {
  const hangs = wait(HANGS_MS);
  try {
    await invoke("live_client_all_game_data");
    return "yes";
  } catch (e) {
    if (!/error sending request/.test(String(e))) return "yes";
    return hangs.up ? "maybe" : "no";
  } finally {
    clearTimeout(hangs.id);
  }
}

async function readAiGate(): Promise<AiGate> {
  const read = ++reads;
  let next: AiGate = "open";
  let advice = true;
  if (isTauri()) {
    const slow = wait(HANGS_MS);
    const [phase, game] = await Promise.all([clientPhase(), gameAnswers()]);
    clearTimeout(slow.id);
    const playing = phase !== null && PLAYING.includes(phase);
    const over = phase !== null && BEFORE_OR_AFTER.includes(phase);
    const sign = playing || game !== "no";
    // Also from a look that ends late: the game was there when it began.
    if (playing || game === "yes" || appPlaying) gameSeen();
    if (sign) {
      wary = true;
      notCalm();
      notAgreed();
    }
    // A newer look already answered: this one allows nothing.
    if (read < shown) {
      if (sign) publish(gate === "open" ? "unknown" : gate, shown, false);
      return sign ? "game" : gate;
    }
    if (game !== "no") saidMeanwhile = phase;
    if (sign || appPlaying || phase === null) notCalm();
    else if (calm?.phase !== phase) {
      notCalm();
      calm = Object.assign(wait(SETTLES_MS), { phase });
    }
    const clear = !sign && !appPlaying && !slow.up;
    const closed = phase === "closed" && (!longest || longest.up);
    next = sign ? "game" : clear && (over || closed) && (!wary || calm?.up) ? "open" : "unknown";
    // The app's own advice doesn't wait that long when nobody contradicts anybody:
    // a phase no game has, no game on this PC and none in App, seen twice.
    if (next === "open" || !clear || !NO_GAME.includes(phase ?? "") || phase === saidMeanwhile) notAgreed();
    else agreed ??= wait(AGREES_MS, lookAgain);
    advice = next === "open" || (clear && over && (adviceOpen || !!agreed?.up));
    if (next === "open") {
      wary = false;
      clearTimeout(longest?.id);
      longest = null;
      saidMeanwhile = null;
    }
  }
  publish(next, read, advice);
  return next;
}

export const aiGateKey = (g: AiGate) => (g === "game" ? "serviceErrors.aiGame" : "serviceErrors.aiUnknown");

export class AiGateError extends Error {}

/** Throws unless it is certain that no game is running right now. */
export async function requireAiGate(): Promise<void> {
  const now = await readAiGate();
  if (now !== "open") throw new AiGateError(i18n.t(aiGateKey(now)));
}

/** `advice`: for what the app itself advises, not the AI. */
export function useAiGate(advice = false): AiGate {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => (advice && adviceOpen ? "open" : gate)
  );
}

/** Mounted once, in App. Also runs with the window hidden: it has to see the
 * game begin. `account` changes with the player: nothing is known again.
 * `phase` and `live` are what App already knows: off at once, before the
 * in-game screen is painted, and then it looks for itself. While App sees a
 * game, no other answer opens it. */
export function useAiGatePoll(account: number, phase: string | null, live: boolean): void {
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      await readAiGate();
      if (!stop) timer = setTimeout(tick, POLL_MS);
    };
    lookAgain = () => void readAiGate();
    publish("unknown", ++reads);
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
      lookAgain = undefined;
      notAgreed();
    };
  }, [account]);
  useLayoutEffect(() => {
    const playing = phase !== null && PLAYING.includes(phase);
    appPlaying = playing || live;
    if (appPlaying) {
      gameSeen();
      publish("game", ++reads);
    }
    void readAiGate();
    return () => {
      if (appPlaying) gameSeen();
      appPlaying = false;
    };
  }, [phase, live]);
}
