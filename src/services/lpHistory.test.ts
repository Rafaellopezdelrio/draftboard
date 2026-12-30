import { describe, it, expect, beforeEach, vi } from "vitest";
import { ladderValue, loadLpHistory, lpSummary, recordLp, type LpPoint } from "./lpHistory";

// The test DOM has no localStorage here: a plain in-memory one.
const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

describe("lpHistory", () => {
  beforeEach(() => localStorage.clear());

  it.each([undefined, 8])("S9 starts fresh at Iron IV zero with incomplete season data (new ID %s)", (seasonId) => {
    const old = { tier: "IRON", division: "II", lp: 50 };
    const floor = { tier: "IRON", division: "IV", lp: 0, seasonId };
    recordLp("me", "solo", old, 1);
    const reset = recordLp("me", "solo", floor, 2);
    expect(lpSummary(reset)).toMatchObject({ since: 2, delta: 0, changes: 0 });
    const win = recordLp("me", "solo", { ...floor, lp: 38 }, 3);
    expect(lpSummary(win)).toMatchObject({ since: 2, delta: 38, changes: 1 });
    expect(loadLpHistory("me", "solo")[0]).toEqual({ t: 1, ...old });
  });

  it("S9 keeps a regular loss down to zero in Iron IV", () => {
    const rank = { tier: "IRON", division: "IV" };
    expect(lpSummary([{ ...rank, t: 1, lp: 17 }, { ...rank, t: 2, lp: 0 }])?.delta).toBe(-17);
  });

  it("S10 retains a repeated floor reading without inflating the trend or moving the first timestamp", () => {
    const floor = { tier: "IRON", division: "IV", lp: 0, seasonId: 8 };
    recordLp("me", "solo", floor, 10);
    recordLp("me", "solo", floor, 110);
    recordLp("me", "solo", { ...floor, lp: 38 }, 210);
    const points = loadLpHistory("me", "solo");
    expect(points[0]).toMatchObject({ t: 10, zeroConfirmedAt: 110 });
    expect(lpSummary(points)).toMatchObject({ delta: 38, changes: 1, since: 10 });
  });

  it("keeps historical points but never counts a ladder reset as lost LP", () => {
    const gold = { tier: "GOLD", division: "II", lp: 40 };
    const iron = { tier: "IRON", division: "IV", lp: 0 };
    recordLp("me", "solo", gold, 1);
    const placement = recordLp("me", "solo", iron, 2);
    expect.soft(lpSummary(placement)).toMatchObject({ delta: 0, changes: 0, since: 2 });
    const win = recordLp("me", "solo", { ...iron, lp: 38 }, 3);
    expect(lpSummary(win)).toEqual({ delta: 38, since: 2, changes: 1, peak: win[2] });
    expect(loadLpHistory("me", "solo").map(p => p.lp)).toEqual([40, 0, 38]);
  });

  it("starts a reference even at the same rank on a confirmed season change, not on January 1", () => {
    const rank = { tier: "GOLD", division: "II", lp: 40, seasonId: 7 };
    const next = { ...rank, lp: 23 };
    recordLp("me", "solo", rank, Date.UTC(2026, 11, 31));
    expect(lpSummary(recordLp("me", "solo", next, Date.UTC(2027, 0, 1)))?.delta).toBe(-17);
    const reset = Date.UTC(2027, 0, 12);
    const points = recordLp("me", "solo", { ...next, seasonId: 8 }, reset);
    expect(lpSummary(points)).toMatchObject({ since: reset, delta: 0, changes: 0 });
    expect(loadLpHistory("me", "solo")).toHaveLength(3);
  });

  it("uses the queue's season ID for the placement, preserving the previous peak in history", () => {
    const gold = { tier: "GOLD", division: "II", lp: 40, seasonId: 7 };
    const iron = { tier: "IRON", division: "IV", lp: 0, seasonId: 8 };
    recordLp("me", "solo", gold, 1);
    recordLp("me", "solo", iron, 2);
    recordLp("me", "solo", { ...iron, lp: 38 }, 3);
    const points = loadLpHistory("me", "solo");
    expect(points).toEqual([{ t: 1, ...gold }, { t: 2, ...iron }, { t: 3, ...iron, lp: 38 }]);
    expect(lpSummary(points)).toEqual({ delta: 38, since: 2, peak: points[2], changes: 1 });
  });

  it("keeps the first reading time when Riot and LCU see the same placement in either order", () => {
    const gold = { tier: "GOLD", division: "II", lp: 40, seasonId: 7 };
    const iron = { tier: "IRON", division: "IV", lp: 0 };
    const confirmed = { ...iron, seasonId: 8 };
    for (const [first, second] of [[iron, confirmed], [confirmed, iron]]) {
      localStorage.clear();
      recordLp("me", "solo", gold, 1);
      recordLp("me", "solo", first, 2);
      recordLp("me", "solo", second, 3);
      recordLp("me", "solo", { ...confirmed, lp: 38 }, 4);
      const points = loadLpHistory("me", "solo");
      expect(points[1]).toEqual({ t: 2, ...confirmed });
      expect(lpSummary(points)).toMatchObject({ since: 2, changes: 1, delta: 38 });
    }
  });

  it("E1 drops the Flex reset from progress but keeps the S11 decline", () => {
    const gold = { t: 1, tier: "GOLD", division: "II", lp: 40 };
    const floor = { t: 2, tier: "IRON", division: "IV", lp: 0 };
    expect(lpSummary([gold, floor], "flex")).toMatchObject({ delta: 0, since: 2 });
    expect(lpSummary([{ ...gold, division: "IV", lp: 50 }, { ...floor, tier: "SILVER" }], "flex")?.delta).toBe(-450);
  });

  it("E1 drops a Flex reset first read after some games", () => {
    const gold = { t: 1, tier: "GOLD", division: "II", lp: 40 };
    expect.soft(lpSummary([gold, { t: 2, tier: "IRON", division: "IV", lp: 38 }], "flex")).toMatchObject({ delta: 0, since: 2 });
    expect(lpSummary([gold, { t: 2, tier: "IRON", division: "III", lp: 20 }], "flex")).toMatchObject({ delta: 0, since: 2 });
  });

  it("E2 separates Iron IV after a missed reset but keeps a known same-season trend", () => {
    const old = { t: 1, tier: "IRON", division: "II", lp: 50 };
    const win = { t: 2, tier: "IRON", division: "IV", lp: 38, seasonId: 8 };
    expect(lpSummary([old, win])).toMatchObject({ delta: 0, since: 2 });
    expect(lpSummary([{ ...old, seasonId: 8 }, win])?.delta).toBe(-212);
  });

  it("puts every rank on one LP scale", () => {
    expect(ladderValue({ tier: "IRON", division: "IV", lp: 0 })).toBe(0);
    expect(ladderValue({ tier: "GOLD", division: "II", lp: 50 })).toBe(3 * 400 + 200 + 50);
    expect(ladderValue({ tier: "MASTER", division: "I", lp: 120 })).toBe(2800 + 120);
    expect(ladderValue({ tier: "GRANDMASTER", division: "I", lp: 500 })).toBe(2800 + 500);
  });

  it("stores a point only when the rank changed, per account and queue", () => {
    recordLp("me", "solo", { tier: "GOLD", division: "IV", lp: 80 }, 1);
    recordLp("me", "solo", { tier: "GOLD", division: "IV", lp: 80 }, 2);
    recordLp("me", "solo", { tier: "GOLD", division: "III", lp: 10 }, 3);
    recordLp("me", "flex", { tier: "SILVER", division: "I", lp: 5 }, 4);
    recordLp("smurf", "solo", { tier: "IRON", division: "I", lp: 5 }, 5);
    recordLp("me", "solo", { tier: "NONE", division: "", lp: 0 }, 6);
    expect(loadLpHistory("me", "solo").map((p) => p.t)).toEqual([1, 3]);
    expect(loadLpHistory("me", "flex")).toHaveLength(1);
    expect(loadLpHistory("smurf", "solo")).toHaveLength(1);
  });

  it("sums up the change since the first point and the peak", () => {
    const pts = [
      { t: 1, tier: "GOLD", division: "IV", lp: 80 },
      { t: 2, tier: "GOLD", division: "III", lp: 30 },
      { t: 3, tier: "GOLD", division: "IV", lp: 90 },
    ];
    expect(lpSummary(pts)).toEqual({ delta: 10, since: 1, changes: 2, peak: pts[1] });
    expect(lpSummary([])).toBeNull();
  });

  it("ignores broken stored data", () => {
    localStorage.setItem("draftboard:lp-history:solo:me", "{oops");
    expect(loadLpHistory("me", "solo")).toEqual([]);
  });
});

