// Players who queue with you: teammates seen in two or more of your recent
// games. Read from match-v5 (official API), one call per game, kept on this
// PC so each game is only asked for once.

import { getMatchFull, type RiotConfig } from "./riotApi";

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

const memo = new Map<string, GameMates | null>();
// Per account: the same game has different teammates for a smurf in it.
const storeKey = (puuid: string, matchId: string) => `draftboard:mates:${puuid}:${matchId}`;

function readStored(puuid: string, matchId: string): GameMates | undefined {
  try {
    const raw = localStorage.getItem(storeKey(puuid, matchId));
    return raw ? (JSON.parse(raw) as GameMates) : undefined;
  } catch {
    return undefined;
  }
}

async function gameMates(cfg: RiotConfig, puuid: string, matchId: string): Promise<GameMates | null> {
  const memoKey = storeKey(puuid, matchId);
  const cached = memo.get(memoKey) ?? readStored(puuid, matchId);
  if (cached !== undefined) return cached;
  // Games saved from the LoL client are "LCU_<id>"; Riot wants "<PLATFORM>_<id>".
  const riotId = matchId.startsWith("LCU_") ? `${cfg.region.toUpperCase()}_${matchId.slice(4)}` : matchId;
  try {
    const full = await getMatchFull(cfg, riotId);
    const me = full.participants.find((p) => p.puuid === puuid);
    if (!me) {
      memo.set(memoKey, null);
      return null;
    }
    const g: GameMates = {
      matchId,
      win: me.win,
      endTs: full.endTsMs,
      mates: full.participants
        .filter((p) => p.teamId === me.teamId && p.puuid !== puuid && p.puuid)
        .map((p) => ({ puuid: p.puuid, riotId: p.riotId, profileIcon: p.profileIcon, championId: p.championId })),
    };
    memo.set(memoKey, g);
    try {
      localStorage.setItem(storeKey(puuid, matchId), JSON.stringify(g));
    } catch {
      // storage full: asked again next time
    }
    return g;
  } catch {
    // Network or rate limit: not remembered, so a later open retries.
    return null;
  }
}

/** Teammates of each game, a few calls at a time to stay inside Riot's limits. */
export async function loadGameMates(cfg: RiotConfig, puuid: string, matchIds: string[], batch = 4): Promise<GameMates[]> {
  const out: GameMates[] = [];
  for (let i = 0; i < matchIds.length; i += batch) {
    const part = await Promise.all(matchIds.slice(i, i + batch).map((id) => gameMates(cfg, puuid, id)));
    for (const g of part) if (g) out.push(g);
  }
  return out;
}

export function __testOnly_resetMates() {
  memo.clear();
}
