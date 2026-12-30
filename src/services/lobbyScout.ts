// Lobby scout — when champ select is active, fetch each teammate's
// (and enemies', when visible) rank + recent form in parallel from the
// LCU. Used to render a "your teammate Bjergsen is Diamond IV, 60% WR
// last 10 games" card BEFORE the game starts.
//
// All data comes from the LCU directly (no Riot API key needed for the
// in-lobby info). The LCU exposes ranked stats, summoner profiles, and
// match history under /lol-* endpoints visible to any local app.

import { invoke } from "@tauri-apps/api/core";
import { settingsOrDefault } from "./accountResolve";
import { loadMatches } from "./matchCache";
import { getAccountByRiotId, getRecentMatchIds, getRiotProxyUrl, type RiotConfig } from "./riotApi";
import { fetchProxyJson } from "./proxyFetch";
import { all, isNum, listOf, optional, shape } from "./answer";
import { OPGG_REGION } from "./livePlayerHistory";
import { requireTerms } from "./termsConsent";

function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export interface ScoutedPlayer {
  cellId: number;
  championId: number;
  summonerId: number;
  /** "BjergsenLol" / "Faker" — what shows on their profile. */
  summonerName: string;
  /** Account level as the client gives it. */
  level: number;
  /** Solo queue rank, e.g. "DIAMOND IV". null if unranked. */
  soloRank: string | null;
  /** Solo queue LP, only meaningful when soloRank is set. */
  soloLp: number;
  /** Solo queue win rate this season (0-1). */
  soloWinRate: number;
  /** Solo queue games this season. */
  soloGames: number;
  /** Whether we managed to fetch this player at all. */
  loaded: boolean;
  puuid?: string;
  /** Solo queue games found in their recent history (see addSoloChamps). */
  soloRecent?: number;
  /** Their most played champions in those solo queue games, or this
   * season's when soloSeason is set. */
  soloChamps?: SoloChamp[];
  /** Solo queue games this season when soloChamps are the season's most
   * played (op.gg, see addSeasonMains). */
  soloSeason?: number;
  /** At least one displayed value survived a failed or poorer retry. */
  retained?: boolean;
  /** Usual position in their last 20 games; null when mixed. */
  mainRole?: "TOP" | "JUNGLE" | "MIDDLE" | "BOTTOM" | "UTILITY" | null;
  /** Current run of wins or losses (3+), newest games first. */
  streak?: { win: boolean; n: number } | null;
  /** Games per champion id in their last 20 games (any queue). */
  champGames?: Record<number, number>;
}

export interface SoloChamp {
  championId: number;
  games: number;
  wins: number;
}

interface RawRankedStats {
  queueMap?: Record<
    string,
    {
      tier?: string;
      division?: string;
      leaguePoints?: number;
      wins?: number;
      losses?: number;
    }
  >;
}

/**
 * Lookup a single player by summonerId via the LCU. Returns null if the
 * client is closed or the id isn't found. Failures are silent so a
 * partial scout (4/5 players loaded) still renders gracefully.
 */
export async function scoutPlayer(
  cellId: number,
  championId: number,
  summonerId: number,
  known?: { puuid?: string; gameName?: string }
): Promise<ScoutedPlayer | null> {
  if (!isTauri()) return null;
  try {
    // Champ select already gives the PUUID and name of every player it
    // shows; the summoner lookup by id is only a fallback (it found nobody
    // in the 5-player queue, Rafael 13/12).
    const profile: { displayName?: string; gameName?: string; summonerLevel?: number; puuid?: string } =
      known?.puuid
        ? { puuid: known.puuid, gameName: known.gameName || undefined }
        : await invoke("lcu_summoner_by_id", { summonerId });

    const out: ScoutedPlayer = {
      cellId,
      championId,
      summonerId,
      summonerName: profile.gameName ?? profile.displayName ?? "Unknown",
      level: profile.summonerLevel ?? 0,
      soloRank: null,
      soloLp: 0,
      soloWinRate: 0,
      soloGames: 0,
      loaded: true,
      puuid: profile.puuid,
    };

    // Ranked stats by PUUID — only available when client serves them
    // (sometimes 404s on freshly created accounts).
    if (profile.puuid) {
      try {
        const ranked = await invoke<RawRankedStats>("lcu_get_json", {
          path: `/lol-ranked/v1/ranked-stats/${profile.puuid}`,
        });
        const solo = ranked?.queueMap?.RANKED_SOLO_5x5;
        if (solo && solo.tier && solo.tier !== "NA" && solo.tier !== "UNRANKED") {
          out.soloRank = `${solo.tier} ${solo.division ?? ""}`.trim();
          out.soloLp = solo.leaguePoints ?? 0;
          const games = (solo.wins ?? 0) + (solo.losses ?? 0);
          out.soloGames = games;
          out.soloWinRate = games > 0 ? (solo.wins ?? 0) / games : 0;
        }
      } catch {
        // Ranked unavailable — leave defaults (unranked-ish display).
      }
    }
    return out;
  } catch (e) {
    console.warn("[lobbyScout] player lookup failed:", e);
    return null;
  }
}

