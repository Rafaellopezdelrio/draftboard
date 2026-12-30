// CoachView contract:
//   - Lists the last 20 matches as selectable cards and auto-selects the newest.
//   - Selecting a match loads full match + timeline (rank optional) and runs
//     the coach + GPI engines; missing Riot ID / fetch failures show an error.
//   - Report: duration/queue header, Top Insight card (weakest GPI axis, only
//     when something scores < 65), GPI radar, optional AI Coach block, and
//     the insight cards (or a "clean game" note).
//   - AI Coach sends the match, my/opponent champion names and rank to
//     aiCoachAnalysis and renders the reply or the error.
//   - Header: result, rank, KDA and key numbers of my player; tabs Scoreboard
//     (objectives, bans, score and place of all 10), Fights (who killed who,
//     gold/XP/CS of every player over the game, fights one by one), Build and
//     runes, and All stats.
//
// Engines that need a full Riot payload (analyzeMatch, computeGpi) are mocked
// so each test pins the insights/GPI it needs; deriveTopInsight + GpiRadar run
// for real.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act, within } from "@testing-library/react";
import { CoachView, __testOnly_resetAiAnswers } from "./CoachView";
import * as history from "../services/lpHistory";
import { usePrefsStore, DEFAULT_PREFS, type Preferences } from "../state/prefsStore";
import type { ChampionDb } from "../types/champion";
import { useAiGate } from "../services/aiGate";
import type { MatchRow } from "../services/matchRepo";
import type { MatchFull, MatchTimeline } from "../services/riotApi";
import type { GpiScore } from "../engine/gpiEngine";
import type { Insight } from "../engine/coachEngine";

vi.mock("../services/matchRepo", async (original) => ({
  ...await original<typeof import("../services/matchRepo")>(), recentMatches: vi.fn(),
}));
vi.mock("../services/voiceCoach", () => ({ voiceCoach: { speak: vi.fn() } }));
vi.mock("../services/settingsRepo", () => ({ loadSettings: vi.fn() }));
vi.mock("../services/riotApi", () => ({
  getMatchFull: vi.fn(),
  getMatchTimeline: vi.fn(),
  getRiotProxyUrl: () => "https://proxy.example",
}));
vi.mock("../services/playerRanks", () => ({
  ranksOf: vi.fn(async () => new Map([["opp", { tier: "GOLD", division: "II", lp: 40 }]])),
}));
vi.mock("../services/lcuPersonalData", () => ({ lcuRank: vi.fn(), lcuFlexRank: vi.fn(async () => null) }));
vi.mock("../services/lcuService", () => ({ getCurrentSummoner: vi.fn(async () => null) }));
vi.mock("../services/aiCoach", () => ({ aiCoachAnalysis: vi.fn() }));
vi.mock("../engine/coachEngine", () => ({ analyzeMatch: vi.fn() }));
vi.mock("../engine/gpiEngine", () => ({ computeGpi: vi.fn() }));
vi.mock("../services/itemMeta", () => ({
  loadItemMeta: vi.fn(() => Promise.resolve()),
  getItemMeta: vi.fn((_patch: string, id: number) => (id === 3047 ? { tags: ["Armor", "Boots"] } : null)),
}));

import { recentMatches } from "../services/matchRepo";
import { voiceCoach } from "../services/voiceCoach";
import { loadSettings } from "../services/settingsRepo";
import { getMatchFull, getMatchTimeline } from "../services/riotApi";
import { lcuRank, lcuFlexRank } from "../services/lcuPersonalData";
import { getCurrentSummoner } from "../services/lcuService";
import { aiCoachAnalysis } from "../services/aiCoach";
import { analyzeMatch } from "../engine/coachEngine";
import { computeGpi } from "../engine/gpiEngine";
import { __testOnly_resetMatchCache } from "../services/matchCache";
import { shopTrips, skillOrder } from "./coach/PostGameParts";

const db = {
  patch: "16.10.1",
  champions: {
    "266": { key: "266", id: "Aatrox", name: "Aatrox", iconUrl: "aatrox.png", roles: [], tags: [] },
    "64": { key: "64", id: "LeeSin", name: "Lee Sin", iconUrl: "lee.png", roles: [], tags: [] },
  },
  counters: [],
  meta: [],
  fetchedAt: 0,
} as unknown as ChampionDb;

const CFG = { puuid: "me", riotIdName: "Rafa", riotIdTag: "EUW", region: "euw1" };

const ROWS = [
  { matchId: "EUW1_1", championId: 266, win: true, queueId: 420, durationSec: 1800 },
  { matchId: "EUW1_2", championId: 9999, win: false, queueId: 440, durationSec: 1500 },
] as unknown as MatchRow[];

function participant(over: Record<string, unknown>) {
  return { puuid: "x", championId: 1, teamId: 100, position: "TOP", ...over };
}

function matchFull(over: Partial<MatchFull> = {}): MatchFull {
  return {
    matchId: "EUW1_1",
    durationSec: 1800,
    endTsMs: 0,
    queueId: 420,
    participants: [
      participant({ puuid: "me", championId: 266, teamId: 100, position: "TOP" }),
      participant({ puuid: "ally", championId: 9999, teamId: 100, position: "JUNGLE" }),
      participant({ puuid: "opp", championId: 64, teamId: 200, position: "TOP" }),
    ],
    teams: [],
    ...over,
  } as unknown as MatchFull;
}

const TIMELINE = { frames: [] } as unknown as MatchTimeline;

function gpi(categories: Partial<GpiScore["categories"]> = {}): GpiScore {
  return {
    total: 70,
    matchId: "EUW1_1",
    categories: {
      farming: 80,
      vision: 80,
      aggression: 80,
      survivability: 80,
      objectives: 80,
      versatility: 80,
      laning: 80,
      ...categories,
    },
  };
}

const INSIGHTS: Insight[] = [
  {
    category: "farming",
    severity: "bad",
    title: "CS bajo",
    detail: "Perdiste muchas oleadas.",
    metric: "5.1 cs/min",
    action: "Practica last-hit",
  },
  { category: "vision", severity: "good", title: "Buena visión", detail: "Wards constantes." },
] as unknown as Insight[];

