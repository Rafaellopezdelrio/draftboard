// What the coach keeps (memory, chats, training plans) against real SQLite with
// every migration applied: two accounts on the same PC never see each other's.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { DatabaseSync as Sqlite } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LeakReport } from "../engine/leakEngine";

// Vite doesn't know node:sqlite, so ask Node for it.
const { DatabaseSync } = (
  process as unknown as { getBuiltinModule(id: string): typeof import("node:sqlite") }
).getBuiltinModule("node:sqlite");

const h = vi.hoisted(() => ({ db: null as unknown, account: null as string | null, ai: async () => "" }));
vi.mock("../db/client", () => ({ isTauri: () => true, getDb: async () => h.db }));
vi.mock("./settingsRepo", () => ({
  loadSettings: async () => ({ apiKey: "", region: "euw1", riotIdName: "x", riotIdTag: "EUW", puuid: h.account ?? undefined }),
}));
vi.mock("./aiProvider", async (orig) => ({ ...(await orig<typeof import("./aiProvider")>()), callAi: () => h.ai() }));

import { aiLessonPlan } from "./aiCoach";
import { buildMemoryContext, recentMemories, saveMemory } from "./aiMemory";
import {
  appendMessage,
  archivedConversations,
  assignConversation,
  createConversation,
  deleteConversation,
  listConversations,
  loadArchivedMessages,
  loadMessages,
  searchConversations,
} from "./chatRepo";
import { recordLeak } from "./leakMemory";
import { archivedLessonPlans, assignLessonPlan, markLessonPlanCompleted, recentLessonPlans, saveLessonPlan } from "./lessonPlanRepo";

let sql: Sqlite;
const as = (account: string | null) => (h.account = account);
const count = (table: string, where = "1=1") => Number(sql.prepare(`SELECT count(*) n FROM ${table} WHERE ${where}`).get()!.n);
const remember = (content: string, at = 1) => saveMemory({ kind: "advice", content, createdTsMs: at, account: h.account });
const memories = async () => (await recentMemories()).map((m) => m.content);
const talk = async (text: string) => {
  const id = await createConversation(text, h.account);
  await appendMessage(id, "user", text, h.account);
  return id;
};
const chats = async () => (await listConversations()).map((c) => c.title);
const plan = (planText: string, createdTsMs = 1) =>
  saveLessonPlan({ createdTsMs, weakestArea: null, archetype: null, planText, completed: false, account: h.account });
const plans = async () => (await recentLessonPlans()).map((p) => p.planText);
/** Rows as every version before this one stored them. */
const legacy = () =>
  sql.exec(`
    INSERT INTO ai_memory (kind, content, created_ts_ms) VALUES ('goal', 'old goal', 99);
    INSERT INTO chat_conversations (id, title, created_ts_ms, updated_ts_ms) VALUES (50, 'old chat', 9e15, 9e15);
    INSERT INTO chat_messages (conversation_id, role, content, ts_ms) VALUES (50, 'user', 'old question', 9e15);
    INSERT INTO lesson_plans (created_ts_ms, plan_text) VALUES (9e15, 'old plan');`);

beforeEach(() => {
  as("main");
  h.ai = async () => "ok";
  sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON");
  const dir = resolve(process.cwd(), "src/db/migrations");
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) sql.exec(readFileSync(resolve(dir, f), "utf8"));
  const bind = (p: unknown[] = []) => Object.fromEntries(p.map((v, i) => [`$${i + 1}`, v])) as Record<string, string>;
  h.db = {
    select: async (q: string, p?: unknown[]) => sql.prepare(q).all(bind(p)).map((r) => ({ ...r })),
    execute: async (q: string, p?: unknown[]) => {
      const r = sql.prepare(q).run(bind(p));
      return { lastInsertId: Number(r.lastInsertRowid), rowsAffected: Number(r.changes) };
    },
  };
});

