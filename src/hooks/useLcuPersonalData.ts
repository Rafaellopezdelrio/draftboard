// Personal data pull from the LCU (masteries + rank) with Riot-API
// fallback. Runs whenever the LCU connection state flips — so reopening
// the client mid-session picks up the latest mastery / rank without an
// app restart.
//
// Also tags Sentry events with an anonymised PUUID hash so we can group
// "this same person hit this same bug" across sessions without ever
// learning who they are. Raw PUUID never leaves the device.
//
// Extracted from App.tsx so the layout shell stays focused on layout.

import { useEffect, useRef, useState } from "react";
import { lcuFlexRank, lcuMasteries, lcuRank } from "../services/lcuPersonalData";
import { loadSettings } from "../services/settingsRepo";
import { recordLp } from "../services/lpHistory";
import { getCurrentSummoner } from "../services/lcuService";
import {
  getTopMasteries,
  getLeagueEntriesByPuuid,
  getRiotProxyUrl,
  type ChampionMasteryDto,
} from "../services/riotApi";
import { setCoachEloBucket } from "../engine/coachEngine";
import { ACCOUNT_CHANGED_EVENT } from "../services/accountResolve";
import { fromMyClient } from "../services/clientAccount";
import { loadLastMasteries, saveLastMasteries } from "../services/lastMasteries";

/** Solo-queue rank as shown to the player. */
export interface SoloRank {
  tier: string;
  division: string;
  lp: number;
  /** Season totals in Ranked Solo/Duo. */
  wins: number;
  losses: number;
}

/** null = not known (client closed, never seen); "unranked" = known to have
 * no solo-queue rank. */
export type RankState = SoloRank | "unranked" | null;

interface LcuPersonalData {
  masteries: ChampionMasteryDto[];
  rankTier: string | null;
  rank: RankState;
  /** Set only when what is shown is from before because a new read failed:
   * when it was read (null = kept by a version that didn't write it down). */
  masteriesSavedAt?: number;
  rankSavedAt?: number | null;
  /** Why `rank` is null: still being read, or it couldn't be. Not set when
   * there is nobody to ask until the LoL client opens. */
  rankMissing?: RankMissing;
}

export type RankMissing = "reading" | "unread";

/** One remembered rank per account: a smurf's rank never shows for the main. */
const lastRankKey = (account: string | undefined) => `draftboard:last-solo-rank:${account || "none"}`;

/** Apart from the rank, so a version without it still reads the rank. */
const lastRankAtKey = (account: string | undefined) => `draftboard:last-solo-rank-at:${account || "none"}`;

function saveLastRank(account: string | undefined, rank: SoloRank | "unranked"): void {
  try {
    localStorage.setItem(lastRankKey(account), JSON.stringify(rank));
    localStorage.setItem(lastRankAtKey(account), String(Date.now()));
  } catch {
    // storage unavailable: nothing to remember
  }
}

function loadLastRank(account: string | undefined): RankState {
  try {
    const raw = localStorage.getItem(lastRankKey(account));
    if (!raw) return null;
    const v = JSON.parse(raw) as unknown;
    if (v === "unranked") return v;
    if (v && typeof v === "object" && typeof (v as SoloRank).tier === "string") {
      const r = v as SoloRank;
      return {
        tier: r.tier,
        division: String(r.division ?? ""),
        lp: Number(r.lp) || 0,
        wins: Number(r.wins) || 0,
        losses: Number(r.losses) || 0,
      };
    }
  } catch {
    // unreadable: treat as unknown
  }
  return null;
}

function lastRankAt(account: string | undefined): number | null {
  try {
    return Number(localStorage.getItem(lastRankAtKey(account))) || null;
  } catch {
    return null;
  }
}

/** After a failed read of Riot: tried again on its own, a few times only. */
const RETRY_MS = 60_000;
const MAX_RETRIES = 5;

/** Refetches on every `lcuConnected` transition and whenever `refreshKey`
 * changes (the caller flips it around the end of a game, so the LP shown is
 * the new one). Cheap — single LCU call + Riot fallback only when LCU misses. */
