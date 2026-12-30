// Records a draft snapshot the moment you lock in your champion, capturing
// the ally/enemy/ban state + the engine's suggestion + whether your pick
// was one of the suggestions shown (followedAdvice). personalDataSync later links it to the match
// outcome (see draftsRepo) so we can measure whether following the advice
// correlates with winning.

import { useEffect, useRef } from "react";
import { followedAdvice, saveDraft, setDraftDoubt, setDraftGame, updateDraftPick } from "../services/draftsRepo";
import type { GamePhase } from "../state/inGameDetection";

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
  /** Drafts are only logged in ChampSelect: the board keeps the locked champion
   *  in game, so a remount there (crash retry, app restart) must not log one. */
  phase: GamePhase | null;
  gameId?: number;
}

// The client can send a frame without my pick and then the pick again. Saying
// for longer that I have none means that pick is gone: a dodge, then the queue
// and the bans.
const LOCK_GAP_MS = 30 * 1000;

interface Board {
  champ: string;
  /** Its game as the client numbers it, 0 while not known. */
  game: number;
  bans: string[];
  enemies: string[];
}

interface Logged extends Board {
  /** Since it was last certain which draft this is: champ select was seen to
   *  end, the lock went missing, the client stopped answering. */
  over?: boolean;
  lost?: boolean;
  silent?: boolean;
  /** How long the client itself said that I have no pick, and since when. */
  noLockMs: number;
  noLockAt?: number;
  /** Saved as one whose game nobody can tell (setDraftDoubt). */
  doubt?: boolean;
  /** What the board still showed after its champ select. */
  shown?: string;
  /** Suggestions at your pick turn — kept through a trade. */
  suggested: string[];
  id: Promise<number>;
}

/** Without a game id: bans stay to the end of a draft, and a rival's pick too.
 *  null when there is too little to tell (rivals also change while hovering). */
function sameBoard(a: Board, b: Board): boolean | null {
  const within = (x: string[], y: string[]) => x.every((k) => y.includes(k));
  if (!a.bans.length || !b.bans.length) return null;
  if (!within(a.bans, b.bans) && !within(b.bans, a.bans)) return false;
  return within(a.enemies, b.enemies) || null;
}

/** All the bans of a draft: from there on they don't change. */
const ALL_BANS = 10;

/** Whether what is on the board now is the draft already saved. null: it can't
 *  be told. Time alone never says so. */
function sameDraft(last: Logged, now: Board): boolean | null {
  if (last.game && now.game) return last.game === now.game;
  if (last.over) return false;
  const sameChamp = last.champ === now.champ;
  const board = sameBoard(last, now);
  if (!last.lost && sameChamp) return board !== false || Math.min(last.bans.length, now.bans.length) < ALL_BANS;
  if (board === false || last.noLockMs >= LOCK_GAP_MS) return false;
  if (last.silent) return board;
  // The client answered all along: a trade, or a frame without my pick.
  return !last.lost || sameChamp;
}

export function useDraftLogger({
  myChampionLocked,
  allyKeys,
  enemyKeys,
  bannedKeys,
  suggestedKeys,
  teamMode,
  teamStyle,
  phase,
  gameId,
}: Args): void {
  const inChampSelect = phase === "ChampSelect";
  // One row per champ select: the last one saved, to tell whether the next lock
  // is still of it (sameDraft).
  const logged = useRef<Logged | null>(null);
  // Last draft saved, until we know which game it ended in (or that it didn't).
  const open = useRef<Promise<number> | null>(null);
  const prevPhase = useRef<GamePhase | null>(null);

  useEffect(() => {
    const prev = prevPhase.current;
    prevPhase.current = phase;
    const id = open.current;
    if (!id || !phase || phase === "ChampSelect") return;
    let game: number | null = null;
    if (phase === "GameStart" || phase === "InProgress" || phase === "Reconnect") {
      if (!gameId) return; // the id can arrive in a later poll
      // A draft with an id of its own never takes another game's.
      const last = logged.current;
      game = (last?.id === id && last.game) || gameId;
    } else if (prev === "ChampSelect") {
      game = 0; // straight back to the lobby or the queue: someone dodged
    }
    open.current = null;
    if (game !== null) void id.then((row) => setDraftGame(row, game)).catch(() => {});
  }, [phase, gameId]);

  useEffect(() => {
    const last = logged.current;
    const now = Date.now();
    if (last) {
      if (!phase) last.silent = true;
      else if (!inChampSelect) last.over = true;
      if (last.noLockAt !== undefined) last.noLockMs += now - last.noLockAt;
      last.noLockAt = inChampSelect && !myChampionLocked ? now : undefined;
    }
    const look = [allyKeys, enemyKeys, bannedKeys].join("|");
    if (!myChampionLocked) {
      if (last) last.lost = true;
      return;
    }
    if (!inChampSelect) {
      if (last) last.shown = look;
      return;
    }
    const board: Board = { champ: myChampionLocked, game: gameId ?? 0, bans: bannedKeys, enemies: enemyKeys };
    if (last) {
      const same = sameDraft(last, board);
      const sameChamp = last.champ === myChampionLocked;
      // The board keeps the last game's lock until the next draft clears it, or
      // replaces it at once with the same champion: then something else changed.
      const next = last.game && board.game && look !== last.shown;
      if (!same && last.over && !last.lost && sameChamp && !next) return;
      if (same) {
        const { suggested, id } = last;
        logged.current = { ...board, game: last.game || board.game, noLockMs: 0, suggested, id };
        open.current = id;
        if (last.doubt) void id.then((row) => setDraftDoubt(row, false)).catch(() => {});
        if (sameChamp) return;
        // Locking a champion for a teammate and trading it (premades do this)
        // changes the lock mid-select: update that row, never add a second one.
        const followed = followedAdvice(myChampionLocked, suggested);
        void id.then((row) => updateDraftPick(row, myChampionLocked, allyKeys, followed)).catch(() => {});
        return;
      }
      // The coming game may not be this row's: no result by guessing. Only the
      // id it already had is certainly its own.
      if (last.game && open.current === last.id) void last.id.then((row) => setDraftGame(row, last.game)).catch(() => {});
      open.current = null;
      if (same === null && sameChamp) {
        // The board or the id may still tell. Until then, the import can't either.
        if (!last.game && !last.doubt) {
          last.doubt = true;
          void last.id.then((row) => setDraftDoubt(row, true)).catch(() => {});
        }
        return;
      }
      if (same === false && last.doubt) void last.id.then((row) => setDraftDoubt(row, false)).catch(() => {});
      logged.current = null;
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
      gameId: board.game,
    }).catch(() => 0);
    logged.current = { ...board, noLockMs: 0, suggested: suggestedKeys, id };
    open.current = id;
  }, [myChampionLocked, allyKeys, enemyKeys, bannedKeys, suggestedKeys, teamMode, teamStyle, inChampSelect, phase, gameId]);
}
