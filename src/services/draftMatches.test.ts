// Drafts against real SQLite (every migration applied, foreign keys on like the
// app) through the real sync: each played game keeps exactly one draft, however
// many times and from whichever source it arrives.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { DatabaseSync as Sqlite } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MatchSummary } from "./riotApi";

// Vite doesn't know node:sqlite, so ask Node for it.
const { DatabaseSync } = (
  process as unknown as { getBuiltinModule(id: string): typeof import("node:sqlite") }
).getBuiltinModule("node:sqlite");

const h = vi.hoisted(() => ({
  db: null as unknown,
  account: "main",
  client: null as string | null, // who is logged in, when the app hasn't followed yet
  region: "euw1",
  summoner: true, // the client says who is logged in
  riot: null as string[] | null, // null = Riot down
  lcu: [] as string[],
  view: (() => null) as (id: string, account: string) => unknown,
}));

vi.mock("../db/client", () => ({ isTauri: () => true, getDb: async () => h.db }));
vi.mock("./settingsRepo", () => ({
  loadSettings: async () => ({ apiKey: "", region: h.region, riotIdName: h.account, riotIdTag: "EUW", puuid: h.account }),
}));
vi.mock("./accountResolve", () => ({ followClientAccount: async () => null, regionFromClient: () => h.region }));
vi.mock("./lcuService", () => ({
  getCurrentSummoner: async () => (h.summoner ? { gameName: h.client ?? h.account, tagLine: "EUW", region: "EUW" } : null),
}));
vi.mock("./reports", () => ({ trackFeature: () => {} }));
vi.mock("./riotApi", () => ({
  getRiotProxyUrl: () => "https://proxy.test",
  getTopMasteries: async () => [],
  getRecentMatchIds: async (_c: unknown, puuid: string, _n: number, queue?: number, start = 0) => {
    if (!h.riot) throw new Error("503");
    if (start > 0) return [];
    return h.riot.filter((id) => {
      const m = h.view(id, puuid) as MatchSummary | null;
      return m && (queue === undefined || m.queueId === queue);
    });
  },
  getMatch: async (_c: unknown, puuid: string, id: string) => h.view(id, puuid),
}));
vi.mock("./lcuPersonalData", () => ({
  lcuRecentMatches: async () => h.lcu.map((id) => h.view(id, h.account)).filter(Boolean),
  lcuMasteries: async () => [],
  lcuRank: async () => null,
}));

import * as drafts from "./draftsRepo";
import { clearAllMatches, personalStatsByChampion, recentMatches } from "./matchRepo";
import { syncPersonalData } from "./personalDataSync";
import { __testOnly_resetAsked } from "./unowned";

const MIN = 60_000;
const T0 = new Date(new Date().getFullYear(), 0, 5, 20, 0).getTime();
const AHRI = 103;

interface Game { at: number; dur: number; players: Record<string, { champ: number; win: boolean }> }
let games: Record<string, Game>;
let sql: Sqlite;

/** `at`: minute the game starts; the client dates it from the loading screen. */
function play(id: number, at: number, win: boolean, over: { dur?: number; champ?: number; account?: string } = {}) {
  const g = (games[`${h.region.toUpperCase()}_${id}`] ??= { at, dur: over.dur ?? 1800, players: {} });
  g.players[over.account ?? h.account] = { champ: over.champ ?? AHRI, win };
}
const draft = (at: number, champ = AHRI) =>
  drafts.saveDraft({
    tsMs: T0 + at * MIN, allyKeys: [String(champ)], enemyKeys: [], bannedKeys: [], pickedKey: String(champ),
    suggestedKeys: [String(champ), "1", "2"], followedSuggestion: true, teamMode: false, teamStyle: null,
  });
const rows = () =>
  sql.prepare("SELECT id, match_id FROM drafts ORDER BY id").all().map((r) => [Number(r.id), r.match_id]);
const followed = async () => {
  const s = await drafts.draftAdviceStats();
  return [s.followedGames, s.followedWins];
};
const viaLcu = (...ids: number[]) => ((h.riot = null), (h.lcu = ids.map((i) => `LCU_${i}`)), syncPersonalData());
const viaRiot = (...ids: number[]) => ((h.riot = ids.map((i) => `${h.region.toUpperCase()}_${i}`)), (h.lcu = []), syncPersonalData());

