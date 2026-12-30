// Draft-outcome tracking. Records every champ select you complete (your
// picks/bans + the suggestion the engine gave + whether you followed it) and
// links it to the match that resulted, so we can answer the question that
// validates the whole product: "does following the suggestion correlate with
// winning?"
//
// The `drafts` table shipped in migration 001 but was never wired — this is
// the repo half. Writes come from useDraftLogger (on lock-in, then the game it
// ended in); the match link is worked out by linkDrafts after each sync.

import { REMAKE_SEC } from "../engine/remake";
import { getDb, isTauri } from "../db/client";
import { isClientAccount } from "./clientAccount";
import { getCurrentSummoner } from "./lcuService";
import { gameSql, lcuTwinSql, regionSql } from "./matchRepo";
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
 *  the new row id, or 0 outside Tauri. With `gameId` (its game, known since
 *  champ select) it has one row only: the app closed and opened again halfway
 *  gets the one it had, with the champion of now. */
export async function saveDraft(
  d: Omit<DraftRecord, "id" | "matchId"> & { gameId?: number }
): Promise<number> {
  if (!isTauri()) return 0;
  const { gameId } = d;
  const db = await getDb();
  const saved = await loadSettings().catch(() => null);
  // Someone else just logged in and the app hasn't followed yet: not this
  // account's, and whose it is comes out with its game.
  const me = saved?.puuid && saved.riotIdName ? await getCurrentSummoner().catch(() => null) : null;
  const cfg = me?.gameName && !isClientAccount(saved, me) ? null : saved;
  // One saved before the app followed the player is of nobody yet. Numbers
  // repeat across regions: only one of this same champ select is this draft.
  const near = `account IS NULL AND ts_ms BETWEEN $1 - ${MAX_WAIT_MS} AND $1 + ${MAX_WAIT_MS}`;
  const mine = `game_id = $12 AND ((${near}) OR (account IS $10 AND account IS NOT NULL AND region IS $11))`;
  const r = await db.execute(
    `INSERT INTO drafts
       (ts_ms, ally_keys, enemy_keys, banned_keys, picked_key, suggested_keys, followed_suggestion, team_mode, team_style, account, region, match_id${gameId ? ", game_id" : ""})
     ${
       gameId
         ? `SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NULL,$12 WHERE NOT EXISTS (SELECT 1 FROM drafts WHERE ${mine})`
         : "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NULL)"
     }`,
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
      cfg?.puuid || null,
      cfg?.puuid ? cfg.region?.toUpperCase() ?? null : null,
      ...(gameId ? [gameId] : []),
    ]
  );
  if (gameId && r.rowsAffected === 0) {
    const [had] = await db.select<Array<{ id: number; picked_key: string; suggested_keys: string }>>(
      `SELECT id, picked_key, suggested_keys FROM drafts WHERE game_id = $2 AND ((${near}) OR (account IS $3 AND account IS NOT NULL AND region IS $4)) ORDER BY id DESC LIMIT 1`,
      [d.tsMs, gameId, cfg?.puuid || null, cfg?.puuid ? cfg.region?.toUpperCase() ?? null : null]
    );
    if (d.pickedKey && had.picked_key !== d.pickedKey)
      await updateDraftPick(had.id, d.pickedKey, d.allyKeys, followedAdvice(d.pickedKey, had.suggested_keys.split(",")));
    return had.id;
  }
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

/** Which game the champ select ended in; 0 = none (dodge). */
export async function setDraftGame(id: number, gameId: number): Promise<void> {
  if (!isTauri() || !id) return;
  const db = await getDb();
  await db.execute("UPDATE drafts SET game_id = $1 WHERE id = $2", [gameId, id]);
}

/** `match_row` of a draft that may be the one of the next game or not: linkDrafts
 * must not decide by the time what the app could not tell. No game has id 0. */
const DOUBTFUL = 0;

export async function setDraftDoubt(id: number, doubt: boolean): Promise<void> {
  if (!isTauri() || !id) return;
  const db = await getDb();
  await db.execute(
    doubt
      ? `UPDATE drafts SET match_row = ${DOUBTFUL} WHERE id = $1 AND game_id IS NULL AND match_id IS NULL`
      : `UPDATE drafts SET match_row = NULL WHERE id = $1 AND match_row = ${DOUBTFUL}`,
    [id]
  );
}

// Lock-in to game start: 8.1 min at most in the 69 real linked drafts (12/2026).
const MAX_WAIT_MS = 15 * 60 * 1000;
/** For games that can't be timed or whose account or region isn't known. */
const LONG_WAIT_MS = 2 * 60 * 60 * 1000;
/** The PC clock and Riot's may differ a little. */
const CLOCK_SLACK_MS = 60 * 1000;

/**
 * Gives every stored game its one draft, and every other draft no result.
 * Worked out from all the rows each time, not match by match as they arrive:
 * the same game comes twice (client, then Riot), and the second time used to
 * take the dodge before it. Idempotent; never deletes a draft.
 *
 * A game is its number, its region and the account that played it: numbers
 * repeat across regions, and two accounts of this PC can share a game. A draft
 * never goes with a game that contradicts what it knows of the three; when that
 * leaves more than one possible game, or two possible accounts, it gets none.
 *
 * A draft that knows its game (game_id) only goes with that one. The rest
 * (older versions, app closed at the start) go by champion, account and time:
 * the last lock before the start, and the first game after the lock. One marked
 * by setDraftDoubt gets none. A draft of nobody known that fits games of two
 * accounts is marked the same way: with one history deleted, the other account
 * would take it. So is one that an older version linked to an account's game
 * and that no longer goes with any game of that account, or to a game of nobody
 * known that another draft takes or that it no longer fits. While it does fit,
 * it keeps that game even if one of another account fits too: once the game has
 * its owner, the link is what tells whose the draft is.
 */
