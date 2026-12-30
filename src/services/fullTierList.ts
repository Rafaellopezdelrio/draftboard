// Every (champion, lane) op.gg has for a rank, for the Tier List screen only.
// Recommendations keep reading db.meta, which holds each champion's main lane:
// rare picks shown here must never become suggestions.
import type { ChampionDb, MetaTier, Role } from "../types/champion";
import { lanePickRates } from "../engine/blindPicks";
import { fetchProxyJson } from "./proxyFetch";
import { getRiotProxyUrl } from "./riotApi";
import { TIER_ROW } from "./opggMeta";
import { isNum, isText, listOf, optional, shape } from "./answer";

export interface FullTierList {
  meta: MetaTier[];
  /** Champions op.gg did not answer for (not those it has no data for). */
  missing: string[];
  /** Patch op.gg says these numbers are of ("16.24"), when it says one. */
  patch?: string;
  /** A reload did not bring a list as good: this is the one from before. */
  old?: boolean;
}

interface FullPart {
  patch?: string;
  rows: Array<{
    id?: number;
    name: string;
    lane: string;
    tier: MetaTier["tier"];
    winRate: number;
    exactWinRate?: number;
    pickRate: number;
    banRate: number;
    games: number;
  }>;
  noData: string[];
}

const isIndex = shape({ parts: listOf(listOf(isText), 1) });
const isPart = shape({
  patch: optional(isText),
  rows: listOf(shape({ ...TIER_ROW, id: optional(isNum), lane: isText, games: isNum })),
  noData: listOf(isText),
});

const ROLES: Record<string, Role> = { top: "TOP", mid: "MIDDLE", jungle: "JUNGLE", adc: "BOTTOM", support: "UTILITY" };
const PART_TIMEOUT_MS = 25_000;
const KEEP_MS = 60 * 60 * 1000;
/** Games of the same rows, one list against the other, above which they are of
 * two patches: op.gg counts from zero on each patch, and neither list is more
 * than a day old. */
const OTHER_PATCH_RATIO = 3;
const kept = new Map<string, { at: number; gamePatch: string; list: FullTierList }>();

/** Rank whose full list belongs with `db.meta`; null when `db.meta` is not a
 * live op.gg list. op.gg's general list is its Emerald+ one. */
export function fullListTier(db: ChampionDb, chosenTier: string): string | null {
  if (db.metaSourceUsed === "opggRank") return db.metaFilters?.tier ?? chosenTier;
  return db.metaSourceUsed === "opgg" && !db.metaSavedAt ? "emerald_plus" : null;
}

/**
 * The full list that goes with `db`. Never older than `db` itself: "Reload
 * list" and a new patch bring a new db, and with it a new full list. If that
 * one fails or comes with more gaps, the one from before stays, marked `old`.
 * Throws when there is nothing to show.
 */
export async function fetchFullTierList(db: ChampionDb, tier: string): Promise<FullTierList> {
  const hit = kept.get(tier);
  if (hit && hit.at >= db.fetchedAt && Date.now() - hit.at < KEEP_MS) return hit.list;
  const before = hit?.gamePatch === db.patch ? { ...hit.list, old: true } : null;
  const at = Date.now();
  try {
    const list = await askFullTierList(tier, db.patch.split(".").slice(0, 2).join("."));
    if (list.missing.length === 0) kept.set(tier, { at, gamePatch: db.patch, list });
    else if (before && before.patch === list.patch) return before;
    return list;
  } catch (e) {
    if (before) return before;
    throw e;
  }
}

/** Throws when no part arrives. A part that fails is told in `missing`. */
async function askFullTierList(tier: string, gamePatch: string): Promise<FullTierList> {
  const proxyUrl = getRiotProxyUrl();
  if (!proxyUrl) throw new Error("no proxy");
  const url = `${proxyUrl}/opgg/tierlist-full?tier=${encodeURIComponent(tier)}&patch=${encodeURIComponent(gamePatch)}`;
  const { parts } = await withTimeout(fetchProxyJson<{ parts: string[][] }>(url, isIndex));
  const answers = await Promise.allSettled(
    parts.map((_, i) => withTimeout(fetchProxyJson<FullPart>(`${url}&part=${i}`, isPart)))
  );
  const meta: MetaTier[] = [];
  const answered = new Set<string>();
  const unknown = new Set<string>();
  const arrived = answers.flatMap((a) => (a.status === "fulfilled" ? [a.value] : []));
  const patch = arrived.map((p) => p.patch ?? "").reduce((x, y) => (!x || newer(y, x) ? y : x), "");
  for (const part of arrived) {
    // Two patches never share the screen: the older part did not arrive.
    if (newer(patch, part.patch ?? "")) continue;
    for (const n of part.noData) answered.add(n);
    for (const r of part.rows) {
      const role = ROLES[r.lane];
      if (!role) continue;
      if (!r.id) {
        unknown.add(r.name); // too new for the server's champion index
        continue;
      }
      answered.add(r.name);
      meta.push({
        championKey: String(r.id),
        role,
        tier: r.tier,
        winRate: r.winRate,
        pickRate: r.pickRate,
        banRate: r.banRate,
        games: r.games,
        ...(r.exactWinRate !== undefined ? { exactWinRate: r.exactWinRate } : {}),
      });
    }
  }
  if (meta.length === 0) throw new Error("no rows");
  const missing = [...parts.flat().filter((n) => !answered.has(n)), ...unknown];
  return { meta, missing, ...(patch ? { patch } : {}) };
}

/** By number (16.9 is older than 16.24). False when either is unknown. */
function newer(a: string, b: string): boolean {
  if (!a || !b) return false;
  const [aMajor, aMinor] = a.split(".").map(Number);
  const [bMajor, bMinor] = b.split(".").map(Number);
  return (aMajor - bMajor || aMinor - bMinor) > 0;
}

/**
 * The rows on screen: `db.meta` as it is, so a champion has the same grade
 * here and in the recommendations, plus the rows it leaves out. On the day of
 * a new patch the server may still hold `db.meta` of the old one: then the
 * full list goes alone.
 */
export function withEveryLane(db: ChampionDb, full: MetaTier[]): MetaTier[] {
  if (ofOtherPatch(db.meta, full)) return full;
  const have = new Set(db.meta.map((m) => `${m.championKey}|${m.role}`));
  const extra = full.filter((m) => !have.has(`${m.championKey}|${m.role}`));
  if (db.metaSourceUsed === "opggRank") return [...db.meta, ...extra];
  // The general list shows exact rates, without games: same for its new rows.
  const rates = new Map(
    Object.values(ROLES).map((role) => [role, lanePickRates(full.filter((m) => m.role === role))] as const)
  );
  return [
    ...db.meta,
    ...extra.map(({ games: _games, ...m }) => ({
      ...m,
      winRate: m.exactWinRate ?? m.winRate,
      pickRate: rates.get(m.role)?.get(m.championKey) ?? m.pickRate,
    })),
  ];
}

function ofOtherPatch(main: MetaTier[], full: MetaTier[]): boolean {
  const games = new Map(full.map((m) => [`${m.championKey}|${m.role}`, m.games ?? 0]));
  let a = 0;
  let b = 0;
  for (const m of main) {
    const other = games.get(`${m.championKey}|${m.role}`);
    if (!m.games || !other) continue;
    a += m.games;
    b += other;
  }
  return a > b * OTHER_PATCH_RATIO || b > a * OTHER_PATCH_RATIO;
}

function withTimeout<T>(pending: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), PART_TIMEOUT_MS);
  });
  return Promise.race([pending, late]).finally(() => clearTimeout(timer));
}
