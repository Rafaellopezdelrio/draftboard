// Integration tests for the App shell. Every heavy child panel, lazy view and
// data hook is stubbed at module level; what stays real is the shell itself
// plus the stores (draftStore, prefsStore), TermsGate, HeaderMenu, the
// boundaries, appCommands and the keyboard-shortcut hooks. Stubs record their
// last props in `h.props` so tests can assert the wiring App passes down.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
  props: {} as Record<string, Record<string, unknown>>,
  // What each part that uses the internet was told: may it start?
  net: {} as Record<string, boolean>,
  boot: {
    db: null as unknown,
    error: null as string | null,
    usingStaleCache: false,
    retry: vi.fn(),
    setDb: vi.fn(),
  },
  lcu: {
    status: { connected: false, reason: null as string | null },
    session: null as unknown,
  },
  aiGate: "open",
  adviceGate: null as string | null, // when it isn't the AI's
  account: 0,
  gamePhase: { phase: null as string | null, gameId: undefined as number | undefined },
  speak: vi.fn(),
  live: { inGame: false, snapshot: null as unknown, reason: "not-running" },
  pushToast: vi.fn(),
  syncPersonalData: vi.fn(async () => {}),
  invoke: vi.fn(async (_cmd: string): Promise<unknown> => undefined),
  setUiLocale: vi.fn(),
  setRiotProxyUrl: vi.fn(),
  personalStats: vi.fn(async () => [] as unknown[]),
  findMyPlayer: vi.fn(),
  liveChampionKey: vi.fn(),
  liveRosterKeys: vi.fn(() => ({ allyKeys: [] as string[], enemyKeys: [] as string[] })),
  suggestions: [] as unknown[],
  team: { active: false, suggested: null as string | null },
}));

// Generic stub: renders a testid'd div and, when the component takes an
// onClose, a "close-<Name>" button so tests can drive the close path.
function stub(name: string) {
  return function Stub(p: Record<string, unknown>) {
    h.props[name] = p;
    return (
      <div data-testid={name}>
        {typeof p.onClose === "function" && (
          <button onClick={p.onClose as () => void}>close-{name}</button>
        )}
      </div>
    );
  };
}

vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("./db/client", () => ({
  isTauri: () => false,
  getDb: vi.fn(),
}));
vi.mock("./i18n", async () => {
  const i18next = (await import("i18next")).default;
  return { setUiLocale: h.setUiLocale, i18n: i18next };
});
vi.mock("./services/riotApi", () => ({ setRiotProxyUrl: h.setRiotProxyUrl }));
vi.mock("./services/matchRepo", () => ({ personalStatsByChampion: h.personalStats }));
vi.mock("./services/overlay", () => ({
  setOverlayVisible: vi.fn(),
  setOverlayPosition: vi.fn(),
}));
vi.mock("./services/liveClient", () => ({
  findMyPlayer: h.findMyPlayer,
  liveChampionKey: h.liveChampionKey,
  liveRosterKeys: h.liveRosterKeys,
}));
vi.mock("./services/lcuService", () => ({
  hiddenByGame: (p: { nameVisibilityType?: string }) => p.nameVisibilityType === "HIDDEN",
  lcuPositionToRole: (p?: string) => (p === "JUNGLE" ? "JUNGLE" : null),
}));

// Hooks
vi.mock("./state/lcuSync", () => ({ useLcuSync: () => h.lcu, clearBoardAfterGame: vi.fn() }));
vi.mock("./components/ui/ToastContainer", () => ({
  useToast: () => ({ push: h.pushToast }),
}));
vi.mock("./hooks/useChampionDbBoot", () => ({ useChampionDbBoot: (ok: boolean) => { h.net.boot = ok; return h.boot; } }));
vi.mock("./hooks/useNetworkStatus", () => ({
  useNetworkStatus: (ok: boolean) => { h.net.health = ok; return { online: true, workerReachable: true }; },
}));
vi.mock("./hooks/useTrayHealth", () => ({ useTrayHealth: vi.fn() }));
vi.mock("./state/inGameDetection", () => ({ useGamePhase: () => h.gamePhase }));
vi.mock("./services/aiGate", () => ({ useAiGate: (advice?: boolean) => (advice && h.adviceGate) || h.aiGate, useAiGatePoll: (n: number) => { h.account = n; } }));
vi.mock("./hooks/useLcuPersonalData", () => ({
  useLcuPersonalData: (ok: boolean) => { h.net.account = ok; return { masteries: [], rankTier: null, rank: null }; },
}));
vi.mock("./services/personalDataSync", () => ({ syncPersonalData: h.syncPersonalData }));
vi.mock("./services/voiceCoach", () => ({ voiceCoach: { speak: h.speak } }));
vi.mock("./state/autoActions", () => ({ useAutoActions: vi.fn() }));
vi.mock("./hooks/useOverlayFollowLol", () => ({ useOverlayFollowLol: vi.fn() }));
vi.mock("./state/scheduledJobs", () => ({ useScheduledJobs: (_c: boolean, ok: boolean) => { h.net.jobs = ok; } }));
vi.mock("./hooks/useVoiceCoach", () => ({ useVoiceCoach: (ok: boolean) => { h.net.voice = ok; } }));
vi.mock("./hooks/useThemeAccent", () => ({ useThemeAccent: vi.fn() }));
vi.mock("./hooks/useLcuToasts", () => ({
  useLcuConnectToasts: vi.fn(),
  useChampionLockToast: vi.fn(),
}));
vi.mock("./hooks/useViewBreadcrumbs", () => ({ useViewBreadcrumb: vi.fn() }));
vi.mock("./hooks/useSentrySessionTags", () => ({ useSentrySessionTags: vi.fn() }));
vi.mock("./hooks/useTelemetryConsent", () => ({ useTelemetryConsent: (_t: boolean, _l: boolean, ok: boolean) => { h.net.telemetry = ok; } }));
vi.mock("./hooks/useLobbyScout", async (orig) => {
  const real = await orig<typeof import("./hooks/useLobbyScout")>();
  return { ...real, useLobbyScout: (...a: Parameters<typeof real.useLobbyScout>) => { h.net.lobby = !!a[0]; return real.useLobbyScout(...a); } };
});
vi.mock("./hooks/useSystemToasts", () => ({ useSystemToasts: vi.fn() }));
vi.mock("./hooks/useRoleDerivation", () => ({ useRoleDerivation: vi.fn() }));
vi.mock("./hooks/useSuggestions", () => ({ useSuggestions: () => h.suggestions }));
vi.mock("./hooks/useTeamMode", async (orig) => ({
  ...(await orig<typeof import("./hooks/useTeamMode")>()),
  useTeamMode: () => h.team,
}));
vi.mock("./hooks/useEnemyCounters", () => ({ useEnemyCounters: () => null }));
vi.mock("./hooks/useDraftPrediction", () => ({ useDraftPrediction: () => null }));
vi.mock("./hooks/useDraftLogger", () => ({ useDraftLogger: vi.fn() }));
vi.mock("./hooks/useLiveGame", () => ({ useLiveGame: () => h.live, clearLiveGameAfterMatch: vi.fn() }));

