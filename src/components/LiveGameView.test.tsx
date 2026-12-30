// LiveGameView contract:
//   - On mount loads settings and queries Spectator V5 by PUUID; re-polls every 30s.
//   - Missing PUUID -> "needRiotId" error; missing API key without proxy ->
//     "needApiKey" error; with a proxy URL the API key is not required.
//   - null game -> "not in game" notice; thrown error -> shown verbatim.
//   - Game found -> elapsed minutes + queue name, blue/red team rows
//     (champion resolved by numeric key, fallback "#id"; riotId or first 8
//     chars of PUUID; summoner spell icons).
//   - Each player's rank, win rate, mastery and tags come from liveScout;
//     with the game running on this PC, KDA, item gold and the lane gap.
//   - Clicking a player opens the side card: rank line, this game, record on
//     the champion and last games (match-v5), most played, what stands out,
//     arrows to the next/previous player, op.gg link; close hides it.
//   - Refresh button re-queries; Escape / backdrop close.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, within } from "@testing-library/react";
import { LiveGameView } from "./LiveGameView";
import type { ChampionDb } from "../types/champion";
import type { CurrentGameInfo } from "../services/riotApi";
import type { LiveGamePlayer, LiveGameItem } from "../services/liveClient";
import type { LivePlayerInfo } from "../services/liveScout";

vi.mock("../services/settingsRepo", () => ({ loadSettings: vi.fn() }));
vi.mock("../services/riotApi", () => ({
  getCurrentGameByPuuid: vi.fn(),
  getRiotProxyUrl: vi.fn(),
}));
vi.mock("../services/liveScout", async (orig) => ({
  ...(await orig<typeof import("../services/liveScout")>()),
  scoutLivePlayer: vi.fn(async () => null),
}));
vi.mock("../hooks/useLiveGame", () => ({ useLiveGame: vi.fn() }));
vi.mock("../services/livePlayerHistory", async (orig) => ({
  ...(await orig<typeof import("../services/livePlayerHistory")>()),
  recentGamesOf: vi.fn(async () => null),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(async () => {}) }));
// The profile page has its own tests: here only who it is opened for.
vi.mock("./ProfileView", () => ({
  ProfileView: ({ player, onClose }: { player?: { puuid: string; name: string; tag: string }; onClose: () => void }) => (
    <div data-testid="profile-stub">
      {player ? `${player.puuid} ${player.name}#${player.tag}` : "own"}
      <button type="button" onClick={onClose}>
        close-profile
      </button>
    </div>
  ),
}));
vi.mock("../services/itemMeta", () => ({
  getItemMeta: () => undefined,
  loadItemMeta: async () => {},
  subscribeToItemMeta: () => () => {},
}));

import { loadSettings } from "../services/settingsRepo";
import { getCurrentGameByPuuid, getRiotProxyUrl } from "../services/riotApi";
import { scoutLivePlayer } from "../services/liveScout";
import { useLiveGame } from "../hooks/useLiveGame";
import { recentGamesOf, type RecentGame } from "../services/livePlayerHistory";
import { openUrl } from "@tauri-apps/plugin-opener";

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

const CFG = { apiKey: "RGAPI-test", region: "euw1", riotIdName: "Me", riotIdTag: "EUW", puuid: "my-puuid" };

const GAME: CurrentGameInfo = {
  gameId: 1,
  gameStartTime: 0,
  gameLength: 754, // 12.5 min -> 12
  gameMode: "CLASSIC",
  gameType: "MATCHED",
  gameQueueConfigId: 420,
  mapId: 11,
  participants: [
    { puuid: "aaaaaaaa-blue-1", championId: 266, teamId: 100, riotId: "Rafa#EUW", spell1Id: 4, spell2Id: 12 },
    { puuid: "bbbbbbbb-blue-2", championId: 9999, teamId: 100, spell1Id: 6, spell2Id: 11 },
    { puuid: "cccccccc-red-1", championId: 64, teamId: 200, riotId: "Enemy#KR", spell1Id: 14, spell2Id: 4 },
  ],
};

async function renderView(onClose = vi.fn()) {
  const utils = render(<LiveGameView db={db} onClose={onClose} />);
  await act(async () => {});
  return { ...utils, onClose };
}

function teamPanel(title: string): HTMLElement {
  return screen.getByText(title).closest(".iv-panel") as HTMLElement;
}

