// Counters next to the matchup tips (Rafael, 07/12): who beats each enemy in
// your role (to pick it) and how your champion does against them. From the
// live op.gg matchup lists the suggestion engine already loads.

import type { CounterEntry } from "../types/champion";

/** Fewer games than this and a matchup win rate is noise. */
export const MIN_COUNTER_GAMES = 100;
/** A counter has to actually win the matchup. */
const MIN_COUNTER_WR = 0.51;

/** The champions that beat `enemyKey` most often in your role, best first. */
export function beatsEnemy(counters: CounterEntry[], enemyKey: string, n = 3): CounterEntry[] {
  return counters
    .filter((c) => c.vsChampionKey === enemyKey && c.sampleSize >= MIN_COUNTER_GAMES && c.winRate >= MIN_COUNTER_WR)
    .sort((a, b) => b.winRate - a.winRate)
    .slice(0, n);
}

/** Your champion's win rate against `enemyKey`, when there are enough games. */
export function pairWinRate(counters: CounterEntry[], meKey: string, enemyKey: string): CounterEntry | null {
  return (
    counters.find((c) => c.championKey === meKey && c.vsChampionKey === enemyKey && c.sampleSize >= MIN_COUNTER_GAMES) ?? null
  );
}
