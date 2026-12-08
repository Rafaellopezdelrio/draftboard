// Team mode card: the app reads which style the team is going for from its
// champions (the group's suggestion before the first pick) and says what it
// means and what is still missing. Nobody has to choose it (Rafael, 30/11).

import { useTranslation } from "react-i18next";
import type { Champion, Role } from "../types/champion";
import { gapPicks, styleGaps, type PlayerPool, type TeamStyle } from "../engine/teamStyle";
import type { DraftCall } from "../engine/teamDraftCalls";

interface Props {
  /** Each member's mains, to say who covers each gap. */
  pools?: PlayerPool[];
  /** Members still without a champion (no lock, no hover). */
  freeIds?: Set<number>;
  /** Champions already picked or banned by anyone. */
  takenKeys?: Set<string>;
  /** Champ select position per member (summonerId -> role). */
  roles?: Map<number, Role>;
  /** Rival comfort picks to ban or to take (draftCalls). */
  calls?: DraftCall[];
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

export function TeamStyleCard({ style, suggested, team, compact = false, pools = [], freeIds, takenKeys, roles, calls = [] }: Props) {
  const { t } = useTranslation();
  const name = (s: TeamStyle) => t(`teamMode.styles.${s}.name`);
  const gaps = style && team.length > 0 && team.length < TEAM_SIZE ? styleGaps(style, team) : [];
  const picks = freeIds ? gapPicks(gaps, pools, freeIds, takenKeys ?? new Set(), roles) : [];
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
      {picks.length > 0 && (
        <ul className="flex flex-col gap-1" data-testid="team-gap-picks">
          {picks.map((p) => (
            <li key={p.kind} className="flex items-center gap-2 text-xs text-white">
              <img src={p.champion.iconUrl} alt="" className="w-5 h-5 rounded shrink-0" loading="lazy" />
              <span>
                {t("teamMode.who", { player: p.player, champion: p.champion.name, kind: t(`teamMode.kinds.${p.kind}`) })}
              </span>
            </li>
          ))}
        </ul>
      )}
      {calls.length > 0 && (
        <ul className="flex flex-col gap-1 mt-1" data-testid="team-draft-calls">
          {calls.map((c) => (
            <li key={c.champion.key} className="flex items-center gap-2 text-xs text-white">
              <span
                className={`text-[10px] font-semibold px-1.5 rounded shrink-0 ${c.action === "ban" ? "text-bad bg-bad/10" : "text-good bg-good/10"}`}
              >
                {t(c.action === "ban" ? "teamMode.banTag" : "teamMode.takeTag")}
              </span>
              <img src={c.champion.iconUrl} alt="" className="w-5 h-5 rounded shrink-0" loading="lazy" />
              <span>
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
      )}
    </section>
  );
}
