// Saving the account on a real SQLite, with the app's own migrations: a new
// puuid takes everything along or nothing changes, and no key is written bare.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { DatabaseSync } = (
  process as unknown as { getBuiltinModule(id: string): typeof import("node:sqlite") }
).getBuiltinModule("node:sqlite");

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
let sql: InstanceType<typeof DatabaseSync>;
/** As in the app, each write on the next of several connections. Empty: all on `sql`. */
let pool: Array<InstanceType<typeof DatabaseSync>> = [];
let turn = 0;
/** Runs before each write. */
let before: ((q: string) => void) | null = null;
const named = (p: unknown[] = []) => Object.fromEntries(p.map((v, i) => [`$${i + 1}`, v])) as Record<string, string>;
vi.mock("../db/client", () => ({
  isTauri: () => true,
  getDb: async () => ({
    select: async (q: string, p?: unknown[]) => sql.prepare(q).all(named(p)),
    execute: async (q: string, p?: unknown[]) => {
      before?.(q);
      const done = (pool.length ? pool[turn++ % pool.length] : sql).prepare(q).run(named(p));
      return { rowsAffected: Number(done.changes), lastInsertId: Number(done.lastInsertRowid) };
    },
  }),
}));

import { DOUBTFUL_GAMES_EVENT, dismissDoubtfulGames, doubtfulGames, loadSettings, saveSettings } from "./settingsRepo";

const dir = resolve(process.cwd(), "src/db/migrations");
const files = readdirSync(dir).filter((n) => n.endsWith(".sql")).sort();
const TABLES = ["matches", "drafts", "ai_memory", "chat_conversations", "lesson_plans"];
const rows = (q: string) => sql.prepare(q).all().map((r) => ({ ...r }));
/** Everything stored, to tell "nothing changed" for sure. */
const all = () => JSON.stringify([...TABLES, "riot_config"].map((t) => rows(`SELECT * FROM ${t} ORDER BY 1`)));
const owners = () => Object.fromEntries(TABLES.map((t) => [t, rows(`SELECT account FROM ${t} ORDER BY rowid`).map((r) => r.account)]));
const triggers = () => rows("SELECT name FROM sqlite_master WHERE type = 'trigger'").map((r) => r.name);
const KEY = "canario-riot-0000";
const next = { apiKey: "", region: "euw1" as const, riotIdName: "player ", riotIdTag: "qa", puuid: "new" };

beforeEach(() => {
  invoke.mockReset().mockImplementation(async (cmd: string, a: { plaintext?: string; ciphertextB64?: string }) =>
    cmd === "dpapi_protect" ? btoa(a.plaintext!) : atob(a.ciphertextB64!)
  );
  vi.spyOn(console, "warn").mockImplementation(() => {});
  sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON");
  for (const f of files) sql.exec(readFileSync(resolve(dir, f), "utf8"));
  sql.exec("INSERT INTO riot_config VALUES (1, '', 'euw1', 'Player', 'QA', 'old')");
  for (const who of ["old", "smurf"]) {
    const id = who === "old" ? "EUW1_1" : "EUW1_2";
    sql.exec(`
      INSERT INTO matches (match_id,champion_id,win,kills,deaths,assists,cs,duration_sec,end_ts_ms,queue_id,position,account)
        VALUES ('${id}',11,1,1,2,3,200,1400,3200,440,'JUNGLE','${who}');
      INSERT INTO drafts (ts_ms,ally_keys,enemy_keys,banned_keys,picked_key,suggested_keys,followed_suggestion,match_id,account,match_row)
        VALUES (1,'11','22','','11','11',1,'${id}','${who}',(SELECT id FROM matches WHERE match_id = '${id}'));
    `);
    for (const t of ["ai_memory", "chat_conversations", "lesson_plans"]) {
      const need = rows(`PRAGMA table_info(${t})`).filter((c) => c.notnull && c.dflt_value === null && !c.pk).map((c) => c.name);
      sql.exec(`INSERT INTO ${t} (${[...need, "account"].join(",")}) VALUES (${[...need.map(() => "1"), `'${who}'`].join(",")})`);
    }
  }
});

