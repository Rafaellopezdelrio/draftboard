// Current rank of the other players of a game (league-v4 by PUUID), for the
// post-game scoreboard. Kept in memory for ten minutes only: it is other
// people's data, so nothing is saved on this PC.

import { getLeagueEntriesByPuuid, type LeagueEntryDto, type RiotConfig } from "./riotApi";

export interface PlayerRank {
  tier: string;
  division: string;
  lp: number;
}

const TTL_MS = 10 * 60_000;
const cache = new Map<string, { at: number; entries: Promise<LeagueEntryDto[] | null> }>();

export function __testOnly_resetPlayerRanks() {
  cache.clear();
}

function entriesOf(cfg: RiotConfig, puuid: string): Promise<LeagueEntryDto[] | null> {
  const hit = cache.get(puuid);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.entries;
  const entries = getLeagueEntriesByPuuid(cfg, puuid).catch(() => null);
  // A failed read is tried again next time.
  void entries.then((e) => {
    if (e === null) cache.delete(puuid);
  });
  cache.set(puuid, { at: Date.now(), entries });
  return entries;
}

/** Each player's Solo/Duo rank (Flex in a Flex game). Unranked players and
 *  players Riot could not be read for are left out. */
export async function ranksOf(cfg: RiotConfig, puuids: string[], queueId: number): Promise<Map<string, PlayerRank>> {
  const type = queueId === 440 ? "RANKED_FLEX_SR" : "RANKED_SOLO_5x5";
  const out = new Map<string, PlayerRank>();
  const all = await Promise.all(puuids.map(async (id) => [id, await entriesOf(cfg, id)] as const));
  for (const [id, entries] of all) {
    const e = entries?.find((x) => x.queueType === type);
    if (e) out.set(id, { tier: e.tier, division: e.rank, lp: e.leaguePoints });
  }
  return out;
}
