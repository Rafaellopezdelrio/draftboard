// Coach de 5: what to do with each rival's best champion. Rafael, 07/12:
// "Ornn 20 games 67% -> ban it, or we pick it ourselves, depending on our
// comp; all automatic". A rival comfort pick that fits the team's style and
// that a free teammate plays is taken; otherwise it is banned.

import type { Champion, ChampionDb } from "../types/champion";
import { fitsStyle, type PlayerPool, type TeamStyle } from "./teamStyle";

/** A rival's champion from their solo queue games. */
export interface RivalChamp {
  player: string;
  championId: number;
  games: number;
  wins: number;
}

export interface DraftCall {
  champion: Champion;
  /** The rival who plays it. */
  rival: string;
  games: number;
  /** Win rate, 0-100. */
  wr: number;
  action: "ban" | "take";
  /** With "take": the teammate who should pick it. */
  by?: string;
}

/** Fewer games than this is not a comfort pick (the client gives 20 games). */
export const MIN_GAMES = 5;
/** Below this win rate it is not a threat. */
export const MIN_WR = 0.55;
const MAX_CALLS = 3;

export function draftCalls({
  db,
  rivals,
  style,
  pools,
  freeIds,
  takenKeys,
}: {
  db: ChampionDb;
  rivals: RivalChamp[];
  style: TeamStyle | null;
  pools: PlayerPool[];
  freeIds: Set<number>;
  takenKeys: Set<string>;
}): DraftCall[] {
  const threats = rivals
    .filter((r) => r.games >= MIN_GAMES && r.wins / r.games >= MIN_WR)
    .sort((a, b) => b.wins - a.wins || b.games - a.games);
  const seen = new Set<string>();
  const usedTakers = new Set<number>();
  const out: DraftCall[] = [];
  for (const r of threats) {
    const champion = db.champions[String(r.championId)];
    if (!champion || takenKeys.has(champion.key) || seen.has(champion.key)) continue;
    seen.add(champion.key);
    const base = { champion, rival: r.player, games: r.games, wr: Math.round((r.wins / r.games) * 100) };
    const taker =
      style && fitsStyle(champion, style)
        ? pools.find(
            (p) =>
              freeIds.has(p.summonerId) &&
              !usedTakers.has(p.summonerId) &&
              p.champions.some((c) => c.key === champion.key)
          )
        : undefined;
    if (taker) {
      usedTakers.add(taker.summonerId);
      out.push({ ...base, action: "take", by: taker.name });
    } else {
      out.push({ ...base, action: "ban" });
    }
    if (out.length >= MAX_CALLS) break;
  }
  return out;
}
