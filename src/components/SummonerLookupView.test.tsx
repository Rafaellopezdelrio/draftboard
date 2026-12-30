// SummonerLookupView contract:
//   - Search is gated on a Riot key OR a configured proxy; settings fall back
//     to an euw1 default when none are stored.
//   - Secondary endpoints (summoner, masteries, match ids, league entries,
//     individual matches) degrade to "could not be read" instead of failing the
//     lookup, and never to "unranked" or "no data", which would be made up.
//   - Profile: SOLO queue entry wins over flex, rank in words, the ranked
//     season in one line, rank emblem only for known tiers, streak from the
//     newest games, mastery tiles in words, Perfil's game rows with the run
//     of results on top, op.gg link built from the tag.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, within } from "@testing-library/react";
import { SummonerLookupView, serverFromTag } from "./SummonerLookupView";
import type { ChampionDb } from "../types/champion";
import type {
  ChampionMasteryDto,
  LeagueEntryDto,
  MatchFull,
  MatchParticipant,
} from "../services/riotApi";

vi.mock("../services/riotApi", async (importOriginal) => ({
  // The real row builder: the view turns each game into Perfil's row.
  summaryOf: (await importOriginal<typeof import("../services/riotApi")>()).summaryOf,
  getAccountByRiotId: vi.fn(),
  getSummonerByPuuid: vi.fn(),
  getLeagueEntriesByPuuid: vi.fn(),
  getTopMasteries: vi.fn(),
  getRecentMatchIds: vi.fn(),
  getMatchFull: vi.fn(),
  getRiotProxyUrl: vi.fn(),
  RiotNotFoundError: class RiotNotFoundError extends Error {},
}));

// isTauri() is true under setup.ts, so the real loadSettings would hit the
// mocked SQL plugin; stub it to control the stored Riot config directly.
vi.mock("../services/settingsRepo", () => ({
  loadSettings: vi.fn(),
}));

import { loadSettings } from "../services/settingsRepo";
import {
  getAccountByRiotId,
  getSummonerByPuuid,
  getLeagueEntriesByPuuid,
  getTopMasteries,
  getRecentMatchIds,
  getMatchFull,
  getRiotProxyUrl,
} from "../services/riotApi";

const PUUID = "puuid-123";

function champ(key: string, name: string) {
  return {
    key,
    id: name.replace(/\s/g, ""),
    name,
    iconUrl: `https://cdn.test/icon/${key}.png`,
    splashUrl: `https://cdn.test/splash/${key}.jpg`,
    roles: [],
    tags: [],
  };
}

const db = {
  patch: "16.10.1",
  champions: {
    "266": champ("266", "Aatrox"),
    "103": champ("103", "Ahri"),
    "64": champ("64", "Lee Sin"),
  },
  counters: [],
  meta: [],
  fetchedAt: 0,
} as unknown as ChampionDb;

function league(over: Partial<LeagueEntryDto> = {}): LeagueEntryDto {
  return {
    queueType: "RANKED_SOLO_5x5",
    tier: "GOLD",
    rank: "II",
    leaguePoints: 45,
    wins: 60,
    losses: 40,
    hotStreak: false,
    veteran: false,
    freshBlood: false,
    ...over,
  };
}

function mastery(championId: number, championLevel: number, championPoints: number): ChampionMasteryDto {
  return { championId, championLevel, championPoints, lastPlayTime: 0 };
}

interface MeOver {
  championId: number;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
}

function matchFull(id: string, me: MeOver | null, durationSec = 1800): MatchFull {
  const other = { puuid: "someone-else", championId: 1, win: !me?.win, kills: 0, deaths: 0, assists: 0, cs: 0 };
  const participants = [other, ...(me ? [{ puuid: PUUID, ...me }] : [])];
  return {
    matchId: id,
    durationSec,
    endTsMs: 0,
    queueId: 420,
    participants: participants as unknown as MatchParticipant[],
    teams: [],
  };
}

interface Scenario {
  proxy?: string | null;
  leagues?: LeagueEntryDto[];
  masteries?: ChampionMasteryDto[];
  matches?: Record<string, MatchFull | Error>;
  level?: number;
}

