// Hybrid sync: prefers LCU (no key needed) for personal data,
// falls back to Riot API only when key is configured AND LCU lacks data.

import {
  saveMatch,
  existingMatchIds,
  dropLcuTwins,
  isStoredGame,
  storedMatchEnds,
} from "./matchRepo";
import { claimConfirmedByRiot } from "./unowned";
import { linkDrafts } from "./draftsRepo";
import {
  lcuMasteries,
  lcuRecentMatches,
  lcuRank,
  type LcuRankInfo,
} from "./lcuPersonalData";
import {
  getRecentMatchIds,
  getMatch,
  getTopMasteries,
  getRiotProxyUrl,
  type ChampionMasteryDto,
  type RiotConfig,
} from "./riotApi";
import { loadSettings } from "./settingsRepo";
import { followClientAccount, regionFromClient } from "./accountResolve";
import { getCurrentSummoner } from "./lcuService";
import { trackFeature } from "./reports";
import { requireTerms } from "./termsConsent";

export interface SyncProgress {
  source: "LCU" | "Riot API" | "none";
  done: number;
  total: number;
  message?: string;
  /** i18n key (+ params) for `message`; UIs should prefer it. */
  messageKey?: string;
  messageParams?: Record<string, string | number>;
}

export interface SyncResult {
  matches: number;
  masteries: number;
  rank: LcuRankInfo | null;
  source: "LCU" | "Riot API" | "none";
}

/**
 * Pulls personal data with sensible priorities:
 * 1. If Riot API key configured: use Riot API (always fresh, authoritative,
 *    has reliable teamPosition for modern season data).
 * 2. Else if client open: use LCU (no key needed but may return stale cache).
 * 3. Else: nothing (user sees onboarding).
 *
 * This order matters — LCU's local cache can be days out of date if the
 * user hasn't opened their match history tab in the client. Riot API is the
 * source of truth.
 */
// Dedupe concurrent syncs: the periodic timer, the new post-game trigger, and
// the manual button can all fire near each other; without this they'd double
// up Riot API fetches (rate-limit risk). Concurrent callers share the
// in-flight run (a caller's onProgress is ignored while one is already going).
let syncInFlight: Promise<SyncResult> | null = null;

/** Fired on window after a sync stores games, so screens that list games
 *  (the home screen) read them again instead of showing "no games yet". */
export const MATCHES_SYNCED_EVENT = "draftboard:matches-synced";

export function syncPersonalData(
  onProgress: (p: SyncProgress) => void = () => {}
): Promise<SyncResult> {
  if (syncInFlight) return syncInFlight;
  syncInFlight = runSync(onProgress)
    .then(async (result) => {
      await linkDrafts().catch(() => {});
      trackFeature(result.source === "Riot API" ? "sync-riot" : result.source === "LCU" ? "sync-lcu" : "sync-none");
      if (result.matches > 0 && typeof window !== "undefined")
        window.dispatchEvent(new CustomEvent(MATCHES_SYNCED_EVENT, { detail: result }));
      return result;
    })
    .finally(() => {
      syncInFlight = null;
    });
  return syncInFlight;
}

async function runSync(
  onProgress: (p: SyncProgress) => void = () => {}
): Promise<SyncResult> {
  requireTerms();
  // The account logged into the client is the app's account (clean install,
  // or a switch to a smurf): its games are stored and read apart.
  const cfg = (await followClientAccount().catch(() => null)) ?? (await loadSettings());

  // 1. Prefer Riot API when key OR proxy is available + we know the puuid
  const hasRiotAccess = !!cfg?.apiKey || !!getRiotProxyUrl();
  if (hasRiotAccess && cfg?.puuid) {
    try {
      const result = await riotApiSync(cfg, onProgress);
      // A successful Riot listing can still omit games present in the client.
      // Only supplement it for a verified current account.
      try {
        const owner = await lcuGamesAccount(cfg);
        if (owner) {
          const recent = await lcuRecentMatches(20, owner.local);
          if (recent.length) result.matches += await saveClientGames(recent, owner.account, cfg.region, onProgress);
        }
      } catch {
        // Client closed or unavailable: keep the successful Riot sync.
      }
      return result;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      onProgress({
        source: "Riot API",
        done: 0,
        total: 0,
        message: `Riot API falló (${msg}), probando LCU...`,
        messageKey: "sync.riotFailed",
        messageParams: { error: msg },
      });
      trackFeature("sync-riot-failed");
      // Fall through to LCU
    }
  }

  // 2. Try LCU
  const lcuResult = await tryLcuSync(onProgress, await lcuGamesAccount(cfg), cfg?.region ?? null);
  if (lcuResult) return lcuResult;

  onProgress({ source: "none", done: 0, total: 0, message: "No data source available", messageKey: "sync.noSource" });
  return { matches: 0, masteries: 0, rank: null, source: "none" };
}

