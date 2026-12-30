// ProfileView: hero (name, rank, flex), LP history, and the three tabs —
// games by day, champions table and friends from match-v5.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { ProfileView, filterGames } from "./ProfileView";
import type { ChampionDb } from "../types/champion";
import { recentMatches, type MatchRow } from "../services/matchRepo";
import { getLeagueEntriesByPuuid, getMatchFull, getRecentMatchIds, getSummonerByPuuid, getTopMasteries, type MatchFull } from "../services/riotApi";
import { loadGameMates } from "../services/friends";
import { loadSettings } from "../services/settingsRepo";
import { recordLp } from "../services/lpHistory";
import { lcuPreviousSeason } from "../services/lcuPersonalData";
import { getCurrentSummoner } from "../services/lcuService";
import { __testOnly_resetMatchCache } from "../services/matchCache";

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
vi.mock("../services/riotApi", async (orig) => ({
  summaryOf: (await orig<typeof import("../services/riotApi")>()).summaryOf,
  getRiotProxyUrl: () => "https://proxy.example",
  getSummonerByPuuid: vi.fn(async () => ({ profileIconId: 29, summonerLevel: 412 })),
  getLeagueEntriesByPuuid: vi.fn(async () => []),
  getTopMasteries: vi.fn(async () => []),
  getRecentMatchIds: vi.fn(async () => []),
  getMatchFull: vi.fn(async () => {
    throw new Error("offline");
  }),
}));
vi.mock("../services/lcuPersonalData", async (orig) => ({
  ...(await orig<typeof import("../services/lcuPersonalData")>()),
  lcuPreviousSeason: vi.fn(async () => ({ solo: null, flex: null })),
}));
// Our score: "me" is the best of the game.
vi.mock("../engine/gpiEngine", async (orig) => ({
  ...(await orig<typeof import("../engine/gpiEngine")>()),
  computeGpi: vi.fn((_m: unknown, puuid: string) => ({ total: puuid === "me" ? 82 : 60 })),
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
    __testOnly_resetMatchCache();
    vi.mocked(getMatchFull).mockReset().mockRejectedValue(new Error("offline"));
    vi.mocked(lcuPreviousSeason).mockReset().mockResolvedValue({ solo: null, flex: null });
    vi.mocked(getCurrentSummoner).mockReset().mockResolvedValue(null);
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
    // The emblem shines in the rank colour, as on the home card.
    expect(within(hero).getByTestId("profile-emblem")).toBeInTheDocument();
    expect(hero).toHaveTextContent("Jungla");
    expect(getSummonerByPuuid).toHaveBeenCalled();
  });

  it("falls back to the rank the app already knows", async () => {
    vi.mocked(getLeagueEntriesByPuuid).mockRejectedValue(new Error("offline"));
    render(<ProfileView {...props} />);
    const hero = await screen.findByTestId("profile-hero");
    expect(await within(hero).findByText(/Oro II/)).toBeInTheDocument();
  });

  it("a failed read: says so, and dates the remembered rank and masteries", async () => {
    vi.mocked(getLeagueEntriesByPuuid).mockRejectedValue(new Error("offline"));
    render(<ProfileView {...props} rankSavedAt={Date.now() - 5 * 3_600_000} />);
    expect(await screen.findByTestId("profile-incomplete")).toHaveTextContent("No se han podido leer todos los datos");
    expect(screen.getByTestId("profile-hero")).toHaveTextContent("Oro II");
    expect(screen.getByTestId("profile-rank-saved")).toHaveTextContent("Guardado hace 5 h");
  });

  it("own rank that couldn't be read: says so instead of asking to open the client", async () => {
    vi.mocked(getLeagueEntriesByPuuid).mockRejectedValue(new Error("offline"));
    render(<ProfileView {...props} rank={null} rankMissing="unread" />);
    expect(await screen.findByTestId("profile-incomplete")).toBeInTheDocument();
    expect(screen.getByTestId("profile-hero")).toHaveTextContent("No se ha podido leer el rango ahora mismo.");
    expect(screen.getByTestId("profile-hero")).not.toHaveTextContent("Abre el cliente");
  });

  it("everything read: no notice and no date", async () => {
    render(<ProfileView {...props} />);
    await screen.findByText(/Riot no guarda tu LP de antes/);
    expect(screen.queryByTestId("profile-incomplete")).toBeNull();
    expect(screen.queryByTestId("profile-rank-saved")).toBeNull();
  });

  it("changing account with the server down never keeps the other account's rank", async () => {
    vi.mocked(getLeagueEntriesByPuuid).mockResolvedValueOnce([
      { queueType: "RANKED_SOLO_5x5", tier: "DIAMOND", rank: "IV", leaguePoints: 12, wins: 30, losses: 20 },
    ] as never);
    const view = render(<ProfileView {...props} rank={null} />);
    expect(await within(await screen.findByTestId("profile-hero")).findByText(/Diamante IV/)).toBeInTheDocument();
    vi.mocked(getLeagueEntriesByPuuid).mockRejectedValue(new Error("offline"));
    vi.mocked(loadSettings).mockResolvedValue({ apiKey: "", region: "euw1", riotIdName: "Smurf", riotIdTag: "EUW", puuid: "smurf" });
    act(() => void window.dispatchEvent(new Event("draftboard:account-changed")));
    await waitFor(() => expect(screen.getByTestId("profile-hero")).toHaveTextContent("Smurf#EUW"));
    expect(screen.getByTestId("profile-hero")).not.toHaveTextContent("Diamante");
    view.unmount();
    vi.mocked(loadSettings).mockResolvedValue({ apiKey: "", region: "euw1", riotIdName: "Rafa", riotIdTag: "EUW", puuid: "me" });
  });

  it("another player with the server down: unknown, not unranked nor without games", async () => {
    for (const f of [getLeagueEntriesByPuuid, getTopMasteries, getRecentMatchIds, getSummonerByPuuid]) vi.mocked(f as () => Promise<unknown>).mockRejectedValueOnce(new Error("offline"));
    render(<ProfileView db={db} player={{ puuid: "other", name: "Otro", tag: "KR1" }} onClose={() => {}} />);
    expect(await screen.findByTestId("profile-incomplete")).toBeInTheDocument();
    expect(screen.getByTestId("profile-hero")).toHaveTextContent("No se ha podido leer el rango ahora mismo.");
    expect(screen.getByTestId("profile-hero")).not.toHaveTextContent("Sin clasificar");
    expect(screen.getByText("No se han podido leer sus partidas ahora mismo.")).toBeInTheDocument();
  });

  it("explains the empty LP chart, then draws it once there are points", async () => {
    const { unmount } = render(<ProfileView {...props} />);
    expect(await screen.findByText(/Riot no guarda tu LP de antes/)).toBeInTheDocument();
    unmount();
    recordLp("me", "solo", { tier: "GOLD", division: "II", lp: 20 }, new Date(2026, 9, 24).getTime());
    recordLp("me", "solo", { tier: "GOLD", division: "II", lp: 45 }, new Date(2026, 9, 25).getTime());
    render(<ProfileView {...props} />);
    const lp = await screen.findByTestId("lp-history");
    // The empty section mounts before the account's LP history loads.
    expect(await within(lp).findByText("+25")).toBeVisible();
    expect(lp).toHaveTextContent("1 cambio");
    expect(lp.querySelector("svg path")).not.toBeNull();
  });

  it("the LP chart stops at the last read whose season is proved, and doesn't call it a new season", async () => {
    const day = (d: number) => new Date(2026, 9, d).getTime(), rank = { tier: "GOLD", division: "II" };
    recordLp("me", "solo", { ...rank, lp: 20, wins: 2, losses: 2, seasonId: 11 }, day(1));
    recordLp("me", "solo", { ...rank, lp: 77, wins: 5, losses: 2 }, day(5));
    const first = render(<ProfileView {...props} />);
    expect(await screen.findByText(/Riot no guarda tu LP de antes/)).toBeInTheDocument();
    expect(screen.getByTestId("lp-history")).not.toHaveTextContent("temporada nueva");
    first.unmount();
    localStorage.clear();
    recordLp("me", "solo", { ...rank, lp: 20, wins: 2, losses: 2, seasonId: 11 }, day(1));
    recordLp("me", "solo", { ...rank, lp: 45, wins: 3, losses: 2, seasonId: 11 }, day(2));
    recordLp("me", "solo", { ...rank, lp: 77, wins: 5, losses: 2 }, day(5));
    render(<ProfileView {...props} />);
    const lp = await screen.findByTestId("lp-history");
    expect(await within(lp).findByText("+25")).toBeVisible();
    expect(lp).toHaveTextContent("1 cambio");
    // Two points, 20 and 45, drawn from the lower left to the upper right.
    expect(lp.querySelectorAll("svg path")[1].getAttribute("d")).toMatch(/^M0\.0,(?!6\.0)\S+ L268\.0,\S+$/);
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
      // Another day: a friend comes back, a random from one evening does not.
      { matchId: "2", win: true, endTs: Date.now() - 2 * 86_400_000, mates: [{ puuid: "ana", riotId: "Ana#EUW", championId: 238 }] },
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

  it("a game's row gets items, spells, kill participation, damage, labels and our score once its details arrive", async () => {
    const row = match();
    vi.mocked(recentMatches).mockResolvedValue([row]);
    vi.mocked(getMatchFull).mockResolvedValue({
      matchId: row.matchId,
      durationSec: 1800,
      endTsMs: 0,
      queueId: 420,
      teams: [],
      participants: [
        { puuid: "me", championId: 64, teamId: 100, position: "JUNGLE", kills: 7, deaths: 3, assists: 11, items: [3071, 0, 0, 0, 0, 0, 3364], summoner1Id: 11, summoner2Id: 4, perks: null, totalDamageDealtToChampions: 18200, goldEarned: 12000 },
        { puuid: "ally", championId: 238, teamId: 100, position: "MIDDLE", kills: 13, deaths: 2, assists: 4, items: [], totalDamageDealtToChampions: 9000, goldEarned: 11000 },
        { puuid: "opp", championId: 238, teamId: 200, position: "JUNGLE", kills: 2, deaths: 9, assists: 1, items: [], totalDamageDealtToChampions: 5000, goldEarned: 8000 },
      ],
    } as unknown as MatchFull);
    render(<ProfileView {...props} />);
    const game = await screen.findByTestId("profile-game");
    expect(await within(game).findByText("Más daño")).toBeInTheDocument();
    expect(game).toHaveTextContent("90% KP"); // (7 + 11) / 20 team kills
    expect(game).toHaveTextContent("18,2k de daño");
    expect(game).toHaveTextContent("8.2");
    expect(game).toHaveTextContent("MVP");
    expect(game.querySelector('img[src$="/item/3071.png"]')).not.toBeNull();
    expect(getMatchFull).toHaveBeenCalledTimes(1);
  });

  it("E4 keeps an older hidden Flex loss in the LP calculation beyond the 300-game profile", async () => {
    const now = Date.now();
    const first = now - 7 * 86400000;
    recordLp("me", "flex", { tier: "SILVER", division: "I", lp: 15 }, first);
    recordLp("me", "flex", { tier: "SILVER", division: "II", lp: 83 }, now);
    const loss = match({ queueId: 440, win: false, gameEndTimestampMs: now - 60000 });
    const older = match({ queueId: 440, win: false, gameEndTimestampMs: first + 60000 });
    const filler = Array.from({ length: 299 }, (_, i) =>
      match({ queueId: 450, gameEndTimestampMs: now - (i + 2) * 60000 }));
    vi.mocked(recentMatches).mockResolvedValueOnce([loss, ...filler]).mockResolvedValue([loss, older]);
    render(<ProfileView {...props} />);
    const rows = await screen.findAllByTestId("profile-game");
    expect(rows[0]).not.toHaveTextContent("−32 LP");
    expect(recentMatches).toHaveBeenCalledWith(null, { queueId: 440, since: first });
  });

  it("S11 preserves a cumulative Flex loss across visits without charging it to one game", async () => {
    const now = Date.now();
    const day = 86_400_000;
    recordLp("me", "flex", { tier: "GOLD", division: "IV", lp: 50 }, now - 30 * day);
    recordLp("me", "flex", { tier: "SILVER", division: "IV", lp: 0 }, now - day);
    vi.mocked(recentMatches).mockResolvedValue([match({ queueId: 440, win: false, gameEndTimestampMs: now - 2 * day })]);
    render(<ProfileView {...props} />);
    const row = await screen.findByTestId("profile-game");
    expect(row).not.toHaveTextContent("−450 LP");
    const chart = screen.getByTestId("lp-history");
    fireEvent.click(within(chart).getByRole("button", { name: /Flex/ }));
    expect(chart).toHaveTextContent("−450 LP");
    expect(chart.querySelector("svg path")).not.toBeNull();
  });

  it("S10 shows zero for the confirmed floor loss, +38 for the win and +38 overall", async () => {
    const end = Date.now() - 3_600_000;
    const floor = { tier: "IRON", division: "IV", lp: 0, seasonId: 8 };
    recordLp("me", "solo", floor, end - 5000);
    recordLp("me", "solo", floor, end + 1000);
    recordLp("me", "solo", { ...floor, lp: 38 }, end + 3_000_000);
    vi.mocked(recentMatches).mockResolvedValue([
      match({ gameEndTimestampMs: end + 2_900_000 }),
      match({ gameEndTimestampMs: end, win: false }),
    ]);
    render(<ProfileView {...props} />);
    const rows = await screen.findAllByTestId("profile-game");
    expect(screen.getByTestId("lp-history")).toHaveTextContent("+38 LP");
    expect(within(rows[0]).getByText("+38 LP")).toBeVisible();
    expect(within(rows[1]).getByText("0 LP")).toBeVisible();
  });

  it("starts LP progress at placement and keeps Flex separate", async () => {
    const end = Date.now() - 3_600_000;
    recordLp("me", "flex", { tier: "SILVER", division: "I", lp: 15 }, end - 5000);
    recordLp("me", "flex", { tier: "SILVER", division: "I", lp: 35 }, end - 4000);
    recordLp("me", "solo", { tier: "GOLD", division: "II", lp: 40 }, end - 3000);
    recordLp("me", "solo", { tier: "IRON", division: "IV", lp: 0 }, end + 1000);
    recordLp("me", "solo", { tier: "IRON", division: "IV", lp: 38 }, end + 3_000_000);
    vi.mocked(recentMatches).mockResolvedValue([
      match({ gameEndTimestampMs: end + 2_900_000 }),
      match({ gameEndTimestampMs: end, win: false }),
    ]);
    render(<ProfileView {...props} />);
    const rows = await screen.findAllByTestId("profile-game");
    const chart = screen.getByTestId("lp-history");
    expect.soft(chart).toHaveTextContent("+38");
    expect.soft(chart).toHaveTextContent("1 cambio");
    expect.soft(chart).not.toHaveTextContent("Oro II");
    expect(rows[0]).toHaveTextContent("+38 LP");
    expect.soft(rows[1]).not.toHaveTextContent(/[−+]\d+ LP/);
    fireEvent.click(within(chart).getByRole("button", { name: /Flex/ }));
    expect(chart).toHaveTextContent("+20");
  });

  it("shows the LP won in a ranked game, from the points kept around it", async () => {
    const end = Date.now() - 20 * 60_000;
    vi.mocked(recentMatches).mockResolvedValue([match({ gameEndTimestampMs: end })]);
    recordLp("me", "solo", { tier: "GOLD", division: "II", lp: 20 }, end - 10 * 60_000);
    recordLp("me", "solo", { tier: "GOLD", division: "II", lp: 41 }, end + 5 * 60_000);
    render(<ProfileView {...props} />);
    // once on the game, once on its day header
    expect(await screen.findAllByText("+21 LP")).toHaveLength(2);
    expect(within(screen.getByTestId("profile-game")).getByText("+21 LP")).toBeInTheDocument();
  });

  it("keeps the day's Solo/Duo and Flex LP apart, and says why when one is not known", async () => {
    const end = new Date().setHours(0, 0, 0, 0) - 6 * 3_600_000; // yesterday, 18:00
    vi.mocked(recentMatches).mockResolvedValue([
      match({ matchId: "s2", gameEndTimestampMs: end }),
      match({ matchId: "f1", queueId: 440, gameEndTimestampMs: end - 3_600_000 }),
      match({ matchId: "aram", queueId: 450, gameEndTimestampMs: end - 2 * 3_600_000 }),
      match({ matchId: "s1", win: false, gameEndTimestampMs: end - 3 * 3_600_000 }),
    ]);
    const gold = { tier: "GOLD", division: "II" };
    recordLp("me", "solo", { ...gold, lp: 40 }, end - 5 * 3_600_000);
    recordLp("me", "solo", { ...gold, lp: 43 }, end + 60_000);
    const { unmount } = render(<ProfileView {...props} />);
    expect(await screen.findByTestId("day-lp-solo")).toHaveTextContent("Solo/Dúo +3 LP");
    expect(within(screen.getByTestId("day-lp-flex")).getByTestId("lp-none")).toBeInTheDocument();
    // The +3 is the day's, not of either game.
    const rows = screen.getAllByTestId("profile-game");
    expect(within(rows[0]).getByTestId("lp-none")).toHaveAccessibleName(/Riot no lo da por partida/);
    expect(within(rows[2]).queryByTestId("lp-none")).toBeNull(); // ARAM has no LP to miss
    expect(rows[2]).not.toHaveTextContent("LP");
    unmount();
  });

  it("lists the accounts used on this PC and switches between them", async () => {
    localStorage.setItem(
      "draftboard:my-accounts",
      JSON.stringify([{ puuid: "smurf", name: "Smurfy", tag: "EUW", region: "euw1" }]),
    );
    render(<ProfileView {...props} />);
    const pick = await screen.findByRole("combobox", { name: "Cuentas" });
    expect(within(pick).getByText("Smurfy#EUW")).toBeInTheDocument();
    expect(within(pick).getByText("Rafa#EUW")).toBeInTheDocument();
  });

  it("another account in the client: neither its name, its level nor its last season", async () => {
    vi.mocked(getCurrentSummoner).mockResolvedValue({ puuid: "x", gameName: "Otra", tagLine: "EUW", summonerLevel: 777 });
    vi.mocked(getSummonerByPuuid).mockRejectedValueOnce(new Error("offline"));
    vi.mocked(lcuPreviousSeason).mockResolvedValue({ solo: { tier: "SILVER", division: "III", peakTier: "GOLD", peakDivision: "IV" }, flex: null });
    render(<ProfileView {...props} />);
    const hero = await screen.findByTestId("profile-hero");
    await waitFor(() => expect(hero).toHaveTextContent("Rafa#EUW"));
    expect(hero).not.toHaveTextContent(/Otra|777/);
    expect(screen.queryByTestId("lp-last-season")).toBeNull();
    expect([...store.values()].join()).not.toContain("Otra");
  });

  it("last season's rank from the client, with its peak", async () => {
    vi.mocked(getCurrentSummoner).mockResolvedValue({ puuid: "x", gameName: "Rafa", tagLine: "EUW" });
    vi.mocked(lcuPreviousSeason).mockResolvedValue({
      solo: { tier: "SILVER", division: "III", peakTier: "GOLD", peakDivision: "IV" },
      flex: null,
    });
    render(<ProfileView {...props} />);
    const season = await screen.findByTestId("lp-last-season");
    expect(season).toHaveTextContent("Temporada pasada");
    expect(season).toHaveTextContent("Plata III");
    expect(season).toHaveTextContent("máx. Oro IV");
    fireEvent.click(screen.getByRole("button", { name: "Flexible" }));
    expect(screen.queryByTestId("lp-last-season")).toBeNull();
  });

  it("another player's profile: their games and rank from Riot, nothing that is only the user's", async () => {
    vi.mocked(recentMatches).mockClear();
    vi.mocked(lcuPreviousSeason).mockClear();
    vi.mocked(getRecentMatchIds).mockResolvedValue(["EUW1_900"]);
    vi.mocked(getTopMasteries).mockResolvedValue([{ championId: 238, championLevel: 7, championPoints: 250000 }] as never);
    vi.mocked(getLeagueEntriesByPuuid).mockResolvedValue([
      { queueType: "RANKED_SOLO_5x5", tier: "DIAMOND", rank: "IV", leaguePoints: 12, wins: 30, losses: 20 },
    ] as never);
    vi.mocked(getMatchFull).mockResolvedValue({
      matchId: "EUW1_900",
      durationSec: 1800,
      endTsMs: Date.now() - 3600_000,
      queueId: 420,
      teams: [],
      participants: [
        { puuid: "other", championId: 238, teamId: 100, position: "MIDDLE", win: true, kills: 9, deaths: 1, assists: 6, cs: 250, items: [], totalDamageDealtToChampions: 25000, goldEarned: 14000 },
        { puuid: "opp", championId: 64, teamId: 200, position: "MIDDLE", win: false, kills: 1, deaths: 9, assists: 0, cs: 150, items: [], totalDamageDealtToChampions: 8000, goldEarned: 8000 },
      ],
    } as unknown as MatchFull);
    render(<ProfileView db={db} player={{ puuid: "other", name: "Faker", tag: "KR1" }} onClose={() => {}} />);
    const hero = await screen.findByTestId("profile-hero");
    expect(await within(hero).findByText(/Diamante IV/)).toBeInTheDocument();
    expect(hero).toHaveTextContent("Faker#KR1");
    expect(within(hero).queryByText("Tú")).toBeNull();
    const game = await screen.findByTestId("profile-game");
    expect(game.querySelector('img[src="icon/Zed.png"]')).not.toBeNull();
    expect(getRecentMatchIds).toHaveBeenCalledWith(expect.anything(), "other", 20);
    // No LP history, last season or friends: those come from the user's own account.
    expect(screen.queryByTestId("lp-history")).toBeNull();
    expect(screen.queryByRole("tab", { name: /Amigos/ })).toBeNull();
    expect(recentMatches).not.toHaveBeenCalled();
    expect(lcuPreviousSeason).not.toHaveBeenCalled();
    // Someone else's games stay in memory, not on this PC.
    expect(localStorage.getItem("draftboard:match:EUW1_900")).toBeNull();
  });

  it("copies the Riot ID", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<ProfileView {...props} />);
    fireEvent.click(await screen.findByRole("button", { name: "Copiar Riot ID" }));
    expect(writeText).toHaveBeenCalledWith("Rafa#EUW");
    expect(await screen.findByText("Copiado")).toBeInTheDocument();
  });

  it("filters the games by role and champion, and shows the target under each number", async () => {
    vi.mocked(recentMatches).mockResolvedValue([
      match({ championId: 238, position: "MIDDLE" }),
      match(),
      match({ win: false }),
    ]);
    render(<ProfileView {...props} />);
    await screen.findByTestId("profile-games");
    expect(screen.getAllByTestId("profile-game")).toHaveLength(3);
    expect(screen.getByTestId("profile-perf")).toHaveTextContent("objetivo");
    fireEvent.click(within(screen.getByRole("group", { name: "Rol" })).getByRole("button", { name: "Mid" }));
    expect(screen.getAllByTestId("profile-game")).toHaveLength(1);
    fireEvent.click(within(screen.getByRole("group", { name: "Rol" })).getByRole("button", { name: "Todos" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Campeón" }), { target: { value: "64" } });
    expect(screen.getAllByTestId("profile-game")).toHaveLength(2);
    fireEvent.change(screen.getByRole("combobox", { name: "Campeón" }), { target: { value: "238" } });
    fireEvent.click(within(screen.getByRole("group", { name: "Rol" })).getByRole("button", { name: "Top" }));
    expect(screen.getByText("Ninguna partida con estos filtros.")).toBeInTheDocument();
  });
});

describe("filterGames", () => {
  const a = match({ kills: 2, deaths: 4, assists: 2, cs: 100 });
  const b = match({ kills: 10, deaths: 1, assists: 5, cs: 300, position: "MIDDLE", championId: 238 });
  const c = match({ kills: 5, deaths: 5, assists: 5, cs: 200, queueId: 450, position: "" });
  const all = [a, b, c];
  it("queue, role and champion together; newest first by default", () => {
    expect(filterGames(all, "all", { role: "all", champ: 0, sort: "recent" })).toEqual([a, b, c]);
    expect(filterGames(all, "solo", { role: "MIDDLE", champ: 0, sort: "recent" })).toEqual([b]);
    expect(filterGames(all, "all", { role: "all", champ: 64, sort: "recent" })).toEqual([a, c]);
  });
  it("best KDA or most CS per minute first", () => {
    expect(filterGames(all, "all", { role: "all", champ: 0, sort: "kda" })).toEqual([b, c, a]);
    expect(filterGames(all, "all", { role: "all", champ: 0, sort: "csMin" })).toEqual([b, c, a]);
  });
});
