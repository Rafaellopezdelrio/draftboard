// Scouted players of both teams in champ select, shared by the lobby panel
// and the team coach (rival solo queue mains -> ban / take calls). One fetch
// per roster: callers share progress as well as the final result.

import { useEffect, useState } from "react";
import { scoutTeam, type ScoutedPlayer } from "../services/lobbyScout";
import { hiddenByGame, type LcuChampSelectSession, type LcuPlayer } from "../services/lcuService";

export interface LobbyScout {
  myTeam: Array<ScoutedPlayer | null>;
  theirTeam: Array<ScoutedPlayer | null>;
  loading: boolean;
  /** Players the game hides on purpose (never looked up, Riot policy). */
  hiddenCount: number;
  /** Visible slots only. Hidden identities never reach either view. */
  missing?: Array<{ cellId: number; enemy: boolean; name?: string; pending: boolean }>;
}

type Teams = [Array<ScoutedPlayer | null>, Array<ScoutedPlayer | null>];
type Snapshot = { mine: Teams[0]; theirs: Teams[1]; done: [boolean, boolean] };
type Listener = (snapshot: Snapshot) => void;
const cache = new Map<string, { at: number; snapshot: Snapshot; listeners: Set<Listener> }>();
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
    if (!n) return before[i] ? { ...before[i], retained: true } : null;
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
    merged.retained = solo === o || (n.soloRank === null && o.soloRank !== null);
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
  const [teams, setTeams] = useState<(Snapshot & { key: string }) | null>(null);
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
  const key = active ? `${session.gameId ?? ""}|${roster(session.myTeam)}|${roster(session.theirTeam)}` : "";

  useEffect(() => {
    if (!active) {
      // Back in champ select with the same group later: look again from zero.
      if (teams && !cache.get(teams.key)?.listeners.size) cache.delete(teams.key);
      if (rescout.n > 0) setRescout({ key: "", n: 0 });
      // and never show the old (maybe incomplete) result while it loads.
      setTeams(null);
      return;
    }
    const hit = cache.get(key);
    const shown = teams?.key === key ? teams : null;
    let entry = hit && Date.now() - hit.at < CACHE_MS ? hit : undefined;
    if (!entry) {
      // Sorted by cell like the roster key: keepBetter keeps a failed row by
      // its index, so the same key must always give the same order.
      const asInput = (team: LcuPlayer[]) =>
        [...team].sort((a, b) => a.cellId - b.cellId).map((p) =>
          lookable(p)
            ? { cellId: p.cellId, championId: p.championId, summonerId: p.summonerId, puuid: p.puuid, gameName: p.gameName }
            : { cellId: p.cellId, championId: p.championId }
        );
      const snapshot: Snapshot = { mine: shown?.mine ?? [], theirs: shown?.theirs ?? [], done: [false, false] };
      const request = { at: Date.now(), snapshot, listeners: new Set<Listener>() };
      entry = request;
      cache.delete(key);
      cache.set(key, request);
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
      const start = (team: LcuPlayer[], side: "mine" | "theirs") => {
        const input = asInput(team);
        let latest: Teams[0] = input.filter((p) => p.puuid || p.summonerId).map(() => null);
        const publish = (rows: Teams[0], done = false) => {
          latest = rows;
          snapshot[side] = shown ? keepBetter(shown[side], rows) : rows;
          snapshot.done[side === "mine" ? 0 : 1] = done;
          if (snapshot.done.every(Boolean) && incomplete([snapshot.mine, snapshot.theirs]) && cache.get(key) === request)
            cache.delete(key);
          request.listeners.forEach((notify) => notify(snapshot));
        };
        void scoutTeam(input, publish, shown?.[side]).then(
          (rows) => publish(rows, true),
          () => publish(latest, true)
        );
      };
      start(session.myTeam, "mine");
      start(session.theirTeam, "theirs");
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tries = rescout.key === key ? rescout.n : 0;
    const receive: Listener = ({ mine, theirs, done }) => {
      setTeams({ key, mine, theirs, done: [...done] });
      if (done.every(Boolean) && incomplete([mine, theirs]) && tries < RESCOUT_MAX) {
        timer = setTimeout(() => setRescout({ key, n: tries + 1 }), RESCOUT_MS);
      }
    };
    entry.listeners.add(receive);
    receive(entry.snapshot);
    return () => {
      entry.listeners.delete(receive);
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, rescout]);

  const current = active && teams?.key === key ? teams : null;
  const missing = (players: LcuPlayer[], enemy: boolean) => {
    const rows = enemy ? current?.theirs : current?.mine;
    return players.filter((p) => {
      if (!idOf(p)) return false;
      const row = rows?.find((r) => r?.cellId === p.cellId);
      return row?.soloSeason === undefined && row?.soloRecent === undefined;
    }).map((p) => ({ cellId: p.cellId, enemy, name: p.gameName, pending: !current?.done[enemy ? 1 : 0] }));
  };
  return {
    myTeam: current?.mine ?? [],
    theirTeam: current?.theirs ?? [],
    loading: active && !current?.done.every(Boolean),
    missing: session ? [...missing(session.myTeam, false), ...missing(session.theirTeam, true)] : [],
    hiddenCount,
  };
}

/** Test hook: forget shared scouts between tests. */
export function clearLobbyScoutCache() {
  cache.clear();
}
