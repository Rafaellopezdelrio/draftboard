// Live objective timers shown while a game is in progress.
//
// When the Live Client API (localhost:2999) is reachable we drive the
// countdowns from the real game clock + recorded kill events (the shared
// deriveTimers, same as the simple view and the overlay), so the numbers
// tick down in real time. When the API isn't available (older LoL build,
// game just starting) we degrade to a static reference card so the user
// still sees the canonical spawn schedule.

import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useLiveGame, useLiveGameTime } from "../hooks/useLiveGame";
import {
  BARON_RESPAWN_SEC,
  DRAGON_RESPAWN_SEC,
  FIRST_BARON_SPAWN_SEC,
  FIRST_DRAGON_SPAWN_SEC,
  GRUBS_SPAWN_SEC,
  HERALD_SPAWN_SEC,
  deriveTimers,
  formatTime,
} from "../services/liveTimers";
import { attributeObjectives, type LiveGameEvent } from "../services/liveClient";
import { Activity, Bug, Eye, Flame, Skull } from "lucide-react";

type RowKey = "drake" | "grubs" | "herald" | "baron";

interface TimerRow {
  key: RowKey;
  IconComponent: React.ComponentType<{ className?: string }>;
  color: string;
  /** Solid bg class for the progress bar fill. Must be a literal class
   *  so Tailwind JIT scans it at build time (dynamic concat breaks JIT). */
  fillColor: string;
  ringColor: string;
  firstSpawnSec: number;
  /** 0 = spawns once per game. */
  respawnSec: number;
}

// Summoner's Rift, season 2026 (patch 26.1+): no Atakhan, Baron at 20:00.
const TIMERS: TimerRow[] = [
  {
    key: "drake",
    IconComponent: Flame,
    color: "text-orange-300",
    fillColor: "bg-orange-300",
    ringColor: "border-orange-300/40 bg-orange-300/5",
    firstSpawnSec: FIRST_DRAGON_SPAWN_SEC,
    respawnSec: DRAGON_RESPAWN_SEC,
  },
  {
    key: "grubs",
    IconComponent: Bug,
    color: "text-green-300",
    fillColor: "bg-green-300",
    ringColor: "border-green-300/40 bg-green-300/5",
    firstSpawnSec: GRUBS_SPAWN_SEC,
    respawnSec: 0,
  },
  {
    key: "herald",
    IconComponent: Eye,
    color: "text-purple-300",
    fillColor: "bg-purple-300",
    ringColor: "border-purple-300/40 bg-purple-300/5",
    firstSpawnSec: HERALD_SPAWN_SEC,
    respawnSec: 0,
  },
  {
    key: "baron",
    IconComponent: Skull,
    color: "text-bad",
    fillColor: "bg-bad",
    ringColor: "border-bad/40 bg-bad/5",
    firstSpawnSec: FIRST_BARON_SPAWN_SEC,
    respawnSec: BARON_RESPAWN_SEC,
  },
];

/** Last kill time of a respawning objective, for the "last at" line. */
function lastKillAt(events: LiveGameEvent[], name: string): number | null {
  let at: number | null = null;
  for (const ev of events) {
    if (ev.EventName === name && typeof ev.EventTime === "number") at = ev.EventTime;
  }
  return at;
}

