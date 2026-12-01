// How recent games compare with the average player of the same rank and role
// (the rankBenchmarks baselines): a 0-100 score where 50 is that average, and
// the target for each number. Only Summoner's Rift games with a role count.

import type { MatchRow } from "../services/matchRepo";
import type { Role } from "../types/champion";
import { baselineFor, isRiftQueue, type RankBracket } from "./rankBenchmarks";

const ROLES = new Set<string>(["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"]);
/** Games shorter than this are remakes. */
const MIN_SEC = 300;

/** Ratio to the baseline as points: 1× = 50, 2× = 85, 0.5× = 15 (0-100). */
const points = (ratio: number) => Math.max(0, Math.min(100, 50 + 35 * Math.log2(Math.max(0.05, ratio))));

/** One game's score against the baseline of its role, or null when it can't be judged. */
export function gameScore(m: MatchRow, bracket: RankBracket): number | null {
  if (!isRiftQueue(m.queueId) || !ROLES.has(m.position) || m.durationSec < MIN_SEC) return null;
  const min = m.durationSec / 60;
  const base = baselineFor(bracket, m.position as Role);
  const parts: number[] = [];
  // Supports don't farm: their CS says nothing.
  if (m.position !== "UTILITY") parts.push(points(m.cs / min / base.cspm));
  if (m.visionScore != null) parts.push(points(m.visionScore / min / base.vspm));
  // Deaths per minute: fewer is better.
  parts.push(points(base.dpm / Math.max(0.02, m.deaths / min)));
  parts.push(points((m.kills + m.assists) / Math.max(1, m.deaths) / base.kda));
  return parts.reduce((s, v) => s + v, 0) / parts.length;
}

/** Average score over the games that can be judged; null when none can. */
export function perfScore(matches: MatchRow[], bracket: RankBracket): { score: number; games: number } | null {
  const scores = matches.map((m) => gameScore(m, bracket)).filter((s): s is number => s != null);
  if (scores.length === 0) return null;
  return { score: Math.round(scores.reduce((s, v) => s + v, 0) / scores.length), games: scores.length };
}

export interface PerfTargets {
  /** null for supports. */
  csMin: number | null;
  visionMin: number;
  kda: number;
}

/** What the average player of the rank does in the role; null without a known role. */
export function perfTargets(bracket: RankBracket, role: string | null): PerfTargets | null {
  if (!role || !ROLES.has(role)) return null;
  const b = baselineFor(bracket, role as Role);
  return { csMin: role === "UTILITY" ? null : b.cspm, visionMin: b.vspm, kda: b.kda };
}
