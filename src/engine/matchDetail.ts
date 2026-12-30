// Details of one match for the post-game screen, the profile rows and the
// live player card: runes, a score and place for each of the 10 players,
// who killed who, per-player gold/XP/CS over time, the big monsters, and
// short tags for a game. All from match-v5 and its timeline.

import type { MatchFull, MatchParticipant, MatchTimeline, TimelineEvent } from "../services/riotApi";
import { computeGpi } from "./gpiEngine";
import { isRiftQueue } from "./rankBenchmarks";
import { atIronFloor, countedBetween, ladderValue, lpReferences, type LpPoint } from "../services/lpHistory";
import { isRemake } from "./remake";

export interface Runes {
  primaryStyle: number;
  subStyle: number;
  keystone: number;
  /** The four runes of the main tree, keystone first. */
  primary: number[];
  sub: number[];
  shards: number[];
}

/** match-v5 `perks` into plain lists; null when missing or malformed. */
export function runesOf(perks: unknown): Runes | null {
  const p = perks as {
    styles?: Array<{ style?: number; selections?: Array<{ perk?: number }> }>;
    statPerks?: { offense?: number; flex?: number; defense?: number };
  } | null;
  const [main, second] = p?.styles ?? [];
  const primary = (main?.selections ?? []).map((s) => s.perk ?? 0).filter((x) => x > 0);
  if (!main?.style || primary.length === 0) return null;
  const st = p?.statPerks;
  return {
    primaryStyle: main.style,
    subStyle: second?.style ?? 0,
    keystone: primary[0],
    primary,
    sub: (second?.selections ?? []).map((s) => s.perk ?? 0).filter((x) => x > 0),
    shards: st ? [st.offense ?? 0, st.flex ?? 0, st.defense ?? 0].filter((x) => x > 0) : [],
  };
}

const STYLE_ICON: Record<number, string> = {
  8000: "7201_precision",
  8100: "7200_domination",
  8200: "7202_sorcery",
  8300: "7203_whimsy",
  8400: "7204_resolve",
};
/** Icon of a rune tree (Precision, Domination…); null for unknown ids. */
export function runeStyleIconUrl(style: number): string | null {
  const f = STYLE_ICON[style];
  return f ? `https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/perk-images/styles/${f}.png` : null;
}

export interface PlayerScore {
  score: number;
  /** 1 = best of the 10. */
  place: number;
}

/** Our GPI score for every player (same rank scale for all) and their place.
 *  Empty outside Summoner's Rift, where the score means nothing. */
export function scoreAll(match: MatchFull, rankTier: string | null, timeline: MatchTimeline | null = null): Map<string, PlayerScore> {
  const out = new Map<string, PlayerScore>();
  if (!isRiftQueue(match.queueId)) return out;
  const scored = match.participants
    .filter((p) => p.puuid)
    .map((p) => ({ puuid: p.puuid, score: computeGpi(match, p.puuid, rankTier, timeline)?.total ?? null }))
    .filter((s): s is { puuid: string; score: number } => s.score != null)
    .sort((a, b) => b.score - a.score);
  scored.forEach((s, i) => out.set(s.puuid, { score: s.score, place: i + 1 }));
  return out;
}

/** Share of the team's champion damage (0-1). */
export function damageShare(match: MatchFull, p: MatchParticipant): number {
  const team = match.participants.filter((x) => x.teamId === p.teamId).reduce((s, x) => s + (x.totalDamageDealtToChampions ?? 0), 0);
  return team > 0 ? (p.totalDamageDealtToChampions ?? 0) / team : 0;
}

/** Kill participation (0-1). */
export function killShare(match: MatchFull, p: MatchParticipant): number {
  const kills = match.participants.filter((x) => x.teamId === p.teamId).reduce((s, x) => s + (x.kills ?? 0), 0);
  return kills > 0 ? ((p.kills ?? 0) + (p.assists ?? 0)) / kills : 0;
}

const ROLE_ORDER = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"];
/** A team in lane order (top to support). */
export function byLane(players: MatchParticipant[]): MatchParticipant[] {
  const rank = (p: MatchParticipant) => {
    const i = ROLE_ORDER.indexOf(p.position);
    return i < 0 ? 9 : i;
  };
  return [...players].sort((a, b) => rank(a) - rank(b) || a.participantId - b.participantId);
}

