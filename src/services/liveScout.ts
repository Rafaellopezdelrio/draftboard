// Who is who in the live game: each player's Solo/Duo rank and their mastery
// on the champion they are playing. Read once per player and champion
// (league-v4 by PUUID and the top-50 masteries, both routes the proxy
// allows), kept for ten minutes so the 30 s spectator refresh asks nothing.

import {
  getLeagueEntriesByPuuid,
  getTopMasteries,
  type ChampionMasteryDto,
  type RiotConfig,
} from "./riotApi";

export interface LiveRank {
  tier: string;
  division: string;
  lp: number;
  wins: number;
  losses: number;
  hotStreak: boolean;
  veteran: boolean;
}

export interface LivePlayerInfo {
  /** null = unranked in Solo/Duo, undefined = league lookup failed. */
  rank: LiveRank | null | undefined;
  /** Mastery on the champion played now; null = not among their top 50. */
  mastery: ChampionMasteryDto | null;
  /** Their three highest-mastery champions. */
  top: ChampionMasteryDto[];
  /** Whether the masteries were read (else `mastery: null` means nothing). */
  masteryKnown: boolean;
}

const TTL_MS = 10 * 60_000;
const cache = new Map<string, { at: number; info: Promise<LivePlayerInfo | null> }>();
export function __testOnly_resetLiveScout() {
  cache.clear();
}

export function scoutLivePlayer(
  cfg: RiotConfig,
  puuid: string,
  championId: number
): Promise<LivePlayerInfo | null> {
  const key = `${puuid}:${championId}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.info;
  const info = Promise.all([
    getLeagueEntriesByPuuid(cfg, puuid).catch(() => null),
    getTopMasteries(cfg, puuid, 50).catch(() => null),
  ]).then(([entries, masteries]): LivePlayerInfo | null => {
    if (!entries && !masteries) return null;
    const solo = entries?.find((e) => e.queueType === "RANKED_SOLO_5x5");
    return {
      rank: entries === null ? undefined : solo
        ? {
            tier: solo.tier,
            division: solo.rank,
            lp: solo.leaguePoints,
            wins: solo.wins,
            losses: solo.losses,
            hotStreak: solo.hotStreak,
            veteran: solo.veteran,
          }
        : null,
      mastery: masteries?.find((m) => m.championId === championId) ?? null,
      top: (masteries ?? []).slice(0, 3),
      masteryKnown: masteries !== null,
    };
  });
  // A failed read is tried again on the next refresh.
  info.then((r) => {
    if (r?.rank === undefined && cache.get(key)?.info === info) cache.delete(key);
  });
  cache.set(key, { at: Date.now(), info });
  return info;
}

export type LiveTag = "streak" | "main" | "newOnChamp" | "winning" | "veteran";

/** Short labels for what stands out about a player, most telling first. */
export function liveTags(info: LivePlayerInfo): LiveTag[] {
  const tags: LiveTag[] = [];
  const m = info.mastery;
  if (m && (info.top[0]?.championId === m.championId || m.championPoints >= 100_000)) tags.push("main");
  else if (info.masteryKnown && (!m || m.championPoints < 10_000)) tags.push("newOnChamp");
  const r = info.rank;
  if (r?.hotStreak) tags.push("streak");
  const games = r ? r.wins + r.losses : 0;
  if (r && games >= 20 && r.wins / games >= 0.58) tags.push("winning");
  if (r?.veteran) tags.push("veteran");
  return tags;
}
