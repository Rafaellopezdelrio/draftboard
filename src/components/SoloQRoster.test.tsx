import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { clearLobbyScoutCache, RESCOUT_MAX, RESCOUT_MS, useLobbyScout } from "../hooks/useLobbyScout";
import { HISTORY_RETRY_MS, HISTORY_TRIES } from "../services/lobbyScout";
import type { ChampionDb } from "../types/champion";
import { SoloQRoster } from "./SoloQRoster";

const api = vi.hoisted(() => ({
  invoke: vi.fn(), season: vi.fn(), account: vi.fn(), ids: vi.fn(), loadMatches: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: api.invoke }));
vi.mock("../services/accountResolve", () => ({ settingsOrDefault: async () => ({ region: "euw1" }) }));
vi.mock("../services/riotApi", () => ({
  getRiotProxyUrl: () => "https://proxy.example",
  getAccountByRiotId: api.account,
  getRecentMatchIds: api.ids,
}));
vi.mock("../services/proxyFetch", () => ({ fetchProxyJson: api.season }));
vi.mock("../services/matchCache", () => ({ loadMatches: api.loadMatches }));
vi.mock("../services/livePlayerHistory", () => ({ OPGG_REGION: { euw1: "euw" } }));

function Roster({ gameId }: { gameId: number }) {
  const scout = useLobbyScout({
    gameId,
    myTeam: [
      { cellId: 2, championId: 0, summonerId: 22, gameName: "Slow" },
      { cellId: 1, championId: 0, puuid: "ally", gameName: "Ally" },
    ],
    theirTeam: [{ cellId: 5, championId: 0, puuid: "enemy", gameName: "Enemy" }],
    localPlayerCellId: 1,
    bans: { myTeamBans: [], theirTeamBans: [] },
  }, "ally");
  return <SoloQRoster db={{ champions: {} } as ChampionDb} scout={scout} />;
}

afterEach(() => {
  clearLobbyScoutCache();
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("retries only the missing ally without repeating Riot matches or either side's season", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  api.invoke.mockImplementation(async (cmd, { path }) => {
    if (cmd === "lcu_summoner_by_id") return { gameName: "Slow", puuid: "slow" };
    if (path.includes("/slow/matches")) throw new Error("history unavailable");
    if (path.endsWith("/puuid/slow")) return {};
    if (path.includes("/summoners/puuid/")) return { gameName: path.split("/").pop(), tagLine: "EUW" };
    return {};
  });
  api.season.mockImplementation(async (url: string) => url.includes("name=enemy")
    ? { soloGames: 80, rankedGames: 80, champions: [{ championId: 99, play: 8, win: 4 }] }
    : { champions: [] });
  api.account.mockResolvedValue({ puuid: "riot-ally" });
  api.ids.mockResolvedValue(["EUW1_1", "EUW1_2", "EUW1_3"]);
  api.loadMatches.mockResolvedValue([1, 2, 3].map((id) => ({
    matchId: `EUW1_${id}`, durationSec: 1800, participants: [{ puuid: "riot-ally", championId: id, win: true }],
  })));
  render(<Roster gameId={3} />);
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(api.loadMatches).toHaveBeenCalledTimes(1);
  const historyWait = (HISTORY_TRIES - 1) * HISTORY_RETRY_MS;
  // React starts the next request only after the retry timer's state update commits.
  for (let i = 0; i < RESCOUT_MAX; i++) {
    await act(() => vi.advanceTimersByTimeAsync(historyWait + RESCOUT_MS));
    expect(api.loadMatches).toHaveBeenCalledTimes(1);
  }
  await act(() => vi.advanceTimersByTimeAsync(historyWait));
  expect(api.invoke.mock.calls.filter(([cmd]) => cmd === "lcu_summoner_by_id")).toHaveLength(1 + RESCOUT_MAX);
  expect(api.loadMatches).toHaveBeenCalledTimes(1);
  expect(api.account).toHaveBeenCalledTimes(1);
  expect(api.ids).toHaveBeenCalledTimes(1);
  expect(api.season).toHaveBeenCalledTimes(2);
  expect(screen.getByText("Ally").closest("li")).toHaveTextContent("#3");
  expect(screen.getByText("Enemy").closest("li")).toHaveTextContent("SoloQ temporada: 80 p.");
  expect(screen.getByText("Slow").closest("li")).toHaveTextContent("Datos de SoloQ no disponibles");
});

it.each(["failure", "late reply"])("keeps ready seasons in the correct rows during a slow lookup and %s", async (end) => {
  vi.useFakeTimers();
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let old = true;
  api.invoke.mockImplementation(async (cmd, { path }) => {
    if (cmd === "lcu_summoner_by_id") {
      if (!old) return { gameName: "Slow", puuid: "new" };
      await gate;
      if (end === "failure") throw new Error("offline");
      return { gameName: "Stale", puuid: "old" };
    }
    if (path.includes("/summoners/puuid/")) return { gameName: path.split("/").pop(), tagLine: "EUW" };
    return {};
  });
  api.season.mockImplementation(async (url: string) => {
    const n = { ally: 120, enemy: 80, new: 45, old: 999 }[new URL(url).searchParams.get("name")!]!;
    return { soloGames: n, rankedGames: n, champions: [{ championId: n, play: 8, win: 4 }] };
  });
  const { rerender } = render(<Roster gameId={1} />);
  const row = (name: string) => screen.getByText(name).closest("li");
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(row("Enemy")).toHaveTextContent("SoloQ temporada: 80 p.");
  expect(row("Slow")).toHaveTextContent("Consultando SoloQ");
  expect(row("Ally")).toHaveTextContent("SoloQ temporada: 120 p.");
  if (end === "late reply") {
    old = false;
    rerender(<Roster gameId={2} />);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(row("Slow")).toHaveTextContent("SoloQ temporada: 45 p.");
  }
  release();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(row("Slow")).toHaveTextContent(end === "failure" ? "Datos de SoloQ no disponibles" : "SoloQ temporada: 45 p.");
  expect(row("Ally")).toHaveTextContent("#120");
  expect(row("Enemy")).toHaveTextContent("#80");
  expect(screen.queryByText("Stale")).not.toBeInTheDocument();
});
