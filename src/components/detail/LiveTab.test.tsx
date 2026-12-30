import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ChampionDb } from "../../types/champion";
import type { LiveGamePlayer, LiveGameSnapshot } from "../../services/liveClient";
import type { LiveGameState } from "../../hooks/useLiveGame";
import { coachLiveGame } from "../../engine/liveCoachEngine";
import { suggestInGameAdaptations } from "../../engine/inGameAdapter";

const live = vi.hoisted(() => ({ state: { inGame: false, snapshot: null, reason: "loading" } as unknown }));
vi.mock("../../hooks/useLiveGame", () => ({
  useLiveGame: () => live.state,
  useLiveGameTime: (s: LiveGameState) => s.snapshot?.gameData.gameTime ?? 0,
}));
vi.mock("../../engine/liveCoachEngine", () => ({ coachLiveGame: vi.fn(() => []) }));
vi.mock("../../engine/inGameAdapter", () => ({ suggestInGameAdaptations: vi.fn(() => []) }));
vi.mock("../../services/liveTimers", async (actual) => ({
  ...(await actual<typeof import("../../services/liveTimers")>()),
  deriveTimers: vi.fn(() => ({ nextDragonAt: 805, nextBaronAt: 1200 })),
}));
vi.mock("../../services/overlay", () => ({ setOverlayVisible: vi.fn(async () => {}) }));
vi.mock("../../data/powerSpikes", () => ({ getPowerSpikes: () => null }));
vi.mock("../LiveGamePanel", () => ({ LiveVoice: () => null }));
vi.mock("../build/icons", () => ({ ItemIcon: ({ id }: { id: number }) => <span>{`[${id}]`}</span> }));
vi.mock("../MatchupTipsPanel", () => ({
  AiMatchupRow: (p: { myChampionKey: string; enemyKey: string; role: string; auto: boolean }) => (
    <span data-testid="ai-row">{`${p.myChampionKey}>${p.enemyKey}@${p.role}${p.auto ? " auto" : ""}`}</span>
  ),
}));
vi.mock("../overlay/BuildPathCard", () => ({ usePlannedBuild: () => [3071] }));
const ITEMS: Record<number, { name: string; goldTotal: number; from: number[] }> = {
  3071: { name: "Cortacielos", goldTotal: 3000, from: [3044, 3133] },
  3044: { name: "Fobia", goldTotal: 1100, from: [] },
  3133: { name: "Martillo de guerra", goldTotal: 1100, from: [] },
};
vi.mock("../../services/itemMeta", () => ({
  getItemMeta: (_p: string, id: number) => ITEMS[id] ?? null,
  localItemName: (_id: number, fb: string) => fb,
  loadItemMeta: async () => {},
  subscribeToItemMeta: () => () => {},
}));

import { LiveTab, itemCount } from "./LiveTab";

const champ = (key: string, id: string, name = id) => ({ key, id, name, iconUrl: `icon/${id}.png`, tags: [] });
const db = {
  patch: "16.1.1",
  champions: { "64": champ("64", "LeeSin", "Lee Sin"), "238": champ("238", "Zed"), "121": champ("121", "Khazix", "Kha'Zix") },
} as unknown as ChampionDb;

const player = (id: string, team: "ORDER" | "CHAOS", position: string, extra: Partial<LiveGamePlayer> = {}): LiveGamePlayer =>
  ({
    championName: id,
    rawChampionName: `game_character_displayname_${id}`,
    team,
    position,
    scores: { kills: 0, deaths: 0, assists: 0, creepScore: 0, wardScore: 0 },
    items: [],
    summonerName: id === "LeeSin" ? "me" : id,
    riotIdGameName: id === "LeeSin" ? "me" : id,
    level: 9,
    isDead: false,
    isBot: false,
    ...extra,
  }) as unknown as LiveGamePlayer;

const snapshot = (): LiveGameSnapshot =>
  ({
    activePlayer: { summonerName: "me", riotIdGameName: "me", currentGold: 1350, level: 9 },
    allPlayers: [
      player("LeeSin", "ORDER", "JUNGLE", {
        items: [{ itemID: 1001, price: 300, count: 1 }] as LiveGamePlayer["items"],
        scores: { kills: 2, deaths: 1, assists: 0, creepScore: 80, wardScore: 0 },
      }),
      player("Zed", "CHAOS", "MIDDLE", {
        items: [{ itemID: 1, price: 3000, count: 1 }, { itemID: 2, price: 2900, count: 1 }, { itemID: 3, price: 300, count: 1 }] as LiveGamePlayer["items"],
        scores: { kills: 6, deaths: 1, assists: 0, creepScore: 0, wardScore: 0 },
      }),
      player("Khazix", "CHAOS", "JUNGLE", { scores: { kills: 2, deaths: 2, assists: 0, creepScore: 60, wardScore: 0 } }),
    ],
    events: [],
    gameData: { gameMode: "CLASSIC", gameTime: 760, mapNumber: 11 },
  }) as unknown as LiveGameSnapshot;