/**
 * Which account the client's games are stored under: the saved one when the
 * client is logged into it, none when no account is saved yet, and false
 * (don't store them) when the client is on another account the app couldn't
 * switch to, or doesn't say which — that would mix a smurf's games into the
 * main's. `local` is the same player as the client numbers them, to ask it for
 * that player's games and no one else's.
 */
async function lcuGamesAccount(
  cfg: { puuid?: string; riotIdName: string; riotIdTag: string; region: string } | null
): Promise<GamesOwner> {
  if (!cfg?.puuid) return null;
  const me = await getCurrentSummoner().catch(() => null);
  if (!me?.gameName) return false;
  const same =
    me.gameName.trim().toLowerCase() === cfg.riotIdName.trim().toLowerCase() &&
    (me.tagLine ?? "").trim().toLowerCase() === cfg.riotIdTag.trim().toLowerCase() &&
    (regionFromClient(me.region) ?? cfg.region) === cfg.region;
  return same ? { account: cfg.puuid, local: me.puuid ?? "" } : false;
}

type GamesOwner = { account: string; local: string } | null | false;

async function tryLcuSync(
  onProgress: (p: SyncProgress) => void,
  owner: GamesOwner = null,
  region: string | null = null
): Promise<SyncResult | null> {
  onProgress({ source: "LCU", done: 0, total: 1, message: "Conectando al cliente...", messageKey: "sync.connecting" });
  const [matches, masteries, rank] = await Promise.all([
    (owner ? lcuRecentMatches(20, owner.local) : lcuRecentMatches(20)).catch(() => []),
    lcuMasteries().catch(() => []),
    lcuRank().catch(() => null),
  ]);

  if (matches.length === 0 && masteries.length === 0 && rank === null) {
    return null; // LCU didn't respond, fall through
  }

  const saved = owner === false ? 0 : await saveClientGames(matches, owner?.account ?? null, region, onProgress);
  return { matches: saved, masteries: masteries.length, rank, source: "LCU" };
}

async function saveClientGames(
  matches: Awaited<ReturnType<typeof lcuRecentMatches>>,
  account: string | null,
  region: string | null,
  onProgress: (p: SyncProgress) => void
): Promise<number> {
  let saved = 0;
  for (let i = 0; i < matches.length; i++) {
    if (await isStoredGame(matches[i], account, region)) continue;
    await saveMatch(matches[i], account, region);
    saved++;
    onProgress({
      source: "LCU",
      done: i + 1,
      total: matches.length,
      message: `Guardando ${i + 1}/${matches.length}`,
      messageKey: "sync.saving",
      messageParams: { done: i + 1, total: matches.length },
    });
  }
  return saved;
}

/** Account and season whose games were all read since the app opened. */
let seasonRead = "";

export function __testOnly_resetSeasonRead(): void {
  seasonRead = "";
}

