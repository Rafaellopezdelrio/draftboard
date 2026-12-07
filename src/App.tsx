import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import "./App.css";
import { useDraftStore, isNoLaneMode } from "./state/draftStore";
import { useShallow } from "zustand/react/shallow";
import type { Role } from "./types/champion";
import { DraftBoard } from "./components/DraftBoard";
import { SimpleDraftView } from "./components/SimpleDraftView";
import { SimpleLiveView } from "./components/SimpleLiveView";
import { SimpleHomeView } from "./components/SimpleHomeView";
import { SuggestionPanel } from "./components/SuggestionPanel";
import { DraftCoachPanel } from "./components/DraftCoachPanel";
import { CompAnalysis } from "./components/CompAnalysis";
import { clearBoardAfterGame, useLcuSync } from "./state/lcuSync";
import { EnemyScoutPanel } from "./components/EnemyScoutPanel";
import { BuildPanel } from "./components/BuildPanel";
import { DraftWinrateBadge } from "./components/DraftWinrateBadge";
import { OwnMasteriesPanel } from "./components/OwnMasteriesPanel";
import { PhaseTimer } from "./components/PhaseTimer";
import { Toaster } from "./components/Toaster";
import { ViewBoundary } from "./components/ViewBoundary";
import { PanelBoundary } from "./components/PanelBoundary";
import {
  Sparkles,
  GraduationCap,
  TrendingUp,
  Swords,
  Cog,
  Activity,
  KeyRound,
  SlidersHorizontal,
  Home,
  Search,
  Trophy,
  UserSearch,
  Calendar,
  Radio,
  MessageSquare,
  User,
} from "lucide-react";

// Lazy-load all modals — only fetched when opened, keeps initial bundle smaller.
const SettingsView = lazy(() =>
  import("./components/SettingsView").then((m) => ({ default: m.SettingsView }))
);
const CoachView = lazy(() =>
  import("./components/CoachView").then((m) => ({ default: m.CoachView }))
);
const TrendsView = lazy(() =>
  import("./components/TrendsView").then((m) => ({ default: m.TrendsView }))
);
const ChampionStatsView = lazy(() =>
  import("./components/ChampionStatsView").then((m) => ({ default: m.ChampionStatsView }))
);
const PreferencesView = lazy(() =>
  import("./components/PreferencesView").then((m) => ({
    default: m.PreferencesView,
  }))
);
const OnboardingView = lazy(() =>
  import("./components/OnboardingView").then((m) => ({
    default: m.OnboardingView,
  }))
);
const DiagnosticsView = lazy(() =>
  import("./components/DiagnosticsView").then((m) => ({
    default: m.DiagnosticsView,
  }))
);
const AiChatView = lazy(() =>
  import("./components/AiChatView").then((m) => ({ default: m.AiChatView }))
);
const DataPrivacyView = lazy(() =>
  import("./components/DataPrivacyView").then((m) => ({
    default: m.DataPrivacyView,
  }))
);
const TierListView = lazy(() =>
  import("./components/TierListView").then((m) => ({ default: m.TierListView }))
);
const ChampionGuideView = lazy(() =>
  import("./components/ChampionGuideView").then((m) => ({
    default: m.ChampionGuideView,
  }))
);
const SummonerLookupView = lazy(() =>
  import("./components/SummonerLookupView").then((m) => ({
    default: m.SummonerLookupView,
  }))
);
const ProPlayersView = lazy(() =>
  import("./components/ProPlayersView").then((m) => ({
    default: m.ProPlayersView,
  }))
);
const LessonPlanView = lazy(() =>
  import("./components/LessonPlanView").then((m) => ({
    default: m.LessonPlanView,
  }))
);
const LiveGameView = lazy(() =>
  import("./components/LiveGameView").then((m) => ({
    default: m.LiveGameView,
  }))
);
const ProfileView = lazy(() =>
  import("./components/ProfileView").then((m) => ({
    default: m.ProfileView,
  }))
);
import { BanSuggestionsPanel } from "./components/BanSuggestionsPanel";
import { LiveGamePanel } from "./components/LiveGamePanel";
import { LobbyScoutPanel } from "./components/LobbyScoutPanel";
import { PatchNewBanner } from "./components/PatchNewBanner";
import { UpdateBanner } from "./components/UpdateBanner";
import { OverlayCompatBanner } from "./components/OverlayCompatBanner";
import { NetworkStatusBanner } from "./components/NetworkStatusBanner";
import { FirstRunHealthBanner } from "./components/FirstRunHealthBanner";
import { TrackingStatusBar } from "./components/TrackingStatusBar";
// AboutModal + ShortcutsHelp lazy-loaded — they pull lucide icons + their
// own logic and are rarely opened. ChangelogModal stays eager because
// it's auto-mounted on every boot (version diff check); lazy would defer
// the import but the component still mounts to evaluate its predicate,
// so no savings.
const AboutModal = lazy(() =>
  import("./components/AboutModal").then((m) => ({ default: m.AboutModal }))
);
const FeedbackModal = lazy(() =>
  import("./components/FeedbackModal").then((m) => ({ default: m.FeedbackModal }))
);
const ShortcutsHelp = lazy(() =>
  import("./components/ShortcutsHelp").then((m) => ({ default: m.ShortcutsHelp }))
);
import { ChangelogModal } from "./components/ChangelogModal";
import { Skeleton } from "./components/ui/Skeleton";
import { TermsGate } from "./components/TermsGate";
import { useToast } from "./components/ui/ToastContainer";
import { AppFooter } from "./components/AppFooter";
import { useNetworkStatus } from "./hooks/useNetworkStatus";
import { useTrayHealth } from "./hooks/useTrayHealth";