const RANK = {
  tier: "GOLD",
  division: "II",
  leaguePoints: 42,
  wins: 1,
  losses: 1,
  hotStreak: false,
};

function setPrefs(over: Partial<Preferences> = {}) {
  usePrefsStore.setState({ prefs: { ...DEFAULT_PREFS, ...over } });
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function renderView(onClose = vi.fn()) {
  const utils = render(<CoachView db={db} onClose={onClose} />);
  await act(async () => {});
  await act(async () => {});
  return { ...utils, onClose };
}

beforeEach(() => {
  vi.clearAllMocks();
  __testOnly_resetAiAnswers();
  // Reset both cache layers. Some Node versions expose no Web Storage.
  __testOnly_resetMatchCache();
  globalThis.localStorage?.clear();
  setPrefs();
  vi.mocked(recentMatches).mockResolvedValue(ROWS);
  vi.mocked(loadSettings).mockResolvedValue(CFG as never);
  vi.mocked(getCurrentSummoner).mockResolvedValue({ puuid: "x", gameName: "Rafa", tagLine: "EUW" });
  vi.mocked(getMatchFull).mockResolvedValue(matchFull());
  vi.mocked(getMatchTimeline).mockResolvedValue(TIMELINE);
  vi.mocked(lcuRank).mockResolvedValue(RANK);
  vi.mocked(analyzeMatch).mockReturnValue(INSIGHTS);
  vi.mocked(computeGpi).mockReturnValue(gpi());
  vi.mocked(aiCoachAnalysis).mockResolvedValue("Juega más seguro en el carril.");
});

describe("CoachView — match list + loading", () => {
  it.each(["two losses", "missing history", "one loss"])("E4 uses Flex history beyond the picker (%s)", async mode => {
    const newest = { ...ROWS[1], gameEndTimestampMs: 200 };
    const older = { ...newest, matchId: "EUW1_55", gameEndTimestampMs: 100 };
    const spy = vi.spyOn(history, "loadLpHistory").mockReturnValue([
      { tier: "SILVER", division: "I", lp: 15, t: 10 },
      { tier: "SILVER", division: "II", lp: 83, t: 210 },
    ]);
    vi.mocked(recentMatches).mockImplementation(async (limit) => {
      if (limit === 20) return [newest];
      if (mode === "missing history") throw new Error("offline");
      return mode === "two losses" ? [newest, older] : [newest];
    });
    vi.mocked(getMatchFull).mockResolvedValue(matchFull({ matchId: newest.matchId, queueId: 440 }));
    try {
      await renderView();
      const hero = screen.getByTestId("match-hero");
      if (mode === "one loss") expect(hero).toHaveTextContent("−32 LP");
      else expect(hero).not.toHaveTextContent("−32 LP");
      expect(recentMatches).toHaveBeenCalledWith(null, { queueId: 440, since: 10 });
    } finally { spy.mockRestore(); }
  });

  it("shows Flex rank instead of SoloQ rank on a Flex review", async () => {
    vi.mocked(recentMatches).mockResolvedValue([ROWS[1]]);
    vi.mocked(getMatchFull).mockResolvedValue(matchFull({ matchId: ROWS[1].matchId, queueId: 440 }));
    vi.mocked(lcuFlexRank).mockResolvedValueOnce({ ...RANK, tier: "SILVER", division: "II", leaguePoints: 83 });
    await renderView();
    expect(screen.getByTestId("match-hero")).toHaveTextContent("Plata II, 83 LP");
  });

  it.each([[420, "B"], [440, "B"], [420, null], [440, null]])("the client on another account (queue %s, %s): its rank is nowhere, nor sent to the AI", async (queueId, gameName) => {
    setPrefs({ aiCoachEnabled: true, aiProvider: "groq", groqApiKey: "inventada" });
    vi.mocked(loadSettings).mockResolvedValue({ ...CFG, riotIdName: "A", riotIdTag: "QA" } as never);
    vi.mocked(getCurrentSummoner).mockResolvedValue(gameName ? { puuid: "x", gameName, tagLine: "QA" } : null);
    vi.mocked(getMatchFull).mockResolvedValue(matchFull({ queueId }));
    vi.mocked(lcuFlexRank).mockResolvedValue({ ...RANK, leaguePoints: 83 });
    const { container } = await renderView();
    expect(container.ownerDocument.body).not.toHaveTextContent(/(42|83)\s*(LP|PL)/);
    expect(vi.mocked(computeGpi).mock.calls.map((c) => c[2])).not.toContain("GOLD");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /Analizar con AI/ })));
    expect(aiCoachAnalysis).toHaveBeenCalledWith(expect.objectContaining({ rank: null }));
    vi.mocked(getCurrentSummoner).mockResolvedValue(null);
    vi.mocked(lcuFlexRank).mockReset().mockResolvedValue(null);
  });

  it.each([undefined, 110])("S10 only displays zero with an intervening confirmation (%s)", async (zeroConfirmedAt) => {
    const floor = { t: 10, tier: "IRON", division: "IV", lp: 0, seasonId: 8 };
    const points = vi.spyOn(history, "loadLpHistory").mockReturnValue([
      { ...floor, zeroConfirmedAt },
      { ...floor, t: 210, lp: 38 },
    ]);
    try {
      vi.mocked(recentMatches).mockResolvedValue([
        { ...ROWS[0], gameEndTimestampMs: 200 },
        { ...ROWS[1], queueId: 420, gameEndTimestampMs: 100 },
      ]);
      vi.mocked(getMatchFull).mockImplementation(async (_, matchId) => {
        const full = matchFull({ matchId });
        full.participants[0].win = matchId === ROWS[0].matchId;
        return full;
      });
      await renderView();
      expect(screen.getByTestId("match-hero")).toHaveTextContent("Victoria+38 LP");
      await act(async () => { fireEvent.click(screen.getByTitle("#9999 · SoloQ · 25min")); });
      const hero = screen.getByTestId("match-hero");
      expect(hero).toHaveTextContent("Derrota");
      if (zeroConfirmedAt) expect(within(hero).getByText("0 LP")).toBeVisible();
      else expect(hero).not.toHaveTextContent(/Derrota[+−]?\d+ LP/);
    } finally {
      points.mockRestore();
    }
  });

  it("shows +38 only on the win after placement, never a loss for the reset", async () => {
    const end = Date.now() - 3_600_000;
    const points = vi.spyOn(history, "loadLpHistory").mockReturnValue([
      { t: end - 3000, tier: "GOLD", division: "II", lp: 40 },
      { t: end + 1000, tier: "IRON", division: "IV", lp: 0 },
      { t: end + 3_000_000, tier: "IRON", division: "IV", lp: 38 },
    ]);
    try {
      vi.mocked(recentMatches).mockResolvedValue([
        { ...ROWS[0], gameEndTimestampMs: end + 2_900_000 },
        { ...ROWS[1], queueId: 420, gameEndTimestampMs: end },
      ]);
      vi.mocked(getMatchFull).mockImplementation(async (_, matchId) => {
        const full = matchFull({ matchId });
        full.participants[0].win = matchId === ROWS[0].matchId;
        return full;
      });
      await renderView();
      expect(screen.getByTestId("match-hero")).toHaveTextContent(/Victoria\+38 LP/);
      await act(async () => { fireEvent.click(screen.getByTitle("#9999 · SoloQ · 25min")); });
      expect(screen.getByTestId("match-hero")).toHaveTextContent("Derrota");
      expect(screen.getByTestId("match-hero")).not.toHaveTextContent(/[−+]\d+ LP/);
    } finally {
      points.mockRestore();
    }
  });

  it("filters the games by queue without leaving the open review", async () => {
    vi.mocked(recentMatches).mockResolvedValue([ROWS[0], ROWS[1]]);
    await renderView();
    const pick = (name: string) => fireEvent.click(within(screen.getByRole("group", { name: "Filtrar por cola" })).getByRole("button", { name }));
    pick("Flex");
    expect(screen.getByTitle("#9999 · Flex · 25min")).toBeInTheDocument();
    expect(screen.queryByTitle("Aatrox · SoloQ · 30min")).not.toBeInTheDocument();
    pick("ARAM");
    expect(screen.getByText("No hay partidas de esta cola entre las últimas guardadas.")).toBeInTheDocument();
    pick("Todas");
    expect(screen.getByTitle("Aatrox · SoloQ · 30min")).toBeInTheDocument();
    expect(getMatchFull).toHaveBeenCalledTimes(1);
  });

  it("follows a client SoloQ replaced by Riot without opening the newer Flex", async () => {
    vi.mocked(recentMatches).mockResolvedValue([ROWS[1], ROWS[0]]);
    render(<CoachView db={db} onClose={vi.fn()} initialMatch={{ ...ROWS[0], matchId: "LCU_1" }} />);
    await act(async () => {});
    expect(getMatchFull).toHaveBeenCalledWith(CFG, "EUW1_1");
    expect(getMatchFull).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTitle("Aatrox · SoloQ · 30min")).toHaveLength(1);
  });

  it("opens the home SoloQ even outside the latest 20, keeping other queues available", async () => {
    vi.mocked(recentMatches).mockResolvedValue([ROWS[1]]);
    render(<CoachView db={db} onClose={vi.fn()} initialMatch={ROWS[0]} />);
    await act(async () => {});
    expect(getMatchFull).toHaveBeenCalledWith(CFG, ROWS[0].matchId);
    expect(getMatchFull).not.toHaveBeenCalledWith(CFG, ROWS[1].matchId);
    expect(screen.getByTitle("Aatrox · SoloQ · 30min").className).toContain("bg-accent/20");
    expect(screen.getByTitle("#9999 · Flex · 25min")).toBeInTheDocument();
  });

  it("waits for B instead of reviewing A and announces only after B loads", async () => {
    const [a, b] = ROWS;
    vi.mocked(recentMatches).mockResolvedValueOnce([a]).mockResolvedValue([b, a]);
    const pending = deferred<MatchFull>();
    vi.mocked(getMatchFull).mockReturnValueOnce(pending.promise);
    render(<CoachView db={db} onClose={vi.fn()} reviewGameId={2} />);
    await screen.findByTitle("Aatrox · SoloQ · 30min");
    expect(screen.getByRole("status")).toHaveTextContent("Esperando datos");
    expect(screen.getByRole("status").parentElement).not.toContainElement(screen.getByTitle("Aatrox · SoloQ · 30min"));
    expect(getMatchFull).not.toHaveBeenCalled();
    await act(async () => { window.dispatchEvent(new Event("draftboard:matches-synced")); });
    expect(getMatchFull).toHaveBeenCalledWith(CFG, b.matchId);
    expect(voiceCoach.speak).not.toHaveBeenCalled();
    await act(async () => pending.resolve(matchFull({ matchId: b.matchId, queueId: 440, durationSec: 1500 })));
    expect(screen.getByText(/Flex, 25:00/)).toBeVisible();
    expect(voiceCoach.speak).toHaveBeenCalledOnce();
  });

  it("doesn't announce the review while another game may be running", async () => {
    vi.mocked(useAiGate).mockReturnValue("unknown");
    const v = render(<CoachView db={db} onClose={vi.fn()} reviewGameId={1} />);
    expect(await screen.findByText(/SoloQ, 30:00/)).toBeVisible();
    expect(voiceCoach.speak).not.toHaveBeenCalled();
    vi.mocked(useAiGate).mockReturnValue("open");
    v.rerender(<CoachView db={db} onClose={vi.fn()} reviewGameId={1} />);
    expect(voiceCoach.speak).toHaveBeenCalledOnce();
  });

  it("keeps a manual A when B arrives during the automatic review", async () => {
    const [a, b] = ROWS;
    const x = { ...a, matchId: "EUW1_3", durationSec: 1200 };
    vi.mocked(recentMatches).mockResolvedValueOnce([x, a]).mockResolvedValue([b, x, a]);
    render(<CoachView db={db} onClose={vi.fn()} reviewGameId={2} />);
    fireEvent.click(await screen.findByTitle("Aatrox · SoloQ · 30min"));
    await act(async () => { window.dispatchEvent(new Event("draftboard:matches-synced")); });
    expect(screen.getByText(/SoloQ, 30:00/)).toBeVisible();
    expect(getMatchFull).not.toHaveBeenCalledWith(CFG, b.matchId);
    expect(voiceCoach.speak).not.toHaveBeenCalled();
  });

  it("reloads B when Riot's copy replaces the client copy that failed", async () => {
    const [a, b] = ROWS;
    vi.mocked(recentMatches).mockResolvedValueOnce([{ ...b, matchId: "LCU_2" }, a]).mockResolvedValue([b, a]);
    vi.mocked(getMatchFull).mockRejectedValueOnce(new Error("Riot 404"))
      .mockResolvedValue(matchFull({ matchId: b.matchId, queueId: 440, durationSec: 1500 }));
    render(<CoachView db={db} onClose={vi.fn()} reviewGameId={2} />);
    expect(await screen.findByText("Error: Riot 404")).toBeInTheDocument();
    await act(async () => { window.dispatchEvent(new Event("draftboard:matches-synced")); });
    expect(screen.queryByText("Error: Riot 404")).toBeNull();
    expect(screen.getByTitle("#9999 · Flex · 25min").className).toContain("bg-accent/20");
    expect(screen.getByText(/Flex, 25:00/)).toBeVisible();
  });

  it("keeps a manual A when Riot's copy of a failed B arrives", async () => {
    const [a, b] = ROWS;
    vi.mocked(recentMatches).mockResolvedValueOnce([{ ...b, matchId: "LCU_2" }, a]).mockResolvedValue([b, a]);
    vi.mocked(getMatchFull).mockRejectedValueOnce(new Error("Riot 404"));
    render(<CoachView db={db} onClose={vi.fn()} reviewGameId={2} />);
    await screen.findByText("Error: Riot 404");
    await act(async () => { fireEvent.click(screen.getByTitle("Aatrox · SoloQ · 30min")); });
    await act(async () => { window.dispatchEvent(new Event("draftboard:matches-synced")); });
    expect(screen.getByText(/SoloQ, 30:00/)).toBeVisible();
    expect(getMatchFull).toHaveBeenLastCalledWith(CFG, a.matchId);
  });

  it("lists recent matches and auto-loads the newest one", async () => {
    await renderView();
    expect(recentMatches).toHaveBeenCalledWith(20);

    const first = screen.getByTitle("Aatrox · SoloQ · 30min");
    expect(first).toHaveTextContent("Aatrox");
    expect(first).toHaveTextContent("V · SoloQ");
    expect(first.querySelector("img")).toHaveAttribute("src", "aatrox.png");
    expect(first.className).toContain("bg-accent/20");

    // Unknown champion falls back to "#id" with no icon.
    const second = screen.getByTitle("#9999 · Flex · 25min");
    expect(second).toHaveTextContent("D · Flex");
    expect(second.querySelector("img")).toBeNull();

    expect(getMatchFull).toHaveBeenCalledWith(CFG, "EUW1_1");
    expect(getMatchTimeline).toHaveBeenCalledWith(CFG, "EUW1_1");
    expect(screen.getByText(/SoloQ, 30:00/)).toBeInTheDocument();
  });

  it("does not fetch anything when there are no stored matches", async () => {
    vi.mocked(recentMatches).mockResolvedValue([]);
    await renderView();
    expect(loadSettings).not.toHaveBeenCalled();
    expect(getMatchFull).not.toHaveBeenCalled();
  });

  it("loads the first game when an empty history syncs", async () => {
    vi.mocked(recentMatches).mockResolvedValueOnce([]);
    await renderView();
    expect(screen.getByRole("status")).toHaveTextContent("Abre LoL para sincronizar");
    await act(async () => { window.dispatchEvent(new Event("draftboard:matches-synced")); });
    expect(screen.getByText(/SoloQ, 30:00/)).toBeInTheDocument();
  });

  it("ignores an older match that finishes after the selected one", async () => {
    const first = deferred<MatchFull>();
    vi.mocked(getMatchFull).mockReturnValueOnce(first.promise).mockResolvedValueOnce(
      matchFull({ matchId: "EUW1_2", durationSec: 1500, queueId: 440 })
    );
    await renderView();
    await act(async () => { fireEvent.click(screen.getByTitle("#9999 · Flex · 25min")); });
    expect(screen.getByText(/Flex, 25:00/)).toBeInTheDocument();
    await act(async () => { first.resolve(matchFull()); });
    expect(screen.getByText(/Flex, 25:00/)).toBeInTheDocument();
  });

  it("shows a busy skeleton while the match loads", async () => {
    const d = deferred<MatchFull>();
    vi.mocked(getMatchFull).mockReturnValue(d.promise);
    const { container } = await renderView();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();

    await act(async () => {
      d.resolve(matchFull());
    });
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(screen.getByText("CS bajo")).toBeInTheDocument();
  });

  it("runs the engines with the fetched data and the LCU tier", async () => {
    await renderView();
    expect(analyzeMatch).toHaveBeenCalledWith({
      match: matchFull(),
      timeline: TIMELINE,
      myPuuid: "me",
      itemTags: expect.any(Function),
      championName: expect.any(Function),
    });
    // Item tags come from the patch's item list (Armor, SpellBlock…).
    const { itemTags } = vi.mocked(analyzeMatch).mock.calls[0][0];
    expect(itemTags!(3047)).toEqual(["Armor", "Boots"]);
    expect(itemTags!(1)).toEqual([]);
    const { championName } = vi.mocked(analyzeMatch).mock.calls[0][0];
    expect(championName!(999999)).toBe("#999999");
    expect(computeGpi).toHaveBeenCalledWith(matchFull(), "me", "GOLD", TIMELINE);
  });

  it("treats an LCU rank failure as unknown tier instead of an error", async () => {
    vi.mocked(lcuRank).mockRejectedValue(new Error("LCU offline"));
    await renderView();
    expect(computeGpi).toHaveBeenCalledWith(matchFull(), "me", null, TIMELINE);
    expect(screen.queryByText(/LCU offline/)).not.toBeInTheDocument();
    expect(screen.getByText("CS bajo")).toBeInTheDocument();
  });

  it("loads another match when its card is clicked", async () => {
    await renderView();
    vi.mocked(getMatchFull).mockResolvedValue(
      matchFull({ matchId: "EUW1_2", durationSec: 1500, queueId: 440 })
    );
    await act(async () => {
      fireEvent.click(screen.getByTitle("#9999 · Flex · 25min"));
    });
    expect(getMatchFull).toHaveBeenLastCalledWith(CFG, "EUW1_2");
    expect(screen.getByTitle("#9999 · Flex · 25min").className).toContain("bg-accent/20");
    expect(screen.getByText(/Flex, 25:00/)).toBeInTheDocument();
  });
});