/**
 * Scout an entire team in parallel. Returns one entry per input (null
 * for any player we couldn't load). Order preserved.
 */
export async function scoutTeam(
  players: Array<{ cellId: number; championId: number; summonerId?: number; puuid?: string; gameName?: string }>,
  onProgress?: (rows: Array<ScoutedPlayer | null>) => void,
  previous: ReadonlyArray<ScoutedPlayer | null> = []
): Promise<Array<ScoutedPlayer | null>> {
  const valid = players.filter((p) => !!p.puuid || (p.summonerId ?? 0) > 0);
  if (!valid.length) return [];
  // Only reuse a completed row from the same lobby, side, cell and identity.
  const rows = valid.map((input) => {
    const saved = previous.find((p) =>
      p?.cellId === input.cellId &&
      (input.puuid ? p.puuid === input.puuid : p.summonerId === input.summonerId)
    );
    if (!saved || (saved.soloSeason === undefined && saved.soloRecent === undefined)) return null;
    return { ...saved, championId: input.championId };
  });
  // Enrichment replaces fields in place. Never mutate a published row.
  const snapshot = () => rows.map((p) => p && { ...p });
  const report = () => {
    try {
      onProgress?.(snapshot());
    } catch (e) {
      // A broken progress listener must not reject the shared Riot queue.
      console.warn("[lobbyScout] could not report progress:", e);
    }
  };
  const late = { now: false, remaining: RIOT_TEAM_MATCHES };
  let settings: Promise<RiotConfig | null> | undefined;
  let riotQueue = Promise.resolve();
  const work = Promise.all(valid.map(async (input, i) => {
    if (rows[i]) return;
    const p = await scoutPlayer(input.cellId, input.championId, input.summonerId ?? 0, input);
    if (!p || late.now) return;
    rows[i] = p;
    const history = p.puuid ? await addSoloChamps(p, late) : [];
    if (late.now) return;
    report();
    if (!p.puuid) return;
    const id = await riotIdOf(p.puuid);
    if (!id || late.now) return;
    settings ??= settingsOrDefault().catch(() => null);
    const cfg = await settings;
    if (!cfg || late.now) return;
    await addSeasonMains(p, id, cfg.region, late);
    if (late.now) return;
    if (p.soloSeason !== undefined) {
      report();
      return;
    }
    if (p.soloRecent === undefined || (p.soloChamps?.length ?? 0) >= SOLO_CHAMPS_SHOWN) return;
    if (!cfg.apiKey && !getRiotProxyUrl()) return;
    // Serialize only the Riot fallback. Each season can arrive independently.
    riotQueue = riotQueue.then(async () => {
      if (late.now || late.remaining <= 0) return;
      const before = p.soloRecent;
      await addRiotSolo(p, history, id, cfg, late);
      if (!late.now && p.soloRecent !== before) report();
    });
    await riotQueue;
  }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([work, new Promise<void>((resolve) => { timer = setTimeout(resolve, ENRICH_MS); })]);
  } finally {
    late.now = true;
    clearTimeout(timer);
  }
  const out = snapshot();
  // eslint-disable-next-line no-console
  console.info(
    `[lobbyScout] ${out.filter(Boolean).length}/${valid.length} found, ` +
      `${out.filter((p) => p?.soloRecent !== undefined).length} histories, ` +
      `solo games [${out.map((p) => p?.soloRecent ?? "-").join(",")}]`
  );
  return out;
}

/** Solo queue only: in Flex or 5s the client shows that queue's champions,
 * not what they really play (Rafael, 07/12). */
const SOLO_QUEUE = 420;
/** Shorter games are remakes. */
const REMAKE_SEC = 300;
export const SOLO_CHAMPS_SHOWN = 3;

interface LcuHistoryGame {
  gameId?: number;
  queueId?: number;
  gameDuration?: number;
  participants?: Array<{
    participantId?: number;
    puuid?: string;
    championId?: number;
    stats?: { win?: boolean };
    timeline?: { lane?: string; role?: string };
  }>;
  participantIdentities?: Array<{ participantId?: number; player?: { puuid?: string } }>;
}

/** The game reduced to the scouted player only. The client may list all ten
 * players (lcuPersonalData handles both shapes); the first one is then not
 * the player, so find them by PUUID. Null when they cannot be found. */
export function onlyPlayer(g: LcuHistoryGame, puuid: string): LcuHistoryGame | null {
  const ps = g.participants ?? [];
  const id = g.participantIdentities?.find((x) => x.player?.puuid === puuid)?.participantId;
  const me =
    (id !== undefined ? ps.find((p) => p.participantId === id) ?? ps[id - 1] : undefined) ??
    ps.find((p) => p.puuid === puuid) ??
    (ps.length === 1 ? ps[0] : undefined);
  return me ? { ...g, participants: [me] } : null;
}

type Position = "TOP" | "JUNGLE" | "MIDDLE" | "BOTTOM" | "UTILITY";
/** Their usual position needs this many games and this share of them. */
const ROLE_MIN_GAMES = 5;
const ROLE_MIN_SHARE = 0.5;
/** A run of results this long is worth a tag. */
export const STREAK_MIN = 3;

function positionOf(t: { lane?: string; role?: string } | undefined): Position | null {
  if (t?.role?.includes("SUPPORT")) return "UTILITY";
  const lane = t?.lane;
  return lane === "TOP" || lane === "JUNGLE" || lane === "MIDDLE" || lane === "BOTTOM" ? lane : null;
}

/** Their usual position, current run of wins or losses, and games per
 * champion, over every queue (the client's list is newest first). */
export function habitsOf(games: LcuHistoryGame[]): {
  mainRole: Position | null;
  streak: { win: boolean; n: number } | null;
  champGames: Record<number, number>;
} {
  const real = games.filter((g) => (g.gameDuration ?? 0) >= REMAKE_SEC && g.participants?.[0]?.championId);
  const roles = new Map<Position, number>();
  const champGames: Record<number, number> = {};
  for (const g of real) {
    const p = g.participants![0];
    champGames[p.championId!] = (champGames[p.championId!] ?? 0) + 1;
    const pos = positionOf(p.timeline);
    if (pos) roles.set(pos, (roles.get(pos) ?? 0) + 1);
  }
  const [topRole, topCount] = [...roles.entries()].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
  const mainRole = topCount >= ROLE_MIN_GAMES && topCount / real.length >= ROLE_MIN_SHARE ? topRole : null;
  let n = 0;
  const first = real[0]?.participants![0].stats?.win;
  while (n < real.length && !!real[n].participants![0].stats?.win === !!first) n++;
  const streak = real.length > 0 && n >= STREAK_MIN ? { win: !!first, n } : null;
  return { mainRole, streak, champGames };
}

interface SoloGame {
  gameId: number;
  championId: number;
  win: boolean;
}

/** The player's real solo queue games (no remakes), from the client's list. */
function soloGamesOf(games: LcuHistoryGame[]): SoloGame[] {
  const out: SoloGame[] = [];
  for (const g of games) {
    const p = g.participants?.[0];
    if (g.queueId !== SOLO_QUEUE || (g.gameDuration ?? 0) < REMAKE_SEC || !p?.championId) continue;
    out.push({ gameId: g.gameId ?? -out.length - 1, championId: p.championId, win: !!p.stats?.win });
  }
  return out;
}

function champsOf(games: SoloGame[]): { recent: number; champs: SoloChamp[] } {
  const by = new Map<number, SoloChamp>();
  for (const g of games) {
    const c = by.get(g.championId) ?? { championId: g.championId, games: 0, wins: 0 };
    c.games++;
    if (g.win) c.wins++;
    by.set(g.championId, c);
  }
  const champs = [...by.values()].sort((a, b) => b.games - a.games || b.wins - a.wins);
  return { recent: games.length, champs: champs.slice(0, SOLO_CHAMPS_SHOWN) };
}

/** Champions by solo queue games in a player's history (the client's list
 * holds only that player), most played first. */
export function soloChampsOf(games: LcuHistoryGame[]): { recent: number; champs: SoloChamp[] } {
  return champsOf(soloGamesOf(games));
}

/** The client gives only the newest 21 games of other players (checked
 * 13/12: asking further back returns nothing), and groups that play Flex or
 * 5s have one or two solo games there. Riot's solo queue list fills in, a
 * few games per player: the key is shared by every user (100 / 2 min). */
export const RIOT_SOLO_GAMES = 10;
/** Riot games downloaded per team scout at most: both teams at once stay
 * well under the shared key's 100 calls / 2 min (plus 2 calls a player). */
export const RIOT_TEAM_MATCHES = 25;
/** Total budget per attempt, including the client profile and history. */
export const ENRICH_MS = 12_000;

/** op.gg's season champions count every ranked queue together, so they
 * stand for solo queue only when nearly all ranked games are solo. */
export const SEASON_SOLO_SHARE = 0.8;

type RiotId = { name: string; tag: string };

async function riotIdOf(puuid: string): Promise<RiotId | null> {
  try {
    const id = await invoke<{ gameName?: string; tagLine?: string }>("lcu_get_json", {
      path: `/lol-summoner/v2/summoners/puuid/${puuid}`,
    });
    return id?.gameName && id.tagLine ? { name: id.gameName, tag: id.tagLine } : null;
  } catch {
    return null;
  }
}

interface OpggSummoner {
  soloGames: number;
  rankedGames: number;
  champions: Array<{ championId: number; play: number; win: number }>;
}

const isOpggSummoner = shape({
  ...all(isNum, "soloGames", "rankedGames"),
  champions: optional(listOf(shape(all(isNum, "championId", "play", "win")))),
});

/** Most played champions this season (op.gg via our worker) for players
 * whose ranked games are mostly solo queue (Rafael, 13/12: most played, not
 * recent). */
async function addSeasonMains(p: ScoutedPlayer, id: RiotId, platform: string, late: { now: boolean }): Promise<void> {
  const proxy = getRiotProxyUrl();
  const region = OPGG_REGION[platform];
  if (!proxy || !region || late.now) return;
  try {
    requireTerms();
    const q = new URLSearchParams({ name: id.name, tag: id.tag, region });
    const s = await fetchProxyJson<OpggSummoner>(`${proxy}/opgg/summoner?${q}`, isOpggSummoner);
    const champs = (s.champions ?? []).slice(0, SOLO_CHAMPS_SHOWN);
    if (late.now || !(s.rankedGames > 0) || s.soloGames / s.rankedGames < SEASON_SOLO_SHARE || champs.length === 0) return;
    p.soloSeason = s.soloGames;
    p.soloChamps = champs.map((c) => ({ championId: c.championId, games: c.play, wins: c.win }));
  } catch (e) {
    console.warn("[lobbyScout] op.gg season unavailable for a player:", e);
  }
}

/** The client's PUUID is not the one Riot's API takes (it wants the PUUID
 * encrypted for our key), so each player's is looked up by Riot ID first. */
async function addRiotSolo(
  p: ScoutedPlayer,
  history: LcuHistoryGame[],
  { name, tag }: RiotId,
  cfg: RiotConfig,
  late: { now: boolean; remaining: number }
): Promise<void> {
  try {
    const { puuid } = await getAccountByRiotId(cfg, name, tag, true);
    if (late.now) return;
    const ids = await getRecentMatchIds(cfg, puuid, RIOT_SOLO_GAMES, SOLO_QUEUE);
    if (late.now) return;
    const known = new Map(soloGamesOf(history).map((g) => [g.gameId, g]));
    const idNum = (id: string) => Number(id.slice(id.lastIndexOf("_") + 1));
    const missing = ids.filter((id) => !known.has(idNum(id))).slice(0, late.remaining);
    late.remaining -= missing.length;
    // Four at a time, stopping at the deadline (no calls nobody will see).
    const fetched = [];
    for (let i = 0; i < missing.length && !late.now; i += 4) {
      fetched.push(...(await loadMatches(cfg, missing.slice(i, i + 4), 4, false)));
    }
    if (late.now) return;
    const games = new Map(known);
    for (const m of fetched) {
      const me = m.participants.find((x) => x.puuid === puuid);
      if (!me || m.durationSec < REMAKE_SEC) continue;
      games.set(idNum(m.matchId), { gameId: idNum(m.matchId), championId: me.championId, win: me.win });
    }
    const { recent, champs } = champsOf([...games.values()]);
    if (recent > (p.soloRecent ?? 0)) {
      p.soloRecent = recent;
      p.soloChamps = champs;
    }
  } catch (e) {
    console.warn("[lobbyScout] Riot solo queue list unavailable for a player:", e);
  }
}

/** The client serves history 20 games per page. */
const HISTORY_PAGE = 20;
/** A group that plays the 5-player queue or Flex together has few solo
 * games among its last 20 (Rafael, 13/12: no mains in 5s), so look further
 * back until this many solo games or HISTORY_PAGES pages. */
export const SOLO_TARGET = 10;
export const HISTORY_PAGES = 5;

/** At the start of champ select the client can take over 5 s to answer and
 * the request fails (Rafael, 13/12: a whole team without solo queue). */
export const HISTORY_TRIES = 3;
export const HISTORY_RETRY_MS = 1500;

async function historyPage(path: string, late: { now: boolean }): Promise<{ games?: { games?: LcuHistoryGame[] } }> {
  for (let attempt = 1; ; attempt++) {
    if (late.now) return {};
    try {
      return await invoke("lcu_get_json", { path });
    } catch (e) {
      if (late.now || attempt >= HISTORY_TRIES) throw e;
      await new Promise((r) => setTimeout(r, HISTORY_RETRY_MS));
    }
  }
}

/** What they play in solo queue, from the client's history of the player
 * (official local API, no Riot key spent). Recent games, not the season.
 * Position and streak use only the newest page (any queue). Returns the
 * player's games read (none when the history failed). */
async function addSoloChamps(p: ScoutedPlayer, late: { now: boolean }): Promise<LcuHistoryGame[]> {
  const games: LcuHistoryGame[] = [];
  const seen = new Set<number>();
  let notFound = 0;
  try {
    for (let page = 0; page < HISTORY_PAGES; page++) {
      const beg = page * HISTORY_PAGE;
      const res = await historyPage(
        `/lol-match-history/v1/products/lol/${p.puuid}/matches?begIndex=${beg}&endIndex=${beg + HISTORY_PAGE}`, late
      );
      if (late.now) return games;
      const batch = (res?.games?.games ?? []).filter((g) => g.gameId === undefined || !seen.has(g.gameId));
      batch.forEach((g) => g.gameId !== undefined && seen.add(g.gameId));
      for (const g of batch) {
        const mine = onlyPlayer(g, p.puuid!);
        if (mine) games.push(mine);
        else notFound++;
      }
      // A short page is the end of the history; a repeated one means the
      // client ignored begIndex.
      if (batch.length < HISTORY_PAGE || soloChampsOf(games).recent >= SOLO_TARGET) break;
    }
  } catch (e) {
    if (games.length === 0) {
      console.warn("[lobbyScout] match history unavailable for a player:", e);
      return games;
    }
  }
  if (notFound > 0) {
    console.warn(`[lobbyScout] player not found in ${notFound} of ${seen.size} history games`);
  }
  const { recent, champs } = soloChampsOf(games);
  p.soloRecent = recent;
  p.soloChamps = champs;
  Object.assign(p, habitsOf(games.slice(0, HISTORY_PAGE)));
  return games;
}
