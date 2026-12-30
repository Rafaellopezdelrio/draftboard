// SimpleLiveView: the in-game simple screen. Locks the headline pick, the
// countdowns, the buy card and which enemies get a line.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { SimpleLiveView, goldValue, laneLeads, pickRivals } from "./SimpleLiveView";
import type { ChampionDb } from "../types/champion";
import type { LiveGamePlayer, LiveGameSnapshot } from "../services/liveClient";
import type { LiveGameState } from "../hooks/useLiveGame";
import { coachLiveGame } from "../engine/liveCoachEngine";
import { suggestInGameAdaptations } from "../engine/inGameAdapter";
import { deriveTimers } from "../services/liveTimers";

const live = vi.hoisted(() => ({ state: { inGame: false, snapshot: null, reason: "loading" } as unknown }));
vi.mock("../hooks/useLiveGame", () => ({
  useLiveGame: () => live.state,
  useLiveGameTime: (s: LiveGameState) => s.snapshot?.gameData.gameTime ?? 0,
}));
vi.mock("../engine/liveCoachEngine", () => ({ coachLiveGame: vi.fn(() => []) }));
vi.mock("../engine/inGameAdapter", () => ({ suggestInGameAdaptations: vi.fn(() => []) }));
vi.mock("../services/liveTimers", async (actual) => ({
  ...(await actual<typeof import("../services/liveTimers")>()),
  deriveTimers: vi.fn(() => ({ nextDragonAt: 805, nextBaronAt: 1200 })),
}));
vi.mock("../services/overlay", () => ({ setOverlayVisible: vi.fn(async () => {}) }));
vi.mock("../data/powerSpikes", () => ({ getPowerSpikes: () => null }));
vi.mock("./LiveGamePanel", () => ({ LiveVoice: () => null }));

const champ = (key: string, id: string, name = id) => ({ key, id, name, iconUrl: `icon/${id}.png`, tags: [] });
const db = {
  patch: "16.1.1",
  champions: {
    "64": champ("64", "LeeSin", "Lee Sin"),
    "238": champ("238", "Zed"),
    "121": champ("121", "Khazix", "Kha'Zix"),
    "350": champ("350", "Yuumi"),
    "222": champ("222", "Jinx"),
  },
} as unknown as ChampionDb;

const player = (
  id: string,
  team: "ORDER" | "CHAOS",
  position: string,
  kills = 0,
  deaths = 0
): LiveGamePlayer =>
  ({
    championName: id,
    rawChampionName: `game_character_displayname_${id}`,
    team,
    position,
    scores: { kills, deaths, assists: 0, creepScore: 0, wardScore: 0 },
    items: [],
    summonerName: id === "LeeSin" ? "me" : id,
    riotIdGameName: id === "LeeSin" ? "me" : id,
    level: 9,
    isDead: false,
    isBot: false,
  }) as unknown as LiveGamePlayer;

const snapshot = (gold = 400): LiveGameSnapshot =>
  ({
    activePlayer: { summonerName: "me", riotIdGameName: "me", currentGold: gold, level: 9 },
    allPlayers: [
      player("LeeSin", "ORDER", "JUNGLE", 2, 1),
      player("Zed", "CHAOS", "MIDDLE", 6, 1),
      player("Khazix", "CHAOS", "JUNGLE", 2, 2),
      player("Yuumi", "CHAOS", "UTILITY", 0, 5),
      player("Jinx", "CHAOS", "BOTTOM", 1, 1),
    ],
    events: [],
    gameData: { gameMode: "CLASSIC", gameTime: 760, mapNumber: 11 },
  }) as unknown as LiveGameSnapshot;

const base = {
  db,
  noLaneMode: false,
  onShowDetails: () => {},
};

it("spectating: no gold or purchase of mine is made up", () => {
  live.state = { inGame: true, snapshot: { ...snapshot(), activePlayer: null }, reason: "in-game" };
  render(<SimpleLiveView {...base} />);
  expect(screen.getByTestId("simple-live")).toBeInTheDocument();
  expect(screen.queryByText(/de oro/)).toBeNull();
});

it("my side is not known: nobody is called a rival, and no lane is mine", () => {
  live.state = { inGame: true, snapshot: { ...snapshot(), activePlayer: null }, reason: "in-game" };
  render(<SimpleLiveView {...base} />);
  expect(screen.queryByText("Zed")).toBeNull();
  expect(screen.queryByTestId("simple-lanes")).toBeNull();
  expect(vi.mocked(coachLiveGame).mock.lastCall![0]).toMatchObject({ me: null, laneOpponent: null, myTeam: null });
});

beforeEach(() => {
  live.state = { inGame: true, snapshot: snapshot(), reason: "in-game" };
  vi.mocked(coachLiveGame).mockReset().mockReturnValue([]);
  vi.mocked(suggestInGameAdaptations).mockReset().mockReturnValue([]);
});

describe("laneLeads", () => {
  it("pairs each lane and compares items bought plus farm", () => {
    const me = { ...player("LeeSin", "ORDER", "JUNGLE"), items: [{ price: 1000, count: 1 }] } as unknown as LiveGamePlayer;
    const them = { ...player("Khazix", "CHAOS", "JUNGLE"), scores: { kills: 0, deaths: 0, assists: 0, creepScore: 10, wardScore: 0 } } as unknown as LiveGamePlayer;
    expect(goldValue(me)).toBe(1000);
    expect(goldValue(them)).toBe(200);
    const leads = laneLeads([me], [them, player("Zed", "CHAOS", "MIDDLE")]);
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ lane: "JUNGLE", lead: 800 });
  });
});