function setup(s: Scenario = {}) {
  vi.mocked(getRiotProxyUrl).mockReturnValue(s.proxy === undefined ? "https://proxy.test" : s.proxy);
  vi.mocked(getAccountByRiotId).mockResolvedValue({ puuid: PUUID, gameName: "Hide on bush", tagLine: "KR1" });
  vi.mocked(getSummonerByPuuid).mockResolvedValue({
    id: "s",
    accountId: "a",
    puuid: PUUID,
    profileIconId: 1,
    summonerLevel: s.level ?? 512,
  });
  vi.mocked(getTopMasteries).mockResolvedValue(s.masteries ?? []);
  vi.mocked(getLeagueEntriesByPuuid).mockResolvedValue(s.leagues ?? []);
  const matches = s.matches ?? {};
  vi.mocked(getRecentMatchIds).mockResolvedValue(Object.keys(matches));
  vi.mocked(getMatchFull).mockImplementation(async (_cfg, id) => {
    const m = matches[id];
    if (m instanceof Error) throw m;
    return m;
  });
}

function nameInput() {
  return screen.getByPlaceholderText("Nombre del invocador") as HTMLInputElement;
}
function tagInput() {
  return screen.getByPlaceholderText("EUW") as HTMLInputElement;
}
function searchButton() {
  return screen.getByRole("button", { name: "Buscar" });
}

async function search(name = "Hide on bush", tag?: string) {
  fireEvent.change(nameInput(), { target: { value: name } });
  if (tag !== undefined) fireEvent.change(tagInput(), { target: { value: tag } });
  await act(async () => {
    fireEvent.click(searchButton());
  });
}

function renderView(onClose = vi.fn()) {
  render(<SummonerLookupView db={db} onClose={onClose} />);
  return onClose;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadSettings).mockResolvedValue(null);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("SummonerLookupView — search gating", () => {
  it("starts on the empty prompt with the EUW tag and a disabled search button", () => {
    setup();
    renderView();
    expect(screen.getByRole("dialog", { name: "Buscar jugador" })).toBeInTheDocument();
    expect(screen.getByText("Busca a cualquier jugador por su Riot ID")).toBeInTheDocument();
    expect(tagInput().value).toBe("EUW");
    expect(searchButton()).toBeDisabled();
    fireEvent.change(nameInput(), { target: { value: "Caps" } });
    expect(searchButton()).toBeEnabled();
  });

  it("does not search when the form is submitted with an empty name", async () => {
    setup();
    renderView();
    await act(async () => {
      fireEvent.submit(nameInput().closest("form")!);
    });
    expect(getAccountByRiotId).not.toHaveBeenCalled();
  });

  it("refuses to search without a proxy and without a stored API key", async () => {
    setup({ proxy: null });
    renderView();
    await search();
    expect(
      screen.getByText(/Para buscar otros jugadores hace falta/)
    ).toBeInTheDocument();
    expect(getAccountByRiotId).not.toHaveBeenCalled();
    // Error replaces the empty prompt and the button is usable again.
    expect(screen.queryByText("Busca a cualquier jugador por su Riot ID")).not.toBeInTheDocument();
    expect(searchButton()).toBeEnabled();
  });

  it("direct mode: uses the stored settings and trims the Riot ID parts", async () => {
    const stored = { region: "kr" as const, apiKey: "RGAPI-test", riotIdName: "me", riotIdTag: "EUW" };
    vi.mocked(loadSettings).mockResolvedValue(stored);
    setup({ proxy: null });
    renderView();
    await search("  Hide on bush ", " KR1 ");
    expect(getAccountByRiotId).toHaveBeenCalledWith(stored, "Hide on bush", "KR1");
    // Follow-up calls are keyed by the resolved account's puuid.
    expect(getSummonerByPuuid).toHaveBeenCalledWith(stored, PUUID);
    expect(getTopMasteries).toHaveBeenCalledWith(stored, PUUID, 7);
    expect(getRecentMatchIds).toHaveBeenCalledWith(stored, PUUID, 5);
    expect(getLeagueEntriesByPuuid).toHaveBeenCalledWith(stored, PUUID);
  });

  it("proxy mode: falls back to an euw1 config when no settings are stored", async () => {
    setup();
    renderView();
    await search();
    expect(getAccountByRiotId).toHaveBeenCalledWith(
      expect.objectContaining({ region: "euw1", apiKey: "" }),
      "Hide on bush",
      "EUW"
    );
    expect(screen.getByText("Hide on bush")).toBeInTheDocument();
  });

  it("shows the skeleton while loading and disables the button", async () => {
    setup();
    let resolve!: (v: { puuid: string; gameName: string; tagLine: string }) => void;
    vi.mocked(getAccountByRiotId).mockReturnValue(new Promise((r) => (resolve = r)));
    const { container } = render(<SummonerLookupView db={db} onClose={vi.fn()} />);
    await search();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    const busyBtn = screen.getByRole("button", { name: "..." });
    expect(busyBtn).toBeDisabled();
    await act(async () => {
      resolve({ puuid: PUUID, gameName: "Faker", tagLine: "KR1" });
    });
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(screen.getByText("Faker")).toBeInTheDocument();
    expect(searchButton()).toBeEnabled();
  });

  it("surfaces an account lookup failure and clears it on the next successful search", async () => {
    setup();
    vi.mocked(getAccountByRiotId).mockRejectedValueOnce(new Error("Riot API 404: Not Found"));
    renderView();
    await search();
    expect(screen.getByText(/Riot API 404: Not Found/)).toBeInTheDocument();
    expect(screen.queryByText("Datos públicos de Riot")).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(searchButton());
    });
    expect(screen.queryByText(/Riot API 404/)).not.toBeInTheDocument();
    expect(screen.getByText("Datos públicos de Riot")).toBeInTheDocument();
  });
});