describe("lpHistory from two sources", () => {
  beforeEach(() => localStorage.clear());
  it("Master and above: the client and Riot name the division differently, it is the same reading", () => {
    recordLp("me", "flex", { tier: "MASTER", division: "NA", lp: 30 }, 1);
    recordLp("me", "flex", { tier: "MASTER", division: "I", lp: 30 }, 2);
    expect(loadLpHistory("me", "flex")).toHaveLength(1);
  });
});

describe("lpHistory with the games Riot counted", () => {
  beforeEach(() => localStorage.clear());
  const gold = { tier: "GOLD", division: "II", lp: 40, wins: 60, losses: 55 };
  const day = 86_400_000;

  it("a real big fall stays a loss when enough losses were counted", () => {
    recordLp("me", "solo", gold, day);
    // Gold II 40 -> Silver III 20: -520 over 25 losses and 4 wins.
    const real = recordLp("me", "solo", { tier: "SILVER", division: "III", lp: 20, wins: 64, losses: 80 }, day + 20 * 3_600_000);
    expect(lpSummary(real)).toMatchObject({ delta: -520, changes: 1 });
  });

  it.each(["solo", "flex"] as const)("a new season is never a loss of 1440 (%s)", (queue) => {
    recordLp("me", queue, gold, day);
    const reset = recordLp("me", queue, { tier: "IRON", division: "IV", lp: 0, wins: 1, losses: 4 }, 20 * day);
    expect(lpSummary(reset, queue)).toMatchObject({ delta: 0, changes: 0, since: 20 * day });
    expect(reset).toHaveLength(2); // the old history is kept
  });

  it("a new season that starts close to the old rank is not a loss either", () => {
    recordLp("me", "flex", gold, day);
    const reset = recordLp("me", "flex", { tier: "GOLD", division: "III", lp: 10, wins: 3, losses: 2 }, 20 * day);
    expect(lpSummary(reset, "flex")).toMatchObject({ delta: 0, changes: 0 });
  });

  it("ignores an old answer that arrives after a newer one", () => {
    recordLp("me", "solo", gold, 1000);
    recordLp("me", "solo", { ...gold, lp: 61, wins: 61 }, 60_000);
    const after = recordLp("me", "solo", gold, 90_000);
    expect(after.map((p) => p.lp)).toEqual([40, 61]);
  });
});