describe("CoachView — errors", () => {
  it("explains an incomplete automatic report without announcing it or falling back to A", async () => {
    vi.mocked(getMatchFull).mockResolvedValue(matchFull({ matchId: "EUW1_2", participants: [] }));
    render(<CoachView db={db} onClose={vi.fn()} reviewGameId={2} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/análisis/i);
    expect(voiceCoach.speak).not.toHaveBeenCalled();
    expect(getMatchFull).not.toHaveBeenCalledWith(CFG, "EUW1_1");
  });

  it("keeps the result visible when Riot cannot supply analysis", async () => {
    vi.mocked(getMatchFull).mockRejectedValue(new Error("Riot 403"));
    render(<CoachView db={db} onClose={vi.fn()} reviewGameId={1} />);
    const message = await screen.findByRole("alert");
    expect(message).toHaveTextContent("Aatrox");
    expect(message).toHaveTextContent("Riot 403");
    expect(voiceCoach.speak).not.toHaveBeenCalled();
  });

  it("asks for a Riot ID when settings have no puuid", async () => {
    vi.mocked(loadSettings).mockResolvedValue({ ...CFG, puuid: "" } as never);
    await renderView();
    expect(
      screen.getByText("Error: Abre el LoL para que podamos reconocer tu cuenta, y vuelve a probar.")
    ).toBeInTheDocument();
    expect(getMatchFull).not.toHaveBeenCalled();
  });

  it("asks for a Riot ID when there are no settings at all", async () => {
    vi.mocked(loadSettings).mockResolvedValue(null);
    await renderView();
    expect(
      screen.getByText("Error: Abre el LoL para que podamos reconocer tu cuenta, y vuelve a probar.")
    ).toBeInTheDocument();
  });

  it("shows the fetch error and hides the report", async () => {
    vi.mocked(getMatchFull).mockRejectedValue(new Error("Riot 503"));
    await renderView();
    expect(screen.getByText("Error: Riot 503")).toBeInTheDocument();
    expect(screen.queryByText("CS bajo")).not.toBeInTheDocument();
  });
});

