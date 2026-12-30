// The simple champ-select screen (ordered layout, 30/11): teams on the left,
// what to pick in the middle, bans and the win chance on the right, then the
// build once you have a champion. Extras fold into "more detail". Pure presentation over data App already computes.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ChampionDb, Role } from "../types/champion";
import type { ScoredSuggestion } from "../engine/suggestionEngine";
import { suggestBans, type BanSuggestion } from "../engine/banEngine";
import { suggestBuildAdaptations } from "../engine/adaptiveBuildEngine";
import { personalMatchupsByRole, type PersonalMatchupStat } from "../services/matchRepo";
import { fetchOpggBuild, topBuild, type OpggBuild } from "../services/opggBuilds";
import { useEnemyMains } from "../hooks/useEnemyMains";
import { useRetryTick } from "../hooks/useRetryTick";
import { useDraftStore } from "../state/draftStore";
import { MatchupBuildCard, laneOpponentKey } from "./build/MatchupBuildCard";
import { ItemIcon } from "./build/icons";
import type { DraftPrediction } from "../engine/draftWinrateEngine";
import { DraftChance, DraftWarnings, SimpleGamePlan, SimplePrepare } from "./SimpleDraftExtras";
import { MomentBar, MoreDetails } from "./SimpleLayout";
import { fitsStyle, orderForTeam, type TeamStyle } from "../engine/teamStyle";

interface Props {
  db: ChampionDb;
  role: Role | null;
  suggestions: ScoredSuggestion[];
  bannedKeys: string[];
  allyKeys: string[];
  enemyKeys: string[];
  enemySummonerIds: number[];
  /** Champion the build is for (locked, hovered or played), if any. */
  buildChampionKey: string | null;
  buildRole: Role | null;
  /** ARAM / Arena: no lanes, no bans. */
  noLaneMode: boolean;
  /** Draft win chance (same as the detailed view badge); null until picks exist. */
  prediction?: DraftPrediction | null;
  /** Team mode: the style the group picked (null outside team mode). */
  teamStyle?: TeamStyle | null;
  /** Team mode card, shown under the moment bar. */
  teamCard?: ReactNode;
  /** Each player's solo queue champions (SoloQRoster). */
  playersCard?: ReactNode;
  onShowDetails: () => void;
}

const TOUR_KEY = "draftboard.simpleTourSeen";
/** Engine reason for the ideal pick of this game outside your champions. */
const BEST_FOR_DRAFT = "suggestions.reason.bestForDraft";

function tourSeen(): boolean {
  try {
    return localStorage.getItem(TOUR_KEY) === "1";
  } catch {
    return true; // no storage: never nag
  }
}

const CARD = "rounded-2xl bg-bg-elev/60 border border-border-subtle p-4 flex flex-col gap-3 min-w-0";
const STEP = "text-[11px] uppercase tracking-[0.14em] text-accent font-bold";
const LABEL = "text-[11px] uppercase tracking-[0.14em] text-white/55 font-bold";

function Row({
  icon,
  name,
  text,
  tag,
  big = false,
}: {
  icon: string;
  name: string;
  text: string;
  tag?: { label: string; tone: "good" | "info" | "meh" };
  big?: boolean;
}) {
  const tone = { good: "bg-good/15 text-good", info: "bg-blue-500/15 text-blue-300", meh: "bg-meh/15 text-meh" };
  return (
    <div
      className={`flex items-center gap-3 p-2.5 rounded-xl border ${
        big ? "bg-accent/10 border-accent/40" : "bg-bg/60 border-border-subtle"
      }`}
    >
      <img src={icon} alt="" className={`${big ? "w-16 h-16" : "w-11 h-11"} rounded-lg shrink-0`} />
      <div className="min-w-0 flex-1">
        <p className={`font-semibold text-white leading-tight ${big ? "text-lg" : "text-sm"}`}>{name}</p>
        <p className="text-xs text-white/60 leading-snug">{text}</p>
      </div>
      {tag && (
        <span className={`shrink-0 text-[11px] font-semibold px-2 py-0.5 rounded-full ${tone[tag.tone]}`}>
          {tag.label}
        </span>
      )}
    </div>
  );
}

