// Detailed view, "Selección" tab, laid out as the approved sketch (Rafael,
// 07/12): one row per player (line, rank, tags, their 3 solo queue picks),
// what to pick with the reason, bans and the team coach calls, and the comp
// in two lines. Replaces the old panels that were just moved into the tab.

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Archetype, Champion, ChampionDb, CounterEntry, Role } from "../../types/champion";
import type { LcuChampSelectSession, LcuPlayer } from "../../services/lcuService";
import type { ScoutedPlayer } from "../../services/lobbyScout";
import type { LobbyScout } from "../../hooks/useLobbyScout";
import type { ScoredSuggestion } from "../../engine/suggestionEngine";
import { detectMissingArchetypes } from "../../engine/suggestionEngine";
import type { DraftPrediction } from "../../engine/draftWinrateEngine";
import type { DraftCall } from "../../engine/teamDraftCalls";
import { gapPicks, styleGaps, type PlayerPool, type TeamStyle } from "../../engine/teamStyle";
import { playerTags, isSmurf } from "../../engine/lobbyInsights";
import { profileTeam, deriveWinConditions } from "../../engine/winConditions";
import { profileEnemyComp } from "../../engine/adaptiveBuildEngine";
import { inferEnemyRoles } from "../../data/matchupTips";
import { useBanSuggestions } from "../../hooks/useBanSuggestions";
import { SHOWN_PICKS } from "../../services/draftsRepo";
import { CHAMPION_ROLES } from "../../data/championRoles";
import { useBlindPicks, type PickedAlly } from "../../hooks/useBlindPicks";

const ORDER = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"];
const SECTION = "text-[11px] uppercase tracking-[0.14em] text-white/50 font-bold";
const ROW = "py-2 border-t border-border-subtle first:border-t-0 text-[13px] leading-relaxed";
/** Matchup data this thin is noise. */
const MIN_COUNTER_GAMES = 100;
const BEATS_WR = 0.51;
/** Reasons worth a few words next to a pick, best first. */
const REASON_KEYS = [
  "suggestions.reason.main",
  "suggestions.reason.youKnowIt",
  "suggestions.reason.fillsGap",
  "suggestions.reason.answersComp",
  "suggestions.reason.synergy",
  "suggestions.reason.strongMeta",
];

export interface TeamGapInput {
  style: TeamStyle | null;
  pools: PlayerPool[];
  freeIds: Set<number>;
  takenKeys: Set<string>;
  /** Champ select position per member (summonerId -> role). */
  roles?: Map<number, Role>;
}

interface Props {
  db: ChampionDb;
  session: LcuChampSelectSession | null;
  meCell: number | null;
  scout: LobbyScout;
  allyKeys: string[];
  enemyKeys: string[];
  bannedKeys: string[];
  enemySummonerIds: number[];
  myRole: Role | null;
  myChampionKey: string | null;
  myLocked: boolean;
  suggestions: ScoredSuggestion[];
  counters: CounterEntry[];
  prediction: DraftPrediction | null;
  calls: DraftCall[];
  /** Team mode only: who covers each missing kind. */
  team: TeamGapInput | null;
  noLaneMode: boolean;
  /** Without a client session (manual mode) the old board keeps the picker. */
  manualBoard: ReactNode;
}

export function SelectionTab(props: Props) {
  const { t } = useTranslation();
  const { db, session, prediction } = props;
  return (
    <div className="flex flex-col gap-3" data-testid="selection-tab">
      {prediction && (
        <p className="text-sm text-white/70 text-right" data-testid="sel-winrate">
          {t("sel.winChance")}{" "}
          <span className={`font-bold ${prediction.winrate >= 0.5 ? "text-good" : "text-bad"}`}>
            {Math.round(prediction.winrate * 100)} %
          </span>
        </p>
      )}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 items-start">
        <section className="rounded-2xl bg-bg-elev/60 border border-border-subtle p-4 min-w-0">
          {session ? (
            <>
              <Team title={t("sel.yourTeam")} players={session.myTeam} enemy={false} {...props} />
              <div className="mt-3" />
              <Team title={t("sel.rivals")} players={session.theirTeam} enemy {...props} />
            </>
          ) : (
            props.manualBoard
          )}
        </section>
        <div className="flex flex-col gap-3 min-w-0">
          <Choose {...props} />
          <BlindPicks {...props} />
          <Plan {...props} db={db} />
        </div>
      </div>
    </div>
  );
}

