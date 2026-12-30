// What the server answers is never trusted: broken JSON, an HTML page, an empty
// body or a half-made answer is a clear error, asked again a limited number of
// times, never data. Every answer here is made up; nothing goes out.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const httpFetchMock = vi.fn();
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: (...args: unknown[]) => httpFetchMock(...args) }));

import * as riot from "./riotApi";
import { fetchProxyJson } from "./proxyFetch";
import { fetchOpggBuild } from "./opggBuilds";
import { fetchMatchupBuild } from "./opggMatchupBuild";
import { fetchOpggMatchups } from "./opggMatchups";
import { fetchOpggSynergies } from "./opggSynergies";
import { fetchProBuilds } from "./proBuilds";
import { fetchLolvvvBuild } from "./lolvvvBuilds";
import { fetchOpggMetaAllRoles, opggSavedListAt } from "./opggMeta";
import { getLatestPatchSummary } from "./patchNotes";
import { fetchChampions, fetchLatestPatch } from "./dataDragon";
import { readChampionDbCacheUnsafe } from "./championDb";
import { cachedMatch, __testOnly_resetMatchCache } from "./matchCache";
import { callAi } from "./aiProvider";

const SECRET = "SECRETO-DEL-CUERPO";
const cfg: riot.RiotConfig = { apiKey: "CLAVE-INVENTADA", region: "euw1", riotIdName: "Nombre Privado", riotIdTag: "TAG" };
const PROXY = "https://servidor.invalid";
const BAD_TEXT = "El servidor ha respondido con datos que no se pueden leer. Prueba otra vez en un rato.";

const reply = (body: string, status = 200, headers: Record<string, string> = {}) => () =>
  Promise.resolve(new Response(status === 204 ? null : body, { status, headers }));
const json = (v: unknown, status = 200) => reply(JSON.stringify(v), status);

/** Bodies that are not an answer, whatever was asked. */
const BROKEN: Array<[string, string]> = [
  ["cut JSON", `{"puuid": "${SECRET}`],
  ["an HTML page", `<!DOCTYPE html><html><body>${SECRET}</body></html>`],
  ["an empty body", ""],
  ["null", "null"],
  ["an empty object", "{}"],
  ["an error object", JSON.stringify({ error: SECRET })],
  ["a text", JSON.stringify(SECRET)],
  ["a list of empty rows", "[{}]"],
  ["a list with a hole", "[null]"],
];

const objectives = Object.fromEntries(["baron", "dragon", "tower", "riftHerald", "inhibitor"].map((k) => [k, { kills: 0 }]));
const player = (n: number) => ({
  puuid: `p${n}`, participantId: n, championId: 1, teamId: n <= 5 ? 100 : 200, teamPosition: "TOP", win: n <= 5,
  kills: 1, deaths: 1, assists: 1, totalMinionsKilled: 10, neutralMinionsKilled: 0, goldEarned: 100,
  totalDamageDealtToChampions: 1, magicDamageDealtToChampions: 1, physicalDamageDealtToChampions: 0, totalDamageTaken: 1,
  damageDealtToObjectives: 0, visionScore: 1, wardsPlaced: 1, wardsKilled: 0, detectorWardsPlaced: 0, champLevel: 10,
  item0: 0, item1: 0, item2: 0, item3: 0, item4: 0, item5: 0, item6: 0, summoner1Id: 4, summoner2Id: 14, perks: {},
});
const MATCH = {
  metadata: { matchId: "EUW1_1" },
  info: {
    gameDuration: 1800, gameEndTimestamp: 1_760_000_000_000, queueId: 420,
    teams: [{ teamId: 100, win: true, objectives }, { teamId: 200, win: false, objectives }],
    participants: Array.from({ length: 10 }, (_, i) => player(i + 1)),
  },
};
const SOLO = { queueType: "RANKED_SOLO_5x5", tier: "GOLD", rank: "II", leaguePoints: 45, wins: 10, losses: 9, hotStreak: false };