const as = (account: string, region = "euw1") => ((h.account = account), (h.region = region));
const history = async () => (await recentMatches()).map((m) => [m.matchId, m.championId, m.win]);

beforeEach(() => {
  games = {};
  h.summoner = true;
  h.client = null;
  __testOnly_resetAsked();
  as("main");
  sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON");
  const dir = resolve(process.cwd(), "src/db/migrations");
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) sql.exec(readFileSync(resolve(dir, f), "utf8"));
  const bind = (p: unknown[] = []) => Object.fromEntries(p.map((v, i) => [`$${i + 1}`, v])) as Record<string, string>;
  h.db = {
    select: async (q: string, p?: unknown[]) => sql.prepare(q).all(bind(p)).map((r) => ({ ...r })),
    execute: async (q: string, p?: unknown[]) => {
      const r = sql.prepare(q).run(bind(p));
      return { lastInsertId: Number(r.lastInsertRowid), rowsAffected: Number(r.changes) };
    },
  };
  h.view = (id, account) => {
    const g = games[id.replace("LCU_", `${h.region.toUpperCase()}_`)];
    const me = g?.players[account];
    if (!me) return null;
    const start = T0 + g.at * MIN - (id.startsWith("LCU_") ? 1.5 * MIN : 0);
    return {
      matchId: id, championId: me.champ, win: me.win, kills: 1, deaths: 1, assists: 1, cs: 100, durationSec: g.dur,
      gameEndTimestampMs: start + g.dur * 1000, queueId: 420, position: "MIDDLE", opponentChampionId: 0,
    } satisfies MatchSummary;
  };
});

describe("one draft per played game", () => {
  it("dodge, same champion again, saved by the client and later by Riot", async () => {
    await draft(0); // dodged
    await draft(4);
    play(1, 6, true);
    await viaLcu(1);
    expect(rows()).toEqual([[1, null], [2, "LCU_1"]]);
    await viaRiot(1);
    expect(rows()).toEqual([[1, null], [2, "EUW1_1"]]);
    expect(await followed()).toEqual([1, 1]);
  });

  it("stays the same however many times it syncs, with both sources", async () => {
    await draft(0); // dodged
    await draft(3); // dodged
    await draft(7);
    play(1, 9, true);
    await draft(50);
    play(2, 52, false);
    for (let i = 0; i < 4; i++) {
      await viaLcu(2, 1);
      await viaRiot(2, 1);
      h.lcu = ["LCU_2", "LCU_1"];
      await syncPersonalData();
      expect(rows().map((r) => r[1])).toEqual([null, null, "EUW1_1", "EUW1_2"]);
      expect(await followed()).toEqual([2, 1]);
    }
    expect(await personalStatsByChampion()).toMatchObject([{ championId: AHRI, games: 2, wins: 1 }]);
  });

  it("downloading everything again gives each game its own draft back", async () => {
    await draft(0); // dodged
    await draft(4);
    play(1, 6, true);
    await viaLcu(1);
    await viaRiot(1);
    await clearAllMatches();
    await viaRiot(1);
    expect(rows()).toEqual([[1, null], [2, "EUW1_1"]]);
    expect(await followed()).toEqual([1, 1]);
  });

  it("a remake keeps its own draft and counts for nothing", async () => {
    await draft(0);
    play(1, 2, false, { dur: 150 });
    await draft(9);
    play(2, 11, true);
    await viaLcu(2, 1);
    await viaRiot(2, 1);
    expect(rows()).toEqual([[1, "EUW1_1"], [2, "EUW1_2"]]);
    expect(await followed()).toEqual([1, 1]);
  });

  it("a remake nobody listed leaves its draft without a result", async () => {
    await draft(0);
    play(1, 2, false, { dur: 150 });
    await draft(9);
    play(2, 11, true);
    await viaLcu(2);
    await viaRiot(2);
    expect(rows()).toEqual([[1, null], [2, "EUW1_2"]]);
  });

  it("Riot late: the game shows up when the next draft is already saved", async () => {
    await draft(0);
    play(1, 2, true);
    await viaRiot(); // Riot answers, the game isn't there yet
    expect(rows()).toEqual([[1, null]]);
    await draft(36); // dodged
    await draft(40);
    await viaRiot(1);
    expect(rows()).toEqual([[1, "EUW1_1"], [2, null], [3, null]]);
    play(2, 42, false);
    await viaLcu(2, 1);
    await viaRiot(1); // the second one is late too
    await viaRiot(2, 1);
    expect(rows()).toEqual([[1, "EUW1_1"], [2, null], [3, "EUW1_2"]]);
    expect(await followed()).toEqual([2, 1]);
  });

  it("a dodge long before a game whose draft wasn't saved gets no result", async () => {
    await draft(0); // dodged; the app was closed for the next champ select
    play(1, 45, true);
    await viaLcu(1);
    await viaRiot(1);
    expect(rows()).toEqual([[1, null]]);
    expect(await followed()).toEqual([0, 0]);
  });
});

