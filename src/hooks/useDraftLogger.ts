// Records a draft snapshot the moment you lock in your champion, capturing
// the ally/enemy/ban state + the engine's suggestion + whether your pick
// was one of the suggestions shown (followedAdvice). personalDataSync later links it to the match
// outcome (see draftsRepo) so we can measure whether following the advice
// correlates with winning.

import { useEffect, useRef } from "react";
import { followedAdvice, saveDraft, updateDraftPick } from "../services/draftsRepo";

interface Args {
  /** Local player's locked champion key (null until lock-in). */
  myChampionLocked: string | null;
  allyKeys: string[];
  enemyKeys: string[];
  bannedKeys: string[];
  /** Top suggestion keys at lock time (suggestedKeys[0] = the #1 pick). */
  suggestedKeys: string[];
  /** Team mode card on screen (5 premades on the Rift). */
  teamMode: boolean;
  /** Team style shown by the card, null when team mode is off. */
  teamStyle: string | null;
  /** Client is in champ select. The board keeps the locked champion in game,
   *  so a remount there (crash retry, app restart) must not log a new draft. */
  inChampSelect: boolean;
}

// A trade happens in the same champ select, seconds after the lock. Past this
// the store missed a reset (dodge, new lobby) and the new lock is a new draft.
const TRADE_WINDOW_MS = 5 * 60 * 1000;

interface Logged {
  champ: string;
  tsMs: number;
  /** Suggestions at your pick turn — kept through a trade. */
  suggested: string[];
  id: Promise<number>;
}

export function useDraftLogger({
  myChampionLocked,
  allyKeys,
  enemyKeys,
  bannedKeys,
  suggestedKeys,
  teamMode,
  teamStyle,
  inChampSelect,
}: Args): void {
  // One row per champ select. Reset when we leave champ select (locked null)
  // so the next game logs fresh.
  const logged = useRef<Logged | null>(null);

  useEffect(() => {
    if (!myChampionLocked) {
      logged.current = null;
      return;
    }
    if (!inChampSelect) return;
    const prev = logged.current;
    if (prev?.champ === myChampionLocked) return;
    const now = Date.now();

    // Locking a champion for a teammate and trading it (premades do this)
    // changes the lock mid-select: update that row, never add a second one.
    if (prev && now - prev.tsMs < TRADE_WINDOW_MS) {
      prev.champ = myChampionLocked;
      const followed = followedAdvice(myChampionLocked, prev.suggested);
      void prev.id
        .then((id) => updateDraftPick(id, myChampionLocked, allyKeys, followed))
        .catch(() => {});
      return;
    }

    // suggestedKeys ranks the player's own hover/lock too: suggest() drops the
    // local champion from the allies, so the live list is the one to compare.
    // Empty right after the app opens on a locked champion: wait for them, a
    // draft without advice can't say whether the advice was followed.
    if (suggestedKeys.length === 0) return;
    const id = saveDraft({
      tsMs: now,
      allyKeys,
      enemyKeys,
      bannedKeys,
      pickedKey: myChampionLocked,
      suggestedKeys,
      followedSuggestion: followedAdvice(myChampionLocked, suggestedKeys),
      teamMode,
      teamStyle: teamMode ? teamStyle : null,
    }).catch(() => 0);
    logged.current = { champ: myChampionLocked, tsMs: now, suggested: suggestedKeys, id };
  }, [myChampionLocked, allyKeys, enemyKeys, bannedKeys, suggestedKeys, teamMode, teamStyle, inChampSelect]);
}
