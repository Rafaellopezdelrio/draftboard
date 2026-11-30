// Team mode card: the app reads which style the team is going for from its
// champions (the group's suggestion before the first pick) and says what it
// means and what is still missing. Nobody has to choose it (Rafael, 30/11).

import { useTranslation } from "react-i18next";
import type { Champion } from "../types/champion";
import { styleGaps, type TeamStyle } from "../engine/teamStyle";

interface Props {
  /** The style the draft is taking (liveStyle). */
  style: TeamStyle | null;
  /** The group's style from their main champions, before any pick. */
  suggested: TeamStyle | null;
  /** The team's champions so far. */
  team: Champion[];
  /** In champ select: no explanation of the style. */
  compact?: boolean;
}

const TEAM_SIZE = 5;

export function TeamStyleCard({ style, suggested, team, compact = false }: Props) {
  const { t } = useTranslation();
  const name = (s: TeamStyle) => t(`teamMode.styles.${s}.name`);
  const gaps = style && team.length > 0 && team.length < TEAM_SIZE ? styleGaps(style, team) : [];
  return (
    <section
      className="rounded-2xl bg-bg-elev/60 border border-accent/40 p-4 flex flex-col gap-1.5"
      aria-label={t("teamMode.title")}
      data-testid="team-style-card"
    >
      <p className="text-[11px] uppercase tracking-[0.14em] text-accent font-bold">{t("teamMode.title")}</p>
      {!style ? (
        <p className="text-sm text-white/70">{t("teamMode.waiting")}</p>
      ) : team.length === 0 ? (
        <p className="text-sm text-white/80">{t("teamMode.plan", { style: name(style) })}</p>
      ) : (
        <p className="text-sm text-white font-semibold">
          {suggested && suggested !== style
            ? t("teamMode.changed", { style: name(style), planned: name(suggested) })
            : t("teamMode.going", { style: name(style) })}
        </p>
      )}
      {style && (!compact || team.length > 0) && (
        <p className="text-xs text-white/65">{t("teamMode.todo", { what: t(`teamMode.styles.${style}.what`) })}</p>
      )}
      {gaps.length > 0 && (
        <p className="text-xs text-meh" data-testid="team-style-gap">
          {t("teamMode.gap", { kinds: gaps.map((k) => t(`teamMode.kinds.${k}`)).join(t("teamMode.and")) })}
        </p>
      )}
    </section>
  );
}
