// Live game scoreboard. The teams come from Spectator V5 (works from the
// loading screen); each player's Solo/Duo rank and mastery on the champion
// from the Riot API; and, when the game runs on this PC, the Live Client
// scoreboard (KDA, CS, items) gives item gold and the gold gap with the lane
// opponent. Clicking a player opens a side card. Auto-refreshes every 30 s.

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ChampionDb } from "../types/champion";
import {
  getCurrentGameByPuuid,
  getRiotProxyUrl,
  type CurrentGameInfo,
  type CurrentGameParticipant,
  type RiotConfig,
} from "../services/riotApi";
import { loadSettings } from "../services/settingsRepo";
import { resolveAccount } from "../services/accountResolve";
import { scoutLivePlayer, liveTags, type LivePlayerInfo, type LiveTag } from "../services/liveScout";
import { opggProfileUrl, recentGamesOf, standOuts, summarizeHistory, type RecentGame } from "../services/livePlayerHistory";
import { runeStyleIconUrl } from "../engine/matchDetail";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useLiveGame } from "../hooks/useLiveGame";
import { liveChampionKey, type LiveGamePlayer } from "../services/liveClient";
import { getItemMeta, loadItemMeta, subscribeToItemMeta } from "../services/itemMeta";
import { SUMMONER_SPELL_META } from "../services/opggBuilds";
import { queueLabel } from "../data/queueNames";
import { NO_DIVISION, TIER_COLOR, rankEmblemUrl } from "../data/rankStyle";
import { useEscape } from "../hooks/useKeyboardShortcuts";
import { PerkIcon, summonerSpellName } from "./build/icons";
import { Radio, Clock, RefreshCw, X, ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { ProfileView } from "./ProfileView";

interface Props {
  db: ChampionDb;
  onClose: () => void;
}

type Champ = ChampionDb["champions"][string];
/** Info per PUUID: undefined = still reading, null = Riot had nothing. */
type InfoMap = Record<string, LivePlayerInfo | null | undefined>;

const GRID = "grid grid-cols-[minmax(0,1.7fr)_minmax(0,1.1fr)_72px_76px] items-center gap-3";
const GRID_LIVE =
  "grid grid-cols-[minmax(0,1.7fr)_minmax(0,1.1fr)_72px_76px_76px_64px_64px] items-center gap-3";
const TAG_TONE: Record<LiveTag, string> = {
  main: "bg-accent/15 text-accent-soft",
  newOnChamp: "bg-meh/15 text-meh",
  streak: "bg-bad/15 text-bad",
  winning: "bg-good/15 text-good",
  veteran: "bg-white/[0.07] text-white/60",
};

/** Item gold of a Live Client player: shop price of what they hold. */
export function itemGold(p: LiveGamePlayer, patch: string): number {
  return p.items.reduce((s, it) => s + (getItemMeta(patch, it.itemID)?.goldTotal ?? it.price) * (it.count || 1), 0);
}

const kilo = (n: number) => {
  const a = Math.abs(n);
  if (a >= 100_000) return `${Math.round(n / 1000)}k`;
  return a >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n));
};