export async function linkDrafts(): Promise<void> {
  if (!isTauri()) return;
  const db = await getDb();
  const agrees = (d: string) =>
    `(${d}.region IS NULL OR g.region IS NULL OR ${d}.region = g.region)`;
  // Unknown duration (0): the start can't be told, so up to 2 h before the end.
  await db.execute(
    `WITH g AS MATERIALIZED (
       SELECT m.id, m.match_id, m.account, m.duration_sec, CAST(m.champion_id AS TEXT) AS champion,
              ${gameSql("m")} AS game, ${regionSql("m")} AS region,
              m.end_ts_ms - m.duration_sec * 1000 AS start
       FROM matches m WHERE NOT ${lcuTwinSql("m")}
     ), fits AS (
       SELECT d.id AS draft_id, d.ts_ms, g.id AS row_id, g.match_id AS found, g.account,
              ROW_NUMBER() OVER (PARTITION BY d.id ORDER BY g.start, g.id) AS nth,
              MIN(ifnull(g.account, '')) OVER (PARTITION BY d.id) = MAX(ifnull(g.account, '')) OVER (PARTITION BY d.id)
                AND (d.game_id IS NULL OR COUNT(*) OVER (PARTITION BY d.id) = 1) AS clear,
              d.account IS NULL AND d.game_id IS NULL
                AND MIN(g.account) OVER (PARTITION BY d.id) <> MAX(g.account) OVER (PARTITION BY d.id) AS doubt
       FROM drafts d JOIN g ON d.picked_key = g.champion
         AND (d.account IS NULL OR d.account = g.account) AND ${agrees("d")}
       WHERE d.match_row IS NOT ${DOUBTFUL} AND CASE WHEN d.game_id IS NOT NULL
           THEN d.game_id = g.game
             AND ((d.account = g.account AND d.region = g.region) OR d.ts_ms BETWEEN g.start - $3 AND g.start + $1)
           ELSE d.ts_ms BETWEEN g.start - CASE WHEN g.duration_sec > 0 THEN $2 ELSE $3 END AND g.start + $1
             AND NOT EXISTS (SELECT 1 FROM drafts k WHERE k.game_id = g.game AND ${agrees("k")}
                             AND (k.account IS NULL OR g.account IS NULL OR k.account = g.account))
         END
     ), best AS (
       SELECT draft_id, row_id, found, account, ROW_NUMBER() OVER (PARTITION BY row_id ORDER BY ts_ms DESC, draft_id DESC) AS nth
       FROM fits WHERE nth = 1 AND clear
     ), doubts AS (
       SELECT draft_id FROM fits WHERE doubt
       UNION SELECT d.id FROM drafts d
         JOIN matches o ON o.id = d.match_row
           OR (o.match_id = d.match_id AND NOT EXISTS (SELECT 1 FROM matches k WHERE k.id = d.match_row))
         LEFT JOIN best b ON b.draft_id = d.id AND b.nth = 1
       WHERE d.account IS NULL AND d.game_id IS NULL AND o.account IS NOT NULL AND o.account IS NOT b.account
       UNION SELECT d.id FROM drafts d
         JOIN g o ON o.id = d.match_row AND o.account IS NULL
         LEFT JOIN best b ON b.draft_id = d.id AND b.nth = 1
         LEFT JOIN g n ON n.id = b.row_id
       WHERE d.account IS NULL AND d.game_id IS NULL AND (n.id IS NULL OR (n.account IS NOT NULL AND NOT (n.game = o.game AND (o.region IS NULL OR n.region = o.region))))
         AND (o.id IN (SELECT row_id FROM best WHERE nth = 1) OR NOT EXISTS (SELECT 1 FROM fits f WHERE f.draft_id = d.id AND f.row_id = o.id))
     )
     UPDATE drafts SET match_id = r.found, match_row = r.row_id
     FROM (SELECT d.id, b.found, CASE WHEN d.id IN (SELECT draft_id FROM doubts) THEN ${DOUBTFUL} ELSE b.row_id END AS row_id
           FROM drafts d LEFT JOIN best b ON b.draft_id = d.id AND b.nth = 1 AND d.id NOT IN (SELECT draft_id FROM doubts)
           WHERE d.id IN (SELECT draft_id FROM doubts) OR d.game_id IS NOT NULL
             OR NOT EXISTS (SELECT 1 FROM fits f WHERE f.draft_id = d.id AND f.row_id = d.match_row AND f.account IS NULL AND NOT f.clear)) r
     WHERE drafts.id = r.id AND drafts.match_row IS NOT ${DOUBTFUL} AND (drafts.match_id IS NOT r.found OR drafts.match_row IS NOT r.row_id)`,
    [CLOCK_SLACK_MS, MAX_WAIT_MS, LONG_WAIT_MS]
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
  await linkDrafts().catch(() => {});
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
     JOIN matches m ON m.id = d.match_row${mine}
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
