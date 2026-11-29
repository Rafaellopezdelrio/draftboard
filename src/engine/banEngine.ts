import type { ChampionDb, Role } from "../types/champion";
import type { PersonalMatchupStat } from "../services/matchRepo";
import { inferEnemyRoles } from "../data/matchupTips";
import { i18n } from "../i18n";

const ROLES: Role[] = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"];

export interface BanSuggestion {
  championKey: string;
  championName: string;
  iconUrl: string;
  reason: string;
  severity: "high" | "medium" | "low";
  source: "personal" | "global" | "blend" | "scout";
  personalGames?: number;
  personalWinRate?: number;
  globalWinRate?: number;
  /** Second ban phase: the enemy position this ban takes a champion from. */
  forRole?: Role;
}

/** A high-mastery champion a specific enemy is likely to play (from scouting
 *  the lobby) — a prime ban target to deny their comfort pick. */
export interface EnemyMain {
  championId: number;
  points: number;
  summonerName?: string;
}

const MAIN_MIN_POINTS = 80_000; // below this it's not really a "main"

interface SuggestArgs {
  db: ChampionDb;
  role: Role | null;
  matchups: PersonalMatchupStat[]; // your worst matchups in this role
  bannedKeys: string[];
  pickedKeys: string[]; // already picked / locked, can't ban
  /** High-mastery enemy mains (from lobby scout) — deny their comfort pick. */
  enemyMains?: EnemyMain[];
  /** Enemy champions already locked. In a second ban phase (Ranked 5s,
   * Clash) they tell which positions the enemy still has to fill. */
  enemyKeys?: string[];
  limit?: number;
}

/** Second ban phase per open enemy position: the strongest champions there. */
const OPEN_ROLE_THREATS = 2;

export function suggestBans({
  db,
  role,
  matchups,
  bannedKeys,
  pickedKeys,
  enemyMains = [],
  enemyKeys = [],
  limit = 5,
}: SuggestArgs): BanSuggestion[] {
  const taken = new Set([...bannedKeys, ...pickedKeys]);

  // Tournament draft (Ranked 5s, Clash) bans again after three picks each.
  // Once the enemy already has a champion in the player's lane, banning
  // that lane wastes the ban: take the best champions of the positions the
  // enemy still has to fill instead, for the whole team.
  const filled = inferEnemyRoles(enemyKeys.map((k) => db.champions[k]?.id)).filter(
    (r): r is Role => r !== null
  );
  if (role && filled.includes(role)) {
    return openRoleBans(db, ROLES.filter((r) => !filled.includes(r)), taken, limit);
  }

  const suggestions: BanSuggestion[] = [];

  // Champions that are played in the player's lane: bans must be about the
  // lane they play (a jungler is not told to ban a top laner like Nasus).
  const inMyLane = (key: string) =>
    !role || db.meta.some((m) => m.role === role && m.championKey === key);

  // 0. Enemy comfort picks — deny a high-mastery main a scouted enemy is
  // likely to play, when it is a champion of the player's lane. Strongest
  // signal when it lands, so it leads.
  for (const m of [...enemyMains].sort((a, b) => b.points - a.points)) {
    if (m.points < MAIN_MIN_POINTS) continue;
    const key = String(m.championId);
    if (taken.has(key)) continue;
    if (!inMyLane(key)) continue;
    if (suggestions.some((s) => s.championKey === key)) continue;
    const champ = db.champions[key];
    if (!champ) continue;
    suggestions.push({
      championKey: key,
      championName: champ.name,
      iconUrl: champ.iconUrl,
      reason: i18n.t("engine.banEnemyMain", {
        name: m.summonerName ? ` (${m.summonerName})` : "",
        k: Math.round(m.points / 1000),
      }),
      severity: m.points > 300_000 ? "high" : m.points > 150_000 ? "medium" : "low",
      source: "scout",
    });
  }

  // 1. Personal nightmares — your worst matchups
  for (const m of matchups) {
    if (m.games < 2) continue;
    if (m.winRate >= 0.45) continue; // not bad enough
    const key = String(m.opponentChampionId);
    if (taken.has(key)) continue;
    const champ = db.champions[key];
    if (!champ) continue;
    // engine.banPersonal reads "you lose {{wr}}%", so pass the LOSS rate.
    const wrPct = ((1 - m.winRate) * 100).toFixed(0);
    suggestions.push({
      championKey: key,
      championName: champ.name,
      iconUrl: champ.iconUrl,
      reason: i18n.t("engine.banPersonal", {
        wr: wrPct,
        role: role ?? m.position,
        games: m.games,
      }),
      severity:
        m.winRate < 0.3 ? "high" : m.winRate < 0.4 ? "medium" : "low",
      source: "personal",
      personalGames: m.games,
      personalWinRate: m.winRate,
    });
  }

  // 2. Global S-tier in role (high pick + high win)
  if (role) {
    const globalThreats = db.meta
      .filter(
        (m) =>
          m.role === role &&
          // Include S+ (dpm.lol top tier) AND S — only filtering "S" meant
          // dpm-default users got zero global threats because their top-tier
          // champs are tagged "S+", not "S".
          (m.tier === "S+" || m.tier === "S") &&
          m.winRate >= 0.52 &&
          !taken.has(m.championKey) &&
          !suggestions.some((s) => s.championKey === m.championKey)
      )
      .sort((a, b) => b.winRate - a.winRate)
      .slice(0, 3);
    for (const g of globalThreats) {
      const champ = db.champions[g.championKey];
      if (!champ) continue;
      suggestions.push({
        championKey: g.championKey,
        championName: champ.name,
        iconUrl: champ.iconUrl,
        reason: i18n.t("engine.banGlobal", {
          role,
          wr: (g.winRate * 100).toFixed(0),
        }),
        severity: "medium",
        source: "global",
        globalWinRate: g.winRate,
      });
    }
  }

  // Sort by severity then by winrate
  const sevOrder = { high: 0, medium: 1, low: 2 };
  suggestions.sort((a, b) => {
    const s = sevOrder[a.severity] - sevOrder[b.severity];
    if (s !== 0) return s;
    return (a.personalWinRate ?? 0.5) - (b.personalWinRate ?? 0.5);
  });

  return suggestions.slice(0, limit);
}

/** The strongest S-tier champions of each position the enemy has left, the
 * highest win rate first. */
function openRoleBans(db: ChampionDb, open: Role[], taken: Set<string>, limit: number): BanSuggestion[] {
  const out: BanSuggestion[] = [];
  for (const r of open) {
    const threats = db.meta
      .filter(
        (m) =>
          m.role === r &&
          (m.tier === "S+" || m.tier === "S") &&
          m.winRate >= 0.52 &&
          !taken.has(m.championKey) &&
          !out.some((s) => s.championKey === m.championKey)
      )
      .sort((a, b) => b.winRate - a.winRate)
      .slice(0, OPEN_ROLE_THREATS);
    for (const g of threats) {
      const champ = db.champions[g.championKey];
      if (!champ) continue;
      out.push({
        championKey: g.championKey,
        championName: champ.name,
        iconUrl: champ.iconUrl,
        reason: i18n.t("engine.banOpenRole", {
          role: i18n.t(`coach.roles.${r}`),
          wr: (g.winRate * 100).toFixed(0),
        }),
        severity: "medium",
        source: "global",
        globalWinRate: g.winRate,
        forRole: r,
      });
    }
  }
  return out.sort((a, b) => (b.globalWinRate ?? 0) - (a.globalWinRate ?? 0)).slice(0, limit);
}
