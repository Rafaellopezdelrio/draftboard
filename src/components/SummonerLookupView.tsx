// Public summoner lookup. Search any Riot ID (Name#TAG) and see their profile.

import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  getAccountByRiotId,

  getSummonerByPuuid,
  getLeagueEntriesByPuuid,
  getTopMasteries,
  getRecentMatchIds,
  getMatchFull,
  getRiotProxyUrl,
  RiotNotFoundError,
  type ChampionMasteryDto,
  type LeagueEntryDto,
  type Region,
} from "../services/riotApi";
import { splitRiotId } from "../services/riotId";
import { settingsOrDefault } from "../services/accountResolve";
import type { ChampionDb } from "../types/champion";
import { useEscape } from "../hooks/useKeyboardShortcuts";
import { useFocusTrap } from "../hooks/useFocusTrap";
import { useRef } from "react";

const SUMMONER_TITLE_ID = "summoner-lookup-title";
import { Panel, PanelHeader } from "./ui/Panel";
import { RankBadge } from "./ui/RankBadge";
import { StatCard } from "./ui/StatCard";
import { Search, User, Trophy, Star, Swords, Copy, Check, ExternalLink, TrendingUp, Flame } from "lucide-react";
import { Skeleton, SkeletonRow } from "./ui/Skeleton";
import { SparkLine } from "./ui/SparkLine";
import { isRemake } from "../engine/remake";

/** Remakes count as neither win nor loss (shown grey). */
const remade = (m: { duration: number }) => isRemake({ durationSec: m.duration });

interface Props {
  db: ChampionDb;
  onClose: () => void;
}

interface RecentMatch {
  championId: number;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
  duration: number;
  queueId: number;
}

interface ScoutData {
  riotId: string;
  tagLine: string;
  /** Server the profile data was read from. */
  server: Region;
  puuid: string;
  level: number | null;
  rank: LeagueEntryDto | null;
  masteries: ChampionMasteryDto[];
  recentMatches: RecentMatch[];
}

/** Riot rank tier → CDragon mini-regalia emblem. Returns null for
 *  unranked/unknown so caller can show RankBadge text fallback. */
function rankEmblem(tier: string | undefined): string | null {
  if (!tier) return null;
  const t = tier.toLowerCase();
  const valid = [
    "iron", "bronze", "silver", "gold", "platinum", "emerald",
    "diamond", "master", "grandmaster", "challenger",
  ];
  if (!valid.includes(t)) return null;
  return `https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-emblem/emblem-${t}.png`;
}

/** KDA color thresholds: ≥5 elite, 3-5 good, 2-3 ok, <2 bad. */
function kdaColor(k: number, d: number, a: number): string {
  const kda = d === 0 ? k + a : (k + a) / d;
  if (kda >= 5) return "text-accent";
  if (kda >= 3) return "text-good";
  if (kda >= 2) return "text-white/75";
  return "text-bad";
}

const REGIONS: Array<{ value: string; label: string; region: Region }> = [
  { value: "EUW", label: "EUW", region: "euw1" },
  { value: "EUNE", label: "EUNE", region: "eun1" },
  { value: "NA1", label: "NA", region: "na1" },
  { value: "KR", label: "KR", region: "kr" },
  { value: "BR1", label: "BR", region: "br1" },
  { value: "LAN", label: "LAN", region: "la1" },
  { value: "LAS", label: "LAS", region: "la2" },
  { value: "OCE", label: "OCE", region: "oc1" },
  { value: "TR", label: "TR", region: "tr1" },
  { value: "RU", label: "RU", region: "ru" },
  { value: "JP1", label: "JP", region: "jp1" },
];

/**
 * Server a Riot ID tag points at, when it is a default region tag ("KR",
 * "KR1", "euw"...). Custom tags ("004", "Pepe") say nothing about the server
 * → null. Riot's default tags may add a "1" (NA1, KR1, EUW1), so accept both.
 * Exported for unit tests.
 */
export function serverFromTag(tag: string): Region | null {
  const up = tag.trim().toUpperCase();
  return REGIONS.find((r) => up === r.label || up === `${r.label}1`)?.region ?? null;
}

