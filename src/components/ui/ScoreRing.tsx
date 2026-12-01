// Our 0-100 game score (GPI) in a ring, with the player's place among the
// ten below it ("MVP" for the best). Shared by the post-game screen and the
// profile / home game rows.

import { useTranslation } from "react-i18next";
import { Ring } from "../SimpleHomeView";

export const scoreTone = (s: number) =>
  s >= 80 ? "var(--color-tier-a)" : s >= 60 ? "var(--color-accent-soft)" : s >= 45 ? "var(--color-good)" : "var(--color-bad)";

export function ScoreRing({ score, place, size = 42, help }: { score: number; place?: number; size?: number; help?: string }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex flex-col items-center gap-0.5 shrink-0" title={help ?? t("coach.scoreHelp")}>
      <Ring value={score} max={100} label={String(score)} tone={scoreTone(score)} size={size} />
      {place != null && (
        <span className={`text-[10px] font-semibold iv-fig ${place === 1 ? "text-tier-a" : "text-white/45"}`}>
          {place === 1 ? t("coach.mvp") : t("coach.place", { count: place, ordinal: true })}
        </span>
      )}
    </span>
  );
}