function Team({ title, players, enemy, db, scout, meCell }: Props & { title: string; players: LcuPlayer[]; enemy: boolean }) {
  const scouted = enemy ? scout.theirTeam : scout.myTeam;
  const champOf = (p: LcuPlayer) => db.champions[String(p.championId || p.championPickIntent || "")];
  // Enemy positions are hidden in champ select: guess them from champions.
  const guessed = enemy ? inferEnemyRoles(players.map((p) => champOf(p)?.id)) : [];
  const rows = players
    .map((p, i) => ({ p, pos: (p.assignedPosition || guessed[i] || "").toUpperCase() }))
    .sort((a, b) => rank(a.pos) - rank(b.pos));
  return (
    <div>
      <p className={`${SECTION} mb-1 ${enemy ? "text-red-300/80" : "text-blue-300/80"}`}>{title}</p>
      <ul>
        {rows.map(({ p, pos }) => (
          <PlayerLine
            key={p.cellId}
            db={db}
            cell={p}
            pos={pos}
            champ={champOf(p)}
            me={!enemy && p.cellId === meCell}
            enemy={enemy}
            scouted={scouted.find((s) => s?.cellId === p.cellId) ?? null}
          />
        ))}
      </ul>
    </div>
  );
}

function rank(pos: string): number {
  const i = ORDER.indexOf(pos);
  return i < 0 ? ORDER.length : i;
}

function PlayerLine({
  db,
  cell,
  pos,
  champ,
  me,
  enemy,
  scouted,
}: {
  db: ChampionDb;
  cell: LcuPlayer;
  pos: string;
  champ: Champion | undefined;
  me: boolean;
  enemy: boolean;
  scouted: ScoutedPlayer | null;
}) {
  const { t } = useTranslation();
  const name = me ? t("sel.you") : scouted?.summonerName ?? champ?.name ?? t("sel.hidden");
  const tags = scouted
    ? [
        ...playerTags(scouted, { championId: cell.championId || cell.championPickIntent || 0, position: cell.assignedPosition ?? "" }),
        ...(isSmurf(scouted) ? [{ key: "sel.smurf", bad: true }] : []),
      ]
    : [];
  return (
    <li className={ROW} data-testid="sel-player">
      <div className="flex items-center gap-2 flex-wrap">
        {champ ? (
          <img src={champ.iconUrl} alt="" className="w-7 h-7 rounded shrink-0" loading="lazy" />
        ) : (
          <span className="w-7 h-7 rounded bg-white/5 shrink-0" />
        )}
        <span className="font-semibold text-white">{name}</span>
        <span className="text-white/50">
          {pos && `· ${t(`simpleLive.lane.${pos}`)}`}
          {scouted?.soloRank && ` · ${rankText(t, scouted.soloRank)}`}
          {!champ && ` · ${t("sel.picking")}`}
        </span>
        {tags.map((tag) => (
          <span
            key={tag.key}
            className={`text-[11px] px-1.5 rounded ${tag.bad ? "bg-meh/15 text-meh" : enemy ? "bg-bad/15 text-bad" : "bg-good/15 text-good"}`}
          >
            {t(tag.key, "params" in tag ? tag.params : undefined)}
          </span>
        ))}
      </div>
      {(scouted?.soloRecent !== undefined || scouted?.soloSeason !== undefined) && (
        <div className="flex items-center flex-wrap gap-x-3 gap-y-0.5 mt-0.5 pl-9 text-xs" data-testid="sel-soloq">
          <span className="text-white/45">
            {scouted.soloSeason !== undefined
              ? t("sel.soloqSeason")
              : (scouted.soloRecent ?? 0) > 0
                ? t("sel.soloqRecent", { n: scouted.soloRecent })
                : t("sel.soloq")}
          </span>
          {(scouted.soloChamps ?? []).length === 0 && <span className="text-white/40">{t("sel.noSoloq")}</span>}
          {(scouted.soloChamps ?? []).map((c) => {
            const sc = db.champions[String(c.championId)];
            const wr = Math.round((c.wins / c.games) * 100);
            return (
              <span key={c.championId} className="inline-flex items-center gap-1 text-white/80">
                {sc && <img src={sc.iconUrl} alt="" className="w-5 h-5 rounded" loading="lazy" />}
                {sc?.name ?? `#${c.championId}`}{" "}
                <span className={wr >= 55 ? "text-good" : wr >= 48 ? "text-white/55" : "text-bad"}>
                  {t("lobby.soloChampStat", { wr, games: c.games })}
                </span>
              </span>
            );
          })}
        </div>
      )}
    </li>
  );
}

