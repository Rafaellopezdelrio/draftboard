// SimpleHomeView: the home screen between games. Locks the last-game summary,
// the one plain tip, the recent record and the empty state.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, within } from "@testing-library/react";
import {
  SimpleHomeView,
  nextTip,
  perfStats,
  champLines,
  byQueue,
  __testOnly_resetKeyPoints,
} from "./SimpleHomeView";
import { loadMatchInsights } from "../services/matchInsights";
import type { Insight } from "../engine/coachEngine";
import type { ChampionDb } from "../types/champion";
import { recentMatches, type MatchRow } from "../services/matchRepo";
import { loadSettings } from "../services/settingsRepo";
import { lcuFlexRank } from "../services/lcuPersonalData";
import { getCurrentSummoner } from "../services/lcuService";
import { ACCOUNT_CHANGED_EVENT } from "../services/accountResolve";

vi.mock("../services/lcuService", async (o) => ({
  ...(await o<typeof import("../services/lcuService")>()),
  getCurrentSummoner: vi.fn(async () => null),
}));
import { loadLpHistory } from "../services/lpHistory";

vi.mock("../services/matchRepo", () => ({ recentMatches: vi.fn(async () => []) }));
vi.mock("../services/matchInsights", async (orig) => ({
  ...(await orig<typeof import("../services/matchInsights")>()),
  // Offline by default: the plain tip shows.
  loadMatchInsights: vi.fn(async () => {
    throw new Error("offline");
  }),
}));
vi.mock("../services/personalDataSync", () => ({ MATCHES_SYNCED_EVENT: "draftboard:matches-synced" }));
vi.mock("../services/settingsRepo", async (orig) => ({
  ...(await orig<typeof import("../services/settingsRepo")>()),
  loadSettings: vi.fn(async () => null),
}));
vi.mock("../services/lcuPersonalData", async (orig) => ({
  ...(await orig<typeof import("../services/lcuPersonalData")>()),
  lcuFlexRank: vi.fn(async () => null),
}));
vi.mock("../services/lpHistory", async (orig) => ({
  ...(await orig<typeof import("../services/lpHistory")>()),
  loadLpHistory: vi.fn(() => []),
}));

const db = {
  patch: "16.1.1",
  champions: {
    "64": { key: "64", id: "LeeSin", name: "Lee Sin", iconUrl: "icon/LeeSin.png" },
    "238": { key: "238", id: "Zed", name: "Zed", iconUrl: "icon/Zed.png" },
  },
} as unknown as ChampionDb;

const match = (over: Partial<MatchRow> = {}): MatchRow => ({
  matchId: `m${Math.random()}`,
  championId: 64,
  win: true,
  kills: 7,
  deaths: 3,
  assists: 11,
  cs: 180,
  durationSec: 31 * 60,
  gameEndTimestampMs: Date.now() - 20 * 60_000,
  queueId: 420,
  position: "JUNGLE",
  opponentChampionId: 0,
  visionScore: 40,
  goldEarned: 12000,
  ...over,
});

const base = {
  db,
  rank: { tier: "GOLD", division: "II", lp: 45, wins: 26, losses: 27 },
  refreshKey: null,
  onOpenReview: () => {},
  onOpenChat: () => {},
  onShowDetails: () => {},
};

beforeEach(() => {
  vi.useRealTimers();
  vi.mocked(loadSettings).mockReset().mockResolvedValue(null);
  vi.mocked(lcuFlexRank).mockReset().mockResolvedValue(null);
  vi.mocked(loadLpHistory).mockReset().mockReturnValue([]);
  vi.mocked(recentMatches).mockReset().mockResolvedValue([]);
  vi.mocked(loadMatchInsights).mockClear();
  __testOnly_resetKeyPoints();
});

