// Lobby scout — shows when champ select is active. Lists each teammate
// (and enemies when names visible) with rank, level, and a quick
// "smurf?" flag for accounts that look fresh. Replaces a manual lookup
// in Porofessor: you see immediately who's reliable on your team.

import { memo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Shield, Users, Star, ShieldAlert, Swords } from "lucide-react";
import { Panel } from "./ui/Panel";
import type { ScoutedPlayer } from "../services/lobbyScout";
import { readLobby, dodgeHint, isSmurf, playerTags, type LiveCell } from "../engine/lobbyInsights";
import type { LcuChampSelectSession } from "../services/lcuService";
import type { ChampionDb } from "../types/champion";
import { useDraftStore } from "../state/draftStore";
import { useLobbyScout } from "../hooks/useLobbyScout";

interface Props {
  session: LcuChampSelectSession | null;
  db: ChampionDb;
  /** The detailed view's board: always open, not a collapsible panel. */
  board?: boolean;
}

function LobbyScoutPanelInner({ session, db, board = false }: Props) {
  const { t } = useTranslation();
  const myCellId = useDraftStore((s) => s.myCellId);
  const meCell = myCellId ?? session?.localPlayerCellId;
  const { myTeam, theirTeam, loading, hiddenCount } = useLobbyScout(session, meCell);
  // What each cell holds now (the scout keeps the champion of its own time).
  const live = new Map(
    [...(session?.myTeam ?? []), ...(session?.theirTeam ?? [])].map((p) => [
      p.cellId,
      { championId: p.championId || p.championPickIntent || 0, position: p.assignedPosition ?? "" },
    ])
  );

  if (!session) return null;
  if (myTeam.length === 0 && theirTeam.length === 0) {
    // Keyed so React doesn't reuse this non-collapsible Panel as the
    // collapsible one below: its open state must initialise from storage.
    return loading ? (
      <Panel key="loading" padding="sm">
        <p className="text-[10px] text-white/30 italic">{t("lobby.loading")}</p>
      </Panel>
    ) : null;
  }

  const read = readLobby(
    myTeam.filter((p): p is ScoutedPlayer => Boolean(p)),
    theirTeam.filter((p): p is ScoutedPlayer => Boolean(p)),
    // lcuSync resolves my cell by PUUID first (localPlayerCellId is
    // transiently wrong early in PLANNING); fall back to the session's.
    myCellId ?? session.localPlayerCellId
  );
  const hasRead =
    read.carry || read.liability || read.topThreat || read.balance;
  const dodge = dodgeHint(read);

  return (
    <Panel
      padding="sm"
      collapsible={!board}
      defaultOpen={false}
      storageKey="lobbyScout"
      icon={<Users className="w-3 h-3" />}
      title={t("lobby.title")}
      summary={dodge ? "⚠" : undefined}
    >
      {dodge && (
        <div className="mb-2 px-2 py-1.5 rounded text-[11px] font-medium bg-bad/10 text-bad border border-bad/40 leading-snug">
          ⚠{" "}
          {t("lobby.dodgeText", {
            bits: [
              t("lobby.dodgeTiers", { tiers: dodge.tiers }),
              ...(dodge.hasThreat ? [t("lobby.dodgeThreat")] : []),
              ...(dodge.hasLiability ? [t("lobby.dodgeLiability")] : []),
            ].join(", "),
          })}
        </div>
      )}

      {hasRead && (
        <div className="mb-2 space-y-1">
          {read.carry && (
            <Callout
              icon={<Star className="w-3 h-3 text-good shrink-0" />}
              name={read.carry.name}
              reason={t(read.carry.reasonKey, read.carry.reasonParams)}
              nameClass="text-good"
            />
          )}
          {read.liability && (
            <Callout
              icon={<ShieldAlert className="w-3 h-3 text-meh shrink-0" />}
              name={read.liability.name}
              reason={t(read.liability.reasonKey, read.liability.reasonParams)}
              nameClass="text-meh"
            />
          )}
          {read.topThreat && (
            <Callout
              icon={<Swords className="w-3 h-3 text-bad shrink-0" />}
              name={read.topThreat.name}
              reason={t(read.topThreat.reasonKey, read.topThreat.reasonParams)}
              nameClass="text-bad"
            />
          )}
          {read.balance && (
            <p className="text-[11px] text-white/70 leading-snug pl-[18px]">
              {t(read.balance.textKey)}
            </p>
          )}
        </div>
      )}

      <TeamColumn label={t("draft.yourTeam")} team={myTeam} db={db} live={live} colorClass="text-blue-300" />
      {theirTeam.some((p) => p) && (
        <div className="mt-2 pt-2 border-t border-white/5">
          <TeamColumn
            label={t("draft.enemies")}
            team={theirTeam}
            db={db}
            live={live}
            colorClass="text-red-300"
          />
        </div>
      )}
      {hiddenCount > 0 && (
        <p className="mt-2 text-[10px] text-white/40" data-testid="lobby-hidden">
          {t("lobby.hiddenPlayers", { count: hiddenCount })}
        </p>
      )}
    </Panel>
  );
}

function Callout({
  icon,
  name,
  reason,
  nameClass,
}: {
  icon: ReactNode;
  name: string;
  reason: string;
  nameClass: string;
}) {
  return (
    <div className="flex items-start gap-1.5 text-[11px] leading-snug">
      <span className="mt-0.5">{icon}</span>
      <span className="min-w-0">
        <span className={`font-semibold ${nameClass}`}>{name}</span>
        <span className="text-white/60"> — {reason}</span>
      </span>
    </div>
  );
}

