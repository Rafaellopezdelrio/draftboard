// Live game overlay panel — shows when a real LoL match is in progress.
//
// Reads from useLiveGame (Riot's localhost:2999 API) and derives:
//   - Current game time formatted MM:SS
//   - Team scores (kills) — order vs chaos
//   - Estimated next drake/baron respawn from past kill events
//   - Your current gold + level
//
// Phase 2 (later) will layer on coach prompts ("vas 20cs por debajo", build
// adapter based on enemy items, etc).

import { useEffect, useMemo, useReducer } from "react";
import { useTranslation } from "react-i18next";
import { Activity, Crown, Sparkles, Timer, Shield, Zap } from "lucide-react";
import { Panel } from "./ui/Panel";
import { i18n } from "../i18n";
import { useLiveGame, useLiveGameTime } from "../hooks/useLiveGame";
import {
  findMyPlayer,
  attributeObjectives,
  liveChampionKey,
} from "../services/liveClient";
import {
  deriveTimers,
  formatTime,
  isSwiftplay,
  SUMMONERS_RIFT_MAP,
  type DerivedTimers,
} from "../services/liveTimers";
import { displayGameMode } from "../data/gameModeNames";
import { setOverlayVisible } from "../services/overlay";
import { getItemMeta, loadItemMeta, localItemName, subscribeToItemMeta } from "../services/itemMeta";
import { liveBuildContext, type LiveBuildContext } from "../engine/liveBuildContext";
import { usePrefsStore } from "../state/prefsStore";
import { suggestInGameAdaptations } from "../engine/inGameAdapter";
import { getPowerSpikes } from "../data/powerSpikes";
import {
  coachLiveGame,
  type LiveCoachSeverity,
  type LiveCoachInsight,
} from "../engine/liveCoachEngine";
import { voiceCoach } from "../services/voiceCoach";
import { trackFeature } from "../services/reports";
import type { ChampionDb } from "../types/champion";

