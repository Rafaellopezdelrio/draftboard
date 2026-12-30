// match-v5 details kept on this PC: a finished game never changes, so each
// one is asked to Riot once and then read from here (profile rows, friends,
// post-game). The newest MAX games stay; older ones are dropped.

import { getMatchFull, type MatchFull, type RiotConfig } from "./riotApi";
import { isKeptMatch } from "./riotAnswers";

const MAX = 80;
const INDEX = "draftboard:match-index";
const key = (id: string) => `draftboard:match:${id}`;
const memo = new Map<string, MatchFull>();
const inFlight = new Map<string, Promise<MatchFull>>();

/** Games saved from the LoL client are "LCU_<id>"; Riot wants "<PLATFORM>_<id>". */
export function riotMatchId(cfg: Pick<RiotConfig, "region">, matchId: string): string {
  return matchId.startsWith("LCU_") ? `${cfg.region.toUpperCase()}_${matchId.slice(4)}` : matchId;
}

function readIndex(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(INDEX) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function store(m: MatchFull): void {
  try {
    const index = [m.matchId, ...readIndex().filter((id) => id !== m.matchId)];
    for (const old of index.slice(MAX)) localStorage.removeItem(key(old));
    localStorage.setItem(key(m.matchId), JSON.stringify(m));
    localStorage.setItem(INDEX, JSON.stringify(index.slice(0, MAX)));
  } catch {
    // storage full or blocked: asked to Riot again next time
  }
}

/** Remove only the deleted account's games, including any pending writes. */
export function forgetMatches(ids: string[]): void {
  const removed = new Set(ids);
  for (const id of removed) {
    memo.delete(id);
    inFlight.delete(id);
    globalThis.localStorage?.removeItem(key(id));
  }
  const remaining = readIndex().filter((id) => !removed.has(id));
  if (remaining.length) localStorage.setItem(INDEX, JSON.stringify(remaining));
  else globalThis.localStorage?.removeItem(INDEX);
}

/** The stored copy, if any (no network). */
export function cachedMatch(cfg: Pick<RiotConfig, "region">, matchId: string): MatchFull | null {
  const id = riotMatchId(cfg, matchId);
  const hit = memo.get(id);
  if (hit) return hit;
  try {
    const raw = localStorage.getItem(key(id));
    if (!raw) return null;
    const m = JSON.parse(raw) as MatchFull;
    if (!isKeptMatch(m)) return null; // damaged: asked to Riot again
    memo.set(id, m);
    return m;
  } catch {
    return null;
  }
}

/** The game's details: from this PC when kept, otherwise from Riot (then
 *  kept; with `keep` false, as for other players' games, only in memory so
 *  they don't push the player's own games out). */
export async function getMatchFullCached(cfg: RiotConfig, matchId: string, keep = true): Promise<MatchFull> {
  const id = riotMatchId(cfg, matchId);
  const hit = cachedMatch(cfg, id);
  if (hit) return hit;
  const pending = inFlight.get(id);
  if (pending) return pending;
  const p = getMatchFull(cfg, id)
    .then((m) => {
      if (inFlight.get(id) !== p) return m;
      memo.set(id, m);
      if (keep) store(m);
      return m;
    })
    .finally(() => {
      if (inFlight.get(id) === p) inFlight.delete(id);
    });
  inFlight.set(id, p);
  return p;
}

/** Details of several games, a few calls at a time to stay inside Riot's
 *  limits; games that fail are left out (asked again next time). */
export async function loadMatches(cfg: RiotConfig, matchIds: string[], batch = 4, keep = true): Promise<MatchFull[]> {
  const out: MatchFull[] = [];
  for (let i = 0; i < matchIds.length; i += batch) {
    const part = await Promise.all(matchIds.slice(i, i + batch).map((id) => getMatchFullCached(cfg, id, keep).catch(() => null)));
    for (const m of part) if (m) out.push(m);
  }
  return out;
}

export function __testOnly_resetMatchCache() {
  memo.clear();
  inFlight.clear();
}
