// ProfileView: hero (name, rank, flex), LP history, and the three tabs —
// games by day, champions table and friends from match-v5.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { ProfileView } from "./ProfileView";
import type { ChampionDb } from "../types/champion";
import { recentMatches, type MatchRow } from "../services/matchRepo";
import { getLeagueEntriesByPuuid, getSummonerByPuuid } from "../services/riotApi";
import { loadGameMates } from "../services/friends";
import { recordLp } from "../services/lpHistory";

// The test DOM has no localStorage here: a plain in-memory one.
const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

vi.mock("../services/matchRepo", () => ({ recentMatches: vi.fn(async () => []) }));
vi.mock("../services/personalDataSync", () => ({ MATCHES_SYNCED_EVENT: "draftboard:matches-synced" }));
vi.mock("../services/accountResolve", () => ({ ACCOUNT_CHANGED_EVENT: "draftboard:account-changed", resolveAccount: vi.fn(async () => null) }));
vi.mock("../services/settingsRepo", () => ({
  loadSettings: vi.fn(async () => ({ apiKey: "", region: "euw1", riotIdName: "Rafa", riotIdTag: "EUW", puuid: "me" })),
}));
vi.mock("../services/lcuService", () => ({ getCurrentSummoner: vi.fn(async () => null) }));
vi.mock("../services/riotApi", () => ({
  getRiotProxyUrl: () => "https://proxy.example",
  getSummonerByPuuid: vi.fn(async () => ({ profileIconId: 29, summonerLevel: 412 })),
  getLeagueEntriesByPuuid: vi.fn(async () => []),
}));
vi.mock("../services/friends", async (orig) => ({
  ...(await orig<typeof import("../services/friends")>()),
  loadGameMates: vi.fn(async () => []),
}));

const db = {
  patch: "16.1.1",
  champions: {
    "64": { key: "64", id: "LeeSin", name: "Lee Sin", iconUrl: "icon/LeeSin.png", splashUrl: "splash/LeeSin.jpg" },
    "238": { key: "238", id: "Zed", name: "Zed", iconUrl: "icon/Zed.png", splashUrl: "splash/Zed.jpg" },
  },
} as unknown as ChampionDb;

let n = 0;
const match = (over: Partial<MatchRow> = {}): MatchRow => ({
  matchId: `EUW1_${++n}`,
  championId: 64,
  win: true,
  kills: 7,
  deaths: 3,
  assists: 11,
  cs: 180,
  durationSec: 30 * 60,
  gameEndTimestampMs: Date.now() - 20 * 60_000,
  queueId: 420,
  position: "JUNGLE",
  opponentChampionId: 238,
  visionScore: 40,
  goldEarned: 12000,
  ...over,
});

const props = {
  db,
  rank: { tier: "GOLD", division: "II", lp: 45, wins: 26, losses: 27 },
  masteries: [],
  onClose: () => {},
};

describe("ProfileView", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(recentMatches).mockResolvedValue([]);
    vi.mocked(getLeagueEntriesByPuuid).mockResolvedValue([]);
    vi.mocked(loadGameMates).mockResolvedValue([]);
  });

  it("shows name, level and the Solo/Duo and Flex ranks from Riot", async () => {
    vi.mocked(recentMatches).mockResolvedValue([match()]);
    vi.mocked(getLeagueEntriesByPuuid).mockResolvedValue([
      { queueType: "RANKED_SOLO_5x5", tier: "EMERALD", rank: "II", leaguePoints: 73, wins: 60, losses: 55 },
      { queueType: "RANKED_FLEX_SR", tier: "PLATINUM", rank: "III", leaguePoints: 2, wins: 13, losses: 12 },
    ] as never);
    render(<ProfileView {...props} />);
    const hero = await screen.findByTestId("profile-hero");
    expect(await within(hero).findByText(/Esmeralda II/)).toBeInTheDocument();
    expect(hero).toHaveTextContent("Rafa#EUW");
    expect(hero).toHaveTextContent("412");
    expect(hero).toHaveTextContent("73 LP");
    expect(hero).toHaveTextContent("60V 55D · 52%");
    expect(hero).toHaveTextContent("Platino III");
    expect(hero).toHaveTextContent("Jungla");
    expect(getSummonerByPuuid).toHaveBeenCalled();
  });

  it("falls back to the rank the app already knows", async () => {
    vi.mocked(getLeagueEntriesByPuuid).mockRejectedValue(new Error("offline"));
    render(<ProfileView {...props} />);
    const hero = await screen.findByTestId("profile-hero");
    expect(await within(hero).findByText(/Oro II/)).toBeInTheDocument();
  });

  it("explains the empty LP chart, then draws it once there are points", async () => {
    const { unmount } = render(<ProfileView {...props} />);
    expect(await screen.findByText(/Riot no guarda tu LP de antes/)).toBeInTheDocument();
    unmount();
    recordLp("me", "solo", { tier: "GOLD", division: "II", lp: 20 }, new Date(2026, 9, 24).getTime());
    recordLp("me", "solo", { tier: "GOLD", division: "II", lp: 45 }, new Date(2026, 9, 25).getTime());
    render(<ProfileView {...props} />);
    const lp = await screen.findByTestId("lp-history");
    expect(lp).toHaveTextContent("+25");
    expect(lp).toHaveTextContent("1 cambio");
    expect(lp.querySelector("svg path")).not.toBeNull();
  });

  it("groups games by day with the day's record and the lane opponent", async () => {
    const yesterday = Date.now() - 26 * 3600_000;
    vi.mocked(recentMatches).mockResolvedValue([
      match({ win: true }),
      match({ win: false, gameEndTimestampMs: yesterday - 1000 }),
    ]);
    render(<ProfileView {...props} />);
    const games = await screen.findByTestId("profile-games");
    expect(games).toHaveTextContent("Rendimiento");
    expect(within(games).getAllByAltText("Zed").length).toBe(2);
    expect(within(games).getByText("Victoria · 30:00", { exact: false })).toBeInTheDocument();
  });

  it("lists every champion in the champions tab", async () => {
    vi.mocked(recentMatches).mockResolvedValue([match(), match(), match({ championId: 238, win: false })]);
    render(<ProfileView {...props} />);
    fireEvent.click(await screen.findByRole("tab", { name: /Campeones/ }));
    const tab = await screen.findByTestId("profile-champions");
    expect(tab).toHaveTextContent("3 partidas");
    expect(within(tab).getByRole("table")).toHaveTextContent("Lee Sin");
    expect(within(tab).getByRole("table")).toHaveTextContent("Zed");
  });

  it("reads teammates only when the friends tab opens", async () => {
    vi.mocked(recentMatches).mockResolvedValue([match(), match(), match()]);
    vi.mocked(loadGameMates).mockResolvedValue([
      { matchId: "1", win: true, endTs: Date.now(), mates: [{ puuid: "ana", riotId: "Ana#EUW", championId: 238 }] },
      { matchId: "2", win: true, endTs: Date.now(), mates: [{ puuid: "ana", riotId: "Ana#EUW", championId: 238 }] },
      { matchId: "3", win: false, endTs: Date.now(), mates: [{ puuid: "solo1", championId: 64 }] },
    ]);
    render(<ProfileView {...props} />);
    await screen.findByTestId("profile-games");
    expect(loadGameMates).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: /Amigos/ }));
    const tab = await screen.findByTestId("profile-friends");
    expect(tab).toHaveTextContent("Ana#EUW");
    expect(tab).toHaveTextContent("100%");
    expect(tab).toHaveTextContent("+100 pts frente a solo");
  });
});
