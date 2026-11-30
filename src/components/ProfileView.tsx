// Profile: who you are and how you've been playing. Rank (Solo/Duo and Flex),
// LP history (kept on this PC from the first time the app read the rank:
// Riot has no LP history), champions, the stored games grouped by day, and
// the players you queue with (match-v5, official API).

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ChampionDb } from "../types/champion";
import { recentMatches, type MatchRow } from "../services/matchRepo";
import { MATCHES_SYNCED_EVENT } from "../services/personalDataSync";
import { ACCOUNT_CHANGED_EVENT, resolveAccount } from "../services/accountResolve";
import { loadSettings } from "../services/settingsRepo";
import {
  getLeagueEntriesByPuuid,
  getRiotProxyUrl,
  getSummonerByPuuid,
  type ChampionMasteryDto,
  type LeagueEntryDto,
} from "../services/riotApi";
import { getCurrentSummoner } from "../services/lcuService";
import type { RankState } from "../hooks/useLcuPersonalData";
import { ladderValue, loadLpHistory, lpSummary, recordLp, type LpPoint, type LpQueue } from "../services/lpHistory";
import { groupFriends, loadGameMates, type FriendsReport } from "../services/friends";
import { champTable, dayGroups, mainRole, type ChampRow } from "../engine/profileStats";
import { Ring, Sparkline, byQueue, champLines, kdaTone, perfStats, type PerfStat, type QueueFilter } from "./SimpleHomeView";
import { queueLabel } from "../data/queueNames";
import { NO_DIVISION, TIER_COLOR, rankEmblemUrl } from "../data/rankStyle";
import { useEscape } from "../hooks/useKeyboardShortcuts";
import { Tabs } from "./ui/Tabs";
import { List, RefreshCw, Swords, User, Users } from "lucide-react";

interface Props {
  db: ChampionDb;
  rank: RankState;
  masteries: ChampionMasteryDto[];
  onClose: () => void;
}

type Cfg = NonNullable<Awaited<ReturnType<typeof loadSettings>>>;
type Tab = "games" | "champions" | "friends";
type Champ = ChampionDb["champions"][string];

const PANEL = "iv-panel p-4 flex flex-col gap-3 min-w-0";
const FETCH = 300;
const PERF_GAMES = 20;
const FRIEND_GAMES = 20;
const PAGE = 40;
const QUEUE_FILTERS: QueueFilter[] = ["all", "solo", "flex", "normal", "aram"];
const TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER"];
const DIVS = ["IV", "III", "II", "I"];

export const profileIconUrl = (id: number) =>
  `https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/profile-icons/${id}.jpg`;

const kdaRatio = (k: number, d: number, a: number) => (k + a) / Math.max(1, d);
const pct = (w: number, g: number) => (g > 0 ? Math.round((w / g) * 100) : 0);

