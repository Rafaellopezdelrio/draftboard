// Draft-outcome tracking. Records every champ select you complete (your
// picks/bans + the suggestion the engine gave + whether you followed it) and
// links it to the match that resulted, so we can answer the question that
// validates the whole product: "does following the suggestion correlate with
// winning?"
//
// The `drafts` table shipped in migration 001 but was never wired — this is
// the repo half. Writes come from useDraftLogger (on lock-in); the match link
// is set by personalDataSync after a match syncs.

import { REMAKE_SEC } from "../engine/remake";
import { getDb, isTauri } from "../db/client";
import { loadSettings } from "./settingsRepo";

export interface DraftRecord {
  id?: number;
  tsMs: number;
  allyKeys: string[];
  enemyKeys: string[];
  bannedKeys: string[];
  pickedKey: string | null;
  suggestedKeys: string[];
  followedSuggestion: boolean;
  /** Team mode card on screen at lock-in (5 premades on the Rift). */
  teamMode: boolean;
  /** Team style the card showed, null when team mode was off. */
  teamStyle: string | null;
  matchId: string | null;
}

/** Persist a completed draft (match_id starts NULL — linked later). Returns
 *  the new row id, or 0 outside Tauri. */
export async function saveDraft(
  d: Omit<DraftRecord, "id" | "matchId">
): Promise<number> {
  if (!isTauri()) return 0;
  const db = await getDb();
  const r = await db.execute(
    `INSERT INTO drafts
       (ts_ms, ally_keys, enemy_keys, banned_keys, picked_key, suggested_keys, followed_suggestion, team_mode, team_style, match_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NULL)`,
    [
      d.tsMs,
      d.allyKeys.join(","),
      d.enemyKeys.join(","),
      d.bannedKeys.join(","),
      d.pickedKey,
      d.suggestedKeys.join(","),
      d.followedSuggestion ? 1 : 0,
      d.teamMode ? 1 : 0,
      d.teamStyle,
    ]
  );
  return Number(r.lastInsertId ?? 0);
}

/** A champion trade in the same champ select: the row keeps its suggestions
 *  (what you saw at your pick turn) and takes the champion you now play. */
export async function updateDraftPick(
  id: number,
  pickedKey: string,
  allyKeys: string[],
  followedSuggestion: boolean
): Promise<void> {
  if (!isTauri() || !id) return;
  const db = await getDb();
  await db.execute(
    `UPDATE drafts SET picked_key = $1, ally_keys = $2, followed_suggestion = $3
     WHERE id = $4 AND match_id IS NULL`,
    [pickedKey, allyKeys.join(","), followedSuggestion ? 1 : 0, id]
  );
}

/**
 * Link the most recent UNLINKED draft to a freshly-synced match. We match on
 * the champion played + a 2h window ending at the match's end timestamp (the
 * draft happens ~20-40min before the game ends). Conservative: only one draft
 * is linked per match, the newest qualifying one.
 */
export async function linkDraftToMatch(
  matchId: string,
  championId: number,
  matchEndTsMs: number
): Promise<void> {
  if (!isTauri()) return;
  const db = await getDb();
  const windowMs = 2 * 60 * 60 * 1000;
  await db.execute(
    `UPDATE drafts SET match_id = $1
     WHERE id = (
       SELECT id FROM drafts
       WHERE match_id IS NULL
         AND picked_key = $2
         AND ts_ms <= $3 AND ts_ms >= $4
       ORDER BY ts_ms DESC
       LIMIT 1
     )`,
    [matchId, String(championId), matchEndTsMs, matchEndTsMs - windowMs]
  );
}

export interface AdviceStats {
  followedGames: number;
  followedWins: number;
  notFollowedGames: number;
  notFollowedWins: number;
}

/** Picks the Selection tab shows under "what to pick". */
export const SHOWN_PICKS = 3;

/** You followed the advice when you locked one of the picks the app showed,
 *  not only the #1: counting only #1 put 21 of Rafael's 22 drafts under "you
 *  didn't follow it" (08/12). */
export function followedAdvice(pickedKey: string, suggestedKeys: string[]): boolean {
  return suggestedKeys.slice(0, SHOWN_PICKS).includes(pickedKey);
}

/** Fold the grouped (followed, win, n) rows into AdviceStats. Pure + exported
 *  for tests — this is the aggregation the adherence panel's numbers rest on. */
export function aggregateAdviceRows(
  rows: Array<{ followed: number; win: number; n: number }>
): AdviceStats {
  const s: AdviceStats = {
    followedGames: 0,
    followedWins: 0,
    notFollowedGames: 0,
    notFollowedWins: 0,
  };
  for (const r of rows) {
    if (r.followed === 1) {
      s.followedGames += r.n;
      if (r.win === 1) s.followedWins += r.n;
    } else {
      s.notFollowedGames += r.n;
      if (r.win === 1) s.notFollowedWins += r.n;
    }
  }
  return s;
}

/** Win rate when you followed the suggestions vs when you didn't, over the
 *  drafts that have been linked to a match outcome. "Followed" is worked out
 *  here from the stored lists (followedAdvice), so drafts saved when only
 *  the #1 counted are judged the same way. */
export async function draftAdviceStats(): Promise<AdviceStats> {
  const empty: AdviceStats = {
    followedGames: 0,
    followedWins: 0,
    notFollowedGames: 0,
    notFollowedWins: 0,
  };
  if (!isTauri()) return empty;
  const db = await getDb();
  // Only the current account's games (a smurf's drafts don't count for the main).
  const params: unknown[] = [];
  const account = (await loadSettings().catch(() => null))?.puuid || null;
  let mine = " WHERE m.account IS NULL";
  if (account) {
    params.push(account);
    mine = " WHERE m.account = $1";
  }
  const rows = await db.select<Array<{ picked: string; suggested: string; win: number }>>(
    `SELECT d.picked_key AS picked, d.suggested_keys AS suggested, m.win AS win
     FROM drafts d
     JOIN matches m ON d.match_id = m.match_id${mine}
       AND NOT (m.duration_sec > 0 AND m.duration_sec < ${REMAKE_SEC})`,
    params
  );
  // A draft saved without suggestions (old builds logged one when the app
  // opened on a locked champion) had no advice to follow: leave it out.
  return aggregateAdviceRows(
    rows
      .map((r) => ({ ...r, keys: (r.suggested ?? "").split(",").filter(Boolean) }))
      .filter((r) => r.keys.length > 0)
      .map((r) => ({ followed: followedAdvice(r.picked, r.keys) ? 1 : 0, win: r.win, n: 1 }))
  );
}
