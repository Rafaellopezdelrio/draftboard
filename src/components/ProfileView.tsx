// Profile: who you are and how you've been playing. Rank (Solo/Duo and Flex),
// LP history (kept on this PC from the first time the app read the rank:
// Riot has no LP history), champions, the stored games grouped by day, and
// the players you queue with (match-v5, official API).

import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ChampionDb } from "../types/champion";
import { recentMatches, type MatchRow } from "../services/matchRepo";
import { lcuPreviousSeason, type LcuSeasonEnd } from "../services/lcuPersonalData";
import { cachedMatch, loadMatches } from "../services/matchCache";
import { gameTags, killShare, lpChanges, lpOver, scoreAll, type PlayerScore } from "../engine/matchDetail";
import { bracketForTier } from "../engine/rankBenchmarks";
import { perfTargets } from "../engine/perfScore";
import { ItemSlots, RuneImgs, Scoreboard, SpellImg, type HeroRank } from "./coach/PostGameParts";
import { LpChange } from "./ui/LpChange";
import { ScoreRing, nota } from "./ui/ScoreRing";
import { GlowEmblem } from "./ui/GlowEmblem";
import { SplashFade } from "./ui/SplashFade";
import { MATCHES_SYNCED_EVENT } from "../services/personalDataSync";
import { ACCOUNT_CHANGED_EVENT, resolveAccount } from "../services/accountResolve";
import { fromMyClient, isClientAccount } from "../services/clientAccount";
import { loadSettings } from "../services/settingsRepo";
import {
  getLeagueEntriesByPuuid,
  getRecentMatchIds,
  getRiotProxyUrl,
  getSummonerByPuuid,
  getTopMasteries,
  summaryOf,
  type ChampionMasteryDto,
  type LeagueEntryDto,
  type MatchFull,
  type Region,
} from "../services/riotApi";
import { getCurrentSummoner } from "../services/lcuService";
import type { RankMissing, RankState } from "../hooks/useLcuPersonalData";
import { savedNote } from "./ui/savedNote";
import { currentLpPoints, ladderValue, loadLpHistory, lpSummary, recordLp, startsNewSeason, type LpPoint, type LpQueue } from "../services/lpHistory";
import { groupFriends, loadGameMates, type FriendsReport } from "../services/friends";
import { champTable, currentStreak, dayGroups, mainRole, rollingWinRate, type ChampRow } from "../engine/profileStats";
import { SparkLine } from "./ui/SparkLine";
import { queueName } from "./ui/queueName";
import { Ring, Sparkline, byQueue, champLines, perfStats, type PerfStat, type QueueFilter } from "./SimpleHomeView";
import { NO_DIVISION, TIER_COLOR, rankEmblemUrl } from "../data/rankStyle";
import { useEscape } from "../hooks/useKeyboardShortcuts";
import { loadMyAccounts, rememberAccount, type MyAccount } from "../services/myAccounts";
import { Tabs } from "./ui/Tabs";
import { isRemake, played, resultOf } from "../engine/remake";
import { RESULT_BG, RESULT_KEY, RESULT_TEXT, RESULT_TONE } from "./ui/gameResult";
import { Check, ChevronDown, Copy, Flame, List, RefreshCw, Snowflake, Swords, User, Users } from "lucide-react";

