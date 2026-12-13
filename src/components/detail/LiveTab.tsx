// In-game tab of the detailed view, as in the approved mockup (Rafael, 07/12):
// what to do right now, objective timers, what your gold buys, how each lane
// is going and which enemies are ahead or behind. Everything comes from Riot's
// official Live Client snapshot. Stays mounted while in game so the voice
// coach keeps talking on the other tabs.

import { useEffect, useMemo, useReducer } from "react";
import { useTranslation } from "react-i18next";
import type { ChampionDb, Role } from "../../types/champion";
import { useLiveGame, useLiveGameTime } from "../../hooks/useLiveGame";
import { attributeObjectives, findMyPlayer, liveChampionKey, type LiveGamePlayer } from "../../services/liveClient";
import { deriveTimers, formatTime, isSwiftplay, SUMMONERS_RIFT_MAP } from "../../services/liveTimers";
import { getItemMeta, loadItemMeta, localItemName, subscribeToItemMeta } from "../../services/itemMeta";
import { setOverlayVisible } from "../../services/overlay";
import { coachLiveGame, type LiveCoachSeverity } from "../../engine/liveCoachEngine";
import { suggestInGameAdaptations } from "../../engine/inGameAdapter";
import { planNextPurchase } from "../../engine/buildPath";
import { getPowerSpikes } from "../../data/powerSpikes";
import { usePrefsStore } from "../../state/prefsStore";
import { useDraftStore } from "../../state/draftStore";
import { LiveVoice } from "../LiveGamePanel";
import { laneLeads, pickRivals } from "../SimpleLiveView";
import { usePlannedBuild } from "../overlay/BuildPathCard";
import { ItemIcon } from "../build/icons";
import { AiMatchupRow } from "../MatchupTipsPanel";

const SECTION = "text-[11px] uppercase tracking-[0.14em] text-white/50 font-bold";
const ROW = "py-2 border-t border-border-subtle first:border-t-0 text-[13px] leading-relaxed";
const CARD = "rounded-2xl bg-bg-elev/60 border border-border-subtle p-4 min-w-0";
const SEVERITY_ORDER: LiveCoachSeverity[] = ["critical", "warn", "good", "info"];
const ROLES: Role[] = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"];
const DOT = {
  drake: "bg-orange-400",
  elder: "bg-orange-200",
  grubs: "bg-green-400",
  herald: "bg-purple-400",
  baron: "bg-red-400",
} as const;
/** Finished legendary items cost at least this much. */
const LEGENDARY_GOLD = 2200;

export function itemCount(p: LiveGamePlayer): number {
  return p.items.filter((it) => (it.price ?? 0) >= LEGENDARY_GOLD).length;
}

interface Props {
  db: ChampionDb;
  noLaneMode: boolean;
}