describe("lpHistory with a read that contradicts the one before", () => {
  beforeEach(() => localStorage.clear());
  const good = { tier: "GOLD", division: "II", lp: 40, wins: 25, losses: 21, seasonId: 11 };
  const bad = { ...good, lp: 78, wins: 26, losses: 4 };
  const min = 60_000;
  const lps = (queue: "solo" | "flex" = "solo", account = "me") => loadLpHistory(account, queue).map((p) => p.lp);

  it.each([
    ["solo", 1000], ["solo", 3 * 60 * min], ["flex", 1000], ["flex", 3 * 60 * min],
  ] as const)("same season, a win more but 17 losses fewer: no +38 (%s, %i ms later)", (queue, later) => {
    const before = recordLp("me", queue, good, 1);
    const after = recordLp("me", queue, bad, 1 + later);
    expect(after).toEqual(before);
    expect(lpSummary(after, queue)).toMatchObject({ delta: 0, changes: 0 });
    // The next good read goes on from the last good one.
    const next = recordLp("me", queue, { ...good, lp: 60, wins: 26 }, 2 + later);
    expect(lpSummary(next, queue)).toMatchObject({ delta: 20, changes: 1 });
  });

  it.each([
    ["fewer wins", { wins: 20, losses: 30 }],
    ["fewer of both", { wins: 2, losses: 3 }],
    ["same wins, fewer losses", { wins: 25, losses: 20 }],
  ])("same season, hours later, %s: not stored either", (_, counts) => {
    const before = recordLp("me", "solo", good, 1);
    expect(recordLp("me", "solo", { ...good, lp: 78, ...counts }, 5 * 60 * min)).toEqual(before);
  });

  it("the same rank with contradictory counts changes nothing", () => {
    const floor = { tier: "IRON", division: "IV", lp: 0, wins: 5, losses: 21, seasonId: 11 };
    const before = recordLp("me", "solo", floor, 1);
    expect(recordLp("me", "solo", { ...floor, wins: 6, losses: 4 }, 60 * min)).toEqual(before);
  });

  it("one good read in between and the doubt starts again", () => {
    recordLp("me", "solo", good, 1);
    recordLp("me", "solo", bad, 60 * min);
    recordLp("me", "solo", good, 70 * min);
    recordLp("me", "solo", bad, 80 * min);
    expect(lps()).toEqual([40]);
  });

  it("repeated at once it is the same doubt; two contradictory reads don't confirm each other", () => {
    recordLp("me", "solo", good, 1);
    recordLp("me", "solo", bad, 60 * min);
    recordLp("me", "solo", bad, 74 * min);
    expect(lps()).toEqual([40]);
    recordLp("me", "solo", { ...bad, lp: 90, wins: 3, losses: 2 }, 80 * min);
    expect(lps()).toEqual([40]);
  });

  it("counts that went back and stay there are a restart the client gave no new ID: never frozen, never compared", () => {
    recordLp("me", "solo", good, 1);
    recordLp("me", "solo", { ...good, tier: "IRON", division: "IV", lp: 0, wins: 1, losses: 4 }, 100 * min);
    const h = recordLp("me", "solo", { ...good, tier: "IRON", division: "IV", lp: 38, wins: 2, losses: 4 }, 140 * min);
    expect(h.map((p) => p.lp)).toEqual([40, 0, 38]);
    expect(lpSummary(h)).toMatchObject({ delta: 38, changes: 1, since: 100 * min });
    expect(recordLp("me", "solo", { ...h[2], lp: 58, wins: 3 }, 180 * min).map((p) => p.lp)).toEqual([40, 0, 38, 58]);
  });

  it.each(["solo", "flex"] as const)("a restart backed by the very same rank is stored too (%s)", (queue) => {
    const restart = { ...good, lp: 23, wins: 3, losses: 2 };
    recordLp("me", queue, good, 1);
    recordLp("me", queue, restart, 100 * min);
    // The same answer again backs nothing: it could be an old one. A game more does.
    recordLp("me", queue, restart, 140 * min);
    expect(loadLpHistory("me", queue)).toEqual([{ ...good, t: 1 }]);
    recordLp("me", queue, { ...restart, losses: 3 }, 150 * min);
    expect(loadLpHistory("me", queue)).toEqual([{ ...good, t: 1 }, { ...restart, t: 100 * min, seen: { wins: 3, losses: 3, t: 150 * min } }]);
    expect(lpSummary(recordLp("me", queue, { ...restart, lp: 43, wins: 4, losses: 3 }, 180 * min), queue)).toMatchObject({ delta: 20, changes: 1 });
  });

  it("a first read that was the wrong one doesn't stop the history for the season", () => {
    recordLp("me", "solo", { ...good, lp: 90, wins: 90, losses: 210 }, 1);
    recordLp("me", "solo", good, 60 * min);
    const h = recordLp("me", "solo", { ...good, lp: 60, wins: 26 }, 100 * min);
    expect(h.map((p) => p.lp)).toEqual([90, 40, 60]);
    expect(lpSummary(h)).toMatchObject({ delta: 20, changes: 1 });
  });

  it("an account or a queue in doubt says nothing about the others", () => {
    recordLp("me", "solo", good, 1);
    recordLp("me", "flex", good, 1);
    recordLp("smurf", "solo", good, 1);
    recordLp("me", "solo", bad, 60 * min);
    // Neither confirms what was read in Solo/Duo of "me".
    recordLp("me", "flex", bad, 90 * min);
    recordLp("smurf", "solo", bad, 90 * min);
    expect([lps(), lps("flex"), lps("solo", "smurf")]).toEqual([[40], [40], [40]]);
    recordLp("me", "flex", { ...good, lp: 55, wins: 26 }, 91 * min);
    expect([lps(), lps("flex"), lps("solo", "smurf")]).toEqual([[40], [40, 55], [40]]);
  });

  it.each([0, undefined])("losses the client doesn't give (%s) contradict nothing", (losses) => {
    recordLp("me", "solo", good, 1);
    expect(lpSummary(recordLp("me", "solo", { ...bad, losses }, 60 * min))).toMatchObject({ delta: 38, changes: 1 });
  });

  it.each([0, undefined])("a read without losses (%s) in between doesn't hide the contradiction", (losses) => {
    recordLp("me", "solo", good, 1);
    recordLp("me", "solo", { ...good, lp: 60, wins: 26, losses }, 60 * min);
    const h = recordLp("me", "solo", { ...good, lp: 98, wins: 27, losses: 4 }, 120 * min);
    expect(h.map((p) => p.lp)).toEqual([40, 60]);
    expect(lpSummary(recordLp("me", "solo", { ...good, lp: 80, wins: 27, losses: 21 }, 180 * min))).toMatchObject({ delta: 40, changes: 2 });
    // The same three, stored by an earlier version.
    expect(lpSummary([{ ...good, t: 1 }, { ...good, lp: 60, wins: 26, losses, t: 2 }, { ...good, lp: 98, wins: 27, losses: 4, t: 3 }])).toMatchObject({ delta: 0, changes: 0 });
  });

  it("a restart read without losses at first is not a contradiction later", () => {
    recordLp("me", "solo", good, 1);
    recordLp("me", "solo", { ...good, lp: 0, wins: 1, losses: 0 }, 100 * min);
    recordLp("me", "solo", { ...good, lp: 20, wins: 2, losses: 0 }, 140 * min);
    const h = recordLp("me", "solo", { ...good, lp: 5, wins: 2, losses: 1 }, 180 * min);
    expect(h.map((p) => p.lp)).toEqual([40, 0, 20, 5]);
    expect(lpSummary(h)).toMatchObject({ delta: 5, changes: 2 });
  });

  it("a contradictory read without a season counts for nothing: the good one after it does", () => {
    const { seasonId: _, ...riot } = bad;
    recordLp("me", "solo", good, 1);
    recordLp("me", "solo", riot, 60 * min);
    const h = recordLp("me", "solo", { ...good, lp: 60, wins: 26 }, 120 * min);
    expect(lpSummary(h)).toMatchObject({ delta: 20, changes: 1 });
    expect(lpSummary(recordLp("me", "solo", { ...good, lp: 80, wins: 27 }, 180 * min))).toMatchObject({ delta: 40, changes: 2 });
  });

  it("a new season read first without its ID goes on from the first read that says it", () => {
    recordLp("me", "solo", good, 1);
    recordLp("me", "solo", { tier: "IRON", division: "IV", lp: 0, wins: 1, losses: 4 }, 60 * min);
    const h = recordLp("me", "solo", { tier: "IRON", division: "IV", lp: 38, wins: 2, losses: 4, seasonId: 12 }, 120 * min);
    expect(lpSummary(h)).toMatchObject({ delta: 0, changes: 0, since: 120 * min });
    const next = recordLp("me", "solo", { tier: "IRON", division: "IV", lp: 58, wins: 3, losses: 4, seasonId: 12 }, 180 * min);
    expect(lpSummary(next)).toMatchObject({ delta: 20, changes: 1 });
  });

  it("a verified win or loss counts as always, however big the change", () => {
    recordLp("me", "solo", good, 1);
    recordLp("me", "solo", { ...good, lp: 78, wins: 26 }, 30 * min);
    expect(lpSummary(recordLp("me", "solo", { ...good, lp: 60, wins: 26, losses: 22 }, 60 * min))).toMatchObject({ delta: 20, changes: 2 });
    const jump = recordLp("me", "solo", { ...good, tier: "PLATINUM", lp: 60, wins: 31, losses: 22 }, 300 * min);
    expect(lpSummary(jump)).toMatchObject({ delta: 420, changes: 3 });
  });

  it("another season is stored at once, with more wins than the last one too", () => {
    recordLp("me", "solo", good, 1);
    const next = recordLp("me", "solo", { ...bad, seasonId: 12 }, 1000);
    expect(next.map((p) => p.lp)).toEqual([40, 78]);
    expect(lpSummary(next)).toMatchObject({ delta: 0, changes: 0, since: 1000 });
  });

  it("with no season to compare, fewer losses are stored, not counted", () => {
    const { seasonId: _, ...riot } = bad;
    recordLp("me", "solo", good, 1);
    const h = recordLp("me", "solo", riot, 20 * 24 * 60 * min);
    expect(JSON.parse(localStorage.getItem("draftboard:lp-history:solo:me")!)).toHaveLength(2);
    expect(h).toHaveLength(1);
    expect(lpSummary(h)).toMatchObject({ delta: 0, changes: 0 });
  });

  it("what an earlier version stored stays, but no longer counts as LP won", () => {
    const stored = [{ ...good, t: 1 }, { ...bad, t: 1001 }];
    expect(lpSummary(stored)).toMatchObject({ delta: 0, changes: 0 });
    expect(lpSummary(stored, "flex")).toMatchObject({ delta: 0, changes: 0 });
  });

  it("broken or full storage never throws", () => {
    recordLp("me", "solo", good, 1);
    localStorage.setItem("draftboard:lp-held:solo:me", "{oops");
    expect(recordLp("me", "solo", bad, 60 * min).map((p) => p.lp)).toEqual([40]);
    localStorage.setItem("draftboard:lp-held:solo:me", "null");
    expect(recordLp("me", "solo", bad, 90 * min).map((p) => p.lp)).toEqual([40]);
  });
});

