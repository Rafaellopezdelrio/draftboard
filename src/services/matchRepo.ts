import { getDb, isTauri } from "../db/client";
import { forgetMatches, riotMatchId } from "./matchCache";
import { forgetLastMasteries } from "./lastMasteries";
import { choosePosition } from "./positionFix";
import type { MatchSummary } from "./riotApi";
import { loadSettings } from "./settingsRepo";
import { REMAKE_SEC } from "../engine/remake";

/**
 * Personal stats only read the games of the account the app is on (the one
 * saved in settings, which follows the account logged into the client), so a
 * smurf and the main never mix. Without a saved account: the games stored
 * without one. Appends the condition and its parameter.
 */
async function accountFilter(params: unknown[], column = "account"): Promise<string> {
  const account = (await loadSettings().catch(() => null))?.puuid || null;
  if (!account) return ` AND ${column} IS NULL`;
  params.push(account);
  return ` AND ${column} = $${params.length}`;
}

/** Deletes the current account's stored games and kept masteries (a full re-download follows);
 * other accounts' games are kept. */
export async function clearAllMatches(): Promise<void> {
  if (!isTauri()) return;
  const db = await getDb();
  const cfg = await loadSettings();
  const params = cfg?.puuid ? [cfg.puuid] : [];
  const where = params.length ? " WHERE account = $1" : " WHERE account IS NULL";
  const rows = await db.select<{ match_id: string }[]>("SELECT match_id FROM matches" + where, params);
  // The game was all that said whose these drafts are: without it, linkDrafts could give them to another account.
  if (cfg?.puuid)
    await db.execute(
      "UPDATE drafts SET account = $1 WHERE account IS NULL AND match_row IN (SELECT id FROM matches WHERE account = $1)",
      params
    );
  await db.execute("DELETE FROM matches" + where, params);
  if (cfg?.puuid) forgetLastMasteries(cfg.puuid);
  forgetMatches(rows.map(({ match_id }) => cfg?.region ? riotMatchId(cfg, match_id) : match_id));
}

/** Ids stored for this account. Per account: a game shared with another account
 * of this PC is stored once for each. */
export async function existingMatchIds(account: string | null): Promise<Set<string>> {
  return new Set((await storedMatchEnds(account)).keys());
}

/** End time of every game stored for this account, by match id. */
export async function storedMatchEnds(account: string | null): Promise<Map<string, number>> {
  if (!isTauri()) return new Map();
  const db = await getDb();
  const rows = await db.select<Array<{ match_id: string; end_ts_ms: number }>>(
    "SELECT match_id, end_ts_ms FROM matches WHERE account IS $1",
    [account]
  );
  return new Map(rows.map((r) => [r.match_id, Number(r.end_ts_ms)]));
}

/** Numeric game id shared by both id forms: "LCU_7412" and "EUW1_7412" → "7412". */
export function gameIdOf(matchId: string): string {
  return matchId.slice(matchId.lastIndexOf("_") + 1);
}

const isLcu = (m: string) => `${m}.match_id LIKE 'LCU|_%' ESCAPE '|'`;
export const gameSql = (m: string) => `CAST(substr(${m}.match_id, instr(${m}.match_id, '_') + 1) AS INTEGER)`;
/** Platform of a stored game ("EUW1"); NULL for client games stored before v14. */
export const regionSql = (m: string) =>
  `(CASE WHEN ${isLcu(m)} THEN ${m}.region ELSE upper(substr(${m}.match_id, 1, instr(${m}.match_id, '_') - 1)) END)`;

/** Both sources date a game minutes apart, more when the client doesn't know how
 * long it was. The bound also lets SQLite use the (account, end) index. */
export const SAME_GAME_MS = 2 * 60 * 60 * 1000;
/** The client's copy `l` of a game that is also stored from Riot. Numbers repeat
 * across regions and accounts, so both must agree; when the client game's
 * region isn't known, the champion must. */