/** Generic buy order (no lane opponent known yet): op.gg's best build. */
function GenericBuy({ db, championKey, role }: { db: ChampionDb; championKey: string; role: Role }) {
  const { t } = useTranslation();
  const ddId = db.champions[championKey]?.id;
  const want = ddId ? `${ddId}:${role}` : null;
  const [got, setGot] = useState<{ key: string; build: OpggBuild | null } | null>(null);
  const again = useRetryTick(got?.key === want && !got?.build ? got : null, want);
  useEffect(() => {
    if (!want || !ddId) return;
    let stale = false;
    void fetchOpggBuild(ddId, role).then((build) => {
      if (!stale) setGot({ key: want, build });
    });
    return () => {
      stale = true;
    };
  }, [want, ddId, role, again]);
  const answered = !!want && got?.key === want;
  const build = answered ? got.build : null;
  if (!answered) return <p className="text-xs text-white/45">{t("simple.buyLoading")}</p>;
  // Answered with nothing: say so instead of "loading" forever.
  if (!build) return <p className="text-xs text-white/45">{t("simple.buyUnavailable")}</p>;
  const top = topBuild(build);
  const rows: Array<[string, number[]]> = [
    [t("build.planSlot.start"), top.starter?.ids ?? []],
    [t("simple.buyCore"), top.core?.ids ?? []],
    [t("build.planSlot.boots"), top.boots?.ids.slice(0, 1) ?? []],
  ];
  return (
    <div className="space-y-2" data-testid="simple-generic-buy">
      {rows
        .filter(([, ids]) => ids.length > 0)
        .map(([label, ids]) => (
          <div key={label} className="flex items-center gap-2">
            <span className="text-[10px] uppercase tracking-wider text-white/45 w-12 shrink-0">{label}</span>
            <div className="flex gap-1">
              {Array.from(new Set(ids)).map((id) => (
                <ItemIcon key={id} patch={db.patch} id={id} />
              ))}
            </div>
          </div>
        ))}
      <p className="text-[11px] text-white/45 leading-snug">{t("simple.buyGenericNote")}</p>
    </div>
  );
}

