// Post-game pieces around the coach: the match header (splash, rank, spells
// and runes, score and place, LP, key numbers), the full scoreboard, who
// killed who, every player's gold/XP/CS over the game, the fights one by one,
// the build and runes, and every end-of-game number. All from match-v5 and
// its timeline, always from the player's side.

import { useId, useReducer, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Castle } from "lucide-react";
import type { MatchFull, MatchParticipant, MatchTimeline, TimelineEvent } from "../../services/riotApi";
import type { ChampionDb } from "../../types/champion";
import { queueLabel } from "../../data/queueNames";
import { NO_DIVISION, TIER_COLOR, rankEmblemUrl } from "../../data/rankStyle";
import { clockMs, groupFights, killEvents } from "../../engine/postGame";
import {
  byLane,
  damageShare,
  killMatrix,
  killShare,
  monsterEvents,
  playerSeries,
  seriesWithData,
  runeStyleIconUrl,
  runesOf,
  type MonsterKind,
  type PlayerScore,
  type SeriesMetric,
} from "../../engine/matchDetail";
import { SUMMONER_SPELL_META } from "../../services/opggBuilds";
import { getPerkName, subscribeToPerkIcons } from "../../services/perkIcons";
import { PerkIcon, summonerSpellName } from "../build/icons";
import { ScoreRing } from "../ui/ScoreRing";
import { isRemake } from "../../engine/remake";
import { RESULT_KEY, RESULT_TEXT, RESULT_TONE } from "../ui/gameResult";

type Champs = ChampionDb["champions"];
export interface HeroRank {
  tier: string;
  division: string;
  lp: number;
}

const n = (v: number | undefined) => v ?? 0;
const kilo = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v)));
const signed = (v: number) => `${v >= 0 ? "+" : "−"}${kilo(Math.abs(v))}`;
const ratio = (p: MatchParticipant) => (n(p.kills) + n(p.assists)) / Math.max(1, n(p.deaths));
const champOf = (champs: Champs, id: number) => champs[String(id)];
const nameOf = (p: MatchParticipant, champs: Champs) => p.riotId?.split("#")[0] || champOf(champs, p.championId)?.name || `#${p.championId}`;
const MH = "https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-match-history/global/default";

function ago(t: TFunction, endMs: number): string {
  const min = Math.max(1, Math.round((Date.now() - endMs) / 60_000));
  if (min < 60) return t("simpleHome.agoMin", { n: min });
  if (min < 60 * 24) return t("simpleHome.agoHours", { n: Math.round(min / 60) });
  return t("simpleHome.agoDays", { count: Math.round(min / (60 * 24)) });
}

export function rankLabel(t: TFunction, r: Pick<HeroRank, "tier" | "division">): string {
  const tier = t(`simpleHome.tiers.${r.tier.toUpperCase()}`, { defaultValue: r.tier });
  return NO_DIVISION.has(r.tier.toUpperCase()) ? tier : `${tier} ${r.division}`;
}

/** Summoner spell icon, small. */
export function SpellImg({ id, patch, size = 16 }: { id: number; patch: string; size?: number }) {
  const { t } = useTranslation();
  const meta = SUMMONER_SPELL_META[id];
  if (!meta) return <span style={{ width: size, height: size }} className="rounded-[3px] bg-white/[0.06]" />;
  const name = summonerSpellName(id, t);
  return (
    <img
      src={`https://ddragon.leagueoflegends.com/cdn/${patch}/img/spell/${meta.icon}`}
      alt={name}
      title={name}
      style={{ width: size, height: size }}
      className="rounded-[3px]"
    />
  );
}

/** Keystone and second tree, small, one above the other or side by side. */
export function RuneImgs({ perks, size = 16, row = false }: { perks: unknown; size?: number; row?: boolean }) {
  const r = runesOf(perks);
  if (!r) return null;
  const sub = runeStyleIconUrl(r.subStyle);
  return (
    <span className={`flex ${row ? "flex-row" : "flex-col"} gap-0.5 items-center`}>
      <span style={{ width: size, height: size }} className="rounded-full bg-black/40 overflow-hidden inline-flex">
        <PerkIconSized id={r.keystone} size={size} />
      </span>
      {sub && <img src={sub} alt="" style={{ width: size - 2, height: size - 2 }} className="opacity-90" />}
    </span>
  );
}

function PerkIconSized({ id, size }: { id: number; size: number }) {
  return (
    <span style={{ width: size, height: size }} className="inline-flex [&>img]:!w-full [&>img]:!h-full">
      <PerkIcon id={id} small />
    </span>
  );
}

export function ItemSlots({ items, patch, size = 22 }: { items: number[]; patch: string; size?: number }) {
  const slots = [...items.slice(0, 7)];
  while (slots.length < 7) slots.push(0);
  return (
    <span className="flex gap-0.5">
      {slots.map((id, i) =>
        id > 0 ? (
          <img
            key={`${id}-${i}`}
            src={`https://ddragon.leagueoflegends.com/cdn/${patch}/img/item/${id}.png`}
            alt=""
            style={{ width: size, height: size }}
            className="rounded-[3px]"
          />
        ) : (
          <span key={`e${i}`} style={{ width: size, height: size }} className="rounded-[3px] bg-white/[0.05]" />
        )
      )}
    </span>
  );
}