interface Props {
  db: ChampionDb;
  /** Own rank from the LoL client (own profile only). */
  rank?: RankState;
  /** When `rank` / `masteries` were read, if they are from before (see useLcuPersonalData). */
  rankSavedAt?: number | null;
  rankMissing?: RankMissing;
  masteriesSavedAt?: number;
  /** Own masteries; read from Riot when not given. */
  masteries?: ChampionMasteryDto[];
  /** Another player (e.g. from the live game): their games come from Riot
   *  and stay in memory, and what only exists for the user (LP history,
   *  last season, friends) is left out. */
  player?: { puuid: string; name: string; tag: string; region?: Region };
  /** Own profile only: the account panels that used to sit in the detailed
   *  draft view (playstyle, patch impact, pool, masteries). */
  accountPanels?: ReactNode;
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
/** Games read from Riot for another player's profile. */
const OTHER_GAMES = 20;
/** Games whose full details (items, runes, score) are asked to Riot when the
 *  games tab shows them; the rest show what is kept on this PC. */
const DETAIL_GAMES = 20;
const QUEUE_FILTERS: QueueFilter[] = ["all", "solo", "flex", "fives", "normal", "aram"];
const ROLE_FILTERS = ["all", "TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"] as const;
const SORTS = ["recent", "kda", "csMin"] as const;
type Account = { region: Region; puuid: string };

export interface GameFilters {
  role: (typeof ROLE_FILTERS)[number];
  /** 0 = every champion. */
  champ: number;
  sort: (typeof SORTS)[number];
}
const NO_FILTERS: GameFilters = { role: "all", champ: 0, sort: "recent" };

/** The games of a queue, role and champion, newest first or best first. */
export function filterGames(matches: MatchRow[], queue: QueueFilter, f: GameFilters): MatchRow[] {
  const out = byQueue(matches, queue).filter(
    (m) => (f.role === "all" || m.position === f.role) && (f.champ === 0 || m.championId === f.champ)
  );
  const perMin = (m: MatchRow) => m.cs / Math.max(1, m.durationSec / 60);
  if (f.sort === "kda") return [...out].sort((a, b) => kdaRatio(b.kills, b.deaths, b.assists) - kdaRatio(a.kills, a.deaths, a.assists));
  if (f.sort === "csMin") return [...out].sort((a, b) => perMin(b) - perMin(a));
  return out;
}
const TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER"];
const DIVS = ["IV", "III", "II", "I"];

export const profileIconUrl = (id: number) =>
  `https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/profile-icons/${id}.jpg`;

const kdaRatio = (k: number, d: number, a: number) => (k + a) / Math.max(1, d);

// Every player's score in a game, worked out once per game kept in memory.
const scoreMemo = new WeakMap<MatchFull, { tier: string | null; scores: Map<string, PlayerScore> }>();
function scoresOf(full: MatchFull, tier: string | null): Map<string, PlayerScore> {
  const hit = scoreMemo.get(full);
  if (hit && hit.tier === tier) return hit.scores;
  const scores = scoreAll(full, tier);
  scoreMemo.set(full, { tier, scores });
  return scores;
}
/** The profile owner's score in a game, when its details are kept. */
function scoreIn(account: Account | null, m: MatchRow, tier: string | null): PlayerScore | null {
  const full = account ? cachedMatch(account, m.matchId) : null;
  return (full && account && scoresOf(full, tier).get(account.puuid)) || null;
}
const NONE = new Set<string>();
const NO_RANKS = new Map<string, HeroRank>();
const mean = (xs: number[]) => (xs.length ? Math.round(xs.reduce((s, v) => s + v, 0) / xs.length) : null);
const pct = (w: number, g: number) => (g > 0 ? Math.round((w / g) * 100) : 0);

export function ProfileView({ db, rank, rankSavedAt, rankMissing, masteries: ownMasteries, masteriesSavedAt, player: playerProp, accountPanels, onClose }: Props) {
  const { t, i18n } = useTranslation();
  useEscape(onClose);
  // The user's other accounts on this PC (the Accounts switcher): viewing one
  // shows it like another player's profile.
  const [accounts, setAccounts] = useState<MyAccount[]>(() => loadMyAccounts());
  const [viewing, setViewing] = useState<MyAccount | null>(null);
  const player = playerProp ?? viewing ?? undefined;
  const [matches, setMatches] = useState<MatchRow[] | null>(null);
  const [lpRows, setLpRows] = useState<MatchRow[]>([]);
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [ident, setIdent] = useState<{ name: string; tag: string; level: number | null; icon: number | null } | null>(null);
  const [leagueRead, setLeagueRead] = useState<{ of: string; at: number; entries: LeagueEntryDto[]; old?: boolean } | null>(null);
  /** Some of what the profile shows could not be read this time. */
  const [incomplete, setIncomplete] = useState(false);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const [tab, setTab] = useState<Tab>("games");
  const [queue, setQueue] = useState<QueueFilter>("all");
  const [lpQueue, setLpQueue] = useState<LpQueue>("solo");
  const [champMode, setChampMode] = useState<"recent" | "mastery">("recent");
  const [shownRows, setShownRows] = useState(PAGE);
  const [friends, setFriends] = useState<FriendsReport | "loading" | "none" | null>(null);
  const [filters, setFilters] = useState<GameFilters>(NO_FILTERS);
  const [lastSeason, setLastSeason] = useState<{ solo: LcuSeasonEnd | null; flex: LcuSeasonEnd | null } | null>(null);
  const [copied, setCopied] = useState(false);
  const [readMasteries, setReadMasteries] = useState<ChampionMasteryDto[]>([]);
  const masteries = (player ? null : ownMasteries) ?? readMasteries;
  const needMasteries = !ownMasteries;
  // Bumped when game details arrive from Riot, so the rows show them.
  const [, setDetailsTick] = useState(0);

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
    let failed = false;
    const unread =
      <T,>(value: T) =>
      (): T => {
        failed = true;
        return value;
      };
    setLoading(true);
    setFriends(null);
    if (player) {
      void (async () => {
        const saved = await loadSettings().catch(() => null);
        // Another of the user's accounts may be on another server.
        const c = saved && player.region ? { ...saved, region: player.region } : saved;
        if (stale) return;
        setCfg(c);
        let rows: MatchRow[] = [];
        let level: number | null = null;
        let icon: number | null = null;
        if (c?.region && (c.apiKey || getRiotProxyUrl())) {
          const [sum, entries, mast, ids] = await Promise.all([
            getSummonerByPuuid(c, player.puuid).catch(unread(null)),
            getLeagueEntriesByPuuid(c, player.puuid).catch(unread(null)),
            getTopMasteries(c, player.puuid, 6).catch(unread([] as ChampionMasteryDto[])),
            getRecentMatchIds(c, player.puuid, OTHER_GAMES).catch(unread([] as string[])),
          ]);
          // Someone else's games: kept in memory only, not on this PC.
          const games = await loadMatches(c, ids, 4, false);
          if (stale) return;
          if (games.length < ids.length) failed = true;
          level = sum?.summonerLevel ?? null;
          icon = sum?.profileIconId ?? null;
          setLeagueRead(entries && { of: player.puuid, at: Date.now(), entries });
          setReadMasteries(mast);
          rows = games
            .map((g) => summaryOf(g, player.puuid))
            .filter((r): r is MatchRow => r !== null)
            .sort((a, b) => b.gameEndTimestampMs - a.gameEndTimestampMs);
        }
        setMatches(rows);
        setIdent({ name: player.name, tag: player.tag, level, icon });
        setIncomplete(failed);
        setLoading(false);
      })();
      return () => {
        stale = true;
      };
    }
    // Last season's rank: only the LoL client knows it.
    loadSettings()
      .then((c) => fromMyClient(c, lcuPreviousSeason))
      .catch(() => null)
      .then((s) => {
        if (!stale) setLastSeason(s);
      });
    void (async () => {
      const rows = await recentMatches(FETCH).catch(() => [] as MatchRow[]);
      if (stale) return;
      setMatches(rows);
      setLpRows(rows.length < FETCH ? rows : []);
      let c = await loadSettings().catch(() => null);
      // Clean install: nothing saved yet, so read the account from the LoL client.
      if (!c?.puuid) c = (await resolveAccount().catch(() => null)) ?? c;
      const me = await getCurrentSummoner();
      if (stale) return;
      // Another account in the client: its name and level are not this one's.
      const lcu = isClientAccount(c, me) ? me : null;
      setCfg(c);
      // If the visible history is truncated, use the same local queue window as Coach.
      if (rows.length === FETCH && c?.puuid) {
        const accountId = c.puuid;
        const history = async (q: LpQueue, queueId: number) => {
          const first = loadLpHistory(accountId, q)[0];
          if (!first || first.t > rows[rows.length - 1].gameEndTimestampMs) return rows.filter(r => r.queueId === queueId);
          return recentMatches(null, { queueId, since: first.t }).catch(() => []);
        };
        void Promise.all([history("solo", 420), history("flex", 440)]).then(([solo, flex]) => {
          if (!stale) setLpRows([...solo, ...flex]);
        });
      }
      let level = lcu?.summonerLevel ?? null;
      let icon: number | null = null;
      if (c?.puuid && (c.apiKey || getRiotProxyUrl())) {
        const [sum, entries, mast] = await Promise.all([
          getSummonerByPuuid(c, c.puuid).catch(unread(null)),
          getLeagueEntriesByPuuid(c, c.puuid).catch(unread(null)),
          needMasteries ? getTopMasteries(c, c.puuid, 6).catch(unread([] as ChampionMasteryDto[])) : null,
        ]);
        if (stale) return;
        if (mast) setReadMasteries(mast);
        if (sum) {
          level = sum.summonerLevel;
          icon = sum.profileIconId;
        }
        if (!entries) setLeagueRead((l) => l && { ...l, old: true });
        else {
          setLeagueRead({ of: c.puuid, at: Date.now(), entries });
          for (const [q, type] of [["solo", "RANKED_SOLO_5x5"], ["flex", "RANKED_FLEX_SR"]] as const) {
            const e = entries.find((x) => x.queueType === type);
            if (e) recordLp(c.puuid, q, { tier: e.tier, division: e.rank, lp: e.leaguePoints, wins: e.wins, losses: e.losses });
          }
        }
      }
      const name = lcu?.gameName || c?.riotIdName || "";
      const tag = lcu?.tagLine || c?.riotIdTag || "";
      setIdent({ name, tag, level, icon });
      if (c?.puuid && name) setAccounts(rememberAccount({ puuid: c.puuid, name, tag, region: c.region }));
      setIncomplete(failed);
      setLoading(false);
    })();
    return () => {
      stale = true;
    };
  }, [tick, player, needMasteries]);

  /** Whose profile this is: another player's, or the user's own. */
  const who = player?.puuid ?? cfg?.puuid ?? null;
  const canRiot = !!who && !!cfg && (!!cfg.apiKey || !!getRiotProxyUrl());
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
  const shown = filterGames(all, queue, filters);
  // Items, runes and the score need each game's details: the first rows the
  // tab shows, asked once (then kept on this PC, shared with the friends tab).
  const detailIds = shown.slice(0, DETAIL_GAMES).map((m) => m.matchId).join(",");
  useEffect(() => {
    if (tab !== "games" || !canRiot || !cfg || detailIds === "") return;
    let stale = false;
    void loadMatches(cfg, detailIds.split(","), 4, !player).then(() => {
      if (!stale) setDetailsTick((n) => n + 1);
    });
    return () => {
      stale = true;
    };
  }, [tab, canRiot, cfg, detailIds, player]);
  const account: Account | null = cfg && who ? { region: cfg.region, puuid: who } : null;
  // LP won or lost per ranked game, from the points this PC kept (own games only).
  const lpOf = (q: LpQueue, id: number) =>
    account && !player ? lpChanges(loadLpHistory(account.puuid, q), lpRows.filter((m) => m.queueId === id)) : new Map<string, number>();
  const lpByMatch = new Map([...lpOf("solo", 420), ...lpOf("flex", 440)]);
  /** LP over a day's listed games of one queue; undefined when there are none (or not our own). */
  const lpOfDay = (day: number, listed: MatchRow[], queueId: 420 | 440): number | null | undefined => {
    const mine = played(listed).filter((m) => m.queueId === queueId);
    if (!account || player || mine.length === 0) return undefined;
    const next = new Date(day);
    next.setDate(next.getDate() + 1);
    const games = lpRows.filter((m) => m.queueId === queueId);
    const inDay = played(games).filter((m) => m.gameEndTimestampMs >= day && m.gameEndTimestampMs < next.getTime());
    // A filter or the page may show only part of the day: then each game's own figure, or none.
    if (inDay.length !== mine.length) {
      const each = mine.map((m) => lpByMatch.get(m.matchId));
      return each.every((v): v is number => v != null) ? each.reduce((s, v) => s + v, 0) : null;
    }
    return lpOver(loadLpHistory(account.puuid, queueId === 420 ? "solo" : "flex"), games, day, next.getTime());
  };
  const champById = (id: number): Champ | undefined => db.champions[String(id)];
  const top = champTable(all);
  const heroChamp = top[0] ? champById(top[0].championId) : undefined;
  const role = mainRole(all);
  const lastGame = all[0];

  // Only this profile's: after a failed read the one kept can be another account's.
  const league = leagueRead && leagueRead.of === who ? leagueRead.entries : null;
  const ownRank = player ? null : rank;
  const soloEntry = league?.find((e) => e.queueType === "RANKED_SOLO_5x5") ?? null;
  const flexEntry = league?.find((e) => e.queueType === "RANKED_FLEX_SR") ?? null;
  const solo = soloEntry
    ? { tier: soloEntry.tier, division: soloEntry.rank, lp: soloEntry.leaguePoints, wins: soloEntry.wins, losses: soloEntry.losses }
    : ownRank && ownRank !== "unranked"
      ? ownRank
      : null;
  const soloSavedAt = soloEntry ? (leagueRead?.old ? leagueRead.at : undefined) : ownRank ? rankSavedAt : undefined;
  /** Average score on a champion, from its games whose details are kept. */
  const champScore = (id: number) =>
    mean(all.filter((m) => m.championId === id).map((m) => scoreIn(account, m, solo?.tier ?? null)?.score).filter((v): v is number => v != null));
  /** Tier colour (hex) for the emblem's light and the card's glow. */
  const soloColor = solo ? TIER_COLOR[solo.tier.toUpperCase()] : undefined;

  const tierName = (tier: string) => t(`simpleHome.tiers.${tier.toUpperCase()}`, { defaultValue: tier });
  const rankText = (r: { tier: string; division: string }) =>
    NO_DIVISION.has(r.tier.toUpperCase()) ? tierName(r.tier) : `${tierName(r.tier)} ${r.division}`;
  const ago = (endMs: number) => {
    const min = Math.max(1, Math.round((Date.now() - endMs) / 60_000));
    if (min < 60) return t("simpleHome.agoMin", { n: min });
    if (min < 60 * 24) return t("simpleHome.agoHours", { n: Math.round(min / 60) });
    const days = Math.round(min / (60 * 24));
    return days === 1 ? t("profile.agoYesterday") : t("simpleHome.agoDays", { count: days });
  };
  const hours = (sec: number) => {
    const m = Math.round(sec / 60);
    return t("profile.hours", { h: Math.floor(m / 60), m: String(m % 60).padStart(2, "0") });
  };

  const lpPoints = cfg?.puuid ? loadLpHistory(cfg.puuid, lpQueue) : [];
  const copyId = () => {
    if (!ident?.name || !ident.tag) return;
    navigator.clipboard
      ?.writeText(`${ident.name}#${ident.tag}`)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {});
  };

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
          <div className="flex items-center gap-2">
          {!playerProp && accounts.length > 1 && (
            <select
              aria-label={t("profile.accounts")}
              title={t("profile.accounts")}
              value={viewing?.puuid ?? cfg?.puuid ?? ""}
              onChange={(e) => {
                const a = accounts.find((x) => x.puuid === e.target.value) ?? null;
                setViewing(a && a.puuid !== cfg?.puuid ? a : null);
                setTab("games");
              }}
              className="bg-bg text-white text-xs px-2 py-1.5 rounded border border-border-subtle"
              data-testid="profile-accounts"
            >
              {accounts.map((a) => (
                <option key={a.puuid} value={a.puuid}>
                  {a.name}#{a.tag}
                </option>
              ))}
            </select>
          )}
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
        </div>

        {incomplete && !loading && (
          <p className="text-[13px] text-meh" role="status" data-testid="profile-incomplete">{t("savedData.incomplete")}</p>
        )}

        {/* Hero: who you are and your rank, over your most played champion. */}
        <section
          className="iv-panel relative overflow-hidden p-5 flex items-center gap-6 flex-wrap"
          style={{
            background: soloColor
              ? `radial-gradient(320px 200px at 58% 45%, ${soloColor}24, transparent 70%), var(--light), var(--sheen), var(--surface-1)`
              : undefined,
          }}
          data-testid="profile-hero"
        >
          {heroChamp && <SplashFade url={heroChamp.splashUrl} champId={heroChamp.id} />}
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
          <div className="relative min-w-0">
            <p className="text-[24px] font-bold text-white leading-tight">
              {ident?.name || t("profile.noName")}
              {ident?.tag && <span className="ml-1 text-[16px] font-medium text-white/40">#{ident.tag}</span>}
              {ident?.name && ident.tag && (
                <button
                  type="button"
                  onClick={copyId}
                  title={t("profile.copyId")}
                  aria-label={t("profile.copyId")}
                  className="ml-2 align-middle inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-white/45 hover:text-white hover:bg-white/[0.07]"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-good" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied && <span className="text-good">{t("profile.copied")}</span>}
                </button>
              )}
            </p>
            <div className="mt-1.5 flex items-center gap-1.5">
              {!player && <span className="text-[11px] font-semibold rounded-[3px] px-1.5 py-0.5 bg-accent/20 text-accent-soft">{t("profile.you")}</span>}
              {role && (
                <span className="text-[11px] font-semibold rounded-[3px] px-1.5 py-0.5 bg-white/[0.07] text-white/70">
                  {t(`simpleLive.lane.${role}`)}
                </span>
              )}
            </div>
            {lastGame && <p className="mt-1.5 text-[12px] text-white/45">{t("profile.lastGame", { ago: ago(lastGame.gameEndTimestampMs) })}</p>}
          </div>
          <div className="relative hidden md:block w-px self-stretch bg-white/[0.08]" aria-hidden="true" />
          <div className="relative flex items-center gap-4 min-w-0">
            {solo && rankEmblemUrl(solo.tier) && soloColor && (
              <GlowEmblem src={rankEmblemUrl(solo.tier)!} color={soloColor} size={76} rays={0.3} testId="profile-emblem" />
            )}
            <div className="min-w-0">
              <p className="text-[12px] text-white/45">{t("profile.soloQueue")}</p>
              {solo ? (
                <>
                  <p
                    className="text-[22px] font-bold leading-tight"
                    style={{
                      color: TIER_COLOR[solo.tier.toUpperCase()] ?? "#fff",
                      textShadow: `0 0 20px ${TIER_COLOR[solo.tier.toUpperCase()] ?? "#ffffff"}66`,
                    }}
                  >
                    {rankText(solo)} <span className="text-[15px] font-semibold text-white/80 iv-fig">{t("simpleHome.lp", { lp: solo.lp })}</span>
                  </p>
                  <p className="text-[12px] iv-fig text-white/60">
                    <span className="text-good">{t("profile.winsShort", { n: solo.wins })}</span>{" "}
                    <span className="text-bad">{t("profile.lossesShort", { n: solo.losses })}</span> ·{" "}
                    {pct(solo.wins, solo.wins + solo.losses)}%
                  </p>
                </>
              ) : (
                <p className="text-[15px] text-white/60">
                  {ownRank === "unranked" || (player && league) ? t("simpleHome.unranked") : rankMissing === "reading" && !player ? "…" : t(player || rankMissing ? "savedData.rankUnread" : "simpleHome.rankUnknown")}
                </p>
              )}
              {soloSavedAt !== undefined && (
                <p className="text-[12px] text-white/50" role="status" data-testid="profile-rank-saved">{savedNote(t, soloSavedAt)}</p>
              )}
              {flexEntry && (
                <p className="mt-1 flex items-center gap-1 text-[12px] text-white/50 iv-fig">
                  {rankEmblemUrl(flexEntry.tier) && <img src={rankEmblemUrl(flexEntry.tier)!} alt="" className="rank-emblem w-5 h-5 shrink-0" />}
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
            {/* LP history and last season exist only for the user's own account. */}
            {!player && (
              <LpPanel
                points={lpPoints}
                queue={lpQueue}
                onQueue={setLpQueue}
                rankText={rankText}
                tierColor={(tier) => TIER_COLOR[tier.toUpperCase()] ?? "#fff"}
                lastSeason={lastSeason?.[lpQueue] ?? null}
              />
            )}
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
                            <p className="text-[11px] text-white/45 iv-fig">
                              {t("simpleHome.champGames", { count: c.games, kda: c.kda.toFixed(2) })}
                              {champScore(c.championId) != null && <> · {t("profile.scoreShort", { n: champScore(c.championId) })}</>}
                            </p>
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
              {champMode === "mastery" && !player && masteriesSavedAt !== undefined && (
                <p className="text-[12px] text-white/50" role="status">{savedNote(t, masteriesSavedAt)}</p>
              )}
              {champMode === "mastery" && masteries.length === 0 && <p className="text-sm text-white/50">{t("profile.noMastery")}</p>}
            </section>
            {!player && accountPanels}
          </div>

          <div className="flex flex-col gap-3 min-w-0">
            <Tabs
              ariaLabel={t("profile.tabs.label")}
              active={tab}
              onChange={setTab}
              tabs={[
                { value: "games", label: t("profile.tabs.games"), icon: <List className="w-3.5 h-3.5" /> },
                { value: "champions", label: t("profile.tabs.champions"), count: top.length || undefined, icon: <Swords className="w-3.5 h-3.5" /> },
                // Friends come from the user's own games: not on someone else's profile.
                ...(player
                  ? []
                  : [
                      {
                        value: "friends" as const,
                        label: t("profile.tabs.friends"),
                        count: friends && typeof friends === "object" ? friends.friends.length : undefined,
                        icon: <Users className="w-3.5 h-3.5" />,
                      },
                    ]),
              ]}
            />
            {matches === null ? (
              <p className="text-sm text-white/55">{t("simpleHome.loading")}</p>
            ) : all.length === 0 ? (
              <p className="text-sm text-white/55">{t(player && incomplete ? "savedData.gamesUnread" : "simpleHome.noGames")}</p>
            ) : tab === "games" ? (
              <GamesTab
                matches={all}
                shown={shown}
                queue={queue}
                onQueue={(q) => {
                  setQueue(q);
                  setFilters((f) => ({ ...f, champ: 0 }));
                  setShownRows(PAGE);
                }}
                filters={filters}
                onFilters={(f) => {
                  setFilters(f);
                  setShownRows(PAGE);
                }}
                shownRows={shownRows}
                onMore={() => setShownRows((n) => n + PAGE)}
                champById={champById}
                ago={ago}
                account={account}
                tier={solo?.tier ?? null}
                patch={db.patch}
                lpByMatch={player ? null : lpByMatch}
                lpOfDay={lpOfDay}
                champs={db.champions}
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

function LpPanel({ points, queue, onQueue, rankText, tierColor, lastSeason }: {
  points: LpPoint[];
  queue: LpQueue;
  onQueue: (q: LpQueue) => void;
  rankText: (r: { tier: string; division: string }) => string;
  tierColor: (tier: string) => string;
  lastSeason: LcuSeasonEnd | null;
}) {
  const { t, i18n } = useTranslation();
  const sum = lpSummary(points, queue);
  const W = 268;
  const H = 120;
  const vals = currentLpPoints(points, queue).map(ladderValue);
  const lo = Math.min(...vals) - 10;
  const hi = Math.max(...vals) + 10;
  const span = hi - lo || 1;
  const xy = vals.map((v, i) => [vals.length === 1 ? W : (i / (vals.length - 1)) * W, H - 6 - ((v - lo) / span) * (H - 12)] as const);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  // Division borders inside the range, so the line reads against the ladder.
  const borders: number[] = [];
  for (let v = Math.ceil(lo / 100) * 100; v <= hi && v < 2800; v += 100) borders.push(v);
  const yOf = (v: number) => H - 6 - ((v - lo) / span) * (H - 12);
  const peakText = lastSeason ? rankText({ tier: lastSeason.peakTier, division: lastSeason.peakDivision }) : "";
  const season = lastSeason && (
    <div className="text-right" data-testid="lp-last-season">
      <p className="text-white/40">{t("profile.lastSeason")}</p>
      <p className="iv-fig" style={{ color: tierColor(lastSeason.tier) }}>
        {rankText(lastSeason)}
      </p>
      {peakText !== rankText(lastSeason) && <p className="text-[11px] text-white/40">{t("profile.lastSeasonPeak", { rank: peakText })}</p>}
    </div>
  );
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
      {sum && sum.changes > 0 ? (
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
              borders.map((v) => {
                const r = fromLadder(v);
                const emblem = rankEmblemUrl(r.tier);
                return (
                  <g key={v}>
                    <line x1="0" x2={W} y1={yOf(v)} y2={yOf(v)} stroke="rgb(255 255 255 / 0.08)" strokeDasharray="3 4" />
                    {emblem && <image href={emblem} x="0" y={yOf(v) - 14} width="13" height="13" />}
                    <text x={emblem ? 15 : 2} y={yOf(v) - 4} fontSize="9" fill={tierColor(r.tier)} opacity="0.8">
                      {rankText(r)}
                    </text>
                  </g>
                );
              })}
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
            {season}
          </div>
        </>
      ) : (
        <>
          <p className="text-[13px] text-white/55 leading-snug">{t(startsNewSeason(points, queue) ? "profile.lpNewSeason" : "profile.lpEmpty")}</p>
          {season && <div className="flex justify-end text-[12px]">{season}</div>}
        </>
      )}
    </section>
  );
}

function GamesTab({
  matches,
  shown,
  queue,
  onQueue,
  filters,
  onFilters,
  shownRows,
  onMore,
  champById,
  ago,
  account,
  tier,
  patch,
  lpByMatch,
  lpOfDay,
  champs,
}: {
  champs: ChampionDb["champions"];
  matches: MatchRow[];
  /** The games after the queue, role and champion filters, in the chosen order. */
  shown: MatchRow[];
  queue: QueueFilter;
  onQueue: (q: QueueFilter) => void;
  filters: GameFilters;
  onFilters: (f: GameFilters) => void;
  shownRows: number;
  onMore: () => void;
  champById: (id: number) => Champ | undefined;
  ago: (ms: number) => string;
  account: Account | null;
  tier: string | null;
  patch: string;
  /** null on another player's profile: only our own LP is kept. */
  lpByMatch: Map<string, number> | null;
  lpOfDay: (day: number, listed: MatchRow[], queueId: 420 | 440) => number | null | undefined;
}) {
  const { t, i18n } = useTranslation();
  const recent = played(shown).slice(0, PERF_GAMES);
  const recentWins = recent.filter((m) => m.win).length;
  const perf = perfStats(recent);
  const role = filters.role !== "all" ? filters.role : mainRole(recent);
  // Our score of the recent games whose details are kept: the average and the best.
  const recentScores = recent.map((m) => scoreIn(account, m, tier)?.score).filter((s): s is number => s != null);
  const avgScore = mean(recentScores);
  // The average player of the rank in this role: the target for each number.
  const targets = perfTargets(bracketForTier(tier), role);
  const targetOf = (key: PerfStat["key"]) =>
    key === "csMin" ? (targets?.csMin ?? null) : key === "visionMin" ? (targets?.visionMin ?? null) : key === "kda" ? (targets?.kda ?? null) : null;
  // Remakes stay in the list (grey) but count as neither win nor loss.
  const counted = played(shown);
  const wins = counted.filter((m) => m.win).length;
  const k = counted.reduce((s, m) => s + m.kills, 0);
  const d = counted.reduce((s, m) => s + m.deaths, 0);
  const a = counted.reduce((s, m) => s + m.assists, 0);
  const farmed = counted.filter((m) => m.position && m.position !== "UTILITY" && m.durationSec > 0);
  const csMin = farmed.length ? farmed.reduce((s, m) => s + m.cs, 0) / (farmed.reduce((s, m) => s + m.durationSec, 0) / 60) : null;
  const fmt = (key: PerfStat["key"], v: number) => (key === "goldMin" ? Math.round(v).toString() : v.toFixed(key === "visionMin" ? 2 : 1));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const dayName = (day: number) =>
    day === today.getTime()
      ? t("profile.today")
      : day === today.getTime() - 86_400_000
        ? t("profile.yesterday")
        : new Date(day).toLocaleDateString(i18n.language, { weekday: "long", day: "numeric", month: "long" });
  const page = shown.slice(0, shownRows);
  const pageAvgScore = mean(page.map((m) => scoreIn(account, m, tier)?.score).filter((s): s is number => s != null));
  // By day when newest first; one plain list when sorted by a number.
  const groups = filters.sort === "recent" ? dayGroups(page) : [{ day: 0, games: page, wins: played(page).filter((m) => m.win).length, losses: played(page).filter((m) => !m.win).length }];
  const champOptions = champLines(byQueue(matches, queue), 200);
  /** LP won or lost over a day, Solo/Duo and Flex apart: they are two ladders. */
  const dayLp = (g: { day: number; games: MatchRow[] }) =>
    ([["solo", 420], ["flex", 440]] as const).flatMap(([q, id]) => {
      const lp = lpOfDay(g.day, g.games, id);
      return lp === undefined ? [] : [{ q, lp }];
    });
  const filtered = filters.role !== "all" || filters.champ !== 0;
  // Trend and streak always read the games newest first, whatever the sort.
  const byDate = [...shown].sort((x, y) => y.gameEndTimestampMs - x.gameEndTimestampMs);
  const trend = rollingWinRate(byDate);
  const streak = currentStreak(byDate);

  return (
    <div className="flex flex-col gap-3" data-testid="profile-games">
      {recent.length > 0 && (
        <section className="iv-panel p-4 flex items-center gap-6 flex-wrap" aria-label={t("profile.perfTitle")} data-testid="profile-perf">
          <div className="flex items-center gap-3">
            {avgScore != null ? (
              <ScoreRing score={avgScore} size={60} help={t("profile.avgScoreHelp", { count: recentScores.length })} />
            ) : (
              <Ring value={recentWins} max={recent.length} label={`${pct(recentWins, recent.length)}%`} tone="var(--color-good)" size={60} />
            )}
            <div>
              <p className="text-[14px] font-semibold text-white">{t("profile.perfTitle")}</p>
              <p className="text-[12px] text-white/45">{t("profile.perfLast", { count: recent.length })}</p>
              <p className="text-[13px] iv-fig">
                <span className="text-good">{t("profile.winsShort", { n: recentWins })}</span>{" "}
                <span className="text-bad">{t("profile.lossesShort", { n: recent.length - recentWins })}</span>
                <span className="text-white/55"> · {pct(recentWins, recent.length)}%</span>
              </p>
              {avgScore != null && (
                <p className="text-[11px] text-white/45 iv-fig" data-testid="profile-peak-score">
                  {t("profile.peakScore", { n: nota(Math.max(...recentScores)) })}
                </p>
              )}
            </div>
          </div>
          <ul className="flex gap-5 flex-wrap">
            {perf.map((s) => {
              const target = targetOf(s.key);
              const diff = target != null ? s.avg - target : null;
              return (
                <li key={s.key} className="flex flex-col gap-1">
                  <p className="text-[11px] text-white/45">{t(`simpleHome.stats.${s.key}`)}</p>
                  <p className="text-[16px] iv-fig text-white">
                    {fmt(s.key, s.avg)}
                    {diff != null && (
                      <span className={`ml-1.5 text-[11px] ${diff >= 0 ? "text-good" : "text-bad"}`}>
                        {diff >= 0 ? "+" : "−"}
                        {fmt(s.key, Math.abs(diff))}
                      </span>
                    )}
                  </p>
                  <Sparkline values={s.series} />
                  {target != null && <p className="text-[10px] text-white/35 iv-fig">{t("simpleHome.target", { v: fmt(s.key, target) })}</p>}
                </li>
              );
            })}
          </ul>
          {tier && (
            <p className="ml-auto self-start text-[11px] text-white/45">
              {t(role ? "simpleHome.vsRankRole" : "simpleHome.vsRank", {
                rank: t(`simpleHome.tiers.${tier.toUpperCase()}`, { defaultValue: tier }),
                role: role ? t(`coach.roles.${role}`) : "",
              })}
            </p>
          )}
        </section>
      )}

      <div className="flex items-center gap-3 flex-wrap">
        <p className="text-[15px] font-semibold text-white">{t("profile.historyTitle")}</p>
        <p className="text-[12px] text-white/50 iv-fig">
          {t("profile.games", { count: shown.length })} ·{" "}
          <span className="text-good">{t("profile.winsShort", { n: wins })}</span>{" "}
          <span className="text-bad">{t("profile.lossesShort", { n: counted.length - wins })}</span> {pct(wins, counted.length)}% ·{" "}
          {t("profile.kdaValue", { n: kdaRatio(k, d, a).toFixed(2) })}
          {csMin != null && <> · {t("profile.csMin", { n: csMin.toFixed(1) })}</>}
          {pageAvgScore != null && <> · {t("profile.avgScore", { n: nota(pageAvgScore) })}</>}
        </p>
        <ol className="ml-auto flex gap-0.5" aria-hidden="true">
          {shown.slice(0, 15).map((m) => (
            <li key={m.matchId} className={`w-2 h-2 rounded-[2px] ${RESULT_BG[resultOf(m)]}`} />
          ))}
        </ol>
      </div>
      {(trend.length >= 2 || streak) && (
        <div className="iv-panel px-4 py-2.5 flex items-center gap-4" data-testid="profile-trend">
          {streak && (
            <p className={`flex items-center gap-1.5 text-[12px] font-semibold shrink-0 ${streak.win ? "text-good" : "text-bad"}`}>
              {streak.win ? <Flame className="w-4 h-4" aria-hidden="true" /> : <Snowflake className="w-4 h-4" aria-hidden="true" />}
              {t(streak.win ? "profile.streakWin" : "profile.streakLoss", { count: streak.count })}
            </p>
          )}
          {trend.length >= 2 && (
            <>
              <p className="text-[11px] text-white/45 shrink-0">{t("profile.trendTitle")}</p>
              <div className="flex-1 min-w-0">
                <SparkLine data={trend} width={600} height={32} color="var(--color-accent)" baseline={50} className="w-full" ariaLabel={t("profile.trendTitle")} />
              </div>
              <p className={`text-[13px] font-semibold iv-fig shrink-0 ${trend[trend.length - 1] >= 50 ? "text-good" : "text-bad"}`}>
                {Math.round(trend[trend.length - 1])}%
              </p>
            </>
          )}
        </div>
      )}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="iv-seg" role="group" aria-label={t("simpleHome.queueFilter")}>
          {QUEUE_FILTERS.map((q) => (
            <button key={q} type="button" aria-pressed={queue === q} className="iv-seg-key" onClick={() => onQueue(q)}>
              {t(`simpleHome.queues.${q}`)}
              <span className="ml-1 text-white/35 iv-fig">{byQueue(matches, q).length}</span>
            </button>
          ))}
        </div>
        <div className="iv-seg" role="group" aria-label={t("profile.filterRole")}>
          {ROLE_FILTERS.map((r) => (
            <button key={r} type="button" aria-pressed={filters.role === r} className="iv-seg-key" onClick={() => onFilters({ ...filters, role: r })}>
              {t(`profile.roles.${r}`)}
            </button>
          ))}
        </div>
        <select
          aria-label={t("profile.champFilter")}
          value={filters.champ}
          onChange={(e) => onFilters({ ...filters, champ: Number(e.target.value) })}
          className="bg-bg text-white text-[12px] px-2 py-1 rounded border border-border-subtle"
        >
          <option value={0}>{t("profile.champAll")}</option>
          {champOptions.map((c) => (
            <option key={c.championId} value={c.championId}>
              {champById(c.championId)?.name ?? c.championId} ({c.games})
            </option>
          ))}
        </select>
        <select
          aria-label={t("profile.sort")}
          value={filters.sort}
          onChange={(e) => onFilters({ ...filters, sort: e.target.value as GameFilters["sort"] })}
          className="ml-auto bg-bg text-white text-[12px] px-2 py-1 rounded border border-border-subtle"
        >
          {SORTS.map((s) => (
            <option key={s} value={s}>
              {t(`profile.sorts.${s}`)}
            </option>
          ))}
        </select>
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-white/55">{filtered ? t("profile.noFilterGames") : t("simpleHome.noQueueGames")}</p>
      ) : (
        groups.map((g) => (
          <section key={g.day} className="flex flex-col gap-1.5" aria-label={g.day ? dayName(g.day) : t(`profile.sorts.${filters.sort}`)}>
            {g.day > 0 && (
              <div className="flex items-center justify-between text-[12px] pt-1">
                <span className="font-semibold text-white/70 first-letter:uppercase">{dayName(g.day)}</span>
                <span className="text-white/45 iv-fig">
                  {t("profile.record", { wins: g.wins, losses: g.losses })}
                  {dayLp(g).map(({ q, lp }) => (
                    <span key={q} className="ml-2.5" data-testid={`day-lp-${q}`}>
                      {t(`profile.lpQueue.${q}`)} <LpChange value={lp} day />
                    </span>
                  ))}
                </span>
              </div>
            )}
            <ul className="flex flex-col gap-1.5">
              {g.games.map((m) => (
                <GameRow
                  key={m.matchId}
                  m={m}
                  account={account}
                  tier={tier}
                  patch={patch}
                  lpChange={lpByMatch && !isRemake(m) && (m.queueId === 420 || m.queueId === 440) ? lpByMatch.get(m.matchId) ?? null : undefined}
                  champById={champById}
                  champs={champs}
                  ago={ago}
                />
              ))}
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

/** One game: what the stored summary has, plus items, spells, runes, kill
 *  participation, damage, labels and our score when the details are kept. */
export function GameRow({ m, account, tier, patch, lpChange, champById, champs, ago, full: given }: {
  m: MatchRow;
  /** The game's details when the caller already has them (Buscar jugador). */
  full?: MatchFull | null;
  champs: ChampionDb["champions"];
  account: Account | null;
  tier: string | null;
  patch: string;
  /** null = ranked without a reliable figure; undefined = not ranked, or not our own game. */
  lpChange?: number | null;
  champById: (id: number) => Champ | undefined;
  ago: (ms: number) => string;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const full = given !== undefined ? given : account ? cachedMatch(account, m.matchId) : null;
  const me = (account && full?.participants.find((p) => p.puuid === account.puuid)) || null;
  const scores = full && me ? scoresOf(full, tier) : null;
  const mine = me ? scores?.get(me.puuid) : undefined;
  // The ring already says MVP.
  const tags = full && me && scores ? gameTags(full, me, scores).filter((x) => x !== "mvp") : [];
  const ch = champById(m.championId);
  const opp = m.opponentChampionId ? champById(m.opponentChampionId) : undefined;
  const ratio = kdaRatio(m.kills, m.deaths, m.assists);
  const result = resultOf(m);
  const tone = RESULT_TONE[result];
  const min = m.durationSec / 60;
  const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;
  const thousands = (n: number) => `${(n / 1000).toLocaleString(i18n.language, { maximumFractionDigits: 1 })}k`;
  return (
    <>
    <li
      className="relative grid grid-cols-[92px_minmax(0,1fr)_minmax(0,1fr)_150px_minmax(0,0.9fr)_56px_48px_16px] items-center gap-3 rounded-lg pl-4 pr-3 py-2 overflow-hidden"
      style={{ background: `linear-gradient(90deg, rgb(${tone} / 0.14), rgb(${tone} / 0) 50%), var(--surface-1)` }}
      data-testid="profile-game"
    >
      <span className={`absolute left-0 inset-y-0 w-[3px] ${RESULT_BG[result]}`} aria-hidden="true" />
      <span className="flex items-center gap-1">
        <span className="relative shrink-0">
          {ch ? <img src={ch.iconUrl} alt={ch.name} className="w-10 h-10 rounded-lg" /> : <span className="block w-10 h-10" />}
          {me?.champLevel != null && (
            <span className="absolute -left-1 -bottom-1 text-[9px] iv-fig px-1 rounded bg-black/80 text-white/80">{me.champLevel}</span>
          )}
        </span>
        {me && (
          <>
            <span className="flex flex-col gap-0.5">
              <SpellImg id={me.summoner1Id} patch={patch} size={18} />
              <SpellImg id={me.summoner2Id} patch={patch} size={18} />
            </span>
            <RuneImgs perks={me.perks} size={18} />
          </>
        )}
      </span>
      <div className="min-w-0">
        <p className="text-[13px] font-semibold text-white truncate">{queueName(t, m.queueId)}</p>
        <p className={`text-[11px] truncate ${RESULT_TEXT[result]}`}>
          {t(RESULT_KEY[result])} · {clock(m.durationSec)}
          {lpChange !== undefined && <LpChange value={lpChange} chip className="ml-1.5 px-1" />}
        </p>
        <p className="text-[11px] text-white/40 whitespace-nowrap">{ago(m.gameEndTimestampMs)}</p>
      </div>
      <div className="min-w-0">
        <p className="text-[14px] iv-fig text-white">
          {m.kills} <span className="text-white/35">/</span> <span className="text-bad">{m.deaths}</span> <span className="text-white/35">/</span>{" "}
          {m.assists}
        </p>
        <p className="text-[11px] text-white/45 iv-fig">
          {t("profile.kdaValue", { n: ratio.toFixed(2) })}
          {full && me && <> · {t("profile.kp", { n: Math.round(killShare(full, me) * 100) })}</>}
        </p>
      </div>
      <div className="min-w-0 flex flex-col gap-1">
        {me && <ItemSlots items={me.items ?? []} patch={patch} size={19} />}
        {tags.length > 0 && (
          <span className="flex gap-1 flex-wrap">
            {tags.map((tag) => (
              <span key={tag} className="text-[10px] font-semibold rounded-[3px] px-1 bg-accent/15 text-accent-soft whitespace-nowrap">
                {t(`profile.tag.${tag}`)}
              </span>
            ))}
          </span>
        )}
      </div>
      <div className="min-w-0">
        <p className="text-[13px] iv-fig text-white/85">
          {m.cs} <span className="text-[11px] text-white/45">{min > 0 ? t("coach.perMin", { n: (m.cs / min).toFixed(1) }) : ""}</span>
        </p>
        {me && <p className="text-[11px] text-white/45 iv-fig">{t("profile.damage", { n: thousands(me.totalDamageDealtToChampions ?? 0) })}</p>}
      </div>
      <span className="flex items-center gap-1.5 text-[11px] text-white/35">
        {opp && (
          <>
            {t("profile.vs")}
            <img src={opp.iconUrl} alt={opp.name} title={opp.name} className="w-7 h-7 rounded-md opacity-90" />
          </>
        )}
      </span>
      {/* Only our grade goes in a ring; the KDA is already in the row. */}
      {mine ? <ScoreRing score={mine.score} place={mine.place} size={40} /> : <span className="w-10" aria-hidden="true" />}
      {full && me ? (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-label={t(open ? "profile.hideGame" : "profile.showGame")}
          className="text-white/40 hover:text-white"
        >
          <ChevronDown className={`w-4 h-4 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
      ) : (
        <span />
      )}
    </li>
    {/* The whole game: both teams, as on the post-game page. */}
    {open && full && me && (
      <li data-testid="profile-game-detail">
        <Scoreboard match={full} me={me} champs={champs} patch={patch} scores={scores ?? new Map()} friends={NONE} rank={null} ranks={NO_RANKS} />
      </li>
    )}
    </>
  );
}

function ChampionsTab({ rows, total, champById, hours }: {
  rows: ChampRow[];
  total: MatchRow[];
  champById: (id: number) => Champ | undefined;
  hours: (sec: number) => string;
}) {
  const { t } = useTranslation();
  const counted = played(total);
  const wins = counted.filter((m) => m.win).length;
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
        {t("profile.games", { count: total.length })} · {t("profile.winRate", { n: pct(wins, counted.length) })} ·{" "}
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
