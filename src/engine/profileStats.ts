// Numbers for the profile page, from the games stored on this PC: per-champion
// lines, games grouped by day, and the role played most.

import type { MatchRow } from "../services/matchRepo";
import { isRemake } from "./remake";

export interface ChampRow {
  championId: number;
  games: number;
  wins: number;
  /** Average kills / deaths / assists per game. */
  k: number;
  d: number;
  a: number;
  kda: number;
  /** null when no game counts (supports, ARAM). */
  csMin: number | null;
  /** Seconds. */
  timePlayed: number;
}

/** Every champion played, most games first. */
export function champTable(matches: MatchRow[]): ChampRow[] {
  const by = new Map<number, { games: number; wins: number; k: number; d: number; a: number; cs: number; csSec: number; sec: number }>();
  for (const m of matches) {
    if (isRemake(m)) continue; // neither won nor lost
    const s = by.get(m.championId) ?? { games: 0, wins: 0, k: 0, d: 0, a: 0, cs: 0, csSec: 0, sec: 0 };
    s.games += 1;
    if (m.win) s.wins += 1;
    s.k += m.kills;
    s.d += m.deaths;
    s.a += m.assists;
    s.sec += m.durationSec;
    // Supports and ARAM/Arena don't farm lanes: their CS would drag the figure down.
    if (m.position && m.position !== "UTILITY" && m.durationSec > 0) {
      s.cs += m.cs;
      s.csSec += m.durationSec;
    }
    by.set(m.championId, s);
  }
  return [...by]
    .map(([championId, s]) => ({
      championId,
      games: s.games,
      wins: s.wins,
      k: s.k / s.games,
      d: s.d / s.games,
      a: s.a / s.games,
      kda: (s.k + s.a) / Math.max(1, s.d),
      csMin: s.csSec > 0 ? s.cs / (s.csSec / 60) : null,
      timePlayed: s.sec,
    }))
    .sort((a, b) => b.games - a.games || b.wins - a.wins);
}

export interface DayGroup {
  /** Local midnight of that day. */
  day: number;
  games: MatchRow[];
  wins: number;
  /** Remakes are in games but count as neither. */
  losses: number;
}

/** Games split by local day, newest day first (input newest first). */
export function dayGroups(matches: MatchRow[]): DayGroup[] {
  const out: DayGroup[] = [];
  for (const m of matches) {
    const d = new Date(m.gameEndTimestampMs);
    d.setHours(0, 0, 0, 0);
    const day = d.getTime();
    let g = out[out.length - 1];
    if (!g || g.day !== day) {
      g = { day, games: [], wins: 0, losses: 0 };
      out.push(g);
    }
    g.games.push(m);
    if (isRemake(m)) continue;
    if (m.win) g.wins += 1;
    else g.losses += 1;
  }
  return out;
}

/** The Rift role with the most games, or null (ARAM only, no games). */
export function mainRole(matches: MatchRow[]): string | null {
  const by = new Map<string, number>();
  for (const m of matches) if (m.position) by.set(m.position, (by.get(m.position) ?? 0) + 1);
  let best: string | null = null;
  for (const [role, n] of by) if (!best || n > by.get(best)!) best = role;
  return best;
}

/** Win % over each run of `window` games, oldest first (input newest first).
 *  Remakes are skipped; at most the last `points` values. */
export function rollingWinRate(matches: MatchRow[], window = 10, points = 30): number[] {
  const chrono = matches.filter((m) => !isRemake(m)).reverse();
  const out: number[] = [];
  for (let i = window - 1; i < chrono.length; i++) {
    const wins = chrono.slice(i - window + 1, i + 1).filter((m) => m.win).length;
    out.push((wins / window) * 100);
  }
  return out.slice(-points);
}

/** Wins or losses in a row from the newest game (input newest first);
 *  null under 2. Remakes do not break or extend it. */
export function currentStreak(matches: MatchRow[]): { win: boolean; count: number } | null {
  const games = matches.filter((m) => !isRemake(m));
  if (!games.length) return null;
  const win = games[0].win;
  let count = 0;
  for (const m of games) {
    if (m.win !== win) break;
    count += 1;
  }
  return count >= 2 ? { win, count } : null;
}