export function InGameTimers() {
  const { t } = useTranslation();
  const liveState = useLiveGame(true);
  const liveTime = useLiveGameTime(liveState);
  const snapshot = liveState.inGame ? liveState.snapshot : null;

  const live = useMemo(() => {
    if (!snapshot) return null;
    const { gameData, events, allPlayers } = snapshot;
    const timers = deriveTimers(events, gameData.gameTime, {
      mapNumber: gameData.mapNumber,
      gameMode: gameData.gameMode,
      dragonsByTeam: attributeObjectives(events, allPlayers).dragonsByTeam,
    });
    const at: Record<RowKey, number | null> = {
      drake: timers.nextDragonAt,
      grubs: timers.grubsAt,
      herald: timers.heraldAt,
      baron: timers.nextBaronAt,
    };
    const lastAt: Record<RowKey, number | null> = {
      drake: lastKillAt(events, "DragonKill"),
      grubs: null,
      herald: null,
      baron: lastKillAt(events, "BaronKill"),
    };
    return { elder: timers.nextDragonElder, at, lastAt };
  }, [snapshot]);

  const rowName = (row: TimerRow) =>
    row.key === "drake" && live?.elder
      ? t("liveTimers.names.elder")
      : t(`liveTimers.names.${row.key}`);

  return (
    <div className="space-y-2 p-3 bg-bg-elev border border-border-subtle rounded">
      <div className="flex items-center justify-between">
        <h3 className="text-sm uppercase tracking-wide text-accent flex items-center gap-1.5">
          <Activity className="w-3.5 h-3.5 animate-pulse" />
          {t("liveTimers.heading")}
        </h3>
        {live && (
          <span className="text-[10px] uppercase tracking-widest text-good tabular-nums">
            ● {formatTime(liveTime)}
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {TIMERS.map((row) => {
          const Icon = row.IconComponent;
          if (live) {
            const next = live.at[row.key];
            // Taken, gone from the pit, or not in this mode (Swiftplay).
            if (next === null) return null;
            const etaSec = next - liveTime;
            const ready = etaSec <= 0;
            const killedAt = live.lastAt[row.key];
            // Progress bar — visualise how close we are to spawn.
            // Width: 0% when far away, 100% when ready. Helps the user
            // glance at the card and feel urgency without doing math.
            const total = killedAt !== null && row.respawnSec > 0 ? row.respawnSec : next;
            const progress = ready
              ? 100
              : Math.max(0, Math.min(100, 100 - (etaSec / total) * 100));
            return (
              <div
                key={row.key}
                className={`relative rounded p-2 border overflow-hidden ${
                  ready ? "border-good ring-2 ring-good/40 bg-good/5 animate-pulse" : row.ringColor
                }`}
              >
                <div className="flex items-center gap-1.5 mb-0.5">
                  <Icon className={`w-3.5 h-3.5 ${row.color}`} />
                  <p className={`text-sm font-semibold ${row.color}`}>{rowName(row)}</p>
                </div>
                <p className={`text-xs tabular-nums ${ready ? "text-good font-bold" : "text-white/85"}`}>
                  {ready ? t("liveTimers.spawnNow") : t("liveTimers.next", { label: formatTime(etaSec) })}
                </p>
                {killedAt !== null && (
                  <p className="text-[9px] text-white/40 mt-0.5">
                    {t("liveTimers.lastAt", { time: formatTime(killedAt) })}
                  </p>
                )}
                {/* Progress bar — animates as the timer counts down. */}
                <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-white/5">
                  <div
                    className={`h-full transition-all duration-1000 ${
                      ready ? "bg-good" : row.fillColor
                    }`}
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            );
          }
          // No live data — static reference card.
          return (
            <div
              key={row.key}
              className={`rounded p-2 border ${row.ringColor}`}
            >
              <div className="flex items-center gap-1.5 mb-0.5">
                <Icon className={`w-3.5 h-3.5 ${row.color}`} />
                <p className={`text-sm font-semibold ${row.color}`}>{rowName(row)}</p>
              </div>
              <p className="text-[11px] text-white/65 tabular-nums">
                {t("liveTimers.firstSpawn", { min: Math.round(row.firstSpawnSec / 60) })}
              </p>
              {row.respawnSec > 0 && (
                <p className="text-[11px] text-white/65 tabular-nums">
                  {t("liveTimers.respawn", { min: Math.round(row.respawnSec / 60) })}
                </p>
              )}
            </div>
          );
        })}
      </div>
      <p className="text-[10px] text-white/45 leading-snug">
        💡 {t("liveTimers.wardTip")}
      </p>
    </div>
  );
}
