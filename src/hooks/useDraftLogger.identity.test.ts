// Which draft a lock belongs to. The game id decides when both are known; without
// it, only what the board shows does, never how long it took. On a real SQLite
// with the app's own migrations: what counts is the rows left.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { GamePhase } from "../state/inGameDetection";

const { DatabaseSync } = (
  process as unknown as { getBuiltinModule(id: string): typeof import("node:sqlite") }
).getBuiltinModule("node:sqlite");
let sql: InstanceType<typeof DatabaseSync>;
const named = (p: unknown[] = []) => Object.fromEntries(p.map((v, i) => [`$${i + 1}`, v])) as Record<string, string>;
vi.mock("../db/client", () => ({
  isTauri: () => true,
  getDb: async () => ({
    select: async (q: string, p?: unknown[]) => sql.prepare(q).all(named(p)),
    execute: async (q: string, p?: unknown[]) => {
      const r = sql.prepare(q).run(named(p));
      return { lastInsertId: Number(r.lastInsertRowid), rowsAffected: Number(r.changes) };
    },
  }),
}));
vi.mock("../services/settingsRepo", () => ({ loadSettings: async () => ({ puuid: "yo", region: "euw1" }) }));

import { useDraftLogger } from "./useDraftLogger";
import { linkDrafts } from "../services/draftsRepo";

const dir = resolve(process.cwd(), "src/db/migrations");
const BANS = ["1", "2", "3", "4"];
const base = {
  myChampionLocked: "11" as string | null,
  phase: "ChampSelect" as GamePhase | null,
  gameId: 0 as number | undefined,
  allyKeys: ["11"],
  enemyKeys: ["33"],
  bannedKeys: BANS,
  suggestedKeys: ["11"],
  teamMode: false,
  teamStyle: null as string | null,
};
type Step = Partial<typeof base> & { ms?: number };
/** The client stopped answering, and the board emptied with it. */
const cut = (ms: number): Step => ({ phase: null, gameId: undefined, myChampionLocked: null, ms });
const lock = (champ: string, over: Step = {}): Step => ({ myChampionLocked: champ, allyKeys: [champ], ...over });

/** Plays the steps and tells each row left: [champion, game]. */
async function rows(...steps: Step[]): Promise<Array<[string, number | null]>> {
  const h = renderHook((p: typeof base) => useDraftLogger(p), { initialProps: { ...base, ...steps[0] } });
  for (const { ms = 1000, ...step } of steps) {
    h.rerender({ ...base, ...step });
    await act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  }
  return sql.prepare("SELECT picked_key, game_id FROM drafts ORDER BY id").all().map((r) => [r.picked_key as string, r.game_id as number | null]);
}
/** A game of champion 11 that arrives later, played right after the draft, and what the draft got. */
async function imported(...games: number[]): Promise<unknown[]> {
  for (const game of games)
    sql.prepare(`INSERT INTO matches (match_id,champion_id,win,kills,deaths,assists,cs,duration_sec,end_ts_ms,queue_id,position,account)
                 VALUES ($id,11,1,1,1,1,1,1400,$end,450,'','yo')`).run({ $id: `EUW1_${game}`, $end: Date.now() + 1_400_000 });
  await linkDrafts();
  await linkDrafts();
  return sql.prepare("SELECT match_id FROM drafts ORDER BY id").all().map((r) => r.match_id);
}
const start = (gameId: number): Step => ({ myChampionLocked: null, phase: "GameStart", gameId });

beforeEach(() => {
  vi.useFakeTimers();
  sql = new DatabaseSync(":memory:");
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) sql.exec(readFileSync(resolve(dir, f), "utf8"));
});
afterEach(() => {
  cleanup();
  sql.close();
  vi.useRealTimers();
});

