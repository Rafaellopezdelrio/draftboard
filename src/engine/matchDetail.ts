// Details of one match for the post-game screen, the profile rows and the
// live player card: runes, a score and place for each of the 10 players,
// who killed who, per-player gold/XP/CS over time, the big monsters, and
// short tags for a game. All from match-v5 and its timeline.

import type { MatchFull, MatchParticipant, MatchTimeline, TimelineEvent } from "../services/riotApi";
import { computeGpi } from "./gpiEngine";
import { isRiftQueue } from "./rankBenchmarks";
import { ladderValue, type LpPoint } from "../services/lpHistory";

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
  nextEndTs: number | null = null
): number | null {
  let before: LpPoint | null = null;
  let after: LpPoint | null = null;
  for (const p of points) {
    if (p.t <= endTs) before = p;
    else if (!after) after = p;
  }
  if (!before || !after) return null;
  if (prevEndTs != null && before.t <= prevEndTs) return null;
  if (nextEndTs != null && after.t > nextEndTs) return null;
  return ladderValue(after) - ladderValue(before);
}

/** LP change per game id for one queue's games (newest first, as stored). */
export function lpChanges(points: LpPoint[], games: Array<{ matchId: string; gameEndTimestampMs: number }>): Map<string, number> {
  const out = new Map<string, number>();
  games.forEach((g, i) => {
    const next = i > 0 ? games[i - 1].gameEndTimestampMs : null;
    const prev = i + 1 < games.length ? games[i + 1].gameEndTimestampMs : null;
    const d = lpChangeFor(points, g.gameEndTimestampMs, prev, next);
    if (d != null) out.set(g.matchId, d);
  });
  return out;
}
