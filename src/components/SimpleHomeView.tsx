// The home screen (no champ select, no game), laid out like a profile page:
// rank on top, the coach on the last game, the match history, and on the
// right how the recent games went (trends, champions) plus what the app will
// do once the player queues up. Reads only the locally stored match summaries.

import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ChampionDb } from "../types/champion";
import { recentMatches, type MatchRow } from "../services/matchRepo";
import type { Region } from "../services/riotApi";
import { loadSettings } from "../services/settingsRepo";
import { lcuFlexRank, type LcuRankInfo } from "../services/lcuPersonalData";
import { currentLpPoints, ladderValue, loadLpHistory } from "../services/lpHistory";
import { cachedMatch } from "../services/matchCache";
import { killShare, lpChanges, lpOver, scoreAll } from "../engine/matchDetail";
import { mainRole } from "../engine/profileStats";
import { bracketForTier, bracketLabel } from "../engine/rankBenchmarks";
import { perfScore, perfTargets } from "../engine/perfScore";
import { ScoreRing } from "./ui/ScoreRing";
import { GlowEmblem } from "./ui/GlowEmblem";
import { SplashFade } from "./ui/SplashFade";
import { MATCHES_SYNCED_EVENT } from "../services/personalDataSync";
import { ACCOUNT_CHANGED_EVENT } from "../services/accountResolve";
import { fromMyClient } from "../services/clientAccount";
import type { RankMissing, RankState } from "../hooks/useLcuPersonalData";
import { savedNote } from "./ui/savedNote";
import type { Insight } from "../engine/coachEngine";
import { loadMatchInsights, pickKeyPoints } from "../services/matchInsights";
import { queueName } from "./ui/queueName";
import { isRemake, played, resultOf } from "../engine/remake";
import { RESULT_BG, RESULT_TEXT, RESULT_TONE } from "./ui/gameResult";
import { LpChange } from "./ui/LpChange";
import { LastGameCard } from "./home/LastGameCard";
import "./home/solo-pool.css";
import { ChevronDown } from "lucide-react";
import { NO_DIVISION, TIER_COLOR, rankEmblemUrl } from "../data/rankStyle";

interface Props {
  db: ChampionDb;
  rank: RankState;
  /** When `rank` was read, if it is from before (see useLcuPersonalData). */
  rankSavedAt?: number | null;
  rankMissing?: RankMissing;
  /** Changes when a game ends, so the stored matches are read again. */
  refreshKey: string | null;
  onOpenReview: (match: MatchRow) => void;
  onOpenChat: (match: MatchRow) => void;
  onShowDetails: () => void;
}

const PANEL = "iv-panel p-4 flex flex-col gap-3 min-w-0";
/** Games shown in the home history before "Show all". */
const HISTORY_PEEK = 3;
/** Coach points shown before "more details". */
const KEY_POINTS = 3;
const HISTORY_OPEN_KEY = "home.historyOpen";
function readHistoryOpen(): boolean {
  try {
    return localStorage.getItem(HISTORY_OPEN_KEY) === "1";
  } catch {
    return false;
  }
}
const LABEL = "text-[12px] font-semibold text-white/50";
const RECENT = 10;
/** Games in the history and performance columns. */
const FETCH = 30;
/** Games read for the rank card: the season's most played champion, and enough
 *  Ranked Solo/Duo among normals, Arena or ARAM for the squares and the balance. */
const SEASON_FETCH = 200;
const DAY_MS = 86_400_000;
const startOfDay = (ms: number) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
/** Ranked Solo/Duo: the queue the shown rank belongs to. */
const SOLO_QUEUE = 420;
/** Roles where the coach is measured well enough to put its points first
 * (docs/PLAN_CONSEJO.md: jungle only so far). Others keep the plain tip;
 * add a role once its points are checked on real games. */
const KEY_POINT_ROLES = new Set(["JUNGLE"]);
/** One fetch per game and language: the screen re-renders on every phase. */
const keyPointsCache = new Map<string, Promise<Insight[]>>();
function keyPointsFor(matchId: string, db: ChampionDb, lang: string): Promise<Insight[]> {
  const key = `${matchId}|${lang}`;
  let p = keyPointsCache.get(key);
  if (!p) {
    p = loadMatchInsights(matchId, db).then((r) => pickKeyPoints(r.insights, r.insights.length));
    // A failed fetch (offline, Riot down) is tried again next time.
    p.catch(() => keyPointsCache.delete(key));
    keyPointsCache.set(key, p);
  }
  return p;
}
export function __testOnly_resetKeyPoints() {
  keyPointsCache.clear();
}
const DOT: Record<Insight["severity"], string> = {
  bad: "bg-bad",
  warn: "bg-meh",
  good: "bg-good",
  info: "bg-white/40",
};


export type QueueFilter = "all" | "solo" | "flex" | "fives" | "normal" | "aram";
export const QUEUE_FILTERS: QueueFilter[] = ["all", "solo", "flex", "fives", "normal", "aram"];
const QUEUE_IDS: Record<Exclude<QueueFilter, "all">, number[]> = {
  solo: [420],
  flex: [440],
  fives: [710],
  normal: [400, 430, 480, 490],
  aram: [450, 720, 2400], // Clash and Mayhem too
};
export function byQueue<T extends { queueId: number }>(matches: T[], f: QueueFilter): T[] {
  return f === "all" ? matches : matches.filter((m) => QUEUE_IDS[f].includes(m.queueId));
}