export const lcuTwinSql = (l: string) => `(${isLcu(l)} AND EXISTS (SELECT 1 FROM matches r WHERE ${isTwinSql(l)}))`;
const isTwinSql = (l: string) =>
  `r.account IS ${l}.account AND NOT ${isLcu("r")} AND ${gameSql("r")} = ${gameSql(l)}
       AND r.end_ts_ms BETWEEN ${l}.end_ts_ms - ${SAME_GAME_MS} AND ${l}.end_ts_ms + ${SAME_GAME_MS}
       AND (${regionSql("r")} = ${l}.region OR (${l}.region IS NULL AND r.champion_id = ${l}.champion_id))`;

/**
 * The same game can be stored twice: once from the LCU ("LCU_<id>") and once
 * from the Riot API ("<PLATFORM>_<id>"). Drops every LCU row that has a Riot
 * twin (the Riot row is authoritative). Its draft goes to the twin first: the
 * deleted row may be all that says whose an old draft is, and linkDrafts, run
 * after every sync, could give it to another account. Idempotent, so it also
 * cleans up duplicates of older versions.
 */
export async function dropLcuTwins(): Promise<void> {
  if (!isTauri()) return;
  const db = await getDb();
  await db.execute(
    `UPDATE drafts SET match_id = t.match_id, match_row = t.id
     FROM (SELECT l.id AS old, r.id, r.match_id FROM matches l JOIN matches r ON ${isTwinSql("l")} WHERE ${isLcu("l")}) t
     WHERE drafts.match_row = t.old`
  );
  await db.execute(`DELETE FROM matches WHERE ${lcuTwinSql("matches")}`);
}

/** Is this game from the client already stored for the account, from either
 * source? Same rule as the twins. */
export async function isStoredGame(m: MatchSummary, account: string | null, region: string | null): Promise<boolean> {
  if (!isTauri()) return false;
  const db = await getDb();
  const rows = await db.select<unknown[]>(
    `SELECT 1 FROM matches s
     WHERE s.account IS $1 AND ${gameSql("s")} = CAST($2 AS INTEGER)
       AND s.end_ts_ms BETWEEN $5 - ${SAME_GAME_MS} AND $5 + ${SAME_GAME_MS}
       AND (${regionSql("s")} = $3 OR ((${regionSql("s")} IS NULL OR $3 IS NULL) AND s.champion_id = $4))
     LIMIT 1`,
    [account, gameIdOf(m.matchId), region?.toUpperCase() ?? null, m.championId, m.gameEndTimestampMs]
  );
  return rows.length > 0;
}

/** `account`: Riot puuid of the player the game belongs to (null when unknown).
 * `region`: where it was played; only kept for the client's games. */
