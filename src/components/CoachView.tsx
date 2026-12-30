import { aiReady } from "../services/aiProvider";
import { useAiGate } from "../services/aiGate";
import { AiOffNotice } from "./ui/AiOffNotice";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AiCoachDialog } from "./coach/AiCoachDialog";
import { nota } from "./ui/ScoreRing";
import type { Insight } from "../engine/coachEngine";
import { trackFeature } from "../services/reports";
import { computeGpi, type GpiScore } from "../engine/gpiEngine";
import { deriveTopInsight } from "../engine/topInsight";
import { getRiotProxyUrl, type MatchFull, type MatchTimeline } from "../services/riotApi";
import { ranksOf } from "../services/playerRanks";
import { MATCHES_SYNCED_EVENT } from "../services/personalDataSync";
import { gameIdOf, recentMatches, type MatchRow } from "../services/matchRepo";
import { voiceCoach } from "../services/voiceCoach";
import { loadMatchInsights } from "../services/matchInsights";
import { loadSettings } from "../services/settingsRepo";
import type { ChampionDb } from "../types/champion";
import { GpiRadar } from "./GpiRadar";
import { QUEUE_FILTERS, byQueue, type QueueFilter } from "./SimpleHomeView";
import { usePrefsStore } from "../state/prefsStore";
import { aiCoachAnalysis } from "../services/aiCoach";
import { queueLabel } from "../data/queueNames";
import { isRiftQueue } from "../engine/rankBenchmarks";
import { fromMyClient } from "../services/clientAccount";
import { lcuFlexRank, lcuRank } from "../services/lcuPersonalData";
import { useEscape } from "../hooks/useKeyboardShortcuts";
import { useFocusTrap } from "../hooks/useFocusTrap";
import { useRef } from "react";
import { Skeleton, SkeletonRow } from "./ui/Skeleton";
import { Tabs } from "./ui/Tabs";
import { AllStatsTab, BuildTab, FightsTab, MatchHero, Scoreboard, type HeroRank } from "./coach/PostGameParts";
import { lpChanges, scoreAll, type PlayerScore } from "../engine/matchDetail";
import { loadLpHistory } from "../services/lpHistory";
import { cachedMatch } from "../services/matchCache";
import { isRemake, resultOf } from "../engine/remake";
import { RESULT_BG, RESULT_TEXT } from "./ui/gameResult";
import { groupFriends, matesIn, type GameMates } from "../services/friends";

type PostGameTab = "summary" | "scoreboard" | "fights" | "build" | "all";
const UNRANKED = new Set(["", "NONE", "UNRANKED"]);

const COACH_TITLE_ID = "coach-view-title";

// AI answers already given, while the app is open: going back to a game must
// not spend the shared Groq quota again. "Retry" in the window still asks.
const aiAnswers = new Map<string, string>();
const aiKeyOf = (puuid: string, matchId: string, lang: string) => `${puuid}|${gameIdOf(matchId)}|${lang}`;
export const __testOnly_resetAiAnswers = () => aiAnswers.clear();

interface Props {
  db: ChampionDb;
  reviewGameId?: number | null;
  initialMatch?: MatchRow;
  onClose: () => void;
}

