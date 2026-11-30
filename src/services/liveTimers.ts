// Objective spawn projection from the Live Client event log. Shared by
// LiveGamePanel and the in-game OverlayApp, which each used to carry their own
// inline copy of this logic (and they had drifted — the overlay copy skipped
// the EventTime type-guard the panel had). One pure, tested definition now.
//
// 100% derived from Riot's official Live Client Data API event log — no memory
// reads, no OCR. ToS-safe.

import type { LiveGameEvent } from "./liveClient";

// Riot's spawn timers (seconds of game clock), season 2026 (patch 26.1+:
// Atakhan removed, Baron back to 20:00). Source: Riot patch notes 26.1.
export const DRAGON_RESPAWN_SEC = 5 * 60; // 5min
export const BARON_RESPAWN_SEC = 6 * 60; // 6min
export const FIRST_DRAGON_SPAWN_SEC = 5 * 60; // 5min from game start
export const FIRST_BARON_SPAWN_SEC = 20 * 60; // 20min from game start
// Void Grubs and Rift Herald spawn once each in the Baron pit.
export const GRUBS_SPAWN_SEC = 8 * 60;
export const HERALD_SPAWN_SEC = 15 * 60;
// The first Baron countdown only shows in the last 3 minutes: a 17-minute
// timer from the start is noise on the panel and overlay.
const BARON_SHOW_BEFORE_SEC = 3 * 60;
export const FIRST_BARON_SHOW_SEC = FIRST_BARON_SPAWN_SEC - BARON_SHOW_BEFORE_SEC;
// Elder replaces the elemental drakes once a team has Soul (4 drakes): it
// spawns 6min after the Soul drake and respawns 6min after each Elder kill.
export const ELDER_RESPAWN_SEC = 6 * 60;
// Swiftplay (patch 26.1): no Grubs or Herald, Baron at 12:00, at most two
// elemental drakes, Elder at 15:00 (a drake still in the pit then despawns).
export const SWIFTPLAY_BARON_SPAWN_SEC = 12 * 60;
export const SWIFTPLAY_ELDER_SPAWN_SEC = 15 * 60;
const SWIFTPLAY_MAX_DRAKES = 2;
/** Live Client gameData.mapNumber for Summoner's Rift. Other maps (Howling
 *  Abyss, Arena, ...) have no dragon/baron. */
export const SUMMONERS_RIFT_MAP = 11;

/** Live Client gameData.gameMode for queue 480. */
export function isSwiftplay(gameMode: string | null | undefined): boolean {
  return (gameMode ?? "").toUpperCase() === "SWIFTPLAY";
}

export interface DerivedTimers {
  /** Game time in seconds when the next dragon is up. Stays at that time
   *  (reads "now") while the dragon is alive. */
  nextDragonAt: number | null;
  /** True when that next dragon is the Elder. */
  nextDragonElder: boolean;
  nextBaronAt: number | null;
  /** Void Grubs: spawn time until taken; null once taken, once the pit is
   *  Herald's (15:00) or in Swiftplay. */
  grubsAt: number | null;
  /** Rift Herald: spawn time until taken; null once taken, once the pit is
   *  Baron's (20:00) or in Swiftplay. */
  heraldAt: number | null;
}

const NO_TIMERS: DerivedTimers = {
  nextDragonAt: null,
  nextDragonElder: false,
  nextBaronAt: null,
  grubsAt: null,
  heraldAt: null,
};

/** Seconds → "M:SS". Clamps negatives to 0 so a passed ETA reads "0:00", not
 *  "-1:59". Shared by the live panel + overlay clocks. */