describe("nextTip", () => {
  it("many deaths come first", () => {
    expect(nextTip(match({ deaths: 9 }))).toEqual({ key: "deaths", params: { deaths: 9 } });
    expect(nextTip(match({ kills: 1, deaths: 5, assists: 2 })).key).toBe("deaths");
  });
  it("low farm only counts for laners in a long enough game", () => {
    expect(nextTip(match({ position: "MIDDLE", cs: 120 }))).toEqual({ key: "farm", params: { perMin: "3.9" } });
    expect(nextTip(match({ position: "JUNGLE", cs: 120 })).key).toBe("win");
    expect(nextTip(match({ position: "MIDDLE", cs: 40, durationSec: 10 * 60 })).key).toBe("win");
  });
  it("then low vision, else a line that matches the result", () => {
    expect(nextTip(match({ visionScore: 8 })).key).toBe("vision");
    expect(nextTip(match({ visionScore: null, win: false })).key).toBe("loss");
  });
});

describe("perfStats / champLines / byQueue", () => {
  it("leaves out games without the number instead of reading 0, oldest first", () => {
    const ms = [
      match({ position: "UTILITY", cs: 30, visionScore: null, durationSec: 30 * 60 }), // newest
      match({ position: "MIDDLE", cs: 240, visionScore: 30, durationSec: 30 * 60 }),
      match({ position: "", cs: 100, goldEarned: null, durationSec: 20 * 60 }), // ARAM
    ];
    const s = Object.fromEntries(perfStats(ms).map((x) => [x.key, x]));
    expect(s.csMin.series).toEqual([8]); // support and ARAM skipped
    expect(s.visionMin.series).toEqual([2, 1]);
    expect(s.goldMin.series).toHaveLength(2);
    expect(s.kda.series).toHaveLength(3);
  });

  it("champions by games played, then wins; queue filter by id", () => {
    const ms = [match({ championId: 238 }), match(), match({ win: false }), match({ queueId: 450 })];
    expect(champLines(ms).map((c) => [c.championId, c.games, c.wins])).toEqual([
      [64, 3, 2],
      [238, 1, 1],
    ]);
    expect(byQueue(ms, "aram")).toHaveLength(1);
    expect(byQueue(ms, "solo")).toHaveLength(3);
    expect(byQueue(ms, "all")).toHaveLength(4);
    expect(byQueue([...ms, match({ queueId: 710 })], "fives").map((m) => m.queueId)).toEqual([710]);
  });
});

