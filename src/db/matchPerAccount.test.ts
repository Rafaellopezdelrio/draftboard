// Migration 014 copies `matches` and `drafts` into new tables: nothing the user
// has stored may change on the way.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

// Vite doesn't know node:sqlite, so ask Node for it.
const { DatabaseSync } = (
  process as unknown as { getBuiltinModule(id: string): typeof import("node:sqlite") }
).getBuiltinModule("node:sqlite");

const dir = resolve(process.cwd(), "src/db/migrations");
const files = readdirSync(dir).filter((n) => n.endsWith(".sql")).sort();
const file = (n: string) => readFileSync(resolve(dir, n), "utf8");
const MATCH = "match_id, champion_id, win, kills, deaths, assists, cs, duration_sec, end_ts_ms, queue_id, position, opponent_champion_id, vision_score, gold_earned, account";
const DRAFT = "id, ts_ms, ally_keys, enemy_keys, banned_keys, picked_key, suggested_keys, followed_suggestion, match_id, team_mode, team_style, game_id, account";

let sql: InstanceType<typeof DatabaseSync>;
const all = (q: string) => sql.prepare(q).all().map((r) => ({ ...r }));
/** Like the app: one transaction, foreign keys on. */
const migrate = () => sql.exec(`BEGIN; ${file("014_match_per_account.sql")} COMMIT;`);

beforeEach(() => {
  sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON");
  for (const f of files.filter((n) => n < "014")) sql.exec(file(f));
  sql.exec(`
    INSERT INTO matches (${MATCH}) VALUES
      ('EUW1_1',103,1,1,2,3,100,1800,5000,420,'MIDDLE',157,20,9000,'main'),
      ('LCU_2',64,0,1,2,3,100,0,4000,450,'',0,NULL,NULL,'main'),
      ('NA1_1',1,1,0,0,0,0,150,3000,440,'TOP',2,0,0,'smurf'),
      ('EUW1_9',5,1,1,2,3,100,1800,2000,420,'JUNGLE',0,NULL,NULL,NULL);
    INSERT INTO drafts (${DRAFT}) VALUES
      (3,100,'1,2','3','4','103','103,1',1,'EUW1_1',1,'poke',1,'main'),
      (4,101,'','','',NULL,'',0,NULL,NULL,NULL,0,'main'),
      (7,102,'5','6','7','64','1,2,3',0,'LCU_2',NULL,NULL,NULL,NULL),
      (12,103,'ñ','6','7','5','1',0,NULL,0,NULL,NULL,NULL);`);
});

describe("migration 014", () => {
  it("keeps every game and every draft exactly as it was, ids included", () => {
    const games = all(`SELECT ${MATCH} FROM matches ORDER BY match_id`);
    const drafts = all(`SELECT ${DRAFT} FROM drafts ORDER BY id`);
    migrate();
    expect(all(`SELECT ${MATCH} FROM matches ORDER BY match_id`)).toEqual(games);
    expect(all(`SELECT ${DRAFT} FROM drafts ORDER BY id`)).toEqual(drafts);
    expect(all("PRAGMA foreign_key_check")).toEqual([]);
    expect(all("PRAGMA integrity_check")).toEqual([{ integrity_check: "ok" }]);
    // Each link still points at the same game.
    expect(all("SELECT d.id, m.match_id FROM drafts d JOIN matches m ON m.id = d.match_row ORDER BY d.id")).toEqual([
      { id: 3, match_id: "EUW1_1" }, { id: 7, match_id: "LCU_2" },
    ]);
  });

  it("new drafts carry on from the last id", () => {
    migrate();
    sql.exec("INSERT INTO drafts (ts_ms, ally_keys, enemy_keys, banned_keys, suggested_keys, followed_suggestion) VALUES (1,'','','','',0)");
    expect(all("SELECT max(id) AS id FROM drafts")).toEqual([{ id: 13 }]);
  });

  it("a game fits once per account, and saving it again replaces only that copy", () => {
    migrate();
    const save = (account: string, kills: number) =>
      sql.exec(`INSERT OR REPLACE INTO matches (${MATCH}) VALUES ('EUW1_1',103,1,${kills},2,3,100,1800,5000,420,'MIDDLE',157,20,9000,'${account}')`);
    save("friend", 7);
    save("friend", 8);
    expect(all("SELECT account, kills FROM matches WHERE match_id = 'EUW1_1' ORDER BY account")).toEqual([
      { account: "friend", kills: 8 }, { account: "main", kills: 1 },
    ]);
  });

  it("works on an empty database (clean install)", () => {
    sql = new DatabaseSync(":memory:");
    sql.exec("PRAGMA foreign_keys = ON");
    for (const f of files) sql.exec(`BEGIN; ${file(f)} COMMIT;`);
    expect(all("SELECT count(*) AS n FROM matches")).toEqual([{ n: 0 }]);
  });
});