export function MatchHero({ match, me, champs, patch, scores, rank, lpChange }: {
  match: MatchFull;
  me: MatchParticipant | null;
  champs: Champs;
  patch: string;
  scores: Map<string, PlayerScore>;
  rank: HeroRank | null;
  lpChange: number | null;
}) {
  const { t } = useTranslation();
  const minutes = match.durationSec / 60;
  const champ = me ? champOf(champs, me.championId) : undefined;
  const mine = me ? scores.get(me.puuid) : undefined;
  const [name, tag] = (me?.riotId ?? "").split("#");
  const result = me ? (isRemake(match) ? "remake" : me.win ? "win" : "loss") : null;
  const tone = result ? RESULT_TONE[result] : "255 255 255";
  const emblem = rank ? rankEmblemUrl(rank.tier) : null;
  const clock = `${Math.floor(match.durationSec / 60)}:${String(match.durationSec % 60).padStart(2, "0")}`;
  const stats: Array<[string, React.ReactNode, string | null]> = me
    ? [
        [
          t("coach.cols.kda"),
          <>
            {n(me.kills)} / <span className="text-bad">{n(me.deaths)}</span> / {n(me.assists)}
          </>,
          ratio(me).toFixed(2),
        ],
        [t("coach.stats.kp"), `${Math.round(killShare(match, me) * 100)}%`, null],
        [t("coach.stats.csMin"), (n(me.cs) / minutes).toFixed(1), t("coach.csCount", { n: n(me.cs) })],
        [t("coach.stats.damage"), kilo(n(me.totalDamageDealtToChampions)), t("coach.teamShare", { n: Math.round(damageShare(match, me) * 100) })],
        [t("coach.stats.vision"), String(n(me.visionScore)), t("coach.perMinLong", { n: (n(me.visionScore) / minutes).toFixed(1) })],
      ]
    : [];
  return (
    <section
      className="iv-panel overflow-hidden flex flex-col"
      style={{ background: `linear-gradient(90deg, rgb(${tone} / 0.10), rgb(${tone} / 0) 45%), var(--surface-1)` }}
      data-testid="match-hero"
    >
      <div className="p-4 flex items-center gap-4 flex-wrap">
        {champ && (
          <div
            className="relative w-[150px] h-[84px] rounded-lg shrink-0 bg-cover"
            style={{ backgroundImage: `url(${champ.splashUrl})`, backgroundPosition: "center 20%" }}
            role="img"
            aria-label={champ.name}
          >
            {me && (
              <span className="absolute left-1.5 bottom-1.5 text-[11px] iv-fig px-1.5 rounded bg-black/75 text-white/85">{n(me.champLevel)}</span>
            )}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-[19px] font-bold text-white leading-tight flex items-center gap-2 flex-wrap">
            <span>
              {name || champ?.name || "—"}
              {tag && <span className="ml-1 text-[14px] font-medium text-white/40">#{tag}</span>}
            </span>
            {rank && (
              <span className="inline-flex items-center gap-1 text-[12px] font-semibold" style={{ color: TIER_COLOR[rank.tier.toUpperCase()] ?? "#fff" }}>
                {emblem && <img src={emblem} alt="" className="rank-emblem w-5 h-5" />}
                {rankLabel(t, rank)}, {t("simpleHome.lp", { lp: rank.lp })}
              </span>
            )}
          </p>
          <p className="text-[12px] text-white/50 mt-0.5">
            {[champ?.name, queueLabel(match.queueId), clock, match.endTsMs > 0 ? ago(t, match.endTsMs) : null].filter(Boolean).join(", ")}
          </p>
          {me && (
            <div className="mt-2 flex items-center gap-2">
              <span className="flex gap-0.5">
                <SpellImg id={me.summoner1Id} patch={patch} size={20} />
                <SpellImg id={me.summoner2Id} patch={patch} size={20} />
              </span>
              <RuneImgs perks={me.perks} size={20} row />
            </div>
          )}
        </div>
        {mine && <ScoreRing score={mine.score} place={mine.place} size={58} />}
        {me && result && (
          <div className="text-right">
            <p className={`text-[26px] font-bold leading-tight ${RESULT_TEXT[result]}`}>{t(RESULT_KEY[result])}</p>
            {lpChange != null && (
              <p className={`text-[14px] iv-fig ${lpChange >= 0 ? "text-good" : "text-bad"}`}>
                {lpChange >= 0 ? "+" : "−"}
                {t("simpleHome.lp", { lp: Math.abs(lpChange) })}
              </p>
            )}
          </div>
        )}
      </div>
      {stats.length > 0 && (
        <dl className="grid grid-cols-2 sm:grid-cols-5 border-t border-white/[0.06]">
          {stats.map(([label, value, sub], i) => (
            <div key={label} className={`px-4 py-2.5 ${i ? "sm:border-l border-white/[0.06]" : ""}`}>
              <dt className="text-[11px] text-white/45">{label}</dt>
              <dd className="text-[17px] iv-fig text-white">
                {value}
                {sub && <span className="ml-1.5 text-[11px] text-white/45 font-normal">{sub}</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

const OBJECTIVES: Array<{ key: "tower" | "inhibitor" | "dragon" | "baron" | "horde" | "riftHerald"; icon: string | null }> = [
  { key: "tower", icon: "tower" },
  { key: "inhibitor", icon: "inhibitor" },
  { key: "dragon", icon: "dragon" },
  { key: "baron", icon: "baron" },
  { key: "horde", icon: null },
  { key: "riftHerald", icon: "herald" },
];

function TeamObjectives({ match, teamId }: { match: MatchFull; teamId: number }) {
  const { t } = useTranslation();
  const team = match.teams?.find((tm) => tm.teamId === teamId);
  if (!team?.objectives) return null;
  const side = teamId === 100 ? "100" : "200";
  return (
    <ul className="flex items-center gap-2.5" aria-label={t("coach.objectives.label")}>
      {OBJECTIVES.map(({ key, icon }) => {
        const kills = team.objectives[key]?.kills;
        if (kills == null) return null;
        const label = t(`coach.objectives.${key}`);
        return (
          <li key={key} className="flex items-center gap-1 text-[12px] iv-fig text-white/75" title={label}>
            <img src={icon ? `${MH}/${icon}-${side}.png` : `${MH}/right_icons_grub.png`} alt={label} className="w-4 h-4 opacity-90" />
            {kills}
          </li>
        );
      })}
    </ul>
  );
}

export function Scoreboard({ match, me, champs, patch, scores, friends, rank, ranks }: {
  match: MatchFull;
  me: MatchParticipant | null;
  champs: Champs;
  patch: string;
  scores: Map<string, PlayerScore>;
  friends: Set<string>;
  rank: HeroRank | null;
  /** The other players' current rank, by PUUID (unranked ones missing). */
  ranks: Map<string, HeroRank>;
}) {
  const { t } = useTranslation();
  const myTeam = me?.teamId ?? 100;
  const maxDmg = Math.max(1, ...match.participants.map((p) => n(p.totalDamageDealtToChampions)));
  const avgDmg = match.participants.reduce((s, p) => s + n(p.totalDamageDealtToChampions), 0) / Math.max(1, match.participants.length);
  const minutes = match.durationSec / 60;
  const grid = "grid grid-cols-[minmax(0,2.3fr)_auto_minmax(0,1fr)_64px_minmax(0,1.2fr)_48px_44px] gap-3 items-center";
  return (
    <div className="flex flex-col gap-3" data-testid="scoreboard">
      {[myTeam, myTeam === 100 ? 200 : 100].map((teamId) => {
        const players = byLane(match.participants.filter((p) => p.teamId === teamId));
        // A remake: neither side won.
        const won = isRemake(match) ? undefined : players[0]?.win;
        const bans = match.teams?.find((tm) => tm.teamId === teamId)?.bans ?? [];
        const k = players.reduce((s, p) => s + n(p.kills), 0);
        const d = players.reduce((s, p) => s + n(p.deaths), 0);
        const a = players.reduce((s, p) => s + n(p.assists), 0);
        return (
          <section key={teamId} className="iv-panel p-3">
            <div className="flex items-center gap-3 px-2 pb-2.5 flex-wrap">
              <h3 className={`text-[14px] font-semibold ${won === undefined ? "text-white" : won ? "text-good" : "text-bad"}`}>
                {won !== undefined ? t(won ? "coach.victory" : "coach.defeat") : t(teamId === myTeam ? "coach.myTeam" : "coach.enemyTeam")}
              </h3>
              <span className="text-[12px] text-white/45">{t(teamId === 100 ? "coach.blueSide" : "coach.redSide")}</span>
              <TeamObjectives match={match} teamId={teamId} />
              {bans.length > 0 && (
                <span className="flex items-center gap-1" aria-label={t("coach.bans")} title={t("coach.bans")}>
                  {bans.map((b, i) => {
                    const c = champOf(champs, b.championId);
                    return c ? (
                      <img key={i} src={c.iconUrl} alt={c.name} title={c.name} className="w-[18px] h-[18px] rounded-[3px] grayscale opacity-60" />
                    ) : null;
                  })}
                </span>
              )}
              <span className="ml-auto text-[12px] text-white/55 iv-fig">
                {k} / <span className="text-bad">{d}</span> / {a} · <span className="text-tier-a">{t("coach.goldTotal", { n: kilo(players.reduce((s, p) => s + n(p.goldEarned), 0)) })}</span>
              </span>
            </div>
            <div className={`${grid} px-2 pb-1.5 text-[11px] text-white/40`} aria-hidden="true">
              <span>{t("coach.cols.player")}</span>
              <span>{t("coach.cols.items")}</span>
              <span>{t("coach.cols.kda")}</span>
              <span>{t("coach.cols.cs")}</span>
              <span>{t("coach.cols.damage")}</span>
              <span>{t("coach.cols.gold")}</span>
              <span>{t("coach.cols.score")}</span>
            </div>
            <ul className="flex flex-col gap-0.5">
              {players.map((p) => {
                const c = champOf(champs, p.championId);
                const isMe = p.puuid === me?.puuid;
                const pRank = isMe ? rank : (ranks.get(p.puuid) ?? null);
                const [pName, pTag] = (p.riotId ?? "").split("#");
                const sc = scores.get(p.puuid);
                const support = p.position === "UTILITY";
                return (
                  <li key={p.participantId ?? p.puuid} className={`${grid} rounded-lg px-2 py-1.5 ${isMe ? "bg-accent/[0.10] ring-1 ring-accent/30" : ""}`}>
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="relative shrink-0">
                        {c ? <img src={c.iconUrl} alt={c.name} className="w-9 h-9 rounded-md" /> : <span className="block w-9 h-9 rounded-md bg-white/5" />}
                        <span className="absolute -left-1 -bottom-1 text-[9px] iv-fig px-1 rounded bg-black/80 text-white/80">{n(p.champLevel)}</span>
                      </span>
                      <span className="flex flex-col gap-0.5">
                        <SpellImg id={p.summoner1Id} patch={patch} />
                        <SpellImg id={p.summoner2Id} patch={patch} />
                      </span>
                      <RuneImgs perks={p.perks} />
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span className={`text-[13px] truncate ${isMe ? "text-white font-semibold" : "text-white"}`}>{pName || c?.name || `#${p.championId}`}</span>
                          {pTag && <span className="text-[11px] text-white/35 shrink-0">#{pTag}</span>}
                          {isMe && <span className="text-[10px] font-semibold rounded-[3px] px-1 bg-accent/25 text-accent-soft shrink-0">{t("coach.you")}</span>}
                          {!isMe && friends.has(p.puuid) && (
                            <span className="text-[10px] font-semibold rounded-[3px] px-1 bg-white/[0.08] text-white/70 shrink-0">{t("coach.friend")}</span>
                          )}
                        </span>
                        <span className="block text-[11px] text-white/45 truncate" data-testid="scoreboard-rank">
                          {pRank && (
                            <span style={{ color: TIER_COLOR[pRank.tier.toUpperCase()] }}>{rankLabel(t, pRank)}, </span>
                          )}
                          {c?.name ?? `#${p.championId}`}
                        </span>
                      </span>
                    </span>
                    <ItemSlots items={p.items ?? []} patch={patch} />
                    <span className="min-w-0">
                      <span className="block text-[13px] iv-fig text-white">
                        {n(p.kills)} / <span className="text-bad">{n(p.deaths)}</span> / {n(p.assists)}
                      </span>
                      <span className="block text-[11px] text-white/45 iv-fig truncate">
                        {t("coach.kdaKp", { kda: ratio(p).toFixed(2), kp: Math.round(killShare(match, p) * 100) })}
                      </span>
                    </span>
                    <span>
                      <span className="block text-[13px] iv-fig text-white">{support ? n(p.visionScore) : (n(p.cs) / minutes).toFixed(1)}</span>
                      <span className="block text-[11px] text-white/45 iv-fig">{support ? t("coach.stats.vision") : t("coach.csCount", { n: n(p.cs) })}</span>
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[12px] iv-fig text-white">{kilo(n(p.totalDamageDealtToChampions))}</span>
                      <span className="relative block mt-1 h-1.5 rounded-full bg-white/[0.07]">
                        <span
                          className={`block h-full rounded-full ${isMe ? "bg-accent" : teamId === myTeam ? "bg-good/70" : "bg-bad/70"}`}
                          style={{ width: `${(n(p.totalDamageDealtToChampions) / maxDmg) * 100}%` }}
                        />
                        {/* The game's average damage, the same mark on every row. */}
                        <span
                          className="absolute -top-0.5 -bottom-0.5 w-[2px] rounded-full bg-white/80"
                          style={{ left: `${(avgDmg / maxDmg) * 100}%` }}
                          title={t("coach.avgDamage", { n: kilo(avgDmg) })}
                          data-testid="dmg-avg"
                        />
                      </span>
                    </span>
                    <span className="text-[12px] iv-fig text-tier-a">{kilo(n(p.goldEarned))}</span>
                    <span>{sc ? <ScoreRing score={sc.score} place={sc.place} size={32} /> : <span className="text-white/30">—</span>}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function FightsTab({ match, timeline, me, champs }: {
  match: MatchFull; timeline: MatchTimeline | null; me: MatchParticipant | null; champs: Champs;
}) {
  const { t } = useTranslation();
  if (!timeline) return <p className="iv-panel p-6 text-sm text-white/55 text-center">{t("coach.noTimeline")}</p>;
  return (
    <div className="flex flex-col gap-3" data-testid="fights">
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,330px)_minmax(0,1fr)] gap-3 items-start">
        <KillMatrixPanel match={match} timeline={timeline} me={me} champs={champs} />
        <OverGame match={match} timeline={timeline} me={me} champs={champs} />
      </div>
      <FightsList match={match} timeline={timeline} me={me} champs={champs} />
    </div>
  );
}

function KillMatrixPanel({ match, timeline, me, champs }: { match: MatchFull; timeline: MatchTimeline; me: MatchParticipant | null; champs: Champs }) {
  const { t } = useTranslation();
  const m = killMatrix(timeline, match.participants, me?.teamId ?? 100);
  if (!m) return null;
  const icon = (p: MatchParticipant) => {
    const c = champOf(champs, p.championId);
    return c ? <img src={c.iconUrl} alt={c.name} title={nameOf(p, champs)} className="w-7 h-7 min-w-7 rounded-md shrink-0" /> : <span className="w-7 h-7 shrink-0" />;
  };
  return (
    <section className="iv-panel p-3 flex flex-col gap-2" data-testid="kill-matrix" aria-label={t("coach.matrix.title")}>
      <h3 className="text-[14px] font-semibold text-white">{t("coach.matrix.title")}</h3>
      <p className="text-[11px] text-white/45 -mt-1">
        {t("coach.matrix.ally")} ↓ · {t("coach.matrix.enemy")} →
      </p>
      <table className="border-separate border-spacing-1 self-start">
        <thead>
          <tr>
            <th />
            {m.cols.map((p) => (
              <th key={p.participantId} className="font-normal">
                <span className="flex justify-center">{icon(p)}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {m.rows.map((r, ri) => {
            const mine = r.puuid === me?.puuid;
            return (
              <tr key={r.participantId}>
                <th className="font-normal">
                  <span className={`flex items-center gap-1.5 ${mine ? "text-accent-soft" : "text-white/55"}`}>
                    <span className={`inline-flex shrink-0 rounded-md ${mine ? "ring-2 ring-accent-soft" : ""}`}>{icon(r)}</span>
                    {mine && <span className="text-[11px] font-semibold">{t("coach.you")}</span>}
                  </span>
                </th>
                {m.cols.map((c, ci) => {
                  const k = m.kills[ri][ci];
                  const d = m.deaths[ri][ci];
                  const lane = mine && !!c.position && c.position === r.position;
                  // Who won this duel: blue when the ally killed more, red when they died more.
                  const tone = !k && !d ? "bg-white/[0.02]" : k > d ? "bg-good/15" : d > k ? "bg-bad/15" : "bg-white/[0.06]";
                  return (
                    <td
                      key={c.participantId}
                      className={`w-14 h-10 rounded-md text-center text-[14px] iv-fig ${tone} ${lane ? "ring-2 ring-accent-soft" : ""} ${mine ? "font-semibold" : ""}`}
                      title={t("coach.matrix.cell", { killer: nameOf(r, champs), victim: nameOf(c, champs), k, d })}
                    >
                      {k || d ? (
                        <>
                          <span className={k ? "text-good" : "text-white/30"}>{k}</span>
                          <span className="text-white/30 mx-1">–</span>
                          <span className={d ? "text-bad" : "text-white/30"}>{d}</span>
                        </>
                      ) : (
                        <span className="text-white/20">·</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-[12px] text-white/60">
        <span className="iv-fig"><span className="text-good">2</span> – <span className="text-bad">1</span></span> {t("coach.matrix.how")}
      </p>
      <p className="flex gap-3 flex-wrap text-[11px] text-white/50">
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-good/40" />{t("coach.matrix.won")}</span>
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-bad/40" />{t("coach.matrix.lost")}</span>
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm ring-2 ring-accent-soft" />{t("coach.matrix.lane")}</span>
      </p>
    </section>
  );
}

const MONSTER_ICON: Partial<Record<MonsterKind, string>> = { dragon: "dragon", elder: "elder", baron: "baron", herald: "herald" };

function OverGame({ match, timeline, me, champs }: { match: MatchFull; timeline: MatchTimeline; me: MatchParticipant | null; champs: Champs }) {
  const { t } = useTranslation();
  const uid = useId().replace(/:/g, "");
  const [metric, setMetric] = useState<SeriesMetric>("gold");
  const [pinned, setPinned] = useState<number | null>(me?.participantId ?? null);
  const series = playerSeries(timeline, metric);
  const metrics = seriesWithData(timeline);
  const frames = Math.max(...[...series.values()].map((s) => s.length), 0);
  if (frames < 2) return <p className="iv-panel p-6 text-sm text-white/55 text-center">{t("coach.noTimeline")}</p>;
  const myTeam = me?.teamId ?? 100;
  const teams = [myTeam, myTeam === 100 ? 200 : 100].map((teamId) => byLane(match.participants.filter((p) => p.teamId === teamId)));
  const end = (p: MatchParticipant) => { const s = series.get(p.participantId); return s && s.length ? s[s.length - 1] : 0; };
  const total = (ps: MatchParticipant[]) => ps.reduce((s, p) => s + end(p), 0);
  const pinnedP = match.participants.find((p) => p.participantId === pinned) ?? null;
  const laneOpp = pinnedP ? match.participants.find((p) => p.teamId !== pinnedP.teamId && p.position && p.position === pinnedP.position) : undefined;
  const W = 520;
  const H = 210;
  const max = Math.max(1, ...[...series.values()].flat());
  const x = (i: number) => (i / (frames - 1)) * W;
  const y = (v: number) => H - 4 - (v / max) * (H - 10);
  const path = (vals: number[]) => vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const lead = Array.from({ length: frames }, (_, i) =>
    match.participants.reduce((s, p) => s + (p.teamId === myTeam ? 1 : -1) * (series.get(p.participantId)?.[i] ?? 0), 0)
  );
  const LH = 64;
  const lmax = Math.max(1, ...lead.map(Math.abs));
  const ly = (v: number) => LH / 2 - (v / lmax) * (LH / 2 - 3);
  const leadLine = lead.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${ly(v).toFixed(1)}`).join(" ");
  const leadArea = `${leadLine} L${W},${LH / 2} L0,${LH / 2} Z`;
  const counts = metric === "cs" || metric === "kills" || metric === "wards";
  const fmt = (v: number) => (counts ? String(Math.round(v)) : kilo(v));
  const diffEnd = lead[lead.length - 1];
  const monsters = monsterEvents(timeline, match.participants);
  const minutesTicks = [5, 10, 15, 20, 25, 30, 35, 40, 45].filter((m) => m < frames);
  const strokeFor = (p: MatchParticipant) => (p.teamId === myTeam ? "var(--color-accent-soft)" : "var(--color-bad)");
  const isHot = (p: MatchParticipant) => p.participantId === pinned || p.participantId === laneOpp?.participantId;
  // Value lines at a round step (5k, 10k, 15k…).
  const rawStep = max / 3;
  const pow = 10 ** Math.floor(Math.log10(rawStep));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * pow >= rawStep) ?? 10) * pow;
  const yTicks = Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step);
  // Each player's champion where their line ends, nudged apart so none overlap.
  const GAP = 15;
  const ends = match.participants.map((p) => ({ p, at: y(end(p)) })).sort((a, b) => a.at - b.at);
  ends.forEach((e, i) => {
    if (i > 0) e.at = Math.max(e.at, ends[i - 1].at + GAP);
  });
  for (let i = ends.length - 1; i >= 0; i--) ends[i].at = Math.min(ends[i].at, H - 7 - (ends.length - 1 - i) * GAP);

  return (
    <section className="iv-panel p-3 flex flex-col gap-2 min-w-0" data-testid="over-game" aria-label={t("coach.over.title")}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-[14px] font-semibold text-white">{t("coach.over.title")}</h3>
        <div className="iv-seg" role="group" aria-label={t("coach.over.title")}>
          {metrics.map((k) => (
            <button key={k} type="button" aria-pressed={metric === k} className="iv-seg-key" onClick={() => setMetric(k)}>
              {t(`coach.over.metric.${k}`)}
            </button>
          ))}
        </div>
      </div>
      <p className="text-[12px] text-white/50">
        {t("coach.over.end")} · {t("coach.myTeam")}{" "}
        <span className={`iv-fig ${diffEnd >= 0 ? "text-good" : "text-bad"}`}>
          {counts ? `${diffEnd >= 0 ? "+" : "−"}${Math.abs(Math.round(diffEnd))}` : signed(diffEnd)}
        </span>{" "}
        {t(`coach.over.metric.${metric}`).toLowerCase()}
      </p>
      <div className="flex gap-3 min-w-0">
        <div className="flex-1 min-w-0">
          <div className="flex gap-1">
          <div className="flex-1 min-w-0">
          <svg viewBox={`0 0 ${W} ${H}`} className="block w-full h-auto" role="img" aria-label={t(`coach.over.metric.${metric}`)}>
            {minutesTicks.map((m) => (
              <line key={m} x1={x(m)} x2={x(m)} y1={0} y2={H} stroke="rgb(255 255 255 / 0.05)" />
            ))}
            {yTicks.map((v) => (
              <g key={v}>
                <line x1={0} x2={W} y1={y(v)} y2={y(v)} stroke="rgb(255 255 255 / 0.06)" />
                <text x={2} y={y(v) - 3} fontSize="10" fill="rgb(255 255 255 / 0.4)">
                  {fmt(v)}
                </text>
              </g>
            ))}
            {match.participants
              .filter((p) => !isHot(p))
              .map((p) => (
                <path key={p.participantId} d={path(series.get(p.participantId) ?? [])} fill="none" stroke={strokeFor(p)} strokeOpacity="0.28" strokeWidth="1.2" />
              ))}
            {match.participants.filter(isHot).map((p) => (
              <path key={p.participantId} d={path(series.get(p.participantId) ?? [])} fill="none" stroke={strokeFor(p)} strokeWidth="2.4" strokeLinejoin="round" />
            ))}
          </svg>
          </div>
          <div className="relative w-4 shrink-0" aria-hidden="true" data-testid="line-ends">
            {ends.map(({ p, at }) => {
              const c = champOf(champs, p.championId);
              return c ? (
                <img
                  key={p.participantId}
                  src={c.iconUrl}
                  alt=""
                  className={`absolute left-0 w-4 h-4 rounded-full -translate-y-1/2 ring-1 ${isHot(p) ? "opacity-100" : "opacity-55"}`}
                  style={{ top: `${(at / H) * 100}%`, ["--tw-ring-color" as string]: strokeFor(p) }}
                />
              ) : null;
            })}
          </div>
          </div>
          <div className="relative h-5 mt-1 mr-5" aria-hidden="true">
            {monsters.map((ev, i) => {
              const icon = ev.kind === "grubs" ? `${MH}/right_icons_grub.png` : MONSTER_ICON[ev.kind] ? `${MH}/${MONSTER_ICON[ev.kind]}-${ev.teamId === 100 ? "100" : "200"}.png` : null;
              if (!icon) return null;
              return (
                <img
                  key={i}
                  src={icon}
                  alt=""
                  title={`${t(`coach.monster.${ev.kind}`)} · ${clockMs(ev.at)}`}
                  className="absolute w-4 h-4 -translate-x-1/2"
                  style={{ left: `${Math.min(100, (ev.at / 60_000 / (frames - 1)) * 100)}%` }}
                />
              );
            })}
          </div>
          <p className="text-[11px] text-white/40 mt-1">{t("coach.over.lead")}</p>
          <svg viewBox={`0 0 ${W} ${LH}`} className="block w-[calc(100%-20px)] h-auto" aria-hidden="true">
            <defs>
              <clipPath id={`${uid}-up`}><rect x="0" y="0" width={W} height={LH / 2} /></clipPath>
              <clipPath id={`${uid}-down`}><rect x="0" y={LH / 2} width={W} height={LH / 2} /></clipPath>
            </defs>
            <line x1={0} x2={W} y1={LH / 2} y2={LH / 2} stroke="rgb(255 255 255 / 0.15)" />
            <path d={leadArea} fill="var(--color-good)" fillOpacity="0.25" clipPath={`url(#${uid}-up)`} />
            <path d={leadArea} fill="var(--color-bad)" fillOpacity="0.25" clipPath={`url(#${uid}-down)`} />
            <path d={leadLine} fill="none" stroke="rgb(255 255 255 / 0.75)" strokeWidth="1.4" />
            <text x={2} y={9} fontSize="9" fill="rgb(255 255 255 / 0.4)">+{fmt(lmax)}</text>
            <text x={2} y={LH - 2} fontSize="9" fill="rgb(255 255 255 / 0.4)">−{fmt(lmax)}</text>
          </svg>
          <div className="relative h-4 mr-5 text-[10px] text-white/40" aria-hidden="true">
            {minutesTicks.map((m) => (
              <span key={m} className="absolute -translate-x-1/2" style={{ left: `${(m / (frames - 1)) * 100}%` }}>
                {m}:00
              </span>
            ))}
          </div>
        </div>
        <div className="w-[176px] shrink-0 flex flex-col gap-2">
          {teams.map((ps, ti) => {
            const top = Math.max(1, ...ps.map(end));
            return (
              <div key={ti}>
                <p className={`flex justify-between text-[11px] font-semibold ${ti === 0 ? "text-good" : "text-bad"}`}>
                  <span>{t(ti === 0 ? "coach.myTeam" : "coach.enemyTeam")}</span>
                  <span className="iv-fig">{fmt(total(ps))}</span>
                </p>
                <ul className="mt-1 flex flex-col gap-0.5">
                  {ps.map((p) => {
                    const c = champOf(champs, p.championId);
                    const hot = isHot(p);
                    return (
                      <li key={p.participantId}>
                        <button
                          type="button"
                          onClick={() => setPinned(p.participantId)}
                          aria-pressed={p.participantId === pinned}
                          className={`w-full flex items-center gap-1.5 rounded px-1 py-0.5 text-left ${hot ? "bg-white/[0.07]" : "hover:bg-white/[0.04]"}`}
                        >
                          {c && <img src={c.iconUrl} alt="" className="w-4 h-4 rounded-sm" />}
                          <span className={`flex-1 min-w-0 truncate text-[11px] ${hot ? "text-white" : "text-white/65"}`}>{nameOf(p, champs)}</span>
                          <span className="text-[11px] iv-fig text-white/80">{fmt(end(p))}</span>
                        </button>
                        <span className="block mx-1 h-[2px] rounded-full bg-white/[0.06] overflow-hidden">
                          <span className={`block h-full ${ti === 0 ? "bg-accent-soft" : "bg-bad"}`} style={{ width: `${(end(p) / top) * 100}%` }} />
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
          <p className="text-[10px] text-white/35">{t("coach.over.pinHint")}</p>
        </div>
      </div>
    </section>
  );
}

function FightsList({ match, timeline, me, champs }: { match: MatchFull; timeline: MatchTimeline; me: MatchParticipant | null; champs: Champs }) {
  const { t } = useTranslation();
  const myTeam = me?.teamId ?? 100;
  const byId = new Map(match.participants.map((p) => [p.participantId, p]));
  const fights = groupFights(killEvents(timeline), match.participants, myTeam);
  if (fights.length === 0) return <p className="iv-panel p-6 text-sm text-white/55 text-center">{t("coach.noFights")}</p>;
  const won = fights.filter((f) => f.mine > f.theirs).length;
  const icon = (pid: number, size = 26) => {
    const p = byId.get(pid);
    if (!p) return <Castle className="w-5 h-5 text-white/45" aria-label={t("coach.structure")} />;
    const c = champOf(champs, p.championId);
    const ring = p.teamId === myTeam ? "ring-good/70" : "ring-bad/70";
    return c ? (
      <img src={c.iconUrl} alt={c.name} title={c.name} style={{ width: size, height: size }} className={`rounded-md ring-1 ${ring}`} />
    ) : (
      <span style={{ width: size, height: size }} className={`rounded-md bg-white/5 ring-1 ${ring}`} />
    );
  };
  return (
    <section className="flex flex-col gap-2" aria-label={t("coach.fightsList")}>
      <p className="text-[13px] text-white/60">
        <span className="text-[14px] font-semibold text-white mr-2">{t("coach.fightsList")}</span>
        {t("coach.fightsWon", { won, count: fights.length })}
      </p>
      <ul className="flex flex-col gap-1.5">
        {fights.map((f, i) => {
          const tone = f.mine > f.theirs ? "good" : f.mine < f.theirs ? "bad" : "meh";
          return (
            <li key={i} className="iv-panel relative overflow-hidden flex items-start gap-3 pl-4 pr-3 py-2.5">
              <span className={`absolute left-0 inset-y-0 w-[3px] bg-${tone}`} aria-hidden="true" />
              <div className="w-16 shrink-0">
                <p className="text-[13px] iv-fig text-white">{clockMs(f.start)}</p>
                <p className={`text-[12px] iv-fig text-${tone}`}>
                  {f.mine} – {f.theirs}
                </p>
              </div>
              <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
                {f.kills.map((k, j) => (
                  <li key={j} className="flex items-center gap-1.5">
                    {icon(k.killer)}
                    <span className="text-white/35 text-[12px]" aria-hidden="true">›</span>
                    {icon(k.victim)}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Items bought, grouped into trips to the shop (undone buys removed). */
export function shopTrips(timeline: MatchTimeline | null, participantId: number): Array<{ at: number; items: number[] }> {
  if (!timeline) return [];
  const buys: Array<{ at: number; item: number }> = [];
  for (const f of timeline.frames) {
    for (const e of f.events as Array<TimelineEvent & { participantId?: number; itemId?: number; beforeId?: number }>) {
      if (e.participantId !== participantId) continue;
      if (e.type === "ITEM_PURCHASED" && e.itemId) buys.push({ at: e.timestamp, item: e.itemId });
      if (e.type === "ITEM_UNDO" && e.beforeId) {
        for (let i = buys.length - 1; i >= 0; i--) {
          if (buys[i].item === e.beforeId) {
            buys.splice(i, 1);
            break;
          }
        }
      }
    }
  }
  const trips: Array<{ at: number; items: number[] }> = [];
  for (const b of buys) {
    const last = trips[trips.length - 1];
    if (last && b.at - last.at < 60_000) last.items.push(b.item);
    else trips.push({ at: b.at, items: [b.item] });
  }
  return trips;
}

/** Skill slot (1 = Q … 4 = R) per champion level, in order. */
export function skillOrder(timeline: MatchTimeline | null, participantId: number): number[] {
  if (!timeline) return [];
  const out: number[] = [];
  for (const f of timeline.frames) {
    for (const e of f.events as Array<TimelineEvent & { participantId?: number; skillSlot?: number; levelUpType?: string }>) {
      if (e.type === "SKILL_LEVEL_UP" && e.participantId === participantId && e.skillSlot && e.levelUpType !== "EVOLVE") out.push(e.skillSlot);
    }
  }
  return out.slice(0, 18);
}

function RuneLine({ id, big = false }: { id: number; big?: boolean }) {
  const [, loaded] = useReducer((x: number) => x + 1, 0);
  useEffect(() => subscribeToPerkIcons(loaded), []);
  return (
    <li className="flex items-center gap-2">
      <span className={big ? "w-9 h-9 inline-flex [&>img]:!w-full [&>img]:!h-full" : "w-6 h-6 inline-flex [&>img]:!w-full [&>img]:!h-full"}>
        <PerkIcon id={id} small={!big} />
      </span>
      <span className={`text-[12px] ${big ? "text-white font-semibold" : "text-white/75"}`}>{getPerkName(id) ?? ""}</span>
    </li>
  );
}

export function BuildTab({ match, timeline, me, patch }: { match: MatchFull; timeline: MatchTimeline | null; me: MatchParticipant | null; patch: string }) {
  const { t } = useTranslation();
  if (!me) return null;
  const trips = shopTrips(timeline, me.participantId);
  const skills = skillOrder(timeline, me.participantId);
  const runes = runesOf(me.perks);
  const KEYS = ["Q", "W", "E", "R"];
  const maxOrder: number[] = [];
  const count = [0, 0, 0, 0, 0];
  for (const s of skills) {
    count[s] += 1;
    if (s < 4 && count[s] === 5) maxOrder.push(s);
  }
  for (const s of [1, 2, 3]) if (!maxOrder.includes(s) && count[s] > 0) maxOrder.push(s);
  void match;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] gap-3 items-start" data-testid="build-tab">
      <div className="flex flex-col gap-3 min-w-0">
        <section className="iv-panel p-3 flex flex-col gap-2">
          <h3 className="text-[14px] font-semibold text-white">{t("coach.build.purchases")}</h3>
          {trips.length === 0 ? (
            <p className="text-sm text-white/55">{t("coach.noTimeline")}</p>
          ) : (
            <ol className="flex flex-wrap items-start gap-x-2 gap-y-3">
              {trips.map((trip, i) => (
                <li key={i} className="flex items-start gap-2">
                  {i > 0 && <span className="text-white/25 mt-1.5" aria-hidden="true">›</span>}
                  <span className="flex flex-col items-center gap-1">
                    <span className="flex gap-0.5">
                      {trip.items.map((id, j) => (
                        <img key={j} src={`https://ddragon.leagueoflegends.com/cdn/${patch}/img/item/${id}.png`} alt="" className="w-7 h-7 rounded-[3px]" />
                      ))}
                    </span>
                    <span className="text-[10px] text-white/40 iv-fig">{clockMs(trip.at)}</span>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
        <section className="iv-panel p-3 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h3 className="text-[14px] font-semibold text-white">{t("coach.build.skills")}</h3>
            {maxOrder.length > 0 && <span className="text-[12px] text-accent-soft iv-fig">{maxOrder.map((s) => KEYS[s - 1]).join(" › ")}</span>}
          </div>
          {skills.length === 0 ? (
            <p className="text-sm text-white/55">{t("coach.noTimeline")}</p>
          ) : (
            <table className="border-separate border-spacing-0.5">
              <tbody>
                {[1, 2, 3, 4].map((slot) => (
                  <tr key={slot}>
                    <th className="w-6 text-[12px] font-semibold text-white/70">{KEYS[slot - 1]}</th>
                    {Array.from({ length: 18 }, (_, lvl) => (
                      <td
                        key={lvl}
                        className={`w-6 h-6 rounded-[3px] text-center text-[10px] iv-fig ${skills[lvl] === slot ? "bg-accent/70 text-white" : "bg-white/[0.04] text-transparent"}`}
                      >
                        {skills[lvl] === slot ? lvl + 1 : ""}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
      <section className="iv-panel p-3 flex flex-col gap-3">
        <h3 className="text-[14px] font-semibold text-white">{t("coach.build.runes")}</h3>
        {runes ? (
          <>
            <ul className="flex flex-col gap-1.5">
              {runes.primary.map((id, i) => (
                <RuneLine key={id} id={id} big={i === 0} />
              ))}
            </ul>
            <ul className="flex flex-col gap-1.5 pt-2 border-t border-white/[0.06]">
              {runes.sub.map((id) => (
                <RuneLine key={id} id={id} />
              ))}
            </ul>
            {runes.shards.length > 0 && (
              <ul className="flex gap-2 pt-2 border-t border-white/[0.06]">
                {runes.shards.map((id, i) => (
                  <li key={i} className="w-6 h-6 rounded-full bg-black/40 inline-flex [&>img]:!w-full [&>img]:!h-full">
                    <PerkIcon id={id} small />
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <p className="text-sm text-white/55">—</p>
        )}
        <div className="flex items-center gap-2 pt-2 border-t border-white/[0.06]">
          <SpellImg id={me.summoner1Id} patch={patch} size={26} />
          <SpellImg id={me.summoner2Id} patch={patch} size={26} />
          <span className="text-[12px] text-white/70">
            {summonerSpellName(me.summoner1Id, t)} · {summonerSpellName(me.summoner2Id, t)}
          </span>
        </div>
      </section>
    </div>
  );
}

const ALL_STATS: Array<{ key: string; get: (p: MatchParticipant) => number | undefined; fmt?: (v: number) => string }> = [
  { key: "level", get: (p) => p.champLevel },
  { key: "damageChamps", get: (p) => p.totalDamageDealtToChampions, fmt: kilo },
  { key: "damageTotal", get: (p) => p.totalDamageDealt, fmt: kilo },
  { key: "damageTaken", get: (p) => p.totalDamageTaken, fmt: kilo },
  { key: "mitigated", get: (p) => p.damageSelfMitigated, fmt: kilo },
  { key: "heal", get: (p) => p.totalHeal, fmt: kilo },
  { key: "healAllies", get: (p) => p.totalHealsOnTeammates, fmt: kilo },
  { key: "shieldAllies", get: (p) => p.totalDamageShieldedOnTeammates, fmt: kilo },
  { key: "buildings", get: (p) => p.damageDealtToBuildings, fmt: kilo },
  { key: "objectives", get: (p) => p.damageDealtToObjectives, fmt: kilo },
  { key: "turrets", get: (p) => p.turretKills },
  { key: "gold", get: (p) => p.goldEarned, fmt: kilo },
  { key: "goldSpent", get: (p) => p.goldSpent, fmt: kilo },
  { key: "cs", get: (p) => p.cs },
  { key: "vision", get: (p) => p.visionScore },
  { key: "wardsPlaced", get: (p) => p.wardsPlaced },
  { key: "wardsKilled", get: (p) => p.wardsKilled },
  { key: "controlWards", get: (p) => p.controlWardsBought },
  { key: "cc", get: (p) => p.timeCCingOthers, fmt: (v) => `${Math.round(v)} s` },
  { key: "spree", get: (p) => p.largestKillingSpree },
  { key: "multikill", get: (p) => p.largestMultiKill },
];

export function AllStatsTab({ match, me, champs }: { match: MatchFull; me: MatchParticipant | null; champs: Champs }) {
  const { t } = useTranslation();
  const myTeam = me?.teamId ?? 100;
  const players = [
    ...byLane(match.participants.filter((p) => p.teamId === myTeam)),
    ...byLane(match.participants.filter((p) => p.teamId !== myTeam)),
  ];
  return (
    <section className="iv-panel p-3 overflow-x-auto" data-testid="all-stats">
      <table className="w-full text-[12px]">
        <thead>
          <tr>
            <th />
            {players.map((p) => {
              const c = champOf(champs, p.championId);
              return (
                <th key={p.participantId} className={`px-1 pb-2 font-normal ${p.puuid === me?.puuid ? "bg-accent/10 rounded-t-md" : ""}`}>
                  <span className="flex justify-center">
                    {c && <img src={c.iconUrl} alt={c.name} title={nameOf(p, champs)} className={`w-7 h-7 rounded-md ring-1 ${p.teamId === myTeam ? "ring-good/60" : "ring-bad/60"}`} />}
                  </span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-white/[0.05]">
            <th className="text-left font-normal text-white/50 py-1.5 pr-2 whitespace-nowrap">{t("coach.cols.kda")}</th>
            {players.map((p) => (
              <td key={p.participantId} className={`text-center iv-fig text-white/85 ${p.puuid === me?.puuid ? "bg-accent/10" : ""}`}>
                {n(p.kills)}/{n(p.deaths)}/{n(p.assists)}
              </td>
            ))}
          </tr>
          {ALL_STATS.map((row) => {
            const vals = players.map(row.get);
            if (vals.every((v) => v == null)) return null;
            const top = Math.max(...vals.map((v) => v ?? 0));
            return (
              <tr key={row.key} className="border-t border-white/[0.05]">
                <th className="text-left font-normal text-white/50 py-1.5 pr-2 whitespace-nowrap">{t(`coach.allStats.${row.key}`)}</th>
                {players.map((p, i) => {
                  const v = vals[i];
                  return (
                    <td
                      key={p.participantId}
                      className={`text-center iv-fig ${v != null && v === top && top > 0 ? "text-tier-a font-semibold" : "text-white/80"} ${p.puuid === me?.puuid ? "bg-accent/10" : ""}`}
                    >
                      {v == null ? "—" : row.fmt ? row.fmt(v) : v}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