describe("two accounts on the same PC", () => {
  it("the coach only remembers the account it is talking to", async () => {
    await remember("main dies to ganks");
    as("smurf");
    expect(await memories()).toEqual([]);
    expect(await buildMemoryContext(8, "smurf")).toBe("");
    await remember("smurf misses minions");
    expect(await memories()).toEqual(["smurf misses minions"]);
    as("main");
    expect(await memories()).toEqual(["main dies to ganks"]);
    expect(await buildMemoryContext(8, "main")).not.toContain("smurf");
  });

  it("the main's worst habit isn't compared with the smurf's", async () => {
    const leak = (key: string) => ({ macro: false, topLeak: { key, label: key, insight: "x" } }) as unknown as LeakReport;
    expect(await recordLeak(leak("deaths"), "main")).toBeNull();
    as("smurf");
    expect(await recordLeak(leak("vision"), "smurf")).toBeNull();
    as("main");
    expect(await recordLeak(leak("deaths"), "main")).toBeNull();
    expect(count("ai_memory")).toBe(2);
  });

  it("an account's 200-memory limit never deletes another's, nor the ones without an account", async () => {
    legacy();
    await remember("main's only one");
    as("smurf");
    for (let i = 0; i < 205; i++) await remember(`smurf ${i}`, 1000 + i);
    expect(count("ai_memory", "content LIKE 'smurf%'")).toBe(200);
    expect(count("ai_memory", "content IN ('old goal', 'main''s only one')")).toBe(2);
  });

  it("chats and their search are apart", async () => {
    await talk("main asks about Yasuo");
    as("smurf");
    expect(await chats()).toEqual([]);
    expect(await searchConversations("yasuo")).toEqual([]);
    await talk("smurf asks about Yasuo");
    expect(await chats()).toEqual(["smurf asks about Yasuo"]);
    as("main");
    expect((await searchConversations("yasuo")).map((c) => c.title)).toEqual(["main asks about Yasuo"]);
  });

  it("training plans are apart", async () => {
    await plan("main plan");
    as("smurf");
    expect(await plans()).toEqual([]);
    await plan("smurf plan");
    as("main");
    expect(await plans()).toEqual(["main plan"]);
  });

  it("an answer that arrives after the switch is kept for the account that asked", async () => {
    const chat = await talk("main question");
    h.ai = async () => (as("smurf"), "Día 1: ...");
    await aiLessonPlan({ provider: "groq", apiKey: "", weakestArea: "vision", archetype: "x", recentMatches: [], account: "main" });
    await appendMessage(chat, "assistant", "late reply", "main");
    expect(h.account).toBe("smurf");
    expect(await memories()).toEqual([]);
    expect(await chats()).toEqual([]);
    as("main");
    expect(await memories()).toHaveLength(1);
    expect(await loadMessages(chat)).toHaveLength(2);
  });
});

describe("by id", () => {
  it("another account's chat can't be read, written or deleted", async () => {
    const id = await talk("main chat");
    as("smurf");
    expect(await loadMessages(id)).toEqual([]);
    await appendMessage(id, "user", "intruder", "smurf").catch(() => {});
    await deleteConversation(id);
    as("main");
    expect(await loadMessages(id)).toEqual([{ role: "user", content: "main chat" }]);
    expect(await chats()).toEqual(["main chat"]);
    await deleteConversation(id);
    expect([count("chat_messages"), count("chat_conversations")]).toEqual([0, 0]);
  });

  it("another account's plan can't be marked as done", async () => {
    const id = await plan("main plan");
    as("smurf");
    await markLessonPlanCompleted(id).catch(() => {});
    expect(count("lesson_plans", "completed = 1")).toBe(0);
    as("main");
    await markLessonPlanCompleted(id);
    expect(count("lesson_plans", "completed = 1")).toBe(1);
  });

  it("nor can a chat or plan without an owner", async () => {
    legacy();
    const planId = Number(sql.prepare("SELECT id FROM lesson_plans").get()!.id);
    for (const who of ["main", null]) {
      as(who);
      expect(await loadMessages(50)).toEqual([]);
      await appendMessage(50, "user", "I go on with it", who).catch(() => {});
      await deleteConversation(50);
      await markLessonPlanCompleted(planId).catch(() => {});
    }
    expect([count("chat_messages"), count("chat_conversations", "account IS NULL")]).toEqual([1, 1]);
    expect(count("lesson_plans", "account IS NULL AND completed = 0")).toBe(1);
  });
});

