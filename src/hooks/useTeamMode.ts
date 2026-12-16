// Team mode: reads the lobby from the LoL client (official local API) to know
// when five friends play together and suggests a team style from their main
// champions; the draft then follows the team's picks (liveStyle). Solo and
// duo never see it.

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getSummonerById } from "../services/lcuService";
import { getRiotProxyUrl, getTopMasteries } from "../services/riotApi";
import { settingsOrDefault } from "../services/accountResolve";
import { trackFeature } from "../services/reports";
import type { Champion, ChampionDb } from "../types/champion";
import { isTeamParty, suggestStyle, type PartyInfo, type PlayerPool, type TeamStyle } from "../engine/teamStyle";

/** Phases in which the party is known: before the queue pops and in champ select. */
const PARTY_PHASES = new Set(["Lobby", "Matchmaking", "ReadyCheck", "ChampSelect"]);
/** Friends join the lobby one by one. */
const POLL_MS = 5000;
/** Main champions read per player for the style suggestion. */
const POOL_SIZE = 5;

interface LcuLobby {
  members?: Array<{ summonerId?: number }>;
  gameConfig?: { gameMode?: string };
}

export async function readParty(): Promise<PartyInfo | null> {
  const lobby = await invoke<LcuLobby | null>("lcu_get_json", { path: "/lol-lobby/v2/lobby" });
  if (!lobby || !Array.isArray(lobby.members)) return null;
  return {
    size: lobby.members.length,
    gameMode: lobby.gameConfig?.gameMode ?? null,
    summonerIds: lobby.members.map((m) => m.summonerId ?? 0).filter((id) => id > 0),
  };
}

/** One suggestion per group of players (the same lobby asks once). */
interface Suggestion {
  style: TeamStyle | null;
  /** Each member's mains, for "who covers what" (gapPicks). */
  pools: PlayerPool[];
}

const SUGGESTION_CACHE = new Map<string, Promise<Suggestion>>();

async function fetchSuggestion(ids: number[], db: ChampionDb, previous: PlayerPool[] = []): Promise<Suggestion> {
  const cfg = await settingsOrDefault();
  if (!cfg.apiKey && !getRiotProxyUrl()) return { style: null, pools: [] };
  const pools = [...previous];
  for (const id of ids) {
    if (previous.some((p) => p.summonerId === id)) continue;
    try {
      const sum = await getSummonerById(id);
      if (!sum?.puuid) continue;
      const top = await getTopMasteries(cfg, sum.puuid, POOL_SIZE);
      pools.push({
        summonerId: id,
        name: sum.gameName ?? "?",
        champions: top.map((m) => db.champions[String(m.championId)]).filter((c): c is Champion => !!c),
      });
    } catch {
      // A private or failed profile just leaves that player out.
    }
  }
  return { style: suggestStyle(pools.map((p) => p.champions)), pools };
}

export function __testOnly_resetTeamMode() {
  SUGGESTION_CACHE.clear();
}

export interface TeamMode {
  /** Five together on Summoner's Rift. */
  active: boolean;
  /** The style most of the group can play, once their champions are read. */
  suggested: TeamStyle | null;
  /** Each member's mains ([] until read). */
  pools: PlayerPool[];
}

export function useTeamMode(phase: string | null, db: ChampionDb | null): TeamMode {
  const [party, setParty] = useState<PartyInfo | null>(null);
  const inParty = !!phase && PARTY_PHASES.has(phase);

  useEffect(() => {
    if (!inParty) {
      // Back to the client home or in game: the next lobby is read afresh.
      if (phase === "None") setParty(null);
      return;
    }
    let stale = false;
    const read = () =>
      readParty()
        .then((p) => {
          // A failed read keeps the last known party (champ select included).
          if (!stale && p) setParty(p);
        })
        .catch(() => {});
    void read();
    const t = setInterval(read, POLL_MS);
    return () => {
      stale = true;
      clearInterval(t);
    };
  }, [inParty, phase]);

  const active = isTeamParty(party);
  const key = active && party ? [...party.summonerIds].sort((a, b) => a - b).join(",") : "";
  const [suggested, setSuggested] = useState<({ key: string } & Suggestion) | null>(null);

  useEffect(() => {
    if (!key || !party || !db) return;
    trackFeature("team-mode");
    const ids = party.summonerIds;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const read = (previous?: PlayerPool[]) => {
      let p = SUGGESTION_CACHE.get(key);
      if (!p) {
        p = fetchSuggestion(ids, db, previous).catch(() => ({ style: null, pools: previous ?? [] }));
        SUGGESTION_CACHE.set(key, p);
      }
      void p.then((res) => {
        const incomplete = res.pools.length < ids.length;
        if (incomplete && SUGGESTION_CACHE.get(key) === p) SUGGESTION_CACHE.delete(key);
        if (cancelled) return;
        setSuggested({ key, ...res });
        // Retry only missing players once, without polling Riot for private profiles.
        if (incomplete && !previous) retry = setTimeout(() => read(res.pools), POLL_MS);
      });
    };
    read();
    return () => {
      cancelled = true;
      clearTimeout(retry);
    };
    // `party.summonerIds` is captured through `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, db]);

  const current = suggested && suggested.key === key ? suggested : null;
  return { active, suggested: current?.style ?? null, pools: current?.pools ?? [] };
}
