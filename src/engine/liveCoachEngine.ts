// Live in-game facts. Reads the Live Client snapshot each poll and emits what
// stands out (deaths, health, farm against your laner, objectives about to
// appear). It says what is happening, never what to do about it: no fights,
// objectives, purchases or trips to base are suggested during a game.
//
// 100% derived from Riot's official Live Client Data API — no memory reads,
// no OCR, nothing against Riot's third-party policy.

import type { LiveGamePlayer } from "../services/liveClient";

export type LiveCoachSeverity = "critical" | "warn" | "good" | "info";

export interface LiveCoachInsight {
  /** Stable key so the UI can keep React keys steady across polls. */
  key: string;
  severity: LiveCoachSeverity;
  /** i18n key (liveCoach.*) resolved by the panel/overlay via t(); the spoken
   *  version uses the i18n.t singleton. */
  textKey: string;
  params?: Record<string, string | number>;
}

export interface LiveCoachArgs {
  /** The local player's record from allPlayers (scores, level, position). */
  me: LiveGamePlayer | null;
  /** Enemy laner sharing my position, if resolvable (null in ARAM / unknown). */
  laneOpponent: LiveGamePlayer | null;
  /** Seconds since GameStart. */
  gameTime: number;
  /** Next dragon / baron spawn in game-seconds (from LiveGamePanel timers). */
  nextDragonAt: number | null;
  nextBaronAt: number | null;
  /** My team side. Required for soul/baron-control coaching; omit for the
   *  basic laning insights. */
  myTeam?: "ORDER" | "CHAOS" | null;
  /** Dragons per team (from attributeObjectives) for soul-point awareness. */
  dragonsByTeam?: { ORDER: number; CHAOS: number } | null;
  /** Most recent Baron taker + time, for the buff-active window. */
  lastBaronTeam?: "ORDER" | "CHAOS" | null;
  lastBaronAt?: number | null;
  /** Current HP fraction (0-1) from activePlayer.championStats, for the
   *  low-health line. Omit when unavailable. */
  myHpPct?: number | null;
  /** Swiftplay: only two elemental drakes, Soul = both of them. */
  swiftplay?: boolean;
}

const LANES = new Set(["TOP", "MIDDLE", "BOTTOM"]);
const MIN_GAME_TIME = 90; // <1:30 there's nothing to coach yet
const EXPECTED_CSPM = 6.5; // a clean solo-lane pace; below 70% of it = a leak
const CS_BEHIND = 20; // CS deficit vs your laner that warrants a line
const CS_AHEAD = 25; // CS lead that warrants a line
const DRAGON_PREP_WINDOW = 45; // seconds before spawn to mention it
const BARON_PREP_WINDOW = 60;
// Soul = 4 drakes (2 in Swiftplay); a team one short takes it on its next one.
const SOUL_DRAKES = 4;
const SWIFTPLAY_SOUL_DRAKES = 2;
const BARON_BUFF_SEC = 180; // Baron buff lasts ~3min
const LOW_HP_PCT = 0.2; // mentioned below 20% HP
const RANK: Record<LiveCoachSeverity, number> = {
  critical: 0,
  warn: 1,
  good: 2,
  info: 3,
};

/** Compute coaching insights for the current snapshot. Pure + side-effect free
 *  so it's trivially testable and safe to call every poll. Returns at most 3,
 *  highest severity first, so the overlay stays readable. */
