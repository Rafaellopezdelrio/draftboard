// AI coach chat history. The chat used to live only in component state (gone
// on close); this persists conversations + messages (migration 008) so the
// user can search past chats and resume a topic. Mirrors the matchRepo/
// draftsRepo access pattern (getDb + execute/select, no-op outside Tauri).

import { getDb, isTauri } from "../db/client";
import { archivedSql, currentAccount, ownerOf } from "./currentAccount";
import type { ChatMessage } from "./aiChat";

export interface ConversationMeta {
  id: number;
  title: string;
  updatedTsMs: number;
}

type ConversationRow = { id: number; title: string; updated_ts_ms: number };

const metaOf = (r: ConversationRow): ConversationMeta => ({
  id: r.id,
  title: r.title,
  updatedTsMs: r.updated_ts_ms,
});

/** Derive a short conversation title from the first user message. */
export function titleFromFirstMessage(text: string): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > 60 ? `${oneLine.slice(0, 57)}…` : oneLine || "Conversación";
}

/** Create a conversation of that account. Returns the new id, or 0 outside Tauri. */
export async function createConversation(title: string, account: string | null): Promise<number> {
  if (!isTauri()) return 0;
  const db = await getDb();
  const now = Date.now();
  const r = await db.execute(
    `INSERT INTO chat_conversations (title, created_ts_ms, updated_ts_ms, account)
     VALUES ($1, $2, $2, $3)`,
    [titleFromFirstMessage(title), now, ownerOf(account)]
  );
  return Number(r.lastInsertId ?? 0);
}

/** Append one message + bump the conversation's updated_ts (for ordering).
 *  Throws, writing nothing, unless the conversation is `account`'s. */
export async function appendMessage(
  conversationId: number,
  role: ChatMessage["role"],
  content: string,
  account: string | null
): Promise<void> {
  if (!isTauri() || conversationId <= 0) return;
  const db = await getDb();
  const now = Date.now();
  const r = await db.execute(
    `INSERT INTO chat_messages (conversation_id, role, content, ts_ms)
     SELECT id, $2, $3, $4 FROM chat_conversations WHERE id = $1 AND account = $5`,
    [conversationId, role, content, now, ownerOf(account)]
  );
  if (r.rowsAffected === 0) throw new Error("not this account's conversation");
  await db.execute(
    `UPDATE chat_conversations SET updated_ts_ms = $1 WHERE id = $2 AND account = $3`,
    [now, conversationId, ownerOf(account)]
  );
}

/** The current account's conversations, most recently updated first. */
export async function listConversations(limit = 50): Promise<ConversationMeta[]> {
  if (!isTauri()) return [];
  const db = await getDb();
  const rows = await db.select<ConversationRow[]>(
    `SELECT id, title, updated_ts_ms FROM chat_conversations
     WHERE account = $2 ORDER BY updated_ts_ms DESC LIMIT $1`,
    [limit, ownerOf(await currentAccount())]
  );
  return rows.map(metaOf);
}

/** The archive: conversations nobody knows the account of. Only here. */
export async function archivedConversations(): Promise<ConversationMeta[]> {
  if (!isTauri()) return [];
  const db = await getDb();
  const rows = await db.select<ConversationRow[]>(
    `SELECT id, title, updated_ts_ms FROM chat_conversations
     WHERE ${archivedSql(1)} ORDER BY updated_ts_ms DESC`,
    [ownerOf(await currentAccount())]
  );
  return rows.map(metaOf);
}

/** Move an archived conversation to `account`, the one the player confirmed.
 *  False, changing nothing, if it isn't in the archive or the app has moved on
 *  to another account. */
export async function assignConversation(id: number, account: string): Promise<boolean> {
  if (!isTauri() || !account || account !== (await currentAccount())) return false;
  const db = await getDb();
  const r = await db.execute(
    `UPDATE chat_conversations SET account = $1 WHERE id = $2 AND ${archivedSql(1)}`,
    [account, id]
  );
  return r.rowsAffected > 0;
}

/** Messages of an archived conversation, to tell whose it is. */
export const loadArchivedMessages = (id: number) => messagesOf(id, archivedSql(2));

/** Load the messages of one of the current account's conversations in send
 *  order; empty for any other. */
export const loadMessages = (id: number) => messagesOf(id, "account = $2");


async function messagesOf(conversationId: number, whose: string): Promise<ChatMessage[]> {
  if (!isTauri() || conversationId <= 0) return [];
  const db = await getDb();
  const rows = await db.select<Array<{ role: string; content: string }>>(
    `SELECT role, content FROM chat_messages
     WHERE conversation_id IN (SELECT id FROM chat_conversations WHERE id = $1 AND ${whose})
     ORDER BY ts_ms ASC, id ASC`,
    [conversationId, ownerOf(await currentAccount())]
  );
  return rows.map((r) => ({
    role: r.role === "user" ? "user" : "assistant",
    content: r.content,
  }));
}

/** Conversations of the same list whose TITLE or any MESSAGE matches the query (LIKE). Empty query → the plain recent list. */
export async function searchConversations(
  query: string,
  limit = 50
): Promise<ConversationMeta[]> {
  const q = query.trim();
  if (!q) return listConversations(limit);
  if (!isTauri()) return [];
  const db = await getDb();
  const like = `%${q}%`;
  const rows = await db.select<ConversationRow[]>(
    `SELECT id, title, updated_ts_ms FROM chat_conversations
       WHERE account = $3
         AND (title LIKE $1
              OR id IN (SELECT conversation_id FROM chat_messages WHERE content LIKE $1))
     ORDER BY updated_ts_ms DESC LIMIT $2`,
    [like, limit, ownerOf(await currentAccount())]
  );
  return rows.map(metaOf);
}

/** Delete one of the current account's conversations + its messages (manual
 *  cascade — we don't rely on PRAGMA foreign_keys being on). */
export async function deleteConversation(conversationId: number): Promise<void> {
  if (!isTauri() || conversationId <= 0) return;
  const db = await getDb();
  const mine = [conversationId, ownerOf(await currentAccount())];
  await db.execute(
    `DELETE FROM chat_messages
     WHERE conversation_id IN (SELECT id FROM chat_conversations WHERE id = $1 AND account = $2)`,
    mine
  );
  await db.execute(`DELETE FROM chat_conversations WHERE id = $1 AND account = $2`, mine);
}