// Eager panels/banners
vi.mock("./components/DraftBoard", () => ({ DraftBoard: stub("DraftBoard") }));
// The Selección tab has its own tests; here it shows the manual board it gets.
vi.mock("./components/detail/SelectionTab", () => ({
  SelectionTab: (p: Record<string, unknown>) => {
    h.props.SelectionTab = p;
    return <div data-testid="SelectionTab">{p.manualBoard as React.ReactNode}</div>;
  },
}));
vi.mock("./components/detail/BuildTab", () => ({ BuildTab: stub("BuildTab") }));
vi.mock("./components/EnemyScoutPanel", () => ({ EnemyScoutPanel: stub("EnemyScoutPanel") }));
vi.mock("./components/BuildPanel", () => ({ BuildPanel: stub("BuildPanel") }));
vi.mock("./components/OwnMasteriesPanel", () => ({ OwnMasteriesPanel: stub("OwnMasteriesPanel") }));
vi.mock("./components/PhaseTimer", () => ({ PhaseTimer: stub("PhaseTimer") }));
vi.mock("./components/Toaster", () => ({ Toaster: stub("Toaster") }));
vi.mock("./components/LiveGamePanel", () => ({ LiveGamePanel: stub("LiveGamePanel") }));
vi.mock("./components/PatchNewBanner", () => ({ PatchNewBanner: stub("PatchNewBanner") }));
vi.mock("./components/UpdateBanner", () => ({ UpdateBanner: stub("UpdateBanner") }));
vi.mock("./components/OverlayCompatBanner", () => ({ OverlayCompatBanner: stub("OverlayCompatBanner") }));
vi.mock("./components/NetworkStatusBanner", () => ({ NetworkStatusBanner: stub("NetworkStatusBanner") }));
vi.mock("./components/FirstRunHealthBanner", () => ({ FirstRunHealthBanner: stub("FirstRunHealthBanner") }));
vi.mock("./components/TrackingStatusBar", () => ({ TrackingStatusBar: stub("TrackingStatusBar") }));
vi.mock("./components/ChangelogModal", () => ({ ChangelogModal: stub("ChangelogModal") }));
vi.mock("./components/AppFooter", () => ({ AppFooter: stub("AppFooter") }));
vi.mock("./components/ChampionPoolPanel", () => ({ ChampionPoolPanel: stub("ChampionPoolPanel") }));
vi.mock("./components/detail/LiveTab", () => ({ LiveTab: stub("LiveTab") }));
vi.mock("./components/PatchImpactPanel", () => ({ PatchImpactPanel: stub("PatchImpactPanel") }));
vi.mock("./components/PlaystylePanel", () => ({ PlaystylePanel: stub("PlaystylePanel") }));
// Palette stub exposes each command as a button so tests can run them.
vi.mock("./components/CommandPalette", () => ({
  CommandPalette: (p: { commands: { id: string; action: () => void }[]; onClose: () => void }) => (
    <div data-testid="CommandPalette">
      {p.commands.map((c) => (
        <button key={c.id} onClick={c.action}>
          cmd-{c.id}
        </button>
      ))}
    </div>
  ),
}));

// Lazy views
vi.mock("./components/SettingsView", () => ({ SettingsView: stub("SettingsView") }));
vi.mock("./components/ProfileView", () => ({ ProfileView: stub("ProfileView") }));
vi.mock("./components/CoachView", () => ({ CoachView: stub("CoachView") }));
vi.mock("./components/TrendsView", () => ({ TrendsView: stub("TrendsView") }));
vi.mock("./components/PreferencesView", () => ({ PreferencesView: stub("PreferencesView") }));
vi.mock("./components/OnboardingView", () => ({ OnboardingView: stub("OnboardingView") }));
vi.mock("./components/DiagnosticsView", () => ({ DiagnosticsView: stub("DiagnosticsView") }));
vi.mock("./components/AiChatView", () => ({ AiChatView: stub("AiChatView") }));
vi.mock("./components/DataPrivacyView", () => ({ DataPrivacyView: stub("DataPrivacyView") }));
vi.mock("./components/TierListView", () => ({ TierListView: stub("TierListView") }));
vi.mock("./components/ChampionGuideView", () => ({ ChampionGuideView: stub("ChampionGuideView") }));
vi.mock("./components/SummonerLookupView", () => ({ SummonerLookupView: stub("SummonerLookupView") }));
vi.mock("./components/ProPlayersView", () => ({ ProPlayersView: stub("ProPlayersView") }));
vi.mock("./components/LessonPlanView", () => ({ LessonPlanView: stub("LessonPlanView") }));
vi.mock("./components/LiveGameView", () => ({ LiveGameView: stub("LiveGameView") }));
vi.mock("./components/AboutModal", () => ({ AboutModal: stub("AboutModal") }));
vi.mock("./components/ShortcutsHelp", () => ({ ShortcutsHelp: stub("ShortcutsHelp") }));

import { ACCOUNT_CHANGED_EVENT } from "./services/accountResolve";
import App from "./App";
import { useDraftStore } from "./state/draftStore";
import { usePrefsStore, DEFAULT_PREFS, type Preferences } from "./state/prefsStore";
import { TERMS_VERSION } from "./config";

const DB = {
  patch: "16.21.1",
  metaSourceUsed: "dpm",
  champions: { Jarvan: { key: "Jarvan", name: "Jarvan IV" } },
};

const ACCEPTED: Partial<Preferences> = {
  termsAcceptedAt: 1_700_000_000_000,
  termsAcceptedVersion: TERMS_VERSION,
  onboardingDone: true,
  // These suites cover the full panel layout; the simple view has its own.
  simpleView: false,
};

const draftInitial = useDraftStore.getState();
let storage: Map<string, string>;

/** Seed persisted prefs (read by the real prefsStore.load on mount). */
function seedPrefs(p: Partial<Preferences>) {
  storage.set("lol-draft-prefs", JSON.stringify(p));
}

/** Render App and wait for the real prefs load → TermsGate to settle. */
async function renderApp() {
  const utils = render(<App />);
  await waitFor(() => expect(usePrefsStore.getState().loaded).toBe(true));
  return utils;
}