export interface KillMatrix {
  /** My team, lane order. */
  rows: MatchParticipant[];
  /** Enemy team, lane order. */
  cols: MatchParticipant[];
  /** kills[r][c]: times row player killed column player. */
  kills: number[][];
  /** deaths[r][c]: times column player killed row player. */
  deaths: number[][];
}

export function killMatrix(timeline: MatchTimeline | null, participants: MatchParticipant[], myTeam: number): KillMatrix | null {
  if (!timeline) return null;
  const rows = byLane(participants.filter((p) => p.teamId === myTeam));
  const cols = byLane(participants.filter((p) => p.teamId !== myTeam));
  const ri = new Map(rows.map((p, i) => [p.participantId, i]));
  const ci = new Map(cols.map((p, i) => [p.participantId, i]));
  const kills = rows.map(() => cols.map(() => 0));
  const deaths = rows.map(() => cols.map(() => 0));
  for (const f of timeline.frames) {
    for (const e of f.events) {
      if (e.type !== "CHAMPION_KILL") continue;
      const k = e as Extract<TimelineEvent, { type: "CHAMPION_KILL" }>;
      const r1 = ri.get(k.killerId);
      const c1 = ci.get(k.victimId);
      if (r1 !== undefined && c1 !== undefined) kills[r1][c1] += 1;
      const r2 = ri.get(k.victimId);
      const c2 = ci.get(k.killerId);
      if (r2 !== undefined && c2 !== undefined) deaths[r2][c2] += 1;
    }
  }
  return { rows, cols, kills, deaths };
}

export type SeriesMetric = "gold" | "xp" | "cs" | "damage" | "taken" | "kills" | "wards";
export const SERIES_METRICS: SeriesMetric[] = ["gold", "xp", "cs", "damage", "taken", "kills", "wards"];

/** Value per minute for each player (participantId → one number per frame).
 *  Kills and wards are counted from the events up to each frame. */
export function playerSeries(timeline: MatchTimeline | null, metric: SeriesMetric): Map<number, number[]> {
  const out = new Map<number, number[]>();
  if (!timeline) return out;
  const counted = new Map<number, number>();
  for (const f of timeline.frames) {
    if (metric === "kills" || metric === "wards") {
      for (const e of f.events ?? []) {
        const who =
          metric === "kills" && e.type === "CHAMPION_KILL" ? (e as { killerId: number }).killerId
          : metric === "wards" && e.type === "WARD_PLACED" && (e as { wardType: string }).wardType !== "UNDEFINED" ? (e as { creatorId: number }).creatorId
          : 0;
        if (who > 0) counted.set(who, (counted.get(who) ?? 0) + 1);
      }
    }
    for (const [id, pf] of Object.entries(f.participantFrames ?? {})) {
      const v =
        metric === "gold" ? pf.totalGold
        : metric === "xp" ? pf.xp
        : metric === "cs" ? (pf.minionsKilled ?? 0) + (pf.jungleMinionsKilled ?? 0)
        : metric === "damage" ? pf.damageStats?.totalDamageDoneToChampions
        : metric === "taken" ? pf.damageStats?.totalDamageTaken
        : counted.get(Number(id)) ?? 0;
      const list = out.get(Number(id)) ?? [];
      list.push(v ?? 0);
      out.set(Number(id), list);
    }
  }
  return out;
}

/** The metrics this game has numbers for (old games lack damage). */
export function seriesWithData(timeline: MatchTimeline | null): SeriesMetric[] {
  return SERIES_METRICS.filter((m) => [...playerSeries(timeline, m).values()].some((s) => s.some((v) => v > 0)));
}

export type MonsterKind = "dragon" | "elder" | "baron" | "herald" | "grubs" | "atakhan";
export interface MonsterEvent {
  at: number;
  kind: MonsterKind;
  /** Team that took it. */
  teamId: number;
}