it("spectating: no gold or purchase of mine is made up", () => {
  live.state = { inGame: true, snapshot: { ...snapshot(), activePlayer: null }, reason: "in-game" };
  render(<LiveTab db={db} noLaneMode={false} />);
  expect(screen.getByTestId("live-tab")).toBeInTheDocument();
  expect(screen.queryByTestId("live-gold")).toBeNull();
});

it("my side is not known: nobody is called a rival, and no lane is mine", () => {
  live.state = { inGame: true, snapshot: { ...snapshot(), activePlayer: null }, reason: "in-game" };
  render(<LiveTab db={db} noLaneMode={false} />);
  expect(screen.queryByTestId("live-rival")).toBeNull();
  expect(screen.queryByTestId("live-lanes")).toBeNull();
  expect(screen.queryByTestId("live-tips")).toBeNull();
  expect(vi.mocked(coachLiveGame).mock.lastCall![0]).toMatchObject({ me: null, laneOpponent: null, myTeam: null });
});

beforeEach(() => {
  live.state = { inGame: true, snapshot: snapshot(), reason: "in-game" };
  vi.mocked(coachLiveGame).mockReset().mockReturnValue([
    { textKey: "liveCoach.objDragon", params: { eta: 45 }, severity: "warn" },
  ] as unknown as ReturnType<typeof coachLiveGame>);
});

describe("LiveTab", () => {
  it("counts finished items only", () => {
    expect(itemCount(snapshot().allPlayers[1])).toBe(2);
  });

  it("says what to do now and when the objectives come", () => {
    render(<LiveTab db={db} noLaneMode={false} />);
    expect(screen.getByTestId("live-now")).toHaveTextContent("Ahora: Dragón en 45 segundos");
    expect(screen.getByTestId("live-objectives")).toHaveTextContent("Dragón 0:45");
    expect(screen.getByTestId("live-objectives")).toHaveTextContent("Barón 7:20");
  });

  it("shows your gold and nothing to buy with it", () => {
    vi.mocked(suggestInGameAdaptations).mockReturnValue([
      { itemId: 3111, itemName: "Botas de mercurio", reason: "Tienen mucho control", priority: "core", key: "mr" },
    ]);
    const s = snapshot();
    (s.activePlayer as { currentGold: number }).currentGold = 3100;
    live.state = { inGame: true, snapshot: s, reason: "in-game" };
    render(<LiveTab db={db} noLaneMode={false} />);
    expect(screen.getByTestId("live-gold").textContent).toBe("Tu oro: 3.100");
  });

  it("scores each lane and names who is ahead", () => {
    render(<LiveTab db={db} noLaneMode={false} />);
    expect(screen.getByTestId("live-lane")).toHaveTextContent("Jungla+0,7 mil de oro, +20 súbditos");
    const rivals = screen.getAllByTestId("live-rival");
    expect(rivals[0]).toHaveTextContent("Zed:2 objetos,va por delante");
  });

  it("hides the lane score in modes without lanes", () => {
    render(<LiveTab db={db} noLaneMode />);
    expect(screen.queryByTestId("live-lanes")).toBeNull();
  });

  // Rafael 13/12: the tips against your rival only lived in the Build tab.
  it("shows the tips against your lane opponent", () => {
    render(<LiveTab db={db} noLaneMode={false} />);
    const tips = screen.getByTestId("live-tips");
    expect(tips).toHaveTextContent("Kha'Zix");
    expect(screen.getByTestId("ai-row")).toHaveTextContent("64>121@JUNGLE auto");
  });

  it("no rival tips in modes without lanes", () => {
    render(<LiveTab db={db} noLaneMode />);
    expect(screen.queryByTestId("live-tips")).toBeNull();
  });

  it("waits for the game to load", () => {
    live.state = { inGame: false, snapshot: null, reason: "loading" };
    render(<LiveTab db={db} noLaneMode={false} />);
    expect(screen.queryByTestId("live-tab")).toBeNull();
  });
});

// Sion jungle 12/12: with no position from the game, the champ select role
// fills in.
describe("LiveTab role", () => {
  it("uses the game's position, else the champ select role", async () => {
    const { useDraftStore } = await import("../../state/draftStore");
    useDraftStore.getState().setMyRole("JUNGLE");
    const s = snapshot();
    (s.allPlayers[0] as { position: string }).position = "";
    live.state = { inGame: true, snapshot: s, reason: "in-game" };
    const { unmount } = render(<LiveTab db={db} noLaneMode={false} />);
    expect(screen.getByTestId("ai-row")).toHaveTextContent("@JUNGLE");
    unmount();

    useDraftStore.getState().setMyRole("TOP");
    live.state = { inGame: true, snapshot: snapshot(), reason: "in-game" };
    render(<LiveTab db={db} noLaneMode={false} />);
    expect(screen.getByTestId("ai-row")).toHaveTextContent("@JUNGLE");
  });
});