describe("SummonerLookupView — profile rendering", () => {
  it("prefers the SOLO queue entry and shows rank, level, emblem and the season in words", async () => {
    setup({
      leagues: [
        league({ queueType: "RANKED_FLEX_SR", tier: "PLATINUM", rank: "I", leaguePoints: 10 }),
        league({ wins: 60, losses: 40 }),
      ],
    });
    renderView();
    await search();
    expect(screen.getByText("#KR1")).toBeInTheDocument();
    const rank = screen.getByTestId("lookup-rank");
    expect(rank).toHaveTextContent("Oro II · 45 PL");
    expect(rank).toHaveTextContent("· nivel 512");
    expect(rank).not.toHaveTextContent(/Platino/);
    const emblem = screen.getByRole("img", { name: "GOLD" }) as HTMLImageElement;
    expect(emblem.src).toMatch(/ranked-emblem\/emblem-gold\.png$/);
    // Broken emblem image hides itself instead of showing a broken icon.
    fireEvent.error(emblem);
    expect(emblem.style.display).toBe("none");
    // One line instead of four boxes; no "Winrate %".
    expect(screen.getByTestId("lookup-season")).toHaveTextContent("Solo/Dúo · 60V 40D · gana el 60 %");
    expect(screen.queryByText(/Winrate/)).not.toBeInTheDocument();
    expect(screen.queryByText("Sin clasificar")).not.toBeInTheDocument();
  });

  it("rounds the season win share", async () => {
    setup({ leagues: [league({ wins: 41, losses: 34 })] });
    renderView();
    await search();
    // 41 / 75 = 54.7%.
    expect(screen.getByTestId("lookup-season")).toHaveTextContent("41V 34D · gana el 55 %");
  });

  it("shows an unknown tier by its name but no emblem", async () => {
    setup({ leagues: [league({ tier: "WOOD", rank: "IV", leaguePoints: 0 })] });
    renderView();
    await search();
    expect(screen.getByTestId("lookup-rank")).toHaveTextContent("WOOD IV · 0 PL");
    expect(screen.queryByRole("img", { name: "WOOD" })).not.toBeInTheDocument();
  });

  it("keeps the profile when every secondary endpoint fails, and says data is missing", async () => {
    setup({ leagues: [league({ queueType: "RANKED_FLEX_SR" })] });
    vi.mocked(getSummonerByPuuid).mockRejectedValue(new Error("x"));
    vi.mocked(getTopMasteries).mockRejectedValue(new Error("x"));
    vi.mocked(getRecentMatchIds).mockRejectedValue(new Error("x"));
    renderView();
    await search();
    expect(screen.getByText("Hide on bush")).toBeInTheDocument();
    // Flex-only entry is not shown as the player's rank.
    expect(screen.getByTestId("lookup-rank")).toHaveTextContent("Sin clasificar");
    expect(screen.getByTestId("lookup-rank")).not.toHaveTextContent("nivel");
    expect(screen.getByTestId("lookup-incomplete")).toHaveTextContent("No se han podido leer todos los datos");
    expect(screen.queryByText("Sin datos públicos disponibles para este jugador.")).not.toBeInTheDocument();
    expect(screen.queryByTestId("lookup-season")).not.toBeInTheDocument();
    expect(screen.queryByText("Campeones con más maestría")).not.toBeInTheDocument();
    expect(screen.queryByText("Últimas partidas")).not.toBeInTheDocument();
    expect(getMatchFull).not.toHaveBeenCalled();
  });

  it("a failing league endpoint is not \"unranked\"; the next search recovers", async () => {
    setup();
    vi.mocked(getLeagueEntriesByPuuid).mockRejectedValue(new Error("403"));
    renderView();
    await search();
    expect(screen.getByTestId("lookup-rank")).toHaveTextContent("No se ha podido leer el rango ahora mismo.");
    expect(screen.getByTestId("lookup-rank")).not.toHaveTextContent("Sin clasificar");
    vi.mocked(getLeagueEntriesByPuuid).mockResolvedValue([league()]);
    await search();
    expect(screen.getByTestId("lookup-rank")).toHaveTextContent("Oro II");
    expect(screen.queryByTestId("lookup-incomplete")).toBeNull();
  });

  it("shows mastery tiles in words and uses the top champion's splash", async () => {
    setup({
      masteries: [
        mastery(266, 12, 345_678),
        mastery(103, 7, 120_000),
        mastery(9999, 9, 50_000), // not in db → skipped
      ],
    });
    const { container } = render(<SummonerLookupView db={db} onClose={vi.fn()} />);
    await search();
    expect(screen.getByText("Campeones con más maestría")).toBeInTheDocument();
    const aatrox = screen.getByTitle("Aatrox · Maestría 12 · 346k puntos");
    expect(within(aatrox).getByText("Maestría 12 · 346k puntos")).toBeInTheDocument();
    expect(screen.getByTitle("Ahri · Maestría 7 · 120k puntos")).toBeInTheDocument();
    expect(screen.queryByText(/^M\d+$/)).not.toBeInTheDocument();
    expect(screen.queryByTitle(/Maestría 9/)).not.toBeInTheDocument();
    const hero = container.querySelector<HTMLElement>('[style*="splash/266.jpg"]');
    expect(hero).not.toBeNull();
    expect(screen.queryByText("Sin datos públicos disponibles para este jugador.")).not.toBeInTheDocument();
  });

  it("shows Perfil's game rows with the run of results, skipping failed/foreign matches", async () => {
    setup({
      matches: {
        m1: matchFull("m1", { championId: 103, win: true, kills: 10, deaths: 2, assists: 5, cs: 200 }, 1500),
        m2: matchFull("m2", { championId: 266, win: true, kills: 5, deaths: 0, assists: 5, cs: 180 }, 1200),
        m3: matchFull("m3", { championId: 999, win: false, kills: 1, deaths: 4, assists: 2, cs: 100 }, 1800),
        m4: new Error("match 500"),
        m5: matchFull("m5", null), // player not among participants
      },
    });
    renderView();
    await search();
    expect(getMatchFull).toHaveBeenCalledTimes(5);

    expect(screen.getByText("Últimas partidas")).toBeInTheDocument();
    const form = screen.getByTestId("lookup-form");
    expect(form).toHaveTextContent("ganó 2 de las últimas 3");
    const squares = form.querySelectorAll("li");
    expect([...squares].map((li) => li.className.match(/bg-(good|bad)/)?.[1])).toEqual(["good", "good", "bad"]);
    // The two newest games were wins.
    expect(screen.getByTestId("lookup-rank")).toHaveTextContent("2 victorias seguidas");

    const rows = screen.getAllByTestId("profile-game");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByRole("img", { name: "Ahri" })).toHaveAttribute("src", "https://cdn.test/icon/103.png");
    expect(rows[0]).toHaveTextContent("Solo/Dúo");
    expect(rows[0]).toHaveTextContent("7.50 KDA");
    expect(rows[2]).toHaveTextContent("Derrota");
  });

  it("shows a losing run", async () => {
    setup({
      matches: {
        m1: matchFull("m1", { championId: 266, win: false, kills: 2, deaths: 5, assists: 3, cs: 150 }),
        m2: matchFull("m2", { championId: 266, win: false, kills: 4, deaths: 4, assists: 4, cs: 150 }),
      },
    });
    renderView();
    await search();
    expect(screen.getByTestId("lookup-rank")).toHaveTextContent("2 derrotas seguidas");
    expect(screen.getByTestId("lookup-form")).toHaveTextContent("ganó 0 de las últimas 2");
  });

  it("no streak for a single game, and remakes count for nothing", async () => {
    setup({
      matches: {
        m1: matchFull("m1", { championId: 266, win: true, kills: 3, deaths: 2, assists: 3, cs: 0 }),
        m2: matchFull("m2", { championId: 266, win: false, kills: 2, deaths: 3, assists: 2, cs: 0 }),
        m3: matchFull("m3", { championId: 266, win: false, kills: 0, deaths: 0, assists: 0, cs: 0 }, 200),
      },
    });
    renderView();
    await search();
    expect(screen.getByTestId("lookup-rank")).not.toHaveTextContent("seguida");
    expect(screen.getByTestId("lookup-form")).toHaveTextContent("ganó 1 de las últimas 2");
    expect(screen.getByTestId("lookup-form").querySelectorAll("li")[2]).toHaveClass("bg-white/25");
  });
});

