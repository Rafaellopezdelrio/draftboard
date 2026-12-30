import { useEffect, useMemo, useState } from "react";
import { isRemake } from "../engine/remake";
import { useTranslation } from "react-i18next";
import { recentMatches, type MatchRow } from "../services/matchRepo";
import { detectWeakestArea } from "../engine/trendsEngine";
import { analyzeLeaks, summarizeLeakForAi } from "../engine/leakEngine";
import { analyzeProgress, summarizeProgressForAi } from "../engine/progressEngine";
import { rollingWinRate } from "../engine/profileStats";
import { recordLeak } from "../services/leakMemory";
import { currentAccount } from "../services/currentAccount";
import { buildPlaystyleProfile, getArchetypeMeta } from "../engine/playstyleEngine";
import {
  bracketForTier,
  bracketLabel,
  benchmarkStats,
  type BenchmarkKey,
  type BenchmarkVerdict,
} from "../engine/rankBenchmarks";
import type { ChampionDb, Role } from "../types/champion";
import { usePrefsStore } from "../state/prefsStore";
import { aiTrendsAnalysis } from "../services/aiCoach";
import { aiReady } from "../services/aiProvider";
import { useAiGate } from "../services/aiGate";
import { AiOffNotice } from "./ui/AiOffNotice";
import { useEscape } from "../hooks/useKeyboardShortcuts";
import { EmptyState } from "./ui/EmptyState";
import { DraftAdherencePanel } from "./DraftAdherencePanel";
import { SparkLine } from "./ui/SparkLine";
import { queueName } from "./ui/queueName";
import { ARENA_QUEUE_IDS } from "../data/queueNames";
import { AiCoachDialog } from "./coach/AiCoachDialog";
import { TrendingUp } from "lucide-react";

interface Props {
  db: ChampionDb;
  onClose: () => void;
  /** Riot tier name (e.g. "GOLD") for rank-relative benchmarks; null when
   *  the LCU isn't connected — benchmarks fall back to a median bracket. */
  rankTier?: string | null;
}

/** Fewer games than this and there is nothing worth showing. */
const MIN_GAMES = 5;
/** "Cómo vas" compares the last N games with the N before. */
const PROGRESS_WINDOW = 20;
/** Games the AI coach reads. */
const AI_GAMES = 15;

const SECTION = "iv-panel p-4 flex flex-col gap-2";
const LABEL = "text-[11px] uppercase tracking-widest text-white/45 font-semibold";

const LANE_ROLES = new Set<Role>(["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"]);

function dominantRole(matches: MatchRow[]): Role | null {
  const counts = new Map<Role, number>();
  for (const m of matches) {
    if (LANE_ROLES.has(m.position as Role)) {
      counts.set(m.position as Role, (counts.get(m.position as Role) ?? 0) + 1);
    }
  }
  let best: Role | null = null;
  let bestN = 0;
  for (const [r, n] of counts) {
    if (n > bestN) {
      bestN = n;
      best = r;
    }
  }
  return best;
}

function fmtBench(key: BenchmarkKey, v: number): string {
  return key === "cspm" ? v.toFixed(1) : v.toFixed(2);
}
// ✓ / ✗ say "better / worse than your rank" whichever way the number moves
// (fewer deaths is better), so nobody has to work out what an arrow means.
function benchArrow(verdict: BenchmarkVerdict): string {
  return verdict === "above" ? "✓" : verdict === "below" ? "✗" : "≈";
}
const ROLE_KEY: Record<string, string> = {
  TOP: "top",
  JUNGLE: "jungle",
  MIDDLE: "mid",
  BOTTOM: "adc",
  UTILITY: "support",
};
function benchColor(verdict: BenchmarkVerdict): string {
  return verdict === "above" ? "text-good" : verdict === "below" ? "text-bad" : "text-white/40";
}

const ROLE_OPTIONS: Array<{ value: Role | "ALL"; labelKey: string }> = [
  { value: "ALL", labelKey: "trends.role.all" },
  { value: "TOP", labelKey: "trends.role.top" },
  { value: "JUNGLE", labelKey: "trends.role.jungle" },
  { value: "MIDDLE", labelKey: "trends.role.mid" },
  { value: "BOTTOM", labelKey: "trends.role.adc" },
  { value: "UTILITY", labelKey: "trends.role.support" },
];