describe("CoachView — report", () => {
  it("renders insight cards with icon, category, metric and action", async () => {
    await renderView();
    const bad = screen.getByText("CS bajo").closest("div.rounded")!;
    expect(bad).toHaveTextContent("✗");
    expect(bad).toHaveTextContent("farmeo");
    expect(bad).toHaveTextContent("Perdiste muchas oleadas.");
    expect(bad).toHaveTextContent("5.1 cs/min");
    expect(bad).toHaveTextContent("→ Practica last-hit");

    const good = screen.getByText("Buena visión").closest("div.rounded")!;
    expect(good).toHaveTextContent("✓");
    expect(good).not.toHaveTextContent("→");
  });

  it("shows the clean-game note when there are no insights", async () => {
    vi.mocked(analyzeMatch).mockReturnValue([]);
    await renderView();
    expect(screen.getByText("Sin observaciones — partida limpia.")).toBeInTheDocument();
  });

  it("skips the Top Insight card when every GPI axis is healthy, but shows the radar", async () => {
    await renderView();
    expect(screen.queryByText(/Insight principal/)).not.toBeInTheDocument();
    expect(document.querySelector("svg polygon")).not.toBeNull();
  });

  it("shows a critical Top Insight with a secondary weak area", async () => {
    vi.mocked(computeGpi).mockReturnValue(gpi({ laning: 20, vision: 40 }));
    await renderView();
    const card = screen.getByText(/Insight principal/).closest("div.border")!;
    expect(card.className).toContain("border-bad/60");
    expect(card).toHaveTextContent("Carril · 2.0/10");
    expect(card).toHaveTextContent("Perdiste tu carril claro.");
    expect(card).toHaveTextContent(
      "También revisa visión: Más visión preventiva."
    );
  });

  it("shows a needs-work Top Insight without a secondary line", async () => {
    vi.mocked(computeGpi).mockReturnValue(gpi({ farming: 50 }));
    await renderView();
    const card = screen.getByText(/Insight principal/).closest("div.border")!;
    expect(card.className).toContain("border-meh/50");
    expect(card).toHaveTextContent("Farmeo · 5.0/10");
    expect(card).toHaveTextContent("Sube tu CS/min.");
    expect(card).not.toHaveTextContent("También revisa");
  });

  it("styles a borderline (55-64) axis as 'okay'", async () => {
    vi.mocked(computeGpi).mockReturnValue(gpi({ objectives: 60 }));
    await renderView();
    const card = screen.getByText(/Insight principal/).closest("div.border")!;
    expect(card.className).toContain("border-border-subtle");
    expect(card).toHaveTextContent("Objetivos · 6.0/10");
  });

  it("omits Top Insight and radar when GPI is unavailable", async () => {
    vi.mocked(computeGpi).mockReturnValue(null);
    await renderView();
    expect(screen.queryByText(/Insight principal/)).not.toBeInTheDocument();
    expect(document.querySelector("svg polygon")).toBeNull();
    expect(screen.getByText("CS bajo")).toBeInTheDocument();
  });
});