export type NextTip =
  | { key: "deaths"; params: { deaths: number } }
  | { key: "farm"; params: { perMin: string } }
  | { key: "vision"; params: Record<string, never> }
  | { key: "win" | "loss"; params: Record<string, never> };

/** One plain thing to work on, from the stored summary of a single game. */
export function nextTip(m: MatchRow): NextTip {
  const minutes = m.durationSec / 60;
  if (m.deaths >= 8 || m.deaths > m.kills + m.assists) return { key: "deaths", params: { deaths: m.deaths } };
  // Junglers and supports don't farm lane minions: the number would mislead.
  // No position = ARAM, Arena and other modes: lane advice doesn't apply.
  const onRift = m.position !== "";
  const farms = onRift && m.position !== "JUNGLE" && m.position !== "UTILITY";
  if (farms && minutes >= 15 && m.cs / minutes < 5)
    return { key: "farm", params: { perMin: (m.cs / minutes).toFixed(1) } };
  if (onRift && m.visionScore != null && minutes >= 15 && m.visionScore / minutes < 0.5)
    return { key: "vision", params: {} };
  return { key: m.win ? "win" : "loss", params: {} };
}

const kdaRatio = (k: number, d: number, a: number) => (k + a) / Math.max(1, d);

export interface ChampLine {
  championId: number;
  games: number;
  wins: number;
  kda: number;
}
/** Most played champions over the given games, most games first. */
export function champLines(matches: MatchRow[], limit = 5): ChampLine[] {
  const by = new Map<number, { games: number; wins: number; k: number; d: number; a: number }>();
  for (const m of matches) {
    if (isRemake(m)) continue;
    const s = by.get(m.championId) ?? { games: 0, wins: 0, k: 0, d: 0, a: 0 };
    s.games += 1;
    if (m.win) s.wins += 1;
    s.k += m.kills;
    s.d += m.deaths;
    s.a += m.assists;
    by.set(m.championId, s);
  }
  return [...by]
    .map(([championId, s]) => ({ championId, games: s.games, wins: s.wins, kda: kdaRatio(s.k, s.d, s.a) }))
    .sort((a, b) => b.games - a.games || b.wins - a.wins)
    .slice(0, limit);
}

export interface PerfStat {
  key: "kda" | "csMin" | "visionMin" | "goldMin";
  /** Over all the games that have the number. */
  avg: number;
  /** Oldest game first, for the trend line. */
  series: number[];
}
/** Per-game numbers for the performance column. Games without a stored value
 * (rows synced before vision/gold were kept) are left out, not read as 0. */
export function perfStats(matches: MatchRow[]): PerfStat[] {
  const games = [...matches].filter((m) => m.durationSec > 0).reverse();
  const stat = (key: PerfStat["key"], pick: (m: MatchRow) => number | null): PerfStat | null => {
    const series = games.map(pick).filter((v): v is number => v != null && Number.isFinite(v));
    if (series.length === 0) return null;
    return { key, avg: series.reduce((s, v) => s + v, 0) / series.length, series };
  };
  const min = (m: MatchRow) => m.durationSec / 60;
  return [
    stat("kda", (m) => kdaRatio(m.kills, m.deaths, m.assists)),
    // Supports and ARAM/Arena don't farm lanes: their CS would drag the line down.
    stat("csMin", (m) => (m.position && m.position !== "UTILITY" ? m.cs / min(m) : null)),
    stat("visionMin", (m) => (m.visionScore != null ? m.visionScore / min(m) : null)),
    stat("goldMin", (m) => (m.goldEarned != null ? m.goldEarned / min(m) : null)),
  ].filter((s): s is PerfStat => s !== null);
}

/** A small trend line. `glow` (the rank card) adds a soft light and a dot on the last value. */
export function Sparkline({ values, w = 96, h = 28, glow = false }: { values: number[]; w?: number; h?: number; glow?: boolean }) {
  const gradient = useId();
  if (values.length < 2) return <span style={{ width: w, height: h }} aria-hidden="true" />;
  const pad = glow ? 5 : 3;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const pts = values.map((v, i) => [pad + (i / (values.length - 1)) * (w - 2 * pad), h - pad - ((v - lo) / span) * (h - 2 * pad)] as const);
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" className="shrink-0 overflow-visible">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--color-accent)" stopOpacity={glow ? 0.38 : 0.28} />
          <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`${pts[0][0]},${h} ${line} ${lx},${h}`} fill={`url(#${gradient})`} />
      <polyline
        points={line}
        fill="none"
        stroke="var(--color-accent-soft)"
        strokeWidth={glow ? 2 : 1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
        style={glow ? { filter: "drop-shadow(0 0 4px var(--color-accent))" } : undefined}
      />
      {glow && <circle cx={lx} cy={ly} r="3" fill="#fff" style={{ filter: "drop-shadow(0 0 5px var(--color-accent))" }} />}
    </svg>
  );
}