export async function saveMatch(m: MatchSummary, account: string | null = null, region: string | null = null): Promise<void> {
  if (!isTauri()) return;
  const db = await getDb();
  await db.execute(
    `INSERT OR REPLACE INTO matches
     (match_id, champion_id, win, kills, deaths, assists, cs, duration_sec, end_ts_ms, queue_id, position, opponent_champion_id, vision_score, gold_earned, account, region)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [
      m.matchId,
      m.championId,
      m.win ? 1 : 0,
      m.kills,
      m.deaths,
      m.assists,
      m.cs,
      m.durationSec,
      m.gameEndTimestampMs,
      m.queueId,
      m.position,
      m.opponentChampionId,
      m.visionScore ?? null,
      m.goldEarned ?? null,
      account,
      m.matchId.startsWith("LCU_") ? region?.toUpperCase() ?? null : null,
    ]
  );
}

export type MatchRow = MatchSummary;

export async function recentMatches(
  limit: number | null = 50,
  filters?: { position?: string; queueId?: number; since?: number; excludeRemakes?: boolean }
): Promise<MatchRow[]> {
  if (!isTauri()) return [];
  const db = await getDb();
  const params: unknown[] = [];
  let sql = "SELECT * FROM matches WHERE 1=1" + (await accountFilter(params));
  if (filters?.position) {
    params.push(filters.position);
    sql += ` AND position = $${params.length}`;
  }
  if (filters?.queueId !== undefined) {
    params.push(filters.queueId);
    sql += ` AND queue_id = $${params.length}`;
  }
  if (filters?.since !== undefined) {
    params.push(filters.since);
    sql += ` AND end_ts_ms >= $${params.length}`;
  }
  if (filters?.excludeRemakes) {
    sql += ` AND NOT (duration_sec > 0 AND duration_sec < ${REMAKE_SEC})`;
  }
  sql += " ORDER BY end_ts_ms DESC";
  if (limit !== null) {
    params.push(limit);
    sql += ` LIMIT $${params.length}`;
  }
  const rows = await db.select<
    Array<{
      match_id: string;
      champion_id: number;
      win: number;
      kills: number;
      deaths: number;
      assists: number;
      cs: number;
      duration_sec: number;
      end_ts_ms: number;
      queue_id: number;
      position: string;
      opponent_champion_id: number | null;
      vision_score: number | null;
      gold_earned: number | null;
    }>
  >(sql, params);
  return rows.map((r) => ({
    matchId: r.match_id,
    championId: r.champion_id,
    win: r.win === 1,
    kills: r.kills,
    deaths: r.deaths,
    assists: r.assists,
    cs: r.cs,
    durationSec: r.duration_sec,
    gameEndTimestampMs: r.end_ts_ms,
    queueId: r.queue_id,
    // Games stored before the position check get it on read.
    position: choosePosition([r.position], r.champion_id),
    opponentChampionId: r.opponent_champion_id ?? 0,
    visionScore: r.vision_score ?? null,
    goldEarned: r.gold_earned ?? null,
  }));
}

export interface ChampionPersonalStat {
  championId: number;
  position?: string;
  games: number;
  wins: number;
  winRate: number;
}

export async function personalStatsByChampion(
  filters?: { position?: string }
): Promise<ChampionPersonalStat[]> {
  if (!isTauri()) return [];
  const db = await getDb();
  const params: unknown[] = [];
  // Remade games (under REMAKE_SEC) are not real games: left out.
  let sql = `SELECT champion_id, COUNT(*) as games, SUM(win) as wins
     FROM matches WHERE NOT (duration_sec > 0 AND duration_sec < ${REMAKE_SEC})` + (await accountFilter(params));
  if (filters?.position) {
    params.push(filters.position);
    sql += ` AND position = $${params.length}`;
  }
  sql += " GROUP BY champion_id ORDER BY games DESC";
  const rows = await db.select<
    Array<{ champion_id: number; games: number; wins: number }>
  >(sql, params);
  return rows.map((r) => ({
    championId: r.champion_id,
    position: filters?.position,
    games: r.games,
    wins: r.wins,
    winRate: r.games > 0 ? r.wins / r.games : 0,
  }));
}

export interface PersonalMatchupStat {
  position: string;
  opponentChampionId: number;
  games: number;
  wins: number;
  winRate: number;
}

export async function personalMatchupsByRole(
  position: string,
  minGames = 2
): Promise<PersonalMatchupStat[]> {
  if (!isTauri()) return [];
  try {
    const db = await getDb();
    const params: unknown[] = [position, minGames];
    const mine = await accountFilter(params);
    const rows = await db.select<
      Array<{ opponent_champion_id: number; games: number; wins: number }>
    >(
      `SELECT opponent_champion_id, COUNT(*) as games, SUM(win) as wins
       FROM matches
       WHERE position = $1 AND opponent_champion_id > 0
         AND NOT (duration_sec > 0 AND duration_sec < ${REMAKE_SEC})${mine}
       GROUP BY opponent_champion_id
       HAVING games >= $2
       ORDER BY (CAST(wins AS REAL) / games) ASC, games DESC`,
      params
    );
    return rows.map((r) => ({
      position,
      opponentChampionId: r.opponent_champion_id,
      games: r.games,
      wins: r.wins,
      winRate: r.games > 0 ? r.wins / r.games : 0,
    }));
  } catch {
    return []; // opponent_champion_id column may not exist on old DBs
  }
}