describe("CoachView — AI Coach", () => {
  const aiButton = () => screen.getByRole("button", { name: /Analizar con AI|Analizando/ });

  it("is hidden when the AI coach pref is off", async () => {
    setPrefs({ aiCoachEnabled: false });
    await renderView();
    expect(screen.queryByText("AI Coach")).not.toBeInTheDocument();
  });

  it("disables the button and shows a hint without an API key", async () => {
    // A groq key is set but must not be used for gemini.
    setPrefs({ aiCoachEnabled: true, aiProvider: "gemini", geminiApiKey: "", groqApiKey: "gsk" });
    await renderView();
    expect(aiButton()).toBeDisabled();
    expect(
      screen.getByText("Pega tu API key (gemini) en Prefs. Groq es gratis.")
    ).toBeInTheDocument();
  });

  it("cannot be asked for during a game; a review already written can still be read", async () => {
    setPrefs({ aiCoachEnabled: true, aiProvider: "anthropic", anthropicApiKey: "sk-ant" });
    vi.mocked(useAiGate).mockReturnValue("game");
    try {
      const first = await renderView();
      expect(aiButton()).toBeDisabled();
      expect(screen.getByText(/La IA está apagada mientras juegas/)).toHaveAttribute("role", "status");
      first.unmount();
      vi.mocked(useAiGate).mockReturnValue("open");
      const second = await renderView();
      await act(async () => { fireEvent.click(aiButton()); });
      expect(aiCoachAnalysis).toHaveBeenCalledTimes(1);
      second.unmount();
      vi.mocked(useAiGate).mockReturnValue("game");
      await renderView();
      expect(aiButton()).toBeEnabled();
      await act(async () => { fireEvent.click(aiButton()); });
      expect(screen.getByText("Juega más seguro en el carril.")).toBeInTheDocument();
      expect(aiCoachAnalysis).toHaveBeenCalledTimes(1);
    } finally {
      vi.mocked(useAiGate).mockReturnValue("open");
    }
  });

  it("does not ask the AI again for a game already answered; retry does", async () => {
    setPrefs({ aiCoachEnabled: true, aiProvider: "anthropic", anthropicApiKey: "sk-ant" });
    vi.mocked(computeGpi).mockReturnValue(gpi({ laning: 30 }));
    const { unmount } = await renderView();
    await act(async () => { fireEvent.click(aiButton()); });
    expect(aiCoachAnalysis).toHaveBeenCalledTimes(1);
    unmount();
    await renderView();
    await act(async () => { fireEvent.click(aiButton()); });
    expect(screen.getByText("Juega más seguro en el carril.")).toBeInTheDocument();
    expect(aiCoachAnalysis).toHaveBeenCalledTimes(1);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Volver a analizar" })); });
    expect(aiCoachAnalysis).toHaveBeenCalledTimes(2);
  });

  it("sends the match context to aiCoachAnalysis and renders the reply", async () => {
    setPrefs({
      aiCoachEnabled: true,
      aiProvider: "anthropic",
      anthropicApiKey: "sk-ant",
      aiCoachLanguage: "en",
    });
    vi.mocked(computeGpi).mockReturnValue(gpi({ laning: 30 }));
    await renderView();
    const d = deferred<string>();
    vi.mocked(aiCoachAnalysis).mockReturnValue(d.promise);

    await act(async () => {
      fireEvent.click(aiButton());
    });
    expect(aiButton()).toHaveTextContent("Analizando...");
    expect(aiButton()).toBeDisabled();

    const args = vi.mocked(aiCoachAnalysis).mock.calls[0][0];
    expect(args).toMatchObject({
      provider: "anthropic",
      apiKey: "sk-ant",
      match: matchFull(),
      timeline: TIMELINE,
      myPuuid: "me",
      insights: INSIGHTS,
      gpi: gpi({ laning: 30 }),
      championName: "Aatrox",
      opponentChampionName: "Lee Sin",
      rank: { tier: "GOLD", division: "II", lp: 42 },
      language: "en",
    });
    expect(args.championNamesById).toEqual(
      new Map([
        [266, "Aatrox"],
        [64, "Lee Sin"],
      ])
    );

    await act(async () => {
      d.resolve("Juega más seguro en el carril.");
    });
    expect(screen.getByText("Juega más seguro en el carril.")).toBeInTheDocument();
    expect(aiButton()).toHaveTextContent("Analizar con AI");
  });

  it("falls back to '#id' names, null opponent and null rank", async () => {
    setPrefs({ aiCoachEnabled: true, groqApiKey: "gsk" });
    vi.mocked(getMatchFull).mockResolvedValue(
      matchFull({
        participants: [
          participant({ puuid: "me", championId: 7777, teamId: 100, position: "MIDDLE" }),
          participant({ puuid: "opp", championId: 64, teamId: 200, position: "TOP" }),
        ],
      } as Partial<MatchFull>)
    );
    await renderView();
    vi.mocked(lcuRank).mockResolvedValue(null);
    await act(async () => {
      fireEvent.click(aiButton());
    });
    const args = vi.mocked(aiCoachAnalysis).mock.calls[0][0];
    expect(args.championName).toBe("#7777");
    expect(args.opponentChampionName).toBeNull();
    expect(args.rank).toBeNull();
  });

  it("uses '#id' for an opponent champion missing from the db", async () => {
    setPrefs({ aiCoachEnabled: true, groqApiKey: "gsk" });
    vi.mocked(getMatchFull).mockResolvedValue(
      matchFull({
        participants: [
          participant({ puuid: "me", championId: 266, teamId: 100, position: "TOP" }),
          participant({ puuid: "opp", championId: 8888, teamId: 200, position: "TOP" }),
        ],
      } as Partial<MatchFull>)
    );
    await renderView();
    await act(async () => {
      fireEvent.click(aiButton());
    });
    expect(vi.mocked(aiCoachAnalysis).mock.calls[0][0].opponentChampionName).toBe("#8888");
  });

  it("opens the reply in a window on top; Esc closes only that window and it can be reopened", async () => {
    setPrefs({ aiCoachEnabled: true, groqApiKey: "gsk" });
    vi.mocked(aiCoachAnalysis).mockResolvedValue("Juega más seguro en el carril.");
    const { onClose } = await renderView();
    await act(async () => {
      fireEvent.click(aiButton());
    });
    const dialog = screen.getByRole("dialog", { name: "AI Coach" });
    expect(within(dialog).getByText("Juega más seguro en el carril.")).toBeInTheDocument();
    expect(within(dialog).getByText("Aatrox")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "AI Coach" })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Ver análisis" }));
    expect(screen.getByRole("dialog", { name: "AI Coach" })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Cerrar" })[1]);
    expect(screen.queryByRole("dialog", { name: "AI Coach" })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows the AI error", async () => {
    setPrefs({ aiCoachEnabled: true, groqApiKey: "gsk" });
    vi.mocked(aiCoachAnalysis).mockRejectedValue(new Error("quota exceeded"));
    await renderView();
    await act(async () => {
      fireEvent.click(aiButton());
    });
    expect(screen.getByText("Error: quota exceeded")).toBeInTheDocument();
    expect(aiButton()).not.toBeDisabled();
  });

  it("explains the missing player and does not offer AI for another player's report", async () => {
    setPrefs({ aiCoachEnabled: true, groqApiKey: "gsk" });
    vi.mocked(getMatchFull).mockResolvedValue(
      matchFull({
        participants: [participant({ puuid: "someone-else", championId: 64 })],
      } as Partial<MatchFull>)
    );
    await renderView();
    expect(screen.getByRole("alert")).toHaveTextContent("El informe no contiene tus datos");
    expect(screen.queryByRole("button", { name: /Analizar con AI|Analizando/ })).toBeNull();
    expect(aiCoachAnalysis).not.toHaveBeenCalled();
  });

  it("does nothing when settings lost the puuid before the AI run", async () => {
    setPrefs({ aiCoachEnabled: true, groqApiKey: "gsk" });
    await renderView();
    vi.mocked(loadSettings).mockResolvedValue(null);
    await act(async () => {
      fireEvent.click(aiButton());
    });
    expect(aiCoachAnalysis).not.toHaveBeenCalled();
  });

  it("discards a late AI answer after switching games", async () => {
    setPrefs({ aiCoachEnabled: true });
    const answer = deferred<string>();
    vi.mocked(aiCoachAnalysis).mockReturnValueOnce(answer.promise);
    await renderView();
    await act(async () => { fireEvent.click(aiButton()); });
    expect(aiCoachAnalysis).toHaveBeenCalledOnce();
    fireEvent.keyDown(window, { key: "Escape" });
    vi.mocked(getMatchFull).mockResolvedValue(matchFull({ matchId: "EUW1_2", queueId: 440, durationSec: 1500 }));
    await act(async () => { fireEvent.click(screen.getByTitle("#9999 · Flex · 25min")); });
    await act(async () => { answer.resolve("old reply"); });
    expect(screen.queryByRole("button", { name: "Ver análisis" })).toBeNull();
    expect(aiButton()).toBeEnabled();
  });

  it("clears the previous AI reply when switching match", async () => {
    setPrefs({ aiCoachEnabled: true, groqApiKey: "gsk" });
    await renderView();
    await act(async () => {
      fireEvent.click(aiButton());
    });
    expect(screen.getByText("Juega más seguro en el carril.")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTitle("#9999 · Flex · 25min"));
    });
    expect(screen.queryByText("Juega más seguro en el carril.")).not.toBeInTheDocument();
  });
});