beforeEach(() => {
  vi.mocked(loadSettings).mockReset();
  vi.mocked(getCurrentGameByPuuid).mockReset();
  vi.mocked(getRiotProxyUrl).mockReset().mockReturnValue(null);
  vi.mocked(scoutLivePlayer).mockReset().mockResolvedValue(null);
  vi.mocked(useLiveGame).mockReturnValue({ inGame: false, snapshot: null, reason: "not-running" });
  vi.mocked(recentGamesOf).mockReset().mockResolvedValue(null);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("LiveGameView — configuration errors", () => {
  it("asks for a Riot ID when settings have no PUUID", async () => {
    vi.mocked(loadSettings).mockResolvedValue(null);
    await renderView();
    expect(screen.getByText(/Necesitas configurar tu Riot ID/)).toBeInTheDocument();
    expect(getCurrentGameByPuuid).not.toHaveBeenCalled();
    expect(screen.queryByText(/No estás en partida/)).not.toBeInTheDocument();
  });

  it("asks for an API key in direct mode when apiKey is missing", async () => {
    vi.mocked(loadSettings).mockResolvedValue({ ...CFG, apiKey: "" } as never);
    await renderView();
    expect(screen.getByText(/Necesitas configurar tu Riot API Key/)).toBeInTheDocument();
    expect(getCurrentGameByPuuid).not.toHaveBeenCalled();
  });

  it("does not require an API key when a proxy is configured", async () => {
    vi.mocked(getRiotProxyUrl).mockReturnValue("https://proxy.example");
    const cfg = { ...CFG, apiKey: "" };
    vi.mocked(loadSettings).mockResolvedValue(cfg as never);
    vi.mocked(getCurrentGameByPuuid).mockResolvedValue(null);
    await renderView();
    expect(getCurrentGameByPuuid).toHaveBeenCalledWith(cfg, "my-puuid");
    expect(screen.queryByText(/Riot API Key/)).not.toBeInTheDocument();
  });
});

describe("LiveGameView — states", () => {
  it("shows the searching text while the first load is pending", async () => {
    vi.mocked(loadSettings).mockReturnValue(new Promise(() => {}));
    await renderView();
    expect(screen.getByText("Buscando partida en curso...")).toBeInTheDocument();
    expect(screen.getByTitle("Refrescar")).toBeDisabled();
  });

  it("shows the not-in-game notice when Spectator returns null", async () => {
    vi.mocked(loadSettings).mockResolvedValue(CFG as never);
    vi.mocked(getCurrentGameByPuuid).mockResolvedValue(null);
    await renderView();
    expect(screen.getByText(/No estás en partida ahora mismo/)).toBeInTheDocument();
    expect(screen.queryByText("Buscando partida en curso...")).not.toBeInTheDocument();
    expect(screen.queryByText(/min$/)).not.toBeInTheDocument();
  });

  it("says Riot doesn't share the Practice Tool when the game runs but Spectator has nothing", async () => {
    vi.mocked(loadSettings).mockResolvedValue(CFG as never);
    vi.mocked(getCurrentGameByPuuid).mockResolvedValue(null);
    vi.mocked(useLiveGame).mockReturnValue({
      inGame: true,
      snapshot: { activePlayer: null, allPlayers: [], events: [], gameData: { gameMode: "PRACTICETOOL", gameTime: 60, mapNumber: 11 } },
      reason: "ok",
    } as never);
    await renderView();
    expect(screen.getByTestId("live-not-in-game")).toHaveTextContent("Herramienta de práctica");
    expect(screen.queryByText(/No estás en partida/)).not.toBeInTheDocument();
  });

  it("renders the thrown error and no not-in-game notice", async () => {
    vi.mocked(loadSettings).mockResolvedValue(CFG as never);
    vi.mocked(getCurrentGameByPuuid).mockRejectedValue(new Error("Riot 503"));
    await renderView();
    expect(screen.getByText("Riot 503")).toBeInTheDocument();
    expect(screen.queryByText(/No estás en partida/)).not.toBeInTheDocument();
    expect(screen.getByTitle("Refrescar")).toBeEnabled();
  });
});

describe("LiveGameView — game found", () => {
  it("renders elapsed time, queue and both teams", async () => {
    vi.mocked(loadSettings).mockResolvedValue(CFG as never);
    vi.mocked(getCurrentGameByPuuid).mockResolvedValue(GAME);
    await renderView();

    expect(getCurrentGameByPuuid).toHaveBeenCalledWith(CFG, "my-puuid");
    expect(screen.getByText("12 min")).toBeInTheDocument();
    expect(screen.getByText("SoloQ")).toBeInTheDocument();
    expect(screen.getByTitle("Refrescar")).toHaveTextContent(/actualizado \d+s/);

    const blue = teamPanel("Equipo azul");
    expect(within(blue).getByText("2")).toBeInTheDocument();
    expect(within(blue).getByRole("img", { name: "Aatrox" })).toHaveAttribute("src", "aatrox.png");
    expect(within(blue).getByText("Rafa")).toBeInTheDocument();
    expect(within(blue).getByText("#EUW")).toBeInTheDocument();
    expect(within(blue).getByRole("img", { name: "Destello" })).toBeInTheDocument();
    expect(within(blue).getByRole("img", { name: "Teleportar" })).toBeInTheDocument();
    // Unknown champion -> "#id"; no riotId -> hidden, never a piece of the PUUID.
    expect(within(blue).getByText("#9999")).toBeInTheDocument();
    expect(within(blue).getByText("Jugador oculto")).toBeInTheDocument();
    expect(screen.queryByText(/bbbbbbbb/)).toBeNull();
    // Not my team (my PUUID is not in the game).
    expect(within(blue).queryByText("Tu equipo")).toBeNull();

    const red = teamPanel("Equipo rojo");
    expect(within(red).getByText("1")).toBeInTheDocument();
    expect(within(red).getByText("Lee Sin")).toBeInTheDocument();
    expect(within(red).getByText("Enemy")).toBeInTheDocument();
    expect(within(red).getByRole("img", { name: "Prender" })).toBeInTheDocument();
    expect(within(red).queryByText("Aatrox")).not.toBeInTheDocument();
    // Without the game running on this PC the live columns stay out.
    expect(screen.getByText(/salen cuando la partida corre en este PC/)).toBeInTheDocument();
    expect(screen.queryByText("vs línea")).toBeNull();
  });

  it("clamps negative game length (loading screen) to 0 min", async () => {
    vi.mocked(loadSettings).mockResolvedValue(CFG as never);
    vi.mocked(getCurrentGameByPuuid).mockResolvedValue({ ...GAME, gameLength: -30 });
    await renderView();
    expect(screen.getByText(/^\s*0 min$/)).toBeInTheDocument();
  });
});

describe("LiveGameView — players", () => {
  const mastery = (championId: number, championPoints: number) => ({
    championId,
    championLevel: 7,
    championPoints,
    lastPlayTime: 0,
  });
  const INFO: LivePlayerInfo = {
    rank: { tier: "GOLD", division: "II", lp: 45, wins: 30, losses: 20, hotStreak: true, veteran: false },
    mastery: mastery(266, 250_000),
    top: [mastery(266, 250_000), mastery(64, 40_000)],
    masteryKnown: true,
  };

  it("only labels a confirmed empty rank as unranked", async () => {
    vi.mocked(loadSettings).mockResolvedValue(CFG as never);
    vi.mocked(getCurrentGameByPuuid).mockResolvedValue(GAME);
    vi.mocked(scoutLivePlayer).mockImplementation(async (_cfg, puuid) => ({
      ...INFO, rank: puuid === "aaaaaaaa-blue-1" ? null : undefined,
    }));
    await renderView();
    expect(await screen.findAllByText("Sin clasificar")).toHaveLength(1);
  });

  it("shows rank, win rate, mastery and tags per player; the card opens on click", async () => {
    vi.mocked(loadSettings).mockResolvedValue({ ...CFG, puuid: "aaaaaaaa-blue-1" } as never);
    vi.mocked(getCurrentGameByPuuid).mockResolvedValue(GAME);
    vi.mocked(scoutLivePlayer).mockImplementation(async (_cfg, puuid) => (puuid === "aaaaaaaa-blue-1" ? INFO : null));
    await renderView();
    await act(async () => {});

    expect(scoutLivePlayer).toHaveBeenCalledWith(
      expect.objectContaining({ puuid: "aaaaaaaa-blue-1" }),
      "aaaaaaaa-blue-1",
      266
    );
    const blue = teamPanel("Equipo azul");
    expect(within(blue).getByText("Tu equipo")).toBeInTheDocument();
    expect(within(blue).getByText("Oro II")).toBeInTheDocument();
    expect(within(blue).getByText("60%")).toBeInTheDocument();
    expect(within(blue).getByText("250k pts")).toBeInTheDocument();
    expect(within(blue).getByText("Main")).toBeInTheDocument();
    expect(within(blue).getByText("En racha")).toBeInTheDocument();

    const g = (n: number, championId: number, win: boolean, deaths = 2): RecentGame =>
      ({ matchId: `EUW1_${n}`, championId, win, kills: 5, deaths, assists: 5, endTs: 1000 - n });
    vi.mocked(recentGamesOf).mockResolvedValue([g(1, 266, true), g(2, 266, true), g(3, 266, true), g(4, 64, false), g(5, 266, false)]);
    await act(async () => {
      fireEvent.click(within(blue).getByText("Rafa").closest("button")!);
    });
    const drawer = screen.getByTestId("live-player-drawer");
    // Ranked game: their last games of the same queue.
    expect(recentGamesOf).toHaveBeenCalledWith(expect.objectContaining({ region: "euw1" }), "aaaaaaaa-blue-1", 420);
    expect(drawer).toHaveTextContent("Oro II");
    expect(drawer).toHaveTextContent("Es su campeón principal");
    const onChamp = within(drawer).getByLabelText("Con Aatrox");
    expect(onChamp).toHaveTextContent("4de 5"); // 4 of 5 games on Aatrox
    expect(onChamp).toHaveTextContent("75%");
    expect(onChamp).toHaveTextContent("5.00"); // (20 + 20) / 8
    expect(within(drawer).getByTestId("recent-games").children).toHaveLength(5);
    expect(within(drawer).getByLabelText("Últimas partidas")).toHaveTextContent("3V 2D");
    expect(drawer).toHaveTextContent("Lleva 3 victorias seguidas.");
    expect(drawer).toHaveTextContent("Juega casi siempre Aatrox: 4 de sus últimas 5 partidas.");
    expect(drawer).not.toHaveTextContent("Lleva varias victorias seguidas"); // the rank streak tag says the same
    fireEvent.click(within(drawer).getByRole("button", { name: /op.gg/ }));
    expect(openUrl).toHaveBeenCalledWith("https://op.gg/lol/summoners/euw/Rafa-EUW");

    // Arrows walk the ten: blue team first, then red, and round again.
    await act(async () => {
      fireEvent.click(within(drawer).getByRole("button", { name: "Jugador anterior" }));
    });
    expect(screen.getByTestId("live-player-drawer")).toHaveTextContent("Enemy#KR");
    await act(async () => {
      fireEvent.click(within(screen.getByTestId("live-player-drawer")).getByRole("button", { name: "Jugador siguiente" }));
    });
    expect(screen.getByTestId("live-player-drawer")).toHaveTextContent("Rafa#EUW");
    fireEvent.click(within(screen.getByTestId("live-player-drawer")).getByRole("button", { name: "Cerrar" }));
    expect(screen.queryByTestId("live-player-drawer")).toBeNull();
  });

  it("Profile on a card opens that player's profile on top; closing it comes back here", async () => {
    vi.mocked(loadSettings).mockResolvedValue(CFG as never);
    vi.mocked(getCurrentGameByPuuid).mockResolvedValue(GAME);
    await renderView();
    await act(async () => {
      fireEvent.click(within(teamPanel("Equipo azul")).getByText("Rafa").closest("button")!);
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("live-open-profile"));
    });
    expect(screen.getByTestId("profile-stub")).toHaveTextContent("aaaaaaaa-blue-1 Rafa#EUW");
    expect(screen.queryByTestId("live-player-drawer")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "close-profile" }));
    expect(screen.queryByTestId("profile-stub")).toBeNull();
    expect(screen.getByText("Equipo azul")).toBeInTheDocument();
  });

  it("card without Riot data says so instead of empty numbers", async () => {
    vi.mocked(loadSettings).mockResolvedValue(CFG as never);
    vi.mocked(getCurrentGameByPuuid).mockResolvedValue(GAME);
    await renderView();
    await act(async () => {
      fireEvent.click(within(teamPanel("Equipo rojo")).getByText("Enemy").closest("button")!);
    });
    const drawer = screen.getByTestId("live-player-drawer");
    expect(drawer).toHaveTextContent("Riot no ha devuelto datos de este jugador.");
    expect(drawer).toHaveTextContent("No se han podido leer sus partidas.");
  });

  it("in game on this PC: KDA, item gold and the gold gap with the lane opponent", async () => {
    vi.mocked(loadSettings).mockResolvedValue(CFG as never);
    vi.mocked(getCurrentGameByPuuid).mockResolvedValue(GAME);
    const item = (itemID: number, price: number, count = 1) =>
      ({ itemID, price, count, slot: 0, canUse: false, consumable: false, displayName: `i${itemID}` }) as LiveGameItem;
    const player = (id: string, team: "ORDER" | "CHAOS", items: LiveGameItem[]) =>
      ({
        championName: id,
        rawChampionName: `game_character_displayname_${id}`,
        team,
        position: "TOP",
        items,
        scores: { kills: 3, deaths: 1, assists: 2, creepScore: 98, wardScore: 0 },
      }) as unknown as LiveGamePlayer;
    vi.mocked(useLiveGame).mockReturnValue({
      inGame: true,
      reason: "in-game",
      snapshot: {
        activePlayer: null,
        events: [],
        gameData: { gameMode: "CLASSIC", gameTime: 600, mapNumber: 11 },
        allPlayers: [player("Aatrox", "ORDER", [item(3071, 3100)]), player("LeeSin", "CHAOS", [item(1036, 350, 2)])],
      },
    });
    await renderView();

    const blue = teamPanel("Equipo azul");
    expect(within(blue).getByText("3.1k")).toBeInTheDocument();
    expect(within(blue).getByText("+2.4k")).toBeInTheDocument();
    expect(within(blue).getByText("98 súbditos")).toBeInTheDocument();
    const red = teamPanel("Equipo rojo");
    expect(within(red).getByText("700")).toBeInTheDocument();
    expect(within(red).getByText("−2.4k")).toBeInTheDocument();
    expect(screen.queryByText(/salen cuando la partida corre en este PC/)).toBeNull();
  });
});

