// A 7-day plan as one row per day (goal / drill / how to check), with
// today's day marked and a tick for each day done.

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react";
import { Markdown } from "../ui/Markdown";
import { parsePlan } from "../../engine/lessonPlanParse";

const DAY_MS = 24 * 60 * 60 * 1000;
const doneKey = (id: number) => `draftboard.planDays.${id}`;

/** Days ticked for a saved plan. Kept on this computer only. */
export function loadDoneDays(id: number | null | undefined): Set<number> {
  if (id == null) return new Set();
  try {
    const v: unknown = JSON.parse(localStorage.getItem(doneKey(id)) ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((n): n is number => typeof n === "number") : []);
  } catch {
    return new Set();
  }
}

function saveDoneDays(id: number, days: Set<number>) {
  try {
    localStorage.setItem(doneKey(id), JSON.stringify([...days].sort()));
  } catch {
    // Without storage the ticks just don't survive a restart.
  }
}

interface Props {
  text: string;
  /** Saved plan id; without it days can't be ticked. */
  planId: number | null;
  createdTsMs: number | null;
  completed: boolean;
  /** Called once every day of the plan is ticked. */
  onAllDone?: () => void;
}

export function PlanDays({ text, planId, createdTsMs, completed, onAllDone }: Props) {
  const { t } = useTranslation();
  const days = useMemo(() => parsePlan(text), [text]);
  const [done, setDone] = useState(() => loadDoneDays(planId));

  if (!days) return <Markdown source={text} className="text-sm text-white/90" />;

  const sinceStart = createdTsMs != null ? Math.floor((Date.now() - createdTsMs) / DAY_MS) + 1 : 0;
  const today = !completed && sinceStart >= 1 && sinceStart <= days.length ? sinceStart : null;
  const canTick = planId != null;
  const doneCount = days.filter((d) => done.has(d.day)).length;

  function toggle(day: number) {
    if (planId == null) return;
    const next = new Set(done);
    if (next.has(day)) next.delete(day);
    else next.add(day);
    setDone(next);
    saveDoneDays(planId, next);
    if (!completed && days!.every((d) => next.has(d.day))) onAllDone?.();
  }

  return (
    <div className="flex flex-col gap-2">
      {canTick && (
        <div className="flex items-center gap-3">
          <div className="h-1.5 flex-1 bg-white/5 rounded overflow-hidden">
            <div className="h-full bg-good/70" style={{ width: `${(doneCount / days.length) * 100}%` }} />
          </div>
          <span className="text-[11px] text-white/55 iv-fig">
            {t("lessonPlan.progress", { done: doneCount, total: days.length })}
          </span>
        </div>
      )}
      <ol className="divide-y divide-white/5">
        {days.map((d) => {
          const isDone = done.has(d.day);
          const isToday = d.day === today;
          return (
            <li
              key={d.day}
              data-testid={`plan-day-${d.day}`}
              className={`flex gap-3 py-3 px-2 -mx-2 rounded ${isToday ? "bg-accent/10" : ""} ${isDone ? "opacity-60" : ""}`}
            >
              {canTick ? (
                <button
                  type="button"
                  onClick={() => toggle(d.day)}
                  aria-pressed={isDone}
                  aria-label={t("lessonPlan.markDay", { n: d.day })}
                  className={`mt-0.5 w-5 h-5 shrink-0 rounded-full stay-round border flex items-center justify-center ${
                    isDone ? "bg-good/80 border-good text-white" : "border-white/25 hover:border-white/60"
                  }`}
                >
                  {isDone && <Check className="w-3 h-3" />}
                </button>
              ) : (
                <span className="w-5 shrink-0" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-white flex items-center gap-2">
                  <span>
                    {t("lessonPlan.day", { n: d.day })}
                    {d.title && <span className="text-white/70 font-medium"> · {d.title}</span>}
                  </span>
                  {isToday && (
                    <span className="text-[10px] uppercase tracking-widest text-accent-soft bg-accent/15 px-1.5 py-0.5 rounded">
                      {t("lessonPlan.today")}
                    </span>
                  )}
                </p>
                <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px] leading-snug">
                  {d.goal && (
                    <>
                      <dt className="text-white/45">{t("lessonPlan.goal")}</dt>
                      <dd className="text-white/90">{d.goal}</dd>
                    </>
                  )}
                  {d.drill && (
                    <>
                      <dt className="text-white/45">{t("lessonPlan.drill")}</dt>
                      <dd className="text-white/80">{d.drill}</dd>
                    </>
                  )}
                  {d.check && (
                    <>
                      <dt className="text-white/45">{t("lessonPlan.check")}</dt>
                      <dd className="text-white/70">{d.check}</dd>
                    </>
                  )}
                </dl>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