describe("accounts", () => {
  it("each account counts its own games, back and forth", async () => {
    await draft(0);
    play(1, 2, true);
    await viaLcu(1);
    h.account = "smurf";
    await draft(40); // dodged
    await draft(44);
    play(2, 46, false);
    await viaLcu(2);
    for (const [account, id, stats] of [["main", 1, [1, 1]], ["smurf", 2, [1, 0]], ["main", 1, [1, 1]]] as const) {
      h.account = account;
      await viaRiot(id);
      expect(await followed()).toEqual(stats);
    }
    expect(rows()).toEqual([[1, "EUW1_1"], [2, null], [3, "EUW1_2"]]);
  });

  // A friend logs in on this PC and their season includes a game against me.
  it("the same game downloaded for another account takes neither my game nor my draft", async () => {
    await draft(0);
    play(1, 2, true);
    play(1, 2, false, { account: "friend", champ: 64 });
    await viaLcu(1);
    h.account = "friend";
    await viaRiot(1);
    expect(await followed()).toEqual([0, 0]);
    h.account = "main";
    await viaRiot(1);
    expect(rows()).toEqual([[1, "EUW1_1"]]);
    expect(await followed()).toEqual([1, 1]);
    expect(await personalStatsByChampion()).toMatchObject([{ championId: AHRI, games: 1, wins: 1 }]);
  });
});

describe("history saved by older versions", () => {
  it("two drafts on one game: the played one stays, the other is kept without a result", async () => {
    await draft(0); // dodged
    await draft(4);
    play(1, 6, true);
    await viaRiot(1);
    sql.exec("UPDATE drafts SET match_id = 'EUW1_1'");
    expect(await followed()).toEqual([1, 1]); // right before any sync too
    await viaRiot(1);
    expect(rows()).toEqual([[1, null], [2, "EUW1_1"]]);
  });

  it("a draft linked to a game that started much later loses the result, not the row", async () => {
    await draft(0);
    play(1, 45, true);
    await viaRiot(1);
    sql.exec("UPDATE drafts SET match_id = 'EUW1_1'");
    await viaRiot(1);
    expect(rows()).toEqual([[1, null]]);
  });
});

describe("drafts that know their game", () => {
  it("a dodge never gets a result, even minutes before a game whose draft is missing", async () => {
    await drafts.setDraftGame(await draft(0), 0);
    play(1, 6, true);
    await viaLcu(1);
    await viaRiot(1);
    expect(rows()).toEqual([[1, null]]);
  });

  it("the game id decides, not the clock", async () => {
    await drafts.setDraftGame(await draft(0), 1);
    await draft(4); // same champ select logged twice
    play(1, 20, true); // long wait before the start
    await viaLcu(1);
    await viaRiot(1);
    expect(rows()).toEqual([[1, "EUW1_1"], [2, null]]);
  });

  it("when the game's own draft doesn't fit, no other one takes its place", async () => {
    await draft(0);
    await drafts.setDraftGame(await draft(4, 64), 1); // a trade the app missed
    play(1, 6, true);
    await viaLcu(1);
    expect(rows().map((r) => r[1])).toEqual([null, null]);
  });
});