function serverLabel(region: Region): string {
  return REGIONS.find((r) => r.region === region)?.label ?? region.toUpperCase();
}

export function SummonerLookupView({ db, onClose }: Props) {
  useEscape(onClose);
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [tag, setTag] = useState("EUW");
  // "auto" = server guessed from the tag, else the user's own server.
  const [server, setServer] = useState<Region | "auto">("auto");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [data, setData] = useState<ScoutData | null>(null);

  async function search() {
    setErr(null);
    setLoading(true);
    setData(null);
    try {
      // Proxy mode: the Cloudflare Worker injects the Riot API key
      // server-side, so the user doesn't need to paste one locally.
      // Direct mode: the user MUST set their own dev key in Settings.
      // We accept either path — only reject if BOTH are missing.
      // No saved settings (clean install): use the LoL client's region.
      const ownCfg = await settingsOrDefault();
      const usingProxy = !!getRiotProxyUrl();
      if (!usingProxy && !ownCfg.apiKey) {
        throw new Error(t("summonerLookup.needApiKey"));
      }
      // A full Riot ID typed into the name box ("Name#TAG") wins over the tag
      // box — otherwise we'd look up "Name#TAG#EUW" and get a 404.
      const hash = name.indexOf("#");
      const { gameName, tagLine } = splitRiotId(name, tag);
      if (hash >= 0) {
        setName(gameName);
        setTag(tagLine);
      }
      const account = await getAccountByRiotId(ownCfg, gameName, tagLine);
      // Accounts resolve globally, but level / rank / masteries / matches live
      // on ONE server. Query the player's server, not the user's own: asking
      // the wrong one answers "nothing", which looked like an Unranked profile.
      // Remember a real failure (server down, rate limit, no connection) so it
      // isn't reported as "this player isn't on that server".
      let failure: unknown = null;
      const soft = <T,>(fallback: T) => (e: unknown): T => {
        if (!(e instanceof RiotNotFoundError) && !failure) failure = e;
        return fallback;
      };
      const readServer = async (region: Region) => {
        const cfg = { ...ownCfg, region };
        const [summoner, masteries, matchIds] = await Promise.all([
          getSummonerByPuuid(cfg, account.puuid).catch(soft(null)),
          getTopMasteries(cfg, account.puuid, 7).catch(soft([])),
          getRecentMatchIds(cfg, account.puuid, 5).catch(soft([])),
        ]);
        // Use puuid-based endpoint — Riot is phasing out the by-summoner one
        // and it returns empty for many regions/accounts now.
        const leagueEntries = await getLeagueEntriesByPuuid(
          cfg,
          account.puuid
        ).catch(soft([]));
        return { region, cfg, summoner, masteries, matchIds, leagueEntries };
      };
      // Auto mode tries the server the tag names, then the user's own: region
      // tags are often vanity ("#KR1" on an EUW account).
      const tagServer = serverFromTag(tagLine);
      const candidates: Region[] =
        server !== "auto"
          ? [server]
          : tagServer && tagServer !== ownCfg.region
            ? [tagServer, ownCfg.region]
            : [ownCfg.region];
      let found: Awaited<ReturnType<typeof readServer>> | null = null;
      for (let i = 0; i < candidates.length && !found; i++) {
        const r = await readServer(candidates[i]);
        // Match ids are shared by a whole cluster (europe = EUW + EUNE + ...)
        // and start with the real server ("EUN1_123"). No summoner here but
        // games in the cluster → read that server next instead.
        const platform = r.matchIds[0]?.split("_")[0].toLowerCase();
        const matchServer = REGIONS.find((x) => x.region === platform)?.region;
        if (server === "auto" && !r.summoner && matchServer && !candidates.includes(matchServer)) {
          candidates.splice(i + 1, 0, matchServer);
          continue;
        }
        if (
          r.summoner ||
          r.masteries.length > 0 ||
          r.matchIds.length > 0 ||
          r.leagueEntries.length > 0
        ) {
          found = r;
        }
      }
      // Nothing at all came back: the player is not on that server. Say so
      // instead of painting an empty "Unranked" profile.
      if (!found) {
        if (failure) throw failure;
        throw new Error(
          t("summonerLookup.notOnServer", { server: serverLabel(candidates[0]) })
        );
      }
      const { region, cfg, summoner, masteries, matchIds, leagueEntries } = found;
      const soloq =
        leagueEntries.find((e) => e.queueType === "RANKED_SOLO_5x5") ?? null;

      // Fetch a few recent matches summary. We pull richer per-game
      // detail (CS, separate K/D/A, queueId) so the UI can show form
      // streak, color-code KDA per row, and label queue type.
      const recents = await Promise.all(
        matchIds.slice(0, 7).map(async (id) => {
          try {
            const full = await getMatchFull(cfg, id);
            const me = full.participants.find((p) => p.puuid === account.puuid);
            if (!me) return null;
            return {
              championId: me.championId,
              win: me.win,
              kills: me.kills,
              deaths: me.deaths,
              assists: me.assists,
              cs: me.cs,
              duration: full.durationSec,
              queueId: full.queueId,
            } satisfies RecentMatch;
          } catch {
            return null;
          }
        })
      );

      setData({
        riotId: account.gameName,
        tagLine: account.tagLine,
        server: region,
        puuid: account.puuid,
        level: summoner?.summonerLevel ?? null,
        rank: soloq,
        masteries,
        recentMatches: recents.filter(Boolean) as ScoutData["recentMatches"],
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(dialogRef, true);

  // Derived stats — computed only when we have data. Avg KDA across the
  // visible matches gives the user an instant "form" snapshot, plus a
  // streak count + a recent winrate value the sparkline can plot.
  const matchStats = data
    ? (() => {
        const ms = data.recentMatches.filter((m) => !remade(m));
        if (ms.length === 0) {
          return { recentWR: 0, avgKda: 0, streakKind: null as "W" | "L" | null, streakLen: 0, csPerMin: 0 };
        }
        const wins = ms.filter((m) => m.win).length;
        const recentWR = (wins / ms.length) * 100;
        const totalK = ms.reduce((s, m) => s + m.kills, 0);
        const totalD = ms.reduce((s, m) => s + m.deaths, 0);
        const totalA = ms.reduce((s, m) => s + m.assists, 0);
        const avgKda = totalD === 0 ? totalK + totalA : (totalK + totalA) / totalD;
        // Streak: walk newest → older while win bool stays consistent.
        const first = ms[0]?.win;
        let streakLen = 0;
        for (const m of ms) {
          if (m.win !== first) break;
          streakLen++;
        }
        const totalCs = ms.reduce((s, m) => s + (m.cs ?? 0), 0);
        const totalMin = ms.reduce((s, m) => s + m.duration / 60, 0);
        const csPerMin = totalMin > 0 ? totalCs / totalMin : 0;
        return {
          recentWR,
          avgKda,
          streakKind: (first ? "W" : "L") as "W" | "L",
          streakLen,
          csPerMin,
        };
      })()
    : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={SUMMONER_TITLE_ID}
      className="fixed inset-0 z-40 iv-page flex items-start justify-center p-4 pt-6"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        className="animate-fade-in iv-panel w-[1040px] max-w-full max-h-[calc(100vh-40px)] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 pt-5 pb-3 border-b border-border-subtle">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <User className="w-4 h-4 text-accent" />
              <h2 id={SUMMONER_TITLE_ID} className="text-[22px] font-semibold text-white tracking-tight">
                {t("summonerLookup.title")}
              </h2>
            </div>
            <span className="text-[10px] uppercase tracking-widest text-white/30">
              {t("summonerLookup.subtitle")}
            </span>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (name && tag && !loading) search();
            }}
            className="flex gap-2"
          >
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-white/40" />
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("summonerLookup.namePlaceholder")}
                className="w-full bg-bg-elev/60 pl-8 pr-3 py-2 text-sm rounded-md ring-1 ring-border-subtle focus:ring-accent text-white outline-none transition"
                autoFocus
              />
            </div>
            <span className="self-center text-white/40 font-medium">#</span>
            {/* Free-text tag input — Riot IDs allow ANY alphanumeric
              * tag the player customised (e.g. "004", "1337", "Pepe",
              * "EUW"). A datalist seeds common region tags as
              * autocomplete suggestions without locking the user out
              * of custom tags. Previous dropdown blocked search for
              * anyone with a personalised tag. */}
            <div className="relative">
              <input
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                placeholder="EUW"
                list="riot-tag-suggestions"
                maxLength={5}
                className="w-24 bg-bg-elev/60 px-3 py-2 text-sm rounded-md ring-1 ring-border-subtle focus:ring-accent text-white outline-none transition uppercase"
                title={t("summonerLookup.tagTitle")}
              />
              <datalist id="riot-tag-suggestions">
                {REGIONS.map((r) => (
                  <option key={r.value} value={r.label} />
                ))}
              </datalist>
            </div>
            {/* Server picker: a custom tag does not reveal the player's
              * server, so let the user name it. */}
            <select
              value={server}
              onChange={(e) => setServer(e.target.value as Region | "auto")}
              aria-label={t("summonerLookup.serverTitle")}
              title={t("summonerLookup.serverTitle")}
              className="bg-bg-elev/60 px-2 py-2 text-sm rounded-md ring-1 ring-border-subtle focus:ring-accent text-white outline-none transition"
            >
              <option value="auto">{t("summonerLookup.serverAuto")}</option>
              {REGIONS.map((r) => (
                <option key={r.region} value={r.region}>
                  {r.label}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={loading || !name || !tag}
              className="px-5 py-2 bg-accent text-white font-medium rounded-md text-sm disabled:opacity-50 hover:bg-accent-deep transition"
            >
              {loading ? "..." : t("summonerLookup.search")}
            </button>
          </form>
          {err && (
            <p className="text-xs text-bad mt-2 bg-bad/10 border border-bad/30 rounded px-2 py-1">
              ⚠ {err}
            </p>
          )}
        </div>

        {/* Result */}
        <div className="overflow-y-auto p-4 space-y-3">
          {!data && !loading && !err && (
            <div className="text-center py-12">
              <User className="w-12 h-12 mx-auto text-white/20 mb-3" />
              <p className="text-sm text-white/60">
                {t("summonerLookup.emptyPrompt")}
              </p>
              <p className="text-xs text-white/40 mt-1">
                {getRiotProxyUrl() ? t("summonerLookup.emptyHintProxy") : t("summonerLookup.emptyHint")}
              </p>
            </div>
          )}

          {loading && (
            // Layout-stable skeleton: header avatar + 2 lines + 3 stat
            // cards + 4 mastery rows. Mirrors the real `data` block
            // below so the screen doesn't jump when results arrive.
            <div className="space-y-3" aria-busy="true" aria-live="polite">
              <Panel padding="sm">
                <div className="flex items-center gap-3">
                  <Skeleton className="w-14 h-14 rounded-full" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-40" />
                    <Skeleton className="h-3 w-24" />
                  </div>
                </div>
              </Panel>
              <div className="grid grid-cols-3 gap-2">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
              </div>
              <Panel padding="sm">
                <Skeleton className="h-3 w-32 mb-2" />
                <div className="space-y-2">
                  <SkeletonRow />
                  <SkeletonRow />
                  <SkeletonRow />
                  <SkeletonRow />
                </div>
              </Panel>
            </div>
          )}

          {data && (
            <>
              {/* HERO PROFILE — splash backdrop from the player's most-mastered
                * champion, rank emblem prominent, level + Riot ID, action
                * buttons (copy puuid, op.gg external). The visual identity
                * of the lookup view. */}
              {(() => {
                const heroChamp =
                  data.masteries[0] && db.champions[String(data.masteries[0].championId)];
                const emblem = rankEmblem(data.rank?.tier);
                return (
                  <div
                    className="relative rounded-lg overflow-hidden border border-border-strong"
                    style={{
                      backgroundImage: heroChamp
                        ? `linear-gradient(180deg, rgba(11,14,20,0.55) 0%, rgba(11,14,20,0.92) 70%, rgba(11,14,20,0.98) 100%), url(${heroChamp.splashUrl})`
                        : undefined,
                      backgroundSize: "cover",
                      backgroundPosition: "center 25%",
                    }}
                  >
                    <div className="p-4 flex items-start gap-4">
                      {/* Rank emblem if ranked, otherwise a User avatar */}
                      <div className="shrink-0 relative">
                        {emblem ? (
                          <img
                            src={emblem}
                            alt={data.rank?.tier ?? ""}
                            className="rank-emblem w-20 h-20"
                            onError={(e) => ((e.currentTarget as HTMLImageElement).style.display = "none")}
                          />
                        ) : (
                          <div className="w-20 h-20 rounded-full bg-bg-card ring-2 ring-accent/40 flex items-center justify-center">
                            <User className="w-9 h-9 text-accent" />
                          </div>
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-2xl font-bold text-white leading-tight">
                          {data.riotId}
                          <span className="text-white/45 font-normal text-lg ml-1">
                            #{data.tagLine}
                          </span>
                        </p>
                        <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                          {data.rank ? (
                            <RankBadge
                              tier={data.rank.tier}
                              division={data.rank.rank}
                              lp={data.rank.leaguePoints}
                            />
                          ) : (
                            <span className="text-xs uppercase tracking-widest text-white/45 bg-bg-card/60 px-2 py-0.5 rounded">
                              {t("summonerLookup.unranked")}
                            </span>
                          )}
                          {data.level !== null && (
                            <span className="text-[10px] uppercase tracking-widest text-white/55 bg-bg-card/40 px-2 py-0.5 rounded">
                              Lvl {data.level}
                            </span>
                          )}
                          {/* Streak chip — flame if winning, frozen if losing */}
                          {matchStats && matchStats.streakLen >= 2 && (
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] uppercase tracking-widest px-2 py-0.5 rounded font-semibold ${
                                matchStats.streakKind === "W"
                                  ? "bg-orange-400/20 text-orange-300 ring-1 ring-orange-300/40"
                                  : "bg-blue-400/20 text-blue-300 ring-1 ring-blue-300/40"
                              }`}
                              title={matchStats.streakKind === "W" ? t("summonerLookup.winStreak") : t("summonerLookup.lossStreak")}
                            >
                              <Flame className="w-3 h-3" />
                              {matchStats.streakLen}{matchStats.streakKind}
                            </span>
                          )}
                        </div>
                      </div>
                      {/* Action buttons — copy puuid, external op.gg */}
                      <div className="shrink-0 flex flex-col gap-1.5">
                        <CopyPuuidButton puuid={data.puuid} />
                        <a
                          href={(() => {
                            // op.gg URL needs the SERVER region (euw, na,
                            // kr...), not the Riot tag. Use the server the
                            // profile was actually read from, so the link
                            // and the data never disagree. Labels are
                            // op.gg's slugs.
                            const region = serverLabel(data.server).toLowerCase();
                            return `https://www.op.gg/summoners/${region}/${encodeURIComponent(data.riotId)}-${data.tagLine}`;
                          })()}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider px-2 py-1 rounded ring-1 ring-border-subtle bg-bg-card/60 text-white/65 hover:text-accent hover:ring-accent/50 transition"
                          title={t("summonerLookup.openOpgg")}
                        >
                          <ExternalLink className="w-3 h-3" />
                          op.gg
                        </a>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* SEASON STATS — ranked W/L/WR with mint accent. Always
                * rendered when ranked data exists; CountUp on stats. */}
              {data.rank && (
                <div className="grid grid-cols-4 gap-2">
                  <StatCard value={data.rank.wins} label={t("summonerLookup.wins")} color="good" />
                  <StatCard value={data.rank.losses} label={t("summonerLookup.losses")} color="bad" />
                  <StatCard
                    value={
                      (data.rank.wins / Math.max(1, data.rank.wins + data.rank.losses)) * 100
                    }
                    label={t("summonerLookup.winrate")}
                    color={
                      data.rank.wins / (data.rank.wins + data.rank.losses) >= 0.55
                        ? "good"
                        : "default"
                    }
                  />
                  <StatCard
                    value={data.rank.wins + data.rank.losses}
                    label={t("summonerLookup.total")}
                  />
                </div>
              )}

              {/* RECENT FORM — strip of W/L pills + avg KDA + sparkline */}
              {data.recentMatches.length > 0 && matchStats && (
                <Panel padding="sm">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-[10px] uppercase tracking-widest text-accent font-semibold flex items-center gap-1.5">
                      <TrendingUp className="w-3 h-3" />
                      {t("summonerLookup.recentForm")} · {data.recentMatches.length}g
                    </p>
                    <p className="text-[10px] text-white/55 tabular-nums">
                      <span className={matchStats.recentWR >= 55 ? "text-good" : matchStats.recentWR >= 45 ? "text-white/70" : "text-bad"}>
                        {matchStats.recentWR.toFixed(0)}% WR
                      </span>
                      <span className="text-white/30 mx-1.5">·</span>
                      <span className={kdaColor(matchStats.avgKda * 1, 0, 0)}>
                        {matchStats.avgKda.toFixed(2)} KDA
                      </span>
                      <span className="text-white/30 mx-1.5">·</span>
                      <span className="text-white/55">
                        {matchStats.csPerMin.toFixed(1)} CS/min
                      </span>
                    </p>
                  </div>
                  {/* W/L pill strip — newest left */}
                  <div className="flex items-center gap-1 mb-2">
                    {data.recentMatches.map((m, i) => (
                      <span
                        key={i}
                        className={`flex-1 text-center text-[10px] font-bold uppercase tracking-widest py-1 rounded ${
                          remade(m) ? "bg-white/10 text-white/55 ring-1 ring-white/20" : m.win ? "bg-good/20 text-good ring-1 ring-good/40" : "bg-bad/20 text-bad ring-1 ring-bad/40"
                        }`}
                        title={`${remade(m) ? t("coach.remake") : m.win ? t("summonerLookup.win") : t("summonerLookup.loss")} · ${m.kills}/${m.deaths}/${m.assists}`}
                      >
                        {remade(m) ? t("coach.remakeShort") : m.win ? "W" : "L"}
                      </span>
                    ))}
                  </div>
                  {/* Mini KDA sparkline if 3+ matches */}
                  {data.recentMatches.length >= 3 && (
                    <SparkLine
                      data={data.recentMatches
                        .slice()
                        .reverse()
                        .map((m) => (m.deaths === 0 ? m.kills + m.assists : (m.kills + m.assists) / m.deaths))}
                      width={680}
                      height={20}
                      color="var(--color-accent)"
                    />
                  )}
                </Panel>
              )}

              {/* Top masteries — same grid but mint highlights */}
              {data.masteries.length > 0 && (
                <Panel padding="sm">
                  <PanelHeader
                    icon={<Star className="w-3 h-3" />}
                    title={t("summonerLookup.topMasteries")}
                  />
                  <div className="grid grid-cols-7 gap-1.5">
                    {data.masteries.slice(0, 7).map((m) => {
                      const c = db.champions[String(m.championId)];
                      if (!c) return null;
                      return (
                        <div
                          key={m.championId}
                          className="flex flex-col items-center"
                          title={`${c.name} · M${m.championLevel} · ${Math.round(m.championPoints / 1000)}k pts`}
                        >
                          <div className="relative">
                            <img
                              src={c.iconUrl}
                              alt={c.name}
                              className="w-11 h-11 rounded ring-1 ring-border-subtle"
                            />
                            <span
                              className={`absolute -top-1.5 -right-1.5 text-[9px] font-bold px-1 rounded ring-1 ${
                                m.championLevel >= 10
                                  ? "bg-accent text-white ring-accent"
                                  : m.championLevel >= 7
                                    ? "bg-accent/30 text-accent ring-accent/40"
                                    : "bg-bg-elev text-white/55 ring-border-subtle"
                              }`}
                            >
                              M{m.championLevel}
                            </span>
                          </div>
                          <p className="text-[9px] text-white/55 mt-1 tabular-nums">
                            {Math.round(m.championPoints / 1000)}k
                          </p>
                          <p className="text-[9px] text-white/40 truncate max-w-full">
                            {c.name}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </Panel>
              )}

              {/* Recent matches — richer per-row layout */}
              {data.recentMatches.length > 0 && (
                <Panel padding="sm">
                  <PanelHeader
                    icon={<Swords className="w-3 h-3" />}
                    title={t("summonerLookup.recentMatches")}
                  />
                  <div className="space-y-1">
                    {data.recentMatches.map((m, i) => {
                      const c = db.champions[String(m.championId)];
                      const kdaC = kdaColor(m.kills, m.deaths, m.assists);
                      const csm = m.duration > 0 ? (m.cs / (m.duration / 60)).toFixed(1) : "—";
                      const kdaVal = m.deaths === 0
                        ? m.kills + m.assists
                        : ((m.kills + m.assists) / m.deaths);
                      return (
                        <div
                          key={i}
                          className={`flex items-center gap-2.5 p-2 rounded ring-1 ${
                            remade(m)
                              ? "ring-white/15 bg-white/[0.03]"
                              : m.win
                                ? "ring-good/30 bg-good/5"
                                : "ring-bad/30 bg-bad/5"
                          }`}
                        >
                          <div className={`w-1 h-10 rounded-full ${remade(m) ? "bg-white/30" : m.win ? "bg-good" : "bg-bad"}`} />
                          {c && (
                            <img
                              src={c.iconUrl}
                              alt={c.name}
                              className="w-9 h-9 rounded ring-1 ring-border-subtle"
                            />
                          )}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-baseline gap-2">
                              <p className="text-sm text-white font-medium truncate">
                                {c?.name ?? `#${m.championId}`}
                              </p>
                              <span className="text-[9px] uppercase tracking-widest text-white/35">
                                {Math.round(m.duration / 60)}min
                              </span>
                            </div>
                            <div className="flex items-baseline gap-2 text-[11px]">
                              <span className={`tabular-nums font-medium ${kdaC}`}>
                                {m.kills}/{m.deaths}/{m.assists}
                              </span>
                              <span className="text-white/35 tabular-nums">
                                {kdaVal.toFixed(2)} KDA
                              </span>
                              <span className="text-white/35 tabular-nums">
                                {csm} CS/min
                              </span>
                            </div>
                          </div>
                          <span
                            className={`text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded ${
                              remade(m) ? "bg-white/10 text-white/55 ring-1 ring-white/20" : m.win ? "bg-good/20 text-good ring-1 ring-good/40" : "bg-bad/20 text-bad ring-1 ring-bad/40"
                            }`}
                          >
                            {remade(m) ? t("coach.remake") : m.win ? t("summonerLookup.win") : t("summonerLookup.loss")}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </Panel>
              )}

              {/* Empty state for unranked + no matches */}
              {!data.rank && data.masteries.length === 0 && data.recentMatches.length === 0 && (
                <p className="text-center text-white/40 text-sm py-4">
                  {t("summonerLookup.noPublicData")}
                </p>
              )}
              <p className="text-center text-white/30 text-[10px] mt-2">
                <Trophy className="w-3 h-3 inline mr-1" />
                {t("summonerLookup.dataSource")}
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Copy-to-clipboard button for the player's PUUID. Useful when the user
 * wants to feed the ID into another tool (Porofessor, league of graphs,
 * Riot dev portal). Visual feedback flips to "Copiado!" for 1.5s after
 * click before reverting.
 */
function CopyPuuidButton({ puuid }: { puuid: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const handle = async () => {
    try {
      await navigator.clipboard.writeText(puuid);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard refused — silent */
    }
  };
  return (
    <button
      onClick={handle}
      className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider px-2 py-1 rounded ring-1 ring-border-subtle bg-bg-card/60 text-white/65 hover:text-accent hover:ring-accent/50 transition"
      title={t("summonerLookup.copyPuuid")}
    >
      {copied ? (
        <>
          <Check className="w-3 h-3" />
          OK
        </>
      ) : (
        <>
          <Copy className="w-3 h-3" />
          PUUID
        </>
      )}
    </button>
  );
}