/** Big monsters taken, in order (for the time axis). */
export function monsterEvents(timeline: MatchTimeline | null, participants: MatchParticipant[]): MonsterEvent[] {
  if (!timeline) return [];
  const team = new Map(participants.map((p) => [p.participantId, p.teamId]));
  const out: MonsterEvent[] = [];
  for (const f of timeline.frames) {
    for (const e of f.events) {
      if (e.type !== "ELITE_MONSTER_KILL") continue;
      const m = e as Extract<TimelineEvent, { type: "ELITE_MONSTER_KILL" }> & { killerTeamId?: number };
      const kind: MonsterKind | null =
        m.monsterType === "DRAGON" ? (m.monsterSubType === "ELDER_DRAGON" ? "elder" : "dragon")
        : m.monsterType === "BARON_NASHOR" ? "baron"
        : m.monsterType === "RIFTHERALD" ? "herald"
        : m.monsterType === "HORDE" ? "grubs"
        : m.monsterType === "ATAKHAN" ? "atakhan"
        : null;
      const teamId = m.killerTeamId ?? team.get(m.killerId);
      if (kind && teamId) out.push({ at: m.timestamp, kind, teamId });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

export type GameTag = "mvp" | "carried" | "mostDamage" | "aheadOfLane" | "greatTeam" | "goodTeam";

/** Up to two short labels for a game, most telling first. */
export function gameTags(match: MatchFull, me: MatchParticipant, scores: Map<string, PlayerScore>): GameTag[] {
  const tags: GameTag[] = [];
  const team = match.participants.filter((p) => p.teamId === me.teamId);
  const mine = scores.get(me.puuid);
  if (mine?.place === 1) tags.push("mvp");
  else if (mine && team.every((p) => p.puuid === me.puuid || (scores.get(p.puuid)?.score ?? 0) <= mine.score)) tags.push("carried");
  if (team.every((p) => (p.totalDamageDealtToChampions ?? 0) <= (me.totalDamageDealtToChampions ?? 0))) tags.push("mostDamage");
  const opp = match.participants.find((p) => p.teamId !== me.teamId && p.position && p.position === me.position);
  if (opp && (opp.goldEarned ?? 0) > 0 && (me.goldEarned ?? 0) >= (opp.goldEarned ?? 0) * 1.1) tags.push("aheadOfLane");
  const others = team.filter((p) => p.puuid !== me.puuid).map((p) => scores.get(p.puuid)?.score).filter((s): s is number => s != null);
  if (others.length) {
    const avg = others.reduce((s, v) => s + v, 0) / others.length;
    if (avg >= 70) tags.push("greatTeam");
    else if (avg >= 60) tags.push("goodTeam");
  }
  return tags.slice(0, 2);
}

interface Counted { wins: number; losses: number }

/** Whether Riot counted other games between two reads than the ones given. */
function hidesGames(a: LpPoint, b: LpPoint, games: Counted): boolean {
  const c = countedBetween(a, b);
  return (c.wins != null && c.wins !== games.wins) || (c.losses != null && c.losses !== games.losses);
}

/** The reads, plus the repeated ones at the Solo/Duo floor (their game count is not known). */
function withRepeats(points: LpPoint[], solo: boolean): LpPoint[] {
  return !solo ? points : points.flatMap((p, i) => {
    const t = p.zeroConfirmedAt;
    return t && t > p.t && t < (points[i + 1]?.t ?? Infinity) && p.seasonId && atIronFloor(p)
      ? [p, { ...p, t, wins: undefined, losses: undefined }] : [p];
  });
}

/**
 * LP won or lost in a ranked game, from the app's own LP points: the last
 * point before the game ended against the first one after it. Both must fall
 * between the previous and the next game of that queue, or the change would
 * mix two games: null then, and when there is no such pair.
 */
export function lpChangeFor(
  points: LpPoint[],
  endTs: number,
  prevEndTs: number | null = null,
  nextEndTs: number | null = null,
  references = lpReferences(points),
  expected: Counted | null = null
): number | null {
  let before: LpPoint | null = null;
  let after: LpPoint | null = null;
  for (const p of points) {
    if (p.t <= endTs) before = p;
    else if (!after) after = p;
  }
  if (!before || !after || references.has(after)) return null;
  if (prevEndTs != null && before.t <= prevEndTs) return null;
  if (nextEndTs != null && after.t > nextEndTs) return null;
  if (expected && hidesGames(before, after, expected)) return null;
  const delta = ladderValue(after) - ladderValue(before);
  // No single loss costs a division, nor does a win earn a whole tier: games are missing.
  if (delta <= -100 || delta >= 400) return null;
  // A smaller jump across separate days may include missing games too.
  // This is a confidence guard on sparse reads, not a cap on LP per win.
  if (delta >= 100 && after.t - before.t > 86_400_000) return null;
  return delta;
}

export interface LpGame { matchId: string; gameEndTimestampMs: number; win?: boolean; queueId?: number; durationSec?: number }

/**
 * LP change per game id for one queue's games (newest first, as stored).
 * `hiddenBefore`: the list may lack games that ended up to then.
 */
export function lpChanges(
  points: LpPoint[],
  games: LpGame[],
  hiddenBefore: number | null = null
): Map<string, number> {
  const out = new Map<string, number>();
  // Only game attribution uses the repeat. Charts still count rank changes only.
  const reads = withRepeats(points, games[0]?.queueId === 420);
  const references = lpReferences(reads);
  games.forEach((g, i) => {
    if (isRemake({ durationSec: g.durationSec ?? 0 })) return;
    const next = i > 0 ? games[i - 1].gameEndTimestampMs : null;
    const previous = games[i + 1];
    const prev = previous?.gameEndTimestampMs ?? hiddenBefore;
    const one = g.win == null ? null : { wins: g.win ? 1 : 0, losses: g.win ? 0 : 1 };
    let d = lpChangeFor(reads, g.gameEndTimestampMs, prev, next, references, one);
    // Only remakes share the gap: they give no LP, so the counters settle it.
    if (d == null && one) {
      const real = (x: LpGame) => !isRemake({ durationSec: x.durationSec ?? 0 });
      const after = games.slice(0, i).reverse().find(real)?.gameEndTimestampMs ?? null;
      const before = games.slice(i + 1).find(real)?.gameEndTimestampMs ?? hiddenBefore;
      const j = reads.findIndex((p) => p.t > g.gameEndTimestampMs);
      const c = j > 0 ? countedBetween(reads[j - 1], reads[j]) : null;
      if (c?.wins != null && c.losses != null) d = lpChangeFor(reads, g.gameEndTimestampMs, before, after, references, one);
    }
    // Exactly loss → win from the floor: only the win can explain a gain.
    // Without a reading between them, leave the loss itself unlabelled.
    if (d == null && g.queueId === 420 && g.win && previous?.win === false && previous.queueId === 420) {
      const j = reads.findIndex(p => p.t > g.gameEndTimestampMs);
      const start = reads[j - 1];
      const end = reads[j];
      if (start && atIronFloor(start) && start.t < previous.gameEndTimestampMs &&
          start.seasonId && start.seasonId === end.seasonId &&
          ladderValue(end) > 0) {
        d = lpChangeFor(reads, g.gameEndTimestampMs, games[i + 2]?.gameEndTimestampMs ?? hiddenBefore, next, references, { wins: 1, losses: 1 });
      }
    }
    if (d === 0 && g.win !== false) return;
    if (d == null || (g.win === false && d > 0) || (g.win === true && d < 0)) return;
    out.set(g.matchId, d);
  });
  return out;
}

/**
 * LP over the games of one queue that ended in [from, to): null unless the
 * reads around them hold those games and no other. `games`: as in lpChanges.
 */
export function lpOver(
  points: LpPoint[],
  games: LpGame[],
  from: number,
  to: number,
  hiddenBefore: number | null = null
): number | null {
  const inside = games.filter((g) => g.gameEndTimestampMs >= from && g.gameEndTimestampMs < to);
  const real = inside.filter((g) => !isRemake({ durationSec: g.durationSec ?? 0 }));
  if (real.length === 0) return null;
  if (real.length === 1) return lpChanges(points, games, hiddenBefore).get(real[0].matchId) ?? null;
  const next = games[games.indexOf(inside[0]) - 1]?.gameEndTimestampMs ?? null;
  const prev = games[games.indexOf(inside[inside.length - 1]) + 1]?.gameEndTimestampMs ?? hiddenBefore;
  const reads = withRepeats(points, real[0].queueId === 420);
  const first = real[real.length - 1].gameEndTimestampMs;
  let before: LpPoint | null = null;
  for (const p of reads) if (p.t <= first) before = p;
  const after = reads.find((p) => p.t > real[0].gameEndTimestampMs);
  if (!before || !after || (prev != null && before.t <= prev) || (next != null && after.t > next)) return null;
  const start = before.t;
  const references = lpReferences(reads);
  if (reads.some((p) => p.t > start && p.t <= after.t && references.has(p))) return null;
  const wins = real.filter((g) => g.win).length;
  const losses = real.length - wins;
  if (hidesGames(before, after, { wins, losses })) return null;
  const delta = ladderValue(after) - ladderValue(before);
  // The same limits as one game's change, per game.
  if (delta <= -100 * Math.max(1, losses) || delta >= 400 * Math.max(1, wins)) return null;
  if ((wins === 0 && delta > 0) || (losses === 0 && delta < 0)) return null;
  return delta;
}