describe("pickRivals", () => {
  it("fed enemies first, then their jungler, then the weakest; quiet ones are left out", () => {
    const r = pickRivals(snapshot().allPlayers.filter((p) => p.team === "CHAOS"));
    expect(r.map((x) => [x.player.championName, x.tone])).toEqual([
      ["Zed", "danger"],
      ["Khazix", "watch"],
      ["Yuumi", "weak"],
    ]);
  });
  it("a fed jungler is a danger, not listed twice", () => {
    const r = pickRivals([player("Khazix", "CHAOS", "JUNGLE", 7, 1)]);
    expect(r).toHaveLength(1);
    expect(r[0].tone).toBe("danger");
  });
});

describe("SimpleLiveView", () => {
  it("before the game data arrives: loading state with the way out", () => {
    live.state = { inGame: false, snapshot: null, reason: "loading" };
    const onShowDetails = vi.fn();
    render(<SimpleLiveView {...base} onShowDetails={onShowDetails} />);
    expect(screen.getByText("Cargando la partida…")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Ver más detalles/ }));
    expect(onShowDetails).toHaveBeenCalledTimes(1);
  });

  it("headline is the most urgent coach line in plain words; the next one sits under it", () => {
    vi.mocked(coachLiveGame).mockReturnValue([
      { key: "lane", severity: "good", textKey: "liveCoach.laneAhead", params: { diff: 30, champ: "Zed" } },
      { key: "obj", severity: "warn", textKey: "liveCoach.objDragon", params: { eta: 45 } },
      { key: "deaths", severity: "critical", textKey: "liveCoach.deathsCritical", params: { k: 0, d: 6, a: 1 } },
    ]);
    render(<SimpleLiveView {...base} />);
    const now = screen.getByRole("region", { name: "Ahora mismo" });
    expect(within(now).getByRole("heading").textContent).toBe(
      "Llevas 0/6/1."
    );
    expect(within(now).getByText("Dragón en 45 segundos.")).toBeInTheDocument();
    expect(now.textContent).not.toMatch(/CS|recall|wardea/i);
  });

  it("nothing urgent: calm line, the minute in the moment bar and both countdowns", () => {
    render(<SimpleLiveView {...base} />);
    const now = screen.getByRole("region", { name: "Ahora mismo" });
    expect(within(now).getByText("Todo en orden: nada que destacar ahora mismo.")).toBeInTheDocument();
    const objectives = screen.getByRole("region", { name: "Objetivos" });
    expect(within(objectives).getByText("0:45")).toBeInTheDocument();
    expect(within(objectives).getByText("7:20")).toBeInTheDocument();
    const bar = screen.getByTestId("moment-bar");
    expect(within(bar).getByText(/minuto 12:40/)).toBeInTheDocument();
    expect(within(bar).getByText("3 · En partida")).toHaveAttribute("aria-current", "step");
  });

  it("shows every live objective with its name, soonest first, and names the Elder", () => {
    vi.mocked(deriveTimers).mockReturnValueOnce({
      nextDragonAt: 1500,
      nextDragonElder: true,
      nextBaronAt: 1200,
      grubsAt: null,
      heraldAt: 900,
    });
    render(<SimpleLiveView {...base} />);
    const objectives = screen.getByTestId("simple-objectives");
    const labels = Array.from(objectives.querySelectorAll("p.flex-1")).map((p) => p.textContent);
    expect(labels).toEqual(["Heraldo", "Barón", "Dragón Ancestral"]);
    expect(within(objectives).getByText("2:20")).toBeInTheDocument();
    expect(within(objectives).queryByText("Larvas del Vacío")).toBeNull();
  });

  it("gold card: how much you have, and nothing to buy with it", () => {
    vi.mocked(suggestInGameAdaptations).mockReturnValue([
      { itemId: 3111, itemName: "Botas de mercurio", reason: "Tienen mucho control", priority: "core", key: "mr" },
    ]);
    live.state = { inGame: true, snapshot: snapshot(1250), reason: "in-game" };
    render(<SimpleLiveView {...base} />);
    expect(screen.getByRole("region", { name: "Tu oro" }).textContent).toBe("Tu oroTienes 1250 de oro.");
    expect(screen.queryByRole("button", { name: /Build contra tu rival/ })).toBeNull();
  });

  it("rivals card says who is ahead, who jungles and who is behind", () => {
    render(<SimpleLiveView {...base} />);
    const rivals = screen.getByRole("region", { name: "Rivales que destacan" });
    expect(within(rivals).getByText("Va 6/1.")).toBeInTheDocument();
    expect(within(rivals).getByText("Por delante")).toBeInTheDocument();
    expect(within(rivals).getByText("Kha'Zix")).toBeInTheDocument();
    expect(within(rivals).getByText("Jungla")).toBeInTheDocument();
    expect(within(rivals).getByText("Va 0/5.")).toBeInTheDocument();
    expect(within(rivals).queryByText("Jinx")).toBeNull();
  });
});
