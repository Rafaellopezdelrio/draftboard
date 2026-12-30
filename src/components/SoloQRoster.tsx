// The Scout panel reads the shared lobby snapshot. Row selection is local to this view.
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, CircleOff, Clock3, Info } from "lucide-react";
import type { ChampionDb } from "../types/champion";
import type { ScoutedPlayer, SoloChamp } from "../services/lobbyScout";
import type { LobbyScout } from "../hooks/useLobbyScout";
import top from "./shift/assets/role1.svg";
import jungle from "./shift/assets/role2.svg";
import middle from "./shift/assets/role3.svg";
import bottom from "./shift/assets/role4.svg";
import support from "./shift/assets/role5.svg";
import "./SoloQRoster.css";

const roles = {
  TOP: [top, "TOP"], JUNGLE: [jungle, "JGL"], MIDDLE: [middle, "MID"],
  BOTTOM: [bottom, "ADC"], UTILITY: [support, "SUP"],
};

function winRate(c: SoloChamp) {
  return c.games > 0 ? Math.round(c.wins * 100 / c.games) + "%" : "—";
}

export function SoloQRoster({ db, scout }: { db: ChampionDb; scout: LobbyScout }) {
  const { t } = useTranslation();
  const detailId = useId();
  const [selected, select] = useState<string | null>(null);
  const teams = [
    { label: t("draft.yourTeam"), players: scout.myTeam, enemy: false },
    { label: t("draft.enemies"), players: scout.theirTeam, enemy: true },
  ].map(({ label, players, enemy }) => {
    const gaps = scout.missing?.filter((g) => g.enemy === enemy) ?? [];
    const cells = new Set([...players.flatMap((p) => p ? [p.cellId] : []), ...gaps.map((g) => g.cellId)]);
    const rows = [...cells].sort((a, b) => a - b).map((id) => {
      const player = players.find((p) => p?.cellId === id);
      const gap = gaps.find((g) => g.cellId === id);
      // soloChamps belongs to exactly one window, even when both counts exist.
      const season = player?.soloSeason !== undefined;
      const sample = player?.soloSeason ?? player?.soloRecent;
      const champs = sample ? player?.soloChamps ?? [] : [];
      const main = champs[0];
      const status = gap?.pending ? t("lobby.scout.pending")
        : sample === 0 && !season ? t("lobby.scout.empty") : t("lobby.scout.unavailable");
      return {
        key: `${enemy ? "enemy" : "ally"}-${id}`,
        name: player?.summonerName ?? gap?.name ?? t("lobby.slot", { n: id + 1 }),
        role: player?.mainRole, retained: player?.retained, pending: gap?.pending, status,
        sample, period: t(season ? "lobby.scout.season" : "lobby.scout.recent"),
        main, champion: main && db.champions[String(main.championId)], others: champs.slice(1),
      };
    });
    return { label, rows, enemy };
  }).filter((team) => team.rows.length);
  const rows = teams.flatMap((team) => team.rows);
  // Never hold a player object across updates, retries or lobbies.
  const active = rows.find((row) => row.key === selected) ?? rows[0];
  if (!active) return null;
  const { champion, main } = active;
  return (
    <section className="shift-ui solo-scout" data-testid="soloq-roster" aria-label="Scout">
      <div className="scout-teams">
        {teams.map(({ label, rows, enemy }) => (
          <section key={String(enemy)} aria-label={label}>
            <div className="scout-heading">
              <h2>{t("lobby.scout.picks")}</h2>
              <span className="label">{label} · SoloQ</span>
            </div>
            <div className="panel scout-table">
              <div className="scout-line label" aria-hidden="true">
                <span>{t("lobby.scout.player")}</span><span>{t("lobby.scout.champion")}</span>
                <span>{t("lobby.scout.games")}</span><span>WR</span>
              </div>
              <ul>
                {rows.map((r) => (
                  <li key={r.key}>
                    <button type="button" className="scout-line" aria-pressed={r === active}
                      aria-controls={detailId} onClick={() => select(r.key)}>
                      <span className="scout-cell">
                        {r.role && <span className="scout-position" title={t("lobby.scout.usualRole")}>
                          <img src={roles[r.role][0]} alt="" />{roles[r.role][1]}
                        </span>}
                        <span className="scout-name" title={r.name}>{r.name}</span>
                      </span>
                      {r.main ? <>
                        <span className="scout-cell">
                          {r.champion && <img className="scout-face" src={r.champion.iconUrl} alt="" />}
                          <span>{r.champion?.name ?? `#${r.main.championId}`}
                            {r.retained && <small className="ink">{t("lobby.retained")}</small>}
                          </span>
                        </span>
                        <span>{r.main.games} / {r.sample}<small>{r.period}</small></span>
                        <strong>{winRate(r.main)}</strong>
                      </> : (
                        <span className="scout-cell scout-status" role="status">
                          {r.pending ? <Clock3 size={16} /> : <CircleOff size={16} />}{r.status}
                        </span>
                      )}
                      <ChevronRight className="scout-next" size={17} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        ))}
        <p className="scout-scope"><Info size={15} />{t("lobby.scout.scope")}</p>
      </div>
      <article id={detailId} className="panel scout-detail" aria-live="polite" aria-atomic="true">
        <div className="scout-art">
          {champion?.splashUrl && <img src={champion.splashUrl} alt="" />}
          <div className="eyebrow">{active.role && roles[active.role][1] + " / "}{active.name}</div>
          <h2>{main ? champion?.name ?? `#${main.championId}` : active.status}</h2>
        </div>
        {main && <div className="scout-inside">
          <div className="label">{active.period} · SoloQ · {t("profile.games", { count: active.sample })}</div>
          <div className="scout-figures">
            <span><b>{main.games}</b>{t("lobby.scout.games")}</span>
            <span><b>{main.wins}</b>{t("lobby.scout.wins")}</span>
            <span><b>{winRate(main)}</b>WR</span>
          </div>
          {active.others.length > 0 && <>
            <div className="label">{t("lobby.scout.others")}</div>
            {active.others.map((c) => {
              const champ = db.champions[String(c.championId)];
              return <div key={c.championId} className="scout-cell scout-other">
                {champ && <img className="scout-face" src={champ.iconUrl} alt="" />}
                <b>{champ?.name ?? `#${c.championId}`}</b>
                <span>{t("profile.games", { count: c.games })} · {winRate(c)}</span>
              </div>;
            })}
          </>}
        </div>}
      </article>
    </section>
  );
}

export function SoloQueueLine({ db, player, pending }: {
  db: ChampionDb;
  player?: ScoutedPlayer | null;
  pending?: boolean;
}) {
  const { t } = useTranslation();
  const season = player?.soloSeason;
  const recent = player?.soloRecent;
  const source = season !== undefined ? t("sel.soloqSeason", { n: season })
    : recent !== undefined ? (recent ? t("sel.soloqRecent", { n: recent }) : t("sel.noSoloq"))
    : pending ? t("lobby.pending") : t("lobby.unavailable");
  return (
    <>
      <span className="text-white/65">{source}</span>
      {player?.retained && <span className="text-amber-300">{t("lobby.retained")}</span>}
      {(player?.soloChamps ?? []).map((c) => {
        const champ = db.champions[String(c.championId)];
        const wr = Math.round((c.wins / c.games) * 100);
        return (
          <span key={c.championId} className="inline-flex items-center gap-1 text-white/80">
            {champ && <img src={champ.iconUrl} alt="" className="w-5 h-5 rounded" loading="lazy" />}
            {champ?.name ?? `#${c.championId}`}{" "}
            <span className={wr >= 55 ? "text-good" : wr >= 48 ? "text-white/55" : "text-bad"}>
              {t("lobby.soloChampStat", { wr, games: c.games })}
            </span>
          </span>
        );
      })}
    </>
  );
}