describe("both ids known", () => {
  it.each(["11", "22"])("another id is another draft at once, and each keeps its own game (%s)", async (champ) => {
    expect(await rows(lock("11", { gameId: 71 }), lock(champ, { gameId: 72 }), start(72))).toEqual([["11", 71], [champ, 72]]);
  });

  it("the same board does not make two ids one draft", async () => {
    expect(await rows(lock("11", { gameId: 71 }), cut(1000), lock("11", { gameId: 72 }), start(72))).toEqual([["11", 71], ["11", 72]]);
  });

  it.each([1000, 45_000, 301_000, 3_600_000])("the same id is the same draft, however long (%i ms)", async (ms) => {
    expect(await rows(lock("11", { gameId: 71 }), cut(ms), lock("22", { gameId: 71 }), start(71))).toEqual([["22", 71]]);
  });

  it("a late trade without any gap, same id", async () => {
    expect(await rows(lock("11", { gameId: 71, ms: 301_000 }), lock("22", { gameId: 71 }), start(71))).toEqual([["22", 71]]);
  });

  it("the same id, not even another board or a phase in between makes it two", async () => {
    expect(await rows(lock("11", { gameId: 71 }), { ...cut(1000), phase: "None" }, lock("11", { gameId: 71, bannedKeys: ["9"] }), start(71)))
      .toEqual([["11", 71]]);
  });

  it("71, 72 and 71 again: the third is not the second", async () => {
    const left = await rows(lock("11", { gameId: 71 }), lock("22", { gameId: 72 }), lock("11", { gameId: 71 }), start(71));
    expect(left[1]).toEqual(["22", 72]);
    expect(left.every(([champ, game]) => (champ === "22") === (game === 72))).toBe(true);
  });

  it("another game starts without its lock being seen: the draft keeps its own", async () => {
    expect(await rows(lock("11", { gameId: 71 }), cut(60_000), start(72))).toEqual([["11", 71]]);
  });

  it.each([
    ["other bans", { bannedKeys: ["9"] }],
    ["no bans, other allies (ARAM)", { bannedKeys: [], allyKeys: ["11", "50"] }],
  ])("the same champion again without the board ever emptying: %s", async (_what, board) => {
    const left = await rows(lock("11", { gameId: 71 }), lock("11", { phase: "GameStart", gameId: 71 }), lock("11", { phase: "Lobby" }),
      lock("11", { ...board, gameId: 72 }), start(72));
    expect(left).toEqual([["11", 71], ["11", 72]]);
  });

  it("the app opened again in the same champ select: its row, with the champion it has now", async () => {
    await rows(lock("11", { gameId: 71 }));
    cleanup();
    expect(await rows(lock("22", { gameId: 71, suggestedKeys: ["22"] }), start(71))).toEqual([["22", 71]]);
    // Judged by what the app advised at the pick, not by what it says now.
    expect({ ...sql.prepare("SELECT suggested_keys, followed_suggestion FROM drafts").get() }).toEqual({ suggested_keys: "11", followed_suggestion: 0 });
  });

  it("the board still shows the last game's pick in the next draft: nothing until it goes", async () => {
    expect(
      await rows(lock("11", { gameId: 71 }), lock("11", { phase: "InProgress", gameId: 71, ms: 60_000 }), lock("11", { gameId: 72 }),
        { myChampionLocked: null, gameId: 72 }, lock("11", { gameId: 72 }), start(72))
    ).toEqual([["11", 71], ["11", 72]]);
  });
});

