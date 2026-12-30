// The full list of the Tier List screen: joins the server's parts, says what
// did not arrive, and never touches db.meta (what recommendations read).
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ChampionDb, MetaTier } from "../types/champion";

vi.mock("./riotApi", () => ({ getRiotProxyUrl: vi.fn(() => "https://proxy.test") }));
vi.mock("./proxyFetch", () => ({ fetchProxyJson: vi.fn() }));

const row = (id: number, name: string, lane: string, over = {}) => ({
  id, name, lane, tier: "B", winRate: 0.52, pickRate: 0.01, banRate: 0.02, games: 9000, ...over,
});
let loadedAt = 0;
const base: MetaTier = { championKey: "1", role: "TOP", tier: "S", winRate: 0.53, pickRate: 0.1, banRate: 0, games: 90000 };
const db = (over: Partial<ChampionDb>) => ({ meta: [base], metaSourceUsed: "opggRank", patch: "16.24.1", fetchedAt: loadedAt, ...over }) as ChampionDb;

let mod: typeof import("./fullTierList");
let answers: Record<string, unknown>;
let asked: string[];
beforeEach(async () => {
  vi.resetModules();
  asked = [];
  loadedAt = Date.now();
  answers = {
    plan: { parts: [["Annie", "Olaf"], ["Galio"]] },
    "0": { rows: [row(1, "Annie", "top", { games: 88_000 }), row(1, "Annie", "mid"), row(2, "Olaf", "jungle")], noData: [] },
    "1": { rows: [row(3, "Galio", "support"), row(3, "Galio", "adc")], noData: [] },
  };
  const { fetchProxyJson } = await import("./proxyFetch");
  vi.mocked(fetchProxyJson).mockImplementation(async (url: string) => {
    const part = new URL(url).searchParams.get("part") ?? "plan";
    asked.push(part);
    if (answers[part] === undefined) throw new Error("HTTP 502");
    return answers[part];
  });
  mod = await import("./fullTierList");
});

describe("fetchFullTierList", () => {
  it("joins the parts into the five roles and asks only once an hour", async () => {
    const { meta, missing } = await mod.fetchFullTierList(db({}), "gold");
    expect(meta.map((m) => [m.championKey, m.role])).toEqual([
      ["1", "TOP"], ["1", "MIDDLE"], ["2", "JUNGLE"], ["3", "UTILITY"], ["3", "BOTTOM"],
    ]);
    expect(missing).toEqual([]);
    await mod.fetchFullTierList(db({}), "gold");
    expect(asked).toEqual(["plan", "0", "1"]);
  });

  it("names the champions of a part that failed, and tries again next time", async () => {
    delete answers["1"];
    expect((await mod.fetchFullTierList(db({}), "gold")).missing).toEqual(["Galio"]);
    answers["1"] = { rows: [row(3, "Galio", "support")], noData: [] };
    expect((await mod.fetchFullTierList(db({}), "gold")).missing).toEqual([]);
  });

  it("names a champion missing inside a part, but not one op.gg has no data for", async () => {
    answers["0"] = { rows: [row(1, "Annie", "mid")], noData: [] };
    answers["1"] = { rows: [], noData: ["Galio"] };
    expect((await mod.fetchFullTierList(db({}), "gold")).missing).toEqual(["Olaf"]);
  });

  it("a reload asks again at once: the list is never older than the db", async () => {
    await mod.fetchFullTierList(db({}), "gold");
    answers["1"] = { rows: [row(3, "Galio", "support", { winRate: 0.6 })], noData: [] };
    const { meta } = await mod.fetchFullTierList(db({ fetchedAt: Date.now() + 1 }), "gold");
    expect(meta[meta.length - 1].winRate).toBe(0.6);
    expect(asked).toEqual(["plan", "0", "1", "plan", "0", "1"]);
  });

  it("a reload that fails or comes with gaps keeps the one from before, and says so", async () => {
    const full = await mod.fetchFullTierList(db({}), "gold");
    const later = db({ fetchedAt: Date.now() + 1 });
    delete answers["1"];
    expect(await mod.fetchFullTierList(later, "gold")).toEqual({ ...full, old: true });
    answers = {};
    expect(await mod.fetchFullTierList(later, "gold")).toEqual({ ...full, old: true });
    // Not across patches.
    await expect(mod.fetchFullTierList(db({ fetchedAt: Date.now() + 1, patch: "16.25.1" }), "gold")).rejects.toThrow();
  });

  it("asks with the game's patch and never joins parts of two patches", async () => {
    const { fetchProxyJson } = await import("./proxyFetch");
    answers["0"] = { ...(answers["0"] as object), patch: "16.9" };
    answers["1"] = { ...(answers["1"] as object), patch: "16.10" };
    const list = await mod.fetchFullTierList(db({ patch: "16.10.1" }), "gold");
    expect(vi.mocked(fetchProxyJson).mock.lastCall?.[0]).toContain("patch=16.10");
    expect(list).toMatchObject({ patch: "16.10", missing: ["Annie", "Olaf"] });
    expect(list.meta.map((m) => m.championKey)).toEqual(["3", "3"]);
    // A part that does not say its patch is not thrown away.
    answers["0"] = { ...(answers["0"] as object), patch: "" };
    expect((await mod.fetchFullTierList(db({ patch: "16.10.1" }), "gold")).missing).toEqual([]);
  });

  it("names a champion the server has no number for", async () => {
    answers["1"] = { rows: [row(3, "Galio", "support"), { ...row(0, "Nueva", "top"), id: undefined }], noData: [] };
    expect((await mod.fetchFullTierList(db({}), "gold")).missing).toEqual(["Nueva"]);
  });

  it("throws when nothing arrives", async () => {
    answers = { plan: answers.plan };
    await expect(mod.fetchFullTierList(db({}), "gold")).rejects.toThrow();
    answers = {};
    await expect(mod.fetchFullTierList(db({}), "gold")).rejects.toThrow();
  });
});