export function ProfileView({ db, rank, masteries, onClose }: Props) {
  const { t, i18n } = useTranslation();
  useEscape(onClose);
  const [matches, setMatches] = useState<MatchRow[] | null>(null);
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [ident, setIdent] = useState<{ name: string; tag: string; level: number | null; icon: number | null } | null>(null);
  const [league, setLeague] = useState<LeagueEntryDto[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const [tab, setTab] = useState<Tab>("games");
  const [queue, setQueue] = useState<QueueFilter>("all");
  const [lpQueue, setLpQueue] = useState<LpQueue>("solo");
  const [champMode, setChampMode] = useState<"recent" | "mastery">("recent");
  const [shownRows, setShownRows] = useState(PAGE);
  const [friends, setFriends] = useState<FriendsReport | "loading" | "none" | null>(null);

  // New games or another account (a smurf): read everything again.
  useEffect(() => {
    const again = () => setTick((n) => n + 1);
    window.addEventListener(MATCHES_SYNCED_EVENT, again);
    window.addEventListener(ACCOUNT_CHANGED_EVENT, again);
    return () => {
      window.removeEventListener(MATCHES_SYNCED_EVENT, again);
      window.removeEventListener(ACCOUNT_CHANGED_EVENT, again);
    };
  }, []);

  useEffect(() => {
    let stale = false;
    setLoading(true);
    setFriends(null);
    void (async () => {
      const rows = await recentMatches(FETCH).catch(() => [] as MatchRow[]);
      if (stale) return;
      setMatches(rows);
      let c = await loadSettings().catch(() => null);
      // Clean install: nothing saved yet, so read the account from the LoL client.
      if (!c?.puuid) c = (await resolveAccount().catch(() => null)) ?? c;
      const lcu = await getCurrentSummoner();
      if (stale) return;
      setCfg(c);
      let level = lcu?.summonerLevel ?? null;
      let icon: number | null = null;
      if (c?.puuid && (c.apiKey || getRiotProxyUrl())) {
        const [sum, entries] = await Promise.all([
          getSummonerByPuuid(c, c.puuid).catch(() => null),
          getLeagueEntriesByPuuid(c, c.puuid).catch(() => null),
        ]);
        if (stale) return;
        if (sum) {
          level = sum.summonerLevel;
          icon = sum.profileIconId;
        }
        if (entries) {
          setLeague(entries);
          for (const [q, type] of [["solo", "RANKED_SOLO_5x5"], ["flex", "RANKED_FLEX_SR"]] as const) {
            const e = entries.find((x) => x.queueType === type);
            if (e) recordLp(c.puuid, q, { tier: e.tier, division: e.rank, lp: e.leaguePoints });
          }
        }
      }
      setIdent({ name: lcu?.gameName || c?.riotIdName || "", tag: lcu?.tagLine || c?.riotIdTag || "", level, icon });
      setLoading(false);
    })();
    return () => {
      stale = true;
    };
  }, [tick]);

  const canRiot = !!cfg?.puuid && (!!cfg.apiKey || !!getRiotProxyUrl());
  const friendIds = (matches ?? []).slice(0, FRIEND_GAMES).map((m) => m.matchId).join(",");
  // Only when the tab opens: up to FRIEND_GAMES calls the first time, then
  // each game comes from what friends.ts kept on this PC.
  useEffect(() => {
    if (tab !== "friends" || matches === null) return;
    if (!canRiot || !cfg?.puuid || friendIds === "") {
      setFriends("none");
      return;
    }
    let stale = false;
    setFriends((f) => (f && typeof f === "object" ? f : "loading"));
    void loadGameMates(cfg, cfg.puuid, friendIds.split(",")).then((games) => {
      if (!stale) setFriends(games.length ? groupFriends(games) : "none");
    });
    return () => {
      stale = true;
    };
  }, [tab, matches, canRiot, cfg, friendIds]);

  const all = matches ?? [];
  const champById = (id: number): Champ | undefined => db.champions[String(id)];
  const top = champTable(all);
  const heroChamp = top[0] ? champById(top[0].championId) : undefined;
  const role = mainRole(all);
  const lastGame = all[0];

  const soloEntry = league?.find((e) => e.queueType === "RANKED_SOLO_5x5") ?? null;
  const flexEntry = league?.find((e) => e.queueType === "RANKED_FLEX_SR") ?? null;
  const solo = soloEntry
    ? { tier: soloEntry.tier, division: soloEntry.rank, lp: soloEntry.leaguePoints, wins: soloEntry.wins, losses: soloEntry.losses }
    : rank && rank !== "unranked"
      ? rank
      : null;

  const tierName = (tier: string) => t(`simpleHome.tiers.${tier.toUpperCase()}`, { defaultValue: tier });
  const rankText = (r: { tier: string; division: string }) =>
    NO_DIVISION.has(r.tier.toUpperCase()) ? tierName(r.tier) : `${tierName(r.tier)} ${r.division}`;
  const ago = (endMs: number) => {
    const min = Math.max(1, Math.round((Date.now() - endMs) / 60_000));
    if (min < 60) return t("simpleHome.agoMin", { n: min });
    if (min < 60 * 24) return t("simpleHome.agoHours", { n: Math.round(min / 60) });
    const days = Math.round(min / (60 * 24));
    return days === 1 ? t("profile.agoYesterday") : t("simpleHome.agoDays", { n: days });
  };
  const hours = (sec: number) => {
    const m = Math.round(sec / 60);
    return t("profile.hours", { h: Math.floor(m / 60), m: String(m % 60).padStart(2, "0") });
  };

  const lpPoints = cfg?.puuid ? loadLpHistory(cfg.puuid, lpQueue) : [];

  return (
    <div className="fixed inset-0 z-40 iv-page flex items-start justify-center p-4 pt-6" onClick={onClose}>
      <div
        className="animate-fade-in w-[1180px] max-w-full max-h-[calc(100vh-40px)] flex flex-col gap-3 overflow-y-auto [&>*]:shrink-0"
        onClick={(e) => e.stopPropagation()}
        data-testid="profile-view"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <User className="w-5 h-5 text-accent-soft" />
            <h2 className="text-[20px] font-semibold text-white">{t("profile.title")}</h2>
          </div>
          <button
            type="button"
            onClick={() => setTick((n) => n + 1)}
            disabled={loading}
            className="iv-btn text-xs px-3 py-1.5 inline-flex items-center gap-1.5 disabled:opacity-40"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
            {t("profile.update")}
          </button>
        </div>

        {/* Hero: who you are and your rank, over your most played champion. */}
        <section
          className="iv-panel relative overflow-hidden p-5 flex items-center gap-6 flex-wrap"
          style={{
            background: heroChamp
              ? `linear-gradient(90deg, var(--surface-1) 30%, rgb(17 19 28 / 0.75) 60%, rgb(17 19 28 / 0.35)), url(${heroChamp.splashUrl}) right 20% / 60% auto no-repeat, var(--surface-1)`
              : undefined,
          }}
          data-testid="profile-hero"
        >
          <div className="relative shrink-0">
            {ident?.icon != null ? (
              <img src={profileIconUrl(ident.icon)} alt="" className="w-20 h-20 rounded-2xl" />
            ) : (
              <span className="w-20 h-20 rounded-2xl bg-white/[0.06] flex items-center justify-center">
                <User className="w-8 h-8 text-white/40" />
              </span>
            )}
            {ident?.level != null && (
              <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 text-[11px] iv-fig px-1.5 rounded bg-black/80 text-white/80">
                {ident.level}
              </span>
            )}
          </div>
          <div className="min-w-0">
            <p className="text-[24px] font-bold text-white leading-tight">
              {ident?.name || t("profile.noName")}
              {ident?.tag && <span className="ml-1 text-[16px] font-medium text-white/40">#{ident.tag}</span>}
            </p>
            <div className="mt-1.5 flex items-center gap-1.5">
              <span className="text-[11px] font-semibold rounded-[3px] px-1.5 py-0.5 bg-accent/20 text-accent-soft">{t("profile.you")}</span>
              {role && (
                <span className="text-[11px] font-semibold rounded-[3px] px-1.5 py-0.5 bg-white/[0.07] text-white/70">
                  {t(`simpleLive.lane.${role}`)}
                </span>
              )}
            </div>
            {lastGame && <p className="mt-1.5 text-[12px] text-white/45">{t("profile.lastGame", { ago: ago(lastGame.gameEndTimestampMs) })}</p>}
          </div>
          <div className="hidden md:block w-px self-stretch bg-white/[0.08]" aria-hidden="true" />
          <div className="flex items-center gap-3 min-w-0">
            {solo && rankEmblemUrl(solo.tier) && <img src={rankEmblemUrl(solo.tier)!} alt="" className="rank-emblem w-16 h-16 shrink-0" />}
            <div className="min-w-0">
              <p className="text-[12px] text-white/45">{t("profile.soloQueue")}</p>
              {solo ? (
                <>
                  <p className="text-[22px] font-bold leading-tight" style={{ color: TIER_COLOR[solo.tier.toUpperCase()] ?? "#fff" }}>
                    {rankText(solo)} <span className="text-[15px] font-semibold text-white/80 iv-fig">{t("simpleHome.lp", { lp: solo.lp })}</span>
                  </p>
                  <p className="text-[12px] iv-fig text-white/60">
                    <span className="text-good">{t("profile.winsShort", { n: solo.wins })}</span>{" "}
                    <span className="text-bad">{t("profile.lossesShort", { n: solo.losses })}</span> ·{" "}
                    {pct(solo.wins, solo.wins + solo.losses)}%
                  </p>
                </>
              ) : (
                <p className="text-[15px] text-white/60">{rank === "unranked" ? t("simpleHome.unranked") : t("simpleHome.rankUnknown")}</p>
              )}
              {flexEntry && (
                <p className="mt-1 text-[12px] text-white/50 iv-fig">
                  {t("profile.flex")} ·{" "}
                  <span style={{ color: TIER_COLOR[flexEntry.tier.toUpperCase()] ?? "#fff" }}>
                    {rankText({ tier: flexEntry.tier, division: flexEntry.rank })}
                  </span>{" "}
                  {t("simpleHome.lp", { lp: flexEntry.leaguePoints })} ·{" "}
                  {t("profile.record", { wins: flexEntry.wins, losses: flexEntry.losses })}
                </p>
              )}
            </div>
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)] gap-4 items-start">
          <div className="flex flex-col gap-4 min-w-0">
            <LpPanel
              points={lpPoints}
              queue={lpQueue}
              onQueue={setLpQueue}
              rankText={rankText}
              tierColor={(tier) => TIER_COLOR[tier.toUpperCase()] ?? "#fff"}
            />
            <section className={PANEL} aria-label={t("profile.champsTitle")}>
              <div className="flex items-center justify-between">
                <p className="text-[14px] font-semibold text-white">{t("profile.champsTitle")}</p>
                <div className="iv-seg" role="group" aria-label={t("profile.champsTitle")}>
                  {(["recent", "mastery"] as const).map((m) => (
                    <button key={m} type="button" aria-pressed={champMode === m} className="iv-seg-key" onClick={() => setChampMode(m)}>
                      {t(`profile.champMode.${m}`)}
                    </button>
                  ))}
                </div>
              </div>
              <ul className="flex flex-col gap-2.5" data-testid="profile-side-champs">
                {champMode === "recent"
                  ? champLines(all, 6).map((c) => {
                      const ch = champById(c.championId);
                      return (
                        <li key={c.championId} className="flex items-center gap-2.5">
                          {ch && <img src={ch.iconUrl} alt="" className="w-9 h-9 rounded-full shrink-0" />}
                          <div className="min-w-0 flex-1">
                            <p className="text-[13px] font-semibold text-white truncate">{ch?.name ?? "—"}</p>
                            <p className="text-[11px] text-white/45 iv-fig">{t("simpleHome.champGames", { count: c.games, kda: c.kda.toFixed(2) })}</p>
                          </div>
                          <div className="text-right">
                            <p className={`text-[13px] iv-fig ${pct(c.wins, c.games) >= 50 ? "text-good" : "text-bad"}`}>{pct(c.wins, c.games)}%</p>
                            <p className="text-[11px] text-white/40 iv-fig">{t("profile.record", { wins: c.wins, losses: c.games - c.wins })}</p>
                          </div>
                        </li>
                      );
                    })
                  : masteries.slice(0, 6).map((m) => {
                      const ch = champById(m.championId);
                      return (
                        <li key={m.championId} className="flex items-center gap-2.5">
                          {ch && <img src={ch.iconUrl} alt="" className="w-9 h-9 rounded-full shrink-0" />}
                          <div className="min-w-0 flex-1">
                            <p className="text-[13px] font-semibold text-white truncate">{ch?.name ?? "—"}</p>
                            <p className="text-[11px] text-white/45">{t("liveView.masteryLevel", { n: m.championLevel })}</p>
                          </div>
                          <p className="text-[13px] iv-fig text-white/80">{t("liveView.points", { n: m.championPoints.toLocaleString(i18n.language) })}</p>
                        </li>
                      );
                    })}
              </ul>
              {champMode === "mastery" && masteries.length === 0 && <p className="text-sm text-white/50">{t("profile.noMastery")}</p>}
            </section>
          </div>

          <div className="flex flex-col gap-3 min-w-0">
            <Tabs
              ariaLabel={t("profile.tabs.label")}
              active={tab}
              onChange={setTab}
              tabs={[
                { value: "games", label: t("profile.tabs.games"), icon: <List className="w-3.5 h-3.5" /> },
                { value: "champions", label: t("profile.tabs.champions"), count: top.length || undefined, icon: <Swords className="w-3.5 h-3.5" /> },
                {
                  value: "friends",
                  label: t("profile.tabs.friends"),
                  count: friends && typeof friends === "object" ? friends.friends.length : undefined,
                  icon: <Users className="w-3.5 h-3.5" />,
                },
              ]}
            />
            {matches === null ? (
              <p className="text-sm text-white/55">{t("simpleHome.loading")}</p>
            ) : all.length === 0 ? (
              <p className="text-sm text-white/55">{t("simpleHome.noGames")}</p>
            ) : tab === "games" ? (
              <GamesTab
                matches={all}
                queue={queue}
                onQueue={(q) => {
                  setQueue(q);
                  setShownRows(PAGE);
                }}
                shownRows={shownRows}
                onMore={() => setShownRows((n) => n + PAGE)}
                champById={champById}
                ago={ago}
              />
            ) : tab === "champions" ? (
              <ChampionsTab rows={top} total={all} champById={champById} hours={hours} />
            ) : (
              <FriendsTab report={friends} games={Math.min(FRIEND_GAMES, all.length)} champById={champById} ago={ago} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Tier and division at a point of the ladder scale (below Master). */
function fromLadder(v: number): { tier: string; division: string } {
  const i = Math.min(TIERS.length - 1, Math.max(0, Math.floor(v / 400)));
  if (i >= TIERS.length - 1) return { tier: "MASTER", division: "I" };
  return { tier: TIERS[i], division: DIVS[Math.min(3, Math.floor((v % 400) / 100))] };
}

function LpPanel({ points, queue, onQueue, rankText, tierColor }: {
  points: LpPoint[];
  queue: LpQueue;
  onQueue: (q: LpQueue) => void;
  rankText: (r: { tier: string; division: string }) => string;
  tierColor: (tier: string) => string;
}) {
  const { t, i18n } = useTranslation();
  const sum = lpSummary(points);
  const W = 268;
  const H = 120;
  const vals = points.map(ladderValue);
  const lo = Math.min(...vals) - 10;
  const hi = Math.max(...vals) + 10;
  const span = hi - lo || 1;
  const xy = vals.map((v, i) => [vals.length === 1 ? W : (i / (vals.length - 1)) * W, H - 6 - ((v - lo) / span) * (H - 12)] as const);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  // Division borders inside the range, so the line reads against the ladder.
  const borders: number[] = [];
  for (let v = Math.ceil(lo / 100) * 100; v <= hi && v < 2800; v += 100) borders.push(v);
  const yOf = (v: number) => H - 6 - ((v - lo) / span) * (H - 12);
  return (
    <section className={PANEL} aria-label={t("profile.lpTitle")} data-testid="lp-history">
      <div className="flex items-center justify-between">
        <p className="text-[14px] font-semibold text-white">{t("profile.lpTitle")}</p>
        <div className="iv-seg" role="group" aria-label={t("profile.lpTitle")}>
          {(["solo", "flex"] as const).map((q) => (
            <button key={q} type="button" aria-pressed={queue === q} className="iv-seg-key" onClick={() => onQueue(q)}>
              {t(`profile.lpQueue.${q}`)}
            </button>
          ))}
        </div>
      </div>
      {sum && points.length >= 2 ? (
        <>
          <p className="text-[13px] text-white/50">
            <span className={`text-[20px] font-bold iv-fig ${sum.delta >= 0 ? "text-good" : "text-bad"}`}>
              {sum.delta >= 0 ? "+" : "−"}
              {Math.abs(sum.delta)}
            </span>{" "}
            {t("profile.lpSince", {
              date: new Date(sum.since).toLocaleDateString(i18n.language, { day: "numeric", month: "short" }),
              count: sum.changes,
            })}
          </p>
          <svg width="100%" viewBox={`0 0 ${W} ${H}`} className="overflow-visible" aria-hidden="true">
            <defs>
              <linearGradient id="lp-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0.3" />
                <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0" />
              </linearGradient>
            </defs>
            {borders.length <= 5 &&
              borders.map((v) => (
                <g key={v}>
                  <line x1="0" x2={W} y1={yOf(v)} y2={yOf(v)} stroke="rgb(255 255 255 / 0.08)" strokeDasharray="3 4" />
                  <text x="2" y={yOf(v) - 3} fontSize="9" fill={tierColor(fromLadder(v).tier)} opacity="0.8">
                    {rankText(fromLadder(v))}
                  </text>
                </g>
              ))}
            <path d={`${line} L${W},${H} L0,${H} Z`} fill="url(#lp-fill)" />
            <path d={line} fill="none" stroke="var(--color-accent-soft)" strokeWidth="2" strokeLinejoin="round" />
            <circle cx={xy[xy.length - 1][0]} cy={xy[xy.length - 1][1]} r="3.5" fill="var(--color-accent-soft)" />
          </svg>
          <div className="flex items-end justify-between text-[12px]">
            <div>
              <p className="text-white/40">{t("profile.peak")}</p>
              <p className="iv-fig" style={{ color: tierColor(sum.peak.tier) }}>
                {rankText(sum.peak)} <span className="text-white/70">{t("simpleHome.lp", { lp: sum.peak.lp })}</span>
              </p>
            </div>
          </div>
        </>
      ) : (
        <p className="text-[13px] text-white/55 leading-snug">{t("profile.lpEmpty")}</p>
      )}
    </section>
  );
}

function GamesTab({ matches, queue, onQueue, shownRows, onMore, champById, ago }: {
  matches: MatchRow[];
  queue: QueueFilter;
  onQueue: (q: QueueFilter) => void;
  shownRows: number;
  onMore: () => void;
  champById: (id: number) => Champ | undefined;
  ago: (ms: number) => string;
}) {
  const { t, i18n } = useTranslation();
  const shown = byQueue(matches, queue);
  const recent = shown.slice(0, PERF_GAMES);
  const recentWins = recent.filter((m) => m.win).length;
  const perf = perfStats(recent);
  const wins = shown.filter((m) => m.win).length;
  const k = shown.reduce((s, m) => s + m.kills, 0);
  const d = shown.reduce((s, m) => s + m.deaths, 0);
  const a = shown.reduce((s, m) => s + m.assists, 0);
  const farmed = shown.filter((m) => m.position && m.position !== "UTILITY" && m.durationSec > 0);
  const csMin = farmed.length ? farmed.reduce((s, m) => s + m.cs, 0) / (farmed.reduce((s, m) => s + m.durationSec, 0) / 60) : null;
  const fmt = (key: PerfStat["key"], v: number) => (key === "goldMin" ? Math.round(v).toString() : v.toFixed(key === "visionMin" ? 2 : 1));
  const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const dayName = (day: number) =>
    day === today.getTime()
      ? t("profile.today")
      : day === today.getTime() - 86_400_000
        ? t("profile.yesterday")
        : new Date(day).toLocaleDateString(i18n.language, { weekday: "long", day: "numeric", month: "long" });
  const groups = dayGroups(shown.slice(0, shownRows));

  return (
    <div className="flex flex-col gap-3" data-testid="profile-games">
      {recent.length > 0 && (
        <section className="iv-panel p-4 flex items-center gap-6 flex-wrap" aria-label={t("profile.perfTitle")}>
          <div className="flex items-center gap-3">
            <Ring value={recentWins} max={recent.length} label={`${pct(recentWins, recent.length)}%`} tone="var(--color-good)" size={60} />
            <div>
              <p className="text-[14px] font-semibold text-white">{t("profile.perfTitle")}</p>
              <p className="text-[12px] text-white/45">{t("profile.perfLast", { count: recent.length })}</p>
              <p className="text-[13px] iv-fig">
                <span className="text-good">{t("profile.winsShort", { n: recentWins })}</span>{" "}
                <span className="text-bad">{t("profile.lossesShort", { n: recent.length - recentWins })}</span>
              </p>
            </div>
          </div>
          <ul className="flex gap-5 flex-wrap">
            {perf.map((s) => (
              <li key={s.key} className="flex flex-col gap-1">
                <p className="text-[11px] text-white/45">{t(`simpleHome.stats.${s.key}`)}</p>
                <p className="text-[16px] iv-fig text-white">{fmt(s.key, s.avg)}</p>
                <Sparkline values={s.series} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex items-center gap-3 flex-wrap">
        <p className="text-[15px] font-semibold text-white">{t("profile.historyTitle")}</p>
        <p className="text-[12px] text-white/50 iv-fig">
          {t("profile.games", { count: shown.length })} ·{" "}
          <span className="text-good">{t("profile.winsShort", { n: wins })}</span>{" "}
          <span className="text-bad">{t("profile.lossesShort", { n: shown.length - wins })}</span> {pct(wins, shown.length)}% ·{" "}
          {t("profile.kdaValue", { n: kdaRatio(k, d, a).toFixed(2) })}
          {csMin != null && <> · {t("profile.csMin", { n: csMin.toFixed(1) })}</>}
        </p>
        <ol className="ml-auto flex gap-0.5" aria-hidden="true">
          {shown.slice(0, 15).map((m) => (
            <li key={m.matchId} className={`w-2 h-2 rounded-[2px] ${m.win ? "bg-good" : "bg-bad"}`} />
          ))}
        </ol>
      </div>
      <div className="iv-seg self-start" role="group" aria-label={t("simpleHome.queueFilter")}>
        {QUEUE_FILTERS.map((q) => (
          <button key={q} type="button" aria-pressed={queue === q} className="iv-seg-key" onClick={() => onQueue(q)}>
            {t(`simpleHome.queues.${q}`)}
            <span className="ml-1 text-white/35 iv-fig">{byQueue(matches, q).length}</span>
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-white/55">{t("simpleHome.noQueueGames")}</p>
      ) : (
        groups.map((g) => (
          <section key={g.day} className="flex flex-col gap-1.5" aria-label={dayName(g.day)}>
            <div className="flex items-center justify-between text-[12px] pt-1">
              <span className="font-semibold text-white/70 first-letter:uppercase">{dayName(g.day)}</span>
              <span className="text-white/45 iv-fig">{t("profile.record", { wins: g.wins, losses: g.games.length - g.wins })}</span>
            </div>
            <ul className="flex flex-col gap-1.5">
              {g.games.map((m) => {
                const ch = champById(m.championId);
                const opp = m.opponentChampionId ? champById(m.opponentChampionId) : undefined;
                const ratio = kdaRatio(m.kills, m.deaths, m.assists);
                const tone = m.win ? "76 155 255" : "255 93 110";
                const min = m.durationSec / 60;
                return (
                  <li
                    key={m.matchId}
                    className="relative grid grid-cols-[40px_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.8fr)_auto_auto] items-center gap-3 rounded-lg pl-4 pr-3 py-2 overflow-hidden"
                    style={{ background: `linear-gradient(90deg, rgb(${tone} / 0.14), rgb(${tone} / 0) 50%), var(--surface-1)` }}
                  >
                    <span className={`absolute left-0 inset-y-0 w-[3px] ${m.win ? "bg-good" : "bg-bad"}`} aria-hidden="true" />
                    {ch ? <img src={ch.iconUrl} alt={ch.name} className="w-10 h-10 rounded-lg" /> : <span />}
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-white truncate">{queueLabel(m.queueId)}</p>
                      <p className={`text-[11px] truncate ${m.win ? "text-good" : "text-bad"}`}>
                        {t(m.win ? "coach.victory" : "coach.defeat")} · {clock(m.durationSec)}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[14px] iv-fig text-white">
                        {m.kills} <span className="text-white/35">/</span> <span className="text-bad">{m.deaths}</span>{" "}
                        <span className="text-white/35">/</span> {m.assists}
                      </p>
                      <p className="text-[11px] text-white/45 iv-fig">{t("profile.kdaValue", { n: ratio.toFixed(2) })}</p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[13px] iv-fig text-white/85">
                        {m.cs} <span className="text-[11px] text-white/45">{min > 0 ? t("coach.perMin", { n: (m.cs / min).toFixed(1) }) : ""}</span>
                      </p>
                      <p className="text-[11px] text-white/40 whitespace-nowrap">{ago(m.gameEndTimestampMs)}</p>
                    </div>
                    <span className="flex items-center gap-1.5 text-[11px] text-white/35">
                      {opp && (
                        <>
                          {t("profile.vs")}
                          <img src={opp.iconUrl} alt={opp.name} title={opp.name} className="w-7 h-7 rounded-md opacity-90" />
                        </>
                      )}
                    </span>
                    <Ring value={ratio} max={5} label={ratio >= 10 ? ratio.toFixed(0) : ratio.toFixed(1)} tone={kdaTone(ratio)} size={42} />
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
      {shown.length > shownRows && (
        <button type="button" onClick={onMore} className="iv-btn self-center text-sm px-4 py-1.5">
          {t("profile.more")}
        </button>
      )}
    </div>
  );
}

function ChampionsTab({ rows, total, champById, hours }: {
  rows: ChampRow[];
  total: MatchRow[];
  champById: (id: number) => Champ | undefined;
  hours: (sec: number) => string;
}) {
  const { t } = useTranslation();
  const wins = total.filter((m) => m.win).length;
  const time = total.reduce((s, m) => s + m.durationSec, 0);
  const statCell = (label: string, value: string, sub?: string) => (
    <div className="min-w-0">
      <p className="text-[11px] text-white/45">{label}</p>
      <p className="text-[15px] iv-fig text-white">{value}</p>
      {sub && <p className="text-[11px] text-white/40 iv-fig">{sub}</p>}
    </div>
  );
  return (
    <div className="flex flex-col gap-3" data-testid="profile-champions">
      <p className="text-[13px] text-white/55 iv-fig">
        <span className="text-[15px] font-semibold text-white mr-2">{t("profile.tabs.champions")}</span>
        {t("profile.games", { count: total.length })} · {t("profile.winRate", { n: pct(wins, total.length) })} ·{" "}
        {t("profile.timePlayed", { time: hours(time) })}
      </p>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {rows.slice(0, 3).map((r) => {
          const ch = champById(r.championId);
          const p = pct(r.wins, r.games);
          return (
            <article
              key={r.championId}
              className="iv-panel overflow-hidden flex flex-col"
              style={{ background: "var(--surface-1)" }}
            >
              <div
                className="h-28 p-3 flex items-end justify-between"
                style={{
                  background: ch
                    ? `linear-gradient(180deg, rgb(17 19 28 / 0) 30%, var(--surface-1) 100%), url(${ch.splashUrl}) center 20% / cover`
                    : undefined,
                }}
              >
                <p className="text-[16px] font-bold text-white drop-shadow">{ch?.name ?? "—"}</p>
                <p className="text-[11px] text-white/70 drop-shadow">{t("profile.games", { count: r.games })}</p>
              </div>
              <div className="p-3 flex flex-col gap-2.5">
                <p className="iv-fig">
                  <span className={`text-[26px] font-bold ${p >= 50 ? "text-white" : "text-bad"}`}>{p}%</span>{" "}
                  <span className="text-[12px] text-white/45">{t("profile.record", { wins: r.wins, losses: r.games - r.wins })}</span>
                </p>
                <div className="h-1 rounded-full bg-white/[0.08] overflow-hidden" aria-hidden="true">
                  <div className="h-full rounded-full bg-accent" style={{ width: `${p}%` }} />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {statCell(t("profile.cols.kda"), r.kda.toFixed(2), `${r.k.toFixed(1)} / ${r.d.toFixed(1)} / ${r.a.toFixed(1)}`)}
                  {statCell(t("profile.cols.csMin"), r.csMin != null ? r.csMin.toFixed(1) : "—")}
                  {statCell(t("profile.cols.time"), hours(r.timePlayed))}
                </div>
              </div>
            </article>
          );
        })}
      </div>
      <section className="iv-panel p-3 overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-[11px] text-white/40 text-left">
              <th className="font-normal px-2 py-1.5">{t("profile.cols.champion")}</th>
              <th className="font-normal px-2 py-1.5">{t("profile.cols.games")}</th>
              <th className="font-normal px-2 py-1.5 text-right">{t("profile.cols.winRate")}</th>
              <th className="font-normal px-2 py-1.5 text-right">{t("profile.cols.kda")}</th>
              <th className="font-normal px-2 py-1.5 text-right">{t("profile.cols.csMin")}</th>
              <th className="font-normal px-2 py-1.5 text-right">{t("profile.cols.time")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const ch = champById(r.championId);
              const p = pct(r.wins, r.games);
              return (
                <tr key={r.championId} className="border-t border-white/[0.05]">
                  <td className="px-2 py-1.5">
                    <span className="flex items-center gap-2">
                      {ch && <img src={ch.iconUrl} alt="" className="w-7 h-7 rounded-full" />}
                      <span className="text-white truncate">{ch?.name ?? "—"}</span>
                    </span>
                  </td>
                  <td className="px-2 py-1.5">
                    <span className="flex items-center gap-2 iv-fig text-white/85">
                      <span className="w-6 text-right">{r.games}</span>
                      <span className="w-16 h-1 rounded-full bg-white/[0.08] overflow-hidden" aria-hidden="true">
                        <span className="block h-full bg-accent" style={{ width: `${(r.games / rows[0].games) * 100}%` }} />
                      </span>
                    </span>
                  </td>
                  <td className={`px-2 py-1.5 text-right iv-fig ${p >= 50 ? "text-good" : "text-bad"}`}>{p}%</td>
                  <td className="px-2 py-1.5 text-right iv-fig text-white/85">
                    {r.kda.toFixed(2)}
                    <span className="block text-[11px] text-white/40">
                      {r.k.toFixed(1)} / {r.d.toFixed(1)} / {r.a.toFixed(1)}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-right iv-fig text-white/85">{r.csMin != null ? r.csMin.toFixed(1) : "—"}</td>
                  <td className="px-2 py-1.5 text-right iv-fig text-white/60">{hours(r.timePlayed)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function FriendsTab({ report, games, champById, ago }: {
  report: FriendsReport | "loading" | "none" | null;
  games: number;
  champById: (id: number) => Champ | undefined;
  ago: (ms: number) => string;
}) {
  const { t } = useTranslation();
  if (report === null || report === "loading") return <p className="text-sm text-white/55">{t("profile.friendsLoading", { count: games })}</p>;
  if (report === "none") return <p className="text-sm text-white/55">{t("profile.friendsUnavailable")}</p>;
  const { friends, withFriends, alone } = report;
  const withPct = pct(withFriends.wins, withFriends.games);
  const alonePct = pct(alone.wins, alone.games);
  return (
    <div className="flex flex-col gap-3" data-testid="profile-friends">
      <p className="text-[13px] text-white/55">
        <span className="text-[15px] font-semibold text-white mr-2">{t("profile.tabs.friends")}</span>
        {t("profile.friendsFrom", { count: games })}
      </p>
      <section className="iv-panel p-4 flex items-center gap-6">
        <div>
          <p className="text-[12px] text-white/45">{t("profile.withFriends")}</p>
          <p className="text-[26px] font-bold iv-fig text-white">{withFriends.games ? `${withPct}%` : "—"}</p>
          <p className="text-[11px] text-white/40">{t("profile.games", { count: withFriends.games })}</p>
        </div>
        <div className="flex-1 h-1.5 rounded-full bg-white/[0.08] overflow-hidden" aria-hidden="true">
          <div className="h-full rounded-full bg-accent" style={{ width: `${withPct}%` }} />
        </div>
        <div className="text-right">
          <p className="text-[12px] text-white/45">{t("profile.alone")}</p>
          <p className="text-[26px] font-bold iv-fig text-white">{alone.games ? `${alonePct}%` : "—"}</p>
          <p className="text-[11px] text-white/40">{t("profile.games", { count: alone.games })}</p>
        </div>
      </section>
      {friends.length === 0 ? (
        <p className="text-sm text-white/55">{t("profile.noFriends")}</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {friends.map((f) => {
            const p = pct(f.wins, f.games);
            const diff = alone.games ? p - alonePct : null;
            const [name, tag] = (f.riotId ?? "").split("#");
            const lead = champById(f.champions[0]);
            return (
              <article key={f.puuid} className="iv-panel overflow-hidden flex flex-col" style={{ background: "var(--surface-1)" }}>
                <div
                  className="h-20 p-3 flex items-end gap-2"
                  style={{
                    background: lead
                      ? `linear-gradient(180deg, rgb(17 19 28 / 0.1) 0%, var(--surface-1) 100%), url(${lead.splashUrl}) center 20% / cover`
                      : undefined,
                  }}
                >
                  {f.profileIcon != null && <img src={profileIconUrl(f.profileIcon)} alt="" className="w-10 h-10 rounded-xl" />}
                </div>
                <div className="p-3 flex flex-col gap-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-[14px] font-semibold text-white truncate">
                      {name || t("profile.unknownPlayer")}
                      {tag && <span className="text-white/40 font-normal">#{tag}</span>}
                    </p>
                    <span className="text-[11px] text-white/40 whitespace-nowrap">{ago(f.lastTs)}</span>
                  </div>
                  <p className="iv-fig">
                    <span className={`text-[24px] font-bold ${p >= 50 ? "text-white" : "text-bad"}`}>{p}%</span>{" "}
                    <span className="text-[12px] text-white/45">
                      {t("profile.record", { wins: f.wins, losses: f.games - f.wins })} · {t("profile.games", { count: f.games })}
                    </span>
                    {diff != null && (
                      <span className={`float-right text-[12px] ${diff >= 0 ? "text-good" : "text-bad"}`}>
                        {t("profile.vsAlone", { n: `${diff >= 0 ? "+" : "−"}${Math.abs(diff)}` })}
                      </span>
                    )}
                  </p>
                  <div className="h-1 rounded-full bg-white/[0.08] overflow-hidden" aria-hidden="true">
                    <div className="h-full rounded-full bg-accent" style={{ width: `${p}%` }} />
                  </div>
                  <div className="flex gap-1">
                    {f.champions.slice(0, 4).map((id) => {
                      const ch = champById(id);
                      return ch ? <img key={id} src={ch.iconUrl} alt={ch.name} title={ch.name} className="w-6 h-6 rounded-md" /> : null;
                    })}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
