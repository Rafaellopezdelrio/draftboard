// Players who queue with you: teammates seen in two or more of your recent
// games. Read from match-v5 (official API) through matchCache, so each game
// is only asked for once.

import type { MatchFull, RiotConfig } from "./riotApi";
import { loadMatches } from "./matchCache";

export interface Mate {
  puuid: string;
  riotId?: string;
  profileIcon?: number;
  championId: number;
}

export interface GameMates {
  matchId: string;
  win: boolean;
  endTs: number;
  mates: Mate[];
}

export interface Friend {
  puuid: string;
  riotId?: string;
  profileIcon?: number;
  games: number;
  wins: number;
  lastTs: number;
  /** Champions they played with you, most recent first (no repeats). */
  champions: number[];
}

export interface FriendsReport {
  friends: Friend[];
  withFriends: { games: number; wins: number };
  alone: { games: number; wins: number };
}

/** Teammates in `minGames` or more of the games; the rest counts as alone. */
export function groupFriends(games: GameMates[], minGames = 2): FriendsReport {
  const by = new Map<string, Friend>();
  const newestFirst = [...games].sort((a, b) => b.endTs - a.endTs);
  for (const g of newestFirst) {
    for (const m of g.mates) {
      const f = by.get(m.puuid) ?? { puuid: m.puuid, riotId: m.riotId, profileIcon: m.profileIcon, games: 0, wins: 0, lastTs: g.endTs, champions: [] };
      f.games += 1;
      if (g.win) f.wins += 1;
      if (!f.champions.includes(m.championId)) f.champions.push(m.championId);
      by.set(m.puuid, f);
    }
  }
  const friends = [...by.values()].filter((f) => f.games >= minGames).sort((a, b) => b.games - a.games || b.lastTs - a.lastTs);
  const ids = new Set(friends.map((f) => f.puuid));
  const withFriends = { games: 0, wins: 0 };
  const alone = { games: 0, wins: 0 };
  for (const g of games) {
    const bucket = g.mates.some((m) => ids.has(m.puuid)) ? withFriends : alone;
    bucket.games += 1;
    if (g.win) bucket.wins += 1;
  }
  return { friends, withFriends, alone };
}

/** My teammates in one game; null when I am not in it. */
export function matesIn(full: MatchFull, puuid: string): GameMates | null {
  const me = full.participants.find((p) => p.puuid === puuid);
  if (!me) return null;
  return {
    matchId: full.matchId,
    win: me.win,
    endTs: full.endTsMs,
    mates: full.participants
      .filter((p) => p.teamId === me.teamId && p.puuid !== puuid && p.puuid)
      .map((p) => ({ puuid: p.puuid, riotId: p.riotId, profileIcon: p.profileIcon, championId: p.championId })),
  };
}

/** Teammates of each game (details kept on this PC by matchCache). */
export async function loadGameMates(cfg: RiotConfig, puuid: string, matchIds: string[]): Promise<GameMates[]> {
  const games = await loadMatches(cfg, matchIds);
  return games.map((g) => matesIn(g, puuid)).filter((g): g is GameMates => g !== null);
}