const NO_DIVISION = new Set(["MASTER", "GRANDMASTER", "CHALLENGER"]);
function rankText(t: (k: string, o?: Record<string, unknown>) => string, soloRank: string): string {
  const [tier, division = ""] = soloRank.split(" ");
  const name = t(`simpleHome.tiers.${tier.toUpperCase()}`, { defaultValue: tier });
  return NO_DIVISION.has(tier.toUpperCase()) ? name : `${name} ${division}`.trim();
}

function Choose({ db, myRole, myLocked, suggestions, counters, enemyKeys, calls, noLaneMode, bannedKeys, allyKeys, enemySummonerIds }: Props) {
  const { t } = useTranslation();
  const bans = useBanSuggestions({
    db,
    role: noLaneMode ? null : myRole,
    bannedKeys,
    pickedKeys: [...allyKeys, ...enemyKeys],
    enemySummonerIds,
    enemyKeys,
  });
  const picks = myLocked ? [] : suggestions.slice(0, SHOWN_PICKS);
  if (picks.length === 0 && bans.length === 0 && calls.length === 0) return null;
  const nameOf = (k: string) => db.champions[k]?.name ?? k;
  const reasonOf = (s: ScoredSuggestion): string => {
    const beaten = enemyKeys.filter((e) =>
      counters.some(
        (c) => c.championKey === s.champion.key && c.vsChampionKey === e && c.sampleSize >= MIN_COUNTER_GAMES && c.winRate >= BEATS_WR
      )
    );
    const parts: string[] = [];
    if (beaten.length > 0) parts.push(t("sel.beats", { list: beaten.slice(0, 2).map(nameOf).join(t("sel.and")) }));
    else if (s.breakdown.lane)
      parts.push(t("sel.vsLane", { wr: Math.round(s.breakdown.lane.winRate * 100), name: nameOf(s.breakdown.lane.opponentKey) }));
    const why = REASON_KEYS.find((k) => s.reasons.includes(k));
    if (why) parts.push(t(why));
    return parts.join(" · ");
  };
  return (
    <section className="rounded-2xl bg-bg-elev/60 border border-border-subtle p-4" data-testid="sel-choose">
      <p className={`${SECTION} mb-1`}>{t("sel.choose")}</p>
      <ul>
        {picks.map((s, i) => (
          <li key={s.champion.key} className={`${ROW} flex items-center gap-2`} data-testid="sel-pick">
            <img src={s.champion.iconUrl} alt="" className="w-7 h-7 rounded shrink-0" loading="lazy" />
            <span className="text-white/40 tabular-nums">{i + 1}.</span>
            <span className="font-semibold text-white">{s.champion.name}</span>
            <span className="text-white/55 min-w-0">{reasonOf(s) && `· ${reasonOf(s)}`}</span>
          </li>
        ))}
        {bans.length > 0 && (
          <li className={`${ROW} flex items-center gap-2 flex-wrap`} data-testid="sel-bans">
            <span className="text-white/55">{t("sel.ban")}</span>
            {bans.map((b) => (
              <span key={b.championKey} className="inline-flex items-center gap-1 text-white/85" title={b.reason}>
                <img src={b.iconUrl} alt="" className="w-6 h-6 rounded grayscale" loading="lazy" />
                {b.championName}
              </span>
            ))}
          </li>
        )}
        {calls.map((c) => (
          <li key={`${c.action}-${c.champion.key}`} className={`${ROW} flex items-center gap-2 flex-wrap`} data-testid="sel-call">
            <span className={`text-[11px] px-1.5 rounded ${c.action === "ban" ? "bg-bad/15 text-bad" : "bg-good/15 text-good"}`}>
              {t("sel.coach")}
            </span>
            <img src={c.champion.iconUrl} alt="" className="w-6 h-6 rounded shrink-0" loading="lazy" />
            <span className="text-white/85">
              {t(c.action === "ban" ? "teamMode.ban" : "teamMode.take", {
                champion: c.champion.name,
                rival: c.rival,
                games: c.games,
                wr: c.wr,
                by: c.by,
              })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Most blind picks shown. */
const SHOWN_BLIND = 8;

/** Allies already picked and their lane (champ select position, else the champion's usual one). */
function pickedAllies(db: ChampionDb, session: LcuChampSelectSession | null, meCell: number | null, allyKeys: string[]): PickedAlly[] {
  const usual = (key: string) => CHAMPION_ROLES[db.champions[key]?.id ?? ""]?.[0] ?? null;
  const rows = session
    ? session.myTeam
        .filter((p) => p.cellId !== meCell && p.championId > 0)
        .map((p) => ({ key: String(p.championId), role: (p.assignedPosition?.toUpperCase() as Role) || usual(String(p.championId)) }))
    : allyKeys.map((key) => ({ key, role: usual(key) }));
  return rows.filter((a): a is PickedAlly => !!a.role && ORDER.includes(a.role));
}

// Safe blind picks for your lane (engine/blindPicks): shown until you lock
// and while no enemy has picked a champion for your lane.
function BlindPicks({ db, session, meCell, myRole, myLocked, noLaneMode, allyKeys, enemyKeys, bannedKeys }: Props) {
  const { t, i18n } = useTranslation();
  const enemyInLane = inferEnemyRoles(enemyKeys.map((k) => db.champions[k]?.id)).includes(myRole);
  const show = !noLaneMode && !!myRole && !myLocked && !enemyInLane;
  const allies = pickedAllies(db, session, meCell, allyKeys).filter((a) => a.role !== myRole);
  const picks = useBlindPicks(db, myRole, [...allyKeys, ...enemyKeys, ...bannedKeys], allies, show);
  if (!show) return null;
  const pct = (x: number) => x.toLocaleString(i18n.language, { maximumFractionDigits: 1 });
  const nameOf = (key: string) => db.champions[key]?.name ?? key;
  return (
    <section className="rounded-2xl bg-bg-elev/60 border border-border-subtle p-4" data-testid="sel-blind">
      <p className={`${SECTION} mb-1`} title={t("sel.blind.rule")}>
        {t("sel.blind.title")}
      </p>
      {picks === null && <p className="text-xs text-white/40">{t("sel.blind.loading")}</p>}
      {picks?.length === 0 && <p className="text-xs text-white/40">{t("sel.blind.none")}</p>}
      <ul>
        {picks?.slice(0, SHOWN_BLIND).map((p) => {
          const champ = db.champions[p.championKey];
          if (!champ) return null;
          return (
            <li key={p.championKey} className={`${ROW} flex items-center gap-2 flex-wrap`} data-testid="sel-blind-pick">
              <img src={champ.iconUrl} alt="" className="w-7 h-7 rounded shrink-0" loading="lazy" />
              <span className="font-semibold text-white">{champ.name}</span>
              <span className="text-white/55">
                · {t("sel.blind.stats", { wr: Math.round(p.winRate * 100), pr: pct(p.pickRate * 100) })}
              </span>
              {p.synergy && (
                <span className="text-[11px] px-1.5 rounded bg-good/15 text-good">
                  {t("sel.blind.synergy", { name: nameOf(p.synergy.allyKey), wr: Math.round(p.synergy.winRate) })}
                </span>
              )}
              <span className={`text-xs ${p.worstCounter ? "text-white/45" : "text-meh"}`}>
                {p.worstCounter
                  ? t("sel.blind.worst", { name: nameOf(String(p.worstCounter.opponentId)), wr: Math.round(p.worstCounter.winRate) })
                  : t("sel.blind.unchecked")}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Plan({ db, allyKeys, enemyKeys, myRole, myChampionKey, myLocked, suggestions, team }: Props) {
  const { t } = useTranslation();
  if (allyKeys.length === 0 && enemyKeys.length === 0) return null;
  const side = (keys: string[]) => {
    if (keys.length === 0) return "";
    const prof = profileTeam(db, keys);
    const physical = prof.adShare >= prof.apShare;
    const pct = Math.round(Math.max(prof.adShare, prof.apShare) * 100);
    const cc = profileEnemyComp(db, keys).hardCC;
    return `${t(physical ? "sel.dmgPhysical" : "sel.dmgMagic", { pct })}, ${t(cc >= 3 ? "sel.ccHigh" : cc >= 2 ? "sel.ccMid" : "sel.ccLow")}`;
  };
  // What the team lacks, and who covers it: in team mode a free teammate with
  // a main of that kind; solo, your best pick of that kind if you haven't locked.
  const teamChamps = allyKeys.map((k) => db.champions[k]).filter((c): c is Champion => !!c);
  let gaps: Archetype[];
  let covers: Array<{ kind: Archetype; who: string; champ: string }> = [];
  if (team?.style) {
    gaps = teamChamps.length < 5 ? styleGaps(team.style, teamChamps) : [];
    covers = gapPicks(gaps, team.pools, team.freeIds, team.takenKeys, team.roles).map((g) => ({
      kind: g.kind,
      who: g.player,
      champ: g.champion.name,
    }));
  } else {
    gaps = allyKeys.length > 0 ? [...detectMissingArchetypes(db, allyKeys)] : [];
    if (!myLocked) {
      for (const kind of gaps) {
        const s = suggestions.find((x) => x.champion.archetypes?.includes(kind));
        if (s) {
          covers.push({ kind, who: t("sel.you"), champ: s.champion.name });
          break;
        }
      }
    }
  }
  const win = deriveWinConditions({ db, myChampionKey, myRole, allyKeys, enemyKeys }).sort((a, b) => a.priority - b.priority)[0];
  const us = side(allyKeys);
  const them = side(enemyKeys);
  return (
    <section className="rounded-2xl bg-bg-elev/60 border border-border-subtle p-4" data-testid="sel-plan">
      <p className={`${SECTION} mb-1`}>{t("sel.plan")}</p>
      <div className={ROW}>
        {us && (
          <>
            {t("sel.us")}: <span className="font-semibold text-white">{us}</span>
          </>
        )}
        {them && (
          <span className="text-white/55">
            {us && " · "}
            {t("sel.them")}: {them}
          </span>
        )}
      </div>
      <div className={ROW}>
        {gaps.length === 0 ? (
          <span className="text-good">{t("sel.complete")}</span>
        ) : (
          <>
            {t("sel.missing")}{" "}
            {gaps.map((g, i) => {
              const c = covers.find((x) => x.kind === g);
              return (
                <span key={g}>
                  {i > 0 && ", "}
                  <span className="text-bad">{t(`comp.archetype.${g}`).toLowerCase()}</span>
                  {c && <span className="text-white/70"> → {t("sel.covers", { who: c.who, champ: c.champ })}</span>}
                </span>
              );
            })}
          </>
        )}
      </div>
      {win && <div className={`${ROW} text-white/80`}>{t(win.key, win.params)}</div>}
    </section>
  );
}