describe("no id: the board decides, not the clock", () => {
  it.each([1000, 5000, 31_000, 301_000])("the same bans and rivals: the same draft (%i ms)", async (ms) => {
    expect(await rows(lock("11"), cut(ms), lock("11"), start(71))).toEqual([["11", 71]]);
  });

  it("the same, and traded meanwhile: the row is updated", async () => {
    expect(await rows(lock("11"), cut(5000), lock("22", { enemyKeys: ["33", "34"] }), start(71))).toEqual([["22", 71]]);
  });

  it.each(["11", "22"])("other bans: another draft, even after one second (%s)", async (champ) => {
    expect(await rows(lock("11"), cut(1000), lock(champ, { bannedKeys: ["5", "6"], enemyKeys: ["40"] }), start(72))).toEqual([["11", null], [champ, 72]]);
  });

  it.each([1000, 60_000])("nothing on the board, same champion: neither two rows nor a game that may not be its own (%i ms)", async (ms) => {
    const bare = { bannedKeys: [], enemyKeys: [] };
    expect(await rows(lock("11", bare), cut(ms), lock("11", bare), start(72))).toEqual([["11", null]]);
  });

  it("ten bans, then ten others, same champion and no gap: two", async () => {
    const ten = (n: number) => Array.from({ length: 10 }, (_, i) => String(n + i));
    expect(await rows(lock("11", { bannedKeys: ten(100) }), lock("11", { bannedKeys: ten(200) }), start(72))).toEqual([["11", null], ["11", 72]]);
  });

  it("one that can't be told gets no game when it is imported later, either; once it can, it does", async () => {
    const bare = { bannedKeys: [], enemyKeys: [] };
    await rows(lock("11", bare), cut(60_000), lock("11", bare), start(72));
    expect(await imported(72)).toEqual([null]);
    sql.exec("DELETE FROM drafts; DELETE FROM matches");
    cleanup();
    await rows(lock("11"), cut(1000), lock("11", bare), lock("11"));
    expect(await imported(73)).toEqual(["EUW1_73"]);
    sql.exec("DELETE FROM drafts; DELETE FROM matches");
    cleanup();
    await rows(lock("11"), cut(1000), lock("11", bare), lock("11", { bannedKeys: ["5"] }), start(75));
    expect(await imported(74, 75)).toEqual(["EUW1_74", "EUW1_75"]);
  });

  it("nothing on the board, another champion: a row of its own, the first is not overwritten", async () => {
    const bare = { bannedKeys: [], enemyKeys: [] };
    expect(await rows(lock("11", bare), cut(1000), lock("22", bare), start(72))).toEqual([["11", null], ["22", 72]]);
  });

  it("same bans but the rivals already seen are not there: not written over", async () => {
    expect(await rows(lock("11"), cut(1000), lock("22", { enemyKeys: ["40"] }), start(72))).toEqual([["11", null], ["22", 72]]);
  });

  it("the bans come a moment later: decided then", async () => {
    const late = (bannedKeys: string[]) => rows(lock("11"), cut(1000), lock("11", { bannedKeys: [], enemyKeys: [] }), lock("11", { bannedKeys }), start(71));
    expect(await late(BANS)).toEqual([["11", 71]]);
    sql.exec("DELETE FROM drafts");
    cleanup();
    expect(await late(["5"])).toEqual([["11", null], ["11", 71]]);
  });

  it("the client back without the pick for a second, then with it: still the same", async () => {
    expect(await rows(lock("11"), cut(20_000), { myChampionLocked: null, ms: 2000 }, lock("22"), start(71))).toEqual([["22", 71]]);
  });

  it("one failed look with the pick still there changes nothing, also without bans", async () => {
    const bare = { bannedKeys: [], enemyKeys: [] };
    expect(await rows(lock("11", bare), lock("11", { ...bare, phase: null, gameId: undefined, ms: 5000 }), lock("11", bare), start(71))).toEqual([["11", 71]]);
  });
});

describe("only one of the two ids known", () => {
  it.each([[71, 0], [0, 71]])("%i, then %i, same board: the same draft and its game", async (a, b) => {
    expect(await rows(lock("11", { gameId: a }), cut(5000), lock("11", { gameId: b }), start(71))).toEqual([["11", 71]]);
  });

  it.each([[71, 0], [0, 72]])("%i, then %i, other bans: two", async (a, b) => {
    expect(await rows(lock("11", { gameId: a }), cut(5000), lock("11", { gameId: b, bannedKeys: ["5"] }), start(72))).toEqual([["11", a || null], ["11", 72]]);
  });

  it("can't be told yet, and then the id says: the same, or another", async () => {
    const bare = { bannedKeys: [], enemyKeys: [] };
    const then = (gameId: number) => rows(lock("11", { gameId: 71 }), cut(5000), lock("11", bare), lock("11", { ...bare, gameId }), start(gameId));
    expect(await then(71)).toEqual([["11", 71]]);
    sql.exec("DELETE FROM drafts");
    cleanup();
    expect(await then(72)).toEqual([["11", 71], ["11", 72]]);
  });
});

it.each([71, 72])("its own id was known: kept, also when what came back can't be told and game %i starts", async (started) => {
  const bare = { bannedKeys: [], enemyKeys: [] };
  expect(await rows(lock("11", { gameId: 71 }), cut(5000), lock("11", bare), start(started))).toEqual([["11", 71]]);
});

it("nothing banned and champions swapped with the client answering (ARAM): one draft, the last champion", async () => {
  const bare = { bannedKeys: [], enemyKeys: [] };
  expect(await rows(lock("11", { ...bare, ms: 400_000 }), lock("22", bare), lock("44", bare), start(71))).toEqual([["44", 71]]);
});

it("a dodge taken back by the same id gets its game after all", async () => {
  const left = await rows(lock("11", { gameId: 71 }), { ...cut(1000), phase: "Lobby" }, lock("11", { gameId: 71 }), start(71));
  expect(left).toEqual([["11", 71]]);
});