export function LiveTab({ db, noLaneMode }: Props) {
  const { t, i18n } = useTranslation();
  const liveState = useLiveGame(true);
  const { inGame, snapshot } = liveState;
  const gameTime = useLiveGameTime(liveState);
  const showOverlay = usePrefsStore((s) => s.prefs.showInGameOverlay);
  const draftRole = useDraftStore((s) => s.myRole);
  useEffect(() => {
    void setOverlayVisible(inGame && showOverlay);
  }, [inGame, showOverlay]);
  const [, itemsLoaded] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribeToItemMeta(itemsLoaded), []);
  useEffect(() => void loadItemMeta(db.patch), [db.patch]);

  const control = useMemo(() => (snapshot ? attributeObjectives(snapshot.events, snapshot.allPlayers) : null), [snapshot]);
  const timers = useMemo(
    () =>
      snapshot
        ? deriveTimers(snapshot.events, snapshot.gameData.gameTime, {
            mapNumber: snapshot.gameData.mapNumber,
            gameMode: snapshot.gameData.gameMode,
            dragonsByTeam: control?.dragonsByTeam ?? null,
          })
        : null,
    [snapshot, control]
  );

  const me = snapshot?.activePlayer;
  const myRecord = snapshot ? findMyPlayer(me, snapshot.allPlayers) : null;
  const myChampKey = myRecord ? liveChampionKey(db, myRecord) : null;
  const myChamp = myChampKey ? db.champions[myChampKey] : null;
  // The game's own position first; when it gives none, the role from champ
  // select (an off-role Sion jungle keeps its jungle build).
  const role = ROLES.includes(myRecord?.position as Role) ? (myRecord?.position as Role) : draftRole;
  const plan = usePlannedBuild(myChamp?.id ?? null, role);

  if (!inGame || !snapshot) {
    return (
      <div className="text-center text-white/40 text-xs py-10 px-4 border border-dashed border-border-subtle rounded-lg">
        {t("tabs.liveEmpty")}
      </div>
    );
  }

  const myTeam = myRecord?.team ?? "ORDER";
  const allies = snapshot.allPlayers.filter((p) => p.team === myTeam);
  const enemies = snapshot.allPlayers.filter((p) => p.team !== myTeam);
  const laneOpponent = enemies.find((p) => myRecord?.position && p.position === myRecord.position) ?? null;
  const gold = Math.floor(me?.currentGold ?? 0);

  const insights = coachLiveGame({
    me: myRecord,
    laneOpponent,
    gameTime,
    nextDragonAt: timers?.nextDragonAt ?? null,
    nextBaronAt: timers?.nextBaronAt ?? null,
    currentGold: gold,
    myTeam,
    dragonsByTeam: control?.dragonsByTeam ?? null,
    lastBaronTeam: control?.lastBaronTeam ?? null,
    lastBaronAt: control?.lastBaronAt ?? null,
    myHpPct:
      me?.championStats && me.championStats.maxHealth > 0 ? me.championStats.currentHealth / me.championStats.maxHealth : null,
    spikeProfile: myChamp ? getPowerSpikes(myChamp.id) : null,
    isRift: snapshot.gameData.mapNumber === SUMMONERS_RIFT_MAP,
    swiftplay: isSwiftplay(snapshot.gameData.gameMode),
  });
  const [headline, second] = [...insights].sort(
    (a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity)
  );
  // Plain-language twin of each coach line; falls back to the coach text.
  const say = (i: { textKey: string; params?: Record<string, string | number> }) =>
    t(i.textKey.replace("liveCoach.", "simpleLive.coach."), { ...i.params, defaultValue: t(i.textKey, i.params) });

  const countdown = (at: number) => (at - gameTime <= 0 ? t("simpleLive.timerNow") : formatTime(at - gameTime));
  const objectives = (
    [
      { key: timers?.nextDragonElder ? "elder" : "drake", at: timers?.nextDragonAt },
      { key: "grubs", at: timers?.grubsAt },
      { key: "herald", at: timers?.heraldAt },
      { key: "baron", at: timers?.nextBaronAt },
    ] as const
  )
    .filter((o): o is { key: typeof o.key; at: number } => o.at != null)
    .sort((a, b) => a.at - b.at);

  const owned = myRecord?.items.map((it) => it.itemID) ?? [];
  const next = plan
    ? planNextPurchase({
        plan,
        owned,
        gold,
        recipe: (id) => {
          const m = getItemMeta(db.patch, id);
          return m ? { goldTotal: m.goldTotal, from: m.from } : null;
        },
      })
    : null;
  const buyNow = next?.parts.filter((p) => p.buyNow) ?? [];
  const counters = myChamp
    ? suggestInGameAdaptations({ champion: myChamp, enemyPlayers: enemies, gameTime, myItems: myRecord?.items ?? [] }).slice(0, 2)
    : [];
  const item = (id: number) => localItemName(id, getItemMeta(db.patch, id)?.name ?? `#${id}`);
  // Spanish only groups from five digits by default; the mockup reads 1.350.
  const fmt = (n: number) =>
    new Intl.NumberFormat(i18n.language === "en" ? "en-US" : "es-ES", { useGrouping: "always" } as unknown as Intl.NumberFormatOptions).format(n);

  const leads = noLaneMode ? [] : laneLeads(allies, enemies);
  const rivals = pickRivals(enemies);
  // Tips against your lane opponent, as in the Build tab (Rafael, 13/12).
  const tipsRival = noLaneMode ? null : laneOpponent ?? (role ? enemies.find((p) => p.position === role) ?? null : null);
  const tipsRivalKey = tipsRival ? liveChampionKey(db, tipsRival) : null;
  const tipsRivalChamp = tipsRivalKey ? db.champions[tipsRivalKey] : null;

  return (
    <div className="flex flex-col gap-3" data-testid="live-tab">
      <LiveVoice insights={insights} />
      <section className={`${CARD} border-accent/40`} data-testid="live-now">
        <p className="text-[15px] text-white">
          <span className="font-bold">{t("lt.now")}</span> {headline ? say(headline) : t("simpleLive.calm")}
          <span className="text-white/40 text-xs ml-2 tabular-nums">{t("simpleLive.minute", { time: formatTime(gameTime) })}</span>
        </p>
        {second && <p className="text-sm text-white/60 mt-1">{say(second)}</p>}
      </section>

      {myChampKey && role && tipsRivalKey && tipsRivalChamp && (
        <section className={CARD} data-testid="live-tips">
          <p className={`${SECTION} mb-1.5 flex items-center gap-2`}>
            {t("bt.vsRival")}
            <img src={tipsRivalChamp.iconUrl} alt="" className="w-5 h-5 rounded" />
            <span className="normal-case tracking-normal text-white">{tipsRivalChamp.name}</span>
          </p>
          <AiMatchupRow db={db} myChampionKey={myChampKey} enemyKey={tipsRivalKey} role={role} enemyRole={role} auto />
        </section>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 items-start">
        <section className={CARD}>
          {objectives.length > 0 && (
            <div className={ROW} data-testid="live-objectives">
              <p className={`${SECTION} mb-1`}>{t("simpleLive.objectivesTitle")}</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {objectives.map((o) => (
                  <span key={o.key} className="inline-flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full ${DOT[o.key]}`} aria-hidden />
                    {t(`liveTimers.names.${o.key}`)} <span className="font-semibold tabular-nums">{countdown(o.at)}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
          <div className={ROW} data-testid="live-gold">
            <p className={`${SECTION} mb-1`}>{t("lt.gold", { gold: fmt(gold) })}</p>
            {next && next.toGo === 0 && (
              <p className="flex items-center flex-wrap gap-1.5">
                {t("lt.buy")}
                <ItemIcon patch={db.patch} id={next.target} />
                <span className="font-semibold text-white">{item(next.target)}</span>
                <span className="text-good">{t("lt.canBuy")}</span>
              </p>
            )}
            {next && next.toGo > 0 && buyNow.length > 0 && (
              <p className="flex items-center flex-wrap gap-1.5">
                {t("lt.buy")}
                {buyNow.map((p, i) => (
                  <span key={`${p.id}-${i}`} className="inline-flex items-center gap-1">
                    {i > 0 && <span className="text-white/40">+</span>}
                    <ItemIcon patch={db.patch} id={p.id} />
                    <span className="font-semibold text-white">{item(p.id)}</span>
                    <span className="text-white/50">({fmt(p.cost)})</span>
                  </span>
                ))}
                {buyNow.length < next.parts.filter((p) => !p.owned).length && (
                  <span className="text-white/50">{t("lt.towards", { item: item(next.target) })}</span>
                )}
              </p>
            )}
            {next && buyNow.length === 0 && (
              <p className="text-white/70">{t("lt.toGo", { gold: fmt(next.toGo), item: item(next.target) })}</p>
            )}
            {!next && <p className="text-white/60">{t("simpleLive.buyNone")}</p>}
            {counters.map((s) => (
              <p key={s.key} className="flex items-center gap-1.5 text-xs mt-1">
                <span className="text-meh">{t("lt.vsThem")}</span>
                <ItemIcon patch={db.patch} id={s.itemId} />
                <span className="text-white">{localItemName(s.itemId, s.itemName)}</span>
                <span className="text-white/50">
                  ({t((s.reasonKey ?? "").replace("inGameAdapt.", "simpleLive.buy."), { ...s.reasonParams, defaultValue: s.reason })})
                </span>
              </p>
            ))}
          </div>
        </section>

        <section className={CARD}>
          {leads.length > 0 && (
            <div className={ROW} data-testid="live-lanes">
              <p className={`${SECTION} mb-1`}>{t("lt.lanes")}</p>
              {leads.map(({ lane, ally, enemy, lead }) => {
                const cs = ally.scores.creepScore - enemy.scores.creepScore;
                const even = Math.abs(lead) < 300;
                const k = Math.round(Math.abs(lead) / 100) / 10;
                return (
                  <p key={lane} className="flex items-center gap-2" data-testid="live-lane">
                    <span className="w-16 shrink-0 text-white/60">{t(`simpleLive.lane.${lane}`)}</span>
                    <span className={even ? "text-white/60" : lead > 0 ? "text-good" : "text-bad"}>
                      {even
                        ? t("lt.even")
                        : t(lead > 0 ? "simpleLive.laneAhead" : "simpleLive.laneBehind", { k: String(k).replace(".", ",") })}
                      {Math.abs(cs) >= 10 && `, ${t("lt.cs", { n: (cs > 0 ? "+" : "−") + Math.abs(cs) })}`}
                    </span>
                  </p>
                );
              })}
            </div>
          )}
          <div className={ROW} data-testid="live-rivals">
            <p className={`${SECTION} mb-1`}>{t("sel.rivals")}</p>
            {rivals.length === 0 && <p className="text-white/45">{t("simpleLive.rivalsEmpty")}</p>}
            {rivals.map(({ player, tone }) => {
              const key = liveChampionKey(db, player);
              const champ = key ? db.champions[key] : undefined;
              return (
                <p key={`${player.team}-${player.championName}`} className="flex items-center flex-wrap gap-1.5 py-0.5" data-testid="live-rival">
                  {champ && <img src={champ.iconUrl} alt="" className="w-6 h-6 rounded" />}
                  <span className="font-semibold text-white">{champ?.name ?? player.championName}:</span>
                  <span className="text-white/70">{t("lt.items", { count: itemCount(player) })},</span>
                  <span className={tone === "danger" ? "text-bad" : tone === "weak" ? "text-good" : "text-meh"}>
                    {t(`lt.tone.${tone}`)}
                  </span>
                  <span className="text-white/50">· {t(`simpleLive.rival.${tone}`, { k: player.scores.kills, d: player.scores.deaths })}</span>
                </p>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
