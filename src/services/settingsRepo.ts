import { getDb, isTauri } from "../db/client";
import type { Region, RiotConfig } from "./riotApi";
import { isPlaintextSecret, protectSecret, unprotectSecret } from "./secretStore";

export interface StoredSettings extends RiotConfig {
  puuid?: string;
}

export async function loadSettings(): Promise<StoredSettings | null> {
  if (!isTauri()) {
    const raw = localStorage.getItem("riot-config");
    if (!raw) return null;
    try {
      return JSON.parse(raw) as StoredSettings;
    } catch {
      // Corrupt blob — treat as no settings rather than throwing into every
      // caller (EnemyScoutPanel, useLcuPersonalData, …) that fire-and-forgets
      // loadSettings(). Same recovery posture as prefsStore.
      return null;
    }
  }
  const db = await getDb();
  const rows = await db.select<
    Array<{
      api_key: string;
      region: string;
      riot_id_name: string;
      riot_id_tag: string;
      puuid: string | null;
    }>
  >("SELECT api_key, region, riot_id_name, riot_id_tag, puuid FROM riot_config WHERE id = 1");
  if (rows.length === 0) return null;
  const r = rows[0];
  // The key is encrypted on disk; one saved in plaintext by an older version
  // is encrypted now, or at the next start if Windows can't.
  if (isPlaintextSecret(r.api_key)) {
    const encrypted = await protectSecret(r.api_key).catch(() => null);
    // Only that very key: another one may have been saved meanwhile.
    if (encrypted) await db.execute("UPDATE riot_config SET api_key = $1 WHERE id = 1 AND api_key = $2", [encrypted, r.api_key]);
  }
  return {
    apiKey: await unprotectSecret(r.api_key),
    region: r.region as Region,
    riotIdName: r.riot_id_name,
    riotIdTag: r.riot_id_tag,
    puuid: r.puuid ?? undefined,
  };
}

let saving: Promise<void> = Promise.resolve();

/** One save at a time. A save that fails leaves everything as it was. `from`: the settings (or null, none)
 * it was worked out from, when that took a while: if others are saved by then, it fails. */
export function saveSettings(s: StoredSettings, from?: StoredSettings | null): Promise<void> {
  const done = saving.then(() => saveNow(s, from));
  saving = done.catch(() => {});
  return done;
}

async function saveNow(s: StoredSettings, from?: StoredSettings | null): Promise<void> {
  // Sanitize: strip whitespace from text fields. A trailing newline in the
  // API key is the #1 cause of mysterious 401 "invalid key" errors.
  const clean: StoredSettings = {
    ...s,
    apiKey: s.apiKey.trim(),
    riotIdName: s.riotIdName.trim(),
    riotIdTag: s.riotIdTag.trim(),
  };
  if (!isTauri()) {
    localStorage.setItem("riot-config", JSON.stringify(clean));
    return;
  }
  // Before anything is written: a key that can't be encrypted cancels it all.
  let key = clean.apiKey ? await protectSecret(clean.apiKey) : "";
  const db = await getDb();
  // Nothing to look at in what is stored when the player types a key and no account is known yet.
  const reads = !key || !!clean.puuid || from !== undefined;
  const [old] = reads
    ? await db.select<StoredRow[]>("SELECT api_key, region, riot_id_name, riot_id_tag, puuid FROM riot_config WHERE id = 1")
    : [];
  if (from !== undefined && !(await isStill(old, from))) throw new Error("settings not saved: another change came first");
  // Stored but unreadable right now looks like "no key" to the caller: keep it.
  if (!key && old?.api_key && !isPlaintextSecret(old.api_key) && !(await unprotectSecret(old.api_key))) key = old.api_key;
  if (old?.puuid && clean.puuid && isNewPuuid(old, clean)) return moveToNewPuuid(old, old.puuid, clean, clean.puuid, key);
  const done = await db.execute(
    `INSERT INTO riot_config (id, api_key, region, riot_id_name, riot_id_tag, puuid)
     VALUES (1, $1, $2, $3, $4, $5)
     ON CONFLICT(id) DO UPDATE SET
       api_key = excluded.api_key,
       region = excluded.region,
       riot_id_name = excluded.riot_id_name,
       riot_id_tag = excluded.riot_id_tag,
       puuid = excluded.puuid
     ${reads ? `WHERE ${STILL}` : ""}`,
    [key, clean.region, clean.riotIdName, clean.riotIdTag, clean.puuid ?? null, ...(reads ? origin(old) : [])]
  );
  if (done?.rowsAffected === 0) throw new Error("settings not saved: another change came first");
}

type StoredRow = { api_key: string; region: string; riot_id_name: string; riot_id_tag: string; puuid: string | null };

/** The row is still the one this save was decided on ($6 to $10). Another window may have
 * written since: checked in the very statement that writes, or that change would be undone. */
const STILL =
  "riot_config.api_key IS $6 AND riot_config.region IS $7 AND riot_config.riot_id_name IS $8 AND riot_config.riot_id_tag IS $9 AND riot_config.puuid IS $10";
const origin = (r: StoredRow | undefined) => [r?.api_key ?? null, r?.region ?? null, r?.riot_id_name ?? null, r?.riot_id_tag ?? null, r?.puuid ?? null];

async function isStill(row: StoredRow | undefined, from: StoredSettings | null): Promise<boolean> {
  if (!row || !from) return !row && !from;
  return (
    row.region === from.region &&
    row.riot_id_name === from.riotIdName &&
    row.riot_id_tag === from.riotIdTag &&
    (row.puuid ?? undefined) === (from.puuid ?? undefined) &&
    (await unprotectSecret(row.api_key)) === from.apiKey
  );
}