function TeamColumn({
  label,
  team,
  db,
  live,
  colorClass,
}: {
  label: string;
  team: Array<ScoutedPlayer | null>;
  db: ChampionDb;
  live: Map<number, LiveCell>;
  colorClass: string;
}) {
  const visible = team.filter((p): p is ScoutedPlayer => Boolean(p));
  if (visible.length === 0) return null;
  return (
    <div>
      <p className={`text-[9px] uppercase tracking-widest font-semibold mb-1 ${colorClass}`}>
        {label}
      </p>
      <ul className="space-y-1">
        {visible.map((p) => (
          <PlayerRow key={p.summonerId} p={p} db={db} live={live.get(p.cellId)} />
        ))}
      </ul>
    </div>
  );
}

/** Maps a Riot rank string (e.g. "DIAMOND IV", "EMERALD II") to the
 *  CommunityDragon emblem URL. Returns null for unranked / unknown
 *  tiers so caller can render the fallback Shield icon. */
function rankEmblemUrl(rank: string | undefined | null): string | null {
  if (!rank) return null;
  const tier = rank.split(" ")[0]?.toLowerCase();
  const valid = [
    "iron",
    "bronze",
    "silver",
    "gold",
    "platinum",
    "emerald",
    "diamond",
    "master",
    "grandmaster",
    "challenger",
  ];
  if (!tier || !valid.includes(tier)) return null;
  // CDragon hosts ranked emblems under a stable path. Lowercase, no spaces.
  return `https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-emblem/emblem-${tier}.png`;
}

function PlayerRow({ p, db, live }: { p: ScoutedPlayer; db: ChampionDb; live?: LiveCell }) {
  const { t } = useTranslation();
  const champ = db.champions[String(live?.championId || p.championId)];
  const tags = playerTags(p, live);
  // Smurf heuristic lives in the engine (isSmurf) so the badge and any
  // engine-level read share one definition.
  const smurfHint = isSmurf(p);

  const wrColor =
    p.soloWinRate >= 0.55
      ? "text-good"
      : p.soloWinRate >= 0.48
        ? "text-white/65"
        : "text-bad";

  const emblem = rankEmblemUrl(p.soloRank);

  return (
    <li className="flex items-center gap-2 text-[11px]">
      {champ && (
        <img
          src={champ.iconUrl}
          alt={champ.name}
          className="w-6 h-6 rounded shrink-0"
          loading="lazy"
        />
      )}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="text-white truncate">{p.summonerName}</span>
          <span className="text-white/35 text-[9px] shrink-0">lvl {p.level}</span>
          {smurfHint && (
            <span className="text-[8px] uppercase tracking-wider text-yellow-300 bg-yellow-300/10 px-1 rounded shrink-0">
              smurf?
            </span>
          )}
          {tags.map((tag) => (
            <span
              key={tag.key}
              data-testid="lobby-tag"
              className={`text-[9px] px-1 rounded shrink-0 ${tag.bad ? "text-meh bg-meh/10" : "text-good bg-good/10"}`}
            >
              {t(tag.key, tag.params)}
            </span>
          ))}
        </div>
        {p.soloRank && (
          <div className="flex items-center gap-1.5 text-[10px] text-white/55">
            {emblem ? (
              <img
                src={emblem}
                alt={p.soloRank}
                className="rank-emblem w-4 h-4 shrink-0"
                onError={(e) => ((e.currentTarget as HTMLImageElement).style.display = "none")}
              />
            ) : (
              <Shield className="w-2.5 h-2.5" />
            )}
            <span className="font-medium">
              {p.soloRank} · {p.soloLp} LP
            </span>
            <span className={`tabular-nums ${wrColor}`}>
              {t("lobby.statLine", {
                wr: (p.soloWinRate * 100).toFixed(0),
                games: p.soloGames,
              })}
            </span>
          </div>
        )}
        {!p.soloRank && (
          <p className="text-[10px] text-white/30">{t("lobby.noRanked")}</p>
        )}
        {p.soloRecent !== undefined && (
          <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 mt-0.5 text-[10px]" data-testid="lobby-solo-champs">
            <span className="text-white/40">{t("lobby.soloChamps", { count: p.soloRecent })}</span>
            {(p.soloChamps ?? []).map((c) => {
              const champ = db.champions[String(c.championId)];
              const wr = Math.round((c.wins / c.games) * 100);
              return (
                <span key={c.championId} className="inline-flex items-center gap-1 text-white/75">
                  {champ && <img src={champ.iconUrl} alt="" className="w-4 h-4 rounded" loading="lazy" />}
                  {champ?.name ?? `#${c.championId}`}
                  <span className={wr >= 55 ? "text-good" : wr >= 48 ? "text-white/55" : "text-bad"}>
                    {t("lobby.soloChampStat", { wr, games: c.games })}
                  </span>
                </span>
              );
            })}
          </div>
        )}
      </div>
    </li>
  );
}

/** Memoised — `session` comes from useLcuSync (stable across non-roster
 * updates), `db` is set once at boot. Together they make memo() worth
 * the wrapper. */
export const LobbyScoutPanel = memo(LobbyScoutPanelInner);