// Speaks the CRITICAL live-coach insights aloud (soul-deny, heavy deaths) so
// the user gets a hands-free alert even without an on-screen overlay. Mounted
// only while in-game; unmount (game over) resets the per-session dedup so the
// next game alerts again. Respects the global voice toggle via voiceCoach.
export function LiveVoice({ insights }: { insights: LiveCoachInsight[] }) {
  const criticals = insights.filter((c) => c.severity === "critical" || c.speak);
  const sig = criticals.map((c) => c.key).join(",");
  useEffect(() => {
    // i18n.t singleton (not the hook) so this effect needn't depend on t.
    for (const c of criticals) {
      voiceCoach.speak(i18n.t(c.textKey, c.params), `live-${c.key}`);
      trackFeature(`said-${c.key}`);
    }
    // criticals derived from `insights`; sig captures the meaningful change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  useEffect(() => () => voiceCoach.resetSession(), []);
  return null;
}

// Severity -> tailwind classes for the live coach rows (literals so JIT scans).
function coachSevClass(sev: LiveCoachSeverity): string {
  switch (sev) {
    case "critical":
      return "bg-bad/10 border border-bad/40 text-bad";
    case "warn":
      return "bg-meh/10 border border-meh/40 text-meh";
    case "good":
      return "bg-good/10 border border-good/40 text-good";
    default:
      return "bg-bg-card border border-border-subtle text-white/80";
  }
}

interface LiveGamePanelProps {
  /** Champion DB — required to look up the local player's champion tags
   *  for the contextual build adapter. Panel renders timers/scores fine
   *  without it, but the "counters" section won't appear. */
  db?: ChampionDb | null;
}

const itemIcon = (patch: string, id: number) => `https://ddragon.leagueoflegends.com/cdn/${patch}/img/item/${id}.png`;

/** "What to buy now": the state of the game in one line, the item that
 *  answers it, and the piece your gold pays for. */
function LiveBuildBlock({ ctx, patch }: { ctx: LiveBuildContext; patch: string }) {
  const { t } = useTranslation();
  const item = (id: number) => localItemName(id, getItemMeta(patch, id)?.name ?? "");
  const lines: string[] = [];
  if (ctx.state === "ahead") lines.push(t("liveBuild.ahead", { diff: ctx.killDiff }));
  if (ctx.state === "behind") lines.push(t("liveBuild.behind"));
  if (ctx.fed) {
    lines.push(
      t("liveBuild.fed", { name: ctx.fed.name, k: ctx.fed.kills, d: ctx.fed.deaths, type: t(`liveBuild.dmg.${ctx.fed.damage}`) })
    );
  }
  if (ctx.teamDamage) lines.push(t(`liveBuild.team.${ctx.teamDamage}`));
  if (lines.length === 0 && !ctx.defensive && !ctx.nextBuy) return null;
  return (
    <div className="border-t border-white/5 pt-2 mb-2 space-y-1" data-testid="live-build">
      <p className="text-[10px] uppercase tracking-widest text-accent font-semibold">{t("liveBuild.title")}</p>
      {lines.map((l) => (
        <p key={l} className="text-[11px] text-white/75 leading-snug">{l}</p>
      ))}
      {ctx.defensive && (
        <div className="flex items-center gap-2 p-1.5 rounded text-[11px] bg-meh/10 border border-meh/40">
          <img src={itemIcon(patch, ctx.defensive.itemId)} alt="" className="w-7 h-7 rounded border border-border-subtle shrink-0" />
          <span className="text-white">
            {t("liveBuild.defensive", { item: item(ctx.defensive.itemId), type: t(`liveBuild.dmg.${ctx.defensive.vs}`) })}
          </span>
        </div>
      )}
      {ctx.nextBuy && (
        <div className="flex items-center gap-2 p-1.5 rounded text-[11px] bg-good/10 border border-good/30">
          <img src={itemIcon(patch, ctx.nextBuy.itemId)} alt="" className="w-7 h-7 rounded border border-border-subtle shrink-0" />
          <span className="text-white">
            {ctx.nextBuy.itemId === ctx.nextBuy.target
              ? t("liveBuild.buyWhole", { item: item(ctx.nextBuy.itemId), price: ctx.nextBuy.price })
              : t("liveBuild.buyPiece", { item: item(ctx.nextBuy.itemId), price: ctx.nextBuy.price, target: item(ctx.nextBuy.target) })}
          </span>
        </div>
      )}
    </div>
  );
}

export function LiveGamePanel({ db }: LiveGamePanelProps = {}) {
  const { t } = useTranslation();
  const liveState = useLiveGame(true);
  const { inGame, snapshot } = liveState;
  // Smooth 1s tick interpolated from the 2s-stale snapshot — keeps the
  // displayed timer and objective ETAs ticking down every wall-clock
  // second instead of jumping every poll.
  const gameTime = useLiveGameTime(liveState);
  const showOverlay = usePrefsStore((s) => s.prefs.showInGameOverlay);
  // Item prices and recipes for "what to buy now" (Data Dragon, cached).
  const [, itemsLoaded] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribeToItemMeta(itemsLoaded), []);
  useEffect(() => {
    if (db?.patch) void loadItemMeta(db.patch);
  }, [db?.patch]);

  // Hooks must run unconditionally — useMemo before the early return.
  // Team-attributed objective control (dragon soul + baron) — joins event
  // killer names to player teams since the event log carries no team itself.
  const control = useMemo(
    () =>
      snapshot
        ? attributeObjectives(snapshot.events, snapshot.allPlayers)
        : null,
    [snapshot]
  );

  const timers = useMemo<DerivedTimers | null>(() => {
    if (!snapshot) return null;
    return deriveTimers(snapshot.events, snapshot.gameData.gameTime, {
      mapNumber: snapshot.gameData.mapNumber,
      gameMode: snapshot.gameData.gameMode,
      dragonsByTeam: control?.dragonsByTeam ?? null,
    });
  }, [snapshot, control]);

  // Overlay v2 — opt-in via `showInGameOverlay` (default OFF, so this changes
  // nothing for users who don't enable it). When enabled, the transparent
  // overlay window shows ONLY while in a live game and hides otherwise.
  //
  // EXPERIMENTAL: the Win32 topmost / click-through / positioning still needs
  // in-game tuning — re-enabling the render path here is what lets us validate
  // and refine it live instead of flying blind. The overlay content already
  // renders the live coach + scoreboard + timers (see OverlayApp).
  useEffect(() => {
    setOverlayVisible(inGame && showOverlay);
  }, [inGame, showOverlay]);

  if (!inGame || !snapshot) return null;

  // Older fallback kept removed: gameTime now comes from useLiveGameTime
  // above so the countdown ticks smoothly. Original line referenced
  // snapshot.gameData.gameTime which we lose access to here, but it's
  // already captured inside useLiveGameTime's interpolation logic.
  const me = snapshot.activePlayer;

  // Identify the local player's team — labels in the UI are "my team" vs
  // "enemy team", not "blue/red", so a CHAOS user sees correct values.
  // Robust matcher handles Riot-ID vs summonerName mismatches that broke
  // team detection on certain patches (ARAM CHAOS regression).
  const myRecord = findMyPlayer(me, snapshot.allPlayers);
  const myTeamColor = myRecord?.team ?? "ORDER";

  // Kill score: count from allPlayers since events without team attribution
  // can't be split. allPlayers[].scores.kills sums up to true team totals.
  let myKills = 0;
  let theirKills = 0;
  for (const p of snapshot.allPlayers) {
    if (p.team === myTeamColor) myKills += p.scores.kills;
    else theirKills += p.scores.kills;
  }

  // Contextual build advice — scans enemy items every poll and surfaces
  // grievous wounds, anti-armor, anti-MR, anti-crit recs as enemies
  // itemise. Returns [] before MIN_GAME_TIME so we don't suggest Mortal
  // Reminder during minute 2 based on starting Doran's.
  // Resolve via liveChampionKey (rawChampionName suffix === DDragon id) — a
  // plain `c.id === rawChampionName` never matches ("game_character_..." vs
  // "Ahri") and display-name matching breaks for off-name champs (Wukong's id
  // is MonkeyKing), so the item-counter suggestions silently never fired.
  const myChampKey = myRecord && db ? liveChampionKey(db, myRecord) : null;
  const myChamp = myChampKey && db ? db.champions[myChampKey] : null;
  const enemyPlayers = snapshot.allPlayers.filter((p) => p.team !== myTeamColor);
  const inGameSuggestions = myChamp
    ? suggestInGameAdaptations({
        champion: myChamp,
        enemyPlayers,
        gameTime,
        myItems: myRecord?.items ?? [],
      })
    : [];

  // Build in context: who is fed, ahead or behind, their real damage and
  // what your gold buys now (Rafael, 07/12).
  const buildCtx: LiveBuildContext | null =
    myChamp && db
      ? liveBuildContext({
          me: myRecord ?? null,
          myChampion: myChamp,
          myTeamKills: myKills,
          theirKills,
          enemies: enemyPlayers,
          championOf: (p) => {
            const key = liveChampionKey(db, p as (typeof enemyPlayers)[number]);
            return key ? db.champions[key] : undefined;
          },
          gold: me?.currentGold ?? 0,
          target: inGameSuggestions.find((s) => s.priority === "core")?.itemId ?? null,
          itemInfo: (id) => getItemMeta(db.patch, id),
        })
      : null;

  // Live coaching — laning state, death discipline, objective prep, resets.
  // Derived purely from the official Live Client snapshot (ToS-safe).
  const laneOpponent =
    enemyPlayers.find(
      (p) => myRecord?.position && p.position === myRecord.position
    ) ?? null;
  const liveCoach = coachLiveGame({
    me: myRecord,
    laneOpponent,
    gameTime,
    nextDragonAt: timers?.nextDragonAt ?? null,
    nextBaronAt: timers?.nextBaronAt ?? null,
    currentGold: me?.currentGold ?? 0,
    myTeam: myTeamColor,
    dragonsByTeam: control?.dragonsByTeam ?? null,
    lastBaronTeam: control?.lastBaronTeam ?? null,
    lastBaronAt: control?.lastBaronAt ?? null,
    myHpPct:
      me?.championStats && me.championStats.maxHealth > 0
        ? me.championStats.currentHealth / me.championStats.maxHealth
        : null,
    spikeProfile: myChamp ? getPowerSpikes(myChamp.id) : null,
    isRift: snapshot.gameData.mapNumber === SUMMONERS_RIFT_MAP,
    swiftplay: isSwiftplay(snapshot.gameData.gameMode),
  });

  return (
    <Panel padding="sm">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <Activity className="w-3.5 h-3.5 text-good animate-pulse" />
          <p className="text-[10px] uppercase tracking-widest text-good font-semibold">
            Live · {displayGameMode(snapshot.gameData.gameMode)}
          </p>
        </div>
        <span className="text-[11px] tabular-nums text-white/70 font-medium">
          {formatTime(gameTime)}
        </span>
      </div>

      {/* Team kill scores — blue = my team regardless of ORDER/CHAOS side */}
      <div className="flex items-center justify-between text-xs mb-2">
        <span
          className="text-blue-300 font-semibold tabular-nums"
          title={t("overlay.yourTeam")}
        >
          {myKills}
        </span>
        <span className="text-[10px] uppercase tracking-widest text-white/35">
          vs
        </span>
        <span
          className="text-red-300 font-semibold tabular-nums"
          title={t("overlay.enemyTeam")}
        >
          {theirKills}
        </span>
      </div>

      {/* Your stats */}
      {me && (
        <div className="border-t border-white/5 pt-2 mb-2">
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <Stat label="Gold" value={me.currentGold.toFixed(0)} />
            <Stat label="Lvl" value={String(me.level)} />
          </div>
        </div>
      )}

      {/* Hands-free audio for the critical alerts (no overlay needed). */}
      <LiveVoice insights={liveCoach} />

      {/* Live coach — laning / deaths / objective / reset prompts */}
      {liveCoach.length > 0 && (
        <div className="border-t border-white/5 pt-2 mb-2 space-y-1">
          <div className="flex items-center gap-1.5 mb-1">
            <Zap className="w-3 h-3 text-accent" />
            <p className="text-[10px] uppercase tracking-widest text-accent font-semibold">
              {t("liveCoach.header")}
            </p>
          </div>
          {liveCoach.map((c) => (
            <div
              key={c.key}
              className={`p-1.5 rounded text-[11px] leading-snug ${coachSevClass(c.severity)}`}
            >
              {t(c.textKey, c.params)}
            </div>
          ))}
        </div>
      )}

      {buildCtx && <LiveBuildBlock ctx={buildCtx} patch={db?.patch ?? ""} />}

      {/* Contextual counters — reacts to actual enemy item buys */}
      {inGameSuggestions.length > 0 && (
        <div className="border-t border-white/5 pt-2 mb-2 space-y-1">
          <div className="flex items-center gap-1.5 mb-1">
            <Shield className="w-3 h-3 text-accent" />
            <p className="text-[10px] uppercase tracking-widest text-accent font-semibold">
              {t("liveGame.counters")}
            </p>
          </div>
          {inGameSuggestions.map((s) => (
            <div
              key={s.key}
              className={`flex items-start gap-2 p-1.5 rounded text-[11px] ${
                s.priority === "core"
                  ? "bg-bad/10 border border-bad/40"
                  : "bg-meh/10 border border-meh/40"
              }`}
              title={s.reason}
            >
              <img
                src={`https://ddragon.leagueoflegends.com/cdn/${db?.patch ?? ""}/img/item/${s.itemId}.png`}
                alt=""
                className="w-7 h-7 rounded border border-border-subtle flex-shrink-0"
                onError={(e) => {
                  e.currentTarget.style.display = "none";
                }}
              />
              <div className="flex-1 min-w-0">
                <p className="text-white font-medium leading-tight">{localItemName(s.itemId, s.itemName)}</p>
                <p className="text-white/60 text-[10px] leading-tight mt-0.5">{s.reason}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Objective timers */}
      {timers && (timers.nextDragonAt !== null || timers.nextBaronAt !== null) && (
        <div className="border-t border-white/5 pt-2 space-y-1">
          {timers.nextDragonAt !== null && (
            <ObjectiveRow
              icon={<Sparkles className="w-3 h-3 text-orange-300" />}
              label={t("liveGame.dragon")}
              etaSec={timers.nextDragonAt - gameTime}
              now={timers.nextDragonAt <= gameTime}
            />
          )}
          {timers.nextBaronAt !== null && (
            <ObjectiveRow
              icon={<Crown className="w-3 h-3 text-purple-300" />}
              label={t("liveGame.baron")}
              etaSec={timers.nextBaronAt - gameTime}
              now={timers.nextBaronAt <= gameTime}
            />
          )}
        </div>
      )}
    </Panel>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <span className="text-[9px] uppercase tracking-widest text-white/40">
        {label}
      </span>
      <span className="text-white font-medium tabular-nums">{value}</span>
    </div>
  );
}

function ObjectiveRow({
  icon,
  label,
  etaSec,
  now,
}: {
  icon: React.ReactNode;
  label: string;
  etaSec: number;
  now: boolean;
}) {
  return (
    <div className="flex items-center justify-between text-[11px]">
      <div className="flex items-center gap-1.5">
        {icon}
        <span className="text-white/70">{label}</span>
      </div>
      {now ? (
        <span className="text-good font-semibold uppercase text-[10px]">
          spawn
        </span>
      ) : (
        <span className="flex items-center gap-1 tabular-nums text-white/55">
          <Timer className="w-2.5 h-2.5" />
          {formatTime(etaSec)}
        </span>
      )}
    </div>
  );
}
