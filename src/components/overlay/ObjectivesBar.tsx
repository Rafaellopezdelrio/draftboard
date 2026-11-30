// In-game objectives in one compact bar: each objective's countdown (soonest
// first), a violet plate when it is up, and the dragon soul race under it
// (your team on the blue side, the enemy on the red side). From the Live
// Client event log only.

import { useTranslation } from "react-i18next";
import { Bug, Crown, Eye, Flame } from "lucide-react";
import { formatTime, type DerivedTimers } from "../../services/liveTimers";

type Key = "drake" | "elder" | "grubs" | "herald" | "baron";

const ICON: Record<Key, React.ComponentType<{ className?: string }>> = {
  drake: Flame,
  elder: Flame,
  grubs: Bug,
  herald: Eye,
  baron: Crown,
};
const ICON_COLOR: Record<Key, string> = {
  drake: "text-orange-300",
  elder: "text-amber-200",
  grubs: "text-violet-300",
  herald: "text-violet-300",
  baron: "text-violet-300",
};
/** Drakes a team needs for Soul. */
const SOUL = 4;

export interface ObjectiveCell {
  key: Key;
  at: number;
}

/** The objectives still to come, soonest first; null timers are gone or not in this mode. */
export function objectiveCells(timers: DerivedTimers): ObjectiveCell[] {
  return (
    [
      { key: timers.nextDragonElder ? "elder" : "drake", at: timers.nextDragonAt },
      { key: "grubs", at: timers.grubsAt },
      { key: "herald", at: timers.heraldAt },
      { key: "baron", at: timers.nextBaronAt },
    ] as Array<{ key: Key; at: number | null }>
  )
    .filter((c): c is ObjectiveCell => c.at != null)
    .sort((a, b) => a.at - b.at);
}

export function ObjectivesBar({
  timers,
  gameTime,
  dragons,
}: {
  timers: DerivedTimers;
  gameTime: number;
  /** Drakes taken by my team and by the enemy (soul race), or null when unknown. */
  dragons: { mine: number; theirs: number } | null;
}) {
  const { t } = useTranslation();
  const cells = objectiveCells(timers);
  if (cells.length === 0 && !dragons) return null;
  const dots = (n: number, tone: string) =>
    Array.from({ length: SOUL }, (_, i) => (
      <span
        key={i}
        className={`w-1.5 h-1.5 rounded-full ${i < n ? tone : "bg-white/15"}`}
        aria-hidden="true"
      />
    ));
  return (
    <div className="rounded-lg bg-black/25 p-1" data-testid="objectives-bar">
      {cells.length > 0 && (
        <div className="flex items-stretch gap-1">
          {cells.map((c) => {
            const eta = c.at - gameTime;
            const up = eta <= 0;
            const Icon = ICON[c.key];
            return (
              <div
                key={c.key}
                title={t(`liveTimers.names.${c.key}`)}
                className={`flex items-center gap-1.5 px-2 h-7 rounded-md ${up ? "bg-accent/20" : ""}`}
              >
                <Icon className={`w-3.5 h-3.5 ${up ? "text-accent-soft" : ICON_COLOR[c.key]}`} />
                <span
                  className={`iv-fig text-[13px] leading-none ${up ? "text-accent-soft" : "text-white"}`}
                >
                  {up ? t("simpleLive.timerNow") : formatTime(eta)}
                </span>
              </div>
            );
          })}
        </div>
      )}
      {dragons && (
        <div
          className="flex items-center gap-1 px-1.5 pt-1.5 pb-0.5"
          aria-label={t("overlay.soulRace", { mine: dragons.mine, theirs: dragons.theirs })}
        >
          <span className="w-[3px] h-2.5 rounded-sm bg-good" aria-hidden="true" />
          {dots(dragons.mine, "bg-good")}
          <span className="flex-1" />
          {dots(dragons.theirs, "bg-bad")}
          <span className="w-[3px] h-2.5 rounded-sm bg-bad" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}
