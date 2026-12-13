// Last games of a player in the live game, read when their card opens:
// match-v5 ids by PUUID and each game (the proxy keeps finished games
// cached). Kept in memory only, for ten minutes: they are other people's
// games, so they must not push the player's own games out of matchCache.

import { getMatchFull, getRecentMatchIds, type RiotConfig } from "./riotApi";

export interface RecentGame {
  matchId: string;
  championId: number;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  endTs: number;
}

export const HISTORY_GAMES = 12;
const TTL_MS = 10 * 60_000;
/** Games shorter than this are remakes: left out. */
const REMAKE_SEC = 300;
const cache = new Map<string, { at: number; games: Promise<RecentGame[] | null> }>();

export function __testOnly_resetLiveHistory() {
  cache.clear();
}

/** The player's last games (newest first) in `queue`, or every queue when
 *  omitted; null when Riot could not be read. */
export function recentGamesOf(cfg: RiotConfig, puuid: string, queue?: number): Promise<RecentGame[] | null> {
  const key = `${puuid}:${queue ?? "all"}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.games;
  const games = (async () => {
    const ids = await getRecentMatchIds(cfg, puuid, HISTORY_GAMES, queue);
    const out: RecentGame[] = [];
    for (let i = 0; i < ids.length; i += 4) {
      const part = await Promise.all(ids.slice(i, i + 4).map((id) => getMatchFull(cfg, id).catch(() => null)));
      for (const m of part) {
        const p = m?.participants.find((x) => x.puuid === puuid);
        if (!m || !p || m.durationSec < REMAKE_SEC) continue;
        out.push({
          matchId: m.matchId,
          championId: p.championId,
          win: p.win,
          kills: p.kills ?? 0,
          deaths: p.deaths ?? 0,
          assists: p.assists ?? 0,
          endTs: m.endTsMs,
        });
      }
    }
    return out.sort((a, b) => b.endTs - a.endTs);
  })().catch(() => null);
  // A failed read is tried again next time the card opens.
  void games.then((g) => {
    if (g === null) cache.delete(key);
  });
  cache.set(key, { at: Date.now(), games });
  return games;
}

export interface HistorySummary {
  games: number;
  wins: number;
  /** Games, wins and KDA on one champion; null when never played in these games. */
  onChamp: { games: number; wins: number; kda: number } | null;
  /** Champions by games played, most first. */
  mostPlayed: Array<{ championId: number; games: number; wins: number }>;
  /** Wins or losses in a row, from the newest game. */
  streak: { win: boolean; n: number } | null;
  avgDeaths: number;
}

export function summarizeHistory(games: RecentGame[], championId: number): HistorySummary {
  const on = games.filter((g) => g.championId === championId);
  const sum = (list: RecentGame[], k: "kills" | "deaths" | "assists") => list.reduce((s, g) => s + g[k], 0);
  const by = new Map<number, { championId: number; games: number; wins: number }>();
  for (const g of games) {
    const c = by.get(g.championId) ?? { championId: g.championId, games: 0, wins: 0 };
    c.games += 1;
    if (g.win) c.wins += 1;
    by.set(g.championId, c);
  }
  let streak: HistorySummary["streak"] = null;
  if (games.length) {
    let n = 0;
    while (n < games.length && games[n].win === games[0].win) n++;
    streak = { win: games[0].win, n };
  }
  return {
    games: games.length,
    wins: games.filter((g) => g.win).length,
    onChamp: on.length
      ? { games: on.length, wins: on.filter((g) => g.win).length, kda: (sum(on, "kills") + sum(on, "assists")) / Math.max(1, sum(on, "deaths")) }
      : null,
    mostPlayed: [...by.values()].sort((a, b) => b.games - a.games || b.wins - a.wins),
    streak,
    avgDeaths: games.length ? sum(games, "deaths") / games.length : 0,
  };
}

export type StandOutKey =
  | "winStreak"
  | "lossStreak"
  | "oneTrick"
  | "firstTimeRecent"
  | "goodOnChamp"
  | "badOnChamp"
  | "manyDeaths"
  | "hotForm"
  | "coldForm";

export interface StandOut {
  key: StandOutKey;
  /** Numbers for the sentence (games, percent, streak…). */
  n: number;
  /** Games read, for "x of the last n". */
  of: number;
  /** strong = a threat (or a strength, on your team); weak = something to use. */
  tone: "strong" | "weak";
}

/** What is worth knowing about a player from their last games, most telling first (up to 4). */
export function standOuts(s: HistorySummary): StandOut[] {
  const out: StandOut[] = [];
  if (s.games < 3) return out;
  const on = s.onChamp;
  if (!on && s.games >= 5) out.push({ key: "firstTimeRecent", n: 0, of: s.games, tone: "weak" });
  else if (on && on.games / s.games >= 0.5) out.push({ key: "oneTrick", n: on.games, of: s.games, tone: "strong" });
  if (on && on.games >= 3) {
    const pct = Math.round((on.wins / on.games) * 100);
    if (pct >= 65) out.push({ key: "goodOnChamp", n: pct, of: on.games, tone: "strong" });
    else if (pct <= 35) out.push({ key: "badOnChamp", n: pct, of: on.games, tone: "weak" });
  }
  if (s.streak && s.streak.n >= 3) {
    out.push(s.streak.win ? { key: "winStreak", n: s.streak.n, of: s.games, tone: "strong" } : { key: "lossStreak", n: s.streak.n, of: s.games, tone: "weak" });
  } else if (s.games >= 8) {
    const pct = Math.round((s.wins / s.games) * 100);
    if (pct >= 70) out.push({ key: "hotForm", n: s.wins, of: s.games, tone: "strong" });
    else if (pct <= 30) out.push({ key: "coldForm", n: s.wins, of: s.games, tone: "weak" });
  }
  if (s.avgDeaths >= 7) out.push({ key: "manyDeaths", n: Math.round(s.avgDeaths * 10) / 10, of: s.games, tone: "weak" });
  return out.slice(0, 4);
}

export const OPGG_REGION: Record<string, string> = {
  euw1: "euw", eun1: "eune", na1: "na", kr: "kr", br1: "br", la1: "lan", la2: "las", oc1: "oce",
  tr1: "tr", ru: "ru", jp1: "jp", ph2: "ph", sg2: "sg", th2: "th", tw2: "tw", vn2: "vn", me1: "me",
};

/** Public profile page of a Riot ID ("Name#TAG"); null without a tag or a known region. */
export function opggProfileUrl(region: string, riotId: string | undefined): string | null {
  const [name, tag] = (riotId ?? "").split("#");
  const r = OPGG_REGION[region.toLowerCase()];
  if (!name || !tag || !r) return null;
  return `https://op.gg/lol/summoners/${r}/${encodeURIComponent(`${name}-${tag}`)}`;
}
