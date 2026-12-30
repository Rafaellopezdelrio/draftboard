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
  summaryOf,
  RiotNotFoundError,
  type ChampionMasteryDto,
  type MatchFull,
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
import { Search, User, Trophy, Star, Swords, ExternalLink, Flame, Snowflake } from "lucide-react";
import { Skeleton, SkeletonRow } from "./ui/Skeleton";
import { played, resultOf } from "../engine/remake";
import { currentStreak } from "../engine/profileStats";
import { NO_DIVISION } from "../data/rankStyle";
import { queueName } from "./ui/queueName";
import { GameRow } from "./ProfileView";
import type { MatchRow } from "../services/matchRepo";

/** Small square per game: blue won, red lost, grey remake. */
const RESULT_BG = { win: "bg-good", loss: "bg-bad", remake: "bg-white/25" } as const;

interface Props {
  db: ChampionDb;
  onClose: () => void;
}

/** One of the player's games: the same row Perfil shows, plus its details. */
interface RecentMatch {
  row: MatchRow;
  full: MatchFull;
}

interface ScoutData {
  riotId: string;
  tagLine: string;
  /** Server the profile data was read from. */
  server: Region;
  puuid: string;
  level: number | null;
  rank: LeagueEntryDto | null;
  /** The rank could not be read: not the same as having none. */
  rankUnread: boolean;
  /** Something of the player could not be read this time. */
  incomplete: boolean;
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
        let incomplete = false;
        const part = <T,>(fallback: T) => (e: unknown): T => {
          if (!(e instanceof RiotNotFoundError)) incomplete = true;
          return soft(fallback)(e);
        };
        const [summoner, masteries, matchIds] = await Promise.all([
          getSummonerByPuuid(cfg, account.puuid).catch(part(null)),
          getTopMasteries(cfg, account.puuid, 7).catch(part([])),
          getRecentMatchIds(cfg, account.puuid, 5).catch(part([])),
        ]);
        // Use puuid-based endpoint — Riot is phasing out the by-summoner one
        // and it returns empty for many regions/accounts now.
        const leagueEntries = await getLeagueEntriesByPuuid(
          cfg,
          account.puuid
        ).catch(part(null));
        return { region, cfg, summoner, masteries, matchIds, leagueEntries, incomplete };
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
          (r.leagueEntries?.length ?? 0) > 0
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
      let incomplete = found.incomplete;
      const soloq =
        leagueEntries?.find((e) => e.queueType === "RANKED_SOLO_5x5") ?? null;