describe("LiveGameView — refresh", () => {
  it("re-queries when the refresh button is clicked", async () => {
    vi.mocked(loadSettings).mockResolvedValue(CFG as never);
    vi.mocked(getCurrentGameByPuuid).mockResolvedValueOnce(null).mockResolvedValueOnce(GAME);
    await renderView();
    expect(screen.getByText(/No estás en partida/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTitle("Refrescar"));
    });
    expect(getCurrentGameByPuuid).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Equipo azul")).toBeInTheDocument();
    expect(screen.queryByText(/No estás en partida/)).not.toBeInTheDocument();
  });

  it("keeps the current game visible (no searching text) while a refresh is pending", async () => {
    vi.mocked(loadSettings).mockResolvedValueOnce(CFG as never).mockReturnValueOnce(new Promise(() => {}));
    vi.mocked(getCurrentGameByPuuid).mockResolvedValue(GAME);
    await renderView();
    expect(screen.getByText("Equipo azul")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTitle("Refrescar"));
    });
    expect(screen.getByTitle("Refrescar")).toBeDisabled();
    expect(screen.getByText("Equipo azul")).toBeInTheDocument();
    expect(screen.queryByText("Buscando partida en curso...")).not.toBeInTheDocument();
  });

  it("clears a previous error when a refresh succeeds", async () => {
    vi.mocked(loadSettings).mockResolvedValue(CFG as never);
    vi.mocked(getCurrentGameByPuuid).mockRejectedValueOnce(new Error("Riot 503")).mockResolvedValueOnce(GAME);
    await renderView();
    expect(screen.getByText("Riot 503")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTitle("Refrescar"));
    });
    expect(screen.queryByText("Riot 503")).not.toBeInTheDocument();
    expect(screen.getByText("Equipo azul")).toBeInTheDocument();
  });

  it("auto-refreshes every 30s and stops after unmount", async () => {
    vi.useFakeTimers();
    vi.mocked(loadSettings).mockResolvedValue(CFG as never);
    vi.mocked(getCurrentGameByPuuid).mockResolvedValue(null);
    const { unmount } = await renderView();
    expect(getCurrentGameByPuuid).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(getCurrentGameByPuuid).toHaveBeenCalledTimes(2);

    unmount();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getCurrentGameByPuuid).toHaveBeenCalledTimes(2);
  });

  it("closes on Escape and backdrop click, not on inner click", async () => {
    vi.mocked(loadSettings).mockResolvedValue(CFG as never);
    vi.mocked(getCurrentGameByPuuid).mockResolvedValue(null);
    const { onClose, container } = await renderView();

    fireEvent.click(screen.getByText("Marcador en vivo"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(container.firstChild as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
