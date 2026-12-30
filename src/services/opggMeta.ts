// op.gg tier list — via our Cloudflare Worker proxy (which calls the public
// op.gg MCP server, parses the Python-repr response, returns clean JSON).
//
// Why through the proxy: Tauri's HTTP plugin had issues with op.gg's MCP
// (chunked transfer + JSON-RPC). The CF Worker handles all that complexity
// server-side and returns simple JSON. Plus edge caching makes it fast.
import type { MetaTier, Role } from "../types/champion";
import { getRiotProxyUrl } from "./riotApi";
import { fetchProxyJson } from "./proxyFetch";
import { trackFetch } from "./breadcrumbs";
import { emitFetchFailure } from "./fetchNotify";
import { lanePickRates } from "../engine/blindPicks";
import { all, isFilled, isNum, listOf, oneOf, optional, shape } from "./answer";

interface OpggLaneEntry {
  name: string;
  tier: "S" | "A" | "B" | "C" | "D";
  winRate: number;
  pickRate: number;
  banRate: number;
  kda: number;
  rank: number;
  games?: number;
  exactWinRate?: number;
}

interface OpggTierListResponse {
  top: OpggLaneEntry[];
  mid: OpggLaneEntry[];
  jungle: OpggLaneEntry[];
  adc: OpggLaneEntry[];
  support: OpggLaneEntry[];
}

/** What every op.gg tier row needs, whichever list it is in. */
export const TIER_ROW = {
  name: isFilled,
  tier: oneOf("S+", "S", "A", "B", "C", "D"),
  ...all(isNum, "winRate", "pickRate", "banRate"),
  ...all(optional(isNum), "games", "exactWinRate"),
};
/** Every lane: a list with one missing would look complete and be wrong. */
const isTierList = shape(all(listOf(shape(TIER_ROW), 1), "top", "mid", "jungle", "adc", "support"));

const LANE_TO_ROLE: Record<keyof OpggTierListResponse, Role> = {
  top: "TOP",
  mid: "MIDDLE",
  jungle: "JUNGLE",
  adc: "BOTTOM",
  support: "UTILITY",
};

/**
 * Fetch the full tier list (all 5 roles in one request) via our CF Worker
 * proxy. Maps champion names → numeric Riot keys using the passed map.
 *
 * Returns empty array on failure (silent fallback to other sources).
 */
export async function fetchOpggMetaAllRoles(
  nameToKey: Map<string, string>,
  patch?: string
): Promise<MetaTier[]> {
  servedSavedAt = null;
  const proxyUrl = getRiotProxyUrl();
  if (!proxyUrl) {
    // eslint-disable-next-line no-console
    console.warn("[opgg] no proxy configured — skipping tier list fetch");
    return [];
  }
  const url = `${proxyUrl}/opgg/tierlist`;
  try {
    // Retry 3x with exp backoff — Cloudflare workers can briefly 5xx
    // during cold starts or origin restarts. A single bad attempt would
    // empty the entire tier-list panel; the wrapped call gives us three
    // honest tries before falling back to the next meta source.
    const data = await fetchProxyJson<OpggTierListResponse>(url, isTierList);
    const { result, unknownCount } = toMetaTiers(data, nameToKey);
    if (result.length > 0) saveLastGood(data, patch);
    // eslint-disable-next-line no-console
    console.log(
      `[opgg] loaded ${result.length} tier entries (${unknownCount} unknown names; worker pre-filtered off-meta picks)`
    );
    if (result.length === 0) {
      // HTTP 200 but 0 parsed entries = op.gg changed the Positions(...) tuple
      // shape and our parser missed. championDb will silently fall back to
      // another meta source; breadcrumb so telemetry reveals the break instead
      // of the user just getting quietly worse data.
      trackFetch("opgg meta", "fail", "scraper 200 but 0 tier entries (op.gg layout change?)");
      return lastGood(nameToKey, patch);
    }
    return result;
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error("[opgg] fetch failed:", e);
    // Notify the UI so the user sees a toast instead of a silently empty
    // tier list panel. emitFetchFailure throttles per-source so an
    // outage doesn't spam toasts.
    emitFetchFailure("op.gg meta", e);
    return lastGood(nameToKey, patch);
  }
}

