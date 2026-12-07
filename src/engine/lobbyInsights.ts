// Lobby synthesis — turns the per-player rank/WR rows the lobby scout already
// fetches (lobbyScout.ScoutedPlayer, via LCU) into a team-level read: who to
// play around, who to cover, the biggest enemy threat, and the overall rank
// balance. The panel showed five rows; this says what to DO with them — our
// identity (the verdict), not Porofessor's raw list.
//
// Pure + reuses rankValue from scoutInsights. ToS-safe (LCU data only).

import type { ScoutedPlayer } from "../services/lobbyScout";
import { rankValue } from "./scoutInsights";

export interface LobbyCallout {
  name: string;
  /** i18n key (lobby.*) for the reason, resolved by the panel via t(). */
  reasonKey: string;
  reasonParams?: Record<string, string | number>;
}

export interface LobbyRead {
  /** Ally most worth playing around (your win condition). */
  carry: LobbyCallout | null;
  /** Ally most likely to underperform (cover / don't depend on). */
  liability: LobbyCallout | null;
  /** Biggest enemy threat to respect. */
  topThreat: LobbyCallout | null;
  /** Rank balance between teams + a one-line tactical read (i18n key). */
  balance: { delta: number; textKey: string } | null;
}

// rankValue is ~4 per tier (division = 1). UNRANKED has no value; for ranking
// players we use a neutral placeholder so they're neither carry nor liability
// purely from being unranked.
const UNRANKED_PLACEHOLDER = 8; // ~ Silver
const MIN_SAMPLE = 20; // games before win rate is trusted
const PLATINUM = 16; // rankValue at PLATINUM IV
const TIER = 4; // rankValue units per tier

function reliability(p: ScoutedPlayer): number {
  const rv = rankValue(p.soloRank, p.soloLp) ?? UNRANKED_PLACEHOLDER;
  const wrAdj = p.soloGames >= MIN_SAMPLE ? (p.soloWinRate - 0.5) * 10 : 0;
  return rv + wrAdj;
}

// Smurf window: a ranked account below this level is a fresh account climbing.
const SMURF_LEVEL = 80;
// Either a small ranked sample or a strong win rate confirms "climbing fast",
// so a genuine low-level returning player isn't over-flagged on level alone.
const SMURF_GAMES = 60;
const SMURF_WR = 0.58;

/**
 * Smurf heuristic from LCU-only data (ToS-safe): a ranked account at a low
 * level = a new account climbing fast — the signal Porofessor surfaces. Pure
 * so the panel badge and any engine read share ONE definition instead of the
 * panel re-deriving its own inline version.
 */
export function isSmurf(p: ScoutedPlayer): boolean {
  if (!p.loaded || p.level <= 0 || p.level >= SMURF_LEVEL) return false;
  if (!p.soloRank || p.soloRank === "IRON IV") return false;
  // A losing record is a real new player, not a smurf climbing.
  if (p.soloWinRate < 0.5) return false;
  return p.soloGames < SMURF_GAMES || p.soloWinRate >= SMURF_WR;
}

// Language-neutral stat line used as a {{stat}} param inside localized
// reasons (e.g. "GOLD II, 55% · 30g"). "unranked" stays as LoL jargon.
function fmt(p: ScoutedPlayer): string {
  const wr = `${Math.round(p.soloWinRate * 100)}% · ${p.soloGames}g`;
  return p.soloRank ? `${p.soloRank}, ${wr}` : `unranked, ${wr}`;
}

function maxBy<T>(arr: T[], f: (x: T) => number): T | null {
  let best: T | null = null;
  let bestV = -Infinity;
  for (const x of arr) {
    const v = f(x);
    if (v > bestV) {
      bestV = v;
      best = x;
    }
  }
  return best;
}