describe("records from before accounts were kept", () => {
  it("are kept, out of every account's history, search and coach", async () => {
    legacy();
    for (const account of ["main", "smurf"]) {
      as(account);
      await talk(`${account} chat`);
      await plan(`${account} plan`);
      await remember(`${account} memory`);
    }
    for (const account of ["main", "smurf"]) {
      as(account);
      expect(await chats()).toEqual([`${account} chat`]);
      expect(await searchConversations("old")).toEqual([]);
      expect(await plans()).toEqual([`${account} plan`]);
      expect(await memories()).toEqual([`${account} memory`]);
    }
    expect(count("ai_memory", "content = 'old goal' AND account IS NULL")).toBe(1);
  });

  it("nor are they shown or used when the app has no account", async () => {
    legacy();
    await talk("main chat");
    await remember("main memory");
    as(null);
    const id = await talk("no account yet");
    await appendMessage(id, "assistant", "reply", null);
    await plan("no account plan");
    await remember("no account memory");
    expect(await chats()).toEqual(["no account yet"]);
    expect(await loadMessages(id)).toHaveLength(2);
    expect(await plans()).toEqual(["no account plan"]);
    expect(await memories()).toEqual(["no account memory"]);
    as("main");
    expect(await chats()).toEqual(["main chat"]);
    expect(await plans()).toEqual([]);
  });

  it("the archive holds them, and only them, whichever account is on", async () => {
    legacy();
    await talk("main chat");
    await plan("main plan");
    for (const who of ["main", "smurf", null]) {
      as(who);
      expect((await archivedConversations()).map((c) => c.title)).toEqual(["old chat"]);
      expect((await archivedLessonPlans()).map((p) => p.planText)).toEqual(["old plan"]);
      expect(await loadArchivedMessages(50)).toEqual([{ role: "user", content: "old question" }]);
      expect(await loadArchivedMessages(51)).toEqual([]); // main's own chat isn't readable from here
    }
  });

  it("what was made with no account goes to the archive once there is one", async () => {
    as(null);
    await talk("no account yet");
    await plan("no account plan");
    expect(await archivedConversations()).toEqual([]);
    as("main");
    expect((await archivedConversations()).map((c) => c.title)).toEqual(["no account yet"]);
    expect((await archivedLessonPlans()).map((p) => p.planText)).toEqual(["no account plan"]);
  });

  it("one moves only to the account that is on, and never from another", async () => {
    legacy();
    const mine = await talk("main chat");
    const myPlan = await plan("main plan");
    const oldPlan = Number(sql.prepare("SELECT id FROM lesson_plans WHERE account IS NULL").get()!.id);
    // asked for main, but the app is already on the smurf
    as("smurf");
    expect(await assignConversation(50, "main")).toBe(false);
    expect(await assignLessonPlan(oldPlan, "main")).toBe(false);
    // the smurf can't take main's
    expect(await assignConversation(mine, "smurf")).toBe(false);
    expect(await assignLessonPlan(myPlan, "smurf")).toBe(false);
    as(null);
    expect(await assignConversation(50, "")).toBe(false);
    expect(count("chat_conversations", "account IS NULL")).toBe(1);

    as("main");
    expect(await assignConversation(50, "main")).toBe(true);
    expect(await assignLessonPlan(oldPlan, "main")).toBe(true);
    expect(await chats()).toEqual(["old chat", "main chat"]);
    expect(await loadMessages(50)).toHaveLength(1);
    expect(await plans()).toEqual(["old plan", "main plan"]);
    expect(await archivedConversations()).toEqual([]);
    as("smurf");
    expect(await chats()).toEqual([]);
    expect(await archivedConversations()).toEqual([]);
  });
});