describe.each(["solo", "flex"] as const)("lpHistory keeps what it already knew (%s)", (queue) => {
  beforeEach(() => localStorage.clear());
  const min = 60_000;
  const good = { tier: "GOLD", division: "II", lp: 40, wins: 25, losses: 21, seasonId: 11 };
  const floor = { tier: "IRON", division: "IV", lp: 0, wins: 0, losses: 1, seasonId: 12 };
  const bare = ({ seasonId: _, ...r }: typeof good) => r;
  const put = (r: Parameters<typeof recordLp>[2], t: number, account = "me") => recordLp(account, queue, r, t);
  const lps = (account = "me") => loadLpHistory(account, queue).map((p) => p.lp);
  const delta = () => lpSummary(loadLpHistory("me", queue), queue)?.delta;
  const held = `draftboard:lp-held:${queue}:me`;
  const raw = () => JSON.parse(localStorage.getItem(`draftboard:lp-history:${queue}:me`)!) as LpPoint[];

  // F29-1
  it.each([
    ["no season nor losses", { seasonId: undefined, losses: undefined }],
    ["no season, zero losses", { seasonId: undefined, losses: 0 }],
    ["no season", { seasonId: undefined }],
    ["no losses", { losses: undefined }],
    ["no season nor counts", { seasonId: undefined, wins: undefined, losses: undefined }],
  ])("an incomplete read in between (%s) doesn't hide a contradiction", (_, missing) => {
    put(good, 1);
    put({ ...good, lp: 52, wins: 26, ...missing }, 60 * min);
    put({ ...good, lp: 78, wins: 27, losses: 4 }, 120 * min);
    // Without its season it waits, stored.
    expect(raw().map((p) => p.lp)).toEqual([40, 52]);
    expect(lps()).toEqual("seasonId" in missing ? [40] : [40, 52]);
    put({ ...good, lp: 70, wins: 27 }, 121 * min);
    expect(delta()).toBe(30);
  });

  it("several incomplete reads in a row don't hide it either, with a season or without", () => {
    put(good, 1);
    for (const n of [1, 2, 3]) put({ ...bare(good), lp: 40 + n * 10, wins: 25 + n, losses: undefined }, n * 60 * min);
    put({ ...good, lp: 99, wins: 29, losses: 4 }, 300 * min);
    put({ ...bare(good), lp: 99, wins: 29, losses: 4 }, 180 * min + 1);
    expect(raw().slice(0, 4).map((p) => p.lp)).toEqual([40, 50, 60, 70]);
    expect(lps()).toEqual([40]);
  });

  it("an incomplete read is given no season", () => {
    put(good, 1);
    expect(put({ ...bare(good), lp: 52, wins: 26, losses: undefined }, 60 * min)).toHaveLength(1);
    expect(raw()[1].seasonId).toBeUndefined();
  });

  it("what 2912a stored as +38 after an incomplete read stays, but no longer counts", () => {
    const stored = [{ ...good, t: 1 }, { ...bare(good), lp: 52, wins: 26, losses: undefined, t: 2 }, { ...good, lp: 78, wins: 27, losses: 4, t: 3 }];
    expect(lpSummary(stored, queue)).toMatchObject({ delta: 0, changes: 0 });
  });

  // F29-2
  it("a win and a loss that leave the LP as it was still count", () => {
    put(good, 1);
    put({ ...good, wins: 26, losses: 22 }, 60 * min);
    expect(loadLpHistory("me", queue)).toHaveLength(1); // not a change on the chart
    put({ ...good, lp: 78, wins: 27 }, 61 * min);
    expect(lps()).toEqual([40]);
    put({ ...good, lp: 58, wins: 27, losses: 22 }, 62 * min);
    expect(delta()).toBe(18);
  });

  it("games read without season take nothing from a read that has it", () => {
    put(good, 1);
    put({ ...bare(good), wins: 26, losses: 22 }, 60 * min);
    expect(lps()).toEqual([40]);
    put({ ...good, lp: 24, losses: 22 }, 61 * min);
    expect(lpSummary(loadLpHistory("me", queue), queue)).toMatchObject({ delta: -16, changes: 1 });
  });

  it("the counts at the first read of a rank stay as they were, for the games in between", () => {
    put(good, 1);
    put({ ...good, wins: 26, losses: 22 }, 60 * min);
    expect(loadLpHistory("me", queue)[0]).toMatchObject({ ...good, t: 1 });
  });

  it("a flat read without losses doesn't erase the ones known", () => {
    put(good, 1);
    put({ ...good, wins: 26, losses: 22 }, 60 * min);
    put({ ...good, wins: 27, losses: 0 }, 61 * min);
    put({ ...good, lp: 78, wins: 28 }, 62 * min);
    expect(lps()).toEqual([40]);
  });

  it("the contradiction with a flat read, backed later, is a new start and not +38", () => {
    put(good, 1);
    put({ ...good, wins: 26, losses: 22 }, 60 * min);
    const back = { ...good, lp: 78, wins: 27 };
    put(back, 61 * min);
    put(back, 80 * min);
    expect(lps()).toEqual([40]);
    put({ ...back, wins: 28 }, 81 * min);
    expect(lps()).toEqual([40, 78]);
    expect(delta()).toBe(0);
  });

  // F29-3
  it("an answer of the season before, arriving late, changes nothing", () => {
    put(good, 1);
    put(floor, 60 * min);
    for (const t of [61, 62, 90, 600]) put(good, t * min);
    put({ ...good, lp: 20, wins: 24, losses: 20 }, 601 * min);
    put({ ...good, losses: undefined }, 602 * min);
    expect(lps()).toEqual([40, 0]);
    put({ ...floor, wins: 1, lp: 38 }, 700 * min);
    expect(delta()).toBe(38);
  });

  it("the order is told by the counts that start over, not by the number of the season", () => {
    put({ ...good, seasonId: 12 }, 1);
    put({ ...floor, seasonId: 3 }, 60 * min);
    put({ ...good, seasonId: 12 }, 61 * min);
    put({ ...floor, seasonId: 3, wins: 1, lp: 38 }, 62 * min);
    expect(lps()).toEqual([40, 0, 38]);
    expect(delta()).toBe(38);
  });

  it("the late answer is known two seasons later too", () => {
    put(good, 1);
    put({ ...floor, wins: 9, losses: 9 }, 60 * min);
    put({ ...floor, lp: 10, seasonId: 13, wins: 1 }, 120 * min);
    put(good, 121 * min);
    put({ ...floor, wins: 9, losses: 9 }, 122 * min);
    expect(lps()).toEqual([40, 0, 10]);
  });

  it("the same late answer without its season is not LP won", () => {
    put(good, 1);
    put(floor, 60 * min);
    put(bare(good), 120 * min);
    expect(lps()).toEqual([40, 0]);
    expect(delta()).toBe(0);
  });

  it.each([
    ["fewer games than it had", { lp: 45, wins: 20, losses: 18 }],
    ["no losses", { lp: 45, wins: 20, losses: undefined }],
    ["another division", { division: "III", lp: 90, wins: 24, losses: 21 }],
  ])("an answer without season that fits the one before is not LP won in the new one: %s", (_, was) => {
    put(good, 1);
    put(floor, 60 * min);
    put({ ...floor, wins: 1, lp: 38 }, 120 * min);
    for (const t of [121, 180, 900]) put({ ...bare(good), ...was }, t * min);
    expect(lps()).toEqual([40, 0, 38]);
    expect(delta()).toBe(38);
    put({ ...floor, wins: 2, lp: 58 }, 901 * min);
    expect(delta()).toBe(58);
  });

  it("one with games the season before didn't have either can be of both: it waits, not +1400", () => {
    const riot = { ...bare(good), lp: 65, wins: 30, losses: 25 };
    put(good, 1);
    put(floor, 60 * min);
    put(riot, 61 * min);
    expect(lps()).toEqual([40, 0]);
    put(riot, 120 * min);
    expect(delta()).toBe(0);
    put({ ...riot, lp: 85, wins: 31 }, 180 * min);
    expect(delta()).toBe(0);
    put({ ...floor, wins: 1, lp: 38 }, 240 * min);
    expect(delta()).toBe(38);
    put({ ...floor, wins: 2, lp: 58 }, 300 * min);
    expect(delta()).toBe(58);
  });

  it("what an earlier version stored that way no longer counts", () => {
    const stored = [{ ...good, t: 1 }, { ...floor, t: 2 }, { ...bare(good), wins: 20, losses: 18, t: 3 }];
    expect(lpSummary(stored, queue)).toMatchObject({ delta: 0, changes: 0 });
  });

  it("answers without season that fit the new one count once a read says it is still that one", () => {
    put(good, 1);
    put({ ...floor, tier: "SILVER", wins: 3, losses: 2 }, 60 * min);
    put({ ...bare(floor), tier: "SILVER", lp: 21, wins: 4, losses: 2 }, 120 * min);
    put({ ...bare(floor), tier: "SILVER", division: "III", lp: 5, wins: 9, losses: 3 }, 600 * min);
    expect(delta()).toBe(0);
    put({ ...floor, tier: "SILVER", division: "III", lp: 25, wins: 10, losses: 3 }, 660 * min);
    expect(delta()).toBe(125);
  });

  it("a season left behind with more games waits; only a day of games after it makes it a new start", () => {
    const on = { ...good, lp: 60, wins: 26 };
    put(good, 1);
    put(floor, 60 * min);
    put(on, 61 * min);
    expect(lps()).toEqual([40, 0]);
    put(on, 80 * min);
    put({ ...on, wins: 27 }, 1500 * min);
    put(on, 3000 * min);
    expect(lps()).toEqual([40, 0]);
    // The last season was the wrong read: it can't stop the history for good.
    put({ ...on, wins: 28, lp: 80 }, 4500 * min);
    expect(lps()).toEqual([40, 0, 60, 80]);
    expect(delta()).toBe(20);
  });

  it("without proof of the order nothing is thrown away, and nothing is won", () => {
    put({ ...good, wins: 3, losses: 2 }, 1);
    put({ ...good, seasonId: 12, lp: 60, wins: 10, losses: 9 }, 60 * min);
    put({ ...good, wins: 3, losses: 2 }, 61 * min);
    expect(lps()).toEqual([40, 60, 40]);
    expect(delta()).toBe(0);
    put({ ...good, seasonId: 12, lp: 80, wins: 11, losses: 9 }, 62 * min);
    expect(lps()).toEqual([40, 60, 40, 80]);
    expect(delta()).toBe(0);
  });

  // F29-4
  const bad = { ...good, lp: 78, wins: 26, losses: 4 };
  it.each([
    ["only a time and a season", { t: 1, seasonId: 11 }],
    ["no rank", { ...bad, t: 1, tier: undefined }],
    ["a rank that doesn't exist", { ...bad, t: 1, tier: "WOOD" }],
    ["a division that is not text", { ...bad, t: 1, division: 2 }],
    ["LP that are text", { ...bad, t: 1, lp: "78" }],
    ["LP that are null", { ...bad, t: 1, lp: null }],
    ["negative LP", { ...bad, t: 1, lp: -5 }],
    ["counts that are text", { ...bad, t: 1, wins: "26" }],
    ["negative counts", { ...bad, t: 1, losses: -4 }],
    ["half a game", { ...bad, t: 1, wins: 25.5 }],
    ["no time", { ...bad, t: undefined }],
    ["a time that is text", { ...bad, t: "1" }],
    ["a time still to come", { ...bad, t: 9e12 }],
    ["another season", { ...bad, t: 1, seasonId: 12 }],
    ["nothing contradictory", { ...good, t: 1, losses: 0 }],
    ["a list", [bad]],
    ["a text", "bad"],
    ["a number", 5],
  ])("a broken read in wait backs nothing: %s", (_, value) => {
    put(good, 1);
    localStorage.setItem(held, JSON.stringify(value));
    const h = put(bad, 900 * min);
    expect(h).toEqual([{ ...good, t: 1 }]);
    expect(lpSummary(h, queue)?.delta).toBe(0);
    // And it doesn't get in the way: this one waits in its place.
    expect(put({ ...bad, wins: 27 }, 916 * min).map((p) => p.lp)).toEqual([40, 78]);
    expect(delta()).toBe(0);
  });

  it("broken confirmed counts in storage don't throw nor block", () => {
    for (const seen of [null, 5, "x", [], {}, { wins: "26", losses: null }, { wins: -1, losses: 1e999 }]) {
      localStorage.setItem(`draftboard:lp-history:${queue}:me`, JSON.stringify([{ ...good, t: 1, seen, seenBare: seen }]));
      expect(put({ ...good, lp: 60, wins: 26 }, 60 * min).map((p) => p.lp)).toEqual([40, 60]);
      expect(delta()).toBe(20);
    }
  });

  it("a read that is not a rank is not stored", () => {
    put(good, 1);
    for (const r of [{ lp: undefined }, { lp: Number.NaN }, { lp: -1 }, { division: undefined }, { wins: -3 }, { losses: 2.5 }]) put({ ...good, ...r } as typeof good, 60 * min);
    expect(loadLpHistory("me", queue)).toEqual([{ ...good, t: 1 }]);
  });

  // Restarts, accounts and queues
  it("a restart that keeps its season, seen first without it", () => {
    put(good, 1);
    put({ ...bare(floor), wins: 1, losses: 4 }, 60 * min);
    put({ ...floor, seasonId: 11, lp: 38, wins: 2, losses: 4 }, 120 * min);
    put({ ...floor, seasonId: 11, lp: 38, wins: 2, losses: 4 }, 140 * min);
    expect(delta()).toBe(0);
    put({ ...floor, seasonId: 11, lp: 58, wins: 3, losses: 4 }, 200 * min);
    expect(delta()).toBe(20);
  });

  it("the same rank in a new season keeps its own counts", () => {
    put(bare(good), 1);
    put({ ...good, seasonId: 12, wins: 1, losses: 2 }, 24 * 60 * min);
    put({ ...good, seasonId: 12, lp: 60, wins: 2, losses: 2 }, 25 * 60 * min);
    expect(lps()).toEqual([40, 40, 60]);
    expect(delta()).toBe(20);
  });

  it("Riot first, then the client with a win and a loss more and the same LP: one point, and they count", () => {
    put(bare(good), 1);
    put({ ...good, wins: 26, losses: 22 }, 60 * min);
    put({ ...good, lp: 78, wins: 27 }, 61 * min);
    expect(loadLpHistory("me", queue)).toMatchObject([{ ...good, t: 1 }]);
  });

  it("what one account or queue knows says nothing of the others", () => {
    const other = queue === "solo" ? "flex" : "solo";
    const few = { ...good, wins: 2, losses: 1 };
    put(good, 1);
    put({ ...good, wins: 26, losses: 22 }, 60 * min);
    put(floor, 120 * min);
    put(few, 121 * min, "smurf");
    recordLp("me", other, few, 121 * min);
    put({ ...few, lp: 60, wins: 3 }, 180 * min, "smurf");
    recordLp("me", other, { ...few, lp: 60, wins: 3 }, 180 * min);
    expect([lps(), lps("smurf"), loadLpHistory("me", other).map((p) => p.lp)]).toEqual([[40, 0], [40, 60], [40, 60]]);
  });
});