export function coachLiveGame(args: LiveCoachArgs): LiveCoachInsight[] {
  const {
    me,
    laneOpponent,
    gameTime,
    nextDragonAt,
    nextBaronAt,
    myTeam,
    dragonsByTeam,
    lastBaronTeam,
    lastBaronAt,
    myHpPct,
    swiftplay,
  } = args;
  if (!me || gameTime < MIN_GAME_TIME) return [];

  const out: LiveCoachInsight[] = [];
  const minutes = gameTime / 60;
  const isLaner = LANES.has(me.position);
  const k = me.scores.kills;
  const d = me.scores.deaths;
  const a = me.scores.assists;

  // --- Death discipline -------------------------------------------------
  // Deaths only hurt when they outweigh what you give: 11/7/15 is a good
  // game, 1/7/2 is not. Critical needs many deaths AND a KDA under 2.
  const kda = (k + a) / Math.max(1, d);
  if (d >= 7 && kda < 2) {
    out.push({
      key: "deaths-critical",
      severity: "critical",
      textKey: "liveCoach.deathsCritical",
      params: { k, d, a },
    });
  } else if (d >= 4 && d > k + a) {
    out.push({
      key: "deaths-warn",
      severity: "warn",
      textKey: "liveCoach.deathsWarn",
      params: { k, d, a },
    });
  }

  // --- Critically low HP --------------------
  if (typeof myHpPct === "number" && !me.isDead && myHpPct <= LOW_HP_PCT) {
    out.push({
      key: "low-hp",
      severity: "warn",
      textKey: "liveCoach.lowHp",
      params: { hp: Math.round(myHpPct * 100) },
    });
  }

  // --- Laning: relative to your direct opponent when we can resolve them,
  //     otherwise an absolute CS-pace check. -----------------------------
  if (isLaner) {
    if (laneOpponent && LANES.has(laneOpponent.position)) {
      const diff = me.scores.creepScore - laneOpponent.scores.creepScore;
      if (diff <= -CS_BEHIND) {
        out.push({
          key: "lane-behind",
          severity: "warn",
          textKey: "liveCoach.laneBehind",
          params: { diff, champ: laneOpponent.championName },
        });
      } else if (diff >= CS_AHEAD) {
        out.push({
          key: "lane-ahead",
          severity: "good",
          textKey: "liveCoach.laneAhead",
          params: { diff, champ: laneOpponent.championName },
        });
      }
      if (me.level <= laneOpponent.level - 2) {
        out.push({
          key: "lvl-behind",
          severity: "warn",
          textKey: "liveCoach.lvlBehind",
          params: { levels: laneOpponent.level - me.level, champ: laneOpponent.championName },
        });
      }
    } else if (minutes >= 5) {
      const expected = Math.round(minutes * EXPECTED_CSPM);
      if (me.scores.creepScore < expected * 0.7) {
        out.push({
          key: "cs-pace",
          severity: "warn",
          textKey: "liveCoach.csPace",
          params: { cs: me.scores.creepScore, min: Math.floor(minutes), expected },
        });
      }
    }
  }

  // --- Objective prep ---------------------------------------------------
  if (nextBaronAt !== null) {
    const eta = Math.round(nextBaronAt - gameTime);
    if (eta >= 0 && eta <= BARON_PREP_WINDOW) {
      out.push({
        key: "obj-baron",
        severity: "warn",
        textKey: "liveCoach.objBaron",
        params: { eta },
      });
    }
  }
  if (nextDragonAt !== null) {
    const eta = Math.round(nextDragonAt - gameTime);
    if (eta >= 0 && eta <= DRAGON_PREP_WINDOW) {
      out.push({
        key: "obj-dragon",
        severity: "warn",
        textKey: "liveCoach.objDragon",
        params: { eta },
      });
    }
  }

  // --- Objective control: dragon soul + active Baron buff ---------------
  const other =
    myTeam === "ORDER" ? "CHAOS" : myTeam === "CHAOS" ? "ORDER" : null;
  if (myTeam && other && dragonsByTeam) {
    const mine = dragonsByTeam[myTeam];
    const theirs = dragonsByTeam[other];
    const soulAt = swiftplay ? SWIFTPLAY_SOUL_DRAKES : SOUL_DRAKES;
    // Once either team has Soul the race is over: next drake is Elder. In
    // Swiftplay a 1-1 split also ends it (only two drakes ever spawn).
    const soulClaimed =
      mine >= soulAt || theirs >= soulAt || (!!swiftplay && mine > 0 && theirs > 0);
    if (!soulClaimed && theirs >= soulAt - 1) {
      out.push({
        key: "soul-deny",
        severity: "critical",
        textKey: "liveCoach.soulDeny",
      });
    } else if (!soulClaimed && mine >= soulAt - 1) {
      out.push({
        key: "soul-take",
        severity: "good",
        textKey: "liveCoach.soulTake",
      });
    }
  }
  if (myTeam && other && lastBaronTeam && typeof lastBaronAt === "number") {
    const remaining = Math.round(BARON_BUFF_SEC - (gameTime - lastBaronAt));
    if (remaining > 0) {
      if (lastBaronTeam === other) {
        out.push({
          key: "baron-enemy",
          severity: "warn",
          textKey: "liveCoach.baronEnemy",
          params: { sec: remaining },
        });
      } else {
        out.push({
          key: "baron-mine",
          severity: "good",
          textKey: "liveCoach.baronMine",
          params: { sec: remaining },
        });
      }
    }
  }

  out.sort((x, y) => RANK[x.severity] - RANK[y.severity]);
  return out.slice(0, 3);
}