describe("SimpleHomeView", () => {
  it("shows only the five most played champions with no filler cards", async () => {
    const ids = [64, 238, 1, 2, 3, 4, 238];
    vi.mocked(recentMatches).mockResolvedValue(ids.map(championId => match({ championId })));
    render(<SimpleHomeView {...base} />);
    const cards = within(await screen.findByTestId("home-champs")).getAllByRole("listitem");
    expect(cards).toHaveLength(5);
    expect(cards[0]).toHaveTextContent("Zed");
    expect(cards[0]).toHaveTextContent("2 partidas");
  });

  it("history, performance and champions follow the queue filter", async () => {
    vi.mocked(recentMatches).mockResolvedValue([match(), match({ championId: 238, queueId: 450, position: "", win: false })]);
    render(<SimpleHomeView {...base} />);
    const history = await screen.findByTestId("home-history");
    expect(history.querySelectorAll("li")).toHaveLength(2);
    expect(screen.getByText("Últimas 2 partidas")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "ARAM" }));
    expect(screen.getByRole("button", { name: "ARAM" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("home-history").querySelectorAll("li")).toHaveLength(1);
    expect(screen.getByTestId("home-history")).toHaveTextContent("Zed");
    expect(screen.getByTestId("home-perf")).toHaveTextContent("0V 1D");
    expect(within(screen.getByTestId("home-champs")).getAllByRole("listitem")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Flex" }));
    expect(screen.getByText(/No hay partidas de esta cola/)).toBeInTheDocument();
    expect(screen.queryByTestId("home-perf")).toBeNull();
    expect(screen.queryByTestId("home-champs")).toBeNull();
  });

  it("history shows three games, 'Ver todas' opens the rest and is remembered", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    vi.mocked(recentMatches).mockResolvedValue([match(), match(), match(), match(), match()]);
    const { unmount } = render(<SimpleHomeView {...base} />);
    const history = await screen.findByTestId("home-history");
    expect(history.querySelectorAll("li")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Ver todas (5)" }));
    expect(screen.getByTestId("home-history").querySelectorAll("li")).toHaveLength(5);
    expect(screen.getByRole("button", { name: "Ver menos" })).toHaveAttribute("aria-expanded", "true");
    unmount();
    render(<SimpleHomeView {...base} />);
    expect((await screen.findByTestId("home-history")).querySelectorAll("li")).toHaveLength(5);
    vi.unstubAllGlobals();
  });

  it("the last game shows its numbers against the rank's average", async () => {
    vi.mocked(recentMatches).mockResolvedValue([match({ cs: 300 })]);
    render(<SimpleHomeView {...base} />);
    const card = await screen.findByTestId("home-last-game");
    expect(card).toHaveTextContent("Súbditos por min");
    expect(card).toHaveTextContent("9.7"); // 300 CS in 31 min
    expect(card).toHaveTextContent(/▲ media de tu rango/);
    expect(card).toHaveTextContent("Oro por min");
  });

  it.each([450, 440])("keeps the latest played SoloQ and both links after queue %i", async (queueId) => {
    const solo = match({ matchId: "EUW1_12" });
    vi.mocked(recentMatches).mockResolvedValue([
      match({ queueId, championId: 238 }), match({ durationSec: 120, championId: 238 }),
      solo, match({ championId: 238 }),
    ]);
    const onOpenReview = vi.fn(), onOpenChat = vi.fn();
    render(<SimpleHomeView {...base} onOpenReview={onOpenReview} onOpenChat={onOpenChat} />);
    expect(await screen.findByTestId("home-last-game")).toHaveTextContent("Victoria con Lee Sin");
    // History already excludes the remake, but keeps both queues.
    expect(screen.getByTestId("home-history").querySelectorAll("li")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: queueId === 450 ? "ARAM" : "Flex" }));
    expect(screen.getByTestId("home-history")).toHaveTextContent("Zed");
    const card = within(screen.getByRole("region", { name: "Tu última SoloQ" }));
    fireEvent.click(card.getByRole("button", { name: "Ver el repaso completo" }));
    fireEvent.click(card.getByRole("button", { name: "Preguntar al coach" }));
    expect(onOpenReview).toHaveBeenCalledWith(solo);
    expect(onOpenChat).toHaveBeenCalledWith(solo);
  });

  it("finds SoloQ even beyond the season sample", async () => {
    vi.mocked(recentMatches).mockResolvedValueOnce(Array.from({ length: 200 }, () => match({ queueId: 440 })))
      .mockResolvedValueOnce([match({ championId: 238 })]);
    render(<SimpleHomeView {...base} />);
    expect(await screen.findByTestId("home-last-game")).toHaveTextContent("Victoria con Zed");
    expect(recentMatches).toHaveBeenCalledWith(1, { queueId: 420, excludeRemakes: true });
  });

  it("no stored games: empty state without match-specific actions", async () => {
    render(<SimpleHomeView {...base} />);
    expect(await screen.findByText(/Todavía no hay partidas guardadas/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ver el repaso completo" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Preguntar al coach" })).toBeNull();
    expect(screen.getByText("Yo me encargo")).toBeInTheDocument();
  });

  it("shows the last game, one tip, the season record and the recent balance", async () => {
    vi.mocked(recentMatches).mockResolvedValue([
      match({ deaths: 9 }),
      match(),
      match({ win: false }),
      match({ championId: 238, win: false }),
    ]);
    render(<SimpleHomeView {...base} />);
    expect(await screen.findByText("Victoria con Lee Sin")).toBeInTheDocument();
    expect(screen.getByText("7 / 9 / 11")).toBeInTheDocument();
    expect(screen.getByText(/31 minutos · hace 20 min/)).toBeInTheDocument();
    expect(screen.getByText(/Moriste 9 veces/)).toBeInTheDocument();
    expect(screen.getByText("Últimas 4 clasificatorias")).toBeInTheDocument();
    expect(screen.getByText("Oro II")).toBeInTheDocument();
    expect(screen.getByText("45 LP")).toBeInTheDocument();
    // Under the rank: the whole Solo/Duo season, not the last ten again.
    expect(screen.getByText("26V 27D, 49%")).toBeInTheDocument();
    // No LP kept on this PC yet: the balance of the last games instead.
    expect(screen.getByTestId("home-form")).toHaveTextContent("2V 2D, 50% en las últimas 4");
    expect(screen.queryByTestId("home-lp")).toBeNull();
  });

  it("the record counts Ranked Solo/Duo only and shows one square per game, newest first", async () => {
    vi.mocked(recentMatches).mockResolvedValue([
      match({ win: false, championId: 238 }),
      match({ position: "", queueId: 1750 }), // Arena from match history: not counted
      match({ position: "UTILITY", queueId: 1750 }), // Arena read from the client still has a position
      match({ queueId: 400 }), // normal draft: not ranked
      match(),
    ]);
    render(<SimpleHomeView {...base} />);
    expect(await screen.findByText("Últimas 2 clasificatorias")).toBeInTheDocument();
    const row = screen.getByRole("list", { name: "Más reciente a la izquierda" });
    expect(Array.from(row.querySelectorAll("li"), (li) => li.textContent)).toEqual(["D", "V"]);
    expect(screen.getByLabelText("Zed · derrota")).toBeInTheDocument();
  });

  it("Master and above show no division", async () => {
    vi.mocked(recentMatches).mockResolvedValue([match()]);
    render(<SimpleHomeView {...base} rank={{ tier: "MASTER", division: "I", lp: 120, wins: 1, losses: 0 }} />);
    expect(await screen.findByText("Maestro")).toBeInTheDocument();
    expect(screen.getByText("120 LP")).toBeInTheDocument();
    expect(within(screen.getByTestId("home-rank")).getByText("1V 0D, 100%")).toBeInTheDocument();
  });

  it("rank known but no season totals yet: no 0V 0D, the recent balance shows", async () => {
    vi.mocked(recentMatches).mockResolvedValue([match(), match({ win: false })]);
    render(<SimpleHomeView {...base} rank={{ tier: "GOLD", division: "II", lp: 0, wins: 0, losses: 0 }} />);
    expect(await screen.findByTestId("home-form")).toHaveTextContent("1V 1D, 50% en las últimas 2");
    expect(screen.queryByText("0V 0D, 0%")).toBeNull();
  });

  it("ranked but no ranked games stored: shows the rank and says so", async () => {
    vi.mocked(recentMatches).mockResolvedValue([match({ queueId: 450, position: "" })]);
    render(<SimpleHomeView {...base} />);
    expect(await screen.findByText("Oro II")).toBeInTheDocument();
    expect(screen.getByText("Todavía no hay clasificatorias guardadas.")).toBeInTheDocument();
    expect(screen.queryByTestId("home-form")).toBeNull();
  });

  it("no rank and no ranked games: no rank card", async () => {
    vi.mocked(recentMatches).mockResolvedValue([match({ position: "", queueId: 1750 })]);
    render(<SimpleHomeView {...base} rank={null} />);
    expect(await screen.findByText(/Todavía no hay partidas guardadas de Solo\/Dúo/)).toBeInTheDocument();
    expect(screen.queryByTestId("home-last-game")).toBeNull();
    expect(screen.getByTestId("home-history")).toHaveTextContent("Lee Sin");
    expect(screen.queryByTestId("home-rank")).toBeNull();
  });

  it("known unranked player with ranked games: says so instead of a tier", async () => {
    vi.mocked(recentMatches).mockResolvedValue([match()]);
    render(<SimpleHomeView {...base} rank="unranked" />);
    // The rank prop renders before recentMatches resolves.
    expect(await screen.findByText("Última clasificatoria")).toBeInTheDocument();
    expect(screen.getByText("Sin clasificar")).toBeInTheDocument();
    expect(screen.queryByText(/LP$/)).toBeNull();
  });

  it("rank not known yet (client closed, never seen): asks to open the client, never claims unranked", async () => {
    vi.mocked(recentMatches).mockResolvedValue([match()]);
    render(<SimpleHomeView {...base} rank={null} />);
    expect(await screen.findByText(/Abre el cliente de LoL una vez/)).toBeInTheDocument();
    expect(screen.queryByText("Sin clasificar")).toBeNull();
    expect(screen.getByText("Última clasificatoria")).toBeInTheDocument();
  });

  it("the rank couldn't be read: says that, not to open a client that is already open", async () => {
    vi.mocked(recentMatches).mockResolvedValue([match()]);
    const view = render(<SimpleHomeView {...base} rank={null} rankMissing="unread" />);
    expect(await screen.findByText("No se ha podido leer el rango ahora mismo.")).toBeInTheDocument();
    expect(screen.queryByText(/Abre el cliente de LoL una vez/)).toBeNull();
    view.rerender(<SimpleHomeView {...base} rank={null} rankMissing="reading" />);
    expect(screen.queryByText(/Abre el cliente de LoL una vez|No se ha podido leer el rango/)).toBeNull();
  });

  it("a loss says so, and the buttons call back", async () => {
    vi.mocked(recentMatches).mockResolvedValue([match({ win: false, championId: 238 })]);
    const onOpenReview = vi.fn();
    const onOpenChat = vi.fn();
    const onShowDetails = vi.fn();
    render(<SimpleHomeView {...base} onOpenReview={onOpenReview} onOpenChat={onOpenChat} onShowDetails={onShowDetails} />);
    expect(await screen.findByText("Derrota con Zed")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ver el repaso completo" }));
    fireEvent.click(screen.getByRole("button", { name: "Preguntar al coach" }));
    fireEvent.click(screen.getByRole("button", { name: "Abrir draft manual" }));
    expect(onOpenReview).toHaveBeenCalledTimes(1);
    expect(onOpenChat).toHaveBeenCalledTimes(1);
    expect(onShowDetails).toHaveBeenCalledTimes(1);
  });

  it("shows the games as soon as a sync stores them (was stuck on 'no games yet')", async () => {
    render(<SimpleHomeView {...base} />);
    await screen.findByText(/Todavía no hay partidas guardadas/);
    vi.mocked(recentMatches).mockResolvedValue([match()]);
    window.dispatchEvent(new CustomEvent("draftboard:matches-synced"));
    expect(await screen.findByText("Victoria con Lee Sin")).toBeInTheDocument();
  });

  it("reads the stored games again when a game ends", async () => {
    const { rerender } = render(<SimpleHomeView {...base} refreshKey="EndOfGame" />);
    await screen.findByText(/Todavía no hay partidas guardadas/);
    rerender(<SimpleHomeView {...base} refreshKey="None" />);
    expect(vi.mocked(recentMatches)).toHaveBeenCalledTimes(2);
  });

  it("behind the rank: the season's most played Solo/Duo champion; Flex under the rank", async () => {
    vi.mocked(recentMatches).mockResolvedValue([
      match(),
      match({ championId: 238 }),
      match({ championId: 238 }),
      match({ championId: 64, queueId: 440 }),
      match({ championId: 64, queueId: 440 }),
    ]);
    vi.mocked(lcuFlexRank).mockResolvedValue({ tier: "SILVER", division: "II", leaguePoints: 45, wins: 12, losses: 10, hotStreak: false });
    const { container } = render(<SimpleHomeView {...base} />);
    expect(await screen.findByTestId("home-flex")).toHaveTextContent("Clasificatoria FlexiblePlata II45 LP12V 10D, 55%");
    expect(container.querySelector("[data-splash]")).toHaveAttribute("data-splash", "Zed");
  });

  it("X20: Flex of the account in the client only next to its own games", async () => {
    const saved = (riotIdName: string) => ({ puuid: riotIdName, region: "euw1", apiKey: "", riotIdName, riotIdTag: "QA" }) as Awaited<ReturnType<typeof loadSettings>>;
    vi.mocked(recentMatches).mockResolvedValue([match()]);
    vi.mocked(loadSettings).mockResolvedValue(saved("A"));
    vi.mocked(lcuFlexRank).mockResolvedValue({ tier: "SILVER", division: "II", leaguePoints: 83, wins: 12, losses: 10, hotStreak: false });
    const inClient = (gameName: string | null) =>
      vi.mocked(getCurrentSummoner).mockResolvedValue(gameName ? { puuid: "x", gameName, tagLine: "QA" } : null);
    const again = () => act(async () => void window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT)));
    inClient("A");
    const { container } = render(<SimpleHomeView {...base} />);
    expect(await screen.findByTestId("home-flex")).toHaveTextContent("83 LP");
    for (const other of ["B", null]) {
      inClient(other);
      await again();
      expect(screen.queryByTestId("home-flex")).toBeNull();
      expect(container).not.toHaveTextContent(/83\s*(LP|PL)/);
    }
    vi.mocked(loadSettings).mockResolvedValue(saved("B"));
    inClient("B");
    await again();
    expect(await screen.findByTestId("home-flex")).toHaveTextContent("83 LP");
    vi.mocked(getCurrentSummoner).mockResolvedValue(null);
  });

  it("uses only the new LP reference for the month, daily balance and recent games", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date(2027, 0, 15, 15).getTime();
    vi.setSystemTime(now);
    vi.mocked(loadSettings).mockResolvedValue({ puuid: "me", region: "euw1" } as Awaited<ReturnType<typeof loadSettings>>);
    vi.mocked(loadLpHistory).mockReturnValue([
      { t: now - 86_400_000, tier: "GOLD", division: "II", lp: 40 },
      { t: now - 3_600_000, tier: "IRON", division: "IV", lp: 0 },
      { t: now - 60_000, tier: "IRON", division: "IV", lp: 38 },
    ]);
    vi.mocked(recentMatches).mockResolvedValue([
      match({ gameEndTimestampMs: now - 120_000 }),
      match({ gameEndTimestampMs: now - 4_000_000, win: false }),
    ]);
    render(<SimpleHomeView {...base} />);
    const lp = await screen.findByTestId("home-lp");
    expect.soft(lp).toHaveTextContent("+38 LP");
    expect.soft(within(lp).getByRole("list").textContent).toBe("+38");
    // The loss came before the first read of the new season: the day's total is not known.
    const today = screen.getByTestId("home-today");
    expect(today).not.toHaveTextContent(/[+−]\d+/);
    expect(within(today).getByTestId("lp-none")).toHaveAccessibleName(/Sin dato fiable de LP/);
  });

  it("does not count another day's LP in today's total", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date(2026, 5, 15, 15).getTime();
    vi.setSystemTime(now);
    vi.mocked(loadSettings).mockResolvedValue({ puuid: "me", region: "euw1" } as Awaited<ReturnType<typeof loadSettings>>);
    const gold = { tier: "GOLD", division: "II" };
    const today = [
      match({ matchId: "t2", gameEndTimestampMs: now - 1_000_000 }),
      match({ matchId: "t1", gameEndTimestampMs: now - 5_000_000 }),
    ];
    const old = match({ matchId: "old", win: false, gameEndTimestampMs: now - 3 * 86_400_000 });
    // The loss three days ago was never read on its own: +5 is that loss and both wins.
    vi.mocked(loadLpHistory).mockReturnValue([
      { ...gold, t: now - 4 * 86_400_000, lp: 50 },
      { ...gold, t: now - 900_000, lp: 55 },
    ]);
    vi.mocked(recentMatches).mockResolvedValue([...today, old]);
    const { unmount } = render(<SimpleHomeView {...base} />);
    expect(within(await screen.findByTestId("home-today")).getByTestId("lp-none")).toBeInTheDocument();
    unmount();
    // Read after midnight, but before today's games: now the base is known.
    vi.mocked(loadLpHistory).mockReturnValue([
      { ...gold, t: now - 4 * 86_400_000, lp: 50 },
      { ...gold, t: now - 10 * 3_600_000, lp: 33 },
      { ...gold, t: now - 900_000, lp: 75 },
    ]);
    render(<SimpleHomeView {...base} />);
    expect(await screen.findByTestId("home-today")).toHaveTextContent("Hoy2V0D+42LP");
  });

  it("E5 keeps a multi-week change out of a single-game day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date(2026, 5, 15, 15).getTime();
    vi.setSystemTime(now);
    vi.mocked(loadSettings).mockResolvedValue({ puuid: "me", region: "euw1" } as Awaited<ReturnType<typeof loadSettings>>);
    vi.mocked(loadLpHistory).mockReturnValue([
      { t: now - 20 * 86_400_000, tier: "GOLD", division: "II", lp: 40, seasonId: 8 },
      { t: now, tier: "SILVER", division: "I", lp: 3, seasonId: 8 },
    ]);
    vi.mocked(recentMatches).mockResolvedValue([match({ win: false, gameEndTimestampMs: now - 3_600_000 })]);
    render(<SimpleHomeView {...base} />);
    expect(await screen.findByTestId("home-lp")).toHaveTextContent("−337 LP");
    expect(screen.getByTestId("home-today")).not.toHaveTextContent("−337");
  });

  it("E4 gives no LP to a game that may share its change with one beyond the loaded list", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date(2026, 5, 15, 15).getTime();
    vi.setSystemTime(now);
    vi.mocked(loadSettings).mockResolvedValue({ puuid: "me", region: "euw1" } as Awaited<ReturnType<typeof loadSettings>>);
    vi.mocked(loadLpHistory).mockReturnValue([
      { t: now - 5 * 86_400_000, tier: "SILVER", division: "I", lp: 45, seasonId: 8 },
      { t: now, tier: "SILVER", division: "I", lp: 13, seasonId: 8 },
    ]);
    const loss = match({ matchId: "solo", win: false, gameEndTimestampMs: now - 60_000 });
    const others = Array.from({ length: 199 }, (_, i) => match({ matchId: `aram${i}`, queueId: 450, gameEndTimestampMs: now - (i + 2) * 60_000 }));
    vi.mocked(recentMatches).mockResolvedValue([loss, ...others]);
    render(<SimpleHomeView {...base} />);
    const lp = await screen.findByTestId("home-lp");
    expect(lp).toHaveTextContent("−32 LP en 5 días");
    expect(within(lp).queryByRole("list")).toBeNull();
    expect(screen.getByTestId("home-today")).not.toHaveTextContent("−32");
  });

  it("LP over 30 days from the points this PC kept, the last changes and today's total", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date(2026, 5, 15, 15, 0).getTime();
    vi.setSystemTime(now);
    vi.mocked(loadSettings).mockResolvedValue({ puuid: "me", region: "euw1" } as Awaited<ReturnType<typeof loadSettings>>);
    vi.mocked(loadLpHistory).mockReturnValue([
      { t: now - 40 * 86_400_000, tier: "GOLD", division: "II", lp: 10 },
      { t: now - 3 * 86_400_000, tier: "GOLD", division: "II", lp: 50 },
      { t: now - 10 * 60_000, tier: "GOLD", division: "II", lp: 74 },
    ]);
    vi.mocked(recentMatches).mockResolvedValue([match({ matchId: "g1", gameEndTimestampMs: now - 20 * 60_000 })]);
    render(<SimpleHomeView {...base} />);
    const lp = await screen.findByTestId("home-lp");
    expect(lp).toHaveTextContent("+64 LP en 30 días");
    expect(within(lp).getByRole("list")).toHaveTextContent("+24");
    expect(screen.getByTestId("home-today")).toHaveTextContent("Hoy1V0D+24LP1 partida, 31:00");
  });

  it("no games yet today: the last day played, with its LP", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date(2026, 5, 15, 15, 0).getTime();
    vi.setSystemTime(now);
    const yesterday = now - 20 * 3600_000; // 14 June, 19:00
    vi.mocked(loadSettings).mockResolvedValue({ puuid: "me", region: "euw1" } as Awaited<ReturnType<typeof loadSettings>>);
    vi.mocked(loadLpHistory).mockReturnValue([
      { t: now - 3 * 86_400_000, tier: "GOLD", division: "II", lp: 50 },
      { t: yesterday + 60_000, tier: "GOLD", division: "II", lp: 31 },
    ]);
    vi.mocked(recentMatches).mockResolvedValue([
      match({ win: false, gameEndTimestampMs: yesterday, durationSec: 40 * 60 }),
      match({ win: true, gameEndTimestampMs: yesterday - 3600_000, durationSec: 35 * 60 }),
    ]);
    render(<SimpleHomeView {...base} />);
    expect(await screen.findByTestId("home-today")).toHaveTextContent("Ayer1V1D−19LP2 partidas, 1:15:00");
  });

  it("scores the games against the rank and role, with the target under each number", async () => {
    vi.mocked(recentMatches).mockResolvedValue([match(), match({ win: false }), match()]);
    render(<SimpleHomeView {...base} />);
    const perf = await screen.findByTestId("home-perf");
    expect(perf).toHaveTextContent("2V 1D, 67%");
    expect(perf).toHaveTextContent("frente a Oro, jungla");
    expect(within(perf).getByTitle(/Nota de 0 a 10 /)).toBeInTheDocument();
    // CS, vision and KDA have a baseline; gold doesn't.
    expect(within(perf).getAllByText(/^objetivo /)).toHaveLength(3);
    // Kill participation needs the whole game kept on this PC: none here.
    expect(perf).not.toHaveTextContent("Participación en asesinatos");
  });

  // Council 24/11: the home card shows the coach's own points instead of a
  // generic line, only where the coach is measured (jungle for now).
  describe("key points from the coach", () => {
    const ins = (severity: Insight["severity"], title: string, action?: string): Insight => ({
      category: "macro",
      severity,
      title,
      detail: `detalle de ${title}`,
      action,
    });
    const coached = (insights: Insight[]) =>
      vi.mocked(loadMatchInsights).mockResolvedValueOnce({ insights } as never);

    it("a jungle game shows up to three points (two to fix, one done well) instead of the plain tip", async () => {
      coached([
        ins("bad", "Muchas muertes", "Juega más atrás."),
        ins("warn", "Pocos control wards", "Compra uno cada vuelta."),
        ins("warn", "Participación baja"),
        ins("good", "Buen farm"),
        ins("info", "Baron al rival"),
      ]);
      vi.mocked(recentMatches).mockResolvedValue([match({ deaths: 9, matchId: "EUW1_1" })]);
      render(<SimpleHomeView {...base} />);
      const box = await screen.findByTestId("home-key-points");
      expect(box).toHaveTextContent("Lo más importante de la partida");
      expect([...box.querySelectorAll("li")].map((li) => li.querySelector("p")!.textContent)).toEqual([
        "Muchas muertes",
        "Pocos control wards",
        "Buen farm",
      ]);
      expect(box).toHaveTextContent("Juega más atrás.");
      expect(box).toHaveTextContent("detalle de Buen farm");
      expect(screen.queryByText(/Moriste 9 veces/)).toBeNull();
      expect(loadMatchInsights).toHaveBeenCalledWith("EUW1_1", db);

      // "More details": every point, each with its explanation and what to do.
      fireEvent.click(within(box).getByRole("button", { name: "Ver más detalles (+2)" }));
      expect(box.querySelectorAll("li")).toHaveLength(5);
      expect(box).toHaveTextContent("detalle de Muchas muertes");
      expect(box).toHaveTextContent("Qué hacer: Juega más atrás.");
      expect(box).toHaveTextContent("Baron al rival");
      fireEvent.click(within(box).getByRole("button", { name: "Ver menos" }));
      expect(box.querySelectorAll("li")).toHaveLength(3);
    });

    it("other roles keep the plain tip and fetch nothing", async () => {
      vi.mocked(recentMatches).mockResolvedValue([match({ position: "MIDDLE", deaths: 9 })]);
      render(<SimpleHomeView {...base} />);
      expect(await screen.findByText(/Moriste 9 veces/)).toBeInTheDocument();
      expect(screen.queryByTestId("home-key-points")).toBeNull();
      expect(loadMatchInsights).not.toHaveBeenCalled();
    });

    it("offline or nothing to say: the plain tip stays", async () => {
      vi.mocked(recentMatches).mockResolvedValue([match({ deaths: 9 })]);
      render(<SimpleHomeView {...base} />);
      expect(await screen.findByText(/Moriste 9 veces/)).toBeInTheDocument();
      await vi.waitFor(() => expect(loadMatchInsights).toHaveBeenCalled());
      expect(screen.queryByTestId("home-key-points")).toBeNull();
    });
  });
});