async function riotApiSync(
  cfg: RiotConfig & { puuid?: string },
  onProgress: (p: SyncProgress) => void
): Promise<SyncResult> {
  onProgress({ source: "Riot API", done: 0, total: 1, message: "Listando partidas...", messageKey: "sync.listing" });
  const ids = await getRecentMatchIds(cfg, cfg.puuid!, 50);
  const known = await existingMatchIds(cfg.puuid ?? null);
  const todo = ids.filter((id) => !known.has(id));
  let saved = 0;
  for (let i = 0; i < todo.length; i++) {
    try {
      const m = await getMatch(cfg, cfg.puuid!, todo[i]);
      await saveMatch(m, cfg.puuid ?? null);
      saved++;
    } catch {
      // skip
    }
    onProgress({
      source: "Riot API",
      done: i + 1,
      total: todo.length,
      message: `Descargando ${i + 1}/${todo.length}`,
      messageKey: "sync.downloading",
      messageParams: { done: i + 1, total: todo.length },
    });
  }
  // The whole season of ranked and Clash games, so "Mis campeones" and the
  // personal pick/ban data count every game played, not only the last 50.
  // Once it has all been read, new games show up in the last 50 above: listing
  // every page again on each 5-minute sync only spends Riot requests.
  const season = `${cfg.region}:${cfg.puuid}:${seasonStartMs()}`;
  try {
    if (seasonRead !== season || (todo.length > 0 && todo.length === ids.length)) {
      seasonRead = "";
      saved += await backfillSeason(cfg, onProgress, Date.now(), () => (seasonRead = season));
    }
  } catch {
    // keep what was saved; the next sync carries on from there
  }
  await claimConfirmedByRiot(cfg, cfg.puuid!).catch(() => {});
  // Games saved earlier through the LCU fallback now have a Riot twin: keep
  // only the Riot row so personal stats don't count them twice. Best-effort.
  try {
    await dropLcuTwins();
  } catch {
    // skip
  }
  let masteries: ChampionMasteryDto[] = [];
  try {
    masteries = await getTopMasteries(cfg, cfg.puuid!, 20);
  } catch {
    // skip
  }
  return { matches: saved, masteries: masteries.length, rank: null, source: "Riot API" };
}

/** Queues whose whole season is downloaded: Solo/Duo, Flex, Ranked 5s, Clash. */
export const SEASON_QUEUES = [420, 440, 710, 700] as const;
const PAGE = 100;
/** The proxy accepts start ≤ 1000: up to 1100 games per queue. */
const MAX_START = 1000;

/** Season = calendar year, as in "Mis campeones". */
export function seasonStartMs(now = Date.now()): number {
  return new Date(new Date(now).getFullYear(), 0, 1).getTime();
}

/**
 * Downloads every game of the current season in the season queues that isn't
 * stored yet. Riot lists ids newest first, so each queue is read page by page
 * until a game older than the season start. Stored games cost no download
 * (their end time comes from the database), so later syncs only list pages.
 * Returns how many games were saved.
 */
export async function backfillSeason(
  cfg: RiotConfig & { puuid?: string },
  onProgress: (p: SyncProgress) => void,
  now = Date.now(),
  /** Called when nothing was left out: no page or game failed. */
  onComplete: () => void = () => {}
): Promise<number> {
  const since = seasonStartMs(now);
  const ends = await storedMatchEnds(cfg.puuid ?? null);
  let saved = 0;
  let missing = false;
  for (const queue of SEASON_QUEUES) {
    for (let start = 0; start <= MAX_START; start += PAGE) {
      const ids = await getRecentMatchIds(cfg, cfg.puuid!, PAGE, queue, start);
      let reachedOlder = false;
      for (const id of ids) {
        let end = ends.get(id);
        if (end === undefined) {
          const m = await getMatch(cfg, cfg.puuid!, id).catch(() => null);
          if (!m) {
            missing = true;
            continue;
          }
          end = m.gameEndTimestampMs;
          if (end < since) {
            reachedOlder = true;
            break;
          }
          await saveMatch(m, cfg.puuid ?? null);
          ends.set(id, end);
          saved++;
          onProgress({
            source: "Riot API",
            done: saved,
            total: 0,
            message: `Temporada: ${saved} partidas nuevas`,
            messageKey: "sync.season",
            messageParams: { done: saved },
          });
        } else if (end < since) {
          reachedOlder = true;
          break;
        }
      }
      if (reachedOlder || ids.length < PAGE) break;
    }
  }
  if (!missing) onComplete();
  return saved;
}