      // The last games in full, so each row looks like Perfil's: grade,
      // items, spells, runes, opponent and the scoreboard when opened.
      const recents = await Promise.all(
        matchIds.slice(0, 5).map(async (id) => {
          try {
            const full = await getMatchFull(cfg, id);
            const s = summaryOf(full, account.puuid);
            if (!s) return null;
            const row: MatchRow = { ...s, visionScore: s.visionScore ?? null, goldEarned: s.goldEarned ?? null };
            return { row, full } satisfies RecentMatch;
          } catch {
            incomplete = true;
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
        rankUnread: leagueEntries === null,
        incomplete,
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

  const rows = data ? data.recentMatches.map((m) => m.row) : [];
  const streak = currentStreak(rows);
  const counted = played(rows);
  const recentWins = counted.filter((m) => m.win).length;
  const tierName = (tier: string) => t(`simpleHome.tiers.${tier.toUpperCase()}`, { defaultValue: tier });
  const ago = (endMs: number) => {
    const min = Math.max(1, Math.round((Date.now() - endMs) / 60_000));
    if (min < 60) return t("simpleHome.agoMin", { n: min });
    if (min < 60 * 24) return t("simpleHome.agoHours", { n: Math.round(min / 60) });
    const days = Math.round(min / (60 * 24));
    return days === 1 ? t("profile.agoYesterday") : t("simpleHome.agoDays", { count: days });
  };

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
              {data.incomplete && (
                <p className="text-[13px] text-meh" role="status" data-testid="lookup-incomplete">{t("savedData.incomplete")}</p>
              )}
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
                        <p className="flex items-center gap-2 mt-1.5 flex-wrap text-sm" data-testid="lookup-rank">
                          <span className="font-semibold text-white">
                            {data.rank
                              ? `${NO_DIVISION.has(data.rank.tier.toUpperCase()) ? tierName(data.rank.tier) : `${tierName(data.rank.tier)} ${data.rank.rank}`} · ${t("summonerLookup.lp", { n: data.rank.leaguePoints })}`
                              : t(data.rankUnread ? "savedData.rankUnread" : "summonerLookup.unranked")}
                          </span>
                          {data.level !== null && (
                            <span className="text-white/50">· {t("summonerLookup.level", { n: data.level })}</span>
                          )}
                          {streak && streak.count >= 2 && (
                            <span className={`inline-flex items-center gap-1 ${streak.win ? "text-good" : "text-bad"}`}>
                              · {streak.win ? <Flame className="w-3.5 h-3.5" /> : <Snowflake className="w-3.5 h-3.5" />}
                              {t(streak.win ? "profile.streakWin" : "profile.streakLoss", { count: streak.count })}
                            </span>
                          )}
                        </p>
                        {data.rank && (
                          // Ranked season in one line instead of four boxes.
                          <p className="mt-1 text-[13px] text-white/70 iv-fig" data-testid="lookup-season">
                            {queueName(t, 420)} ·{" "}
                            <span className="text-good">{t("profile.winsShort", { n: data.rank.wins })}</span>{" "}
                            <span className="text-bad">{t("profile.lossesShort", { n: data.rank.losses })}</span> ·{" "}
                            {t("summonerLookup.winsPct", {
                              n: Math.round((data.rank.wins / Math.max(1, data.rank.wins + data.rank.losses)) * 100),
                            })}
                          </p>
                        )}
                      </div>
                      <div className="shrink-0">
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

              {/* Top masteries: name, mastery level and points in words. */}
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
                          title={`${c.name} · ${t("summonerLookup.mastery", { n: m.championLevel })} · ${t("summonerLookup.points", { n: Math.round(m.championPoints / 1000) })}`}
                        >
                          <img src={c.iconUrl} alt={c.name} className="w-11 h-11 rounded ring-1 ring-border-subtle" />
                          <p className="text-[11px] text-white/75 mt-1 truncate max-w-full">{c.name}</p>
                          <p className="text-[10px] text-white/45 iv-fig">
                            {t("summonerLookup.mastery", { n: m.championLevel })} ·{" "}
                            {t("summonerLookup.points", { n: Math.round(m.championPoints / 1000) })}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </Panel>
              )}

              {/* Last games: Perfil's rows, with the run of results on top. */}
              {data.recentMatches.length > 0 && (
                <Panel padding="sm">
                  <div className="flex items-center justify-between gap-3 mb-2">
                    <PanelHeader icon={<Swords className="w-3 h-3" />} title={t("summonerLookup.recentMatches")} />
                    <span className="flex items-center gap-2 text-[12px] text-white/60" data-testid="lookup-form">
                      <ul className="flex gap-1" aria-hidden="true">
                        {rows.map((m) => (
                          <li key={m.matchId} className={`w-2.5 h-2.5 rounded-[2px] ${RESULT_BG[resultOf(m)]}`} />
                        ))}
                      </ul>
                      {counted.length > 0 && t("summonerLookup.wonOf", { won: recentWins, count: counted.length })}
                    </span>
                  </div>
                  <ul className="flex flex-col gap-1.5">
                    {data.recentMatches.map((m) => (
                      <GameRow
                        key={m.row.matchId}
                        m={m.row}
                        full={m.full}
                        account={{ region: data.server, puuid: data.puuid }}
                        tier={data.rank?.tier ?? null}
                        patch={db.patch}
                        champById={(id) => db.champions[String(id)]}
                        champs={db.champions}
                        ago={ago}
                      />
                    ))}
                  </ul>
                </Panel>
              )}

              {/* Empty state for unranked + no matches */}
              {!data.incomplete && !data.rank && data.masteries.length === 0 && data.recentMatches.length === 0 && (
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
