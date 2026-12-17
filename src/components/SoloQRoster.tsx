// Simple view: what each player really plays in solo queue, three champions
// with games and win rate in one line (Rafael, 07/12: "15 p. · 67 %").

import { useTranslation } from "react-i18next";
import type { ChampionDb } from "../types/champion";
import type { ScoutedPlayer } from "../services/lobbyScout";
import type { LobbyScout } from "../hooks/useLobbyScout";

export function SoloQRoster({ db, scout }: { db: ChampionDb; scout: LobbyScout }) {
  const { t } = useTranslation();
  const teams = [
    { label: t("draft.yourTeam"), color: "text-blue-300", players: scout.myTeam },
    { label: t("draft.enemies"), color: "text-red-300", players: scout.theirTeam },
  ].map((team, i) => {
    const gaps = scout.missing?.filter((g) => g.enemy === (i === 1)) ?? [];
    const cells = new Set([...team.players.flatMap((p) => p ? [p.cellId] : []), ...gaps.map((g) => g.cellId)]);
    return { ...team, gaps, cells: [...cells].sort((a, b) => a - b) };
  }).filter((team) => team.cells.length > 0);
  if (teams.length === 0) return null;
  return (
    <section className="rounded-2xl bg-bg-elev/60 border border-border-subtle p-4 flex flex-col gap-2" data-testid="soloq-roster">
      <p className="text-[11px] uppercase tracking-[0.14em] text-white/55 font-bold">{t("lobby.soloTitle")}</p>
      {teams.map((team) => (
        <div key={team.label}>
          <p className={`text-[10px] uppercase tracking-widest font-semibold mb-1 ${team.color}`}>{team.label}</p>
          <ul className="space-y-1">
            {team.cells.map((id) => {
              const p = team.players.find((row) => row?.cellId === id);
              const gap = team.gaps.find((g) => g.cellId === id);
              return (
                <li key={id} className="flex items-center flex-wrap gap-x-3 gap-y-0.5 text-xs">
                  <span className="text-white font-medium min-w-[7rem] truncate">
                    {p?.summonerName ?? gap?.name ?? t("lobby.slot", { n: id + 1 })}
                  </span>
                  <SoloQueueLine db={db} player={p} pending={gap?.pending} />
                </li>
              );
            })}
          </ul>
        </div>
      ))}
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