export function readLobby(
  myTeam: ScoutedPlayer[],
  theirTeam: ScoutedPlayer[],
  /** My own cell: never named as my carry or liability (still averaged). */
  localCellId?: number | null
): LobbyRead {
  const allies = myTeam.filter((p) => p.loaded);
  const enemies = theirTeam.filter((p) => p.loaded);
  const others = allies.filter((p) => localCellId == null || p.cellId !== localCellId);

  // Carry: best ally that genuinely stands out (high rank OR strong proven WR).
  let carry: LobbyCallout | null = null;
  const bestAlly = maxBy(others, reliability);
  if (bestAlly) {
    const rv = rankValue(bestAlly.soloRank, bestAlly.soloLp);
    const standout =
      (rv != null && rv >= PLATINUM) ||
      (bestAlly.soloGames >= MIN_SAMPLE && bestAlly.soloWinRate >= 0.56);
    if (standout) {
      carry = {
        name: bestAlly.summonerName,
        reasonKey: "lobby.carryReason",
        reasonParams: { stat: fmt(bestAlly) },
      };
    }
  }

  // Liability: ally we can't lean on (few ranked games / proven low WR).
  // Unranked players are skipped: a missing solo rank (season start, normals
  // player) says nothing about how they play.
  let liability: LobbyCallout | null = null;
  const rankedOthers = others.filter((p) => p.soloRank != null);
  const worstAlly = others.length >= 2 ? minByReliability(rankedOthers) : null;
  if (worstAlly && worstAlly.summonerName !== carry?.name) {
    const small = worstAlly.soloGames < 10;
    const weak =
      small || (worstAlly.soloGames >= MIN_SAMPLE && worstAlly.soloWinRate < 0.45);
    if (weak) {
      liability = {
        name: worstAlly.summonerName,
        reasonKey: small ? "lobby.liabilityFewGames" : "lobby.liabilityForm",
        reasonParams: { stat: fmt(worstAlly) },
      };
    }
  }

  // Top enemy threat: best enemy worth respecting.
  let topThreat: LobbyCallout | null = null;
  const bestEnemy = maxBy(enemies, reliability);
  if (bestEnemy) {
    const rv = rankValue(bestEnemy.soloRank, bestEnemy.soloLp);
    const scary =
      (rv != null && rv >= PLATINUM) ||
      (bestEnemy.soloGames >= MIN_SAMPLE && bestEnemy.soloWinRate >= 0.56);
    if (scary) {
      topThreat = {
        name: bestEnemy.summonerName,
        reasonKey: "lobby.topThreatReason",
        reasonParams: { stat: fmt(bestEnemy) },
      };
    }
  }

  // Balance: average rank of each team (only players with a real rank).
  const balance = teamBalance(allies, enemies);

  return { carry, liability, topThreat, balance };
}

function minByReliability(arr: ScoutedPlayer[]): ScoutedPlayer | null {
  return maxBy(arr, (p) => -reliability(p));
}

export interface DodgeHint {
  severity: "warn";
  /** Rank gap in tiers (the panel composes the localized text from these). */
  tiers: number;
  hasThreat: boolean;
  hasLiability: boolean;
}

// Rank gap (in rankValue units, ~4 per tier) that makes a game an uphill climb.
const OUTRANKED = 8; // ~2 tiers behind
const HEAVILY_OUTRANKED = 12; // ~3 tiers behind

/** A non-pushy "this is an uphill game, maybe dodge" read, derived purely from
 *  the lobby data we already computed. Only fires when the enemy clearly
 *  outranks AND there's an extra negative signal (or the gap is huge) — so it
 *  stays rare and meaningful, not spammy. Dodging costs LP; we only surface it
 *  when the matchup is genuinely lopsided. */
export function dodgeHint(read: LobbyRead): DodgeHint | null {
  if (!read.balance) return null;
  const delta = read.balance.delta; // mine - theirs (negative = enemy stronger)
  const heavy = delta <= -HEAVILY_OUTRANKED;
  const outranked = delta <= -OUTRANKED;
  if (!heavy && !(outranked && (read.liability || read.topThreat))) return null;

  const tiers = Math.round(Math.abs(delta) / 4);
  return {
    severity: "warn",
    tiers,
    hasThreat: read.topThreat != null,
    hasLiability: read.liability != null,
  };
}

function teamBalance(
  allies: ScoutedPlayer[],
  enemies: ScoutedPlayer[]
): { delta: number; textKey: string } | null {
  const avg = (ps: ScoutedPlayer[]): number | null => {
    const vals = ps
      .map((p) => rankValue(p.soloRank, p.soloLp))
      .filter((v): v is number => v != null);
    if (vals.length < 2) return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  };
  const mine = avg(allies);
  const theirs = avg(enemies);
  if (mine == null || theirs == null) return null;
  const delta = mine - theirs;
  const textKey =
    delta >= TIER
      ? "lobby.balanceAhead"
      : delta <= -TIER
        ? "lobby.balanceBehind"
        : "lobby.balanceEven";
  return { delta, textKey };
}

export interface LiveCell {
  championId: number;
  /** "top" / "jungle" / "middle" / "bottom" / "utility", or "" when unknown. */
  position: string;
}

/** Small tags read from their last 20 games (Rafael, 07/12): first time on
 * the champion, off their usual lane, a run of wins or losses. */
export function playerTags(p: ScoutedPlayer, live: LiveCell | undefined): Array<{ key: string; params?: Record<string, number>; bad: boolean }> {
  const out: Array<{ key: string; params?: Record<string, number>; bad: boolean }> = [];
  const champ = live?.championId || p.championId;
  if (champ && p.champGames && !p.champGames[champ]) out.push({ key: "lobby.tags.firstTime", bad: true });
  const pos = live?.position.toUpperCase();
  if (p.mainRole && pos && pos !== p.mainRole) out.push({ key: "lobby.tags.offRole", bad: true });
  if (p.streak) out.push({ key: p.streak.win ? "lobby.tags.winStreak" : "lobby.tags.lossStreak", params: { n: p.streak.n }, bad: !p.streak.win });
  return out;
}
