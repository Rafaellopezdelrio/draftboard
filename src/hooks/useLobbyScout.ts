// Scouted players of both teams in champ select, shared by the lobby panel
// and the team coach (rival solo queue mains -> ban / take calls). One fetch
// per roster: callers with the same roster share the same promise.

import { useEffect, useState } from "react";
import { scoutTeam, type ScoutedPlayer } from "../services/lobbyScout";
import { hiddenByGame, type LcuChampSelectSession, type LcuPlayer } from "../services/lcuService";

export interface LobbyScout {
  myTeam: Array<ScoutedPlayer | null>;
  theirTeam: Array<ScoutedPlayer | null>;
  loading: boolean;
  /** Players the game hides on purpose (never looked up, Riot policy). */
  hiddenCount: number;
}

type Teams = [Array<ScoutedPlayer | null>, Array<ScoutedPlayer | null>];
const cache = new Map<string, { at: number; promise: Promise<Teams> }>();
/** A roster seen again later (same group, next game) is scouted afresh. */
const CACHE_MS = 10 * 60_000;
const CACHE_MAX = 8;
/** A scout missing someone's history (the client was busy) is looked up
 * again, so one slow moment does not blank the roster for 10 minutes. */
export const RESCOUT_MS = 5000;
export const RESCOUT_MAX = 3;

// A player with op.gg's season is complete even without the client's history:
// a retry could only lose it.
// A null row is a visible player whose lookup failed (hidden players are not
// in the result at all), so it is incomplete too.
const incomplete = ([mine, theirs]: Teams) =>
  [...mine, ...theirs].some((p) => p === null || (!!p.puuid && p.soloRecent === undefined && p.soloSeason === undefined));

/** A retry (for someone else) must not lose what a player already had:
 * anything missing now keeps its earlier value, and the solo queue block
 * (season > more recent games) comes from the better of the two rows. */
const keepBetter = (before: Array<ScoutedPlayer | null>, now: Array<ScoutedPlayer | null>) =>
  now.map((n, i) => {
    // Same roster key -> same players in the same (cell) order, so a failed lookup
    // (null, no identity left) keeps the row at its index.
    if (!n) return before[i] ?? null;
    const o = before.find(
      (b) => b?.cellId === n.cellId && (n.puuid ? b?.puuid === n.puuid : !!n.summonerId && b?.summonerId === n.summonerId)
    );
    if (!o) return n;
    const merged: ScoutedPlayer = { ...o };
    for (const [k, v] of Object.entries(n)) if (v !== undefined) (merged as unknown as Record<string, unknown>)[k] = v;
    const solo =
      n.soloSeason !== undefined ? n
      : o.soloSeason !== undefined ? o
      : (o.soloRecent ?? -1) > (n.soloRecent ?? -1) ? o : n;
    // A failed rank lookup comes back as null and zeros; a rank seen earlier
    // in the same champ select is still right.
    if (n.soloRank === null && o.soloRank !== null) {
      merged.soloRank = o.soloRank;
      merged.soloLp = o.soloLp;
      merged.soloWinRate = o.soloWinRate;
      merged.soloGames = o.soloGames;
    }
    merged.soloSeason = solo.soloSeason;
    merged.soloRecent = solo.soloRecent;
    merged.soloChamps = solo.soloChamps;
    return merged;
  });

export function useLobbyScout(session: LcuChampSelectSession | null, myPuuid: string | null | undefined): LobbyScout {
  const [teams, setTeams] = useState<{ key: string; mine: Teams[0]; theirs: Teams[1] } | null>(null);
  const [rescout, setRescout] = useState({ key: "", n: 0 });
  // Hidden players are never looked up, except yourself, recognised by your
  // own PUUID: the client's cell number for you is wrong for a moment at the
  // start of champ select and could point at a hidden teammate. Champ select
  // gives the PUUID of every player it shows; summonerId is the fallback.
  const lookable = (p: LcuPlayer) => !hiddenByGame(p) || (!!myPuuid && p.puuid === myPuuid);
  const idOf = (p: LcuPlayer) => (lookable(p) ? p.puuid || p.summonerId || "" : "");
  const hiddenCount = session
    ? [...session.myTeam, ...session.theirTeam].filter((p) => !lookable(p)).length
    : 0;
  // Re-scout only on roster changes (dodges, swaps), not on hovers or locks.
  // The cell is part of the key: the same group back with players in other
  // cells must not reuse rows tied to the old cells.
  const roster = (team: LcuPlayer[] | undefined) =>
    (team ?? []).map((p) => (idOf(p) ? `${p.cellId}:${idOf(p)}` : "")).filter(Boolean).sort().join(",");
  // A session with nobody in it (champ select closing) counts as leaving.
  const active = !!session && session.myTeam.length + session.theirTeam.length > 0;
  const key = active ? `${roster(session.myTeam)}|${roster(session.theirTeam)}` : "";

  useEffect(() => {
    if (!active) {
      // Back in champ select with the same group later: look again from zero.
      if (rescout.n > 0) setRescout({ key: "", n: 0 });
      // and never show the old (maybe incomplete) result while it loads.
      setTeams(null);
      return;
    }
    const hit = cache.get(key);
    let promise = hit && Date.now() - hit.at < CACHE_MS ? hit.promise : undefined;
    if (!promise) {
      // Sorted by cell like the roster key: keepBetter keeps a failed row by
      // its index, so the same key must always give the same order.
      const asInput = (team: LcuPlayer[]) =>
        [...team].sort((a, b) => a.cellId - b.cellId).map((p) =>
          lookable(p)
            ? { cellId: p.cellId, championId: p.championId, summonerId: p.summonerId, puuid: p.puuid, gameName: p.gameName }
            : { cellId: p.cellId, championId: p.championId }
        );
      promise = Promise.all([scoutTeam(asInput(session.myTeam)), scoutTeam(asInput(session.theirTeam))]);
      cache.delete(key);
      cache.set(key, { at: Date.now(), promise });
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tries = rescout.key === key ? rescout.n : 0;
    const shown = teams?.key === key ? teams : null;
    promise.then((raw) => {
      const result: Teams = shown ? [keepBetter(shown.mine, raw[0]), keepBetter(shown.theirs, raw[1])] : raw;
      // Never keep an incomplete scout, even if you left meanwhile: the next
      // visit looks again. A complete one is kept as shown (merged).
      const entry = cache.get(key);
      if (entry?.promise === promise) {
        if (incomplete(result)) cache.delete(key);
        else if (result !== raw) cache.set(key, { at: entry.at, promise: Promise.resolve(result) });
      }
      if (cancelled) return;
      setTeams({ key, mine: result[0], theirs: result[1] });
      if (incomplete(result) && tries < RESCOUT_MAX) {
        timer = setTimeout(() => setRescout({ key, n: tries + 1 }), RESCOUT_MS);
      }
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, rescout]);

  const current = active && teams?.key === key ? teams : null;
  return {
    myTeam: current?.mine ?? [],
    theirTeam: current?.theirs ?? [],
    loading: active && !current,
    hiddenCount,
  };
}

/** Test hook: forget shared scouts between tests. */
export function clearLobbyScoutCache() {
  cache.clear();
}