export function LiveGameView({ db, onClose }: Props) {
  const { t } = useTranslation();
  // A player's profile opened from their card: on top of this page; Esc and
  // closing it come back here.
  const [profileOf, setProfileOf] = useState<{ puuid: string; name: string; tag: string } | null>(null);
  useEscape(onClose, !profileOf);
  const [game, setGame] = useState<CurrentGameInfo | null>(null);
  const [cfg, setCfg] = useState<(RiotConfig & { puuid?: string }) | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [lastRefresh, setLastRefresh] = useState(0);
  const [info, setInfo] = useState<InfoMap>({});
  const [selected, setSelected] = useState<string | null>(null);
  const live = useLiveGame();
  const [, itemsLoaded] = useState(0);

  async function load() {
    setLoading(true);
    setErr(null);
    try {
      let c = await loadSettings();
      // Clean install: nothing saved yet, so read the account from the LoL client.
      if (!c?.puuid) c = (await resolveAccount().catch(() => null)) ?? c;
      const usingProxy = !!getRiotProxyUrl();
      // PUUID always required (identifies WHICH user to query). API key
      // only needed in direct mode — proxy injects it server-side.
      if (!c?.puuid) {
        setErr(usingProxy ? t("liveView.openClient") : t("liveView.needRiotId"));
        setLoading(false);
        return;
      }
      if (!usingProxy && !c.apiKey) {
        setErr(t("liveView.needApiKey"));
        setLoading(false);
        return;
      }
      const g = await getCurrentGameByPuuid(c, c.puuid);
      setCfg(c);
      setGame(g);
      setLastRefresh(Date.now());
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // Auto-refresh every 30s while the page is open
    const id = setInterval(load, 30_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Rank + mastery of every player, once per game (cached in liveScout).
  const roster = game?.participants.map((p) => `${p.puuid}:${p.championId}`).join(",") ?? "";
  useEffect(() => {
    if (!game || !cfg) return;
    let stale = false;
    for (const p of game.participants) {
      if (!p.puuid || p.bot) continue;
      void scoutLivePlayer(cfg, p.puuid, p.championId).then((r) => {
        if (!stale) setInfo((m) => ({ ...m, [p.puuid]: r }));
      });
    }
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- roster stands in for game
  }, [roster, cfg]);

  useEffect(() => {
    if (!db.patch) return;
    void loadItemMeta(db.patch);
    return subscribeToItemMeta(() => itemsLoaded((n) => n + 1));
  }, [db.patch]);

  const champById = (id: number): Champ | null => {
    for (const c of Object.values(db.champions)) {
      if (Number(c.key) === id) return c;
    }
    return null;
  };

  // Live Client players by champion (one of each champion per game).
  const liveBy = new Map<number, LiveGamePlayer>();
  if (live.inGame && live.snapshot) {
    for (const lp of live.snapshot.allPlayers) {
      const key = liveChampionKey(db, lp);
      if (key) liveBy.set(Number(key), lp);
    }
  }
  const showLive = game != null && liveBy.size > 0;
  const laneGap = (p: CurrentGameParticipant): number | null => {
    const me = liveBy.get(p.championId);
    if (!me?.position) return null;
    const opp = game?.participants.find((o) => o.teamId !== p.teamId && liveBy.get(o.championId)?.position === me.position);
    const them = opp ? liveBy.get(opp.championId) : undefined;
    return them ? itemGold(me, db.patch) - itemGold(them, db.patch) : null;
  };

  const team100 = game?.participants.filter((p) => p.teamId === 100) ?? [];
  const team200 = game?.participants.filter((p) => p.teamId === 200) ?? [];
  const elapsedMin = game ? Math.max(0, Math.floor(game.gameLength / 60)) : 0;
  const sel = game?.participants.find((p) => p.puuid === selected) ?? null;
  // Card order for the arrows: blue team, then red.
  const order = [...team100, ...team200].filter((p) => p.puuid);
  const step = (by: number) => {
    const i = order.findIndex((p) => p.puuid === selected);
    if (i >= 0 && order.length) setSelected(order[(i + by + order.length) % order.length].puuid);
  };
  const queueId = game?.gameQueueConfigId;
  const historyQueue = queueId === 420 || queueId === 440 ? queueId : undefined;

  const team = (players: CurrentGameParticipant[], side: 100 | 200) => {
    const mine = players.some((p) => p.puuid === cfg?.puuid);
    const gold = showLive ? players.reduce((s, p) => s + (liveBy.get(p.championId) ? itemGold(liveBy.get(p.championId)!, db.patch) : 0), 0) : 0;
    return (
      <section className="iv-panel p-3 min-w-0">
        <div className="flex items-center gap-2 px-2 pb-2">
          <span className={`w-[3px] h-4 rounded-sm ${side === 100 ? "bg-good" : "bg-bad"}`} aria-hidden="true" />
          <h3 className={`text-[14px] font-semibold ${side === 100 ? "text-good" : "text-bad"}`}>
            {t(side === 100 ? "liveView.blueTeam" : "liveView.redTeam")}
          </h3>
          <span className="text-[12px] text-white/40 iv-fig">{players.length}</span>
          {mine && (
            <span className="text-[11px] font-semibold rounded-[3px] px-1.5 py-0.5 bg-white/[0.07] text-white/70">
              {t("liveView.yourTeam")}
            </span>
          )}
          {gold > 0 && (
            <span className="ml-auto text-[12px] text-white/55 iv-fig">{t("liveView.teamGold", { gold: kilo(gold) })}</span>
          )}
        </div>
        <div className={`${showLive ? GRID_LIVE : GRID} px-2 pb-1.5 text-[11px] text-white/40`} aria-hidden="true">
          <span>{t("liveView.cols.player")}</span>
          <span>{t("liveView.cols.rank")}</span>
          <span>{t("liveView.cols.winrate")}</span>
          <span>{t("liveView.cols.mastery")}</span>
          {showLive && (
            <>
              <span>{t("liveView.cols.kda")}</span>
              <span>{t("liveView.cols.gold")}</span>
              <span>{t("liveView.cols.vsLane")}</span>
            </>
          )}
        </div>
        <ul className="flex flex-col gap-1">
          {players.map((p) => (
            <li key={p.puuid || p.championId}>
              <PlayerRow
                p={p}
                champ={champById(p.championId)}
                info={info[p.puuid]}
                isMe={p.puuid === cfg?.puuid}
                live={showLive ? liveBy.get(p.championId) ?? null : null}
                gap={showLive ? laneGap(p) : null}
                patch={db.patch}
                grid={showLive ? GRID_LIVE : GRID}
                selected={p.puuid === selected}
                onSelect={() => setSelected(p.puuid === selected ? null : p.puuid)}
              />
            </li>
          ))}
        </ul>
      </section>
    );
  };

  return (
    <div className="fixed inset-0 z-40 iv-page flex items-start justify-center p-4 pt-6" onClick={onClose}>
      <div
        className="animate-fade-in w-[1040px] max-w-full max-h-[calc(100vh-40px)] flex flex-col gap-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Radio className="w-5 h-5 text-bad animate-pulse" />
            <h2 className="text-[20px] font-semibold text-white">{t("liveView.title")}</h2>
            {game && (
              <span className="ml-2 text-[12px] text-white/50 inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                <span>{elapsedMin} min</span>
                <span className="text-white/30">·</span>
                {queueLabel(game.gameQueueConfigId)}
              </span>
            )}
          </div>
          <button
            onClick={load}
            disabled={loading}
            className="iv-btn text-xs px-3 py-1.5 inline-flex items-center gap-1.5 disabled:opacity-40"
            title={t("liveView.refresh")}
          >
            <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
            {lastRefresh
              ? t("liveView.updated", { s: Math.floor((Date.now() - lastRefresh) / 1000) })
              : t("liveView.refreshShort")}
          </button>
        </div>

        <div className="overflow-y-auto flex-1 space-y-3 min-h-0">
          {loading && !game && (
            <p className="iv-panel text-white/50 text-sm text-center py-8">{t("liveView.searching")}</p>
          )}
          {err && <p className="iv-panel p-4 text-sm text-bad">{err}</p>}
          {!loading && !err && !game && (
            <p className="iv-panel p-6 text-sm text-white/70 text-center" data-testid="live-not-in-game">
              {/* The game is running (Live Client) but Riot doesn't list it: Practice Tool or the like. */}
              {!live.inGame
                ? t("liveView.notInGame")
                : live.snapshot?.gameData.gameMode === "PRACTICETOOL"
                  ? t("liveView.practiceTool")
                  : t("liveView.privateGame")}
            </p>
          )}
          {game && (
            <>
              {team(team100, 100)}
              {team(team200, 200)}
              {!showLive && <p className="text-[12px] text-white/40 text-center">{t("liveView.liveHint")}</p>}
            </>
          )}
        </div>
      </div>

      {sel && (
        <PlayerDrawer
          key={sel.puuid}
          p={sel}
          champ={champById(sel.championId)}
          info={info[sel.puuid]}
          live={liveBy.get(sel.championId) ?? null}
          gap={showLive ? laneGap(sel) : null}
          patch={db.patch}
          champById={champById}
          cfg={cfg}
          queue={historyQueue}
          gameTime={live.snapshot?.gameData.gameTime ?? game?.gameLength ?? 0}
          isMe={sel.puuid === cfg?.puuid}
          onPrev={() => step(-1)}
          onNext={() => step(1)}
          onClose={() => setSelected(null)}
          onProfile={() => {
            const [name, tag = ""] = (sel.riotId ?? "").split("#");
            setSelected(null);
            setProfileOf({ puuid: sel.puuid, name, tag });
          }}
        />
      )}
      {profileOf && (
        // Its own click and Esc handling: closing the profile must not close this page.
        <div onClick={(e) => e.stopPropagation()}>
          <ProfileView
            db={db}
            player={profileOf.puuid === cfg?.puuid ? undefined : profileOf}
            onClose={() => setProfileOf(null)}
          />
        </div>
      )}
    </div>
  );
}

function SpellImg({ id, patch }: { id: number; patch: string }) {
  const { t } = useTranslation();
  const meta = SUMMONER_SPELL_META[id];
  if (!meta) return <span className="w-4 h-4 rounded-[3px] bg-white/5" title={summonerSpellName(id, t)} />;
  return (
    <img
      src={`https://ddragon.leagueoflegends.com/cdn/${patch}/img/spell/${meta.icon}`}
      alt={summonerSpellName(id, t)}
      title={summonerSpellName(id, t)}
      className="w-4 h-4 rounded-[3px]"
    />
  );
}

function RankCell({ info }: { info: LivePlayerInfo | null | undefined }) {
  const { t } = useTranslation();
  if (info === undefined) return <span className="text-[12px] text-white/30">…</span>;
  const r = info?.rank;
  if (!r) return <span className="text-[12px] text-white/45">{r === null ? t("liveView.unranked") : "—"}</span>;
  const tier = r.tier.toUpperCase();
  const emblem = rankEmblemUrl(tier);
  return (
    <span className="flex items-center gap-1.5 min-w-0">
      {emblem && <img src={emblem} alt="" className="rank-emblem w-6 h-6 shrink-0" />}
      <span className="min-w-0">
        <span className="block text-[12px] font-semibold truncate" style={{ color: TIER_COLOR[tier] }}>
          {t(`simpleHome.tiers.${tier}`, { defaultValue: r.tier })}
          {!NO_DIVISION.has(tier) && ` ${r.division}`}
        </span>
        <span className="block text-[11px] text-white/45 iv-fig">{t("simpleHome.lp", { lp: r.lp })}</span>
      </span>
    </span>
  );
}

function WinrateCell({ info }: { info: LivePlayerInfo | null | undefined }) {
  const { t } = useTranslation();
  const r = info?.rank;
  const games = r ? r.wins + r.losses : 0;
  if (!r || games === 0) return <span className="text-[12px] text-white/30">—</span>;
  const pct = Math.round((r.wins / games) * 100);
  return (
    <span>
      <span className={`block text-[12px] iv-fig ${pct >= 50 ? "text-good" : "text-bad"}`}>{pct}%</span>
      <span className="block text-[11px] text-white/45 iv-fig">{t("liveView.games", { count: games })}</span>
    </span>
  );
}

function MasteryCell({ info }: { info: LivePlayerInfo | null | undefined }) {
  const { t } = useTranslation();
  const m = info?.mastery;
  if (!info?.masteryKnown) return <span className="text-[12px] text-white/30">—</span>;
  if (!m) return <span className="text-[12px] text-meh">{t("liveView.noMastery")}</span>;
  return (
    <span>
      <span className="block text-[12px] text-white iv-fig">{t("liveView.points", { n: kilo(m.championPoints) })}</span>
      <span className="block text-[11px] text-white/45">{t("liveView.masteryLevel", { level: m.championLevel })}</span>
    </span>
  );
}

function PlayerRow({ p, champ, info, isMe, live, gap, patch, grid, selected, onSelect }: {
  p: CurrentGameParticipant;
  champ: Champ | null;
  info: LivePlayerInfo | null | undefined;
  isMe: boolean;
  live: LiveGamePlayer | null;
  gap: number | null;
  patch: string;
  grid: string;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  const [name, tag] = (p.riotId ?? p.puuid.slice(0, 8)).split("#");
  const tags = info ? liveTags(info) : [];
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`${grid} w-full text-left rounded-lg px-2 py-1.5 transition-colors ${
        selected ? "bg-accent/15" : isMe ? "bg-white/[0.05] hover:bg-white/[0.07]" : "hover:bg-white/[0.04]"
      }`}
    >
      <span className="flex items-center gap-2 min-w-0">
        {champ ? (
          <img src={champ.iconUrl} alt={champ.name} className="w-9 h-9 rounded-md shrink-0" />
        ) : (
          <span className="w-9 h-9 rounded-md bg-white/5 shrink-0" />
        )}
        <span className="flex flex-col gap-0.5 shrink-0">
          <SpellImg id={p.spell1Id} patch={patch} />
          <SpellImg id={p.spell2Id} patch={patch} />
        </span>
        <span className="min-w-0">
          <span className="block text-[13px] text-white truncate">
            <span className="font-semibold">{name}</span>
            {tag && <span className="text-white/35">#{tag}</span>}
            {isMe && <span className="ml-1.5 text-[11px] text-accent-soft">{t("liveView.you")}</span>}
          </span>
          <span className="flex items-center gap-1 min-w-0">
            <span className="text-[11px] text-white/45 truncate">{champ?.name ?? `#${p.championId}`}</span>
            {tags.slice(0, 2).map((tg) => (
              <span key={tg} className={`text-[10px] font-semibold rounded-[3px] px-1 ${TAG_TONE[tg]}`}>
                {t(`liveView.tags.${tg}`)}
              </span>
            ))}
          </span>
        </span>
      </span>
      <RankCell info={info} />
      <WinrateCell info={info} />
      <MasteryCell info={info} />
      {live && (
        <>
          <span>
            <span className="block text-[12px] iv-fig text-white">
              {live.scores.kills}/<span className="text-bad">{live.scores.deaths}</span>/{live.scores.assists}
            </span>
            <span className="block text-[11px] text-white/45 iv-fig">{t("simpleHome.cs", { n: live.scores.creepScore })}</span>
          </span>
          <span className="text-[12px] iv-fig text-tier-a">{kilo(itemGold(live, patch))}</span>
          <span className={`text-[12px] iv-fig ${gap == null ? "text-white/30" : gap >= 0 ? "text-good" : "text-bad"}`}>
            {gap == null ? "—" : `${gap >= 0 ? "+" : "−"}${kilo(Math.abs(gap))}`}
          </span>
        </>
      )}
    </button>
  );
}

const MOST_COLORS = ["var(--color-accent-soft)", "var(--color-good)", "var(--color-meh)", "var(--color-bad)"];

function PlayerDrawer({ p, champ, info, live, gap, patch, champById, cfg, queue, gameTime, isMe, onPrev, onNext, onClose, onProfile }: {
  p: CurrentGameParticipant;
  champ: Champ | null;
  info: LivePlayerInfo | null | undefined;
  live: LiveGamePlayer | null;
  gap: number | null;
  patch: string;
  champById: (id: number) => Champ | null;
  cfg: RiotConfig | null;
  /** Queue of this game when ranked (their recent games of that queue); else all queues. */
  queue: number | undefined;
  gameTime: number;
  isMe: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  /** Opens this player's profile inside the app. */
  onProfile: () => void;
}) {
  const { t } = useTranslation();
  const [name, tag] = (p.riotId ?? p.puuid.slice(0, 8)).split("#");
  const r = info?.rank;
  const tier = r?.tier.toUpperCase() ?? "";
  const emblem = r ? rankEmblemUrl(tier) : null;
  const tags = info ? liveTags(info) : [];
  const canRead = !!cfg && !!p.puuid && !p.bot;
  // undefined = reading; the parent keys this card by player, so it starts fresh.
  const [hist, setHist] = useState<RecentGame[] | null | undefined>(undefined);
  useEffect(() => {
    if (!cfg || !p.puuid || p.bot) return;
    let alive = true;
    void recentGamesOf(cfg, p.puuid, queue).then((g) => {
      if (alive) setHist(g);
    });
    return () => {
      alive = false;
    };
  }, [cfg, p.puuid, p.bot, queue]);
  const sum = hist ? summarizeHistory(hist, p.championId) : null;
  const notes = sum ? standOuts(sum) : [];
  const shownTags = notes.some((n) => n.key === "winStreak") ? tags.filter((tg) => tg !== "streak") : tags;
  const profile = cfg ? opggProfileUrl(cfg.region, p.riotId) : null;
  const champName = champ?.name ?? `#${p.championId}`;
  const minutes = gameTime / 60;
  const keystone = p.perks?.perkIds?.[0];
  const subStyle = p.perks ? runeStyleIconUrl(p.perks.perkSubStyle) : null;
  const most = sum ? sum.mostPlayed.slice(0, 4) : [];
  const others = sum ? sum.games - most.reduce((s, c) => s + c.games, 0) : 0;

  return (
    <aside
      className="fixed right-4 top-4 bottom-4 w-[380px] max-w-[calc(100vw-32px)] z-50 iv-float flex flex-col overflow-y-auto animate-fade-in"
      onClick={(e) => e.stopPropagation()}
      aria-label={t("liveView.drawer", { name })}
      data-testid="live-player-drawer"
    >
      <header
        className="relative h-[150px] shrink-0 bg-cover bg-white/[0.03]"
        style={champ ? { backgroundImage: `url(${champ.splashUrl})`, backgroundPosition: "center 20%" } : undefined}
      >
        <div
          className="absolute inset-0"
          style={{ background: "linear-gradient(to top, rgb(12 12 18 / 0.97), rgb(12 12 18 / 0.45) 55%, rgb(12 12 18 / 0.15))" }}
          aria-hidden="true"
        />
        {live && (
          <span
            className="absolute left-3 top-3 text-[11px] iv-fig px-1.5 rounded bg-black/75 text-white/85"
            title={t("liveView.champLevel")}
            data-testid="live-champ-level"
          >
            {live.level}
          </span>
        )}
        <div className="absolute top-2 right-2 flex gap-1">
          <button type="button" onClick={onPrev} className="iv-btn p-1.5" aria-label={t("liveView.prev")}>
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button type="button" onClick={onNext} className="iv-btn p-1.5" aria-label={t("liveView.next")}>
            <ChevronRight className="w-4 h-4" />
          </button>
          <button type="button" onClick={onClose} className="iv-btn p-1.5" aria-label={t("liveView.close")}>
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="absolute left-4 right-4 bottom-3 flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-[18px] font-bold text-white truncate">
              {name}
              {tag && <span className="text-[14px] font-medium text-white/45">#{tag}</span>}
              {isMe && <span className="ml-2 text-[11px] font-semibold text-accent-soft">{t("liveView.you")}</span>}
            </p>
            <p className="mt-0.5 text-[12px] text-white/70 flex items-center gap-1.5 flex-wrap">
              <span>{champName}</span>
              <span className="text-white/25" aria-hidden="true">|</span>
              {info === undefined ? (
                <span className="text-white/40">…</span>
              ) : r ? (
                <span className="inline-flex items-center gap-1 iv-fig">
                  {emblem && <img src={emblem} alt="" className="rank-emblem w-4 h-4" />}
                  <span className="font-semibold" style={{ color: TIER_COLOR[tier] }}>
                    {t(`simpleHome.tiers.${tier}`, { defaultValue: r.tier })}
                    {!NO_DIVISION.has(tier) && ` ${r.division}`}
                  </span>
                  {t("simpleHome.lp", { lp: r.lp })} · {t("liveView.recentRecord", { wins: r.wins, losses: r.losses })}
                </span>
              ) : (
                <span>{r === null ? t("liveView.unranked") : t("liveView.noData")}</span>
              )}
            </p>
          </div>
          <div className="shrink-0 flex flex-col items-end gap-1">
            {canRead && (
              <button
                type="button"
                onClick={onProfile}
                className="iv-btn text-[12px] pl-2.5 pr-1.5 py-1 inline-flex items-center gap-0.5"
                data-testid="live-open-profile"
              >
                {t("liveView.profileLink")}
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
            {profile && (
              <button
                type="button"
                onClick={() => void openUrl(profile).catch(() => {})}
                className="text-[11px] text-white/45 hover:text-white inline-flex items-center gap-1"
                title={profile}
              >
                op.gg
                <ExternalLink className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="p-4 flex flex-col gap-3">
        <section className="iv-panel p-3 flex flex-col gap-2.5" aria-label={t("liveView.thisGame")}>
          <h3 className="text-[13px] font-semibold text-white">{t("liveView.thisGame")}</h3>
          {live ? (
            <>
              <dl className="grid grid-cols-3 gap-2">
                <div>
                  <dt className="text-[11px] text-white/45">{t("liveView.cols.kda")}</dt>
                  <dd className="text-[15px] iv-fig text-white">
                    {live.scores.kills}/<span className="text-bad">{live.scores.deaths}</span>/{live.scores.assists}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-white/45">{t("liveView.csLabel")}</dt>
                  <dd className="text-[15px] iv-fig text-white">
                    {live.scores.creepScore}
                    {minutes >= 1 && (
                      <span className="ml-1 text-[11px] text-white/45">{t("liveView.perMin", { n: (live.scores.creepScore / minutes).toFixed(1) })}</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-white/45">{t("liveView.cols.gold")}</dt>
                  <dd className="text-[15px] iv-fig text-tier-a">{kilo(itemGold(live, patch))}</dd>
                </div>
              </dl>
              {gap != null && (
                <p className={`text-[12px] iv-fig ${gap >= 0 ? "text-good" : "text-bad"}`}>
                  {t("liveView.vsLaneGap", { gap: `${gap >= 0 ? "+" : "−"}${kilo(Math.abs(gap))}` })}
                </p>
              )}
            </>
          ) : (
            <p className="text-[12px] text-white/40">{t("liveView.liveHint")}</p>
          )}
          <div className="flex items-center gap-2">
            {live && (
              <span className="flex flex-wrap gap-1" aria-label={t("liveView.items")}>
                {live.items.map((it) => (
                  <img
                    key={`${it.slot}-${it.itemID}`}
                    src={`https://ddragon.leagueoflegends.com/cdn/${patch}/img/item/${it.itemID}.png`}
                    alt={it.displayName}
                    title={it.displayName}
                    className="w-7 h-7 rounded-[4px] ring-1 ring-white/10"
                  />
                ))}
              </span>
            )}
            <span className="ml-auto flex items-center gap-1 shrink-0">
              <SpellImg id={p.spell1Id} patch={patch} />
              <SpellImg id={p.spell2Id} patch={patch} />
              {keystone ? (
                <span className="w-5 h-5 rounded-full bg-black/40 inline-flex">
                  <PerkIcon id={keystone} small />
                </span>
              ) : null}
              {subStyle && <img src={subStyle} alt="" className="w-4 h-4" />}
            </span>
          </div>
        </section>

        <section className="iv-panel p-3 flex flex-col gap-2" aria-label={t("liveView.onChamp", { champ: champName })}>
          <h3 className="text-[13px] font-semibold text-white">{t("liveView.onChamp", { champ: champName })}</h3>
          {!canRead || hist === null ? (
            <p className="text-[12px] text-white/45">{t("liveView.historyError")}</p>
          ) : hist === undefined ? (
            <p className="text-[12px] text-white/40">{t("liveView.historyLoading")}</p>
          ) : (
            <dl className="grid grid-cols-3 gap-2">
              <div>
                <dt className="text-[11px] text-white/45">{t("liveView.champGames")}</dt>
                <dd className="text-[15px] iv-fig text-white">
                  {sum?.onChamp?.games ?? 0}
                  <span className="ml-1 text-[11px] text-white/45">{t("liveView.ofGames", { n: sum?.games ?? 0 })}</span>
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-white/45">{t("liveView.cols.winrate")}</dt>
                <dd className="text-[15px] iv-fig text-white">
                  {sum?.onChamp ? `${Math.round((sum.onChamp.wins / sum.onChamp.games) * 100)}%` : "—"}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-white/45">{t("liveView.cols.kda")}</dt>
                <dd className="text-[15px] iv-fig text-white">{sum?.onChamp ? sum.onChamp.kda.toFixed(2) : "—"}</dd>
              </div>
            </dl>
          )}
          {info?.masteryKnown && (
            <p className="text-[12px] text-white/55">
              {info.mastery ? (
                t("liveView.masteryLine", { level: info.mastery.championLevel, n: kilo(info.mastery.championPoints) })
              ) : (
                <span className="text-meh">{t("liveView.tagHelp.newOnChamp")}</span>
              )}
            </p>
          )}
        </section>

        {sum && hist && sum.games > 0 && (
          <section className="flex flex-col gap-2" aria-label={t("liveView.recent")}>
            <div className="flex items-baseline justify-between">
              <h3 className="text-[13px] font-semibold text-white">{t("liveView.recent")}</h3>
              <span className="text-[12px] iv-fig text-white/60">
                {t("liveView.recentSummary", {
                  wins: sum.wins,
                  losses: sum.games - sum.wins,
                  pct: Math.round((sum.wins / sum.games) * 100),
                  kda: (hist.reduce((s, g) => s + g.kills + g.assists, 0) / Math.max(1, hist.reduce((s, g) => s + g.deaths, 0))).toFixed(1),
                })}
              </span>
            </div>
            <ul className="flex gap-1" data-testid="recent-games">
              {hist.map((g) => {
                const c = champById(g.championId);
                return (
                  <li
                    key={g.matchId}
                    title={`${c?.name ?? `#${g.championId}`} · ${g.kills}/${g.deaths}/${g.assists}`}
                    className={`flex-1 min-w-0 h-8 rounded-[4px] flex items-center justify-center ${g.win ? "bg-good/60" : "bg-bad/60"}`}
                  >
                    {c && <img src={c.iconUrl} alt="" className="w-5 h-5 rounded-[3px] opacity-90" />}
                  </li>
                );
              })}
            </ul>

            <h3 className="mt-1 text-[13px] font-semibold text-white">{t("liveView.mostPlayed")}</h3>
            <div className="flex h-2 rounded-full overflow-hidden bg-white/[0.06]" aria-hidden="true">
              {most.map((c, i) => (
                <span key={c.championId} style={{ width: `${(c.games / sum.games) * 100}%`, background: MOST_COLORS[i] }} />
              ))}
            </div>
            <ul className="flex flex-wrap gap-x-3 gap-y-1">
              {most.map((c, i) => {
                const ch = champById(c.championId);
                return (
                  <li key={c.championId} className="flex items-center gap-1 text-[11px] text-white/70">
                    <span className="w-2 h-2 rounded-sm" style={{ background: MOST_COLORS[i] }} aria-hidden="true" />
                    {ch && <img src={ch.iconUrl} alt="" className="w-4 h-4 rounded-sm" />}
                    <span className={c.championId === p.championId ? "text-accent-soft font-semibold" : ""}>{ch?.name ?? `#${c.championId}`}</span>
                    <span className="iv-fig text-white/45">{c.games}</span>
                  </li>
                );
              })}
              {others > 0 && <li className="text-[11px] text-white/45">{t("liveView.others", { n: others })}</li>}
            </ul>
          </section>
        )}

        {(shownTags.length > 0 || notes.length > 0 || sum) && (
          <section className="flex flex-col gap-2" aria-label={t("liveView.standsOut")}>
            <h3 className="text-[13px] font-semibold text-white">{t("liveView.standsOut")}</h3>
            <ul className="flex flex-col gap-1.5">
              {shownTags.map((tg) => (
                <li key={tg} className="flex gap-2 items-start">
                  <span className={`text-[10px] font-semibold rounded-[3px] px-1.5 py-0.5 shrink-0 ${TAG_TONE[tg]}`}>{t(`liveView.tags.${tg}`)}</span>
                  <span className="text-[12px] text-white/65 leading-snug">{t(`liveView.tagHelp.${tg}`)}</span>
                </li>
              ))}
              {notes.map((n) => (
                <li key={n.key} className="flex gap-2 items-start">
                  <span className={`mt-[5px] w-1.5 h-1.5 rounded-full shrink-0 ${n.tone === "strong" ? "bg-meh" : "bg-accent-soft"}`} aria-hidden="true" />
                  <span className="text-[12px] text-white/75 leading-snug">{t(`liveView.standOut.${n.key}`, { n: n.n, of: n.of, champ: champName })}</span>
                </li>
              ))}
              {shownTags.length === 0 && notes.length === 0 && <li className="text-[12px] text-white/45">{t("liveView.noStandOut")}</li>}
            </ul>
          </section>
        )}

        {info?.masteryKnown && info.top.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="text-[12px] font-semibold text-white/50">{t("liveView.topChamps")}</h3>
            <ul className="flex flex-col gap-1.5">
              {info.top.map((m) => {
                const c = champById(m.championId);
                return (
                  <li key={m.championId} className="flex items-center gap-2">
                    {c && <img src={c.iconUrl} alt="" className="w-6 h-6 rounded-md" />}
                    <span className={`text-[12px] flex-1 truncate ${m.championId === p.championId ? "text-accent-soft font-semibold" : "text-white"}`}>
                      {c?.name ?? `#${m.championId}`}
                    </span>
                    <span className="text-[11px] text-white/55 iv-fig">{t("liveView.points", { n: kilo(m.championPoints) })}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </aside>
  );
}