describe("CoachView — closing", () => {
  it("closes on Escape and backdrop click, not on inner clicks", async () => {
    const { onClose } = await renderView();
    fireEvent.click(screen.getByText("Coach"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("dialog", { name: "Coach" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe("CoachView — non-Rift games", () => {
  it("ARAM game: no insights list or clean-game note, queue label kept", async () => {
    vi.mocked(getMatchFull).mockResolvedValue(
      matchFull({
        queueId: 450,
        participants: [
          participant({ puuid: "me", championId: 266, teamId: 100, position: "" }),
          participant({ puuid: "opp", championId: 64, teamId: 200, position: "" }),
        ],
      } as Partial<MatchFull>)
    );
    await renderView();
    expect(screen.queryByText("Sin observaciones — partida limpia.")).toBeNull();
    expect(screen.queryByText("CS bajo")).toBeNull();
    expect(screen.getByText(/ARAM, 30:00/)).toBeInTheDocument();
  });

  it("AI coach gets no lane opponent when positions are empty", async () => {
    setPrefs({ aiCoachEnabled: true, groqApiKey: "gsk" });
    vi.mocked(getMatchFull).mockResolvedValue(
      matchFull({
        participants: [
          participant({ puuid: "me", championId: 266, teamId: 100, position: "" }),
          participant({ puuid: "opp", championId: 64, teamId: 200, position: "" }),
        ],
      } as Partial<MatchFull>)
    );
    await renderView();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Analizar con AI|Analizando/ }));
    });
    expect(vi.mocked(aiCoachAnalysis).mock.calls[0][0].opponentChampionName).toBeNull();
  });
});

describe("CoachView — header and post-game tabs", () => {
  const stats = (over: Record<string, unknown>) => ({
    win: true,
    kills: 0,
    deaths: 0,
    assists: 0,
    cs: 0,
    goldEarned: 0,
    totalDamageDealtToChampions: 0,
    visionScore: 0,
    champLevel: 14,
    items: [],
    ...over,
  });
  const FULL = () =>
    matchFull({
      participants: [
        participant({ puuid: "me", participantId: 1, riotId: "Rafa#EUW", ...stats({ kills: 7, deaths: 2, assists: 5, cs: 240, goldEarned: 12000, totalDamageDealtToChampions: 20000 }) }),
        participant({ puuid: "ally", participantId: 2, championId: 9999, position: "JUNGLE", ...stats({ kills: 5, assists: 7 }) }),
        participant({ puuid: "opp", participantId: 3, championId: 64, teamId: 200, riotId: "Enemy#KR", ...stats({ win: false, kills: 4, deaths: 7, goldEarned: 9000, totalDamageDealtToChampions: 10000 }) }),
      ],
      teams: [
        { teamId: 100, win: true, objectives: { baron: { kills: 1 }, dragon: { kills: 3 }, tower: { kills: 8 }, riftHerald: { kills: 1 }, inhibitor: { kills: 1 } } },
        { teamId: 200, win: false, objectives: { baron: { kills: 0 }, dragon: { kills: 1 }, tower: { kills: 2 }, riftHerald: { kills: 0 }, inhibitor: { kills: 0 } } },
      ],
    } as never);
  const frame = (timestamp: number, gold: [number, number, number], events: unknown[] = []) => ({
    timestamp,
    events,
    participantFrames: { "1": { totalGold: gold[0] }, "2": { totalGold: gold[1] }, "3": { totalGold: gold[2] } },
  });
  const TL = {
    frames: [
      frame(0, [500, 500, 500]),
      frame(60_000, [900, 700, 600], [{ type: "CHAMPION_KILL", timestamp: 45_000, killerId: 1, victimId: 3 }]),
      frame(120_000, [1600, 1100, 900], [{ type: "CHAMPION_KILL", timestamp: 100_000, killerId: 3, victimId: 2 }]),
    ],
  } as unknown as MatchTimeline;

  beforeEach(() => {
    vi.mocked(getMatchFull).mockResolvedValue(FULL());
    vi.mocked(getMatchTimeline).mockResolvedValue(TL);
  });

  it("header: result, rank, KDA, kill participation and CS of my player", async () => {
    await renderView();
    const hero = screen.getByTestId("match-hero");
    expect(hero).toHaveTextContent("Victoria");
    expect(hero).toHaveTextContent("Rafa#EUW");
    expect(hero).toHaveTextContent("Oro II, 42 LP");
    expect(hero).toHaveTextContent("7 / 2 / 5");
    expect(hero).toHaveTextContent("6.00"); // (7+5) / 2
    expect(hero).toHaveTextContent("100%"); // (7+5) / 12 team kills
    expect(hero).toHaveTextContent("8.0"); // 240 CS in 30 min
    expect(hero).toHaveTextContent("240 CS");
    expect(hero).toHaveTextContent("100% del equipo"); // all of my team's damage
  });

  it("scoreboard: both teams with result, side, objectives, mine first", async () => {
    await renderView();
    fireEvent.click(screen.getByRole("tab", { name: "Marcador" }));
    const board = screen.getByTestId("scoreboard");
    expect(board).toHaveTextContent("Lado azul");
    expect(board).toHaveTextContent("Lado rojo");
    expect(board).toHaveTextContent("Tú");
    expect(board.textContent!.indexOf("Rafa")).toBeLessThan(board.textContent!.indexOf("Enemy"));
    const [mine, theirs] = screen.getAllByLabelText("Objetivos");
    expect(mine).toHaveTextContent("8"); // towers
    expect(theirs).toHaveTextContent("2");
    expect(screen.queryByText("CS bajo")).toBeNull();
    // Every player's rank, read from Riot when the scoreboard opens.
    expect(await within(board).findByText("Oro II,", { exact: false })).toBeInTheDocument();
  });

  it("fights: who killed who, every player's gold over the game, fights one by one", async () => {
    await renderView();
    fireEvent.click(screen.getByRole("tab", { name: "Peleas" }));
    const fights = screen.getByTestId("fights");
    expect(screen.getByTestId("kill-matrix")).toHaveTextContent("Quién mató a quién");
    // (1600 + 1100) - 900 = +1.8k for my team at the end
    expect(screen.getByTestId("over-game")).toHaveTextContent("+1.8k");
    expect(screen.getByTestId("over-game")).toHaveTextContent("1.6k");
    expect(fights).toHaveTextContent("Peleas ganadas: 1 de 2");
    expect(fights).toHaveTextContent("0:45");
    expect(fights).toHaveTextContent("1:40");
  });

  it("all stats: one column per player, best value marked", async () => {
    await renderView();
    fireEvent.click(screen.getByRole("tab", { name: "Todas las estadísticas" }));
    const table = screen.getByTestId("all-stats");
    expect(table).toHaveTextContent("Daño a campeones");
    expect(table).toHaveTextContent("20.0k");
  });
});

describe("build helpers", () => {
  const tl = (events: unknown[]) => ({ frames: [{ timestamp: 0, events, participantFrames: {} }] }) as unknown as MatchTimeline;

  it("groups purchases into shop trips and drops undone buys", () => {
    const trips = shopTrips(
      tl([
        { type: "ITEM_PURCHASED", timestamp: 1000, participantId: 1, itemId: 1055 },
        { type: "ITEM_PURCHASED", timestamp: 2000, participantId: 1, itemId: 2003 },
        { type: "ITEM_PURCHASED", timestamp: 2500, participantId: 2, itemId: 1054 },
        { type: "ITEM_PURCHASED", timestamp: 400_000, participantId: 1, itemId: 1036 },
        { type: "ITEM_PURCHASED", timestamp: 401_000, participantId: 1, itemId: 1037 },
        { type: "ITEM_UNDO", timestamp: 402_000, participantId: 1, beforeId: 1037, afterId: 0 },
      ]),
      1
    );
    expect(trips).toEqual([
      { at: 1000, items: [1055, 2003] },
      { at: 400_000, items: [1036] },
    ]);
    expect(shopTrips(null, 1)).toEqual([]);
  });

  it("reads the skill order, leaving out evolves", () => {
    const order = skillOrder(
      tl([
        { type: "SKILL_LEVEL_UP", timestamp: 1, participantId: 1, skillSlot: 1, levelUpType: "NORMAL" },
        { type: "SKILL_LEVEL_UP", timestamp: 2, participantId: 1, skillSlot: 3, levelUpType: "NORMAL" },
        { type: "SKILL_LEVEL_UP", timestamp: 3, participantId: 2, skillSlot: 2, levelUpType: "NORMAL" },
        { type: "SKILL_LEVEL_UP", timestamp: 4, participantId: 1, skillSlot: 1, levelUpType: "EVOLVE" },
      ]),
      1
    );
    expect(order).toEqual([1, 3]);
  });
});
