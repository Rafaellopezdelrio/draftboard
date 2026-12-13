// Auto-sync pro-play data in the background.
//
// Runs once on app start. Triggers if:
//   - We have no pro-play data for the current patch, OR
//   - Last sync was >7 days ago
//
// Silent: no progress UI, no errors shown to user. Failures fall back to
// op.gg data alone (already loaded synchronously).

import { getDb, isTauri } from "../db/client";
import { aggregateFromProPlay } from "./proPlayAggregator";
import { fetchLatestPatch } from "./dataDragon";
import type { ChampionDb } from "../types/champion";
import { trackFeature } from "./reports";

const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
/** After a sync that found no games, wait this long before trying again:
 * in the off-season (December) there are none, and every start asked
 * Leaguepedia again for nothing. */
export const EMPTY_RETRY_MS = 24 * 60 * 60 * 1000;

interface ProSyncMeta {
  lastRun: number | null;
  lastPatch: string | null;
  /** When the last sync came back with no games. */
  emptyAt: number | null;
}

/**
 * Read when/what patch we last synced for pro play.
 */
async function readProSyncMeta(): Promise<ProSyncMeta> {
  if (!isTauri()) return { lastRun: null, lastPatch: null, emptyAt: null };
  const db = await getDb();
  const rows = await db.select<Array<{ key: string; value: string }>>(
    "SELECT key, value FROM aggregation_meta WHERE key IN ('proplay_last_run', 'proplay_last_patch', 'proplay_empty_at')"
  );
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    lastRun: map.has("proplay_last_run") ? Number(map.get("proplay_last_run")) : null,
    lastPatch: map.get("proplay_last_patch") ?? null,
    emptyAt: map.has("proplay_empty_at") ? Number(map.get("proplay_empty_at")) : null,
  };
}

/**
 * Decide whether to trigger a fresh pro-play sync.
 *
 * Patch change ALWAYS triggers (new patch = new meta = stale data).
 * Same-patch only triggers if >7 days since last sync (incremental refresh).
 */
function shouldSync(meta: ProSyncMeta, currentPatch: string): boolean {
  if (meta.emptyAt !== null && Date.now() - meta.emptyAt < EMPTY_RETRY_MS) return false;
  if (meta.lastPatch !== currentPatch) return true; // patch change → fresh data
  if (meta.lastRun === null) return true; // never synced
  if (Date.now() - meta.lastRun > STALE_AFTER_MS) return true; // stale
  return false;
}

async function markEmpty(): Promise<void> {
  const db = await getDb();
  await db.execute(
    `INSERT INTO aggregation_meta (key, value) VALUES ('proplay_empty_at', $1)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [String(Date.now())]
  );
}

/**
 * Persist the patch we just synced for (so we detect changes next time).
 */
async function markPatchSynced(patch: string): Promise<void> {
  if (!isTauri()) return;
  const db = await getDb();
  await db.execute(
    `INSERT INTO aggregation_meta (key, value) VALUES ('proplay_last_patch', $1)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [patch]
  );
}

/**
 * Entry point — call ONCE on app startup. Returns immediately, runs sync
 * silently in the background.
 *
 * @param db loaded champion db (needed for name→key mapping inside aggregator)
 */
export function startAutoProSync(db: ChampionDb): void {
  if (!isTauri()) return; // browser dev — skip

  // Fire-and-forget; do not await
  (async () => {
    try {
      const currentPatch = await fetchLatestPatch();
      const meta = await readProSyncMeta();

      if (!shouldSync(meta, currentPatch)) {
        // eslint-disable-next-line no-console
        console.log(
          `[proSync] up-to-date (patch ${currentPatch}, last run ${
            meta.lastRun ? new Date(meta.lastRun).toISOString() : "never"
          })`
        );
        return;
      }

      // eslint-disable-next-line no-console
      console.log(
        `[proSync] starting background sync for patch ${currentPatch}` +
          (meta.lastPatch && meta.lastPatch !== currentPatch
            ? ` (was ${meta.lastPatch})`
            : "")
      );

      const result = await aggregateFromProPlay(db, currentPatch, 14, () => {
        // silent — no progress UI
      });

      // Zero games = off-season or Leaguepedia outage (aggregator kept old rows);
      // leave the patch unmarked and retry after EMPTY_RETRY_MS.
      if (result.games === 0) {
        trackFeature("prosync-empty");
        await markEmpty();
        // eslint-disable-next-line no-console
        console.warn("[proSync] no pro games downloaded; will retry in a day");
        return;
      }

      await markPatchSynced(currentPatch);
      trackFeature("prosync-ok");

      // eslint-disable-next-line no-console
      console.log(
        `[proSync] done: ${result.games} pro games → ${result.rows} aggregate rows`
      );
    } catch (e) {
      trackFeature("prosync-fail");
      // eslint-disable-next-line no-console
      console.error("[proSync] background sync failed:", e);
    }
  })();
}