/** Single-panel skeleton used during the initial champion DB cold-load. */
function SkeletonPanel({ rows, title }: { rows: number; title?: string }) {
  return (
    <div className="iv-panel p-4 space-y-2">
      {title && (
        <p className="text-[10px] uppercase tracking-widest text-white/30 mb-2">
          {title}
        </p>
      )}
      <Skeleton rows={rows} gap="normal" />
    </div>
  );
}
import { displayPatch } from "./data/patchDisplay";
import { MatchupTipsPanel } from "./components/MatchupTipsPanel";
import { ChampionPoolPanel } from "./components/ChampionPoolPanel";
import { InGameTimers } from "./components/InGameTimers";
import { PatchImpactPanel } from "./components/PatchImpactPanel";
import { PlaystylePanel } from "./components/PlaystylePanel";
import { WinConditionsPanel } from "./components/WinConditionsPanel";
import { TipCarousel } from "./components/TipCarousel";
import { TradeSuggestionPanel } from "./components/TradeSuggestionPanel";
import { CommandPalette } from "./components/CommandPalette";
import { buildAppCommands } from "./components/appCommands";
import { SideNav } from "./components/SideNav";
import { useAppShortcuts } from "./hooks/useAppShortcuts";
import { useScheduledJobs } from "./state/scheduledJobs";
import { useGamePhase } from "./state/inGameDetection";
import { useTeamMode } from "./hooks/useTeamMode";
import { liveStyle, orderForTeam } from "./engine/teamStyle";
import { TeamStyleCard } from "./components/TeamStyleCard";
import { useLobbyScout } from "./hooks/useLobbyScout";
import { SoloQRoster } from "./components/SoloQRoster";
import { draftCalls } from "./engine/teamDraftCalls";
import { useLiveGame } from "./hooks/useLiveGame";
import { findMyPlayer, liveChampionKey, liveRosterKeys } from "./services/liveClient";
import { lcuPositionToRole } from "./services/lcuService";
import { personalStatsByChampion } from "./services/matchRepo";
import { setRiotProxyUrl } from "./services/riotApi";
import { validateProxyUrl } from "./services/inputValidation";
import type { ChampionPersonalStat } from "./services/matchRepo";
import { usePrefsStore } from "./state/prefsStore";
import { probeRustRecoveryMarker } from "./db/client";
import { setUiLocale, i18n } from "./i18n";
import { useTranslation } from "react-i18next";
import { useAutoActions } from "./state/autoActions";
import { useOverlayFollowLol } from "./hooks/useOverlayFollowLol";
import { useThemeAccent } from "./hooks/useThemeAccent";
import { useVoiceCoach } from "./hooks/useVoiceCoach";
import { useLcuConnectToasts, useChampionLockToast } from "./hooks/useLcuToasts";
import { useAutoOpenCoach } from "./hooks/useAutoOpenCoach";
import { useViewBreadcrumb } from "./hooks/useViewBreadcrumbs";
import { useSentrySessionTags } from "./hooks/useSentrySessionTags";
import { useLcuPersonalData } from "./hooks/useLcuPersonalData";
import { useTelemetryConsent } from "./hooks/useTelemetryConsent";
import { useChampionGuideEvent } from "./hooks/useChampionGuideEvent";
import { useSystemToasts } from "./hooks/useSystemToasts";
import { useChampionDbBoot } from "./hooks/useChampionDbBoot";
import { useRoleDerivation } from "./hooks/useRoleDerivation";
import { CHAMPION_ROLES } from "./data/championRoles";
import { useDraftDerivations } from "./hooks/useDraftDerivations";
import { useSuggestions } from "./hooks/useSuggestions";
import { useEnemyCounters } from "./hooks/useEnemyCounters";
import { useDraftPrediction } from "./hooks/useDraftPrediction";
import { useDraftLogger } from "./hooks/useDraftLogger";

const ROLES: Role[] = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"];