describe("whose game it is", () => {
  it("and the app opened again once it has followed: still one row", async () => {
    const lock = () => drafts.saveDraft({
      tsMs: T0, allyKeys: [], enemyKeys: [], bannedKeys: ["1"], pickedKey: String(AHRI), suggestedKeys: [String(AHRI)],
      followedSuggestion: true, teamMode: false, teamStyle: null, gameId: 1,
    });
    h.client = "smurf";
    const first = await lock();
    as("smurf");
    h.client = null;
    expect(await lock()).toBe(first);
    expect(rows()).toHaveLength(1);
    // Another account's own row of that game is not touched.
    sql.exec("UPDATE drafts SET account = 'main'");
    expect(await lock()).not.toBe(first);
    expect(rows()).toHaveLength(2);
  });

  it("drafted before the app followed the change of account: it isn't the other one's", async () => {
    h.client = "smurf";
    await drafts.setDraftGame(await draft(0), 1);
    expect(sql.prepare("SELECT account FROM drafts").get()?.account).toBeNull();
    as("smurf");
    h.client = null;
    play(1, 2, true);
    await viaRiot(1);
    expect(await followed()).toEqual([1, 1]);
    as("main");
    expect(await followed()).toEqual([0, 0]);
  });

  it("a draft that knows its game doesn't take another account's copy", async () => {
    await drafts.setDraftGame(await draft(0), 1);
    as("friend");
    play(1, 2, false); // same game, both on Ahri; mine isn't stored yet
    await viaRiot(1);
    expect(rows()).toEqual([[1, null]]);
    expect(await followed()).toEqual([0, 0]);
  });

  it("both accounts in one game: each keeps its draft and its result", async () => {
    play(1, 2, true);
    await drafts.setDraftGame(await draft(0), 1);
    as("friend");
    play(1, 2, false);
    await drafts.setDraftGame(await draft(0.5), 1);
    for (let i = 0; i < 3; i++) {
      for (const account of ["main", "friend"]) {
        as(account);
        await viaLcu(1);
        await viaRiot(1);
      }
      for (const [account, wins] of [["main", 1], ["friend", 0]] as const) {
        as(account);
        expect(await followed()).toEqual([1, wins]);
      }
    }
    expect(rows()).toEqual([[1, "EUW1_1"], [2, "EUW1_1"]]);
  });

  it.each(["main", "friend"])("a shared game stays in both histories, %s first", async (first) => {
    play(1, 2, true);
    play(1, 2, false, { account: "friend", champ: 64 });
    const order = first === "main" ? ["main", "friend"] : ["friend", "main"];
    for (const via of [viaLcu, viaRiot, viaLcu, viaRiot]) {
      for (const account of order) {
        as(account);
        await via(1);
      }
      as("main");
      expect((await history()).map((m) => m.slice(1))).toEqual([[AHRI, true]]);
      as("friend");
      expect((await history()).map((m) => m.slice(1))).toEqual([[64, false]]);
    }
    expect(await history()).toEqual([["EUW1_1", 64, false]]);
  });

  it("downloading one account again leaves the other's copy and draft alone", async () => {
    await draft(0);
    play(1, 2, true);
    play(1, 2, false, { account: "friend", champ: 64 });
    await viaRiot(1);
    as("friend");
    await viaRiot(1);
    await clearAllMatches();
    expect(await history()).toEqual([]);
    as("main");
    expect(await history()).toEqual([["EUW1_1", AHRI, true]]);
    expect(await followed()).toEqual([1, 1]);
  });

  it("the same number in two regions: each draft goes with its own", async () => {
    play(1, 2, true);
    const mine = await draft(0);
    as("other", "na1");
    play(1, 3, false);
    const other = await draft(1);
    await drafts.setDraftGame(mine, 1);
    await drafts.setDraftGame(other, 1);
    await viaRiot(1);
    expect(rows()).toEqual([[1, null], [2, "NA1_1"]]);
    as("main");
    await viaRiot(1);
    expect(rows()).toEqual([[1, "EUW1_1"], [2, "NA1_1"]]);
    expect(await followed()).toEqual([1, 1]);
    as("other", "na1");
    expect(await followed()).toEqual([1, 0]);
  });

  it("one account that changed region: the same number is two games, from both sources", async () => {
    play(1, 2, true);
    await drafts.setDraftGame(await draft(0), 1);
    await viaLcu(1);
    await viaRiot(1);
    as("main", "na1");
    play(1, 3000, false);
    await drafts.setDraftGame(await draft(2998), 1);
    await viaLcu(1);
    expect((await history()).map((m) => m[0])).toEqual(["LCU_1", "EUW1_1"]);
    expect(rows()).toEqual([[1, "EUW1_1"], [2, "LCU_1"]]);
    as("main"); // back in the first region: its copy isn't the client's game
    await viaRiot(1);
    expect((await history()).map((m) => m[0])).toEqual(["LCU_1", "EUW1_1"]);
    as("main", "na1");
    await viaRiot(1);
    expect(rows()).toEqual([[1, "EUW1_1"], [2, "NA1_1"]]);
    expect(await followed()).toEqual([2, 1]);
  });

  it("an old draft that fits games of two accounts gets no result", async () => {
    await draft(0);
    sql.exec("UPDATE drafts SET account = NULL, region = NULL");
    play(1, 2, true);
    await viaRiot(1);
    expect(rows()).toEqual([[1, "EUW1_1"]]);
    as("friend");
    play(2, 3, false);
    await viaRiot(2);
    expect(rows()).toEqual([[1, null]]);
    expect(await followed()).toEqual([0, 0]);
  });

  it("nor does it end up with the other account's when one history is deleted", async () => {
    await draft(0);
    sql.exec("UPDATE drafts SET account = NULL, region = NULL");
    play(1, 2, true);
    await viaRiot(1);
    as("friend");
    play(2, 3, false);
    await viaRiot(2);
    as("main");
    await clearAllMatches();
    as("friend");
    expect(await followed()).toEqual([0, 0]);
    expect(rows()).toEqual([[1, null]]);
  });

  it("an old draft linked to a deleted game stays with that account", async () => {
    await draft(0);
    sql.exec("UPDATE drafts SET account = NULL, region = NULL");
    play(1, 2, true);
    await viaRiot(1);
    await clearAllMatches();
    as("friend");
    play(2, 3, false);
    await viaRiot(2);
    expect(rows()).toEqual([[1, null]]);
    as("main");
    await viaRiot(1); // downloaded again
    expect(rows()).toEqual([[1, "EUW1_1"]]);
    expect(await followed()).toEqual([1, 1]);
  });

  it("an old draft already linked to one account's game never goes to the other's", async () => {
    await draft(0);
    play(1, 40, true); // too long after the lock for the link of now, not for 0.6.27's
    await viaRiot(1);
    sql.exec("UPDATE drafts SET account = NULL, region = NULL, match_id = 'EUW1_1', match_row = NULL");
    as("friend");
    play(2, 3, false);
    await viaRiot(2);
    expect(rows()).toEqual([[1, null]]);
    await drafts.linkDrafts();
    expect(rows()).toEqual([[1, null]]);
    expect(await followed()).toEqual([0, 0]);
  });

  it("nor when the client's copy of that game gives way to Riot's", async () => {
    await draft(0);
    play(1, 16, true); // the client dates it at 14.5: only Riot's is too late for the draft
    await viaLcu(1);
    expect(rows()).toEqual([[1, "LCU_1"]]);
    sql.exec("UPDATE drafts SET account = NULL, region = NULL");
    as("friend");
    play(2, 3, false);
    sql.exec(
      `INSERT INTO matches (match_id, champion_id, win, kills, deaths, assists, cs, duration_sec, end_ts_ms, queue_id, position, account)
       VALUES ('EUW1_2', ${AHRI}, 0, 1, 1, 1, 1, 1800, ${T0 + 33 * MIN}, 420, 'MIDDLE', 'friend')`
    );
    as("main");
    await viaRiot(1);
    await drafts.linkDrafts();
    expect(rows()).toEqual([[1, null]]);
    as("friend");
    expect(await followed()).toEqual([0, 0]);
  });

  it("nor when both accounts have the game it was linked to", async () => {
    await draft(0);
    play(1, 2, true, { champ: 1 });
    play(1, 2, false, { account: "friend" });
    await viaRiot(1);
    as("friend");
    await viaRiot(1);
    // Linked by an older version to the main's row, whose champion is another one.
    sql.exec(
      "UPDATE drafts SET account = NULL, region = NULL, match_id = 'EUW1_1', match_row = (SELECT id FROM matches WHERE account = 'main')"
    );
    await drafts.linkDrafts();
    expect(rows()).toEqual([[1, null]]);
    expect(await followed()).toEqual([0, 0]);
  });

  it("an old draft linked to the client's copy follows it to Riot's", async () => {
    await draft(0);
    play(1, 2, true);
    await viaLcu(1);
    sql.exec("UPDATE drafts SET account = NULL, region = NULL");
    await viaRiot(1);
    expect(rows()).toEqual([[1, "EUW1_1"]]);
    expect(await followed()).toEqual([1, 1]);
  });

  it("an old draft with only a number that exists in two regions gets no result", async () => {
    await drafts.setDraftGame(await draft(0), 1);
    play(1, 2, true);
    await viaRiot(1);
    as("main", "na1");
    play(1, 3, false);
    await viaRiot(1);
    sql.exec("UPDATE drafts SET account = NULL, region = NULL");
    expect(await followed()).toEqual([0, 0]);
    expect(rows()).toEqual([[1, null]]);
  });
});