const GETTERS: Array<[string, () => Promise<unknown>, unknown]> = [
  ["account", () => riot.getAccount(cfg), { puuid: "p", gameName: "a", tagLine: "b" }],
  ["game ids", () => riot.getRecentMatchIds(cfg, "p"), ["EUW1_1"]],
  ["summoner", () => riot.getSummonerByPuuid(cfg, "p"), { puuid: "p", profileIconId: 1, summonerLevel: 30 }],
  ["ranks", () => riot.getLeagueEntriesByPuuid(cfg, "p"), [SOLO]],
  ["live game", () => riot.getCurrentGameByPuuid(cfg, "p"), { gameId: 1, participants: [{ puuid: "p", championId: 1, teamId: 100 }] }],
  ["Master ladder", () => riot.getMasterLeague(cfg), { tier: "MASTER", entries: [] }],
  ["masteries", () => riot.getTopMasteries(cfg, "p"), [{ championId: 1, championLevel: 5, championPoints: 100 }]],
  ["game", () => riot.getMatchFull(cfg, "EUW1_1"), MATCH],
  ["timeline", () => riot.getMatchTimeline(cfg, "EUW1_1"), { metadata: { matchId: "EUW1_1" }, info: { participants: [], frames: [{ timestamp: 0, events: [], participantFrames: {} }] } }],
];

// Node has no usable localStorage here: a plain in-memory one.
const store = new Map<string, string>();
const memory = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
};

let clock = Date.now() + 1_000_000_000;
let logs: string[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime((clock += 60 * 60_000)); // past the rate limiter and the memory caches
  httpFetchMock.mockReset();
  riot.setRiotProxyUrl(PROXY);
  vi.stubGlobal("localStorage", memory);
  store.clear();
  logs = [];
  for (const m of ["log", "warn", "error"] as const)
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a.map((x) => (x instanceof Error ? `${x.message} ${x.stack}` : String(x))).join(" ")));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  riot.setRiotProxyUrl(null);
});

/** Runs a call to its end, waits included. */
async function settle<T>(call: () => Promise<T>): Promise<{ value?: T; error?: Error }> {
  const p = call().then((value) => ({ value }), (error: Error) => ({ error }));
  await vi.runAllTimersAsync();
  return p;
}
const clean = (text: string) => {
  expect(text).not.toContain(SECRET);
  expect(text).not.toContain("CLAVE-INVENTADA");
  expect(text).not.toMatch(/Nombre(%20|\+| )Privado/);
};