export function CoachView({ db, onClose, reviewGameId, initialMatch }: Props) {
  const { t } = useTranslation();
  const [aiOpen, setAiOpen] = useState(false);
  // Esc closes the AI window first, not the whole coach.
  useEscape(onClose, !aiOpen);
  const [matchId, setMatchId] = useState<string | null>(null);
  // Only narrows the strip of games; the review on screen stays.
  const [queue, setQueue] = useState<QueueFilter>("all");
  const announced = useRef(false);
  const [matchFull, setMatchFull] = useState<MatchFull | null>(null);
  const [matchTimeline, setMatchTimeline] = useState<MatchTimeline | null>(null);
  const [insights, setInsights] = useState<Insight[]>([]);
  const [gpi, setGpi] = useState<GpiScore | null>(null);
  const [myPuuid, setMyPuuid] = useState<string | null>(null);
  const [tab, setTab] = useState<PostGameTab>("summary");
  const [rows, setRows] = useState<MatchRow[]>([]);
  const [heroRank, setHeroRank] = useState<HeroRank | null>(null);
  const [scores, setScores] = useState<Map<string, PlayerScore>>(() => new Map());
  const [friends, setFriends] = useState<Set<string>>(() => new Set());
  const [ranks, setRanks] = useState<Map<string, HeroRank>>(() => new Map());
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [historyFailed, setHistoryFailed] = useState(false);
  const matchVersion = useRef(0);
  const [matchOptions, setMatchOptions] = useState<
    Array<{
      id: string;
      championId: number;
      champion: string;
      iconUrl: string;
      win: boolean;
      queueId: number;
      durationSec: number;
    }> | null
  >(null);
  // showGpi pref kept readable for telemetry/future use but no longer
  // gates the radar render — GPI is the killer visual in CoachView and
  // we don't hide it. Kept as a no-op assignment so the pref still
  // appears in DataPrivacy export.
  void usePrefsStore((s) => s.prefs.coachShowGpi);
  const aiEnabled = usePrefsStore((s) => s.prefs.aiCoachEnabled);
  const aiProvider = usePrefsStore((s) => s.prefs.aiProvider);
  const aiKey = usePrefsStore((s) =>
    s.prefs.aiProvider === "groq"
      ? s.prefs.groqApiKey
      : s.prefs.aiProvider === "gemini"
        ? s.prefs.geminiApiKey
        : s.prefs.anthropicApiKey
  );
  // Groq works through the Draftboard proxy without a personal key.
  const aiUsable = aiReady(aiProvider, aiKey, usePrefsStore((st) => st.prefs.riotProxyUrl));
  const aiLang = usePrefsStore((s) => s.prefs.aiCoachLanguage);
  const [aiResponse, setAiResponse] = useState<string>("");
  const [aiLoading, setAiLoading] = useState(false);
  const gate = useAiGate();
  const [aiErr, setAiErr] = useState<string | null>(null);

  useEffect(() => {
    let request = 0;
    async function refresh() {
      const current = ++request;
      const recent = await recentMatches(20).catch(() => null);
      if (current !== request) return;
      setHistoryFailed(!recent);
      if (!recent && !initialMatch) return;
      // The home game may be older than the picker, or now have its Riot id.
      const homeRow = initialMatch && recent?.find((r) => r.matchId === initialMatch.matchId ||
        (initialMatch.matchId.startsWith("LCU_") && gameIdOf(r.matchId) === gameIdOf(initialMatch.matchId)));
      const rows = initialMatch && !homeRow ? [...(recent ?? []), initialMatch] : recent ?? [];
      setRows(rows);
      setMatchOptions(
        rows.map((r) => {
          const c = db.champions[String(r.championId)];
          return {
            id: r.matchId,
            championId: r.championId,
            champion: c?.name ?? `#${r.championId}`,
            iconUrl: c?.iconUrl ?? "",
            win: r.win,
            queueId: r.queueId,
            durationSec: r.durationSec,
          };
        })
      );
      if (reviewGameId !== undefined) {
        const target = rows.find((r) => gameIdOf(r.matchId) === String(reviewGameId));
        // A manual selection wins even when the sync was already in flight.
        // Exception: the client copy of the reviewed game was replaced by
        // Riot's ("LCU_<id>" -> "<PLATFORM>_<id>"), so follow it.
        setMatchId((id) =>
          !id ? target?.matchId ?? null
          : target && !rows.some((r) => r.matchId === id) && gameIdOf(id) === String(reviewGameId) ? target.matchId
          : id);
        return;
      }
      const first = homeRow ?? initialMatch ?? rows.find((r) => !isRemake(r)) ?? rows[0];
      setMatchId((id) => rows.some((r) => r.matchId === id) ? id : first?.matchId ?? null);
    }
    void refresh();
    window.addEventListener(MATCHES_SYNCED_EVENT, refresh);
    return () => {
      request++;
      window.removeEventListener(MATCHES_SYNCED_EVENT, refresh);
    };
  }, [db, reviewGameId, initialMatch]);

  useEffect(() => {
    const version = ++matchVersion.current;
    setLoading(!!matchId);
    setMatchFull(null);
    setErr(null);
    setAiOpen(false);
    setAiLoading(false);
    setAiResponse("");
    setAiErr(null);
    if (!matchId) return;
    (async () => {
      try {
        const { full, timeline, insights, puuid } = await loadMatchInsights(matchId, db);
        // Only the rank of the account whose game this is.
        const rank = await loadSettings()
          .then((c) => (c?.puuid === puuid ? fromMyClient(c, full.queueId === 440 ? lcuFlexRank : lcuRank) : null))
          .catch(() => null);
        if (matchVersion.current !== version) return;
        if (gameIdOf(full.matchId) !== gameIdOf(matchId) || !full.participants.some((p) => p.puuid === puuid)) {
          setErr(t("coach.incomplete"));
          return;
        }
        setMatchFull(full);
        setMatchTimeline(timeline);
        setMyPuuid(puuid);
        setAiResponse(aiAnswers.get(aiKeyOf(puuid, matchId, aiLang)) ?? "");
        setInsights(insights);
        trackFeature("postgame-coach");
        setGpi(computeGpi(full, puuid, rank?.tier ?? null, timeline));
        setScores(scoreAll(full, rank?.tier ?? null, timeline));
        setHeroRank(
          rank && !UNRANKED.has(rank.tier.toUpperCase())
            ? { tier: rank.tier, division: rank.division, lp: rank.leaguePoints }
            : null
        );
      } catch (e) {
        if (matchVersion.current === version) setErr(String(e));
      } finally {
        if (matchVersion.current === version) setLoading(false);
      }
    })();
    return () => { matchVersion.current = version + 1; };
  }, [matchId, db, t]);

  useEffect(() => {
    if (announced.current || !reviewGameId || !matchFull || loading || err || gate !== "open") return;
    if (gameIdOf(matchFull.matchId) !== String(reviewGameId)) return;
    announced.current = true;
    voiceCoach.speak(t("voice.postGameReady"));
  }, [reviewGameId, matchFull, loading, err, gate, t]);

  // Players who were on my team in two or more of these games, read only
  // from the games already kept on this PC (no extra calls to Riot).
  useEffect(() => {
    if (!myPuuid || rows.length === 0) return;
    let alive = true;
    loadSettings()
      .then((cfg) => {
        if (!alive || !cfg?.region) return;
        const games = rows
          .map((r) => cachedMatch(cfg, r.matchId))
          .map((m) => (m ? matesIn(m, myPuuid) : null))
          .filter((g): g is GameMates => g !== null);
        setFriends(new Set(groupFriends(games).friends.map((f) => f.puuid)));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [rows, myPuuid]);

  // The other players' rank, asked to Riot only when the scoreboard opens.
  useEffect(() => {
    setRanks(new Map());
  }, [matchFull]);
  useEffect(() => {
    if (tab !== "scoreboard" || !matchFull) return;
    let alive = true;
    const others = matchFull.participants.map((p) => p.puuid).filter((id) => id && id !== myPuuid);
    loadSettings()
      .then((cfg) => (cfg?.region && (cfg.apiKey || getRiotProxyUrl()) ? ranksOf(cfg, others, matchFull.queueId) : null))
      .then((r) => {
        if (alive && r) setRanks(r);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [tab, matchFull, myPuuid]);

  // The 20-game picker can hide another ranked game between the same two reads.
  const [lpResult, setLpResult] = useState<{ id: string; delta: number | null } | null>(null);
  const lpDelta = lpResult && lpResult.id === matchId ? lpResult.delta : undefined;
  useEffect(() => {
    setLpResult(null);
    if (!matchFull || !myPuuid || !matchId) return;
    const queueId = matchFull.queueId;
    if ((queueId !== 420 && queueId !== 440) || isRemake(matchFull)) return;
    const points = loadLpHistory(myPuuid, queueId === 420 ? "solo" : "flex");
    const none = () => setLpResult({ id: matchId, delta: null });
    if (!points.length) return none();
    let stale = false;
    void recentMatches(null, { queueId, since: points[0].t }).then(history => {
      if (stale) return;
      const games = history.filter(r => r.queueId === queueId);
      setLpResult({ id: matchId, delta: lpChanges(points, games).get(matchId) ?? null });
    }).catch(() => { if (!stale) none(); });
    return () => { stale = true; };
  }, [rows, matchId, matchFull, myPuuid]);

  async function runAi() {
    if (!matchFull || !matchTimeline) return;
    const version = matchVersion.current;
    const cfg = await loadSettings();
    if (matchVersion.current !== version || !cfg?.puuid) return;
    const me = matchFull.participants.find((p) => p.puuid === cfg.puuid);
    if (!me) return;
    const opp = matchFull.participants.find(
      (p) => p.teamId !== me.teamId && p.position === me.position && me.position !== ""
    );
    setAiOpen(true);
    setAiLoading(true);
    setAiErr(null);
    try {
      const myChampName =
        db.champions[String(me.championId)]?.name ?? `#${me.championId}`;
      const oppName = opp
        ? (db.champions[String(opp.championId)]?.name ?? `#${opp.championId}`)
        : null;
      const championNamesById = new Map<number, string>();
      for (const c of Object.values(db.champions)) {
        championNamesById.set(Number(c.key), c.name);
      }
      const rank = await fromMyClient(cfg, matchFull.queueId === 440 ? lcuFlexRank : lcuRank);
      if (matchVersion.current !== version) return;
      const text = await aiCoachAnalysis({
        provider: aiProvider,
        apiKey: aiKey,
        match: matchFull,
        timeline: matchTimeline,
        myPuuid: cfg.puuid,
        insights,
        gpi,
        championName: myChampName,
        opponentChampionName: oppName,
        championNamesById,
        rank: rank
          ? { tier: rank.tier, division: rank.division, lp: rank.leaguePoints }
          : null,
        language: aiLang,
      });
      aiAnswers.set(aiKeyOf(cfg.puuid, matchFull.matchId, aiLang), text);
      if (matchVersion.current === version) setAiResponse(text);
    } catch (e) {
      if (matchVersion.current === version) setAiErr(String(e));
    } finally {
      if (matchVersion.current === version) setAiLoading(false);
    }
  }

  const selectedRow = rows.find((row) => row.matchId === matchId);
  const mine = matchFull?.participants.find((p) => p.puuid === myPuuid) ?? null;
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(dialogRef, !aiOpen);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={COACH_TITLE_ID}
      className="fixed inset-0 z-40 iv-page flex items-start justify-center p-4 pt-6"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        className="animate-fade-in w-[1040px] max-w-full max-h-[calc(100vh-40px)] flex flex-col gap-3"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={COACH_TITLE_ID} className="text-[20px] font-semibold text-white">Coach</h2>
        {!!matchOptions?.length && (
          <div className="iv-seg self-start shrink-0" role="group" aria-label={t("simpleHome.queueFilter")}>
            {QUEUE_FILTERS.map((q) => (
              <button key={q} type="button" aria-pressed={queue === q} className="iv-seg-key" onClick={() => setQueue(q)}>
                {t(`simpleHome.queues.${q}`)}
              </button>
            ))}
          </div>
        )}
        {!!matchOptions?.length && !byQueue(matchOptions, queue).length && (
          <p role="status" className="text-xs text-white/70">{t("simpleHome.noQueueGames")}</p>
        )}
        <div className="flex gap-1.5 overflow-x-auto pb-1 shrink-0">
          {matchOptions && byQueue(matchOptions, queue).map((m) => {
            const selected = m.id === matchId;
            const result = resultOf(m);
            return (
              <button
                key={m.id}
                onClick={() => setMatchId(m.id)}
                className={`relative overflow-hidden flex items-center gap-2 pl-2.5 pr-3 py-1.5 rounded-lg text-left text-xs shrink-0 w-[150px] transition-colors ${
                  selected ? "bg-accent/20 ring-1 ring-accent/60" : "iv-panel hover:bg-white/[0.05]"
                }`}
                title={`${m.champion} · ${queueLabel(m.queueId)} · ${Math.round(m.durationSec / 60)}min`}
              >
                <span className={`absolute left-0 inset-y-0 w-[3px] ${RESULT_BG[result]}`} aria-hidden="true" />
                {m.iconUrl && <img src={m.iconUrl} alt={m.champion} className="w-7 h-7 rounded-md" />}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-white">{m.champion}</p>
                  <p className={`truncate ${RESULT_TEXT[result]}`}>
                    {result === "remake" ? t("coach.remakeShort") : t(m.win ? "simpleHome.winShort" : "simpleHome.lossShort")} · {queueLabel(m.queueId)}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        {!matchId && (
          <div className="py-4 text-sm text-white/80">
            {historyFailed ? <p role="alert">{t("coach.historyFailed")}</p> : (
              <>
                <p role="status">{t(reviewGameId !== undefined || !matchOptions ? "coach.waiting" : "coach.noMatches")}</p>
                {reviewGameId !== undefined && <p>{t(reviewGameId ? "coach.pendingMatch" : "coach.unknownMatch")}</p>}
              </>
            )}
          </div>
        )}
        {loading && (
          // Layout-stable skeleton mirroring real coach result shape:
          // 2 KPI rows + 3-line summary + bullet list. Less jumpy than
          // a single "Analizando..." line that's instantly replaced by
          // a tall report.
          <div className="space-y-3" aria-busy="true" aria-live="polite">
            <div className="grid grid-cols-3 gap-2">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
            <Skeleton rows={3} className="h-3 w-full" />
            <div className="space-y-2 mt-2">
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          </div>
        )}
        {err && (
          <div role="alert" className="py-4 text-sm text-white/80">
            {selectedRow && (
              <p>
                {db.champions[String(selectedRow.championId)]?.name ?? `#${selectedRow.championId}`} · {queueLabel(selectedRow.queueId)}
                {" · "}{t(selectedRow.win ? "coach.resultWin" : "coach.resultLoss")}
                {" · "}{selectedRow.kills}/{selectedRow.deaths}/{selectedRow.assists}
              </p>
            )}
            <p>{t("coach.analysisFailed")}</p>
            <p className="text-bad">{err}</p>
          </div>
        )}

        {!loading && !err && matchFull && mine && (
          <div className="overflow-y-auto space-y-3 min-h-0">
            <MatchHero
              match={matchFull}
              me={mine}
              champs={db.champions}
              patch={db.patch}
              scores={scores}
              rank={heroRank}
              lpChange={lpDelta}
            />
            <Tabs
              ariaLabel={t("coach.tabs.label")}
              active={tab}
              onChange={setTab}
              tabs={[
                { value: "summary", label: t("coach.tabs.summary") },
                { value: "scoreboard", label: t("coach.tabs.scoreboard") },
                { value: "fights", label: t("coach.tabs.fights") },
                { value: "build", label: t("coach.tabs.build") },
                { value: "all", label: t("coach.tabs.all") },
              ]}
            />
            {tab === "scoreboard" && (
              <Scoreboard
                match={matchFull}
                me={mine}
                champs={db.champions}
                patch={db.patch}
                scores={scores}
                friends={friends}
                rank={heroRank}
                ranks={ranks}
              />
            )}
            {tab === "fights" && <FightsTab match={matchFull} timeline={matchTimeline} me={mine} champs={db.champions} />}
            {tab === "build" && <BuildTab match={matchFull} timeline={matchTimeline} me={mine} patch={db.patch} />}
            {tab === "all" && <AllStatsTab match={matchFull} me={mine} champs={db.champions} />}
            {tab === "summary" && (
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-3 items-start">
            <div className="space-y-3 min-w-0">
            {/* Top Insight card — surfaces the weakest GPI axis with a
              * concrete tip. Renders ABOVE the radar so the user gets
              * the actionable advice first, then dives into the
              * detailed visual breakdown. Card is skipped entirely when
              * GPI is healthy (all axes > 65), so it only appears when
              * there's something meaningful to coach. */}
            {(() => {
              const insight = deriveTopInsight(gpi);
              if (!insight) return null;
              const sevPalette = {
                critical: "border-bad/60 bg-bad/10",
                "needs-work": "border-meh/50 bg-meh/10",
                okay: "border-border-subtle bg-bg-card",
              }[insight.severity];
              const sevColor = {
                critical: "text-bad",
                "needs-work": "text-meh",
                okay: "text-white/70",
              }[insight.severity];
              return (
                <div className={`border rounded p-3 ${sevPalette}`}>
                  <div className="flex items-baseline justify-between mb-1.5">
                    <p className={`text-[10px] uppercase tracking-widest font-semibold ${sevColor}`}>
                      ⚡ {t("coach.topInsight")}
                    </p>
                    <span className={`text-[10px] uppercase tracking-wider ${sevColor}`}>
                      {t(insight.labelKey)} · {nota(insight.score)}/10
                    </span>
                  </div>
                  <p className="text-sm text-white leading-snug mb-1">{t(insight.tipKey)}</p>
                  {insight.secondaryTipKey && insight.secondaryAreaKey && (
                    <p className="text-[11px] text-white/55 leading-snug pt-1 border-t border-white/5">
                      {t("coach.secondaryPrefix", {
                        area: t(insight.secondaryAreaKey).toLowerCase(),
                      })}{" "}
                      {t(insight.secondaryTipKey)}
                    </p>
                  )}
                </div>
              );
            })()}

            {!isRiftQueue(matchFull.queueId) ? (
              // ARAM / Arena / URF: the engines skip these games on purpose.
              <p className="text-white/50 text-center py-4">{t("coach.riftOnly")}</p>
            ) : insights.length === 0 ? (
              <p className="text-white/50 text-center py-4">
                {t("coach.cleanGame")}
              </p>
            ) : (
              insights.map((ins, i) => <InsightCard key={i} insight={ins} />)
            )}
            </div>
            <div className="space-y-3 min-w-0">
            {/* GPI radar — always shown when available. Previously gated
              * on `showGpi` pref which defaulted to ON anyway; the gate
              * just left users confused when they accidentally toggled
              * it off. The radar is the single most useful visual in
              * CoachView so we don't hide it. */}
            {gpi && (
              <div className="iv-panel p-3">
                <GpiRadar score={gpi} />
              </div>
            )}

            {aiEnabled && (
              <div className="iv-panel p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-[14px] font-semibold text-white">AI Coach</h3>
                  <button
                    onClick={() => (aiResponse ? setAiOpen(true) : void runAi())}
                    disabled={aiLoading || !aiUsable || (gate !== "open" && !aiResponse)}
                    className="iv-primary text-xs font-semibold px-3 py-1.5 disabled:opacity-50"
                  >
                    {aiLoading ? t("coach.aiAnalyzing") : t("coach.aiAnalyze")}
                  </button>
                </div>
                <AiOffNotice />
                {!aiUsable && (
                  <p className="text-xs text-meh">
                    {t("coach.apiKeyHint", { provider: aiProvider })}
                  </p>
                )}
                {(aiResponse || aiErr) && !aiLoading && (
                  <button
                    onClick={() => setAiOpen(true)}
                    className="w-full text-xs font-semibold px-3 py-1.5 rounded-md text-accent-soft bg-accent/10 hover:bg-accent/20"
                  >
                    {t("coach.aiReopen")}
                  </button>
                )}
              </div>
            )}
            </div>
            </div>
            )}
          </div>
        )}
      </div>
      {aiOpen && (
        <AiCoachDialog
          subtitle={mine ? (db.champions[String(mine.championId)]?.name ?? null) : null}
          loading={aiLoading}
          error={aiErr}
          response={aiResponse}
          onRetry={runAi}
          onClose={() => setAiOpen(false)}
        />
      )}
    </div>
  );
}

function InsightCard({ insight }: { insight: Insight }) {
  const { t } = useTranslation();
  const colors = {
    bad: "border-bad/60 bg-bad/10",
    warn: "border-meh/60 bg-meh/10",
    good: "border-good/60 bg-good/10",
    info: "border-border-subtle bg-bg-card",
  };
  const icons = { bad: "✗", warn: "!", good: "✓", info: "ℹ" };
  return (
    <div className={`p-3 rounded border ${colors[insight.severity]}`}>
      <div className="flex items-baseline gap-2">
        <span className="text-lg leading-none">{icons[insight.severity]}</span>
        <h4 className="font-medium text-white">{insight.title}</h4>
        <span className="ml-auto text-xs text-white/40 uppercase">
          {t(`coach.categories.${insight.category}`, { defaultValue: insight.category })}
        </span>
      </div>
      <p className="text-sm text-white/80 mt-1">{insight.detail}</p>
      {insight.metric && (
        <p className="text-xs text-white/50 mt-1">{insight.metric}</p>
      )}
      {insight.action && (
        <p className="text-sm text-accent mt-2">→ {insight.action}</p>
      )}
    </div>
  );
}
