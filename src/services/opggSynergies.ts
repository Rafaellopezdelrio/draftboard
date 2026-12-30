// Duo win rates from op.gg (via our worker, /opgg/synergies): for an ally
// already picked, the champions of another lane that win most next to it.
import type { Role } from "../types/champion";
import { getRiotProxyUrl } from "./riotApi";
import { fetchProxyJson } from "./proxyFetch";
import { ROLE_TO_OPGG } from "./opggMatchups";
import { all, isNum, isText, listOf, shape } from "./answer";

export interface OpggSynergy {
  championId: number;
  championName: string;
  play: number;
  win: number;
  /** 0-100, as op.gg gives it. */
  winRate: number;
}

const isSynergies = shape({
  synergies: listOf(shape({ championName: isText, ...all(isNum, "championId", "play", "win", "winRate") })),
});

const cache = new Map<string, { ts: number; data: OpggSynergy[] }>();
const CACHE_TTL_MS = 30 * 60 * 1000;

/** Never throws: no data (or an older server without the route) is []. */
export async function fetchOpggSynergies(allyDdId: string, allyRole: Role, withRole: Role): Promise<OpggSynergy[]> {
  if (allyRole === withRole) return [];
  const key = `${allyDdId}:${allyRole}:${withRole}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) return hit.data;
  const proxyUrl = getRiotProxyUrl();
  if (!proxyUrl) return [];
  const url =
    `${proxyUrl}/opgg/synergies?champion=${encodeURIComponent(allyDdId.toLowerCase())}` +
    `&role=${ROLE_TO_OPGG[allyRole]}&with=${ROLE_TO_OPGG[withRole]}`;
  try {
    const data = await fetchProxyJson<{ synergies?: OpggSynergy[] }>(url, isSynergies);
    const rows = data.synergies ?? [];
    if (rows.length > 0) cache.set(key, { ts: Date.now(), data: rows });
    return rows;
  } catch {
    return [];
  }
}
