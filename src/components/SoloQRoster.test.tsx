import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { clearLobbyScoutCache, RESCOUT_MAX, RESCOUT_MS, useLobbyScout } from "../hooks/useLobbyScout";
import { HISTORY_RETRY_MS, HISTORY_TRIES } from "../services/lobbyScout";
import type { ChampionDb } from "../types/champion";
import { SoloQRoster } from "./SoloQRoster";
import { useDraftStore } from "../state/draftStore";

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
  useDraftStore.getState().reset();
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(["success", "empty", "failure"])("shows four histories before the fifth, preserves draft (%s)", async (result) => {
  const empty = result === "empty";
  vi.useFakeTimers();
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  let release!: () => void;
  const slow = new Promise<void>((resolve) => { release = resolve; });
  api.invoke.mockImplementation(async (_, { path }) => {
    if (!path.includes("/matches?")) return null;
    if (path.includes("/p4/")) {
      await slow;
      if (result === "failure") throw new Error("offline");
    }
    const id = Number(path.match(/\/p(\d)\//)[1]);
    return { games: { games: empty && id === 2 ? [] : [{
      gameDuration: 1000, queueId: 420, participants: [{ championId: 100 + id, stats: { win: true } }],
    }] } };
  });
  function Five() {
    const scout = useLobbyScout({
      gameId: 450, localPlayerCellId: 0, bans: { myTeamBans: [], theirTeamBans: [] },
      myTeam: Array.from({ length: 5 }, (_, cellId) => ({
        cellId, championId: 0, puuid: `p${cellId}`, gameName: `Player${cellId}`,
      })),
      theirTeam: [{ cellId: 5, championId: 0, puuid: "private", nameVisibilityType: "HIDDEN" }],
    }, "p0");
    return <SoloQRoster db={{ champions: {} } as ChampionDb} scout={scout} />;
  }
  useDraftStore.getState().setPick("ally", 0, "14");
  useDraftStore.getState().setBan("enemy", 0, "1");
  const draft = useDraftStore.getState();
  render(<Five />);
  await act(() => vi.advanceTimersByTimeAsync(1));
  const rows = screen.getAllByRole("button");
  expect(rows).toHaveLength(5);
  for (const i of [0, 1, 3]) expect(rows[i]).toHaveTextContent(`#${100 + i}`);
  expect(rows[2]).toHaveTextContent(empty ? "Sin partidas recientes" : "#102");
  expect(rows[4]).toHaveTextContent("Cargando…");
  fireEvent.click(rows[4]);
  const detail = screen.getByRole("article");
  expect(detail).toHaveTextContent("Cargando…");
  release();
  await act(() => vi.advanceTimersByTimeAsync((HISTORY_TRIES - 1) * HISTORY_RETRY_MS + 1));
  expect(screen.getAllByRole("button")[4]).toBe(rows[4]);
  expect(rows[4]).toHaveAttribute("aria-pressed", "true");
  expect(within(detail).getByRole("heading")).toHaveTextContent(result === "failure" ? "Datos no disponibles" : "#104");
  for (const i of [0, 1, 3]) expect(rows[i]).toHaveTextContent(`#${100 + i}`);
  fireEvent.click(rows[2]);
  expect(detail).toHaveTextContent(empty ? "Sin partidas recientes" : "#102");
  expect(detail).not.toHaveTextContent("#104");
  if (empty) expect(detail).not.toHaveTextContent("100%");
  expect(useDraftStore.getState()).toBe(draft);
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
  fireEvent.click(screen.getByRole("button", { name: /Ally/ }));
  expect(screen.getByRole("article")).toHaveTextContent("#3");
  expect(screen.getByRole("button", { name: /Enemy/ })).toHaveTextContent(/8 \/ 80\s*Temporada/);
  expect(screen.getByRole("button", { name: /Slow/ })).toHaveTextContent("Datos no disponibles");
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
  const row = (name: string) => screen.getByRole("button", { name: new RegExp(name) });
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(row("Enemy")).toHaveTextContent(/8 \/ 80\s*Temporada/);
  expect(row("Slow")).toHaveTextContent("Cargando");
  expect(row("Ally")).toHaveTextContent(/8 \/ 120\s*Temporada/);
  fireEvent.click(row("Slow"));
  if (end === "late reply") {
    old = false;
    rerender(<Roster gameId={2} />);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(row("Slow")).toHaveTextContent(/8 \/ 45\s*Temporada/);
  }
  release();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(row("Slow")).toHaveTextContent(end === "failure" ? "Datos no disponibles" : /8 \/ 45\s*Temporada/);
  expect(screen.getByRole("article")).toHaveTextContent(end === "failure" ? "Datos no disponibles" : "#45");
  expect(screen.getByTestId("soloq-roster")).not.toHaveTextContent("999");
  expect(row("Ally")).toHaveTextContent("#120");
  expect(row("Enemy")).toHaveTextContent("#80");
  expect(screen.queryByText("Stale")).not.toBeInTheDocument();
});
