// Auto-open the post-game CoachView once the match is known to be over.
// Also fires the "Partida empezada" voice
// cue exactly once per game when the phase first hits InProgress.
//
// Extracted from App.tsx as part of the monolith-split effort. Keeps
// the shell file focused on layout instead of multi-phase state
// machines.

import { useEffect, useRef, useState } from "react";
import type { GamePhase } from "../state/inGameDetection";
import { voiceCoach } from "../services/voiceCoach";
import { i18n } from "../i18n";
import { syncPersonalData } from "../services/personalDataSync";
import { gameIdOf, recentMatches } from "../services/matchRepo";

const POST_GAME_DELAY_MS = 6000; // wait for Riot stats ingestion
/** personalDataSync's MATCHES_SYNCED_EVENT. */
const SYNCED = "draftboard:matches-synced";

const PLAYING = ["InProgress", "Reconnect"];
const END = ["PreEndOfGame", "EndOfGame", "WaitingForStats"];
// The client can't be here with a game to go back to.
const LOBBY = ["Lobby", "Matchmaking", "ReadyCheck"];

interface Args {
  /** Current LCU gameflow phase. */
  phase: GamePhase | null;
  gameId?: number;
  /** Changes with the account: its review is not for the next one. */
  account: number;
  /** The selection session can arrive before the next gameflow poll. */
  draftActive: boolean;
  /** User pref — auto-open CoachView after each match. */
  coachAfterMatch: boolean;
  /** Current open state of CoachView (avoid re-opening if already up). */
  showCoach: boolean;
  /** Setter to open CoachView. */
  setShowCoach: (open: boolean) => void;
}

/**
 * Post-game auto-coach + "Partida empezada" voice cue. Single source of
 * truth for the InProgress → end-of-game state machine — previously
 * inline in App.tsx with two interleaving refs.
 *
 * Flow:
 *   1. Playing or on an end screen: mark "we were in a match", fire the
 *      start cue once per game when first hitting InProgress.
 *   2. Known to be over + pref on + coach not already open → open it 6s
 *      later (lets Riot's stats ingestion + our match sync finish). Over
 *      means: an end screen was seen, the client is in a lobby, or it says
 *      "None" right after the game.
 *   3. Anything else (reconnecting, no answer, an unknown phase) proves
 *      nothing: wait. A client opened again mid-game also says "None"
 *      first, so after a gap that needs the game to be in the history: looked
 *      up again whenever a sync brings games.
 */
export function useAutoOpenCoach({
  phase,
  gameId,
  account,
  draftActive,
  coachAfterMatch,
  showCoach,
  setShowCoach,
}: Args) {
  const lastGame = useRef<number | null>(null);
  // undefined = manual review, null = automatic but no reliable game ID.
  const [reviewGameId, setReviewGameId] = useState<number | null>();
  useEffect(() => {
    if (!showCoach) setReviewGameId(undefined);
  }, [showCoach]);
  const wasInMatch = useRef(false);
  const sawEnd = useRef(false);
  const reviewed = useRef<number | null>(null);
  const gap = useRef(false);
  const lastAccount = useRef(account);
  const announcedGameStart = useRef(false);

  // Close the previous review once, without blocking a deliberate manual open.
  useEffect(() => {
    if (draftActive) setShowCoach(false);
  }, [draftActive, setShowCoach]);

  const atEnd = END.includes(phase ?? "");
  const inMatch = atEnd || PLAYING.includes(phase ?? "");
  const activeGameId = inMatch ? gameId : undefined;

  useEffect(() => {
    if (lastAccount.current !== account) {
      lastAccount.current = account;
      wasInMatch.current = false;
      reviewed.current = null;
    }
    if (inMatch) {
      if (!wasInMatch.current || (sawEnd.current && !atEnd)) {
        lastGame.current = null;
        sawEnd.current = false;
      }
      if (atEnd) sawEnd.current = true;
      gap.current = phase === "Reconnect";
      if (activeGameId && activeGameId > 0) lastGame.current = activeGameId;
      wasInMatch.current = true;
      if (phase === "InProgress" && !announcedGameStart.current) {
        announcedGameStart.current = true;
        voiceCoach.speak(i18n.t("voice.gameStarted"));
      }
      return;
    }

    const idle = phase === "None" || LOBBY.includes(phase ?? "");
    if (phase !== "ChampSelect" && !idle && !sawEnd.current) {
      gap.current = true;
      return;
    }

    const sure = sawEnd.current || phase !== "None" || !gap.current;
    // Out of match — reset start-announce so the next game speaks.
    if (sure) announcedGameStart.current = false;
    const finishedGame = lastGame.current;
    // The client can drop out and come back on the end screen: one review per game.
    if (finishedGame !== null && finishedGame === reviewed.current) wasInMatch.current = false;

    if (wasInMatch.current && coachAfterMatch && !showCoach && !draftActive) {
      let done = false; // opened, or no longer wanted
      const openOnce = () => {
        if (done) return;
        done = true;
        reviewed.current = finishedGame;
        setReviewGameId(finishedGame);
        setShowCoach(true);
      };
      const openIfSaved = async () => {
        const saved = await recentMatches(5).catch(() => []);
        if (saved.some((m) => gameIdOf(m.matchId) === String(finishedGame))) openOnce();
      };
      const t = setTimeout(async () => {
        // Pull the just-finished match into the local DB FIRST. Match sync
        // otherwise only runs on a periodic timer / app start, so without this
        // the coach would open on the PREVIOUS game — it analyses whatever is
        // newest in the DB, and the game you just played isn't there yet.
        // 6s gives Riot's match-v5 time to finalize; we await the sync so the
        // new match is present before CoachView reads recentMatches().
        // Failure is non-fatal — the coach still opens (degrades to old data).
        if (!sure) window.addEventListener(SYNCED, openIfSaved);
        await syncPersonalData().catch(() => {});
        if (sure) openOnce();
        else await openIfSaved();
      }, POST_GAME_DELAY_MS);
      // Still pending until it opens: the next phase cancels this wait and starts its own.
      return () => {
        done = true;
        clearTimeout(t);
        window.removeEventListener(SYNCED, openIfSaved);
      };
    }
    wasInMatch.current = false;
  }, [phase, inMatch, atEnd, activeGameId, account, draftActive, coachAfterMatch, showCoach, setShowCoach]);
  return reviewGameId;
}