describe("fullListTier", () => {
  it("follows the list on screen, never mixing ranks", () => {
    const filters = { tier: "gold", platform: "euw1", timeframe: "7days" };
    expect(mod.fullListTier(db({ metaFilters: filters }), "iron")).toBe("gold");
    // The rank's list did not arrive: the general one is Emerald+.
    expect(mod.fullListTier(db({ metaSourceUsed: "opgg", metaFilters: filters }), "gold")).toBe("emerald_plus");
  });
  it("nothing to add to a saved, built-in or own list", () => {
    expect(mod.fullListTier(db({ metaSourceUsed: "opgg", metaSavedAt: 1 }), "gold")).toBeNull();
    expect(mod.fullListTier(db({ metaSourceUsed: "static" }), "gold")).toBeNull();
    expect(mod.fullListTier(db({ metaSourceUsed: "proplay" }), "gold")).toBeNull();
  });
});

describe("withEveryLane", () => {
  it("keeps the recommendation rows as they are, adds the rest and leaves db alone", async () => {
    const { meta } = await mod.fetchFullTierList(db({}), "gold");
    const d = db({});
    const rows = mod.withEveryLane(d, meta);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toBe(base);
    expect(rows.filter((r) => r.championKey === "1" && r.role === "TOP")).toHaveLength(1);
    expect(d.meta).toEqual([base]);
  });
  it("on patch day the full list goes alone instead of mixing two patches", () => {
    const full: MetaTier[] = [{ ...base, games: 4_000 }, { ...base, championKey: "2", games: 700 }];
    expect(mod.withEveryLane(db({}), full)).toBe(full);
    expect(mod.withEveryLane(db({}), [{ ...full[0], games: 60_000 }, full[1]])[0]).toBe(base);
  });
  it("on the general list the new rows carry exact rates, like the others", () => {
    const full: MetaTier[] = [
      { ...base, pickRate: 0.1, games: 100_000 },
      { ...base, championKey: "2", winRate: 0.52, exactWinRate: 0.5178, pickRate: 0.01, games: 5_300 },
    ];
    const added = mod.withEveryLane(db({ metaSourceUsed: "opgg" }), full)[1];
    expect(added.winRate).toBe(0.5178);
    expect(added.pickRate).toBeCloseTo(0.0053, 6);
    expect(added.games).toBeUndefined();
  });
});