describe("the same Riot ID with another puuid", () => {
  it("takes its games, drafts, memory, chats and plans along, and leaves the other account's", async () => {
    await saveSettings(next);
    expect(owners()).toEqual(Object.fromEntries(TABLES.map((t) => [t, ["new", "smurf"]])));
    expect(rows("SELECT puuid FROM riot_config")).toEqual([{ puuid: "new" }]);
    expect(triggers()).toEqual([]);
  });

  it.each([...TABLES, "riot_config"])("fails at %s: nothing changes at all, and it can be done again", async (table) => {
    sql.exec(`CREATE TRIGGER stop BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT, 'stopped'); END`);
    const before = all();
    await expect(saveSettings(next)).rejects.toThrow("stopped");
    expect(all()).toBe(before);
    expect(triggers()).toEqual(["stop"]);
    sql.exec("DROP TRIGGER stop");
    await saveSettings(next);
    expect(owners().drafts).toEqual(["new", "smurf"]);
  });

  it("a game stored under both keeps both rows", async () => {
    sql.exec("INSERT INTO matches (match_id,champion_id,win,kills,deaths,assists,cs,duration_sec,end_ts_ms,queue_id,position,account) VALUES ('EUW1_1',11,1,9,9,9,1,1,1,440,'','new')");
    await saveSettings(next);
    expect(rows("SELECT account, kills FROM matches WHERE match_id = 'EUW1_1' ORDER BY id")).toEqual([
      { account: "old", kills: 1 },
      { account: "new", kills: 9 },
    ]);
  });

  /** Each draft with its game: whose the draft is, whose the game, its number and kills. */
  const linked = () =>
    rows(`SELECT d.account AS draft, m.account AS game, m.match_id AS id, m.kills FROM drafts d
          LEFT JOIN matches m ON m.id = d.match_row ORDER BY d.id`);
  const twin = (id: string, account: string, kills = 9, region = "NULL") =>
    sql.exec(`INSERT INTO matches (match_id,champion_id,win,kills,deaths,assists,cs,duration_sec,end_ts_ms,queue_id,position,account,region)
              VALUES ('${id}',11,1,${kills},9,9,1,1,1,440,'','${account}',${region})`);

  it("a game stored under both: its draft goes with the row of the account it is now in", async () => {
    twin("EUW1_1", "new");
    sql.exec(`INSERT INTO drafts (ts_ms,ally_keys,enemy_keys,banned_keys,picked_key,suggested_keys,followed_suggestion,match_id,account,match_row)
              VALUES (2,'11','22','','11','11',1,'EUW1_1',NULL,1)`); // from before accounts were written down
    await saveSettings(next);
    const mine = { game: "new", id: "EUW1_1", kills: 9 };
    expect(linked()).toEqual([{ draft: "new", ...mine }, { draft: "smurf", game: "smurf", id: "EUW1_2", kills: 1 }, { draft: null, ...mine }]);
    // And back to the first key: again the row of the account in use.
    await saveSettings({ ...next, puuid: "old" });
    expect(linked()[0]).toEqual({ draft: "old", game: "old", id: "EUW1_1", kills: 1 });
    expect(rows("SELECT count(*) AS n FROM matches")).toEqual([{ n: 3 }]);
  });

  it("only the shared games change of row; the rest take their own along", async () => {
    twin("EUW1_1", "new");
    twin("EUW1_3", "old", 3);
    sql.exec(`INSERT INTO drafts (ts_ms,ally_keys,enemy_keys,banned_keys,picked_key,suggested_keys,followed_suggestion,match_id,account,match_row)
              SELECT 3,'11','22','','11','11',1,match_id,account,id FROM matches WHERE match_id = 'EUW1_3'`);
    await saveSettings(next);
    expect(linked().map((r) => [r.draft, r.game, r.id, r.kills])).toEqual([
      ["new", "new", "EUW1_1", 9], ["smurf", "smurf", "EUW1_2", 1], ["new", "new", "EUW1_3", 3],
    ]);
  });

  it.each(["drafts", "riot_config"])("a game stored under both and it fails at %s: nothing changes at all", async (table) => {
    twin("EUW1_1", "new");
    const when = table === "drafts" ? "OF match_row ON drafts" : "ON riot_config";
    sql.exec(`CREATE TRIGGER stop BEFORE UPDATE ${when} BEGIN SELECT RAISE(ABORT, 'stopped'); END`);
    const before = all();
    await expect(saveSettings(next)).rejects.toThrow("stopped");
    expect(all()).toBe(before);
    expect(triggers()).toEqual(["stop"]);
    sql.exec("DROP TRIGGER stop");
    await saveSettings(next);
    expect(linked()[0]).toMatchObject({ draft: "new", game: "new", kills: 9 });
  });

  it.each([["champion", "champion_id = 22"], ["result", "win = 0"]])(
    "stored under both with another %s: that game and its drafts stay as they are, the rest moves",
    async (_what, wrong) => {
      twin("EUW1_1", "new");
      sql.exec(`UPDATE matches SET ${wrong} WHERE account = 'new'`);
      twin("EUW1_3", "old", 3);
      sql.exec(`INSERT INTO drafts (ts_ms,ally_keys,enemy_keys,banned_keys,picked_key,suggested_keys,followed_suggestion,match_id,account,match_row)
                VALUES (2,'11','22','','11','11',1,'EUW1_1',NULL,1), (3,'11','22','','11','11',1,NULL,'old',NULL)`);
      await saveSettings(next);
      expect(linked().map((r) => [r.draft, r.game, r.kills])).toEqual([
        ["old", "old", 1], ["smurf", "smurf", 1], [null, "old", 1], ["new", null, null],
      ]);
      expect(rows("SELECT match_id, account FROM matches ORDER BY id").map((r) => r.account)).toEqual(["old", "smurf", "new", "new"]);
      expect(owners().chat_conversations).toEqual(["new", "smurf"]);
      expect(triggers()).toEqual([]);
    }
  );

  describe("games that contradict each other are told", () => {
    const wrong = (id: string) => {
      twin(id, "new");
      sql.exec(`UPDATE matches SET win = 0 WHERE account = 'new' AND match_id = '${id}'`);
    };

    it("only how many, only to that account, and until it is closed", async () => {
      const heard = vi.fn();
      window.addEventListener(DOUBTFUL_GAMES_EVENT, heard);
      wrong("EUW1_1");
      expect(await doubtfulGames()).toBe(0);
      await saveSettings(next);
      expect(heard).toHaveBeenCalledTimes(1);
      expect(await doubtfulGames()).toBe(1);
      expect(owners().matches).toEqual(["old", "smurf", "new"]);
      // A smurf is told nothing about it.
      await saveSettings({ ...next, riotIdName: "Smurf", puuid: "smurf" });
      expect(await doubtfulGames()).toBe(0);
      await saveSettings(next);
      expect(await doubtfulGames()).toBe(1);
      await dismissDoubtfulGames();
      expect(await doubtfulGames()).toBe(0);
      expect(owners().matches).toEqual(["old", "smurf", "new"]);
      window.removeEventListener(DOUBTFUL_GAMES_EVENT, heard);
    });

    it("another key later: it adds up, and nothing is lost on the way", async () => {
      wrong("EUW1_1");
      await saveSettings(next);
      twin("EUW1_8", "new");
      twin("EUW1_8", "third");
      twin("EUW1_9", "new");
      sql.exec("UPDATE matches SET champion_id = 22 WHERE account = 'new' AND match_id = 'EUW1_8'");
      await saveSettings({ ...next, puuid: "third" });
      expect(await doubtfulGames()).toBe(2);
      // Deleted since: no longer told.
      sql.exec("DELETE FROM matches WHERE account = 'old'");
      expect(await doubtfulGames()).toBe(1);
    });

    it("both keys already had theirs: none is lost", async () => {
      wrong("EUW1_1");
      const [old, now] = rows("SELECT id FROM matches WHERE match_id = 'EUW1_1' ORDER BY id") as { id: number }[];
      twin("EUW1_5", "smurf");
      const [other] = rows("SELECT id FROM matches WHERE match_id = 'EUW1_5'") as { id: number }[];
      sql.exec(`INSERT INTO preferences (key, value) VALUES ('doubtfulGames:old', '[${other.id}]'), ('doubtfulGames:new', '[${now.id}]')`);
      await saveSettings(next);
      const kept = rows("SELECT key, value FROM preferences") as { key: string; value: string }[];
      expect(kept.map((r) => r.key)).toEqual(["doubtfulGames:new"]);
      expect(new Set(JSON.parse(kept[0].value))).toEqual(new Set([old.id, now.id, other.id]));
    });

    it("nothing to tell when both rows agree, or the move is undone", async () => {
      twin("EUW1_1", "new");
      await saveSettings(next);
      expect(await doubtfulGames()).toBe(0);
      await saveSettings({ ...next, puuid: "old" });
      sql.exec("UPDATE matches SET win = 0 WHERE account = 'new'");
      sql.exec("CREATE TRIGGER stop BEFORE UPDATE ON lesson_plans BEGIN SELECT RAISE(ABORT, 'stopped'); END");
      await expect(saveSettings(next)).rejects.toThrow("stopped");
      expect(rows("SELECT key FROM preferences")).toEqual([]);
      expect(await doubtfulGames()).toBe(0);
    });
  });

  it("a draft that would still end up with another account's game: all of it is undone", async () => {
    twin("EUW1_1", "new");
    // Something keeps the link as it was: the draft would be split from its game.
    sql.exec("CREATE TRIGGER stuck BEFORE UPDATE OF match_row ON drafts BEGIN SELECT RAISE(IGNORE); END");
    const before = all();
    await expect(saveSettings(next)).rejects.toThrow(/account/);
    expect(all()).toBe(before);
    expect(triggers()).toEqual(["stuck"]);
  });

  it("what a crash left halfway moves nothing by itself", async () => {
    // Stopped right after the save: the next one is a real change of account.
    const { getDb } = await import("../db/client");
    const db = await getDb();
    const real = sql;
    const died = vi.spyOn(real, "prepare");
    const prepare = DatabaseSync.prototype.prepare;
    let dropped = 0;
    died.mockImplementation((q: string) => {
      if (/^DROP TRIGGER/.test(q) && ++dropped > 1) throw new Error("gone");
      return prepare.call(real, q);
    });
    await saveSettings(next);
    died.mockRestore();
    expect(triggers()).toHaveLength(1);
    await db.execute("UPDATE riot_config SET puuid = 'smurf' WHERE id = 1");
    expect(owners().matches).toEqual(["new", "smurf"]);
    sql.exec("UPDATE riot_config SET puuid = 'new' WHERE id = 1");
    await saveSettings({ ...next, puuid: "newer" });
    expect(owners().matches).toEqual(["newer", "smurf"]);
    expect(triggers()).toEqual([]);
  });

  it("two saves at once: one after the other", async () => {
    await Promise.all([saveSettings(next), saveSettings({ ...next, puuid: "third" })]);
    expect(owners()).toEqual(Object.fromEntries(TABLES.map((t) => [t, ["third", "smurf"]])));
    expect(triggers()).toEqual([]);
  });

  it.each([2, 3, 5])("changed again and again over %i connections, each with its own memory of the schema", async (n) => {
    const folder = mkdtempSync(join(tmpdir(), "account-"));
    const file = join(folder, "pool.db");
    const one = sql;
    one.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    try {
      pool = Array.from({ length: n }, () => new DatabaseSync(file));
      sql = new DatabaseSync(file);
      turn = 0;
      const errors: string[] = [];
      for (let i = 0; i < 40; i++) {
        const puuid = i % 2 ? "old" : "new";
        // A screen that reads meanwhile, on any of them.
        before = () => pool[(i * 7) % n].prepare("SELECT * FROM matches").all();
        await saveSettings({ ...next, puuid }).catch((e: Error) => errors.push(e.message));
        expect(owners().matches).toEqual([puuid, "smurf"]);
      }
      expect(errors).toEqual([]);
      expect(triggers()).toEqual([]);
    } finally {
      for (const c of [...pool, sql]) c.close();
      pool = [];
      before = null;
      sql = one;
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it.each([
    ["removes it", ""],
    ["puts its own", "CREATE TRIGGER move_account AFTER UPDATE OF puuid ON riot_config WHEN OLD.puuid = 'x' BEGIN SELECT 1; END"],
  ])("another window %s halfway: nothing changes, instead of leaving the history behind", async (_, other) => {
    const all0 = all();
    before = (q) => {
      if (q.startsWith("UPDATE riot_config")) sql.exec(`DROP TRIGGER move_account; ${other}`);
    };
    await expect(saveSettings(next)).rejects.toThrow("account not moved").finally(() => (before = null));
    expect(all()).toBe(all0);
    await saveSettings(next);
    expect(owners().matches).toEqual(["new", "smurf"]);
  });

  // Astra's audit of 2912d.
  it.each([
    ["another account", "UPDATE riot_config SET riot_id_name = 'Other', puuid = 'smurf'"],
    ["another key", "UPDATE riot_config SET api_key = 'dpapi:other'"],
  ])("another window saves %s halfway: it stays, and the history with the first one", async (_, other) => {
    const kept = owners();
    before = (q) => {
      if (q.startsWith("UPDATE riot_config")) sql.exec(other);
    };
    await expect(saveSettings(next)).rejects.toThrow("account not moved").finally(() => (before = null));
    expect(owners()).toEqual(kept);
    expect(triggers()).toEqual([]);
    const row = all();
    sql.exec(other);
    expect(all()).toBe(row);
  });

  it("a save that fails doesn't stop the next one", async () => {
    invoke.mockRejectedValueOnce(new Error("CryptProtectData: x"));
    const bad = saveSettings({ ...next, apiKey: KEY });
    const good = saveSettings(next);
    await expect(bad).rejects.toThrow();
    await good;
    expect(owners().matches).toEqual(["new", "smurf"]);
  });
});

it.each([["", ""], ["", "QA"], ["Player", ""]])("no full Riot ID (%j, %j) says nothing: not the same account", async (name, tag) => {
  sql.prepare("UPDATE riot_config SET riot_id_name = $n, riot_id_tag = $t").run({ $n: name, $t: tag });
  const before = owners();
  await saveSettings({ ...next, riotIdName: name, riotIdTag: tag });
  expect(owners()).toEqual(before);
});

it("another Riot ID or server: both histories stay whose they are", async () => {
  const before = owners();
  await saveSettings({ ...next, riotIdName: "Smurf", puuid: "smurf" });
  expect(owners()).toEqual(before);
  await saveSettings({ ...next, puuid: "old" });
  await saveSettings({ ...next, region: "eun1" as never });
  expect(owners()).toEqual(before);
});

it.each([
  ["with an account saved", ""],
  ["with none saved yet", "DELETE FROM riot_config"],
])("a change of account decided before another window saved doesn't undo it: %s", async (_, start) => {
  if (start) sql.exec(start);
  const kept = owners();
  const smurf = { ...next, riotIdName: "Smurf", puuid: "smurf" };
  before = (q) => {
    if (q.startsWith("INSERT INTO riot_config")) sql.exec("INSERT OR REPLACE INTO riot_config VALUES (1, '', 'euw1', 'Other', 'QA', 'other')");
  };
  await expect(saveSettings(smurf)).rejects.toThrow("settings not saved").finally(() => (before = null));
  expect(rows("SELECT riot_id_name, puuid FROM riot_config")).toEqual([{ riot_id_name: "Other", puuid: "other" }]);
  expect(owners()).toEqual(kept);
  await saveSettings(smurf);
  expect(rows("SELECT puuid FROM riot_config")).toEqual([{ puuid: "smurf" }]);
});

it.each([
  ["another account", { riotIdName: "Other", puuid: "other" }],
  ["another key", { puuid: "old", riotIdName: "Player", riotIdTag: "QA", apiKey: "canario-nueva" }],
])("%s saved while an account was being looked up stays", async (_, change) => {
  const from = await loadSettings();
  await saveSettings({ ...next, ...change });
  const kept = all();
  await expect(saveSettings({ ...next, riotIdName: "Smurf", puuid: "smurf" }, from)).rejects.toThrow("another change came first");
  await expect(saveSettings(next, null)).rejects.toThrow("another change came first");
  expect(all()).toBe(kept);
  await saveSettings({ ...next, riotIdName: "Smurf", puuid: "smurf" }, await loadSettings());
  expect(rows("SELECT puuid FROM riot_config")).toEqual([{ puuid: "smurf" }]);
});

it("encrypting a key saved bare doesn't undo a newer one", async () => {
  sql.exec(`UPDATE riot_config SET api_key = '${KEY}'`);
  before = (q) => {
    if (q.startsWith("UPDATE riot_config SET api_key")) sql.exec("UPDATE riot_config SET api_key = 'dpapi:newer'");
  };
  await loadSettings().finally(() => (before = null));
  expect(rows("SELECT api_key FROM riot_config")).toEqual([{ api_key: "dpapi:newer" }]);
});

describe("Windows can't encrypt right now", () => {
  const stored = () => rows("SELECT api_key FROM riot_config")[0].api_key;
  const broken = () => invoke.mockRejectedValue(new Error(`CryptProtectData: ${KEY}`));

  it("the whole save is cancelled: the encrypted key and the account stay", async () => {
    await saveSettings({ ...next, apiKey: "canario-anterior", puuid: "old" });
    const before = all();
    broken();
    const e = (await saveSettings({ ...next, apiKey: KEY }).catch((x: unknown) => x)) as Error;
    expect(e).toBeInstanceOf(Error);
    expect(e.message + e.stack).not.toContain(KEY);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls.flat().map(String))).not.toContain(KEY);
    expect(all()).toBe(before);
    expect(String(stored())).toMatch(/^dpapi:/);
  });

  it("a key it can't read now is not erased by a change of account", async () => {
    await saveSettings({ ...next, apiKey: "canario-anterior", puuid: "old" });
    const before = stored();
    broken();
    expect((await loadSettings())?.apiKey).toBe("");
    await saveSettings(next);
    expect(stored()).toBe(before);
    expect(owners().matches).toEqual(["new", "smurf"]);
  });

  it("a key the player clears is cleared", async () => {
    await saveSettings({ ...next, apiKey: "canario-anterior", puuid: "old" });
    await saveSettings({ ...next, puuid: "old" });
    expect(stored()).toBe("");
  });

  it("one an older version saved bare still loads, and nothing is written", async () => {
    sql.exec(`UPDATE riot_config SET api_key = '${KEY}'`);
    broken();
    expect((await loadSettings())?.apiKey).toBe(KEY);
    expect(stored()).toBe(KEY);
  });
});
