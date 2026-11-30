// LP over time. Riot has no LP-history endpoint, so the app keeps its own:
// a point each time the rank read differs from the last one stored, per
// account and queue, in local storage (the newest MAX points).

export type LpQueue = "solo" | "flex";

export interface LpPoint {
  /** When it was read (ms). */
  t: number;
  tier: string;
  division: string;
  lp: number;
}

const MAX = 300;
const key = (account: string, queue: LpQueue) => `draftboard:lp-history:${queue}:${account}`;
const TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"];
const DIVISION: Record<string, number> = { IV: 0, III: 1, II: 2, I: 3 };
const APEX = TIERS.indexOf("MASTER");

/** Place on one LP scale: each division is 100 LP; Master and above share one ladder. */
export function ladderValue(p: Pick<LpPoint, "tier" | "division" | "lp">): number {
  const i = TIERS.indexOf(p.tier.toUpperCase());
  if (i < 0) return 0;
  if (i >= APEX) return APEX * 400 + p.lp;
  return i * 400 + (DIVISION[p.division] ?? 0) * 100 + p.lp;
}

export function loadLpHistory(account: string, queue: LpQueue): LpPoint[] {
  try {
    const raw = localStorage.getItem(key(account, queue));
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (!Array.isArray(v)) return [];
    return v.filter(
      (p): p is LpPoint =>
        !!p && typeof p.t === "number" && typeof p.tier === "string" && typeof p.division === "string" && typeof p.lp === "number"
    );
  } catch {
    return [];
  }
}

/** Adds the rank if it changed since the last point; returns the history. */
export function recordLp(
  account: string,
  queue: LpQueue,
  rank: Pick<LpPoint, "tier" | "division" | "lp">,
  now = Date.now()
): LpPoint[] {
  const list = loadLpHistory(account, queue);
  if (!account || TIERS.indexOf(rank.tier.toUpperCase()) < 0) return list;
  const last = list[list.length - 1];
  if (last && last.tier === rank.tier && last.division === rank.division && last.lp === rank.lp) return list;
  const next = [...list, { t: now, tier: rank.tier, division: rank.division, lp: rank.lp }].slice(-MAX);
  try {
    localStorage.setItem(key(account, queue), JSON.stringify(next));
  } catch {
    // storage full or blocked: the chart just doesn't grow
  }
  return next;
}

export interface LpSummary {
  /** LP won or lost since the first point. */
  delta: number;
  since: number;
  changes: number;
  peak: LpPoint;
}

export function lpSummary(points: LpPoint[]): LpSummary | null {
  if (points.length === 0) return null;
  let peak = points[0];
  for (const p of points) if (ladderValue(p) > ladderValue(peak)) peak = p;
  return {
    delta: ladderValue(points[points.length - 1]) - ladderValue(points[0]),
    since: points[0].t,
    changes: points.length - 1,
    peak,
  };
}
