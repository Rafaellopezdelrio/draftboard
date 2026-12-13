// Safe blind picks for one lane (Rafael, 13/12/2026): champions you can lock
// before seeing your lane opponent. Rules:
//   - picked in at least 1.25 % of games of the lane,
//   - win rate over 51.7 %,
//   - no counter at or below 43 % (worst of its matchups with real games;
//     named only when there are 5 of them, else "counters not checked"),
//   - once allies have picked, those with a duo win rate over 50 % next to
//     one of them go first and say with whom.
import type { MetaTier, Role } from "../types/champion";

export const BLIND_MIN_PICK_RATE = 0.0125;
export const BLIND_MIN_WIN_RATE = 0.517;
/** Worst matchup must stay above this (0-100, op.gg scale). */
export const BLIND_MIN_COUNTER_WR = 43;
/** Duo win rate needed to call it a synergy (0-100, op.gg scale). */
export const BLIND_MIN_SYNERGY_WR = 50;

export interface BlindCandidate {
  championKey: string;
  winRate: number;
  pickRate: number;
}

/** Matchups needed before the worst one counts as "the worst counter": the
 * rule looks at a champion's 5 worst matchups (Rafael's Scout sheet). With
 * fewer, a lone 77-game row (Elise vs Lee Sin 69 %) would pass for it. */
export const BLIND_COUNTERS_CHECKED = 5;

/** Worst matchup with enough games, as the worker sends it (play >= 50). */
export interface CounterCheck {
  opponentId: number;
  winRate: number;
  /** Matchups with enough games behind the check. */
  matchups: number;
}

export interface DuoRow {
  /** Ally already picked (Riot key). */
  allyKey: string;
  /** Champion that pairs with the ally in the player's lane (Riot key). */
  championKey: string;
  winRate: number;
}

export interface BlindPick extends BlindCandidate {
  /** null = op.gg has no matchup with enough games: counters not checked. */
  worstCounter: CounterCheck | null;
  synergy: { allyKey: string; winRate: number } | null;
}

/**
 * Pick rate per champion for a lane. op.gg rounds it to whole percents
 * (1.25 % arrives as 0.01), so when the rows carry their games it is worked
 * out from them: the busiest rows, whose rounding hurts least, give the
 * lane's total games; each champion's share of it is its pick rate.
 */
export function lanePickRates(rows: MetaTier[]): Map<string, number> {
  const out = new Map<string, number>();
  const withGames = rows.filter((r) => (r.games ?? 0) > 0 && r.pickRate > 0);
  const busy = withGames.filter((r) => r.pickRate >= 0.05);
  const base = busy.length > 0 ? busy : withGames;
  const total =
    base.length > 0 ? base.reduce((s, r) => s + (r.games ?? 0), 0) / base.reduce((s, r) => s + r.pickRate, 0) : 0;
  for (const r of rows) {
    out.set(r.championKey, total > 0 && r.games ? r.games / total : r.pickRate);
  }
  return out;
}

/** Champions of the lane passing the pick rate and win rate rules, best win rate first. */
export function blindCandidates(meta: MetaTier[], role: Role, taken: Set<string>): BlindCandidate[] {
  const rows = meta.filter((m) => m.role === role);
  const rates = lanePickRates(rows);
  return rows
    .filter((r) => !taken.has(r.championKey))
    .map((r) => ({ championKey: r.championKey, winRate: r.winRate, pickRate: rates.get(r.championKey) ?? 0 }))
    .filter((c) => c.pickRate >= BLIND_MIN_PICK_RATE && c.winRate > BLIND_MIN_WIN_RATE)
    .sort((a, b) => b.winRate - a.winRate || b.pickRate - a.pickRate);
}

/**
 * Drop candidates whose worst counter is at or below 43 %, attach the best
 * synergy over 50 % with an ally, and put those with a synergy first.
 * `counters` maps a candidate to its worst matchup; missing or null = no data.
 */
export function rankBlindPicks(
  candidates: BlindCandidate[],
  counters: Map<string, CounterCheck | null>,
  duos: DuoRow[]
): BlindPick[] {
  const picks: BlindPick[] = [];
  for (const c of candidates) {
    const worst = counters.get(c.championKey) ?? null;
    // Any known matchup at or below the bar rules it out; under 5 matchups
    // the counters count as not checked.
    if (worst && worst.winRate <= BLIND_MIN_COUNTER_WR) continue;
    const worstCounter = worst && worst.matchups >= BLIND_COUNTERS_CHECKED ? worst : null;
    const best = duos
      .filter((d) => d.championKey === c.championKey && d.winRate > BLIND_MIN_SYNERGY_WR)
      .sort((a, b) => b.winRate - a.winRate)[0];
    picks.push({ ...c, worstCounter, synergy: best ? { allyKey: best.allyKey, winRate: best.winRate } : null });
  }
  return picks.sort((a, b) => {
    if (!!a.synergy !== !!b.synergy) return a.synergy ? -1 : 1;
    if (a.synergy && b.synergy) return b.synergy.winRate - a.synergy.winRate;
    return 0;
  });
}

/** Worst matchup among the rows (op.gg 0-100 win rates), or null when there are none. */
export function worstMatchup(rows: { championId?: number; winRate: number }[]): CounterCheck | null {
  let worst: CounterCheck | null = null;
  const known = rows.filter((r) => r.championId);
  for (const r of known) {
    if (!worst || r.winRate < worst.winRate) worst = { opponentId: r.championId!, winRate: r.winRate, matchups: known.length };
  }
  return worst;
}
