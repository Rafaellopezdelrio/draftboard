// 7-day improvement plan generator + history of past plans.

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  recentLessonPlans,
  saveLessonPlan,
  markLessonPlanCompleted,
  archivedLessonPlans,
  assignLessonPlan,
  type LessonPlan,
} from "../services/lessonPlanRepo";
import { aiLessonPlan } from "../services/aiCoach";
import { aiReady } from "../services/aiProvider";
import { useAiGate } from "../services/aiGate";
import { AiOffNotice } from "./ui/AiOffNotice";
import { recentMatches } from "../services/matchRepo";
import { currentAccount } from "../services/currentAccount";
import {
  buildPlaystyleProfile,
  getArchetypeMeta,
} from "../engine/playstyleEngine";
import { detectWeakestArea } from "../engine/trendsEngine";
import { usePrefsStore } from "../state/prefsStore";
import { useEscape } from "../hooks/useKeyboardShortcuts";
import { useFocusTrap } from "../hooks/useFocusTrap";
import { useRef } from "react";
import { Skeleton } from "./ui/Skeleton";

const LESSONPLAN_TITLE_ID = "lessonplan-view-title";
import type { ChampionDb } from "../types/champion";
import { Tabs } from "./ui/Tabs";
import { Panel } from "./ui/Panel";
import { Archive, Sparkles, Calendar, Check, Target, BookOpen } from "lucide-react";
import { UnownedArchive } from "./UnownedArchive";
import { EmptyState } from "./ui/EmptyState";
import { played } from "../engine/remake";
import { mainRole } from "../engine/profileStats";
import { parsePlan } from "../engine/lessonPlanParse";
import { PlanDays, loadDoneDays } from "./lessonPlan/PlanDays";

interface Props {
  db: ChampionDb;
  onClose: () => void;
}

