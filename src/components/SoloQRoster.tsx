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
  ]
    .map((team) => ({ ...team, players: team.players.filter((p): p is ScoutedPlayer => p?.soloRecent !== undefined || p?.soloSeason !== undefined) }))
    .filter((team) => team.players.length > 0);
  if (teams.length === 0) return null;
  return (
    <section className="rounded-2xl bg-bg-elev/60 border border-border-subtle p-4 flex flex-col gap-2" data-testid="soloq-roster">
      <p className="text-[11px] uppercase tracking-[0.14em] text-white/55 font-bold">{t("lobby.soloTitle")}</p>
      {teams.map((team) => (
        <div key={team.label}>
          <p className={`text-[10px] uppercase tracking-widest font-semibold mb-1 ${team.color}`}>{team.label}</p>
          <ul className="space-y-1">
            {team.players.map((p) => (
              <li key={p.puuid ?? p.cellId} className="flex items-center flex-wrap gap-x-3 gap-y-0.5 text-xs">
                <span className="text-white font-medium min-w-[7rem] truncate">{p.summonerName}</span>
                {(p.soloChamps ?? []).length === 0 && (
                  <span className="text-white/40">{t("lobby.soloChamps", { count: 0 })}</span>
                )}
                {(p.soloChamps ?? []).map((c) => {
                  const champ = db.champions[String(c.championId)];
                  const wr = Math.round((c.wins / c.games) * 100);
                  return (
                    <span key={c.championId} className="inline-flex items-center gap-1 text-white/80">
                      {champ && <img src={champ.iconUrl} alt="" className="w-5 h-5 rounded" loading="lazy" />}
                      {champ?.name ?? `#${c.championId}`}
                      <span className={wr >= 55 ? "text-good" : wr >= 48 ? "text-white/55" : "text-bad"}>
                        {t("lobby.soloChampStat", { wr, games: c.games })}
                      </span>
                    </span>
                  );
                })}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
