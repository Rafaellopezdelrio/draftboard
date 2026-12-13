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

const incomplete = ([mine, theirs]: Teams) => [...mine, ...theirs].some((p) => !!p?.puuid && p.soloRecent === undefined);

export function useLobbyScout(session: LcuChampSelectSession | null, meCell: number | null | undefined): LobbyScout {
  const [teams, setTeams] = useState<{ key: string; mine: Teams[0]; theirs: Teams[1] } | null>(null);
  const [rescout, setRescout] = useState({ key: "", n: 0 });
  // Hidden players are never looked up, except yourself. Champ select gives
  // the PUUID of every player it shows; summonerId is the older fallback.
  const lookable = (p: LcuPlayer) => !hiddenByGame(p) || p.cellId === meCell;
  const idOf = (p: LcuPlayer) => (lookable(p) ? p.puuid || p.summonerId || "" : "");
  const hiddenCount = session
    ? [...session.myTeam, ...session.theirTeam].filter((p) => !lookable(p)).length
    : 0;
  // Re-scout only on roster changes (dodges, swaps), not on hovers or locks.
  const roster = (team: LcuPlayer[] | undefined) => (team ?? []).map(idOf).filter(Boolean).sort().join(",");
  const key = session ? `${roster(session.myTeam)}|${roster(session.theirTeam)}` : "";

  useEffect(() => {
    if (!session) return;
    const hit = cache.get(key);
    let promise = hit && Date.now() - hit.at < CACHE_MS ? hit.promise : undefined;
    if (!promise) {
      const asInput = (team: LcuPlayer[]) =>
        team.map((p) =>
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
    promise.then((result) => {
      if (cancelled) return;
      setTeams({ key, mine: result[0], theirs: result[1] });
      if (incomplete(result) && tries < RESCOUT_MAX) {
        if (cache.get(key)?.promise === promise) cache.delete(key);
        timer = setTimeout(() => setRescout({ key, n: tries + 1 }), RESCOUT_MS);
      }
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, rescout]);

  const current = session && teams?.key === key ? teams : null;
  return {
    myTeam: current?.mine ?? [],
    theirTeam: current?.theirs ?? [],
    loading: !!session && !current,
    hiddenCount,
  };
}

/** Test hook: forget shared scouts between tests. */
export function clearLobbyScoutCache() {
  cache.clear();
}