function toMetaTiers(
  data: Partial<OpggTierListResponse>,
  nameToKey: Map<string, string>
): { result: MetaTier[]; unknownCount: number } {
  const result: MetaTier[] = [];
  let unknownCount = 0;
  for (const laneKey of Object.keys(LANE_TO_ROLE) as Array<keyof OpggTierListResponse>) {
    const role = LANE_TO_ROLE[laneKey];
    const lane: MetaTier[] = [];
    for (const e of data[laneKey] ?? []) {
      const key = nameToKey.get(e.name);
      if (!key) {
        unknownCount++;
        continue;
      }
      lane.push({
        championKey: key,
        role,
        tier: e.tier,
        // op.gg rounds both rates to whole percents; the server sends
        // wins / games, and the games give the pick rate (lanePickRates).
        winRate: e.exactWinRate ?? e.winRate,
        pickRate: e.pickRate,
        banRate: e.banRate,
        games: e.games,
      });
    }
    const rates = lanePickRates(lane);
    // games stay off the rows: on a MetaTier they mean "per-rank list".
    for (const { games: _games, ...row } of lane) result.push({ ...row, pickRate: rates.get(row.championKey) ?? row.pickRate });
  }
  return { result, unknownCount };
}

// Last op.gg list that loaded, so an op.gg or server outage falls back to
// a list a few days old instead of the hand-made one in data/metaTierList
// (which only covers a first launch with op.gg down). Too old = not used:
// the meta moves every patch (two weeks), and a list saved on another patch
// is not used at all.
const LAST_GOOD_KEY = "draftboard-opgg-tierlist";
const LAST_GOOD_MAX_AGE_MS = 21 * 24 * 60 * 60 * 1000;

/** When the last fetch served the saved list: the time it was saved, so the
 * screen can say how old it is instead of passing it off as today's. */
let servedSavedAt: number | null = null;
export function opggSavedListAt(): number | null {
  return servedSavedAt;
}

function saveLastGood(data: OpggTierListResponse, patch?: string): void {
  try {
    localStorage.setItem(LAST_GOOD_KEY, JSON.stringify({ ts: Date.now(), patch, data }));
  } catch {
    // storage full or blocked: the live list still works
  }
}

function lastGood(nameToKey: Map<string, string>, patch?: string): MetaTier[] {
  try {
    const raw = localStorage.getItem(LAST_GOOD_KEY);
    if (!raw) return [];
    const saved = JSON.parse(raw) as { ts?: number; patch?: string; data?: Partial<OpggTierListResponse> };
    if (!saved.data || typeof saved.ts !== "number" || Date.now() - saved.ts > LAST_GOOD_MAX_AGE_MS) return [];
    if (patch && saved.patch && saved.patch !== patch) return [];
    const { result } = toMetaTiers(saved.data, nameToKey);
    if (result.length > 0) servedSavedAt = saved.ts;
    // eslint-disable-next-line no-console
    console.log(`[opgg] op.gg unavailable: using the list saved ${Math.round((Date.now() - saved.ts) / 3_600_000)} h ago`);
    return result;
  } catch {
    return [];
  }
}

/** Longest wait for the per-rank list. A rank the server has not stored yet
 * takes it 12-20 s to build (op.gg slows down under the burst); after that it
 * answers at once. */
export const OPGG_RANK_TIMEOUT_MS = 25_000;

interface OpggRankLaneResponse {
  champions?: Array<OpggLaneEntry & { games: number }>;
}

/**
 * Tier list for ONE rank bracket (op.gg tier names: "gold", "emerald_plus"…).
 * One request per lane — the worker asks op.gg champion by champion, a lane
 * at a time. All five lanes or nothing: a list with a lane missing would look
 * complete and be wrong, so on any gap, failure or timeout this returns []
 * and the caller falls back to the general list.
 */
export async function fetchOpggMetaForRank(
  tier: string,
  nameToKey: Map<string, string>
): Promise<MetaTier[]> {
  const proxyUrl = getRiotProxyUrl();
  if (!proxyUrl) return [];
  const lanes = Object.keys(LANE_TO_ROLE) as Array<keyof OpggTierListResponse>;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const all = Promise.all(
      lanes.map((lane) =>
        fetchProxyJson<OpggRankLaneResponse>(
          `${proxyUrl}/opgg/tierlist-rank?tier=${encodeURIComponent(tier)}&lane=${lane}`,
          shape({ champions: listOf(shape(TIER_ROW)) })
        )
      )
    );
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), OPGG_RANK_TIMEOUT_MS);
    });
    const data = await Promise.race([all, timeout]);
    const result: MetaTier[] = [];
    for (let i = 0; i < lanes.length; i++) {
      const rows = data[i].champions ?? [];
      if (rows.length === 0) return [];
      for (const e of rows) {
        const key = nameToKey.get(e.name);
        if (!key) continue;
        result.push({
          championKey: key,
          role: LANE_TO_ROLE[lanes[i]],
          tier: e.tier,
          winRate: e.winRate,
          pickRate: e.pickRate,
          banRate: e.banRate,
          games: e.games,
        });
      }
    }
    return result;
  } catch (e) {
    // Quiet: the general list takes over and the screen says so.
    trackFetch("opgg rank meta", "fail", String(e).slice(0, 120));
    return [];
  } finally {
    if (timer) clearTimeout(timer);
  }
}
