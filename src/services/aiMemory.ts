// Persistent AI memory — stores observations across sessions so the AI
// references past patterns ("you struggled with this 5 games ago").

import { getDb, isTauri } from "../db/client";
import { currentAccount, ownerOf } from "./currentAccount";

export type MemoryKind = "observation" | "advice" | "pattern" | "goal";

export interface AiMemory {
  id?: number;
  kind: MemoryKind;
  category?: string;
  content: string;
  matchId?: string;
  championId?: number;
  createdTsMs: number;
  expiresTsMs?: number;
}

/** `account`: whose it is, taken when the work started: an AI answer can arrive
 *  after the player has switched account. */
export async function saveMemory(
  m: Omit<AiMemory, "id" | "createdTsMs"> & { createdTsMs?: number; account: string | null }
): Promise<void> {
  if (!isTauri()) return;
  const db = await getDb();
  await db.execute(
    `INSERT INTO ai_memory (kind, category, content, match_id, champion_id, created_ts_ms, expires_ts_ms, account)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      m.kind,
      m.category ?? null,
      m.content,
      m.matchId ?? null,
      m.championId ?? null,
      m.createdTsMs ?? Date.now(),
      m.expiresTsMs ?? null,
      ownerOf(m.account),
    ]
  );
  // Keep the account's newest MAX_MEMORIES; nothing else ever trimmed this
  // table. The ones without an account are never deleted.
  await db.execute(
    `DELETE FROM ai_memory
     WHERE account = $1
       AND id NOT IN (SELECT id FROM ai_memory WHERE account = $1 ORDER BY created_ts_ms DESC LIMIT $2)`,
    [ownerOf(m.account), MAX_MEMORIES]
  );
}

const MAX_MEMORIES = 200;

/** Memories of `account` (the app's current one by default). The ones from
 *  before accounts were kept are never read. */
export async function recentMemories(limit = 30, account?: string | null): Promise<AiMemory[]> {
  if (!isTauri()) return [];
  const db = await getDb();
  const who = account === undefined ? await currentAccount() : account;
  const now = Date.now();
  const rows = await db.select<
    Array<{
      id: number;
      kind: string;
      category: string | null;
      content: string;
      match_id: string | null;
      champion_id: number | null;
      created_ts_ms: number;
      expires_ts_ms: number | null;
    }>
  >(
    `SELECT * FROM ai_memory
     WHERE (expires_ts_ms IS NULL OR expires_ts_ms > $1) AND account = $3
     ORDER BY created_ts_ms DESC
     LIMIT $2`,
    [now, limit, ownerOf(who)]
  );
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as MemoryKind,
    category: r.category ?? undefined,
    content: r.content,
    matchId: r.match_id ?? undefined,
    championId: r.champion_id ?? undefined,
    createdTsMs: r.created_ts_ms,
    expiresTsMs: r.expires_ts_ms ?? undefined,
  }));
}

export async function memoriesByCategory(category: string, limit: number, account: string | null): Promise<AiMemory[]> {
  if (!isTauri()) return [];
  const db = await getDb();
  const rows = await db.select<
    Array<{
      id: number;
      kind: string;
      category: string | null;
      content: string;
      created_ts_ms: number;
    }>
  >(
    `SELECT id, kind, category, content, created_ts_ms FROM ai_memory
     WHERE category = $1 AND account = $3
     ORDER BY created_ts_ms DESC
     LIMIT $2`,
    [category, limit, ownerOf(account)]
  );
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as MemoryKind,
    category: r.category ?? undefined,
    content: r.content,
    createdTsMs: r.created_ts_ms,
  }));
}

/**
 * Build a compact context string from recent memories that the AI can prepend
 * to its system prompt — gives it persistent memory across sessions.
 */
export async function buildMemoryContext(maxItems: number, account: string | null): Promise<string> {
  const memories = await recentMemories(maxItems, account);
  if (memories.length === 0) return "";
  const lines = memories.map((m) => {
    const prefix =
      m.kind === "pattern"
        ? "PATRÓN"
        : m.kind === "goal"
          ? "OBJETIVO"
          : m.kind === "advice"
            ? "CONSEJO PASADO"
            : "OBSERVACIÓN";
    return `- [${prefix}${m.category ? `/${m.category}` : ""}] ${m.content}`;
  });
  return `\nMEMORIA DE SESIONES PASADAS (refiérete a ella si es relevante):\n${lines.join("\n")}`;
}