export function SimpleDraftView({
  db,
  role,
  suggestions,
  bannedKeys,
  allyKeys,
  enemyKeys,
  enemySummonerIds,
  buildChampionKey,
  buildRole,
  noLaneMode,
  prediction = null,
  teamStyle = null,
  teamCard = null,
  playersCard = null,
  onShowDetails,
}: Props) {
  const { t } = useTranslation();
  const [matchups, setMatchups] = useState<PersonalMatchupStat[]>([]);
  const enemyMains = useEnemyMains(enemySummonerIds);
  // The player can say who their lane opponent is (the guess fails on flex picks).
  const [chosenOpp, setChosenOpp] = useState<string | null>(null);
  const laneOpp = chosenOpp && enemyKeys.includes(chosenOpp) ? chosenOpp : null;
  const guessedOpp = role && !noLaneMode ? laneOpponentKey(db, role, enemyKeys) : null;
  const shownOpp = laneOpp ?? guessedOpp;
  const [showTour, setShowTour] = useState(() => !tourSeen());
  const closeTour = () => {
    setShowTour(false);
    try {
      localStorage.setItem(TOUR_KEY, "1");
    } catch {
      // ignore: the tour simply shows again next time
    }
  };
  // In champ select the client says how many picks are left; on the manual
  // board, count the empty slots.
  const pickProgress = useDraftStore((s) => s.pickProgress);
  const missingPicks = pickProgress
    ? Math.max(0, pickProgress.total - pickProgress.done)
    : Math.max(0, 10 - allyKeys.length - enemyKeys.length);
  useEffect(() => {
    if (!role) {
      setMatchups([]);
      return;
    }
    let stale = false;
    void personalMatchupsByRole(role).then((m) => {
      if (!stale) setMatchups(m);
    });
    return () => {
      stale = true;
    };
  }, [role]);

  // Champions you know first: a pick you can actually play beats a stronger one you can't.
  const picks = useMemo(() => {
    const comfort = suggestions.filter((s) => s.breakdown.isComfort);
    const rest = suggestions.filter((s) => !s.breakdown.isComfort);
    // Team mode: the group's style first (once your lane rival picked, what
    // fits AND beats them); inside each group, still your champions first.
    const three = orderForTeam([...comfort, ...rest], teamStyle).slice(0, 3);
    // The ideal pick for this game, when it is not one of yours, takes the
    // last slot so the player sees it next to what they play.
    const ideal = suggestions.find((s) => s.reasons.includes(BEST_FOR_DRAFT));
    if (ideal && !three.includes(ideal)) {
      if (three.length < 3) three.push(ideal);
      else three[2] = ideal;
    }
    return three;
  }, [suggestions, teamStyle]);

  const bans = useMemo(
    () =>
      role && !noLaneMode
        ? suggestBans({
            db,
            role,
            matchups,
            bannedKeys,
            pickedKeys: [...allyKeys, ...enemyKeys],
            enemyMains,
            enemyKeys,
            limit: 6,
          })
            // Never tell the player to ban what step 2 tells them to pick.
            .filter((b) => !picks.some((p) => p.champion.key === b.championKey))
            .slice(0, 3)
        : [],
    [db, role, noLaneMode, matchups, bannedKeys, allyKeys, enemyKeys, enemyMains, picks, t]
  );

  const buildChamp = buildChampionKey ? db.champions[buildChampionKey] : undefined;
  const adaptations = useMemo(
    () => (buildChamp ? suggestBuildAdaptations({ db, champion: buildChamp, enemyKeys }) : []),
    [db, buildChamp, enemyKeys, t]
  );

  // Plain-language twin of each engine reason; falls back to the engine text.
  // Once your lane rival picked, say how this champion does against them by
  // name ("vs Darius: you win 54%"), then one more reason.
  const laneLine = (s: ScoredSuggestion) => {
    const lane = s.breakdown.lane;
    const rival = lane ? db.champions[lane.opponentKey]?.name : undefined;
    if (!lane || !rival) return null;
    const pct = Math.round(lane.winRate * 100);
    return t(pct >= 50 ? "simple.why.laneGood" : "simple.why.laneHard", { champ: rival, pct });
  };
  const reasonOf = (s: ScoredSuggestion) => {
    const lane = laneLine(s);
    const rest = otherReasons(s, lane ? 1 : 2);
    return lane ? [lane, rest].filter(Boolean).join(" · ") : rest || t("suggestions.decentPick");
  };
  const otherReasons = (s: ScoredSuggestion, n: number) =>
    s.reasons
      .filter((r) => !(s.breakdown.lane && /\.(counters|hardMatchup)$/.test(r)))
      .slice(0, n)
      .map((r) => {
        // The engine's personal win rate is a literal ("WR 63%"), not a key.
        const wr = /^WR (\d+)%$/.exec(r);
        if (wr) return t("simple.why.winRate", { pct: wr[1] });
        return t(`simple.why.${r.split(".").pop()}`, { defaultValue: t(r) });
      })
      .join(" · ");
  // Same for bans: the numbers say it without "S-tier" or "WR".
  const banWhy = (b: BanSuggestion) => {
    if (b.source === "scout") return t("simple.banWhy.scout");
    if (b.source === "personal" && b.personalGames && b.personalWinRate != null)
      return t("simple.banWhy.personal", {
        lost: Math.round(b.personalGames * (1 - b.personalWinRate)),
        games: b.personalGames,
      });
    if (b.source === "global" && b.globalWinRate != null && b.forRole)
      return t("simple.banWhy.openRole", {
        role: t(`coach.roles.${b.forRole}`),
        wr: Math.round(b.globalWinRate * 100),
      });
    if (b.source === "global" && b.globalWinRate != null)
      return t("simple.banWhy.global", { wr: Math.round(b.globalWinRate * 100) });
    return b.reason;
  };
  const tagOf = (s: ScoredSuggestion, i: number) =>
    i === 0
      ? { label: t("simple.tagBest"), tone: "good" as const }
      : teamStyle && fitsStyle(s.champion, teamStyle)
        ? { label: t("teamMode.fits", { style: t(`teamMode.styles.${teamStyle}.name`) }), tone: "good" as const }
      : s.reasons.includes(BEST_FOR_DRAFT)
        ? { label: t("simple.tagBestForGame"), tone: "info" as const }
        : s.breakdown.isComfort
        ? { label: t("simple.tagKnown"), tone: "info" as const }
        : { label: t("simple.tagNew"), tone: "meh" as const };

  const champName = (k: string) => db.champions[k]?.name ?? "";
  const champIcon = (k: string) => db.champions[k]?.iconUrl;
  const prepare = buildChampionKey && buildRole && buildChamp && (
    <section className={CARD} aria-label={t("simple.buyTitle")} data-testid="simple-prepare-card">
      <h2 className="text-xl font-bold text-white">{t("simple.prepareTitle")}</h2>
      <div className={`grid grid-cols-1 gap-4 ${noLaneMode ? "" : "md:grid-cols-2"}`}>
        {!noLaneMode && <SimplePrepare db={db} champion={buildChamp} role={buildRole} enemyKeys={enemyKeys} />}
        <div className="space-y-2 min-w-0">
          <p className="text-xs text-white/60">{t("simple.buyFor", { name: buildChamp.name })}</p>
          {noLaneMode ? (
            <GenericBuy db={db} championKey={buildChampionKey} role={buildRole} />
          ) : (
            <MatchupBuildCard
              db={db}
              championDdId={buildChamp.id}
              role={buildRole}
              enemyKeys={enemyKeys}
              adaptations={adaptations}
              knownOpponentKey={laneOpp}
              fallback={<GenericBuy db={db} championKey={buildChampionKey} role={buildRole} />}
            />
          )}
        </div>
      </div>
    </section>
  );

  return (
    <div className="space-y-4" data-testid="simple-draft">
      <MomentBar moment="draft">
        {!noLaneMode && allyKeys.length + enemyKeys.length > 0 && (
          <span className="flex items-center gap-2" data-testid="simple-status">
            <span className={`w-2 h-2 rounded-full ${missingPicks > 0 ? "bg-meh animate-pulse" : "bg-good"}`} />
            {missingPicks > 0 ? t("simple.status.waiting", { count: missingPicks }) : t("simple.status.ready")}
          </span>
        )}
      </MomentBar>
      {showTour && (
        <div className="rounded-2xl border border-accent/40 bg-accent/10 px-4 py-3 flex items-start gap-3" data-testid="simple-tour">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-sm font-semibold text-white">{t("simple.tour.title")}</p>
            <p className="text-xs text-white/70 leading-snug">{t("simple.tour.steps")}</p>
            <p className="text-xs text-white/70 leading-snug">{t("simple.tour.extra")}</p>
          </div>
          <button
            type="button"
            onClick={closeTour}
            className="shrink-0 text-xs font-semibold px-3 py-1.5 rounded-full border border-accent/50 text-accent hover:bg-accent/20 transition"
          >
            {t("simple.tour.ok")}
          </button>
        </div>
      )}
      {teamCard}
      {playersCard}
      {!noLaneMode && (
        <DraftWarnings
          db={db}
          allyKeys={allyKeys}
          enemyKeys={enemyKeys}
          bannedKeys={bannedKeys}
          enemyMains={enemyMains}
        />
      )}
      <div className="grid grid-cols-1 md:grid-cols-[1fr_1.6fr_1fr] gap-4">
        <section className={CARD} aria-label={t("simple.teamsTitle")} data-testid="simple-teams">
          <p className={LABEL}>{t("simple.teamsTitle")}</p>
          {!noLaneMode && bannedKeys.length > 0 && (
            <p className="text-xs text-white/70">
              {t("coach.bans")} · {bannedKeys.map(champName).join(", ")}
            </p>
          )}
          {allyKeys.length + enemyKeys.length === 0 ? (
            <p className="text-xs text-white/50">{t("simple.teamsEmpty")}</p>
          ) : (
            <>
              <p className="text-xs font-bold text-accent">{t("simple.yourTeam")}</p>
              {allyKeys.map((k) => (
                <div key={`a${k}`} className="flex items-center gap-2.5 min-w-0">
                  <img src={champIcon(k)} alt="" className="w-8 h-8 rounded-md shrink-0" />
                  <p className="text-sm font-semibold text-white truncate">{champName(k)}</p>
                </div>
              ))}
              <div className="border-t border-white/5" />
              <p className="text-xs font-bold text-bad">{t("simple.enemyTeam")}</p>
              {enemyKeys.map((k) =>
                role && !noLaneMode ? (
                  <button
                    key={`e${k}`}
                    type="button"
                    onClick={() => setChosenOpp(k === laneOpp ? null : k)}
                    aria-pressed={k === shownOpp}
                    title={t("simple.markOpponent", { name: champName(k) })}
                    aria-label={t("simple.markOpponent", { name: champName(k) })}
                    className={`flex items-center gap-2.5 min-w-0 w-full text-left rounded-lg p-1 -m-1 transition ${
                      k === shownOpp ? "bg-accent/10 ring-1 ring-accent" : "hover:bg-bg-hover"
                    }`}
                  >
                    <img src={champIcon(k)} alt="" className="w-8 h-8 rounded-md shrink-0" />
                    <span className="text-sm font-semibold text-white truncate">{champName(k)}</span>
                  </button>
                ) : (
                  <div key={`e${k}`} className="flex items-center gap-2.5 min-w-0">
                    <img src={champIcon(k)} alt="" className="w-8 h-8 rounded-md shrink-0" />
                    <p className="text-sm font-semibold text-white truncate">{champName(k)}</p>
                  </div>
                )
              )}
              {role && !noLaneMode && enemyKeys.length > 0 && (
                <p className="text-[11px] text-white/50 leading-snug mt-auto">
                  {shownOpp ? t("simple.opponentIs", { name: champName(shownOpp) }) : t("simple.opponentPick")}
                </p>
              )}
            </>
          )}
        </section>

        <section className={`${CARD} border-accent/40 p-5`} aria-label={t("simple.pickTitle")}>
          {role && !noLaneMode && <p className={STEP}>{t(`coach.roles.${role}`)}</p>}
          <h2 className="text-2xl font-extrabold text-white">{t("simple.pickTitle")}</h2>
          {picks.length === 0 ? (
            <p className="text-xs text-white/45">{t("suggestions.empty")}</p>
          ) : (
            picks.map((s, i) => (
              <Row
                key={s.champion.key}
                icon={s.champion.iconUrl}
                name={s.champion.name}
                text={reasonOf(s)}
                tag={tagOf(s, i)}
                big={i === 0}
              />
            ))
          )}
          {!role && !noLaneMode && picks.length > 0 && <p className="text-[11px] text-white/45">{t("simple.needRole")}</p>}
          {role && !noLaneMode && !shownOpp && picks.length > 0 && (
            <p className="text-[11px] text-meh leading-snug">{t("simple.blind")}</p>
          )}
        </section>

        <section className={CARD} aria-label={t("simple.banTitle")}>
          <h2 className="text-xl font-bold text-white">{t("simple.banTitle")}</h2>
          {noLaneMode ? (
            <p className="text-xs text-white/45">{t("simple.banNoBans")}</p>
          ) : !role ? (
            <p className="text-xs text-white/45">{t("simple.needRole")}</p>
          ) : bans.length === 0 ? (
            <p className="text-xs text-white/45">{t("simple.banEmpty")}</p>
          ) : (
            bans.map((b) => <Row key={b.championKey} icon={b.iconUrl} name={b.championName} text={banWhy(b)} />)
          )}
          {!noLaneMode && prediction && (
            <div className="mt-auto pt-1">
              <DraftChance prediction={prediction} />
            </div>
          )}
        </section>
      </div>

      {prepare}

      <MoreDetails
        sections={[
          ...(!noLaneMode && allyKeys.length + enemyKeys.length > 0
            ? [
                {
                  id: "plan",
                  title: t("simple.planTitle"),
                  content: (
                    <SimpleGamePlan
                      db={db}
                      myChampionKey={buildChampionKey}
                      myRole={role}
                      allyKeys={allyKeys}
                      enemyKeys={enemyKeys}
                      bare
                    />
                  ),
                },
              ]
            : []),
        ]}
        onShowAll={onShowDetails}
      />
    </div>
  );
}