describe.each(["solo", "flex"] as const)("a read without season adds LP only when its season is proved (%s)", (queue) => {
  beforeEach(() => localStorage.clear());
  const min = 60_000, day = 1440 * min;
  const iron = (lp: number, wins: number, losses: number | undefined, seasonId?: number) => ({ tier: "IRON", division: "IV", lp, wins, losses, seasonId });
  const put = (r: ReturnType<typeof iron>, t: number, account = "me") => recordLp(account, queue, r, t);
  const sum = (account = "me") => lpSummary(loadLpHistory(account, queue), queue);
  const raw = () => JSON.parse(localStorage.getItem(`draftboard:lp-history:${queue}:me`)!) as LpPoint[];

  // Astra's audit of 2912d.
  it("an old answer never stored, without season, one win away: no +80, and +20 once confirmed", () => {
    const master = (lp: number, wins: number, seasonId?: number) => ({ tier: "MASTER", division: "I", lp, wins, losses: 2, seasonId });
    put(master(280, 9, 1), 1);
    put(master(100, 3, 2), 3000 * min);
    put(master(180, 4), 3001 * min);
    expect(sum()).toMatchObject({ delta: 0, changes: 0, peak: { lp: 100 } });
    for (const t of [3040, 3045]) {
      put(master(120, 4, 2), t * min);
      expect(sum()).toMatchObject({ delta: 20, changes: 1, peak: { lp: 120 } });
    }
  });

  it("the same answer as the client's, read before without season, keeps its time", () => {
    put(iron(10, 25, 21, 11), 1);
    put(iron(30, 26, 21), 60 * min);
    put(iron(30, 26, 21, 11), 500 * min);
    expect(loadLpHistory("me", queue).map((p) => [p.lp, p.t])).toEqual([[10, 1], [30, 60 * min]]);
  });

  it("an answer with fewer games than the season already has is not even kept", () => {
    put(iron(40, 25, 21, 11), 1);
    put(iron(45, 20, 18), 1 * min);
    put(iron(60, 26, 21, 11), 60 * min);
    put(iron(45, 20, 18), 61 * min);
    expect(raw().map((p) => p.lp)).toEqual([40, 60]);
  });

  it("one that waits is not proved by the same rank with other games", () => {
    put(iron(50, 34, 29, 13), 1);
    put(iron(36, 35, 31, 13), 60 * min);
    put(iron(50, 36, 31), 61 * min);
    put(iron(50, 37, 32, 13), 62 * min);
    expect(sum()).toMatchObject({ delta: 0, changes: 2, since: 1 });
    expect(raw()).toHaveLength(4);
  });

  it("one that waits is not proved by another season that starts the same way", () => {
    put(iron(50, 34, 29, 13), 1);
    put(iron(0, 0, 1), 3000 * min);
    put(iron(0, 0, 1, 14), 6000 * min);
    expect(sum()).toMatchObject({ delta: 0, changes: 0, since: 6000 * min });
  });

  it("games an earlier version stored from a read without season take nothing away", () => {
    const old = { ...iron(10, 25, 21, 11), t: 1, seenBare: { wins: 26, losses: 22, t: 60 * min } };
    localStorage.setItem(`draftboard:lp-history:${queue}:me`, JSON.stringify([old]));
    put(iron(30, 26, 21, 11), 120 * min);
    expect(sum()).toMatchObject({ delta: 20, changes: 1 });
  });

  it("with no season in any read: more games than there was time for, and an old answer again, count for nothing", () => {
    put(iron(10, 25, 21), 1);
    put(iron(30, 60, 50), 60 * min);
    expect(sum()).toMatchObject({ delta: 0, changes: 0 });
    localStorage.clear();
    put(iron(10, 25, 21), 1);
    put(iron(30, 26, 21), 60 * min);
    put(iron(10, 25, 21), 120 * min);
    expect(sum()).toMatchObject({ delta: 20, changes: 1 });
  });

  it("the same rank months later can be of another season: it keeps its own time", () => {
    put(iron(10, 3, 2), 1);
    put(iron(10, 4, 3, 12), 60 * day);
    expect(sum()).toMatchObject({ delta: 0, changes: 0, since: 60 * day });
  });

  it("before any season is read, one that the first of them contradicts doesn't count", () => {
    put(iron(10, 3, 2), 3000 * min);
    put(iron(90, 4, 2), 3001 * min);
    put(iron(30, 4, 2, 12), 3002 * min);
    expect(sum()).toMatchObject({ delta: 20, changes: 1, peak: { lp: 30 } });
  });

  it("the ones that wait never push out the ones proved", () => {
    put(iron(10, 25, 21, 11), 1);
    for (let i = 1; i <= 320; i++) put(iron(i % 90, 26, 21), i * min);
    expect(raw()).toHaveLength(300);
    expect(sum()).toMatchObject({ delta: 0, since: 1 });
  });

  it("few games that fit both seasons: it is stored, and the last LP known stays", () => {
    put(iron(10, 2, 2, 11), 1);
    put(iron(30, 3, 2, 11), 60 * min);
    put(iron(59, 4, 3), 3 * day);
    expect(raw()).toHaveLength(3);
    expect(sum()).toMatchObject({ delta: 20, changes: 1, peak: { lp: 30 } });
  });

  it("the client reads the same season later: only what it says counts", () => {
    put(iron(10, 2, 2, 11), 1);
    put(iron(59, 4, 3), 3 * day);
    expect(sum()).toMatchObject({ delta: 0, changes: 0 });
    put(iron(75, 5, 3, 11), 4 * day);
    expect(sum()).toMatchObject({ delta: 65, changes: 1, peak: { lp: 75 } });
  });

  it("the client says later that it was another one: neither takes LP from the other", () => {
    put(iron(10, 2, 2, 11), 1);
    put(iron(30, 3, 2, 11), 60 * min);
    put(iron(59, 4, 3), 3 * day);
    put(iron(75, 5, 3, 12), 4 * day);
    expect(sum()).toMatchObject({ delta: 0, changes: 0, since: 4 * day });
    put(iron(95, 6, 3, 12), 4 * day + 60 * min);
    expect(sum()).toMatchObject({ delta: 20, changes: 1 });
  });

  it("however well its games fit, it waits for the client", () => {
    put(iron(10, 25, 21, 11), 1);
    put(iron(30, 26, 21), 60 * min);
    put(iron(50, 27, 21), 120 * min);
    expect(sum()).toMatchObject({ delta: 0, changes: 0 });
    put(iron(50, 27, 21, 11), 125 * min);
    expect(sum()).toMatchObject({ delta: 40, changes: 1 });
  });

  it("with no season in any read, the time a new one needs: 46 games are more than 7 hours", () => {
    put(iron(10, 25, 21), 1);
    put(iron(30, 26, 21), 1 + 47 * 10 * min - 15 * min);
    expect(sum()).toMatchObject({ delta: 0, changes: 0 });
    localStorage.clear();
    put(iron(10, 25, 21), 1);
    put(iron(30, 26, 21), 47 * 10 * min - 15 * min);
    expect(sum()).toMatchObject({ delta: 20, changes: 1 });
  });

  it("nor more games than there was time for: a late answer of an unknown season", () => {
    put(iron(0, 0, 1, 12), 1);
    put(iron(45, 25, 21), 60 * min);
    expect(sum()).toMatchObject({ delta: 0, changes: 0 });
    put(iron(38, 1, 1, 12), 90 * min);
    expect(sum()?.delta).toBe(38);
  });

  it("when the client doesn't say the losses, more of them than there was time for prove nothing", () => {
    put(iron(0, 1, undefined, 12), 1);
    put(iron(45, 3, 21), 60 * min);
    expect(sum()).toMatchObject({ delta: 0, changes: 0 });
  });

  it("without the losses, only the wins are counted", () => {
    put(iron(10, 3, 9, 11), 1);
    put(iron(30, 4, undefined), 60 * min);
    expect(sum()).toMatchObject({ delta: 0, changes: 0 });
  });

  it("the same rank in both seasons doesn't give the old read the new ID", () => {
    put(iron(60, 5, 5, 11), 1);
    put(iron(0, 0, 2), 2 * day);
    put(iron(0, 1, 3, 12), 9 * day);
    put(iron(27, 2, 3, 12), 9 * day + 60 * min);
    expect(raw()[1].seasonId).toBeUndefined();
    expect(sum()).toMatchObject({ delta: 27, changes: 1, since: 9 * day });
  });

  it("the first read of the client doesn't join what was read before without season, if nothing proves it", () => {
    put(iron(10, 1, 2), 1);
    put(iron(38, 2, 2, 12), 2 * day);
    put(iron(58, 3, 2, 12), 2 * day + 60 * min);
    expect(sum()).toMatchObject({ delta: 20, since: 2 * day });
    expect(loadLpHistory("me", queue)).toHaveLength(3);
  });

  it("without a season in any read either: it is kept, not counted", () => {
    put(iron(10, 1, 2), 1);
    expect(put(iron(38, 2, 2), 2 * day)).toHaveLength(2);
    expect(sum()).toMatchObject({ delta: 0, changes: 0, since: 1 });
    // What earlier versions stored without counts stays as it was.
    const old = [10, 38].map((lp, t) => ({ tier: "IRON", division: "IV", lp, t }));
    expect(lpSummary(old, queue)).toMatchObject({ delta: 28, changes: 1 });
  });

  // Astra's bordes.log of 2912c.
  const was = { tier: "IRON", division: "III", lp: 80, wins: 40, losses: 38, seasonId: 1 };
  const first = iron(60, 3, 2, 2), won = iron(80, 4, 2, 2);
  it.each([1, 16, 120, 1440, 14400])("a season never read before, older by its ID and its games, changes nothing (%i min)", (gap) => {
    put(first, 1);
    for (const i of [1, 2, 3]) put(was, i * gap * min);
    expect(sum()).toMatchObject({ delta: 0, changes: 0, since: 1 });
    put(won, 4 * gap * min);
    expect(sum()).toMatchObject({ delta: 20, changes: 1 });
  });

  it("the season before, with more wins than were read, repeated: nothing goes back to it", () => {
    put(was, 1);
    put(first, 10 * day);
    for (const i of [1, 2, 3, 4]) put({ ...was, wins: 41 }, (10 + i) * day);
    put(won, 15 * day);
    expect(sum()).toMatchObject({ delta: 20, changes: 1, since: 10 * day });
  });

  it.each([["the first one again", first], ["fewer games than any", iron(60, 1, 2, 2)], ["without its season", iron(60, 3, 2)]])("an old answer repeated doesn't take the LP back: %s", (_, old) => {
    put(first, 1);
    put(won, 60 * min);
    for (const t of [61, 80, 600, 6000]) put(old, t * min);
    expect(sum()).toMatchObject({ delta: 20, changes: 1 });
  });

  it("a lower ID that there was no time to play is an old season, even with fewer games", () => {
    put(iron(60, 30, 20, 2), 1);
    put(iron(80, 31, 20, 2), 60 * min);
    for (const t of [80, 100, 110]) put(iron(10, 6, 6, 1), t * min);
    expect(sum()).toMatchObject({ delta: 20, changes: 1, since: 1 });
  });

  it("old answers in the order they were given don't back each other", () => {
    put(first, 1);
    put(won, 60 * min);
    put(iron(98, 5, 2, 2), 120 * min);
    put(first, 180 * min);
    put(won, 240 * min);
    expect(sum()).toMatchObject({ delta: 38, changes: 2, since: 1 });
  });

  it("an old answer without its season, already stored under the one before, changes nothing however near its rank is", () => {
    const last = iron(8, 8, 25, 11);
    put(iron(0, 7, 25, 11), 1);
    put(last, 60 * min);
    put(iron(80, 1, 3, 12), 10 * day);
    put(iron(99, 2, 3, 12), 10 * day + 60 * min);
    put(iron(2, 4, 4, 12), 11 * day);
    for (const t of [600, 1200, 1800]) put(iron(0, 7, 25), 11 * day + t * min);
    put(iron(22, 5, 4, 12), 13 * day);
    expect(sum()).toMatchObject({ delta: -58, changes: 3, since: 10 * day });
  });

  it.each([
    ["two repeats the wrong way round", [90, 65, 81, 96]],
    ["before the last one", [59, 30, 0]],
  ])("a clock that goes back doesn't take the LP back: %s", (_, times) => {
    put(first, 1);
    put(won, 60 * min);
    for (const t of times) for (const old of [first, iron(60, undefined as never, undefined, 2)].slice(0, t < 60 ? 2 : 1)) put(old, t * min);
    expect(sum()).toMatchObject({ delta: 20, changes: 1 });
    // More games are news whatever the clock says.
    put(iron(98, 5, 2, 2), 50 * min);
    expect(sum()).toMatchObject({ delta: 38, changes: 2 });
  });

  it("another account and the other queue keep theirs, also after a restart", () => {
    const other = queue === "solo" ? "flex" : "solo";
    put(iron(10, 2, 2, 11), 1);
    put(iron(30, 3, 2, 11), 60 * min);
    put(iron(10, 2, 2, 11), 1, "B");
    recordLp("me", other, iron(10, 2, 2, 11), 1);
    put(iron(59, 4, 3), 3 * day);
    const saved = JSON.parse(JSON.stringify([...store]));
    store.clear();
    for (const [k, v] of saved) store.set(k, v);
    expect(sum()?.delta).toBe(20);
    expect(sum("B")).toMatchObject({ delta: 0, changes: 0 });
    expect(loadLpHistory("me", other)).toHaveLength(1);
  });
});