describe("SummonerLookupView — op.gg link", () => {
  function opggHref() {
    return screen.getByRole("link", { name: /op\.gg/ }).getAttribute("href");
  }

  it("uses the tag as region when it matches a known server (case-insensitive)", async () => {
    setup();
    renderView();
    await search("Hide on bush", "kr");
    expect(opggHref()).toBe("https://www.op.gg/summoners/kr/Hide%20on%20bush-KR1");
  });

  it("falls back to euw for a personalised tag", async () => {
    setup();
    renderView();
    await search("Hide on bush", "004");
    expect(opggHref()).toBe("https://www.op.gg/summoners/euw/Hide%20on%20bush-KR1");
  });

  // The tag datalist suggests region labels ("NA", "BR", "JP") while Riot's
  // default tags often carry a "1" ("NA1", "KR1", "EUW1"): both name the
  // same op.gg server slug (the bare label, lowercased).
  it.each([
    ["NA", "na"],
    ["na1", "na"],
    ["KR1", "kr"],
    ["EUW1", "euw"],
    ["BR", "br"],
    ["JP1", "jp"],
  ])("maps the region tag %s to the %s op.gg server", async (tag, slug) => {
    setup();
    renderView();
    await search("Doublelift", tag);
    expect(opggHref()).toMatch(new RegExp(`^https://www\\.op\\.gg/summoners/${slug}/`));
  });
});