function App() {
  const { t } = useTranslation();
  // Select only the fields the shell actually uses, shallow-compared. Without
  // this the root subscribed to the WHOLE store and re-rendered the entire App
  // subtree on every champ-select frame — including the per-second `timerSec`
  // tick and `phase`/`myCellId` changes the shell never reads. Setters are
  // stable Zustand references, so they're safe to include.
  const {
    ally,
    enemy,
    bans,
    myRole,
    setMyRole,
    enemySummonerIds,
    enemyScoutTargets,
    myChampionIntent,
    myChampionLocked,
    gameMode,
    reset,
  } = useDraftStore(
    useShallow((s) => ({
      ally: s.ally,
      enemy: s.enemy,
      bans: s.bans,
      myRole: s.myRole,
      setMyRole: s.setMyRole,
      enemySummonerIds: s.enemySummonerIds,
      enemyScoutTargets: s.enemyScoutTargets,
      myChampionIntent: s.myChampionIntent,
      myChampionLocked: s.myChampionLocked,
      gameMode: s.gameMode,
      reset: s.reset,
    }))
  );
  const { status: lcuStatus, session: lcuSession } = useLcuSync();
  const myCellId = useDraftStore((s) => s.myCellId);
  // Both teams' players (rank, solo queue mains), shared with the lobby board.
  const lobbyScout = useLobbyScout(lcuSession, myCellId ?? lcuSession?.localPlayerCellId);
  const prefs = usePrefsStore((s) => s.prefs);
  const loadPrefs = usePrefsStore((s) => s.load);
  const prefsLoaded = usePrefsStore((s) => s.loaded);
  const { push: pushToast } = useToast();
  // Champion DB cold-load with stale-cache fallback + background retry.
  // Owns: db, error, usingStaleCache. Exposes setDb so TierListView can
  // force-refresh after a meta-source change. Declared early so other
  // hooks (useAutoActions, useChampionLockToast) can consume `db`.
  const { db, error, usingStaleCache, retry: retryDbBoot, setDb } =
    useChampionDbBoot(prefsLoaded, pushToast);
  const [showSettings, setShowSettings] = useState(false);
  const [showCoach, setShowCoach] = useState(false);
  const [showTrends, setShowTrends] = useState(false);
  const [showChampions, setShowChampions] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [showDiag, setShowDiag] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [showTierList, setShowTierList] = useState(false);
  const [showLookup, setShowLookup] = useState(false);
  const [showProPlayers, setShowProPlayers] = useState(false);
  const [showLessonPlan, setShowLessonPlan] = useState(false);
  const [showLiveGame, setShowLiveGame] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [forceChangelogVersion, setForceChangelogVersion] = useState<string | null>(null);

  // Push live health → tray tooltip so the user can hover and see
  // "LCU: ✓ · Backend: ✓ · v0.3.0" without opening the app.
  const netStatus = useNetworkStatus();
  useTrayHealth({
    lcuConnected: lcuStatus.connected,
    workerReachable: netStatus.workerReachable,
    online: netStatus.online,
    version: typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "dev",
  });
  const { guideChampionKey, setGuideChampionKey } = useChampionGuideEvent();
  const [personalStats, setPersonalStats] = useState<ChampionPersonalStat[]>([]);
  const gamePhase = useGamePhase();
  // Game over → drop the board that was kept for the game. The 5 s poll can
  // skip the end-of-game phases, so "was in game, now in lobby" counts too.
  const prevGamePhase = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevGamePhase.current;
    const now = gamePhase.phase;
    prevGamePhase.current = now;
    const ended = now === "PreEndOfGame" || now === "EndOfGame" || now === "WaitingForStats";
    const backToLobby =
      prev === "InProgress" && (now === "Lobby" || now === "None" || now === "Matchmaking" || now === "ReadyCheck");
    if (ended || backToLobby) clearBoardAfterGame();
  }, [gamePhase.phase]);
  // Personal data from LCU (masteries + rank). Rank feeds the coach
  // engine + suggestion engine — boosts mastery weight for unranked
  // players who lack a rank signal to anchor meta calibration.
  // Read the rank again around the end of each game so the LP stays current.
  const { masteries, rankTier, rank } = useLcuPersonalData(
    lcuStatus.connected,
    gamePhase.phase === "EndOfGame" || gamePhase.phase === "PreEndOfGame" ? "ended" : null
  );

  // Post-game auto-coach + "Partida empezada" voice cue. The full
  // in-match → out-of-match state machine lives in useAutoOpenCoach so
  // App.tsx stays focused on layout instead of phase plumbing.
  useAutoOpenCoach({
    phase: gamePhase.phase,
    coachAfterMatch: prefs.coachAfterMatch,
    showCoach,
    setShowCoach,
  });

  useAutoActions({ db });
  // Auto-pin the overlay to LoL's window + follow it when user drags LoL
  // across monitors. No-op when overlay-follow pref is off or running
  // outside Tauri (tests, browser).
  useOverlayFollowLol(true);
  useScheduledJobs(lcuStatus.connected);

  // Voice coach lifecycle — init + pref sync. Extracted to hook.
  useVoiceCoach();

  // Theme accent variant → <html data-accent>. Extracted into a hook
  // so App.tsx stays focused on layout glue.
  useThemeAccent();
  // The main window has the left navigation; pages offset by its width.
  useEffect(() => {
    document.documentElement.classList.add("has-nav");
    return () => document.documentElement.classList.remove("has-nav");
  }, []);


  // Global keyboard shortcuts (palette, role hotkeys, reset, esc) — extracted
  // to useAppShortcuts so App.tsx stays focused on layout.
  useAppShortcuts({
    setMyRole,
    reset,
    openPalette: () => setShowPalette(true),
    openShortcuts: () => setShowShortcuts(true),
    closePalette: () => setShowPalette(false),
    paletteOpen: showPalette,
  });

  // Command-palette entries (Ctrl+K). The list itself lives in
  // components/appCommands so App.tsx stays focused on layout.
  const commands = buildAppCommands({
    setShowTierList,
    setShowLookup,
    setShowProPlayers,
    setShowCoach,
    setShowLessonPlan,
    setShowLiveGame,
    setShowChat,
    setShowTrends,
    setShowProfile,
    setShowChampions,
    setShowPrefs,
    setShowDiag,
    setShowPrivacy,
    setShowSettings,
    setShowAbout,
    setShowShortcuts,
  }, t);

  // Sync UI locale pref → i18next whenever it changes. main.tsx already
  // seeded the initial locale from localStorage for first-paint; this
  // effect handles runtime changes (user picks a new locale in Settings).
  //
  // GATED ON `loaded`: before the prefs store hydrates, `uiLocale` is the
  // DEFAULT ("es"). Firing setUiLocale("es") then setUiLocale("en") once the
  // real pref loads created an async race (both await a dynamic import +
  // changeLanguage) where the stale "es" call could resolve LAST and revert
  // the language — the user picked English, reloaded, and got Spanish back.
  // Waiting for `loaded` means we only ever apply the real persisted locale.
  const uiLocale = usePrefsStore((s) => s.prefs.uiLocale);
  const setPref = usePrefsStore((s) => s.set);
  useEffect(() => {
    if (prefsLoaded) setUiLocale(uiLocale);
  }, [uiLocale, prefsLoaded]);

  // Relabel the native system-tray menu to match the UI locale. The menu is
  // built in Rust with Spanish first-paint defaults (Mostrar/Ocultar/Salir);
  // without this an EN user keeps a Spanish tray. Resolve labels for the
  // explicit `uiLocale` (not the live t()) so we don't race i18next's async
  // changeLanguage. No-op outside Tauri.
  useEffect(() => {
    if (!prefsLoaded || !("__TAURI_INTERNALS__" in window)) return;
    void import("@tauri-apps/api/core")
      .then(({ invoke }) =>
        invoke("set_tray_labels", {
          show: i18n.t("tray.show", { lng: uiLocale }),
          hide: i18n.t("tray.hide", { lng: uiLocale }),
          quit: i18n.t("tray.quit", { lng: uiLocale }),
        })
      )
      .catch(() => {
        /* tray relabel is best-effort; never block the UI */
      });
  }, [uiLocale, prefsLoaded]);

  // Center-column tabs. The actionable column used to stack picks + build +
  // bans into one 4-screen scroll during a timed champ select. Split into
  // "picks" (decide now) and "build" (after you lock). Default picks.
  // Detailed view tabs: champ select, build, in game. They follow the game on
  // their own (lock -> Build, game start -> In game, game end -> Champ select);
  // a click wins until the next of those moments (Rafael, 07/12).
  const [centerTab, setCenterTab] = useState<"picks" | "build" | "live">("picks");
  // Simple view: the full panel layout only shows on request.
  const [showDetails, setShowDetails] = useState(false);

  // Sentry navigation breadcrumbs — one hook call per view modal.
  // Extracted from a wall of 10 useEffects that all did the same
  // `trackNavigation(name, open?"open":"close")` thing.
  useViewBreadcrumb("SettingsView", showSettings);
  useViewBreadcrumb("CoachView", showCoach);
  useViewBreadcrumb("ChampionStatsView", showChampions);
  useViewBreadcrumb("PreferencesView", showPrefs);
  useViewBreadcrumb("DiagnosticsView", showDiag);
  useViewBreadcrumb("AiChatView", showChat);
  useViewBreadcrumb("DataPrivacyView", showPrivacy);
  useViewBreadcrumb("TierListView", showTierList);
  useViewBreadcrumb("ProPlayersView", showProPlayers);
  useViewBreadcrumb("ProfileView", showProfile);
  useViewBreadcrumb("TrendsView", showTrends);
  useViewBreadcrumb("SummonerLookupView", showLookup);
  useViewBreadcrumb("LessonPlanView", showLessonPlan);
  useViewBreadcrumb("LiveGameView", showLiveGame);
  useViewBreadcrumb("ChampionGuideView", !!guideChampionKey);

  // Sentry global tags — pushed to the scope so every event carries
  // session context. Extracted to a hook.
  useSentrySessionTags({
    uiLocale,
    patch: db?.patch ?? null,
    lcuConnected: lcuStatus.connected,
    gamePhase: gamePhase.phase,
  });

  useEffect(() => {
    // Probe the Rust pre-boot recovery marker BEFORE loading prefs so
    // the flag is set by the time the toast effect (further down) runs.
    // Race-safe: probeRustRecoveryMarker is idempotent and Rust deletes
    // the marker after the first successful read.
    probeRustRecoveryMarker().finally(() => loadPrefs());
  }, [loadPrefs]);

  // Mirrors the reports opt-in → localStorage, usage counter, error capture.
  useTelemetryConsent(prefs.telemetryEnabled, prefsLoaded);

  // Sync Riot proxy URL into the API client whenever prefs change. Lets the
  // user toggle proxy mode without restarting the app.
  //
  // Validate before use — this is the single chokepoint between the stored
  // pref and the network client, so it also catches values that bypass the
  // input field (an imported prefs file, a hand-edited or corrupt store).
  // validateProxyUrl enforces HTTPS and rejects dangerous schemes; on reject
  // we fall back to no-proxy (use the dev key) rather than route ALL Riot
  // traffic through an attacker-supplied URL.
  useEffect(() => {
    let validated: string | null = null;
    try {
      validated = validateProxyUrl(prefs.riotProxyUrl) || null;
    } catch {
      validated = null;
    }
    setRiotProxyUrl(validated);
  }, [prefs.riotProxyUrl]);

  // Reload personal stats whenever role changes — so the engine uses
  // only your data in that specific role (mid CS != support CS).
  useEffect(() => {
    personalStatsByChampion(myRole ? { position: myRole } : undefined).then(
      setPersonalStats
    );
  }, [myRole]);

  // Wait until prefs are hydrated before loading the champion DB so the
  // meta source selection (especially dpm.lol bracket/region/timeframe)
  // is visible to readMetaSourcePref(). Without this gate the first load
  // races prefsStore.load() and always falls back to op.gg defaults.

  // LCU lifecycle toasts (connect/disconnect + champion lock) extracted
  // to hooks. Each one owns its own useEffect + dedup state so App.tsx
  // stays a layout shell instead of a toast-router.
  useLcuConnectToasts(lcuStatus);
  useChampionLockToast(db);

  // System-level toasts: fetch failures + patch update + DB corruption
  // recovery. All three combined into one hook to keep the shell clean.
  useSystemToasts(pushToast);

  // Role derivation — fixes nonsense role when queue assigns one the
  // champion can't play (e.g. UTILITY + Kha'Zix → switch to JUNGLE).
  useRoleDerivation({
    db,
    myChampionLocked,
    myChampionIntent,
    myRole,
    setMyRole,
    gameMode,
  });

  // Auto-jump to the Build tab the moment the user locks a champion — that's
  // when the build/runes become what they want to see, no extra click. Only
  // fires on the null→locked transition; manual tab clicks win afterward.
  const prevLockedRef = useRef<string | null>(null);
  useEffect(() => {
    if (myChampionLocked && myChampionLocked !== prevLockedRef.current) {
      setCenterTab("build");
    }
    prevLockedRef.current = myChampionLocked;
  }, [myChampionLocked]);

  const prevPhaseRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const phase = gamePhase.phase;
    if (phase !== prevPhaseRef.current) {
      if (phase === "InProgress") setCenterTab("live");
      else if (prevPhaseRef.current === "InProgress" || phase === "ChampSelect") setCenterTab("picks");
    }
    prevPhaseRef.current = phase;
  }, [gamePhase.phase]);

  // In-game, the Live Client is the source of truth for BOTH the champion
  // and the role — champ select is over, so myChampionLocked/intent are
  // cleared. The old code fell through to suggestions[0] (the top meta pick
  // for the role), showing e.g. Warwick's build while the player is on
  // Jarvan. We also adopt the live `position` as the role (effect below).
  // Memoised so it only recomputes when the snapshot changes.
  const liveGame = useLiveGame(true);
  const liveDerived = useMemo<{ key: string | null; role: Role | null }>(() => {
    if (!db || !liveGame.inGame || !liveGame.snapshot) return { key: null, role: null };
    const me = findMyPlayer(
      liveGame.snapshot.activePlayer,
      liveGame.snapshot.allPlayers
    );
    if (!me) return { key: null, role: null };
    return { key: liveChampionKey(db, me), role: lcuPositionToRole(me.position) };
  }, [db, liveGame.inGame, liveGame.snapshot]);

  const { allyKeys: lcuAllyKeys, enemyKeys: lcuEnemyKeys, enemyChampionIds, bannedKeys } =
    useDraftDerivations({ ally, enemy, bans });

  // In-game roster fallback: Riot's anonymized champ select can leave the LCU
  // roster empty, but the Live Client player list is never anonymized — derive
  // ally/enemy champions from it so comp analysis, matchup tips, win conditions
  // and matchup-aware builds keep working in-game. Join-signature memos keep the
  // array refs stable across the 2s poll (the roster never changes mid-game), so
  // downstream effects (op.gg counter fetches) don't re-fire every snapshot.
  const liveRoster = useMemo(
    () =>
      db && liveGame.inGame
        ? liveRosterKeys(db, liveGame.snapshot)
        : { allyKeys: [], enemyKeys: [] },
    [db, liveGame.inGame, liveGame.snapshot]
  );
  const liveAllySig = liveRoster.allyKeys.join(",");
  const liveEnemySig = liveRoster.enemyKeys.join(",");
  const liveAllyKeys = useMemo(
    () => (liveAllySig ? liveAllySig.split(",") : []),
    [liveAllySig]
  );
  const liveEnemyKeys = useMemo(
    () => (liveEnemySig ? liveEnemySig.split(",") : []),
    [liveEnemySig]
  );
  const allyKeys = lcuAllyKeys.length > 0 ? lcuAllyKeys : liveAllyKeys;
  const enemyKeys = lcuEnemyKeys.length > 0 ? lcuEnemyKeys : liveEnemyKeys;

  // Live op.gg matchup counters for the current enemies — feeds the engine's
  // counter dimension with broad data (the personal db.counters is too sparse).
  // rankTier picks the op.gg bracket so WRs match the player's own elo.
  const liveCounters = useEnemyCounters(db, enemyKeys, myRole, rankTier);

  const rawSuggestions = useSuggestions({
    db,
    role: myRole,
    allyKeys,
    enemyKeys,
    bannedKeys,
    personalStats,
    masteries,
    rankTier,
    usePersonalStats: prefs.usePersonalStats,
    useMastery: prefs.useMastery,
    liveCounters,
  });

  // Team mode (five friends in the lobby): the app reads the style the team
  // is going for from its champions (the group's suggestion before the first
  // pick) and the picks that fit it come first. Solo and duo keep the usual order.
  const teamMode = useTeamMode(gamePhase.phase, db);
  const teamChamps = useMemo(
    () => allyKeys.map((k) => db?.champions[k]).filter((c): c is NonNullable<typeof c> => !!c),
    [allyKeys, db]
  );
  const teamStyle = useMemo(
    () => (teamMode.active ? liveStyle(teamChamps, teamMode.suggested) : null),
    [teamMode.active, teamMode.suggested, teamChamps]
  );
  // Coach de 5: teammates with no champion yet, and every champion already
  // picked or banned, so the card says who covers each gap and with what.
  const teamFreeIds = useMemo(
    () =>
      new Set(
        (lcuSession?.myTeam ?? [])
          .filter((p) => !p.championId && !p.championPickIntent && (p.summonerId ?? 0) > 0)
          .map((p) => p.summonerId!)
      ),
    [lcuSession]
  );
  const teamTakenKeys = useMemo(
    () => new Set([...allyKeys, ...enemyKeys, ...bannedKeys]),
    [allyKeys, enemyKeys, bannedKeys]
  );
  // Coach de 5: each rival's solo queue comfort picks -> ban it, or take it
  // when it fits the comp and a free teammate plays it (Rafael, 07/12).
  const teamCalls = useMemo(() => {
    if (!teamMode.active || !db) return [];
    const rivals = lobbyScout.theirTeam.flatMap((p) =>
      (p?.soloChamps ?? []).map((c) => ({ player: p!.summonerName, championId: c.championId, games: c.games, wins: c.wins }))
    );
    return draftCalls({ db, rivals, style: teamStyle, pools: teamMode.pools, freeIds: teamFreeIds, takenKeys: teamTakenKeys });
  }, [teamMode.active, teamMode.pools, db, lobbyScout.theirTeam, teamStyle, teamFreeIds, teamTakenKeys]);
  const suggestions = useMemo(
    () => (teamMode.active ? orderForTeam(rawSuggestions, teamStyle) : rawSuggestions),
    [rawSuggestions, teamMode.active, teamStyle]
  );

  const draftPrediction = useDraftPrediction(db, allyKeys, enemyKeys, liveCounters);

  // Record each completed draft (on lock-in) for advice-adherence tracking —
  // personalDataSync links it to the match outcome later.
  const suggestedKeys = useMemo(
    () => suggestions.map((s) => s.champion.key),
    [suggestions]
  );
  useDraftLogger({
    myChampionLocked,
    allyKeys,
    enemyKeys,
    bannedKeys,
    suggestedKeys,
  });

  // Adopt the live role in-game (authoritative lane). Inert out-of-game
  // (role null) so champ-select's useRoleDerivation keeps ownership there;
  // the two never fight because that hook early-returns when locked/intent
  // are both null (always the case in-game).
  useEffect(() => {
    if (liveDerived.role && liveDerived.role !== myRole) setMyRole(liveDerived.role);
  }, [liveDerived.role, myRole, setMyRole]);

  // Priority: live (in-game truth) → locked → hovered intent. NO fallback to
  // suggestions[0]: that showed a DIFFERENT champion's build labelled as yours
  // (playtest: on Shyvana jungle the panel showed Warwick — the #1 jungle
  // suggestion — because the local champ hadn't resolved yet). The build/coach
  // panels must reflect ONLY the champion you're actually on; if it isn't
  // resolved they render nothing and the SuggestionPanel carries the recs.
  const buildChampionKey =
    liveDerived.key ?? myChampionLocked ?? myChampionIntent ?? null;
  // ARAM/Arena champ select: no lanes or bans, so lane/ban panels stay off and
  // myRole stays null. BuildPanel still needs a role for its item data.
  // gameMode is cleared when champ select ends, so in-game read the Live
  // Client's mode instead (myRole was kept null through an ARAM champ select).
  const noLaneMode = isNoLaneMode(
    gameMode ?? (liveGame.inGame ? liveGame.snapshot?.gameData?.gameMode : null)
  );
  const buildChampId = buildChampionKey ? db?.champions[buildChampionKey]?.id : undefined;
  // Which main screen shows. The simple view has one screen per moment:
  // in game, in a draft (champ select or a board filled by hand), or home.
  const draftActive =
    gamePhase.phase === "ChampSelect" || allyKeys.length + enemyKeys.length > 0 || !!buildChampionKey;
  const gapClass = prefs.compactMode ? "gap-2" : "gap-4";
  const mainView: "full" | "live" | "draft" | "home" =
    !prefs.simpleView || showDetails
      ? "full"
      : gamePhase.phase === "InProgress"
        ? "live"
        : draftActive
          ? "draft"
          : "home";
  const buildRole: Role | null =
    myRole ?? (noLaneMode && buildChampId ? CHAMPION_ROLES[buildChampId]?.[0] ?? null : null);

  // Auto-hide the draft board when there's nothing to draft AND we're connected
  // to the LCU: Riot's anonymized champ select hides every championId, so the
  // roster comes through empty and the left 40% column is dead space. Offline
  // keeps the board for manual drafting. Hiding it collapses the grid to one
  // column so the build/coach rail takes the full width.
  const hasRosterData =
    allyKeys.length > 0 || enemyKeys.length > 0 || bannedKeys.length > 0;
  const showDraftBoard = !lcuStatus.connected || hasRosterData;

  // Never sit on an empty Build tab: when no champion is resolved, fall back to
  // Picks so the actionable column shows the suggestions instead of a dead
  // "lock your champion" panel. The lock→Build auto-jump (above) brings them
  // back the moment a champ resolves.
  useEffect(() => {
    if (!buildChampionKey && centerTab === "build") setCenterTab("picks");
  }, [buildChampionKey, centerTab]);

  if (error) {
    return (
      <main className="h-full flex items-center justify-center p-8">
        <div className="max-w-md w-full bg-bg-card border border-bad/40 rounded-lg p-6 space-y-4">
          <div>
            <p className="text-lg font-semibold text-bad">
              {t("errors.dbLoad.title")}
            </p>
            <p className="text-sm text-white/65 mt-2">
              {t("errors.dbLoad.body")}
            </p>
          </div>
          <details className="text-xs text-white/45">
            <summary className="cursor-pointer hover:text-white/70">
              {t("errors.technicalDetails")}
            </summary>
            <pre className="mt-2 p-2 bg-bg rounded text-[10px] overflow-auto max-h-32">
              {error}
            </pre>
          </details>
          <div className="flex gap-2">
            <button
              onClick={retryDbBoot}
              className="flex-1 px-3 py-2 bg-accent text-white font-medium rounded hover:bg-accent-deep transition"
            >
              {t("common.retry")}
            </button>
            <button
              onClick={() => {
                retryDbBoot();
                setShowDiag(true);
              }}
              className="flex-1 px-3 py-2 bg-bg-elev border border-border-subtle text-white/80 rounded hover:bg-bg-card transition"
            >
              {t("errors.dbLoad.diagnostics")}
            </button>
          </div>
          <p className="text-[10px] text-white/40 text-center">
            {t("errors.dbLoad.offlineNote")}
          </p>
        </div>
        {showDiag && <DiagnosticsView onClose={() => setShowDiag(false)} />}
      </main>
    );
  }

  if (!db) {
    return (
      <TermsGate>
        <main className="min-h-full p-4 space-y-4">
          {/* Replicate the real layout with skeletons so content lands in
              place when the DB resolves — avoids the page jump from a
              full-screen spinner to a full-screen layout. */}
          <div className="iv-panel px-4 py-3 flex items-center gap-3 animate-pulse">
            <div className="w-10 h-10 rounded-full bg-white/10" />
            <div className="flex-1 space-y-2">
              <div className="h-3 w-32 bg-white/10 rounded" />
              <div className="h-2 w-48 bg-white/10 rounded" />
            </div>
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4">
            <SkeletonPanel rows={10} title={t("common.loadingDraft")} />
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <SkeletonPanel rows={6} />
              <SkeletonPanel rows={6} />
            </div>
          </div>
        </main>
      </TermsGate>
    );
  }

  // Left navigation: one place open at a time. goTo() closes every page view
  // (and the champion guide) before opening the chosen one; no argument = Home.
  const pageSetters = [
    setShowSettings, setShowCoach, setShowTrends, setShowChampions,
    setShowPrefs, setShowDiag, setShowChat, setShowPrivacy, setShowTierList,
    setShowLookup, setShowProPlayers, setShowLessonPlan, setShowLiveGame, setShowProfile,
  ];
  const goTo = (open?: (v: boolean) => void) => {
    pageSetters.forEach((s) => s(false));
    setGuideChampionKey(null);
    open?.(true);
    // Pages render at the top; a scrolled window would show the new page off-screen.
    window.scrollTo(0, 0);
  };
  const activeNav = showChat ? "ai"
    : showTierList ? "tier"
    : showLookup ? "search"
    : showLiveGame ? "live"
    : showProfile ? "profile"
    : showCoach ? "coach"
    : showTrends ? "trends"
    : showChampions ? "champions"
    : showLessonPlan ? "lesson"
    : showPrefs ? "prefs"
    : showSettings ? "riot"
    : showDiag ? "diag"
    : "home";

  return (
    <TermsGate>
    <main className="min-h-full p-4 space-y-4" style={{ paddingLeft: "calc(var(--nav-w) + 16px)" }}>
      <UpdateBanner />
      <NetworkStatusBanner />
      <FirstRunHealthBanner
        lcuConnected={lcuStatus.connected}
        onShowDiagnostics={() => setShowDiag(true)}
      />
      <OverlayCompatBanner />
      <PatchNewBanner db={db} masteries={masteries} />
      {/* Tracking diagnostic strip — shown only when there's something to
        * track (LCU connected OR a live game phase). On the idle launch
        * screen it was a row of empty "—" pills that read like a dev HUD;
        * hiding it there keeps the app clean and professional. The header's
        * own connection chip still shows LCU state when disconnected, and the
        * full health table lives in Diagnostics. */}
      {(lcuStatus.connected || !!gamePhase.phase) && (
        <TrackingStatusBar lcuStatus={lcuStatus} gamePhase={gamePhase.phase} />
      )}
      <SideNav
        active={activeNav}
        connected={lcuStatus.connected}
        connectedLabel={t("nav.connected")}
        waitingLabel={t("nav.waitingClient")}
        patchLabel={`${t("nav.patch")} ${displayPatch(db.patch)}`}
        groups={[
          [
            { key: "home", label: t("nav.home"), icon: <Home />, onClick: () => { goTo(); setShowDetails(false); } },
            { key: "profile", label: t("nav.profile"), icon: <User />, onClick: () => goTo(setShowProfile) },
            { key: "live", label: t("nav.liveGame"), icon: <Radio />, onClick: () => goTo(setShowLiveGame), dot: gamePhase.phase === "InProgress" },
            { key: "ai", label: t("nav.aiCoach"), icon: <Sparkles />, onClick: () => goTo(setShowChat) },
          ],
          [
            { key: "tier", label: t("nav.tierList"), icon: <Trophy />, onClick: () => goTo(setShowTierList) },
            { key: "search", label: t("nav.search"), icon: <UserSearch />, onClick: () => goTo(setShowLookup) },
          ],
          [
            { key: "coach", label: t("nav.postGameCoach"), icon: <GraduationCap />, onClick: () => goTo(setShowCoach) },
            { key: "trends", label: t("nav.trends"), icon: <TrendingUp />, onClick: () => goTo(setShowTrends) },
            { key: "champions", label: t("nav.champions"), icon: <Swords />, onClick: () => goTo(setShowChampions) },
            { key: "lesson", label: t("nav.lessonPlan"), icon: <Calendar />, onClick: () => goTo(setShowLessonPlan) },
          ],
        ]}
        footer={[
          {
            key: "settings",
            label: t("nav.settings"),
            icon: <Cog />,
            onClick: () => {},
            children: [
              { key: "prefs", label: t("nav.preferences"), icon: <SlidersHorizontal />, onClick: () => goTo(setShowPrefs) },
              // Players get no Riot page: the app finds the account on its own.
              ...(import.meta.env.DEV
                ? [{ key: "riot", label: t("nav.riotConfig"), icon: <KeyRound />, onClick: () => goTo(setShowSettings) }]
                : []),
              { key: "diag", label: t("nav.diagnostics"), icon: <Activity />, onClick: () => goTo(setShowDiag) },
            ],
          },
          { key: "feedback", label: t("nav.feedback"), icon: <MessageSquare />, onClick: () => setShowFeedback(true) },
        ]}
      />
      <header className="flex items-center justify-between flex-wrap gap-3">
        <button
          type="button"
          onClick={() => setShowPalette(true)}
          className="iv-btn inline-flex items-center gap-2 h-8 px-3 text-[13px] text-white/50 hover:text-white/80 w-full max-w-[340px]"
        >
          <Search className="w-3.5 h-3.5" />
          <span className="truncate">{t("nav.searchHint")}</span>
          <kbd className="ml-auto text-[11px] font-sans text-white/35">Ctrl K</kbd>
        </button>
        <div className="flex items-center gap-2 flex-wrap">
          {prefs.liveTimer && <PhaseTimer />}
          {usingStaleCache && (
            <span
              className="text-[12px] text-meh font-medium px-2 py-0.5 rounded-sm bg-meh/10"
              title={t("nav.cacheTitle")}
            >
              {t("nav.cache")}
            </span>
          )}
          {db.metaSourceUsed === "static" && (
            <span
              className="text-[12px] text-bad font-medium px-2 py-0.5 rounded-sm bg-bad/10"
              title={t("nav.basicDataTitle")}
            >
              {t("nav.basicData")}
            </span>
          )}
          <select
            value={myRole ?? ""}
            onChange={(e) =>
              setMyRole((e.target.value || null) as Role | null)
            }
            aria-label={t("nav.myRole")}
            className="iv-btn text-white text-[13px] h-8 px-2"
          >
            <option value="">{t("nav.myRole")}</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`simpleLive.lane.${r}`)}
              </option>
            ))}
          </select>
          {/* UI language toggle — always visible so users never confuse it
              with the AI-coach language picker buried in Preferences. */}
          <div className="iv-seg" role="group" aria-label={t("nav.uiLanguage")}>
            {(["es", "en"] as const).map((loc) => (
              <button
                key={loc}
                onClick={() => {
                  setPref("uiLocale", loc);
                  // The coach follows the app language (Preferences can still split them).
                  setPref("aiCoachLanguage", loc);
                }}
                aria-pressed={uiLocale === loc}
                className="iv-seg-key uppercase"
              >
                {loc}
              </button>
            ))}
          </div>
        </div>
      </header>


      {/* Simple view (default): one plain screen per moment — home, draft
          (ban / pick / buy) and in game. The full panels sit behind details. */}
      {mainView === "home" ? (
        <>
        {teamMode.active && (
          <TeamStyleCard style={teamStyle} suggested={teamMode.suggested} team={teamChamps} />
        )}
        <SimpleHomeView
          db={db}
          rank={rank}
          refreshKey={gamePhase.phase}
          onOpenReview={() => setShowCoach(true)}
          onOpenChat={() => setShowChat(true)}
          onShowDetails={() => setShowDetails(true)}
        />
        </>
      ) : mainView === "live" ? (
        <SimpleLiveView
          db={db}
          buildChampionKey={buildChampionKey}
          buildRole={buildRole}
          enemyKeys={enemyKeys}
          noLaneMode={noLaneMode}
          onShowDetails={() => setShowDetails(true)}
        />
      ) : mainView === "draft" ? (
        <>
        {/* The rival scout's voice and toasts ("on a streak", one-trick) also
            in the simple view; its cards stay behind details. */}
        {prefs.showEnemyScout && (
          <div hidden>
            <PanelBoundary name="EnemyScoutPanel">
              <EnemyScoutPanel
                db={db}
                enemySummonerIds={enemySummonerIds}
                enemyChampionIds={enemyChampionIds}
                enemyScoutTargets={enemyScoutTargets}
              />
            </PanelBoundary>
          </div>
        )}
        <SimpleDraftView
          db={db}
          role={myRole}
          suggestions={suggestions}
          bannedKeys={bannedKeys}
          allyKeys={allyKeys}
          enemyKeys={enemyKeys}
          enemySummonerIds={enemySummonerIds}
          buildChampionKey={buildChampionKey}
          buildRole={buildRole}
          noLaneMode={noLaneMode}
          prediction={draftPrediction}
          teamStyle={teamStyle}
          teamCard={
            teamMode.active ? (
              <TeamStyleCard
                style={teamStyle}
                suggested={teamMode.suggested}
                team={teamChamps}
                compact
                pools={teamMode.pools}
                freeIds={teamFreeIds}
                takenKeys={teamTakenKeys}
                calls={teamCalls}
              />
            ) : null
          }
          playersCard={<SoloQRoster db={db} scout={lobbyScout} />}
          onShowDetails={() => setShowDetails(true)}
        />
        </>
      ) : (
        <>
      {prefs.simpleView && (
        <button
          type="button"
          onClick={() => setShowDetails(false)}
          className="text-xs text-white/60 hover:text-white border border-dashed border-border-strong rounded-full px-4 py-1.5 transition"
        >
          {t("simple.backToSimple")}
        </button>
      )}

      {/* Detailed view: three tabs, one per moment of the game. */}
      <div className="flex gap-1 p-1 bg-bg-elev rounded-lg border border-border-subtle">
        {(
          [
            ["picks", t("tabs.picks")],
            ["build", t("tabs.build")],
            ["live", t("tabs.live")],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setCenterTab(id)}
            aria-pressed={centerTab === id}
            className={`flex-1 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
              centerTab === id ? "bg-accent text-white" : "text-white/55 hover:text-white hover:bg-bg-hover"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {centerTab === "picks" && (
        <div className={`flex flex-col ${gapClass}`}>
          {prefs.showDraftWinrate && draftPrediction && <DraftWinrateBadge pred={draftPrediction} />}
          <div className={`grid grid-cols-1 ${gapClass} ${showDraftBoard ? "xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" : ""}`}>
            <div className={`flex flex-col ${gapClass} min-w-0`}>
              {showDraftBoard && <DraftBoard db={db} lcuConnected={lcuStatus.connected} />}
              {/* Each player's rank, solo queue mains and tags. */}
              <PanelBoundary name="LobbyScoutPanel">
                <LobbyScoutPanel session={lcuSession} db={db} board />
              </PanelBoundary>
            </div>
            <div className={`grid grid-cols-1 lg:grid-cols-2 ${gapClass} items-start`}>
              <section className={`flex flex-col ${gapClass} min-w-0`} aria-label={t("tabs.choose")}>
                <p className="text-[11px] uppercase tracking-[0.14em] text-white/50 font-bold">{t("tabs.choose")}</p>
                {teamMode.active && (
                  <TeamStyleCard
                    style={teamStyle}
                    suggested={teamMode.suggested}
                    team={teamChamps}
                    pools={teamMode.pools}
                    freeIds={teamFreeIds}
                    takenKeys={teamTakenKeys}
                    calls={teamCalls}
                  />
                )}
                <TradeSuggestionPanel
                  db={db}
                  myRole={myRole}
                  myCurrentPick={myChampionLocked ?? myChampionIntent}
                  allyKeys={allyKeys}
                  enemyKeys={enemyKeys}
                  bannedKeys={bannedKeys}
                  personalStats={prefs.usePersonalStats ? personalStats : undefined}
                  masteries={prefs.useMastery ? masteries : undefined}
                  rankTier={rankTier}
                  liveCounters={liveCounters}
                />
                {prefs.showSuggestions && (
                  <SuggestionPanel
                    suggestions={suggestions}
                    hasRole={!!myRole}
                    hasDraft={allyKeys.length > 0 || enemyKeys.length > 0}
                  />
                )}
                {!noLaneMode && (
                  <PanelBoundary name="BanSuggestionsPanel">
                    <BanSuggestionsPanel
                      db={db}
                      role={myRole}
                      bannedKeys={bans.ally.concat(bans.enemy)}
                      pickedKeys={[...allyKeys, ...enemyKeys]}
                      enemySummonerIds={enemySummonerIds}
                      enemyKeys={enemyKeys}
                    />
                  </PanelBoundary>
                )}
              </section>
              <div className={`flex flex-col ${gapClass} min-w-0`}>
                <section className={`flex flex-col ${gapClass}`} aria-label={t("tabs.rivals")}>
                  <p className="text-[11px] uppercase tracking-[0.14em] text-white/50 font-bold">{t("tabs.rivals")}</p>
                  {prefs.showEnemyScout && (
                    <PanelBoundary name="EnemyScoutPanel">
                      <EnemyScoutPanel
                        db={db}
                        enemySummonerIds={enemySummonerIds}
                        enemyChampionIds={enemyChampionIds}
                        enemyScoutTargets={enemyScoutTargets}
                      />
                    </PanelBoundary>
                  )}
                  <PanelBoundary name="MatchupTipsPanel">
                    <MatchupTipsPanel db={db} enemyKeys={enemyKeys} myChampionKey={buildChampionKey} myRole={myRole} counters={liveCounters} />
                  </PanelBoundary>
                </section>
                <section className={`flex flex-col ${gapClass}`} aria-label={t("tabs.plan")}>
                  <p className="text-[11px] uppercase tracking-[0.14em] text-white/50 font-bold">{t("tabs.plan")}</p>
                  {prefs.showCompAnalysis && (
                    <PanelBoundary name="CompAnalysis">
                      <CompAnalysis db={db} allyKeys={allyKeys} enemyKeys={enemyKeys} />
                    </PanelBoundary>
                  )}
                  {!noLaneMode && (
                    <PanelBoundary name="WinConditionsPanel">
                      <WinConditionsPanel
                        db={db}
                        myChampionKey={buildChampionKey}
                        myRole={myRole}
                        allyKeys={allyKeys}
                        enemyKeys={enemyKeys}
                      />
                    </PanelBoundary>
                  )}
                  <PanelBoundary name="TipCarousel">
                    <TipCarousel
                      champion={buildChampionKey ? db.champions[buildChampionKey] ?? null : null}
                      role={myRole}
                      patch={db.patch}
                    />
                  </PanelBoundary>
                </section>
              </div>
            </div>
          </div>
        </div>
      )}

      {centerTab === "build" &&
        (buildChampionKey && buildRole ? (
          <div className={`grid grid-cols-1 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] ${gapClass} items-start`}>
            {prefs.showBuildPanel && (
              <PanelBoundary name="BuildPanel">
                <BuildPanel db={db} championKey={buildChampionKey} role={buildRole} enemyKeys={enemyKeys} gameMode={gameMode} />
              </PanelBoundary>
            )}
            <div className={`flex flex-col ${gapClass} min-w-0`}>
              {prefs.showSuggestions && myRole && !noLaneMode && (
                <PanelBoundary name="DraftCoachPanel">
                  <DraftCoachPanel
                    db={db}
                    myChampionKey={buildChampionKey}
                    role={myRole}
                    allyKeys={allyKeys}
                    enemyKeys={enemyKeys}
                    liveCounters={liveCounters}
                    suggestions={suggestions}
                    enemySummonerIds={enemySummonerIds}
                    bannedKeys={bannedKeys}
                    masteries={masteries}
                  />
                </PanelBoundary>
              )}
              <PanelBoundary name="MatchupTipsPanel">
                <MatchupTipsPanel db={db} enemyKeys={enemyKeys} myChampionKey={buildChampionKey} myRole={myRole} counters={liveCounters} />
              </PanelBoundary>
            </div>
          </div>
        ) : (
          <div className="text-center text-white/40 text-xs py-10 px-4 border border-dashed border-border-subtle rounded-lg">
            {t("tabs.buildEmpty")}
          </div>
        ))}

      {/* In game the tab stays mounted (hidden on the other tabs) so the
          live voice coach keeps talking and doesn't repeat its alerts. */}
      {gamePhase.phase === "InProgress" ? (
          <div className={`flex flex-col ${gapClass}`} hidden={centerTab !== "live"}>
            <InGameTimers />
            <div className={`grid grid-cols-1 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] ${gapClass} items-start`}>
              {/* Polls localhost:2999 (official Live Client API). */}
              <PanelBoundary name="LiveGamePanel">
                <LiveGamePanel db={db} />
              </PanelBoundary>
              {centerTab === "live" && prefs.showBuildPanel && buildChampionKey && buildRole && (
                <PanelBoundary name="BuildPanel">
                  <BuildPanel db={db} championKey={buildChampionKey} role={buildRole} enemyKeys={enemyKeys} gameMode={gameMode} />
                </PanelBoundary>
              )}
            </div>
          </div>
        ) : (
          centerTab === "live" && (
            <div className="text-center text-white/40 text-xs py-10 px-4 border border-dashed border-border-subtle rounded-lg">
              {t("tabs.liveEmpty")}
            </div>
          )
        )}
        </>
      )}

      <AppFooter
        onShowChangelog={() => {
          // Click on the version pill → show the changelog for THIS
          // build, regardless of whether the user has dismissed it
          // previously. Uses the same modal, `forceVersion` mode.
          const v = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "dev";
          setForceChangelogVersion(v);
        }}
        onShowDiagnostics={() => setShowDiag(true)}
      />
      {forceChangelogVersion && (
        <ChangelogModal
          forceVersion={forceChangelogVersion}
          onClose={() => setForceChangelogVersion(null)}
        />
      )}

      <Toaster />
      {/* Each lazy view wrapped in ViewBoundary so a crash inside one
          view doesn't take down the whole app (the root SentryErrorBoundary
          would otherwise blank the screen). ViewBoundary tags Sentry with
          the viewName and offers Reintentar + Cerrar to recover. */}
      <Suspense fallback={null}>
        {showSettings && (
          <ViewBoundary viewName="SettingsView" onClose={() => setShowSettings(false)}>
            <SettingsView onClose={() => setShowSettings(false)} />
          </ViewBoundary>
        )}
        {showCoach && (
          <ViewBoundary viewName="CoachView" onClose={() => setShowCoach(false)}>
            <CoachView db={db} onClose={() => setShowCoach(false)} />
          </ViewBoundary>
        )}
        {showTrends && (
          <ViewBoundary viewName="TrendsView" onClose={() => setShowTrends(false)}>
            <TrendsView db={db} onClose={() => setShowTrends(false)} rankTier={rankTier} />
          </ViewBoundary>
        )}
        {showChampions && (
          <ViewBoundary viewName="ChampionStatsView" onClose={() => setShowChampions(false)}>
            <ChampionStatsView db={db} onClose={() => setShowChampions(false)} />
          </ViewBoundary>
        )}
        {showPrefs && (
          <ViewBoundary viewName="PreferencesView" onClose={() => setShowPrefs(false)}>
            <PreferencesView onClose={() => setShowPrefs(false)} />
          </ViewBoundary>
        )}
        {showDiag && (
          <ViewBoundary viewName="DiagnosticsView" onClose={() => setShowDiag(false)}>
            <DiagnosticsView onClose={() => setShowDiag(false)} />
          </ViewBoundary>
        )}
        {showChat && (
          <ViewBoundary viewName="AiChatView" onClose={() => setShowChat(false)}>
            <AiChatView db={db} onClose={() => setShowChat(false)} />
          </ViewBoundary>
        )}
        {showPrivacy && (
          <ViewBoundary viewName="DataPrivacyView" onClose={() => setShowPrivacy(false)}>
            <DataPrivacyView onClose={() => setShowPrivacy(false)} />
          </ViewBoundary>
        )}
        {showTierList && (
          <ViewBoundary viewName="TierListView" onClose={() => setShowTierList(false)}>
            <TierListView
              db={db}
              onClose={() => setShowTierList(false)}
              onSelectChampion={(k) => {
                setShowTierList(false);
                setGuideChampionKey(k);
              }}
              onDbUpdate={setDb}
            />
          </ViewBoundary>
        )}
        {showLookup && (
          <ViewBoundary viewName="SummonerLookupView" onClose={() => setShowLookup(false)}>
            <SummonerLookupView db={db} onClose={() => setShowLookup(false)} />
          </ViewBoundary>
        )}
        {showProPlayers && (
          <ViewBoundary viewName="ProPlayersView" onClose={() => setShowProPlayers(false)}>
            <ProPlayersView db={db} onClose={() => setShowProPlayers(false)} />
          </ViewBoundary>
        )}
        {showLessonPlan && (
          <ViewBoundary viewName="LessonPlanView" onClose={() => setShowLessonPlan(false)}>
            <LessonPlanView db={db} onClose={() => setShowLessonPlan(false)} />
          </ViewBoundary>
        )}
        {showLiveGame && (
          <ViewBoundary viewName="LiveGameView" onClose={() => setShowLiveGame(false)}>
            <LiveGameView db={db} onClose={() => setShowLiveGame(false)} />
          </ViewBoundary>
        )}
        {showProfile && (
          <ViewBoundary viewName="ProfileView" onClose={() => setShowProfile(false)}>
            <ProfileView
              db={db}
              rank={rank}
              masteries={masteries}
              onClose={() => setShowProfile(false)}
              accountPanels={
                <>
                  <PlaystylePanel />
                  <PatchImpactPanel db={db} masteries={masteries} />
                  <ChampionPoolPanel db={db} masteries={masteries} />
                  <OwnMasteriesPanel db={db} masteries={masteries} personalStats={personalStats} />
                </>
              }
            />
          </ViewBoundary>
        )}
        {guideChampionKey && (
          <ViewBoundary
            viewName="ChampionGuideView"
            onClose={() => setGuideChampionKey(null)}
          >
            <ChampionGuideView
              db={db}
              championKey={guideChampionKey}
              onClose={() => setGuideChampionKey(null)}
            />
          </ViewBoundary>
        )}
        {!prefs.onboardingDone && (
          <ViewBoundary viewName="OnboardingView">
            <OnboardingView
              onClose={() => usePrefsStore.getState().set("onboardingDone", true)}
            />
          </ViewBoundary>
        )}
      </Suspense>
      {showPalette && (
        <CommandPalette
          commands={commands}
          onClose={() => setShowPalette(false)}
        />
      )}
      {/* AboutModal + ShortcutsHelp are lazy — wrap their conditional
          mount in Suspense so the chunk fetch doesn't error. Empty
          fallback keeps the user's previous focus while the chunk
          loads (modals open instantly perceptually). */}
      <Suspense fallback={null}>
        {showAbout && (
          <ViewBoundary viewName="AboutModal" onClose={() => setShowAbout(false)}>
            <AboutModal onClose={() => setShowAbout(false)} />
          </ViewBoundary>
        )}
        {showFeedback && (
          <ViewBoundary viewName="FeedbackModal" onClose={() => setShowFeedback(false)}>
            <FeedbackModal contextTag="header" onClose={() => setShowFeedback(false)} />
          </ViewBoundary>
        )}
        {showShortcuts && (
          <ViewBoundary viewName="ShortcutsHelp" onClose={() => setShowShortcuts(false)}>
            <ShortcutsHelp onClose={() => setShowShortcuts(false)} />
          </ViewBoundary>
        )}
      </Suspense>
      {/* Auto-shows once when the running version differs from the last
          shown one. Suppressed on first install. No-op when no entry
          exists for the current version. */}
      <ChangelogModal />
    </main>
    </TermsGate>
  );
}

export default App;
