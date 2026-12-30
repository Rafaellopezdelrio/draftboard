// Games and coach notes stored before the app knew whose they were (older
// versions, or the client open with no account saved yet). They used to go to
// whichever account came next. Now only Riot settles it: the account played
// that game, with that champion. The rest stay stored without an account.

import { getDb, isTauri } from "../db/client";
import { riotMatchId } from "./matchCache";
import { SAME_GAME_MS, regionSql, saveMatch } from "./matchRepo";
import { getMatch, type MatchSummary, type RiotConfig } from "./riotApi";

interface UnownedRow {
  src: "game" | "memory";
  id: number;
  match_id: string;
  champion_id: number;
  /** Null for memories, whose match_id already carries the region. */
  end_ts_ms: number | null;
}

/** Riot is asked for this many games per sync, so an old history doesn't use
 * up its limits; the rest wait for the next one. */
const ASK_PER_SYNC = 20;
/** Games already asked in this session, by account. */
const asked = new Set<string>();

export async function claimConfirmedByRiot(cfg: RiotConfig, account: string): Promise<void> {
  if (!isTauri()) return;
  const db = await getDb();
  const region = cfg.region.toUpperCase();
  const rows = await db.select<UnownedRow[]>(
    `SELECT 'game' AS src, m.id, m.match_id, m.champion_id, m.end_ts_ms FROM matches m
     WHERE m.account IS NULL AND ifnull(${regionSql("m")}, $1) = $1
     UNION ALL
     SELECT 'memory', id, match_id, champion_id, NULL FROM ai_memory
     WHERE account IS NULL AND champion_id IS NOT NULL AND match_id LIKE $1 || '|_%' ESCAPE '|'
     ORDER BY 3 DESC`,
    [region]
  );
  const games = new Map<string, MatchSummary | null>();
  for (const row of rows) {
    const id = riotMatchId(cfg, row.match_id);
    const key = `${account} ${id}`;
    if (!games.has(id)) {
      if (asked.has(key)) continue;
      if (games.size >= ASK_PER_SYNC) break;
      games.set(id, await getMatch(cfg, account, id).catch(() => null));
      asked.add(key);
    }
    const m = games.get(id);
    if (!m || m.championId !== row.champion_id) continue;
    if (row.src === "memory") {
      await db.execute("UPDATE ai_memory SET account = $1 WHERE id = $2 AND account IS NULL", [account, row.id]);
    } else if (Math.abs(m.gameEndTimestampMs - row.end_ts_ms!) < SAME_GAME_MS) {
      await saveMatch(m, account);
      // Its draft too: the deleted row may be all that says whose it is.
      await db.execute(
        `UPDATE drafts SET match_id = o.match_id, match_row = o.id FROM matches o
         WHERE drafts.match_row = $1 AND o.match_id = $2 AND o.account = $3`,
        [row.id, m.matchId, account]
      );
      await db.execute("DELETE FROM matches WHERE id = $1 AND account IS NULL", [row.id]);
    }
  }
}

export function __testOnly_resetAsked(): void {
  asked.clear();
}