// Ranked queues get their name in the app's language (queueName); the rest
// are game-mode names players know as they are.
const QUEUE_OPTIONS: Array<{ value: number | "ALL"; label?: string }> = [
  { value: "ALL" },
  { value: 420 },
  { value: 440 },
  { value: 710 },
  { value: 400, label: "Normal Draft" },
  { value: 430, label: "Normal Blind" },
  { value: 490, label: "Quickplay" },
  { value: 450, label: "ARAM" },
  { value: 1700, label: "Arena" },
  { value: 900, label: "URF" },
  { value: 1300, label: "Nexus Blitz" },
  { value: 1400, label: "Spellbook" },
];

/** Opening the page moves keyboard focus to its title, so Tab carries on inside it. */
const focusOnMount = (el: HTMLElement | null) => el?.focus();

export function TrendsView({ db, onClose, rankTier }: Props) {
  const { t } = useTranslation();
  const [matches, setMatches] = useState<MatchRow[]>([]);
  // Whose games these are: the leak found in them is remembered for that account.
  const [account, setAccount] = useState<string | null>(null);
  const [role, setRole] = useState<Role | "ALL">("ALL");
  const [queue, setQueue] = useState<number | "ALL">("ALL");
  const aiEnabled = usePrefsStore((s) => s.prefs.aiCoachEnabled);
  const aiProvider = usePrefsStore((s) => s.prefs.aiProvider);
  const apiKey = usePrefsStore((s) =>
    s.prefs.aiProvider === "groq"
      ? s.prefs.groqApiKey
      : s.prefs.aiProvider === "gemini"
        ? s.prefs.geminiApiKey
        : s.prefs.anthropicApiKey
  );
  const aiLang = usePrefsStore((s) => s.prefs.aiCoachLanguage);
  // Groq works without a personal key through Draftboard's server.
  const aiUsable = aiReady(aiProvider, apiKey, usePrefsStore((s) => s.prefs.riotProxyUrl));
  const [aiText, setAiText] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const gate = useAiGate();
  const [aiErr, setAiErr] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  // Esc closes the AI window first, not the whole page.
  useEscape(onClose, !aiOpen);

  useEffect(() => {
    void Promise.all([recentMatches(200), currentAccount()]).then(([rows, who]) => {
      setMatches(rows);
      setAccount(who);
    });
  }, []);

  const filtered = useMemo(() => {
    return matches.filter(
      (m) =>
        !isRemake(m) &&
        (role === "ALL" || m.position === role) &&
        (queue === "ALL" || m.queueId === queue || (queue === 1700 && ARENA_QUEUE_IDS.has(m.queueId)))
    );
  }, [matches, role, queue]);

  // Summary numbers over every filtered game.
  const summary = useMemo(() => {
    const wins = filtered.filter((m) => m.win).length;
    const k = filtered.reduce((s, m) => s + m.kills + m.assists, 0);
    const d = filtered.reduce((s, m) => s + m.deaths, 0);
    const farmers = filtered.filter((m) => m.position !== "UTILITY");
    const farmMin = farmers.reduce((s, m) => s + m.durationSec / 60, 0);
    return {
      wins,
      losses: filtered.length - wins,
      kda: k / Math.max(1, d),
      cspm: farmMin > 0 ? farmers.reduce((s, m) => s + m.cs, 0) / farmMin : null,
    };
  }, [filtered]);
  // Win % over each run of 10 games, oldest to newest.
  const winLine = useMemo(() => rollingWinRate(filtered, 10, 60), [filtered]);

  const weakest = detectWeakestArea(filtered);
  // Cross-game leak: what statistically separates wins from losses across the
  // whole filtered sample. Supersedes the single-threshold `weakest` box when
  // there are enough games on both sides.
  const leak = useMemo(() => analyzeLeaks(filtered), [filtered]);
  // Direction of travel: the last games against the same number before them.
  const progress = useMemo(() => analyzeProgress(filtered, PROGRESS_WINDOW), [filtered, t]);
  // Persist the current #1 leak to AI memory (so the coach references it across
  // sessions) and surface a note when it has shifted since last time.
  const [leakProgress, setLeakProgress] = useState<string | null>(null);
  useEffect(() => {
    if (!leak) {
      setLeakProgress(null);
      return;
    }
    let cancelled = false;
    recordLeak(leak, account).then((p) => {
      if (!cancelled) setLeakProgress(p);
    });
    return () => {
      cancelled = true;
    };
  }, [leak, account]);

  // Rank-relative benchmarks: aggregate per-minute stats vs an estimated
  // baseline for the player's bracket + role.
  const benchmarks = useMemo(() => {
    if (filtered.length < 5) return null;
    const benchRole: Role | null = role !== "ALL" ? role : dominantRole(filtered);
    if (!benchRole) return null;
    // Only games in the benchmarked role (drops ARAM/Arena, whose position is
    // "") and no remakes, so they don't skew the per-minute averages.
    const sample = filtered.filter((m) => m.position === benchRole && m.durationSec >= 300);
    if (sample.length < 5) return null;
    let sumMin = 0,
      sumCS = 0,
      sumD = 0,
      sumK = 0,
      sumA = 0,
      sumVis = 0,
      visMin = 0;
    for (const m of sample) {
      const min = m.durationSec / 60;
      sumMin += min;
      sumCS += m.cs;
      sumD += m.deaths;
      sumK += m.kills;
      sumA += m.assists;
      if (m.visionScore != null) {
        sumVis += m.visionScore;
        visMin += min;
      }
    }
    if (sumMin === 0) return null;
    const bracket = bracketForTier(rankTier);
    return {
      bracket,
      role: benchRole,
      // Deaths read per game elsewhere on this page: the rank's per-minute
      // figure is scaled by the player's own average game length.
      avgMin: sumMin / sample.length,
      list: benchmarkStats({
        bracket,
        role: benchRole,
        cspm: sumCS / sumMin,
        vspm: visMin > 0 ? sumVis / visMin : null,
        dpm: sumD / sumMin,
        kda: (sumK + sumA) / Math.max(1, sumD),
      }),
    };
  }, [filtered, role, rankTier, t]);

  async function runAi() {
    setAiOpen(true);
    setAiLoading(true);
    setAiErr(null);
    try {
      const summaryGames = filtered.slice(0, AI_GAMES).map((m) => {
        const c = db.champions[String(m.championId)];
        return {
          championName: c?.name ?? `#${m.championId}`,
          position: m.position,
          win: m.win,
          kda: `${m.kills}/${m.deaths}/${m.assists}`,
          cspm: m.cs / (m.durationSec / 60),
          durationMin: m.durationSec / 60,
          queueId: m.queueId,
        };
      });
      const profile = buildPlaystyleProfile(filtered);
      const playstyleSummary = profile
        ? `Arquetipo: ${getArchetypeMeta(profile.archetype).label}. ${profile.traits
            .slice(0, 3)
            .join(". ")}. KDA ${profile.metrics.avgKda.toFixed(2)}, CS/min ${profile.metrics.avgCspm.toFixed(
            1
          )}, muertes/min ${profile.metrics.avgDeathsPerMin.toFixed(2)}.`
        : undefined;
      const benchmarkSummary =
        benchmarks && benchmarks.list.length > 0
          ? `Rango ${bracketLabel(benchmarks.bracket)} (${benchmarks.role}): ${benchmarks.list
              .map((b) => `${b.label} ${fmtBench(b.key, b.value)} vs ${fmtBench(b.key, b.expected)} (${b.verdict})`)
              .join("; ")}.`
          : undefined;
      const text = await aiTrendsAnalysis({
        provider: aiProvider,
        apiKey,
        matches: summaryGames,
        leakSummary: leak ? summarizeLeakForAi(leak) : undefined,
        playstyleSummary,
        benchmarkSummary,
        progressSummary: progress ? summarizeProgressForAi(progress) : undefined,
        language: aiLang,
      });
      setAiText(text);
    } catch (e) {
      setAiErr(String(e));
    } finally {
      setAiLoading(false);
    }
  }

  const aiGames = filtered.slice(0, AI_GAMES).length;
  const pct = (n: number) => Math.round((n / Math.max(1, filtered.length)) * 100);

  return (
    <div className="fixed inset-0 z-40 iv-page flex items-start justify-center p-4 pt-6" onClick={onClose}>
      <div
        className="animate-fade-in iv-panel p-4 w-[1040px] max-w-full max-h-full flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-baseline justify-between mb-3">
          <h2 ref={focusOnMount} tabIndex={-1} className="text-[22px] font-semibold text-white tracking-tight">{t("trends.title")}</h2>
          <span className="text-xs text-white/40">{t("trends.matchCount", { count: filtered.length })}</span>
        </div>

        <div className="flex gap-2 mb-3">
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as Role | "ALL")}
            className="bg-bg text-white text-sm px-2 py-1 rounded border border-border-subtle"
          >
            {ROLE_OPTIONS.map((r) => (
              <option key={r.value} value={r.value}>
                {t(r.labelKey)}
              </option>
            ))}
          </select>
          <select
            value={queue}
            onChange={(e) => setQueue(e.target.value === "ALL" ? "ALL" : Number(e.target.value))}
            className="bg-bg text-white text-sm px-2 py-1 rounded border border-border-subtle"
          >
            {QUEUE_OPTIONS.map((q) => (
              <option key={q.value} value={q.value}>
                {q.value === "ALL" ? t("trends.queueAll") : (q.label ?? queueName(t, q.value))}
              </option>
            ))}
          </select>
        </div>

        {/* Everything under the filters scrolls as one, so nothing spills out of the box. */}
        <div className="min-h-0 flex-1 overflow-y-auto pr-1 flex flex-col gap-3" data-testid="trends-scroll">
          {filtered.length < MIN_GAMES ? (
            <EmptyState icon={TrendingUp} title={t("trends.emptyTitle")} detail={t("trends.emptyDetail")} />
          ) : (
            <>
              {/* 1. Summary: the numbers and how the wins have moved. */}
              <section className={SECTION} aria-label={t("trends.summary")} data-testid="trends-summary">
                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <dt className="text-[11px] text-white/45">{t("trends.games")}</dt>
                    <dd className="text-[22px] font-semibold iv-fig text-white">{filtered.length}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-white/45">{t("trends.metric.winrate")}</dt>
                    <dd className="text-[22px] font-semibold iv-fig text-white">
                      {pct(summary.wins)}%{" "}
                      <span className="text-[12px] font-normal">
                        <span className="text-good">{t("profile.winsShort", { n: summary.wins })}</span>{" "}
                        <span className="text-bad">{t("profile.lossesShort", { n: summary.losses })}</span>
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-white/45">{t("trends.metric.kda")}</dt>
                    <dd className="text-[22px] font-semibold iv-fig text-white">{summary.kda.toFixed(2)}</dd>
                  </div>
                  {summary.cspm != null && (
                    <div>
                      <dt className="text-[11px] text-white/45">{t("trends.metric.cspm")}</dt>
                      <dd className="text-[22px] font-semibold iv-fig text-white">{summary.cspm.toFixed(1)}</dd>
                    </div>
                  )}
                </dl>
                {winLine.length >= 2 && (
                  <div className="flex flex-col gap-1 pt-1">
                    <p className="flex justify-between text-[11px] text-white/45">
                      <span>{t("trends.winLine")}</span>
                      <span className="iv-fig">
                        {t("trends.winLineFrom", {
                          from: Math.round(winLine[0]),
                          now: Math.round(winLine[winLine.length - 1]),
                        })}
                      </span>
                    </p>
                    <SparkLine
                      data={winLine}
                      width={900}
                      height={64}
                      baseline={50}
                      color="var(--color-accent)"
                      className="w-full"
                      ariaLabel={t("trends.ariaWinrate")}
                    />
                  </div>
                )}
              </section>

              {/* 2. What makes you lose. */}
              {leak ? (
                <section className={`${SECTION} border border-accent/40`} data-testid="trends-leak">
                  <p className={LABEL}>{t("trends.leakHeader")}</p>
                  <p className="font-medium text-white">
                    {t(leak.headlineKey, {
                      label: leak.macro ? "" : t(leak.topLeak.labelKey),
                      wr: leak.wrPct,
                      games: leak.games,
                    })}
                  </p>
                  {leakProgress && <p className="text-[11px] text-good">📈 {leakProgress}</p>}
                  {!leak.macro && <p className="text-sm text-white/80">{t(leak.topLeak.adviceKey)}</p>}
                  <div className="mt-1 space-y-1.5">
                    {leak.leaks.map((l) => (
                      <div key={l.key}>
                        <div className="flex items-center justify-between text-[12px]">
                          <span className="text-white/80">
                            {t("trends.leakInsight", { label: t(l.labelKey), loss: l.lossFmt, win: l.winFmt })}
                          </span>
                        </div>
                        <div className="h-1.5 bg-white/5 rounded overflow-hidden mt-0.5">
                          <div
                            className={
                              l.severity === "bad" ? "h-full bg-bad/70" : l.severity === "warn" ? "h-full bg-meh/70" : "h-full bg-white/30"
                            }
                            style={{ width: `${Math.min(100, l.effect * 60)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="text-[11px] text-white/45">{t("trends.leakBars")}</p>
                </section>
              ) : (
                weakest && (
                  <section className={`${SECTION} border border-bad/60`}>
                    <p className={LABEL}>
                      {role !== "ALL"
                        ? t("trends.weakestIn", { role: ROLE_KEY[role] ? t(`trends.role.${ROLE_KEY[role]}`) : role })
                        : t("trends.weakestWeek")}
                    </p>
                    <p className="font-medium text-white">{weakest.category}</p>
                    <p className="text-sm text-white/80">{weakest.detail}</p>
                  </section>
                )
              )}

              {/* 3. Against the rank. */}
              {benchmarks && benchmarks.list.length > 0 && (
                <section className={SECTION} data-testid="trends-rank">
                  <p className={LABEL}>
                    {t("trends.vsRank")} · {bracketLabel(benchmarks.bracket)} ·{" "}
                    {ROLE_KEY[benchmarks.role] ? t(`trends.role.${ROLE_KEY[benchmarks.role]}`) : benchmarks.role}{" "}
                    <span className="text-white/30 normal-case">{t("trends.estimated")}</span>
                  </p>
                  <div className="space-y-1">
                    <div className="flex justify-end text-[10px] text-white/35">{t("trends.youVsRank")}</div>
                    {benchmarks.list.map((b) => {
                      const perGame = b.key === "dpm";
                      const show = (v: number) => (perGame ? (v * benchmarks.avgMin).toFixed(1) : fmtBench(b.key, v));
                      return (
                        <div key={b.key} className="flex items-center justify-between text-[12px]">
                          <span className="text-white/70">{perGame ? t("trends.metric.deaths") : b.label}</span>
                          <span className="flex items-center gap-2 tabular-nums">
                            <span className="text-white/85">{show(b.value)}</span>
                            <span className="text-white/35">vs {show(b.expected)}</span>
                            <span className={`${benchColor(b.verdict)} w-3 text-center`}>{benchArrow(b.verdict)}</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* 4. How you are doing: one comparison, said out loud. */}
              {progress && (
                <section className={SECTION} data-testid="trends-progress">
                  <p className={LABEL}>
                    {t("trends.evolution")} ·{" "}
                    <span
                      className={
                        progress.trend === "improving"
                          ? "text-good"
                          : progress.trend === "declining"
                            ? "text-bad"
                            : "text-white/60"
                      }
                    >
                      {progress.trend === "improving"
                        ? t("trends.trendImproving")
                        : progress.trend === "declining"
                          ? t("trends.trendDeclining")
                          : progress.trend === "mixed"
                            ? t("trends.trendMixed")
                            : t("trends.trendStable")}
                    </span>
                  </p>
                  <p className="text-sm text-white/85">{progress.headline}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1">
                    {progress.metrics.map((m) => (
                      <div key={m.key} className="flex items-center justify-between text-[12px]">
                        <span className="text-white/70">{m.label}</span>
                        <span
                          className={`tabular-nums ${
                            m.direction === "up" ? "text-good" : m.direction === "down" ? "text-bad" : "text-white/40"
                          }`}
                        >
                          {/* Before → now; the mark says if that is good (fewer deaths ✓). */}
                          {m.olderFmt} → {m.newerFmt} {m.direction === "up" ? "✓" : m.direction === "down" ? "✗" : "≈"}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* 5. AI coach: the reply opens in its own window. */}
              {aiEnabled && (
                <section className={`${SECTION} sm:flex-row sm:items-center`}>
                  <div className="flex-1 min-w-0">
                    <p className={LABEL}>{t("trends.aiCoach")}</p>
                    <p className="text-[12px] text-white/55">{t("trends.aiIntro", { n: aiGames })}</p>
                    <AiOffNotice />
                  </div>
                  {(aiText || aiErr) && !aiLoading && (
                    <button
                      type="button"
                      onClick={() => setAiOpen(true)}
                      className="text-xs font-semibold px-3 py-1.5 rounded-md text-accent-soft bg-accent/10 hover:bg-accent/20"
                    >
                      {t("coach.aiReopen")}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={runAi}
                    disabled={aiLoading || !aiUsable || gate !== "open"}
                    className="iv-primary text-xs font-semibold px-3 py-1.5 disabled:opacity-50"
                  >
                    {aiLoading ? t("trends.analyzing") : t("trends.analyzeLast", { n: aiGames })}
                  </button>
                </section>
              )}

              <DraftAdherencePanel />
            </>
          )}
        </div>
      </div>
      {aiOpen && (
        <AiCoachDialog
          subtitle={t("trends.aiSubtitle", { n: aiGames })}
          loading={aiLoading}
          error={aiErr}
          response={aiText}
          onRetry={runAi}
          onClose={() => setAiOpen(false)}
        />
      )}
    </div>
  );
}