/** Riot encrypts puuids per API key: with another key, the same Riot ID on the
 * same server comes with another puuid. Two accounts without a name aren't the
 * same one: nothing says so. */
function isNewPuuid(old: StoredRow, next: StoredSettings): boolean {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  return (
    old.puuid !== next.puuid &&
    !!next.riotIdName &&
    !!next.riotIdTag &&
    old.region === next.region &&
    same(old.riot_id_name, next.riotIdName) &&
    same(old.riot_id_tag, next.riotIdTag)
  );
}

/** Saves the new puuid with its stored rows, or the player's history, chats and
 * plans would look gone. All or nothing: each `execute` may use another
 * connection, so BEGIN/COMMIT is no use here, but what a trigger does is part of
 * the statement that fires it. It only answers to this very change, and
 * `prepare_db` (db_admin.rs) removes one left by a crash. */
async function moveToNewPuuid(old: StoredRow, from: string, next: StoredSettings, puuid: string, key: string): Promise<void> {
  const db = await getDb();
  const text = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const both = `matches o JOIN matches k ON k.match_id = o.match_id AND ifnull(k.region, '') = ifnull(o.region, '')`;
  // The same game stored under both with another champion or result: one of them
  // is wrong and nothing says which. That row and its drafts stay as they are.
  const doubtful = `SELECT o.id FROM ${both} WHERE o.account = OLD.puuid AND k.account = NEW.puuid
       AND (k.champion_id <> o.champion_id OR k.win <> o.win)`;
  const moves = ["matches", "drafts", "ai_memory", "chat_conversations", "lesson_plans"].map(
    (table) =>
      `UPDATE OR IGNORE ${table} SET account = NEW.puuid WHERE account = OLD.puuid${
        table === "drafts" ? ` AND ifnull(match_row, 0) NOT IN (${doubtful})` : ""
      };`
  );
  // A game stored under both keeps both rows: its drafts go with the one of the
  // new puuid. If any would still be split from its game, nothing is done.
  moves.push(
    `UPDATE drafts SET match_row = ifnull((
       SELECT k.id FROM ${both} WHERE o.id = drafts.match_row AND k.account = NEW.puuid), match_row)
     WHERE (account IS NULL OR account = NEW.puuid) AND match_row IN (SELECT id FROM matches WHERE account = OLD.puuid)
       AND match_row NOT IN (${doubtful});`,
    `SELECT RAISE(ABORT, 'account not moved: a draft would lose its game')
     WHERE EXISTS (SELECT 1 FROM drafts d JOIN matches m ON m.id = d.match_row WHERE d.account = NEW.puuid AND m.account = OLD.puuid);`
  );
  // Which ones those are goes with the account, for `doubtfulGames`.
  moves.push(
    `INSERT OR REPLACE INTO preferences (key, value)
     SELECT '${DOUBTFUL}' || NEW.puuid, json_group_array(id) FROM (
       ${doubtful} UNION SELECT e.value FROM preferences p, json_each(p.value) e
       WHERE p.key IN ('${DOUBTFUL}' || OLD.puuid, '${DOUBTFUL}' || NEW.puuid))
     HAVING count(*) > 0;`,
    `DELETE FROM preferences WHERE key = '${DOUBTFUL}' || OLD.puuid;`
  );
  const drop = "DROP TRIGGER IF EXISTS move_account";
  const when = `WHEN OLD.puuid = ${text(from)} AND NEW.puuid = ${text(puuid)}`;
  await db.execute(drop, []);
  // Without IF NOT EXISTS, a connection that still remembers one dropped by another
  // refuses to create it; with it, SQLite looks at the file again.
  await db.execute(
    `CREATE TRIGGER IF NOT EXISTS move_account AFTER UPDATE OF puuid ON riot_config
     ${when}
     BEGIN ${moves.join(" ")} END`,
    []
  );
  try {
    // Not the upsert: its conflict rule would replace the OR IGNORE above. Only with
    // this very trigger in place, without it the stored rows would stay behind, and from this very row.
    const done = await db.execute(
      `UPDATE riot_config SET api_key = $1, region = $2, riot_id_name = $3, riot_id_tag = $4, puuid = $5 WHERE id = 1 AND ${STILL}
       AND EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'move_account' AND instr(sql, ${text(when)}))`,
      [key, next.region, next.riotIdName, next.riotIdTag, puuid, ...origin(old)]
    );
    if (done?.rowsAffected === 0) throw new Error("account not moved: another change was under way");
  } finally {
    await db.execute(drop, []).catch(() => {});
  }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(DOUBTFUL_GAMES_EVENT));
}

/** Fired on window when `doubtfulGames` may have changed. */
export const DOUBTFUL_GAMES_EVENT = "draftboard:doubtful-games";
/** `preferences` key, plus the puuid: rows of `matches` that `moveToNewPuuid` left behind. */
const DOUBTFUL = "doubtfulGames:";

/** How many games of this account are also stored under its earlier puuid with
 * another champion or result, not told yet. Only how many: nothing of those rows. */
export async function doubtfulGames(): Promise<number> {
  if (!isTauri()) return 0;
  const db = await getDb();
  const [row] = await db.select<{ n: number }[]>(
    `SELECT count(DISTINCT m.match_id) AS n FROM riot_config c JOIN preferences p ON p.key = '${DOUBTFUL}' || c.puuid
     JOIN json_each(p.value) e JOIN matches m ON m.id = e.value WHERE c.id = 1`
  );
  return row?.n ?? 0;
}

/** The player closed the notice. The games stay as they are. */
export async function dismissDoubtfulGames(): Promise<void> {
  const db = await getDb();
  await db.execute(`DELETE FROM preferences WHERE key = (SELECT '${DOUBTFUL}' || puuid FROM riot_config WHERE id = 1)`, []);
}
