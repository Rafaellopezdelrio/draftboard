import { getDb, isTauri } from "../db/client";
import { archivedSql, currentAccount, ownerOf } from "./currentAccount";

export interface LessonPlan {
  id?: number;
  createdTsMs: number;
  weakestArea: string | null;
  archetype: string | null;
  planText: string;
  completed: boolean;
}

/** `account`: whose games the plan was made from. */
export async function saveLessonPlan(
  plan: Omit<LessonPlan, "id"> & { account: string | null }
): Promise<number> {
  if (!isTauri()) return 0;
  const db = await getDb();
  const result = await db.execute(
    `INSERT INTO lesson_plans (created_ts_ms, weakest_area, archetype, plan_text, completed, account)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [
      plan.createdTsMs,
      plan.weakestArea,
      plan.archetype,
      plan.planText,
      plan.completed ? 1 : 0,
      ownerOf(plan.account),
    ]
  );
  return Number(result.lastInsertId ?? 0);
}

/** The current account's plans, newest first. */
export const recentLessonPlans = (limit = 10) => plansOf("account = $2", limit);

/** The archive: plans nobody knows the account of. Only here. */
export const archivedLessonPlans = () => plansOf(archivedSql(2), -1);

/** Move an archived plan to `account`, the one the player confirmed. False,
 *  changing nothing, if it isn't in the archive or the app has moved on to
 *  another account. */
export async function assignLessonPlan(id: number, account: string): Promise<boolean> {
  if (!isTauri() || !account || account !== (await currentAccount())) return false;
  const db = await getDb();
  const r = await db.execute(
    `UPDATE lesson_plans SET account = $1 WHERE id = $2 AND ${archivedSql(1)}`,
    [account, id]
  );
  return r.rowsAffected > 0;
}

async function plansOf(whose: string, limit: number): Promise<LessonPlan[]> {
  if (!isTauri()) return [];
  const db = await getDb();
  const rows = await db.select<
    Array<{
      id: number;
      created_ts_ms: number;
      weakest_area: string | null;
      archetype: string | null;
      plan_text: string;
      completed: number;
    }>
  >(
    `SELECT * FROM lesson_plans WHERE ${whose} ORDER BY created_ts_ms DESC LIMIT $1`,
    [limit, ownerOf(await currentAccount())]
  );
  return rows.map((r) => ({
    id: r.id,
    createdTsMs: r.created_ts_ms,
    weakestArea: r.weakest_area,
    archetype: r.archetype,
    planText: r.plan_text,
    completed: r.completed === 1,
  }));
}

/** Only if it is the current account's. */
export async function markLessonPlanCompleted(id: number): Promise<void> {
  if (!isTauri()) return;
  const db = await getDb();
  await db.execute("UPDATE lesson_plans SET completed = 1 WHERE id = $1 AND account = $2", [
    id,
    ownerOf(await currentAccount()),
  ]);
}