export function useLcuPersonalData(lcuConnected: boolean, refreshKey: string | null = null): LcuPersonalData {
  const [mastery, setMastery] = useState<{ list: ChampionMasteryDto[]; at: number; old?: boolean }>({ list: [], at: 0 });
  const [rank, setRank] = useState<RankState>(null);
  const [rankSavedAt, setRankSavedAt] = useState<number | null | undefined>(undefined);
  const [rankMissing, setRankMissing] = useState<RankMissing | undefined>("reading");
  /** Account the state above belongs to. */
  const shownFor = useRef<string | undefined>(undefined);
  const [retryTick, setRetryTick] = useState(0);
  const retries = useRef({ tick: 0, done: 0 });
  // Switching account (a smurf) changes the rank and masteries: read again.
  const [accountTick, setAccountTick] = useState(0);
  useEffect(() => {
    const onChange = () => setAccountTick((n) => n + 1);
    window.addEventListener(ACCOUNT_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(ACCOUNT_CHANGED_EVENT, onChange);
  }, []);

  useEffect(() => {
    // Guard against stale writes: if lcuConnected flips again (or the
    // component unmounts) before these awaits resolve, an older run must
    // not clobber state set by a newer one. Flip `cancelled` in cleanup
    // and bail before every setState.
    let cancelled = false;
    // Any other reason to read (end of a game, another account) starts the count again.
    if (retries.current.tick === retryTick) retries.current.done = 0;
    retries.current.tick = retryTick;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const retryLater = () => {
      if (cancelled || retryTimer || retries.current.done >= MAX_RETRIES) return;
      retries.current.done++;
      retryTimer = setTimeout(() => setRetryTick((n) => n + 1), RETRY_MS);
    };
    (async () => {
      // Riot fallback is available when a personal key OR the shared proxy is
      // configured — most users run proxy-only (no personal key), so gating on
      // apiKey alone left them with NO masteries/rank when the client is closed.
      const cfg = await loadSettings();
      if (cancelled) return;
      // Another account: the previous one's data never stays while its own
      // arrives, nor if it never does.
      if (shownFor.current && shownFor.current !== cfg?.puuid) {
        setMastery({ list: [], at: 0 });
        setRank(null);
        setRankSavedAt(undefined);
        setRankMissing("reading");
      }
      shownFor.current = cfg?.puuid;
      const hasRiotAccess = !!cfg?.puuid && (!!cfg.apiKey || !!getRiotProxyUrl());

      // ── Masteries: LCU first (no key needed), Riot API fallback ──
      // The client answers for whoever is logged in; the saved account may
      // still be the previous one (just switched, or Riot can't be asked).
      const fromLcu = (await fromMyClient(cfg, lcuMasteries)) ?? [];
      if (cancelled) return;
      if (fromLcu.length > 0) {
        setMastery({ list: fromLcu, at: Date.now() });
      } else if (hasRiotAccess) {
        const account = cfg!.puuid!;
        getTopMasteries(cfg!, account, 20)
          .then((m) => {
            if (cancelled) return;
            saveLastMasteries(account, m);
            setMastery({ list: m, at: Date.now() });
          })
          .catch(() => {
            if (cancelled) return;
            retryLater();
            const kept = loadLastMasteries(account);
            setMastery((now) => (now.list.length ? { ...now, old: true } : kept ? { ...kept, old: true } : now));
          });
      }

      // ── Rank: feeds coach calibration + suggestion engine + benchmarks ──
      // LCU first, Riot API fallback (solo-queue tier) so the rank-dependent
      // features use the real bracket instead of defaults when LoL is closed.
      // Each queue checked on its own: someone can log in and out between both
      // reads. If either isn't surely of this account, neither counts.
      const soloRead = await fromMyClient(cfg, async () => ({ rank: await lcuRank().catch(() => null) }));
      // The client can give Flex without SoloQ.
      const flexRead = soloRead && (await fromMyClient(cfg, async () => ({ rank: await lcuFlexRank().catch(() => null) })));
      const client = soloRead && flexRead ? { solo: soloRead.rank, flex: flexRead.rank } : null;
      const fromClient = client?.solo ?? null;
      const clientFlex = client?.flex ?? null;
      // Just opened, it may not say yet who is logged in.
      if (!client && lcuConnected) retryLater();
      let riotFlex: typeof clientFlex = null;
      let next: RankState = null;
      let savedAt: number | null | undefined;
      if (fromClient)
        next = isRanked(fromClient.tier)
          ? {
              tier: fromClient.tier,
              division: fromClient.division,
              lp: fromClient.leaguePoints,
              wins: fromClient.wins,
              losses: fromClient.losses,
            }
          : "unranked";
      if (cancelled) return;
      if (!next && hasRiotAccess) {
        try {
          const entries = await getLeagueEntriesByPuuid(cfg!, cfg!.puuid!);
          if (cancelled) return;
          const solo = entries.find((e) => e.queueType === "RANKED_SOLO_5x5");
          const f = entries.find((e) => e.queueType === "RANKED_FLEX_SR");
          if (f && isRanked(f.tier)) riotFlex = { ...f, division: f.rank };
          next = solo && isRanked(solo.tier) ? { tier: solo.tier, division: solo.rank, lp: solo.leaguePoints, wins: solo.wins, losses: solo.losses } : "unranked";
        } catch {
          // no rank available — fall through to the last one seen
          retryLater();
        }
      }
      if (cancelled) return;
      const flex = clientFlex || riotFlex;
      if (flex && cfg?.puuid)
        recordLp(cfg.puuid, "flex", { tier: flex.tier, division: flex.division, lp: flex.leaguePoints, wins: flex.wins, losses: flex.losses, seasonId: flex.seasonId });
      // Client closed and no Riot access (e.g. a fresh install): show the last
      // rank seen instead of nothing.
      if (next) {
        saveLastRank(cfg?.puuid, next);
        // A fresh read (not the remembered one) is a point on the LP chart.
        if (next !== "unranked" && cfg?.puuid) recordLp(cfg.puuid, "solo", { ...next, seasonId: fromClient?.seasonId });
      } else {
        next = loadLastRank(cfg?.puuid);
        if (next) savedAt = lastRankAt(cfg?.puuid);
      }
      if (next && next !== "unranked") setCoachEloBucket(next.tier);
      setRank(next);
      setRankSavedAt(savedAt);
      setRankMissing(!next && (lcuConnected || hasRiotAccess) ? "unread" : undefined);

      // ── Sentry anonymous user grouping ──
      // Tag events with hash(PUUID) so dashboard issues can group
      // "this user keeps hitting bug X" without storing identity.
      try {
        const me = await getCurrentSummoner();
        if (cancelled) return;
        if (me?.puuid) {
          const { setSentryAnonUser } = await import("../services/sentry");
          setSentryAnonUser(me.puuid);
        }
      } catch {
        // LCU offline — Sentry user stays unset.
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
    };
  }, [lcuConnected, refreshKey, accountTick, retryTick]);

  return {
    masteries: mastery.list,
    rankTier: rank && rank !== "unranked" ? rank.tier : null,
    rank,
    masteriesSavedAt: mastery.old ? mastery.at : undefined,
    rankSavedAt,
    rankMissing,
  };
}

/** The client reports unranked players with an empty tier or "NONE". */
function isRanked(tier: string | undefined): tier is string {
  return !!tier && tier.toUpperCase() !== "NONE";
}