describe("Riot answers", () => {
  for (const [name, call, good] of GETTERS) {
    it.each(BROKEN)(`${name}: %s is a clear error, asked twice at most`, async (_what, body) => {
      httpFetchMock.mockImplementation(reply(body));
      const { error } = await settle(call);
      expect(error?.message).toBe(BAD_TEXT);
      expect(httpFetchMock).toHaveBeenCalledTimes(2);
      clean(String(error));
      clean(logs.join("\n"));
    });

    it(`${name}: a good answer after a bad one is used`, async () => {
      httpFetchMock.mockImplementationOnce(reply("<html>")).mockImplementation(json(good));
      const { value, error } = await settle(call);
      expect(error).toBeUndefined();
      expect(value).toBeTruthy();
      expect(httpFetchMock).toHaveBeenCalledTimes(2);
    });
  }

  it("a player with no ranked games, no masteries and no games is a good answer", async () => {
    httpFetchMock.mockImplementation(json([]));
    expect((await settle(() => riot.getLeagueEntriesByPuuid(cfg, "p"))).value).toEqual([]);
    expect((await settle(() => riot.getTopMasteries(cfg, "p"))).value).toEqual([]);
    expect((await settle(() => riot.getRecentMatchIds(cfg, "p"))).value).toEqual([]);
  });

  it("Arena rows come without a tier: still a good answer", async () => {
    httpFetchMock.mockImplementation(json([{ queueType: "CHERRY", leaguePoints: 0, wins: 3, losses: 1 }, SOLO]));
    expect((await settle(() => riot.getLeagueEntriesByPuuid(cfg, "p"))).value).toHaveLength(2);
  });

  it.each(["kills", "totalMinionsKilled", "neutralMinionsKilled", "goldEarned", "visionScore"])("a game without %s never becomes made-up numbers", async (field) => {
    const broken = structuredClone(MATCH) as { info: { participants: Array<Record<string, unknown>> } } & typeof MATCH;
    delete (broken.info.participants[3] as Record<string, unknown>)[field];
    httpFetchMock.mockImplementation(json(broken));
    expect((await settle(() => riot.getMatchFull(cfg, "EUW1_1"))).error?.message).toBe(BAD_TEXT);
  });

  it.each([[401, 1], [403, 1], [404, 1], [400, 1], [429, 6], [500, 4], [502, 4], [503, 4]])("HTTP %i: %i calls and stop, nothing private in the error", async (status, calls) => {
    for (const proxy of [PROXY, null]) {
      vi.setSystemTime((clock += 60 * 60_000));
      riot.setRiotProxyUrl(proxy);
      httpFetchMock.mockReset().mockImplementation(reply(`<html>${SECRET}`, status, { "retry-after": "1" }));
      const { error } = await settle(() => riot.getAccount({ ...cfg, riotIdName: "Privado" }));
      expect(error).toBeInstanceOf(Error);
      expect(httpFetchMock).toHaveBeenCalledTimes(calls);
      clean(error!.message);
      expect(error!.message).not.toContain("Privado");
    }
  });

  it("a server that never answers: gives up by itself, after one more try", async () => {
    httpFetchMock.mockImplementation(() => new Promise(() => {}));
    const t0 = Date.now();
    const p = riot.getTopMasteries(cfg, "p").then(() => "ok", (e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(60_000);
    const got = await Promise.race([p, Promise.resolve("still waiting")]);
    expect(got).toBe("No hay conexión con el servidor de Five Shift. Revisa tu internet y prueba otra vez.");
    expect(httpFetchMock).toHaveBeenCalledTimes(2);
    expect(Date.now() - t0).toBeLessThanOrEqual(60_000);
  });

  it("a body that never ends counts as no answer too", async () => {
    httpFetchMock.mockImplementation(async () => ({ status: 200, ok: true, headers: new Headers(), json: () => new Promise(() => {}) }));
    const p = riot.getTopMasteries(cfg, "p").then(() => "ok", () => "error");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await Promise.race([p, Promise.resolve("still waiting")])).toBe("error");
  });

  it("no connection and back: the next call works", async () => {
    httpFetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    expect((await settle(() => riot.getTopMasteries(cfg, "p"))).error).toBeInstanceOf(Error);
    httpFetchMock.mockReset().mockImplementation(json([]));
    expect((await settle(() => riot.getTopMasteries(cfg, "p"))).value).toEqual([]);
  });

  it("with the user's own key, a network error does not show the address asked", async () => {
    riot.setRiotProxyUrl(null);
    httpFetchMock.mockRejectedValue(new Error("error sending request for url (https://europe.api.riotgames.com/riot/account/v1/accounts/by-riot-id/Privado/TAG)"));
    expect((await settle(() => riot.getAccount(cfg))).error?.message).not.toContain("Privado");
  });
});

describe("answers of the app's server", () => {
  const SUMMONER = `${PROXY}/opgg/summoner?name=Nombre+Privado&tag=TAG&region=euw`;

  it.each(BROKEN.slice(0, 3))("%s: own error, without the body or the address, 2 calls", async (_w, body) => {
    httpFetchMock.mockImplementation(reply(body));
    const { error } = await settle(() => fetchProxyJson(SUMMONER, () => true));
    expect(error?.message).toBe(BAD_TEXT);
    expect(httpFetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([429, 500, 403])("HTTP %i: the player's name is not in the error", async (status) => {
    httpFetchMock.mockImplementation(reply(SECRET, status));
    const { error } = await settle(() => fetchProxyJson(SUMMONER, () => true));
    expect(error?.message).toBe(`HTTP ${status}`);
  });

  it("a network error does not carry the player's name either", async () => {
    httpFetchMock.mockRejectedValue(new Error(`error sending request for url (${SUMMONER})`));
    clean((await settle(() => fetchProxyJson(SUMMONER, () => true))).error!.message);
  });

  const SERVICES: Array<[string, () => Promise<unknown>, unknown]> = [
    ["build", () => fetchOpggBuild("Ahri", "MIDDLE"), null],
    ["matchup build", () => fetchMatchupBuild("Ahri", "MIDDLE", "Zed", "es"), null],
    ["matchups", () => fetchOpggMatchups("Ahri", "MIDDLE"), []],
    ["synergies", () => fetchOpggSynergies("Ahri", "MIDDLE", "JUNGLE"), []],
    ["pro builds", () => fetchProBuilds(103, "MIDDLE"), null],
    ["lolvvv build", () => fetchLolvvvBuild("Ahri"), null],
    ["tier list", () => fetchOpggMetaAllRoles(new Map([["Ahri", "103"]]), "16.24.1"), []],
  ];
  for (const [name, call, empty] of SERVICES)
    it.each([...BROKEN, ["rows without their fields", JSON.stringify({ matchups: [{}], synergies: [{}], coreItems: [{}], build: {}, variants: [{}], recent: [], runes: [{}], top: [{}], mid: [{}], jungle: [{}], adc: [{}], support: [{}] })] as [string, string]])(
      `${name}: %s is no data, and is not kept`,
      async (_w, body) => {
        httpFetchMock.mockImplementation(reply(body));
        const { value, error } = await settle(call);
        expect(error).toBeUndefined();
        expect(value).toEqual(empty);
        const asked = httpFetchMock.mock.calls.length;
        await settle(call);
        expect(httpFetchMock.mock.calls.length).toBeGreaterThan(asked);
        clean(logs.join("\n"));
      }
    );

  const row = (name: string) => ({ name, tier: "A", winRate: 0.51, pickRate: 0.05, banRate: 0.01, kda: 2, rank: 1 });
  const LIST = { top: [row("Ahri")], mid: [row("Ahri")], jungle: [row("Ahri")], adc: [row("Ahri")], support: [row("Ahri")] };
  const names = new Map([["Ahri", "103"]]);

  it("a tier list with a lane missing does not replace the saved one, which shows with its date", async () => {
    httpFetchMock.mockImplementation(json(LIST));
    const savedAt = Date.now();
    expect((await settle(() => fetchOpggMetaAllRoles(names, "16.24.1"))).value).toHaveLength(5);
    expect(opggSavedListAt()).toBeNull();
    vi.setSystemTime((clock += 5 * 3_600_000));
    httpFetchMock.mockImplementation(json({ top: LIST.top }));
    expect((await settle(() => fetchOpggMetaAllRoles(names, "16.24.1"))).value).toHaveLength(5);
    expect(opggSavedListAt()).toBe(savedAt);
    httpFetchMock.mockImplementation(json(LIST));
    await settle(() => fetchOpggMetaAllRoles(names, "16.24.1"));
    expect(opggSavedListAt()).toBeNull();
  });

  describe("patch notes", () => {
    const KEY = "lol-draft-advisor:patch-notes:v2";
    const notes = { patch: "16.24", changes: [{ championId: "Ahri", type: "buff", details: ["x"] }] };

    it.each(BROKEN)("%s: no changes shown, no crash", async (_w, body) => {
      httpFetchMock.mockImplementation(reply(body));
      const { value, error } = await settle(() => getLatestPatchSummary("16.24.1"));
      expect(error).toBeUndefined();
      expect(value?.changes).toEqual([]);
      expect(localStorage.getItem(KEY)).toBeNull();
    });

    it("a damaged copy is asked again", async () => {
      localStorage.setItem(KEY, JSON.stringify({ patch: "16.24", fetchedAt: Date.now() }));
      httpFetchMock.mockImplementation(json(notes));
      expect((await settle(() => getLatestPatchSummary("16.24.1"))).value?.changes).toHaveLength(1);
    });

    it("the server fails a day later: the notes of the same patch stay, with their date", async () => {
      httpFetchMock.mockImplementation(json(notes));
      const at = (await settle(() => getLatestPatchSummary("16.24.1"))).value!.fetchedAt;
      vi.setSystemTime((clock += 30 * 3_600_000));
      httpFetchMock.mockImplementation(reply("<html>"));
      const again = (await settle(() => getLatestPatchSummary("16.24.1"))).value;
      expect(again?.changes).toHaveLength(1);
      expect(again?.fetchedAt).toBe(at);
      expect((await settle(() => getLatestPatchSummary("16.25.1"))).value?.changes).toEqual([]);
    });
  });
});

describe("Riot's champion files", () => {
  it.each(BROKEN)("%s is an error, not an empty game", async (_w, body) => {
    vi.stubGlobal("fetch", vi.fn(reply(body)));
    expect((await settle(() => fetchLatestPatch())).error).toBeInstanceOf(Error);
    const { error } = await settle(() => fetchChampions("16.24.1"));
    expect(error).toBeInstanceOf(Error);
    clean(error!.message);
  });
  it("a list with no champions is an error too", async () => {
    vi.stubGlobal("fetch", vi.fn(json({ data: {} })));
    expect((await settle(() => fetchChampions("16.24.1"))).error).toBeInstanceOf(Error);
  });
});

describe("damaged copies on this PC", () => {
  const DB = "lol-draft-advisor:championDb:v16";
  it.each(["{", "{}", "[]", "null", "7", '{"patch":"16.24.1","champions":{},"meta":[],"counters":[],"fetchedAt":1}', '{"patch":"16.24.1","champions":{"1":{}},"fetchedAt":1}'])("champion data %s is not used", (raw) => {
    localStorage.setItem(DB, raw);
    expect(readChampionDbCacheUnsafe()).toBeNull();
  });
  it.each(["{", "{}", "null", '{"participants":[]}', '{"matchId":"EUW1_1","participants":[{}],"teams":[]}', '{"matchId":"EUW1_1","participants":[null]}'])("game %s is asked again", (raw) => {
    __testOnly_resetMatchCache();
    localStorage.setItem("draftboard:match:EUW1_1", raw);
    expect(cachedMatch({ region: "euw1" }, "EUW1_1")).toBeNull();
  });
});

describe("AI answers", () => {
  const ask = (provider: "groq" | "anthropic" | "gemini") => settle(() => callAi({ provider, apiKey: "CLAVE-INVENTADA", systemPrompt: "s", userPrompt: "u" }));
  for (const provider of ["groq", "anthropic", "gemini"] as const) {
    it.each(BROKEN)(`${provider}: %s says so plainly`, async (_w, body) => {
      httpFetchMock.mockImplementation(reply(body));
      const { error } = await ask(provider);
      expect(error?.message).toBe("La IA ha respondido con algo que no se puede leer. Prueba otra vez en un rato.");
    });
    it.each([400, 500, 502])(`${provider}: HTTP %i does not show the server's page`, async (status) => {
      httpFetchMock.mockImplementation(reply(`<html>${SECRET}`, status));
      const { error } = await ask(provider);
      clean(error!.message);
      expect(error!.message).not.toContain("<html>");
      expect(error!.message).toContain(String(status));
    });
  }
});