/** A ring filled to `value / max`, the figure in the middle. */
export function Ring({ value, max, label, tone, size = 44 }: {
  value: number; max: number; label: string; tone: string; size?: number;
}) {
  const r = size / 2 - 3;
  const c = 2 * Math.PI * r;
  const fill = Math.max(0, Math.min(1, value / max));
  return (
    <span className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgb(255 255 255 / 0.08)" strokeWidth="3" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={tone}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={`${c * fill} ${c}`}
        />
      </svg>
      <span className="absolute iv-fig text-[12px] text-white">{label}</span>
    </span>
  );
}
export const kdaTone = (r: number) =>
  r >= 4 ? "var(--color-accent-soft)" : r >= 2.5 ? "var(--color-good)" : r >= 1.5 ? "var(--color-meh)" : "var(--color-bad)";

export function SimpleHomeView({ db, rank, rankSavedAt, rankMissing, refreshKey, onOpenReview, onOpenChat, onShowDetails }: Props) {
  const { t, i18n } = useTranslation();
  const [all, setAll] = useState<MatchRow[] | null>(null);
  const [last, setLast] = useState<MatchRow | null>(null);
  const matches = useMemo(() => (all ? all.slice(0, FETCH) : null), [all]);
  const [account, setAccount] = useState<{ puuid: string; region: Region } | null>(null);
  const [flex, setFlex] = useState<LcuRankInfo | null>(null);
  const [keyPoints, setKeyPoints] = useState<{ matchId: string; points: Insight[] } | null>(null);
  const [queue, setQueue] = useState<QueueFilter>("all");
  const [historyOpen, setHistoryOpen] = useState(readHistoryOpen);
  /** Key points: the three that matter, or all of them with their full text. */
  const [pointsOpen, setPointsOpen] = useState(false);
  const toggleHistory = () =>
    setHistoryOpen((o) => {
      try {
        localStorage.setItem(HISTORY_OPEN_KEY, o ? "0" : "1");
      } catch {
        /* private window: the choice just isn't remembered */
      }
      return !o;
    });
  /** The emblem URL that failed to load (offline): hidden, the text stays. */
  const [badEmblem, setBadEmblem] = useState<string | null>(null);
  // The first sync often finishes after this screen opens: read again then.
  const [syncTick, setSyncTick] = useState(0);
  useEffect(() => {
    const onSynced = () => setSyncTick((n) => n + 1);
    window.addEventListener(MATCHES_SYNCED_EVENT, onSynced);
    // Another account (a smurf): its games, not the previous account's.
    window.addEventListener(ACCOUNT_CHANGED_EVENT, onSynced);
    return () => {
      window.removeEventListener(MATCHES_SYNCED_EVENT, onSynced);
      window.removeEventListener(ACCOUNT_CHANGED_EVENT, onSynced);
    };
  }, []);
  useEffect(() => {
    let stale = false;
    void recentMatches(SEASON_FETCH)
      .then(async (m) => {
        if (stale) return;
        let solo = m.find((game) => game.queueId === SOLO_QUEUE && !isRemake(game));
        // Only query beyond the season sample when it might hide an older SoloQ.
        if (!solo && m.length === SEASON_FETCH) {
          [solo] = await recentMatches(1, { queueId: SOLO_QUEUE, excludeRemakes: true }).catch(() => []);
        }
        if (!stale) {
          setAll(m);
          setLast(solo ?? null);
        }
      })
      .catch(() => {
        if (!stale) {
          setAll([]);
          setLast(null);
        }
      });
    // The account (for the LP points this PC kept) and the Flex rank.
    const saved = loadSettings();
    saved
      .then((c) => {
        if (!stale && c?.puuid) setAccount({ puuid: c.puuid, region: c.region });
      })
      .catch(() => {});
    saved
      .then((c) => fromMyClient(c, lcuFlexRank))
      .catch(() => null)
      .then((r) => {
        if (!stale) setFlex(r);
      });
    return () => {
      stale = true;
    };
  }, [refreshKey, syncTick]);

  const lastChamp = last ? db.champions[String(last.championId)] : undefined;
  // The record goes with the rank: Ranked Solo/Duo only. Filtering by queue,
  // not position: games read from the client carry a position even in Arena.
  const ranked = all?.filter((m) => m.queueId === SOLO_QUEUE) ?? [];
  const rift = ranked.slice(0, RECENT);
  const solo = rank && rank !== "unranked" ? rank : null;
  const tierKey = solo?.tier.toUpperCase() ?? "";
  const seasonGames = solo ? solo.wins + solo.losses : 0;
  const tierName = solo ? t(`simpleHome.tiers.${tierKey}`, { defaultValue: solo.tier }) : null;
  const hasDivision = solo ? !NO_DIVISION.has(tierKey) : false;
  const rankLine = solo
    ? hasDivision
      ? `${tierName} ${solo.division}`
      : tierName
    : rank === "unranked"
      ? t("simpleHome.unranked")
      : null;
  const emblem = solo ? rankEmblemUrl(solo.tier) : null;
  /** Tier colour (hex), for the glow around the emblem. */
  const glow = TIER_COLOR[tierKey] ?? "#8b8fa8";
  const dayStart = startOfDay(Date.now());
  // Today's games, or the last day played when there are none yet today.
  const sessionDay = ranked.length ? startOfDay(ranked[0].gameEndTimestampMs) : null;
  const session = sessionDay == null ? [] : ranked.filter((m) => startOfDay(m.gameEndTimestampMs) === sessionDay);
  const sessionPlayed = played(session);
  const sessionWins = sessionPlayed.filter((m) => m.win).length;
  const sessionSec = session.reduce((s, m) => s + m.durationSec, 0);
  const sessionLabel =
    sessionDay === dayStart
      ? t("simpleHome.sessionToday")
      : sessionDay === startOfDay(dayStart - 1)
        ? t("simpleHome.sessionYesterday")
        : t("simpleHome.sessionOn", {
            date: new Date(sessionDay ?? 0).toLocaleDateString(i18n.language, { day: "numeric", month: "short" }),
          });

  // Behind the rank: the champion played most in ranked this season (this year).
  const heroChamp = useMemo(() => {
    const yearStart = new Date(new Date().getFullYear(), 0, 1).getTime();
    const thisYear = (all ?? []).filter((m) => m.gameEndTimestampMs >= yearStart);
    // Early January: no games yet this year, so last season's main stays.
    const season = thisYear.length ? thisYear : (all ?? []);
    const solo = season.filter((m) => m.queueId === SOLO_QUEUE);
    const top = champLines(solo.length ? solo : season, 1)[0];
    return top ? db.champions[String(top.championId)] : undefined;
  }, [all, db]);
  const flexTier = flex?.tier.toUpperCase() ?? "";
  const flexRank = flex
    ? `${t(`simpleHome.tiers.${flexTier}`, { defaultValue: flex.tier })}${NO_DIVISION.has(flexTier) ? "" : ` ${flex.division}`}`
    : null;
  const flexEmblem = flex ? rankEmblemUrl(flex.tier) : null;

  // LP over the last 30 days, from the points this PC recorded (Riot keeps no history).
  // Read again when the games are (a finished game may have moved the LP).
  const lpHistory = useMemo(() => (account && matches ? loadLpHistory(account.puuid, "solo") : []), [account, matches]);
  const lpPoints = useMemo(() => currentLpPoints(lpHistory), [lpHistory]);
  const now = Date.now();
  const windowStart = now - 30 * DAY_MS;
  const before = [...lpPoints].reverse().find((p) => p.t < windowStart);
  const lpSeries = [...(before ? [before] : []), ...lpPoints.filter((p) => p.t >= windowStart)];
  const lpDelta = lpSeries.length >= 2 ? ladderValue(lpSeries[lpSeries.length - 1]) - ladderValue(lpSeries[0]) : null;
  const lpDays = lpSeries.length >= 2 ? Math.min(30, Math.max(1, Math.ceil((now - lpSeries[0].t) / DAY_MS))) : 0;
  // A full load may have cut off an older ranked game between the same two reads.
  const cutOff = all?.length === SEASON_FETCH ? all[all.length - 1].gameEndTimestampMs : null;
  const lpByGame = lpChanges(lpHistory, ranked, cutOff);
  // Not the ones from before a new season: the total above does not count them either.
  const lastLp = (lpPoints.length < lpHistory.length ? ranked.filter((m) => m.gameEndTimestampMs >= lpPoints[0].t) : ranked)
    .map((m) => ({ id: m.matchId, d: lpByGame.get(m.matchId) }))
    .filter((x): x is { id: string; d: number } => x.d != null)
    .slice(0, 5);
  // Only that day's games, whenever they were read; the Profile uses the same rule.
  const sessionLp = sessionDay == null || !account ? null : lpOver(lpHistory, ranked, sessionDay, Infinity, cutOff);
  const signedLp = (d: number) => `${d >= 0 ? "+" : "−"}${Math.abs(d)}`;
  // Until the PC has kept LP for a while: the win/loss balance of the last games.
  const form = played(ranked).slice(0, 20).reverse();
  const formLine = form.reduce<number[]>((acc, m) => [...acc, acc[acc.length - 1] + (m.win ? 1 : -1)], [0]);
  const formWins = form.filter((m) => m.win).length;

  const shown = useMemo(() => byQueue(matches ?? [], queue), [matches, queue]);
  const shownPlayed = played(shown);
  const shownWins = shownPlayed.filter((m) => m.win).length;
  const perf = perfStats(shownPlayed);
  const champs = champLines(shown);
  const [metricKey, setMetricKey] = useState<PerfStat["key"] | "kp">("kda");
  // Kill participation needs the whole team: only from games kept on this PC.
  const kpSeries = useMemo(() => {
    if (!account) return [];
    return [...shown]
      .reverse()
      .map((m) => {
        const full = cachedMatch(account, m.matchId);
        const me = full?.participants.find((p) => p.puuid === account.puuid);
        return full && me ? killShare(full, me) * 100 : null;
      })
      .filter((v): v is number => v != null);
  }, [shown, account]);
  // Our grade of each listed game whose details are kept on this PC.
  const rowScores = useMemo(() => {
    const out = new Map<string, number>();
    if (!account) return out;
    for (const m of shown) {
      const full = cachedMatch(account, m.matchId);
      const s = full ? scoreAll(full, solo?.tier ?? null).get(account.puuid) : undefined;
      if (s) out.set(m.matchId, s.score);
    }
    return out;
  }, [shown, account, solo?.tier]);
  const bracket = bracketForTier(solo?.tier);
  const role = mainRole(shown);
  const score = perfScore(shown, bracket);
  const targets = perfTargets(bracket, role);
  const statRows: Array<{ key: PerfStat["key"] | "kp"; avg: number; series: number[]; target: number | null }> = [];
  const byKey = new Map(perf.map((s) => [s.key, s]));
  const pushStat = (key: PerfStat["key"], target: number | null) => {
    const s = byKey.get(key);
    if (s) statRows.push({ ...s, target });
  };
  pushStat("csMin", targets?.csMin ?? null);
  if (kpSeries.length >= 3) statRows.push({ key: "kp", avg: kpSeries.reduce((s, v) => s + v, 0) / kpSeries.length, series: kpSeries, target: null });
  pushStat("visionMin", targets?.visionMin ?? null);
  pushStat("kda", targets?.kda ?? null);
  pushStat("goldMin", null);

  const tip = last ? nextTip(last) : null;
  const keyMatchId = last && KEY_POINT_ROLES.has(last.position) ? last.matchId : null;
  useEffect(() => {
    if (!keyMatchId) return;
    let stale = false;
    keyPointsFor(keyMatchId, db, i18n.language)
      .then((points) => {
        if (!stale) setKeyPoints({ matchId: keyMatchId, points });
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [keyMatchId, db, i18n.language]);
  // Until they load (or if they fail) the plain tip shows.
  const points = keyPoints && keyPoints.matchId === keyMatchId && keyPoints.points.length > 0 ? keyPoints.points : null;

  const ago = (endMs: number) => {
    const min = Math.max(1, Math.round((Date.now() - endMs) / 60_000));
    if (min < 60) return t("simpleHome.agoMin", { n: min });
    if (min < 60 * 24) return t("simpleHome.agoHours", { n: Math.round(min / 60) });
    return t("simpleHome.agoDays", { count: Math.round(min / (60 * 24)) });
  };
  const metric = statRows.find(row => row.key === metricKey) ?? statRows[0];
  const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;
  const longClock = (sec: number) =>
    sec >= 3600 ? `${Math.floor(sec / 3600)}:${clock(sec % 3600).padStart(5, "0")}` : clock(sec);
  const fmt = (key: PerfStat["key"] | "kp", v: number) =>
    key === "kp" ? `${Math.round(v)}%` : key === "goldMin" ? Math.round(v).toString() : v.toFixed(key === "visionMin" ? 2 : 1);

  return (
    <div className="solo-home pool-home" data-testid="simple-home">
      <header className="pool-intro">
        <div className="pool-page"><h1>{t("nav.home")}</h1></div>
        {rank || rift.length > 0 ? (
          <section className="pool-rank" aria-label={t("simpleHome.recentStep")} data-testid="home-rank">
                  {emblem && badEmblem !== emblem && (
                    <GlowEmblem
                      src={emblem}
                      color={glow}
                      size={100} rays={0.16}
                      className="pool-emblem"
                      onError={() => setBadEmblem(emblem)}
                      testId="home-emblem"
                    />
                  )}

            <div>
              <p className="pool-caption">{t("simpleHome.soloLabel")}</p>
              {rankLine ? <h2>{rankLine}</h2> : rankMissing !== "reading" && <p>{t(rankMissing ? "savedData.rankUnread" : "simpleHome.rankUnknown")}</p>}
              {rankLine && rankSavedAt !== undefined && (
                <p className="text-[12px] text-white/50" role="status" data-testid="home-rank-saved">{savedNote(t, rankSavedAt)}</p>
              )}
              <div className="pool-balance">
                {solo && <strong>{t("simpleHome.lp", { lp: solo.lp })}</strong>}
                <span className={rift.length ? "sr-only" : ""}>
                  {rift.length ? t("simpleHome.recentTitle", { count: rift.length }) : t("simpleHome.noRanked")}
                </span>
                  {/* One square per game, newest on the left, so the card visibly
                      moves after every game even when the totals stay the same. */}
                  <ol className="pool-streak" aria-label={t("simpleHome.recentRow")}>
                    {rift.map((m) => {
                      const champ = db.champions[String(m.championId)]?.name ?? "—";
                      const r = resultOf(m);
                      const result = t(r === "remake" ? "coach.remake" : r === "win" ? "simpleHome.resultWin" : "simpleHome.resultLoss");
                      return (
                        <li
                          key={m.matchId}
                          title={`${champ} · ${result}`}
                          aria-label={`${champ} · ${result}`}
                          className={r}
                        >
                          {t(r === "remake" ? "coach.remakeShort" : r === "win" ? "simpleHome.winShort" : "simpleHome.lossShort")}
                        </li>
                      );
                    })}
                  </ol>

              </div>
            </div>
            <div className="pool-season">{seasonGames > 0 && (
              <span>{t("simpleHome.recordPct", { wins: solo!.wins, losses: solo!.losses, pct: Math.round(solo!.wins / seasonGames * 100) })}</span>
            )}
              {solo && hasDivision && (
                      <div className="mt-2 h-1 w-40 rounded-full bg-white/[0.08] overflow-hidden" aria-hidden="true">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${Math.min(100, solo.lp)}%`, background: glow, boxShadow: `0 0 8px ${glow}` }}
                        />
                      </div>
                    )}
            </div>
          </section>
        ) : <p className="pool-caption">{t("simpleHome.soloLabel")}</p>}
        <div className="solo-backup">
          <span>{t("shift.automatic")}</span>
        <button type="button" onClick={onShowDetails} className="solo-manual">
          {t("shift.manual")}
        </button>
        </div>

      </header>

      <section className="pool-section" aria-label={t("nav.champions")}>
        <div className="pool-toolbar">
          <h2>{t("nav.champions")}</h2>
          <span>{matches === null ? t("simpleHome.loading") : shown.length ? t("simpleHome.lastGames", { count: shown.length }) : null}</span>
        <div className="iv-seg" role="group" aria-label={t("simpleHome.queueFilter")}>
          {QUEUE_FILTERS.map((q) => (
            <button key={q} type="button" aria-pressed={queue === q} className="iv-seg-key" onClick={() => setQueue(q)}>
              {t(`simpleHome.queues.${q}`)}
            </button>
          ))}
        </div>

        </div>
        {champs.length > 0 ? (
          <ul className="pool-cards" data-testid="home-champs">
            {champs.map(c => {
              const champ = db.champions[String(c.championId)];
              const pct = Math.round(100 * c.wins / c.games);
              const art = champs.length > 2
                ? champ?.splashUrl?.replace("/splash/", "/loading/")
                : champ?.splashUrl;
              return (
                <li key={c.championId}>
                  {champ && <img key={art} src={art || champ.iconUrl} alt="" onError={e => {
                    const image = e.currentTarget;
                    if (image.getAttribute("src") !== champ.iconUrl) image.src = champ.iconUrl;
                    else image.hidden = true;
                  }} />}
                  <div className="pool-stats">
                    <h3>{champ?.name ?? "—"}</h3>
                    <div><strong>{pct}% WR</strong><span>{t("simpleHome.champGames", { count: c.games, kda: c.kda.toFixed(1) })}</span></div>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : matches && <p className="pool-empty">{t("simpleHome.emptyPool")}</p>}
      </section>

      <div className="pool-panels">
          <section className={PANEL + " pool-last"} aria-label={t("simpleHome.lastStep")}>
            {lastChamp?.splashUrl && <img key={lastChamp.id} className="pool-art" src={lastChamp.splashUrl} alt="" onError={e => { e.currentTarget.hidden = true; }} />}
            <p className="pool-caption">{t("simpleHome.lastStep")}</p>
            {!last ? (
              <p className="text-sm text-white/60">
                {matches === null ? t("simpleHome.loading") : t("simpleHome.noGames")}
              </p>
            ) : (
                <LastGameCard
                  game={last}
                  champ={lastChamp}
                  opponent={last.opponentChampionId ? db.champions[String(last.opponentChampionId)] : undefined}
                  account={account}
                  tier={solo?.tier ?? null}
                  patch={db.patch}
                  lpChange={account && last.queueId === SOLO_QUEUE ? lpByGame.get(last.matchId) ?? null : undefined}
                  ago={ago}
                />
            )}
            {last && (
              <div className="pool-actions flex gap-2 flex-wrap">
                <button type="button" onClick={() => onOpenReview(last)} className="iv-primary text-sm font-semibold px-4 py-2">
                  {t("simpleHome.review")}
                </button>
                <button type="button" onClick={() => onOpenChat(last)} className="iv-btn text-sm font-semibold px-4 py-2">
                  {t("simpleHome.askCoach")}
                </button>
              </div>
            )}
          </section>

          {shownPlayed.length > 0 && (
            <section className={PANEL + " pool-perf"} aria-label={t("simpleHome.perfTitle")} data-testid="home-perf">
              <div className="pool-perf-header">
                {score ? (
                  <ScoreRing score={score.score} size={56} help={t("simpleHome.scoreHelp")} />
                ) : (
                  <Ring
                    value={shownWins}
                    max={shownPlayed.length}
                    label={`${Math.round((shownWins / shownPlayed.length) * 100)}%`}
                    tone="var(--color-good)"
                    size={52}
                  />
                )}
                <div className="pool-perf-title">
                  <p className={LABEL}>{t("simpleHome.perfTitle")}</p>
                  <p className="text-[15px] iv-fig text-white">
                    {t("simpleHome.recordPct", {
                      wins: shownWins,
                      losses: shownPlayed.length - shownWins,
                      pct: Math.round((shownWins / shownPlayed.length) * 100),
                    })}
                  </p>
                  {score && (
                    <p className="text-[11px] text-white/45">
                      {t(role ? "simpleHome.vsRankRole" : "simpleHome.vsRank", {
                        rank: solo ? tierName : bracketLabel(bracket),
                        role: role ? t(`coach.roles.${role}`) : "",
                      })}
                    </p>
                  )}
                </div>
              </div>
              <ul className="pool-metrics">
                {statRows.map((s) => {
                  const diff = s.target != null ? s.avg - s.target : null;
                  return (
                    <li key={s.key}>
                      <button type="button" aria-pressed={metric?.key === s.key} onClick={() => setMetricKey(s.key)}>
                      <div>
                        <p className="text-[11px] text-white/45">{t(`simpleHome.stats.${s.key}`)}</p>
                        <p className="text-[15px] iv-fig text-white">
                          {fmt(s.key, s.avg)}
                          {diff != null && (
                            <span className={`ml-1.5 text-[11px] ${diff >= 0 ? "text-good" : "text-bad"}`}>
                              {diff >= 0 ? "+" : "−"}
                              {fmt(s.key, Math.abs(diff))}
                            </span>
                          )}
                        </p>
                        {s.target != null && (
                          <p className="text-[10px] text-white/35 iv-fig">{t("simpleHome.target", { v: fmt(s.key, s.target) })}</p>
                        )}
                      </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {metric && metric.series.length > 1 && <div className="pool-graph"><Sparkline glow values={metric.series} w={480} h={66} /></div>}
            </section>
          )}
          {last && (points ? (
                  <div className="pool-tip rounded-lg bg-accent/[0.08] p-3" data-testid="home-key-points">
                    <p className="text-[13px] font-semibold text-accent-soft">{t("simpleHome.keyTitle")}</p>
                    <ul className="mt-1.5 space-y-2">
                      {(pointsOpen ? points : points.slice(0, KEY_POINTS)).map((p) => (
                        <li key={p.title} className="flex gap-2">
                          <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${DOT[p.severity]}`} aria-hidden />
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-white">
                              {p.title}
                              {pointsOpen && p.metric && <span className="ml-2 text-[12px] font-normal iv-fig text-white/45">{p.metric}</span>}
                            </p>
                            {pointsOpen ? (
                              <>
                                <p className="text-sm text-white/70 leading-snug">{p.detail}</p>
                                {p.action && (
                                  <p className="text-sm text-white/85 leading-snug mt-0.5">
                                    <span className="font-semibold text-accent-soft">{t("simpleHome.whatToDo")}</span> {p.action}
                                  </p>
                                )}
                              </>
                            ) : (
                              <p className="text-sm text-white/70 leading-snug">{p.action ?? p.detail}</p>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      onClick={() => setPointsOpen((o) => !o)}
                      aria-expanded={pointsOpen}
                      className="mt-2 text-[12px] font-semibold text-accent-soft hover:text-white flex items-center gap-1"
                    >
                      {pointsOpen
                        ? t("simpleHome.showLess")
                        : points.length > KEY_POINTS
                          ? t("simpleHome.morePoints", { count: points.length - KEY_POINTS })
                          : t("simpleHome.moreDetails")}
                      <ChevronDown className={`w-3.5 h-3.5 transition-transform ${pointsOpen ? "rotate-180" : ""}`} />
                    </button>
                  </div>
                ) : tip && (
                  <div className="pool-tip rounded-lg bg-meh/[0.08] p-3">
                    <p className="text-[13px] font-semibold text-meh">{t("simpleHome.nextTitle")}</p>
                    <p className="text-sm text-white/80 leading-snug">
                      {t(`simpleHome.tip.${tip.key}`, tip.params)}
                    </p>
                  </div>
                ))}
      </div>
      {(rank || rift.length > 0) && (
        <section className="pool-extra relative overflow-hidden">
              {/* The season's main champion, faded in on the right. */}
              {heroChamp && <SplashFade url={heroChamp.splashUrl} champId={heroChamp.id} />}


          <div className="relative flex items-center flex-wrap gap-6">
                {/* LP over 30 days; until there is some, the win/loss balance. */}
                {lpDelta != null ? (
                  <div className="flex flex-col gap-1 min-w-0" data-testid="home-lp">
                    <Sparkline values={lpSeries.map(ladderValue)} w={170} h={44} glow />
                    <p className="text-[12px] iv-fig">
                      <span className={`font-semibold ${lpDelta >= 0 ? "text-good" : "text-bad"}`}>
                        {t("simpleHome.lp", { lp: signedLp(lpDelta) })}
                      </span>{" "}
                      <span className="text-white/45">{t("simpleHome.lpDays", { count: lpDays })}</span>
                    </p>
                    {lastLp.length > 0 && (
                      <ol className="flex gap-2 text-[11px] font-semibold iv-fig" aria-label={t("simpleHome.lastLp")}>
                        {lastLp.map((c) => (
                          <li key={c.id} className={c.d >= 0 ? "text-good" : "text-bad"}>
                            {signedLp(c.d)}
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                ) : (
                  form.length >= 2 && (
                    <div className="flex flex-col gap-1 min-w-0" data-testid="home-form" title={t("simpleHome.formHint")}>
                      <Sparkline values={formLine} w={170} h={44} glow />
                      <p className="text-[12px] iv-fig">
                        <span className="font-semibold text-white">
                          {t("simpleHome.recordPct", {
                            wins: formWins,
                            losses: form.length - formWins,
                            pct: Math.round((formWins / form.length) * 100),
                          })}
                        </span>{" "}
                        <span className="text-white/45">{t("simpleHome.formLast", { count: form.length })}</span>
                      </p>
                      <p className="text-[10px] text-white/35 max-w-[190px] leading-snug">{t("simpleHome.formHint")}</p>
                    </div>
                  )
                )}

                {session.length > 0 && (
                  <div className="ml-auto text-right shrink-0" data-testid="home-today">
                    <p className={LABEL}>{sessionLabel}</p>
                    <p className="iv-fig text-[28px] leading-none text-white mt-1 whitespace-nowrap" style={{ textShadow: "0 2px 12px rgb(0 0 0 / 0.6)" }}>
                      {sessionWins}
                      <span className="text-[13px] text-white/55 ml-0.5 mr-2">{t("simpleHome.winShort")}</span>
                      {sessionPlayed.length - sessionWins}
                      <span className="text-[13px] text-white/55 ml-0.5">{t("simpleHome.lossShort")}</span>
                      {sessionLp != null ? (
                        <span className={`ml-2.5 ${sessionLp >= 0 ? "text-good" : "text-bad"}`}>
                          {signedLp(sessionLp)}
                          <span className="text-[13px] ml-0.5">LP</span>
                        </span>
                      ) : sessionPlayed.length > 0 && account && <LpChange value={null} day className="ml-2.5 text-[13px]" />}
                    </p>
                    <p className="text-[11px] text-white/55 iv-fig mt-1.5">
                      {t("simpleHome.todayTime", { count: session.length, time: longClock(sessionSec) })}
                    </p>
                  </div>
                )}

                {flex && flexRank && (
                  <p className="flex items-center gap-2 text-[12px] iv-fig" data-testid="home-flex">
                    {flexEmblem && <img src={flexEmblem} alt="" className="rank-emblem w-6 h-6 shrink-0" />}
                    <span className="text-white/45 font-semibold">{t("simpleHome.flexLabel")}</span>
                    <span className="font-bold" style={{ color: TIER_COLOR[flexTier] ?? "#fff" }}>
                      {flexRank}
                    </span>
                    <span className="text-white">{t("simpleHome.lp", { lp: flex.leaguePoints })}</span>
                    <span className="text-white/45">
                      {t("simpleHome.recordPct", {
                        wins: flex.wins,
                        losses: flex.losses,
                        pct: Math.round((flex.wins / Math.max(1, flex.wins + flex.losses)) * 100),
                      })}
                    </span>
                  </p>
                )}

          </div>
        </section>
      )}
      <div className="pool-panels">
          {matches !== null && matches.length > 0 && (
            <section className={PANEL} aria-label={t("simpleHome.historyTitle")}>
              <p className={LABEL}>{t("simpleHome.historyTitle")}</p>
              {shown.length === 0 ? (
                <p className="text-sm text-white/55">{t("simpleHome.noQueueGames")}</p>
              ) : (
                <ul className="flex flex-col gap-1.5" data-testid="home-history">
                  {(historyOpen ? shown : shown.slice(0, HISTORY_PEEK)).map((m) => {
                    const champ = db.champions[String(m.championId)];
                    const ratio = kdaRatio(m.kills, m.deaths, m.assists);
                    const result = resultOf(m);
                    const tone = RESULT_TONE[result];
                    return (
                      <li
                        key={m.matchId}
                        className="relative flex items-center gap-3 rounded-lg pl-4 pr-3 py-2 overflow-hidden"
                        style={{ background: `linear-gradient(90deg, rgb(${tone} / 0.12), rgb(${tone} / 0) 45%), var(--surface-1)` }}
                      >
                        <span className={`absolute left-0 inset-y-0 w-[3px] ${RESULT_BG[result]}`} aria-hidden="true" />
                        {champ && <img src={champ.iconUrl} alt="" className="w-9 h-9 rounded-md shrink-0" />}
                        <div className="w-28 min-w-0">
                          <p className={`text-[13px] font-semibold truncate ${RESULT_TEXT[result]}`}>
                            {champ?.name ?? "—"}
                          </p>
                          <p className="text-[11px] text-white/45 truncate">
                            {queueName(t, m.queueId)} · {clock(m.durationSec)}
                          </p>
                        </div>
                        <div className="w-24">
                          <p className="text-[13px] iv-fig text-white">
                            <span>{m.kills}</span>
                            <span className="text-white/35"> / </span>
                            <span className="text-bad">{m.deaths}</span>
                            <span className="text-white/35"> / </span>
                            <span>{m.assists}</span>
                          </p>
                          <p className="text-[11px] text-white/45 iv-fig">{t("simpleHome.cs", { n: m.cs })}</p>
                        </div>
                        <span className="ml-auto text-[11px] text-white/40 whitespace-nowrap hidden sm:inline">
                          {ago(m.gameEndTimestampMs)}
                        </span>
                        {/* The ring is only ever our grade (0-10); without the game's details, the KDA as text. */}
                        {rowScores.has(m.matchId) ? (
                          <ScoreRing score={rowScores.get(m.matchId)!} size={38} />
                        ) : (
                          <span className="w-[38px] text-center text-[11px] leading-tight iv-fig" style={{ color: kdaTone(ratio) }}>
                            {ratio >= 10 ? ratio.toFixed(0) : ratio.toFixed(1)}
                            <span className="block text-[9px] text-white/40">KDA</span>
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {shown.length > HISTORY_PEEK && (
                <button
                  type="button"
                  onClick={toggleHistory}
                  aria-expanded={historyOpen}
                  className="iv-btn self-start h-8 px-3 text-[13px] flex items-center gap-1.5"
                >
                  {historyOpen ? t("simpleHome.showLess") : t("simpleHome.showAll", { count: shown.length })}
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${historyOpen ? "rotate-180" : ""}`} />
                </button>
              )}
            </section>
          )}
          <section className={PANEL} aria-label={t("simpleHome.autoStep")}>
            <p className={LABEL}>{t("simpleHome.autoStep")}</p>
            <h2 className="text-[16px] font-semibold text-white">{t("simpleHome.autoTitle")}</h2>
            <p className="text-sm text-white/60">{t("simpleHome.autoIntro")}</p>
            <ol className="text-sm text-white/70 space-y-1 list-decimal list-inside">
              <li>{t("simpleHome.autoDraft")}</li>
              <li>{t("simpleHome.autoGame")}</li>
              <li>{t("simpleHome.autoAfter")}</li>
            </ol>
          </section>

      </div>
    </div>
  );
}