type Tab = "current" | "history" | "archive";
/** A plan covers seven days. */
const PLAN_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function LessonPlanView({ db, onClose }: Props) {
  const { t } = useTranslation();
  useEscape(onClose);
  const provider = usePrefsStore((s) => s.prefs.aiProvider);
  const apiKey = usePrefsStore((s) =>
    s.prefs.aiProvider === "groq"
      ? s.prefs.groqApiKey
      : s.prefs.aiProvider === "gemini"
        ? s.prefs.geminiApiKey
        : s.prefs.anthropicApiKey
  );
  const lang = usePrefsStore((s) => s.prefs.aiCoachLanguage);
  // Groq works keyless through the proxy, so a missing key alone is not a block.
  const ready = aiReady(provider, apiKey, usePrefsStore((s) => s.prefs.riotProxyUrl));

  const gate = useAiGate();
  const [tab, setTab] = useState<Tab>("current");
  const [past, setPast] = useState<LessonPlan[]>([]);
  const [archived, setArchived] = useState<LessonPlan[]>([]);
  // Saved plans start as a clamped preview; these are the ones opened whole.
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const toggleExpanded = (key: number) =>
    setExpanded((old) => {
      const next = new Set(old);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const [text, setText] = useState("");
  // Id and time of the plan just made, so its days can be ticked right away.
  const [newPlan, setNewPlan] = useState<{ id: number | null; createdTsMs: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    recentLessonPlans(20).then(setPast);
  }, [text]);
  useEffect(() => {
    archivedLessonPlans().then(setArchived);
  }, []);

  // Rafael 24/11: a plan made yesterday looked gone, because the view opened
  // on "Generate new". While the latest plan's week is running, open on it.
  useEffect(() => {
    recentLessonPlans(1)
      .then(([p]) => {
        if (!p || p.completed || Date.now() - p.createdTsMs >= PLAN_WEEK_MS) return;
        setTab("history");
        if (p.id != null) setExpanded(new Set([p.id]));
      })
      .catch(() => {});
  }, []);

  async function generate() {
    if (!ready) {
      setErr(t("lessonPlan.errKey", { provider }));
      return;
    }
    setErr(null);
    setSaveFailed(false);
    setLoading(true);
    setText("");
    try {
      const account = await currentAccount();
      const matches = played(await recentMatches(50));
      if (matches.length < 5) {
        throw new Error(t("lessonPlan.errMinGames"));
      }
      const profile = buildPlaystyleProfile(matches);
      const weakest = detectWeakestArea(matches);
      const archetypeLabel = profile
        ? getArchetypeMeta(profile.archetype).label
        : "Balanceado";
      // Role and the player's own averages keep the plan on their lane and
      // its goals within reach (Rafael 1/12: a jungle main got a mid day).
      const role = mainRole(matches);
      const farmers = matches.filter((m) => m.position !== "UTILITY");
      const farmMin = farmers.reduce((s, m) => s + m.durationSec / 60, 0);
      const withVision = matches.filter((m) => m.visionScore != null);
      const visionMin = withVision.reduce((s, m) => s + m.durationSec / 60, 0);
      const averages = {
        games: matches.length,
        wins: matches.filter((m) => m.win).length,
        deathsPerGame: matches.reduce((s, m) => s + m.deaths, 0) / matches.length,
        cspm: role !== "UTILITY" && farmMin > 0 ? farmers.reduce((s, m) => s + m.cs, 0) / farmMin : null,
        visionPerMin:
          visionMin > 0 ? withVision.reduce((s, m) => s + (m.visionScore ?? 0), 0) / visionMin : null,
      };
      const summary = matches.slice(0, 10).map((m) => {
        const c = db.champions[String(m.championId)];
        return {
          championName: c?.name ?? `#${m.championId}`,
          position: m.position,
          win: m.win,
          kda: `${m.kills}/${m.deaths}/${m.assists}`,
        };
      });
      const result = await aiLessonPlan({
        provider,
        apiKey,
        weakestArea: weakest?.detail ?? null,
        archetype: archetypeLabel,
        recentMatches: summary,
        mainRole: role,
        averages,
        account,
        language: lang,
      });
      // Persist BEFORE setText so the [text] effect below re-runs
      // recentLessonPlans and the new plan shows up immediately. This is the
      // ONLY save (aiLessonPlan no longer saves, it produced duplicates).
      // The archetype is stored as its id and translated when shown.
      const createdTsMs = Date.now();
      const savedId = await saveLessonPlan({
        createdTsMs,
        weakestArea: weakest?.detail ?? null,
        archetype: profile?.archetype ?? "balanced",
        planText: result,
        completed: false,
        account,
      }).then(
        (id) => id,
        // Rafael 24/11: a plan he read was later gone. Never lose one quietly:
        // the plan still shows, with a warning to copy it.
        () => null
      );
      setSaveFailed(savedId == null);
      setNewPlan({ id: savedId || null, createdTsMs });
      setText(result);
    } catch (e) {
      setErr(String(e));
    } finally {
      setLoading(false);
    }
  }

  async function completePlan(id: number) {
    await markLessonPlanCompleted(id);
    setPast((old) => old.map((x) => (x.id === id ? { ...x, completed: true } : x)));
  }

  async function assign(id: number, account: string) {
    await assignLessonPlan(id, account);
    setPast(await recentLessonPlans(20));
    setArchived(await archivedLessonPlans());
    setTab("history");
  }

  const archetypeName = (p: LessonPlan) =>
    p.archetype ? t(`playstyle.archetypes.${p.archetype}.label`, { defaultValue: p.archetype }) : "";

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(dialogRef, true);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={LESSONPLAN_TITLE_ID}
      className="fixed inset-0 z-40 iv-page flex items-start justify-center p-4 pt-6"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        className="animate-fade-in iv-panel w-[880px] max-w-full max-h-[calc(100vh-40px)] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 pt-5 pb-2 border-b border-border-subtle">
          <div className="flex items-center gap-2 mb-3">
            <Calendar className="w-5 h-5 text-accent" />
            <h2 id={LESSONPLAN_TITLE_ID} className="text-[22px] font-semibold text-white tracking-tight">{t("lessonPlan.title")}</h2>
          </div>
          <Tabs<Tab>
            tabs={[
              { value: "current", label: t("lessonPlan.tabNew"), icon: <Sparkles className="w-3 h-3" /> },
              { value: "history", label: t("lessonPlan.tabPast"), count: past.length, icon: <Target className="w-3 h-3" /> },
              ...(archived.length > 0
                ? [{ value: "archive" as const, label: t("coachData.archive"), count: archived.length, icon: <Archive className="w-3 h-3" /> }]
                : []),
            ]}
            active={tab}
            onChange={setTab}
          />
        </div>

        <div className="overflow-y-auto p-4 flex-1">
          {tab === "current" && (
            <div className="space-y-3">
              {!text && !loading && (
                <Panel padding="sm">
                  <p className="text-sm text-white/80 mb-2">
                    {t("lessonPlan.basedOn")}
                  </p>
                  <ul className="text-xs text-white/65 space-y-1 ml-4 list-disc">
                    <li>{t("lessonPlan.basis1")}</li>
                    <li>{t("lessonPlan.basis2")}</li>
                    <li>{t("lessonPlan.basis3")}</li>
                  </ul>
                  <button
                    onClick={generate}
                    disabled={loading || !ready || gate !== "open"}
                    className="mt-3 mb-2 w-full px-4 py-2 bg-accent text-white font-medium rounded-md text-sm disabled:opacity-50 inline-flex items-center justify-center gap-2"
                  >
                    <Sparkles className="w-4 h-4" />
                    {t("lessonPlan.generate")}
                  </button>
                  <AiOffNotice />
                  {!ready && (
                    <p className="text-[11px] text-meh mt-2">
                      {t("lessonPlan.needKey", { provider })}
                    </p>
                  )}
                </Panel>
              )}
              {loading && (
                // 7-day plan skeleton: title bar + 7 day-blocks (each
                // with day header + 2-3 task lines). Mirrors the final
                // layout so the screen doesn't reflow when copy arrives.
                <div className="space-y-3" aria-busy="true" aria-live="polite">
                  <Skeleton className="h-4 w-48" />
                  {Array.from({ length: 7 }).map((_, i) => (
                    <div
                      key={i}
                      className="p-3 rounded border border-border-subtle space-y-2"
                    >
                      <Skeleton className="h-3 w-24" />
                      <Skeleton rows={2} gap="tight" className="h-2 w-full" />
                    </div>
                  ))}
                </div>
              )}
              {err && (
                <Panel padding="sm">
                  <p className="text-sm text-bad">{err}</p>
                </Panel>
              )}
              {text && saveFailed && (
                <Panel padding="sm">
                  <p className="text-sm text-bad">{t("lessonPlan.saveFailed")}</p>
                </Panel>
              )}
              {text && (
                <Panel padding="sm">
                  <PlanDays
                    text={text}
                    planId={newPlan?.id ?? null}
                    createdTsMs={newPlan?.createdTsMs ?? null}
                    completed={false}
                    onAllDone={() => newPlan?.id != null && completePlan(newPlan.id)}
                  />
                  <button
                    onClick={() => {
                      setText("");
                      setTab("history");
                    }}
                    className="mt-3 text-xs text-accent hover:underline"
                  >
                    {t("lessonPlan.viewSaved")}
                  </button>
                </Panel>
              )}
            </div>
          )}

          {tab === "history" && (
            <div className="space-y-2">
              {past.length === 0 && (
                <EmptyState
                  icon={BookOpen}
                  title={t("lessonPlan.emptyTitle")}
                  detail={t("lessonPlan.emptyDetail")}
                />
              )}
              {past.map((p, i) => {
                const key = p.id ?? -1 - i;
                const isOpen = expanded.has(key);
                const days = isOpen ? null : parsePlan(p.planText);
                const titles = days?.map((d) => d.title).filter(Boolean) ?? [];
                const doneCount = days ? days.filter((d) => loadDoneDays(p.id).has(d.day)).length : 0;
                return (
                <Panel key={key} padding="sm">
                  <div className="flex items-baseline justify-between mb-2">
                    <p className="text-xs text-white/55">
                      {new Date(p.createdTsMs).toLocaleDateString()} ·{" "}
                      <span className="text-accent">
                        {archetypeName(p)}
                      </span>
                    </p>
                    {p.completed ? (
                      <span className="text-[10px] text-good inline-flex items-center gap-1 uppercase tracking-widest">
                        <Check className="w-3 h-3" /> {t("lessonPlan.completed")}
                      </span>
                    ) : (
                      <button
                        onClick={() => p.id && completePlan(p.id)}
                        className="text-[10px] text-white/45 hover:text-good uppercase tracking-widest"
                      >
                        {t("lessonPlan.markCompleted")}
                      </button>
                    )}
                  </div>
                  {isOpen ? (
                    <PlanDays
                      text={p.planText}
                      planId={p.id ?? null}
                      createdTsMs={p.createdTsMs}
                      completed={p.completed}
                      onAllDone={() => p.id && completePlan(p.id)}
                    />
                  ) : days ? (
                    // Closed: what the week is about and how far it got.
                    <p className="text-xs text-white/70 line-clamp-2">
                      {titles.length > 0 ? titles.join(" · ") : days[0].goal}
                      {doneCount > 0 && (
                        <span className="text-white/45">
                          {" "}
                          — {t("lessonPlan.progress", { done: doneCount, total: days.length })}
                        </span>
                      )}
                    </p>
                  ) : (
                    <p className="text-xs text-white/80 whitespace-pre-wrap leading-relaxed line-clamp-6">
                      {p.planText}
                    </p>
                  )}
                  <button
                    onClick={() => toggleExpanded(key)}
                    aria-expanded={isOpen}
                    className="mt-2 text-xs text-accent hover:underline"
                  >
                    {isOpen ? t("lessonPlan.hidePlan") : t("lessonPlan.showPlan")}
                  </button>
                </Panel>
                );
              })}
            </div>
          )}

          {tab === "archive" && (
            <UnownedArchive
              items={archived.map((p) => ({
                id: p.id!,
                title: archetypeName(p) || t("lessonPlan.title"),
                tsMs: p.createdTsMs,
              }))}
              read={async (id) => archived.find((p) => p.id === id)?.planText ?? ""}
              onAssign={assign}
            />
          )}
        </div>
      </div>
    </div>
  );
}