describe("games stored without an account", () => {
  const unowned = () => Number(sql.prepare("SELECT count(*) n FROM matches WHERE account IS NULL").get()!.n);
  /** The client had the game before the app knew whose account it was. */
  const nobodyYet = async (id: number, champ = AHRI) => {
    as("");
    play(id, 6, true, { champ });
    await viaLcu(id);
    expect(unowned()).toBe(1);
  };

  it("another account logging in doesn't take them", async () => {
    await nobodyYet(1);
    as("smurf");
    await viaRiot();
    expect(await history()).toEqual([]);
    expect(unowned()).toBe(1); // kept, still nobody's
  });

  it("nor when Riot is down", async () => {
    await nobodyYet(1);
    as("smurf");
    await viaLcu();
    expect(await history()).toEqual([]);
    expect(unowned()).toBe(1);
  });

  it("Riot saying the account played it, with that champion, settles it; once", async () => {
    await nobodyYet(1);
    as("smurf");
    await viaRiot();
    as("main");
    play(1, 6, true);
    await viaRiot();
    expect(await history()).toEqual([["EUW1_1", AHRI, true]]);
    expect(unowned()).toBe(0);
  });

  it("its draft keeps its result when the game gets its owner", async () => {
    as("");
    await draft(4);
    play(1, 6, true);
    await viaLcu(1);
    expect(rows()).toEqual([[1, "LCU_1"]]);
    as("main");
    play(1, 6, true);
    await viaRiot();
    expect(rows()).toEqual([[1, "EUW1_1"]]);
    expect(await followed()).toEqual([1, 1]);
  });

  it("nor does its draft go to another account when its game gets its owner", async () => {
    as("");
    await draft(0);
    play(1, 16, true); // the client dates it at 14.5: only Riot's is too late for the draft
    await viaLcu(1);
    expect(rows()).toEqual([[1, "LCU_1"]]);
    sql.exec("UPDATE drafts SET account = NULL, region = NULL");
    sql.exec(
      `INSERT INTO matches (match_id, champion_id, win, kills, deaths, assists, cs, duration_sec, end_ts_ms, queue_id, position, account)
       VALUES ('EUW1_2', ${AHRI}, 0, 1, 1, 1, 1, 1800, ${T0 + 33 * MIN}, 420, 'MIDDLE', 'friend')`
    );
    as("main");
    play(1, 16, true);
    await viaRiot();
    expect(unowned()).toBe(0);
    await drafts.linkDrafts();
    expect(rows()).toEqual([[1, null]]);
    as("friend");
    expect(await followed()).toEqual([0, 0]);
  });

  it("nor when the other account syncs before the game gets its owner", async () => {
    as("");
    await draft(0);
    play(1, 6, true);
    await viaLcu(1);
    sql.exec("UPDATE drafts SET account = NULL, region = NULL");
    as("friend");
    play(2, 3, false);
    await viaRiot(2);
    expect(rows()).toEqual([[1, "LCU_1"]]); // still nobody's, and still with its game
    as("main");
    play(1, 16, true);
    games["EUW1_1"].at = 16; // too late for the draft, by Riot's clock
    await viaRiot();
    await drafts.linkDrafts();
    expect(unowned()).toBe(0);
    as("friend");
    expect(await followed()).toEqual([0, 0]);
  });

  it("nor when a later draft takes that game", async () => {
    as("");
    await draft(0);
    play(1, 6, true);
    await viaLcu(1);
    sql.exec("UPDATE drafts SET account = NULL, region = NULL");
    await draft(4);
    sql.exec("UPDATE drafts SET account = NULL, region = NULL");
    play(2, 3, false);
    as("friend");
    await viaRiot(2);
    await drafts.linkDrafts();
    expect(await followed()).toEqual([0, 0]);
    as("main");
    await viaRiot(1);
    await drafts.linkDrafts();
    as("friend");
    expect(await followed()).toEqual([0, 0]);
  });

  it.each([["another champion", "UPDATE matches SET champion_id = 64"], ["a start too late", "UPDATE matches SET end_ts_ms = end_ts_ms + 11 * 60000"]])(
    "and an old link to %s counts for nobody", async (_, change) => {
      as("");
      await draft(0);
      play(1, 6, true);
      await viaLcu(1);
      expect(await followed()).toEqual([1, 1]);
      sql.exec(change);
      expect(await followed()).toEqual([0, 0]);
    });

  it("nor when the game it was linked to doesn't fit by the time any more", async () => {
    as("");
    await draft(0);
    play(1, 17, true);
    await viaLcu(1);
    sql.exec("UPDATE drafts SET account = NULL, region = NULL, match_id = 'LCU_1', match_row = (SELECT id FROM matches)");
    as("friend");
    play(2, 3, false);
    await viaRiot(2);
    expect(rows()).toEqual([[1, null]]);
    as("main");
    await viaRiot();
    await drafts.linkDrafts();
    as("friend");
    expect(await followed()).toEqual([0, 0]);
  });

  it("nor for another account's game with the same number in another region", async () => {
    as("", "na1");
    await draft(0);
    play(1, 17, true);
    await viaLcu(1);
    sql.exec("UPDATE matches SET region = 'NA1'");
    sql.exec("UPDATE drafts SET account = NULL, region = NULL, match_id = 'LCU_1', match_row = (SELECT id FROM matches)");
    as("friend");
    play(1, 3, false);
    await viaRiot(1);
    await drafts.linkDrafts();
    expect(await followed()).toEqual([0, 0]);
  });

  it("a draft of nobody is not taken over by a game with the same number days later", async () => {
    const save = (tsMs: number, champ: number) =>
      drafts.saveDraft({
        tsMs, gameId: 777, allyKeys: [String(champ)], enemyKeys: [], bannedKeys: [], pickedKey: String(champ),
        suggestedKeys: [String(champ)], followedSuggestion: true, teamMode: false, teamStyle: null,
      });
    as("");
    const first = await save(T0, AHRI);
    expect(await save(T0 + 5 * MIN, 64)).toBe(first); // the app opened again halfway
    as("other", "na1");
    expect(await save(T0 + 90 * MIN, 99)).not.toBe(first);
    as("friend");
    expect(await save(T0 + 7 * 24 * 60 * MIN, 99)).not.toBe(first);
    expect(sql.prepare("SELECT picked_key FROM drafts ORDER BY id").all().map((r) => r.picked_key)).toEqual(["64", "99", "99"]);
  });

  it("a shared game: the friend's champion is not the stored one, so it stays nobody's", async () => {
    await nobodyYet(1);
    as("smurf");
    play(1, 6, false, { champ: 64 });
    await viaRiot(1);
    expect(await history()).toEqual([["EUW1_1", 64, false]]);
    expect(unowned()).toBe(1);
  });

  it("the client answering games but not who is logged in: they are not stored as the saved account's", async () => {
    play(1, 6, true);
    h.summoner = false;
    await viaLcu(1);
    expect(await history()).toEqual([]);
    h.summoner = true;
    await viaLcu(1);
    expect(await history()).toEqual([["LCU_1", AHRI, true]]);
  });

  it("the coach's old note on a game goes to the account Riot says played it", async () => {
    sql.exec(`INSERT INTO ai_memory (kind, content, match_id, champion_id, created_ts_ms) VALUES
      ('advice', 'mine', 'EUW1_1', ${AHRI}, 1), ('advice', 'other champion', 'EUW1_1', 64, 1), ('goal', 'no game', NULL, NULL, 1)`);
    play(1, 6, true);
    await viaRiot(1);
    expect(sql.prepare("SELECT content, account FROM ai_memory ORDER BY id").all().map((r) => [r.content, r.account]))
      .toEqual([["mine", "main"], ["other champion", null], ["no game", null]]);
  });
});