export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, "0")}`;
}

/**
 * Project the next objective spawns from the past kill events. Pure: depends
 * only on the event log + current game time, so it's trivially testable and
 * safe to call every poll.
 */
export function deriveTimers(
  events: LiveGameEvent[],
  gameTime: number,
  opts: {
    /** gameData.mapNumber; when given and not the Rift, there are no timers. */
    mapNumber?: number;
    /** gameData.gameMode; "SWIFTPLAY" switches to the Swiftplay schedule. */
    gameMode?: string | null;
    /** Team-attributed elemental drake counts (liveClient.attributeObjectives),
     *  used to detect Soul -> Elder (6min) timing. */
    dragonsByTeam?: { ORDER: number; CHAOS: number } | null;
  } = {}
): DerivedTimers {
  if (opts.mapNumber !== undefined && opts.mapNumber !== SUMMONERS_RIFT_MAP) {
    return NO_TIMERS;
  }
  const swift = isSwiftplay(opts.gameMode);
  let lastDragonKill: number | null = null;
  let lastDragonElder = false;
  let elementalKills = 0;
  let lastBaronKill: number | null = null;
  let grubsTaken = false;
  let heraldTaken = false;

  // Team attribution of objective kills lives in liveClient.attributeObjectives
  // (joins KillerName -> allPlayers[].team). Here we only need the last-kill
  // timestamps to project the next spawn.
  for (const ev of events) {
    if (typeof ev.EventTime !== "number") continue;
    if (ev.EventName === "DragonKill") {
      lastDragonKill = ev.EventTime;
      lastDragonElder = ev.DragonType === "Elder";
      if (!lastDragonElder) elementalKills++;
    } else if (ev.EventName === "BaronKill") {
      lastBaronKill = ev.EventTime;
    } else if (ev.EventName === "HordeKill") {
      grubsTaken = true;
    } else if (ev.EventName === "HeraldKill") {
      heraldTaken = true;
    }
  }

  let nextDragonAt: number;
  let nextDragonElder: boolean;
  if (lastDragonElder && lastDragonKill !== null) {
    nextDragonAt = lastDragonKill + ELDER_RESPAWN_SEC;
    nextDragonElder = true;
  } else if (swift) {
    // Elder comes at 15:00 whatever happened before; a drake that would
    // come later (or a third one) never spawns.
    const drakeAt =
      lastDragonKill !== null ? lastDragonKill + DRAGON_RESPAWN_SEC : FIRST_DRAGON_SPAWN_SEC;
    nextDragonElder =
      elementalKills >= SWIFTPLAY_MAX_DRAKES ||
      drakeAt >= SWIFTPLAY_ELDER_SPAWN_SEC ||
      gameTime >= SWIFTPLAY_ELDER_SPAWN_SEC;
    nextDragonAt = nextDragonElder ? SWIFTPLAY_ELDER_SPAWN_SEC : drakeAt;
  } else {
    // Soul = a team on 4 drakes. Attributed counts can miss kills, so the raw
    // elemental total only rules Soul out (<4) or forces it (>=7, since 3+3
    // is the most possible without Soul).
    const byTeam = opts.dragonsByTeam;
    const soulClaimed =
      elementalKills >= 7 ||
      (elementalKills >= 4 && !!byTeam && (byTeam.ORDER >= 4 || byTeam.CHAOS >= 4));
    nextDragonElder = soulClaimed;
    nextDragonAt =
      lastDragonKill === null
        ? FIRST_DRAGON_SPAWN_SEC
        : lastDragonKill + (soulClaimed ? ELDER_RESPAWN_SEC : DRAGON_RESPAWN_SEC);
  }

  const firstBaron = swift ? SWIFTPLAY_BARON_SPAWN_SEC : FIRST_BARON_SPAWN_SEC;
  const nextBaronAt =
    lastBaronKill !== null
      ? lastBaronKill + BARON_RESPAWN_SEC
      : gameTime >= firstBaron - BARON_SHOW_BEFORE_SEC
        ? firstBaron
        : null;

  const grubsAt = swift || grubsTaken || gameTime >= HERALD_SPAWN_SEC ? null : GRUBS_SPAWN_SEC;
  const heraldAt =
    swift || heraldTaken || gameTime >= FIRST_BARON_SPAWN_SEC ? null : HERALD_SPAWN_SEC;

  return { nextDragonAt, nextDragonElder, nextBaronAt, grubsAt, heraldAt };
}