beforeEach(() => {
  storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  });
  h.props = {};
  h.boot.db = DB;
  h.boot.error = null;
  h.boot.usingStaleCache = false;
  h.lcu.status = { connected: false, reason: null };
  h.lcu.session = null;
  h.aiGate = "open";
  h.adviceGate = null;
  h.gamePhase.phase = null;
  h.gamePhase.gameId = undefined;
  h.live = { inGame: false, snapshot: null, reason: "not-running" };
  h.liveRosterKeys.mockReturnValue({ allyKeys: [], enemyKeys: [] });
  useDraftStore.setState(draftInitial, true);
  usePrefsStore.setState({ prefs: DEFAULT_PREFS, loaded: false });
  seedPrefs(ACCEPTED);
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("App — damaged data", () => {
  const notice = () => screen.queryByRole("alert", { name: /Tus datos estaban dañados/ });
  const asked = (cmd: string) => h.invoke.mock.calls.filter((c) => c[0] === cmd).length;
  function rust(pending: boolean) {
    h.invoke.mockImplementation(async (cmd: string) =>
      cmd === "db_recovery_status"
        ? { pending, damaged: [{ path: "C:\\d\\corrupt-1.db", foundSecs: 1_700_000_000, sizeBytes: 10 }] }
        : undefined
    );
  }
  afterEach(() => h.invoke.mockImplementation(async () => undefined));

  it("the notice waits for the terms, however long they take, and stays until it is closed", async () => {
    rust(true);
    seedPrefs({ onboardingDone: true });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await renderApp();
    expect(await screen.findByText("Aviso legal y privacidad")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
    // Nothing accepted on its own, and the notice not used up behind the terms.
    expect(screen.getByText("Aviso legal y privacidad")).toBeInTheDocument();
    expect(notice()).toBeNull();
    expect(asked("db_recovery_dismiss")).toBe(0);

    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    fireEvent.click(screen.getByRole("button", { name: "Acepto y empezar" }));
    await waitFor(() => expect(notice()).toBeInTheDocument());
    await act(() => vi.advanceTimersByTimeAsync(30 * 60_000));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(notice()).toBeInTheDocument();
    expect(asked("db_recovery_dismiss")).toBe(0);

    // Looking at the options doesn't close it either.
    fireEvent.click(screen.getByRole("button", { name: "Ver qué puedo recuperar" }));
    expect(await screen.findByTestId("DataPrivacyView")).toBeInTheDocument();
    expect(h.props.DataPrivacyView.atRecovery).toBe(true);
    fireEvent.click(screen.getByText("close-DataPrivacyView"));
    await waitFor(() => expect(notice()).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Cerrar aviso" }));
    expect(notice()).toBeNull();
    expect(asked("db_recovery_dismiss")).toBe(1);
    expect(asked("db_restore_from")).toBe(0);
  });

  it("no notice when there is nothing to tell, or it was already closed", async () => {
    rust(false);
    await renderApp();
    await waitFor(() => expect(asked("db_recovery_status")).toBe(1));
    await act(async () => {});
    expect(notice()).toBeNull();
  });

  it("Preferences lead to the copies", async () => {
    await renderApp();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.click(await screen.findByText("cmd-prefs"));
    await screen.findByTestId("PreferencesView");
    act(() => (h.props.PreferencesView.onOpenRecovery as () => void)());
    expect(await screen.findByTestId("DataPrivacyView")).toBeInTheDocument();
    expect(h.props.DataPrivacyView.atRecovery).toBe(true);
    expect(screen.queryByTestId("PreferencesView")).not.toBeInTheDocument();
  });
});

describe("App — boot states and gates", () => {
  it("shows the DB-load error screen; Reintentar retries and Diagnóstico also opens diagnostics", async () => {
    h.boot.error = "fetch failed: 503";
    await renderApp();

    expect(screen.getByText("No pude cargar los datos")).toBeInTheDocument();
    expect(screen.getByText("fetch failed: 503")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(h.boot.retry).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Diagnóstico" }));
    expect(h.boot.retry).toHaveBeenCalledTimes(2);
    expect(await screen.findByTestId("DiagnosticsView")).toBeInTheDocument();
    fireEvent.click(screen.getByText("close-DiagnosticsView"));
    expect(screen.queryByTestId("DiagnosticsView")).not.toBeInTheDocument();
  });

  it("renders the loading skeleton (not the header) while the champion DB is null", async () => {
    h.boot.db = null;
    await renderApp();
    expect(await screen.findByText("Cargando el draft…")).toBeInTheDocument();
    expect(screen.queryByText("Esperando cliente")).not.toBeInTheDocument();
  });

  it("holds the app behind TermsGate until terms are accepted", async () => {
    seedPrefs({ onboardingDone: true });
    await renderApp();
    expect(await screen.findByText("Aviso legal y privacidad")).toBeInTheDocument();
    expect(screen.queryByTestId("DraftBoard")).not.toBeInTheDocument();
  });

  it.each([
    ["never accepted", {}],
    ["an older notice accepted", { termsAcceptedAt: 1, termsAcceptedVersion: TERMS_VERSION - 1 }],
  ])("client open and in champ select, %s: nothing that uses the internet starts until the yes", async (_n, p) => {
    seedPrefs({ onboardingDone: true, ...p });
    h.lcu.status = { connected: true, reason: null };
    h.lcu.session = { myTeam: [], theirTeam: [], actions: [], bans: {}, localPlayerCellId: 0, timer: {} };
    await renderApp();
    const parts = ["boot", "health", "account", "jobs", "voice", "telemetry", "lobby"];
    expect(h.net).toEqual(Object.fromEntries(parts.map((k) => [k, false])));
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    fireEvent.click(screen.getByRole("button", { name: /^Acepto/ }));
    await waitFor(() => expect(h.net).toEqual(Object.fromEntries(parts.map((k) => [k, true]))));
  });

  it("loads prefs, then syncs the locale", async () => {
    seedPrefs({ ...ACCEPTED, uiLocale: "en" });
    await renderApp();
    // Gated on `loaded`: only the persisted locale is ever applied, never the default.
    await waitFor(() => expect(h.setUiLocale).toHaveBeenCalledWith("en"));
    expect(h.setUiLocale).not.toHaveBeenCalledWith("es");
  });

  it("relabels the tray menu via Tauri once prefs load", async () => {
    // setup.ts defines __TAURI_INTERNALS__ on globalThis, so the `in window` guard passes.
    await renderApp();
    await waitFor(() =>
      expect(h.invoke).toHaveBeenCalledWith("set_tray_labels", {
        show: "Mostrar",
        hide: "Ocultar",
        quit: "Salir",
      })
    );
  });

  it("shows OnboardingView until it is closed, persisting onboardingDone", async () => {
    seedPrefs({ ...ACCEPTED, onboardingDone: false });
    await renderApp();
    fireEvent.click(await screen.findByText("close-OnboardingView"));
    await waitFor(() =>
      expect(screen.queryByTestId("OnboardingView")).not.toBeInTheDocument()
    );
    expect(usePrefsStore.getState().prefs.onboardingDone).toBe(true);
    expect(JSON.parse(storage.get("lol-draft-prefs")!).onboardingDone).toBe(true);
  });
});

describe("App — header", () => {
  it("offline: starts at home and lets the user open and leave a manual draft", async () => {
    await renderApp();
    expect(screen.getByText("Esperando cliente")).toBeInTheDocument();
    expect(screen.getByText("Parche 26.21")).toBeInTheDocument();
    expect(screen.getByTestId("SimpleHomeView")).toBeInTheDocument();
    expect(screen.queryByTestId("SelectionTab")).not.toBeInTheDocument();
    act(() => (h.props.SimpleHomeView.onShowDetails as () => void)());
    expect(screen.getByTestId("DraftBoard")).toBeInTheDocument();
    expect(h.props.DraftBoard.lcuConnected).toBe(false);
    act(() => useDraftStore.getState().setPick("enemy", 0, "Ahri"));
    fireEvent.click(screen.getByRole("button", { name: "Inicio" }));
    expect(screen.getByTestId("SimpleHomeView")).toBeInTheDocument();
    act(() => (h.props.SimpleHomeView.onShowDetails as () => void)());
    expect(h.props.SelectionTab.enemyKeys).toEqual(["Ahri"]);
    expect(screen.queryByTestId("TrackingStatusBar")).not.toBeInTheDocument();
    expect(screen.queryByText("Caché")).not.toBeInTheDocument();
    expect(screen.queryByText("Datos básicos")).not.toBeInTheDocument();
  });

  it("connected with an empty (anonymized) roster hides the draft board and shows the tracking bar", async () => {
    h.gamePhase.phase = "ChampSelect";
    h.lcu.status = { connected: true, reason: null };
    await renderApp();
    expect(screen.getByText("Conectado")).toBeInTheDocument();
    expect(screen.getByTestId("SelectionTab")).toBeInTheDocument();
    expect(screen.queryByTestId("DraftBoard")).not.toBeInTheDocument();
    expect(screen.getByTestId("TrackingStatusBar")).toBeInTheDocument();
  });

  it("shows a real lobby before the phase poll and returns home when the roster clears", async () => {
    h.lcu.session = { myTeam: [{ cellId: 0, championId: 0 }], theirTeam: [] };
    const { rerender } = await renderApp();
    expect(screen.getByTestId("SelectionTab")).toBeInTheDocument();
    h.lcu.session = { myTeam: [], theirTeam: [] };
    rerender(<App />);
    expect(screen.getByTestId("SimpleHomeView")).toBeInTheDocument();
    act(() => (h.props.SimpleHomeView.onShowDetails as () => void)());
    expect(h.props.SelectionTab.session).toBeNull();
    expect(screen.getByTestId("DraftBoard")).toBeInTheDocument();
  });

  it("connected with roster data keeps the draft board", async () => {
    h.lcu.status = { connected: true, reason: null };
    useDraftStore.getState().setPick("enemy", 0, "Ahri");
    await renderApp();
    expect(screen.getByTestId("DraftBoard")).toBeInTheDocument();
    expect(h.props.SelectionTab.enemyKeys).toEqual(["Ahri"]);
  });

  it("flags stale cache and static-fallback meta data", async () => {
    h.boot.usingStaleCache = true;
    h.boot.db = { ...DB, metaSourceUsed: "static" };
    await renderApp();
    expect(screen.getByText("Caché")).toBeInTheDocument();
    expect(screen.getByText("Datos básicos")).toBeInTheDocument();
  });

  it("role select writes myRole and reloads personal stats for that position", async () => {
    await renderApp();
    expect(h.personalStats).toHaveBeenLastCalledWith(undefined);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "MIDDLE" } });
    expect(useDraftStore.getState().myRole).toBe("MIDDLE");
    await waitFor(() =>
      expect(h.personalStats).toHaveBeenLastCalledWith({ position: "MIDDLE" })
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "" } });
    expect(useDraftStore.getState().myRole).toBeNull();
  });

  it("language toggle switches uiLocale and pushes it to i18n", async () => {
    await renderApp();
    const group = screen.getByRole("group", { name: "Idioma de la interfaz" });
    const es = group.querySelectorAll("button")[0];
    const en = group.querySelectorAll("button")[1];
    expect(es).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(en);
    await waitFor(() => expect(en).toHaveAttribute("aria-pressed", "true"));
    expect(usePrefsStore.getState().prefs.uiLocale).toBe("en");
    await waitFor(() => expect(h.setUiLocale).toHaveBeenLastCalledWith("en"));
  });

  it.each([
    ["Coach · Chat", "AiChatView"],
    ["Tendencias", "TrendsView"],
    ["Plan 7 días", "LessonPlanView"],
  ])("%s starts afresh when the player switches account", async (label, view) => {
    await renderApp();
    if (view !== "AiChatView") fireEvent.click(screen.getByRole("button", { name: "Más opciones de perfil" }));
    fireEvent.click(screen.getByRole("button", { name: label }));
    const before = await screen.findByTestId(view);
    act(() => void window.dispatchEvent(new CustomEvent("draftboard:account-changed")));
    expect(screen.getByTestId(view)).not.toBe(before);
  });

  it.each([
    ["Coach · Chat", "AiChatView"],
    ["Tier List", "TierListView"],
    ["Buscar jugador", "SummonerLookupView"],
    ["Marcador en vivo", "LiveGameView"],
    ["Repaso", "CoachView"],
    ["Tendencias", "TrendsView"],
    ["Perfil", "ProfileView"],
    ["Plan 7 días", "LessonPlanView"],
  ])("top navigation entry %s opens and closes %s", async (label, view) => {
    if (view === "LiveGameView") h.gamePhase.phase = "InProgress";
    await renderApp();
    if (["Tendencias", "Plan 7 días"].includes(label)) {
      fireEvent.click(screen.getByRole("button", { name: "Más opciones de perfil" }));
    }
    fireEvent.click(screen.getByRole("button", { name: label }));
    expect(await screen.findByTestId(view)).toBeInTheDocument();
    fireEvent.click(screen.getByText(`close-${view}`));
    expect(screen.queryByTestId(view)).not.toBeInTheDocument();
  });

  it("keeps the profile link separate from its menu and returns focus on Escape", async () => {
    await renderApp();
    const arrow = screen.getByRole("button", { name: "Más opciones de perfil" });
    fireEvent.click(screen.getByRole("button", { name: "Perfil" }));
    expect(await screen.findByTestId("ProfileView")).toBeVisible();
    expect(arrow).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(arrow);
    const champions = screen.getByRole("button", { name: "Mis campeones" });
    expect(screen.queryByRole("button", { name: "Marcador en vivo" })).toBeNull();
    champions.focus();
    fireEvent.keyDown(champions, { key: "Escape" });
    expect(arrow).toHaveFocus();
    expect(champions).not.toBeInTheDocument();
    expect(screen.getByTestId("ProfileView")).toBeVisible();
  });

  it("players (not DEV) get no Riot config place", async () => {
    vi.stubEnv("DEV", false);
    try {
      await renderApp();
      fireEvent.click(screen.getByRole("button", { name: "Configuración" }));
      expect(screen.getByRole("button", { name: "Preferencias" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Diagnóstico" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Configuración Riot" })).not.toBeInTheDocument();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("Configuración opens its places in the top navigation; each one opens its page", async () => {
    await renderApp();
    expect(screen.queryByRole("button", { name: "Preferencias" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Configuración" }));
    expect(screen.getByRole("button", { name: "Configuración" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByTestId("PreferencesView")).not.toBeInTheDocument();
    for (const [label, view] of [
      ["Preferencias", "PreferencesView"],
      ["Configuración Riot", "SettingsView"], // DEV only; tests run as DEV
      ["Diagnóstico", "DiagnosticsView"],
    ]) {
      fireEvent.click(screen.getByRole("button", { name: label }));
      expect(await screen.findByTestId(view)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Configuración" }));
      expect(screen.getByRole("button", { name: label })).toHaveAttribute("aria-current", "page");
      fireEvent.click(screen.getByText(`close-${view}`));
      expect(screen.queryByTestId(view)).not.toBeInTheDocument();
    }
  });

  it("the top navigation keeps one page open at a time and marks it as current", async () => {
    await renderApp();
    expect(screen.getByRole("button", { name: "Inicio" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("button", { name: "Tier List" }));
    expect(await screen.findByTestId("TierListView")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tier List" })).toHaveAttribute("aria-current", "page");
    // The game history lives in Perfil: no Historial entry any more.
    expect(screen.queryByRole("button", { name: "Historial" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Perfil" }));
    expect(await screen.findByTestId("ProfileView")).toBeInTheDocument();
    expect(screen.queryByTestId("TierListView")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Perfil" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("button", { name: "Inicio" }));
    expect(screen.queryByTestId("ProfileView")).not.toBeInTheDocument();
  });

  it("picking a champion in the tier list closes it and opens that champion's guide", async () => {
    await renderApp();
    fireEvent.click(screen.getByRole("button", { name: "Tier List" }));
    await screen.findByTestId("TierListView");
    act(() => {
      (h.props.TierListView.onSelectChampion as (k: string) => void)("Jarvan");
    });
    // Guide chunk loads first (shared Suspense boundary keeps the tier list
    // mounted-but-hidden until then).
    expect(await screen.findByTestId("ChampionGuideView")).toBeInTheDocument();
    expect(screen.queryByTestId("TierListView")).not.toBeInTheDocument();
    expect(h.props.ChampionGuideView.championKey).toBe("Jarvan");
    // onDbUpdate is wired straight to the boot hook's setter.
    expect(h.props.TierListView.onDbUpdate).toBe(h.boot.setDb);
    fireEvent.click(screen.getByText("close-ChampionGuideView"));
    expect(screen.queryByTestId("ChampionGuideView")).not.toBeInTheDocument();
  });

  it("opens the champion guide from the window event channel", async () => {
    await renderApp();
    act(() => {
      window.dispatchEvent(
        new CustomEvent("draft:show-champion-guide", { detail: { championKey: "Ahri" } })
      );
    });
    expect(await screen.findByTestId("ChampionGuideView")).toBeInTheDocument();
    expect(h.props.ChampionGuideView.championKey).toBe("Ahri");
  });

  it("footer opens the forced changelog for the running build and diagnostics", async () => {
    await renderApp();
    // Only the auto-mounted changelog (no forceVersion) exists initially.
    expect(h.props.ChangelogModal.forceVersion).toBeUndefined();
    act(() => {
      (h.props.AppFooter.onShowChangelog as () => void)();
    });
    expect(screen.getAllByTestId("ChangelogModal")).toHaveLength(2);
    expect(screen.getByText("close-ChangelogModal")).toBeInTheDocument();
    fireEvent.click(screen.getByText("close-ChangelogModal"));
    expect(screen.getAllByTestId("ChangelogModal")).toHaveLength(1);

    act(() => {
      (h.props.AppFooter.onShowDiagnostics as () => void)();
    });
    expect(await screen.findByTestId("DiagnosticsView")).toBeInTheDocument();
  });
});

describe("App — keyboard shortcuts and palette", () => {
  it("Ctrl+K opens the palette, Esc closes it, and palette commands open views", async () => {
    await renderApp();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.getByTestId("CommandPalette")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("CommandPalette")).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.click(screen.getByText("cmd-privacy"));
    expect(await screen.findByTestId("DataPrivacyView")).toBeInTheDocument();
    fireEvent.click(screen.getByText("cmd-pro"));
    expect(await screen.findByTestId("ProPlayersView")).toBeInTheDocument();
    fireEvent.click(screen.getByText("cmd-about"));
    expect(await screen.findByTestId("AboutModal")).toBeInTheDocument();
    fireEvent.click(screen.getByText("close-AboutModal"));
    expect(screen.queryByTestId("AboutModal")).not.toBeInTheDocument();
  });

  it("Ctrl+/ opens the shortcuts help", async () => {
    await renderApp();
    fireEvent.keyDown(window, { key: "/", ctrlKey: true });
    expect(await screen.findByTestId("ShortcutsHelp")).toBeInTheDocument();
    fireEvent.click(screen.getByText("close-ShortcutsHelp"));
    expect(screen.queryByTestId("ShortcutsHelp")).not.toBeInTheDocument();
  });

  it("number keys pick a role and R resets the draft board", async () => {
    useDraftStore.getState().setPick("ally", 0, "Garen");
    await renderApp();
    fireEvent.keyDown(window, { key: "2" });
    expect(useDraftStore.getState().myRole).toBe("JUNGLE");
    expect(screen.getByRole("combobox")).toHaveValue("JUNGLE");

    fireEvent.keyDown(window, { key: "r" });
    expect(useDraftStore.getState().ally[0].championKey).toBeNull();
  });
});

describe("App — center tabs", () => {
  beforeEach(() => { h.gamePhase.phase = "ChampSelect"; });
  const tab = (name: string) => screen.getByRole("button", { name });

  it("defaults to Selección with the picks panels", async () => {
    await renderApp();
    expect(tab("Selección")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("SelectionTab")).toBeInTheDocument();
    expect(h.props.SelectionTab.noLaneMode).toBe(false);
    expect(screen.queryByTestId("BuildTab")).not.toBeInTheDocument();
  });

  it("auto-jumps to Build on lock and renders the build for the locked champion", async () => {
    useDraftStore.getState().setMyRole("JUNGLE");
    await renderApp();
    act(() => useDraftStore.getState().setLocalSelection(1, null, "Jarvan"));

    expect(tab("Build")).toHaveAttribute("aria-pressed", "true");
    expect(h.props.BuildTab.championKey).toBe("Jarvan");
    expect(h.props.BuildTab.role).toBe("JUNGLE");

    // Manual tab click wins after the auto-jump.
    fireEvent.click(tab("Selección"));
    expect(tab("Selección")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("BuildTab")).not.toBeInTheDocument();
  });

  it("Build tab without a role shows the empty hint; losing the champion falls back to Selección", async () => {
    await renderApp();
    act(() => useDraftStore.getState().setLocalSelection(1, "Jarvan", null));
    fireEvent.click(tab("Build"));
    expect(
      screen.getByText("Bloquea tu campeón para ver build, runas y consejos.")
    ).toBeInTheDocument();

    act(() => useDraftStore.getState().setLocalSelection(1, null, null));
    await waitFor(() => expect(tab("Selección")).toHaveAttribute("aria-pressed", "true"));
  });

  // 13/12: with no champion the click bounced straight back to Selección,
  // so the Build button looked broken.
  it("a click on Build with no champion opens it with the hint", async () => {
    await renderApp();
    fireEvent.click(tab("Build"));
    expect(tab("Build")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Bloquea tu campeón para ver build, runas y consejos.")).toBeInTheDocument();
  });
});

describe("App — in-game wiring", () => {
  it.each(["phase", "session"])("opens the post-game coach, then reveals the new draft on the first %s signal", async (signal) => {
    h.gamePhase.phase = "InProgress";
    h.gamePhase.gameId = 2;
    const { rerender } = await renderApp();
    h.gamePhase.gameId = undefined;
    h.speak.mockClear();
    vi.useFakeTimers();
    h.gamePhase.phase = "EndOfGame";
    rerender(<App />);
    h.gamePhase.phase = "Lobby";
    rerender(<App />);
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(screen.getByTestId("CoachView")).toBeVisible();
    expect(h.props.CoachView.reviewGameId).toBe(2);
    expect(h.speak).not.toHaveBeenCalled();
    if (signal === "phase") h.gamePhase.phase = "ChampSelect";
    else h.lcu.session = { gameId: 2, myTeam: [{ cellId: 0, championId: 0 }], theirTeam: [] };
    rerender(<App />);
    expect(screen.queryByTestId("CoachView")).not.toBeInTheDocument();
    expect(screen.getByTestId("SelectionTab")).toBeVisible();
    for (const name of ["Selección", "Build", "En partida"]) {
      expect(screen.getByRole("button", { name })).toHaveAttribute("aria-pressed", String(name === "Selección"));
    }
    await act(async () => { window.dispatchEvent(new Event("draftboard:matches-synced")); });
    expect(screen.queryByTestId("CoachView")).toBeNull();
    expect(screen.getByTestId("SelectionTab")).toBeVisible();
  });

  it.each(["Reconnect", null, "TerminatedInError"])("does not take %s for the end of the game", async (phase) => {
    h.gamePhase.phase = "InProgress";
    h.gamePhase.gameId = 2;
    const { rerender } = await renderApp();
    h.speak.mockClear();
    vi.useFakeTimers();
    h.gamePhase.phase = phase;
    rerender(<App />);
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(screen.queryByTestId("CoachView")).toBeNull();
    expect(h.syncPersonalData).not.toHaveBeenCalled();
    h.gamePhase.phase = "InProgress";
    rerender(<App />);
    expect(h.speak).not.toHaveBeenCalled();
    h.gamePhase.phase = "EndOfGame";
    rerender(<App />);
    h.gamePhase.phase = "Lobby";
    rerender(<App />);
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(h.props.CoachView.reviewGameId).toBe(2);
  });

  it("changing account drops the review that was about to open", async () => {
    h.gamePhase.phase = "InProgress";
    h.gamePhase.gameId = 2;
    const { rerender } = await renderApp();
    vi.useFakeTimers();
    h.gamePhase.phase = "Lobby";
    rerender(<App />);
    await act(() => vi.advanceTimersByTimeAsync(3000));
    act(() => void window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT)));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.queryByTestId("CoachView")).toBeNull();
  });

  it("does not reopen Coach when the last match sync resolves during the new draft", async () => {
    let finish!: () => void;
    h.syncPersonalData.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    h.gamePhase.phase = "InProgress";
    const { rerender } = await renderApp();
    vi.useFakeTimers();
    h.gamePhase.phase = "Lobby";
    rerender(<App />);
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(h.syncPersonalData).toHaveBeenCalledOnce();
    h.gamePhase.phase = "ChampSelect";
    rerender(<App />);
    await act(async () => finish());
    expect(screen.queryByTestId("CoachView")).not.toBeInTheDocument();
    expect(screen.getByTestId("SelectionTab")).toBeVisible();
  });

  it.each(["PreEndOfGame", "Lobby"])("discards paused live data on InProgress → %s", async (phase) => {
    const { clearLiveGameAfterMatch } = await import("./hooks/useLiveGame");
    h.gamePhase.phase = "InProgress";
    const { rerender } = await renderApp();
    expect(clearLiveGameAfterMatch).not.toHaveBeenCalled();
    h.gamePhase.phase = phase;
    rerender(<App />);
    expect(clearLiveGameAfterMatch).toHaveBeenCalledTimes(1);
  });

  it("returns home after an actual game even if the manual board was open before it", async () => {
    h.lcu.status = { connected: true, reason: null };
    const { rerender } = await renderApp();
    act(() => (h.props.SimpleHomeView.onShowDetails as () => void)());
    expect(screen.getByTestId("DraftBoard")).toBeInTheDocument();
    h.gamePhase.phase = "InProgress";
    rerender(<App />);
    expect(screen.getByTestId("LiveTab")).toBeInTheDocument();
    h.gamePhase.phase = "EndOfGame";
    rerender(<App />);
    expect(screen.getByTestId("SimpleHomeView")).toBeInTheDocument();
    expect(screen.queryByTestId("SelectionTab")).not.toBeInTheDocument();
  });

  it("adopts the Live Client champion, role and roster while in game", async () => {
    const me = { championName: "JarvanIV", position: "JUNGLE" };
    h.findMyPlayer.mockReturnValue(me);
    h.liveChampionKey.mockReturnValue("Jarvan");
    h.liveRosterKeys.mockReturnValue({ allyKeys: ["Jarvan", "Lux"], enemyKeys: ["Zed"] });
    h.live = {
      inGame: true,
      snapshot: { activePlayer: { summonerName: "me" }, allPlayers: [me] },
      reason: "in-game",
    };
    h.gamePhase.phase = "InProgress";
    await renderApp();

    expect(screen.getByTestId("LiveTab")).toBeInTheDocument();
    expect(screen.getByTestId("TrackingStatusBar")).toBeInTheDocument();
    await waitFor(() => expect(useDraftStore.getState().myRole).toBe("JUNGLE"));
    // In game the "En partida" tab opens on its own; the draft panels are one click away.
    expect(screen.getByRole("button", { name: "En partida" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Selección" }));
    expect(h.props.SelectionTab.myChampionKey).toBe("Jarvan");
    expect(h.props.SelectionTab.allyKeys).toEqual(["Jarvan", "Lux"]);
    expect(h.props.SelectionTab.enemyKeys).toEqual(["Zed"]);
  });

  it("ARAM in-game (champ-select gameMode already cleared, no role): Build tab still shows the build with the primary role, no ban panel", async () => {
    h.boot.db = {
      ...DB,
      champions: { Jarvan: { key: "Jarvan", id: "JarvanIV", name: "Jarvan IV" } },
    };
    const me = { championName: "JarvanIV", position: "" };
    h.findMyPlayer.mockReturnValue(me);
    h.liveChampionKey.mockReturnValue("Jarvan");
    h.live = {
      inGame: true,
      snapshot: {
        activePlayer: { summonerName: "me" },
        allPlayers: [me],
        gameData: { gameMode: "ARAM", mapNumber: 12 },
      },
      reason: "in-game",
    };
    await renderApp();
    expect(useDraftStore.getState().gameMode).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Selección" }));
    expect(h.props.SelectionTab.noLaneMode).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Build" }));
    expect(h.props.BuildTab.championKey).toBe("Jarvan");
    expect(h.props.BuildTab.role).toBe("JUNGLE");
  });

  it("ignores the live snapshot when the local player can't be found", async () => {
    h.findMyPlayer.mockReturnValue(null);
    h.live = { inGame: true, snapshot: { activePlayer: {}, allPlayers: [] }, reason: "in-game" };
    await renderApp();
    expect(h.props.SelectionTab.myChampionKey).toBeNull();
    expect(useDraftStore.getState().myRole).toBeNull();
  });
});

describe("App — Riot proxy URL validation", () => {
  it.each([
    ["https://proxy.example.com/", "https://proxy.example.com"],
    ["http://insecure.example.com", null],
    ["not a url", null],
    ["", null],
  ])("pref %j → client proxy %j", async (url, expected) => {
    seedPrefs({ ...ACCEPTED, riotProxyUrl: url });
    await renderApp();
    await waitFor(() => expect(h.setRiotProxyUrl).toHaveBeenLastCalledWith(expected));
  });
});

vi.mock("./components/SimpleDraftView", () => ({ SimpleDraftView: stub("SimpleDraftView") }));
vi.mock("./components/SimpleLiveView", () => ({ SimpleLiveView: stub("SimpleLiveView") }));
vi.mock("./components/SimpleHomeView", () => ({ SimpleHomeView: stub("SimpleHomeView") }));

describe("App — simple view (default)", () => {
  beforeEach(() => seedPrefs({ ...ACCEPTED, simpleView: true }));

  it("with no draft and no game, the home screen shows and opens the review and the chat", async () => {
    await renderApp();
    expect(screen.getByTestId("SimpleHomeView")).toBeInTheDocument();
    expect(screen.queryByTestId("SimpleDraftView")).not.toBeInTheDocument();
    expect(screen.queryByTestId("DraftBoard")).not.toBeInTheDocument();
    const solo = { matchId: "EUW1_42" };
    act(() => (h.props.SimpleHomeView.onOpenReview as (m: typeof solo) => void)(solo));
    expect(await screen.findByTestId("CoachView")).toBeInTheDocument();
    expect(h.props.CoachView.initialMatch).toBe(solo);
    act(() => (h.props.CoachView.onClose as () => void)());
    act(() => (h.props.SimpleHomeView.onOpenChat as (m: typeof solo) => void)(solo));
    expect(await screen.findByTestId("AiChatView")).toBeInTheDocument();
    expect(h.props.AiChatView.focusMatch).toBe(solo);
  });

  it("turns the chat off during a game and while nobody can tell", async () => {
    const { rerender } = await renderApp();
    act(() => (h.props.SimpleHomeView.onOpenChat as (open: boolean) => void)(true));
    await screen.findByTestId("AiChatView");
    // Which phase means what is in services/aiInGame.test.ts.
    for (const [gate, off, unsure] of [["open", false, false], ["game", true, false], ["unknown", true, true], ["open", false, false]]) {
      h.aiGate = gate as string;
      rerender(<App />);
      expect([gate, h.props.AiChatView.off, h.props.AiChatView.unsure]).toEqual([gate, off, unsure]);
    }
  });

  it.each([true, false])("champion advice goes away with a game or a doubt, and comes back (simple view: %s)", async (simpleView) => {
    seedPrefs({ ...ACCEPTED, simpleView });
    h.gamePhase.phase = "ChampSelect";
    const { rerender } = await renderApp();
    const names = simpleView ? ["SimpleDraftView", "EnemyScoutPanel"] : ["SelectionTab"];
    const shown = () => names.map((n) => !!screen.queryByTestId(n));
    expect(shown()).toEqual(names.map(() => true));
    for (const [gate, why] of [["game", /consejos están apagados/], ["unknown", /consejos esperan/]] as const) {
      h.aiGate = gate;
      rerender(<App />);
      expect([gate, ...shown()]).toEqual([gate, ...names.map(() => false)]);
      expect(screen.getByRole("status")).toHaveTextContent(why);
      h.aiGate = "open";
      rerender(<App />);
      expect(shown()).toEqual(names.map(() => true));
    }
  });

  it("right after a game the champion advice is back while the AI chat still waits", async () => {
    const { rerender } = await renderApp();
    act(() => (h.props.SimpleHomeView.onOpenChat as (open: boolean) => void)(true));
    await screen.findByTestId("AiChatView");
    h.gamePhase.phase = "ChampSelect";
    h.aiGate = "unknown";
    rerender(<App />);
    expect(screen.getByTestId("advice-off")).toBeInTheDocument();
    h.adviceGate = "open";
    rerender(<App />);
    expect(screen.queryByTestId("advice-off")).toBeNull();
    expect(h.props.AiChatView.off).toBe(true);
  });

  it("looks for a game again when the player switches account", async () => {
    await renderApp();
    const before = h.account;
    act(() => void window.dispatchEvent(new CustomEvent("draftboard:account-changed")));
    expect(h.account).toBe(before + 1);
  });

  it("leaves the demo without an extra click on champion select", async () => {
    const { rerender } = await renderApp();
    fireEvent.click(screen.getByRole("button", { name: "Equipo" }));
    expect(screen.getByTestId("vestuario")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Scout" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Pizarra" })).toBeVisible();
    h.gamePhase.phase = "ChampSelect";
    rerender(<App />);
    expect(screen.queryByTestId("vestuario")).not.toBeInTheDocument();
    expect(screen.getByTestId("SimpleDraftView")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Equipo" })).toBeDisabled();
    h.gamePhase.phase = "None";
    rerender(<App />);
    expect(screen.getByTestId("SimpleHomeView")).toBeInTheDocument();
  });

  it("manual draft opens the full layout from home", async () => {
    await renderApp();
    act(() => (h.props.SimpleHomeView.onShowDetails as () => void)());
    expect(screen.getByTestId("DraftBoard")).toBeInTheDocument();
    expect(screen.queryByTestId("SimpleHomeView")).not.toBeInTheDocument();
  });

  it("shows the three-step screen with the top navigation instead of the panels", async () => {
    h.gamePhase.phase = "ChampSelect";
    await renderApp();
    expect(screen.getByTestId("SimpleDraftView")).toBeInTheDocument();
    expect(screen.queryByTestId("DraftBoard")).not.toBeInTheDocument();
    for (const name of ["Inicio", "Marcador en vivo", "Coach · Chat", "Buscar jugador", "Configuración", "Selección", "Build", "En partida"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("button", { name: "Build" }));
    expect(screen.getByRole("button", { name: "Build" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Selección" }));
    expect(await screen.findByTestId("SelectionTab")).toBeVisible();
  });

  // Rafael 24/11: the rival scout's voice only played behind "more details".
  it("keeps the rival scout running (voice and toasts) in the simple draft, with its cards hidden", async () => {
    h.gamePhase.phase = "ChampSelect";
    await renderApp();
    const scout = screen.getByTestId("EnemyScoutPanel");
    expect(scout.closest("[hidden]")).not.toBeNull();
    expect(screen.getByTestId("SimpleDraftView")).toBeInTheDocument();
  });

  // Rafael 24/11: five friends in the lobby (Flex, Clash, normal draft) get team mode.
  describe("team mode", () => {
    const sug = (key: string, ...archetypes: string[]) => ({ champion: { key, archetypes } });
    beforeEach(() => {
      h.gamePhase.phase = "ChampSelect";
      h.suggestions = [sug("poke", "poke"), sug("tank", "engage"), sug("mage", "burst")];
    });
    afterEach(() => {
      h.suggestions = [];
      h.team = { active: false, suggested: null };
    });

    // Rafael 30/11: nobody chooses the style; the app reads it.
    it("five together: the style card shows, with no buttons, and the picks that fit come first", async () => {
      h.team = { active: true, suggested: "engage" };
      await renderApp();
      // The draft screen places the card under its moment bar.
      render(<>{h.props.SimpleDraftView.teamCard as import("react").ReactNode}</>);
      const card = screen.getByTestId("team-style-card");
      expect(card.querySelector("button")).toBeNull();
      const keys = () => (h.props.SimpleDraftView.suggestions as Array<{ champion: { key: string } }>).map((s) => s.champion.key);
      expect(keys()).toEqual(["tank", "poke", "mage"]);
      expect(h.props.SimpleDraftView.teamStyle).toBe("engage");
    });

    it("solo or duo: no card and the usual order", async () => {
      await renderApp();
      expect(h.props.SimpleDraftView.teamCard).toBeNull();
      const keys = (h.props.SimpleDraftView.suggestions as Array<{ champion: { key: string } }>).map((s) => s.champion.key);
      expect(keys).toEqual(["poke", "tank", "mage"]);
      expect(h.props.SimpleDraftView.teamStyle).toBeNull();
    });
  });

  it("the top navigation opens the same views in the simple view", async () => {
    await renderApp();
    fireEvent.click(screen.getByRole("button", { name: "Tier List" }));
    expect(await screen.findByTestId("TierListView")).toBeInTheDocument();
    fireEvent.click(screen.getByText("close-TierListView"));
    fireEvent.click(screen.getByRole("button", { name: "Repaso" }));
    expect(await screen.findByTestId("CoachView")).toBeInTheDocument();
  });

  it("'more details' opens the full layout and Inicio returns to the simple one", async () => {
    h.gamePhase.phase = "ChampSelect";
    await renderApp();
    act(() => (h.props.SimpleDraftView.onShowDetails as () => void)());
    expect(screen.getByTestId("DraftBoard")).toBeInTheDocument();
    expect(screen.queryByTestId("SimpleDraftView")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Inicio" }));
    expect(screen.getByTestId("SimpleDraftView")).toBeInTheDocument();
    expect(screen.queryByTestId("DraftBoard")).not.toBeInTheDocument();
  });

  it("keeps details through the loading screen and clears them after the match", async () => {
    h.gamePhase.phase = "ChampSelect";
    const { rerender } = await renderApp();
    act(() => (h.props.SimpleDraftView.onShowDetails as () => void)());
    h.gamePhase.phase = "GameStart";
    rerender(<App />);
    expect(screen.getByTestId("SelectionTab")).toBeInTheDocument();
    h.gamePhase.phase = "InProgress";
    rerender(<App />);
    expect(screen.getByTestId("LiveTab")).toBeInTheDocument();
    h.gamePhase.phase = "Lobby";
    rerender(<App />);
    expect(screen.getByTestId("SimpleHomeView")).toBeInTheDocument();
  });

  it("during the draft the scoreboard is shown off, with when it becomes available", async () => {
    h.gamePhase.phase = "ChampSelect";
    await renderApp();
    const scoreboard = screen.getByRole("button", { name: "Marcador en vivo" });
    expect(scoreboard).toBeDisabled();
    expect(scoreboard).toHaveAccessibleDescription("Disponible al cargar la partida");
    expect(screen.getByText("Disponible al cargar la partida")).toBeVisible();
  });

  it("distinguishes the live scoreboard from the in-game advice tab", async () => {
    h.gamePhase.phase = "InProgress";
    await renderApp();
    const scoreboard = screen.getByRole("button", { name: "Marcador en vivo" });
    expect(scoreboard).toHaveAttribute("data-live", "true");
    expect(scoreboard).toBeEnabled();
    expect(screen.queryByText("Disponible al cargar la partida")).toBeNull();
    fireEvent.click(scoreboard);
    expect(await screen.findByTestId("LiveGameView")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "En partida" }));
    expect(screen.queryByTestId("LiveGameView")).toBeNull();
    expect(await screen.findByTestId("LiveTab")).toBeVisible();
  });

  it("in game the simple live screen shows; details brings the full live panel and back", async () => {
    h.gamePhase.phase = "InProgress";
    await renderApp();
    expect(screen.getByTestId("SimpleLiveView")).toBeInTheDocument();
    expect(screen.queryByTestId("SimpleDraftView")).not.toBeInTheDocument();
    expect(screen.queryByTestId("LiveTab")).not.toBeInTheDocument();
    act(() => (h.props.SimpleLiveView.onShowDetails as () => void)());
    expect(screen.getByTestId("LiveTab")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Volver a la vista sencilla/ }));
    expect(screen.getByTestId("SimpleLiveView")).toBeInTheDocument();
  });

  it("the language switch also moves the coach language", async () => {
    await renderApp();
    fireEvent.click(screen.getByRole("button", { name: "en" }));
    expect(usePrefsStore.getState().prefs.uiLocale).toBe("en");
    expect(usePrefsStore.getState().prefs.aiCoachLanguage).toBe("en");
  });
});