describe("SummonerLookupView — closing", () => {
  it("closes on Escape and on backdrop click, but not on clicks inside the panel", () => {
    setup();
    const onClose = renderView();
    fireEvent.click(screen.getByText("Buscar jugador"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("dialog"));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe("SummonerLookupView — player's server", () => {
  const EUW_USER = { region: "euw1" as const, apiKey: "RGAPI-test", riotIdName: "me", riotIdTag: "EUW", puuid: "mine" };

  function serverSelect() {
    return document.querySelector("select") as HTMLSelectElement;
  }

  it("serverFromTag reads default region tags and ignores custom ones", () => {
    expect(serverFromTag("KR1")).toBe("kr");
    expect(serverFromTag(" kr ")).toBe("kr");
    expect(serverFromTag("EUW")).toBe("euw1");
    expect(serverFromTag("NA1")).toBe("na1");
    expect(serverFromTag("LAS")).toBe("la2");
    expect(serverFromTag("004")).toBeNull();
    expect(serverFromTag("Pepe")).toBeNull();
  });

  it("reads the profile from the server the tag names, not the user's own", async () => {
    vi.mocked(loadSettings).mockResolvedValue(EUW_USER);
    setup();
    renderView();
    await search("Hide on bush", "KR1");
    // Accounts resolve globally with the user's own config...
    expect(getAccountByRiotId).toHaveBeenCalledWith(EUW_USER, "Hide on bush", "KR1");
    // ...everything else is asked to the player's server.
    const kr = expect.objectContaining({ region: "kr", apiKey: "RGAPI-test" });
    expect(getSummonerByPuuid).toHaveBeenCalledWith(kr, PUUID);
    expect(getTopMasteries).toHaveBeenCalledWith(kr, PUUID, 7);
    expect(getRecentMatchIds).toHaveBeenCalledWith(kr, PUUID, 5);
    expect(getLeagueEntriesByPuuid).toHaveBeenCalledWith(kr, PUUID);
  });

  it("a vanity region tag falls back to the user's own server when the tag's server is empty", async () => {
    vi.mocked(loadSettings).mockResolvedValue(EUW_USER);
    setup();
    const summoner = { id: "s", accountId: "a", puuid: PUUID, profileIconId: 1, summonerLevel: 77 };
    vi.mocked(getSummonerByPuuid).mockImplementation(async (cfg) => {
      if (cfg.region !== "euw1") throw new Error("404");
      return summoner;
    });
    renderView();
    await search("Hide on bush", "KR1");
    expect(getSummonerByPuuid).toHaveBeenCalledWith(expect.objectContaining({ region: "kr" }), PUUID);
    expect(screen.getByRole("link", { name: /op\.gg/ }).getAttribute("href")).toMatch(
      /^https:\/\/www\.op\.gg\/summoners\/euw\//
    );
  });

  it("a custom-tag player on another server of the same cluster is read from the server in the match ids", async () => {
    vi.mocked(loadSettings).mockResolvedValue(EUW_USER);
    setup();
    const summoner = { id: "s", accountId: "a", puuid: PUUID, profileIconId: 1, summonerLevel: 77 };
    vi.mocked(getSummonerByPuuid).mockImplementation(async (cfg) => {
      if (cfg.region !== "eun1") throw new Error("404");
      return summoner;
    });
    vi.mocked(getRecentMatchIds).mockResolvedValue(["EUN1_1"]);
    vi.mocked(getMatchFull).mockRejectedValue(new Error("x"));
    renderView();
    await search("Hide on bush", "004");
    expect(getLeagueEntriesByPuuid).toHaveBeenLastCalledWith(expect.objectContaining({ region: "eun1" }), PUUID);
    expect(screen.getByRole("link", { name: /op\.gg/ }).getAttribute("href")).toMatch(
      /^https:\/\/www\.op\.gg\/summoners\/eune\//
    );
  });

  it("a custom tag uses the user's own server unless one is picked in the selector", async () => {
    vi.mocked(loadSettings).mockResolvedValue(EUW_USER);
    setup();
    renderView();
    await search("Hide on bush", "004");
    expect(getSummonerByPuuid).toHaveBeenLastCalledWith(expect.objectContaining({ region: "euw1" }), PUUID);

    fireEvent.change(serverSelect(), { target: { value: "na1" } });
    await search("Hide on bush", "004");
    expect(getSummonerByPuuid).toHaveBeenLastCalledWith(expect.objectContaining({ region: "na1" }), PUUID);
    expect(getRecentMatchIds).toHaveBeenLastCalledWith(expect.objectContaining({ region: "na1" }), PUUID, 5);
    // The op.gg link follows the server the data came from.
    expect(screen.getByRole("link", { name: /op\.gg/ }).getAttribute("href")).toMatch(
      /^https:\/\/www\.op\.gg\/summoners\/na\//
    );
  });

  it("the selector wins over a region tag", async () => {
    setup();
    renderView();
    fireEvent.change(serverSelect(), { target: { value: "jp1" } });
    await search("Hide on bush", "KR1");
    expect(getSummonerByPuuid).toHaveBeenCalledWith(expect.objectContaining({ region: "jp1" }), PUUID);
  });

  it("shows an error instead of an empty Unranked profile when the server knows nothing of the player", async () => {
    setup();
    vi.mocked(getSummonerByPuuid).mockRejectedValue(new Error("404"));
    vi.mocked(getLeagueEntriesByPuuid).mockRejectedValue(new Error("404"));
    vi.mocked(getTopMasteries).mockResolvedValue([]);
    vi.mocked(getRecentMatchIds).mockResolvedValue([]);
    renderView();
    await search("Hide on bush", "004");
    expect(screen.queryByText("Sin clasificar")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /op\.gg/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Busca a cualquier jugador por su Riot ID")).not.toBeInTheDocument();
    expect(searchButton()).toBeEnabled();
  });
});
