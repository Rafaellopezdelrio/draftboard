import type { ChampionDb } from "../types/champion";

/** How good a loaded tier list is: 0 nothing, 1 built-in numbers, 2 another
 * list standing in for the chosen one, 3 the chosen one. */
export function listGrade(db: ChampionDb): number {
  if (db.meta.length === 0) return 0;
  if (db.metaSourceUsed === "static") return 1;
  const asked = db.metaSourceUsed === db.metaSourceRequested || db.metaSourceUsed === "opggRank";
  return db.metaSavedAt || !asked ? 2 : 3;
}
