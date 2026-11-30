// Post-game views built from match-v5 and its timeline: the kills grouped
// into fights, and the gold gap minute by minute (team and lane), always
// from the player's side (positive = ahead).

import type { MatchParticipant, MatchTimeline, TimelineEvent } from "../services/riotApi";

export interface KillEvent {
  /** Milliseconds from the start. */
  at: number;
  /** participantId; 0 = a tower or minions. */
  killer: number;
  victim: number;
  assists: number[];
}

export interface Fight {
  start: number;
  end: number;
  kills: KillEvent[];
  /** Kills by the player's team / by the enemy team. */
  mine: number;
  theirs: number;
}

export function killEvents(tl: MatchTimeline | null): KillEvent[] {
  if (!tl) return [];
  const out: KillEvent[] = [];
  for (const f of tl.frames) {
    for (const e of f.events) {
      if (e.type !== "CHAMPION_KILL") continue;
      const k = e as Extract<TimelineEvent, { type: "CHAMPION_KILL" }>;
      out.push({ at: k.timestamp, killer: k.killerId, victim: k.victimId, assists: k.assistingParticipantIds ?? [] });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Kills less than `gapMs` after the previous one belong to the same fight. */
export function groupFights(
  kills: KillEvent[],
  participants: Pick<MatchParticipant, "participantId" | "teamId">[],
  myTeam: number,
  gapMs = 20_000
): Fight[] {
  const team = new Map(participants.map((p) => [p.participantId, p.teamId]));
  const fights: Fight[] = [];
  for (const k of kills) {
    let f = fights[fights.length - 1];
    if (!f || k.at - f.end > gapMs) {
      f = { start: k.at, end: k.at, kills: [], mine: 0, theirs: 0 };
      fights.push(f);
    }
    f.kills.push(k);
    f.end = k.at;
    // Whose kill: the victim's opponents (covers tower/minion executions too).
    const victimTeam = team.get(k.victim);
    if (victimTeam === undefined) continue;
    if (victimTeam === myTeam) f.theirs += 1;
    else f.mine += 1;
  }
  return fights;
}

export interface GoldPoint {
  min: number;
  /** My team's total gold minus the enemy's. */
  team: number;
  /** My gold minus my lane opponent's; null without an opponent. */
  lane: number | null;
}

export function goldDiffSeries(
  tl: MatchTimeline | null,
  participants: Pick<MatchParticipant, "participantId" | "teamId" | "position">[],
  myId: number
): GoldPoint[] {
  if (!tl) return [];
  const me = participants.find((p) => p.participantId === myId);
  if (!me) return [];
  const opp = me.position
    ? participants.find((p) => p.teamId !== me.teamId && p.position === me.position)
    : undefined;
  return tl.frames.map((f) => {
    let team = 0;
    for (const p of participants) {
      const g = f.participantFrames[String(p.participantId)]?.totalGold ?? 0;
      team += p.teamId === me.teamId ? g : -g;
    }
    const mine = f.participantFrames[String(myId)]?.totalGold;
    const theirs = opp ? f.participantFrames[String(opp.participantId)]?.totalGold : undefined;
    return {
      min: Math.round(f.timestamp / 60_000),
      team,
      lane: mine != null && theirs != null ? mine - theirs : null,
    };
  });
}

/** mm:ss from milliseconds. */
export function clockMs(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
