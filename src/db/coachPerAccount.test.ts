// Migration 015 only adds a column: every memory, chat, message and plan stays
// as it was, and none is given an owner.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

// Vite doesn't know node:sqlite, so ask Node for it.
const { DatabaseSync } = (
  process as unknown as { getBuiltinModule(id: string): typeof import("node:sqlite") }
).getBuiltinModule("node:sqlite");

it("migration 015 keeps every row and gives none an owner", () => {
  const dir = resolve(process.cwd(), "src/db/migrations");
  const files = readdirSync(dir).filter((n) => n.endsWith(".sql")).sort();
  const file = (n: string) => readFileSync(resolve(dir, n), "utf8");
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON");
  for (const f of files.filter((n) => n < "015")) sql.exec(file(f));
  sql.exec(`
    INSERT INTO ai_memory VALUES (3,'advice','vision','más pinks','EUW1_1',103,10,NULL), (9,'goal',NULL,'x',NULL,NULL,11,99);
    INSERT INTO ai_advice_feedback VALUES (1,3,1,12);
    INSERT INTO chat_conversations VALUES (5,'¿Qué juego?',1,2);
    INSERT INTO chat_messages VALUES (8,5,'user','hola',1), (9,5,'assistant','Ahri',2);
    INSERT INTO lesson_plans VALUES (2,1,NULL,'aggressive','Día 1',1);`);
  const tables = ["ai_memory", "ai_advice_feedback", "chat_conversations", "chat_messages", "lesson_plans"];
  const all = () => tables.map((t) => sql.prepare(`SELECT * FROM ${t} ORDER BY id`).all().map((r) => ({ ...r })));
  const before = all();
  sql.exec(`BEGIN; ${file("015_coach_per_account.sql")} COMMIT;`);
  const owned = new Set(["ai_memory", "chat_conversations", "lesson_plans"]);
  expect(all()).toEqual(before.map((rows, i) => rows.map((r) => (owned.has(tables[i]) ? { ...r, account: null } : r))));
  expect(sql.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
});
