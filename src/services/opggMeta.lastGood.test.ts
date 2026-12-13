// fetchOpggMetaAllRoles: when op.gg or the server fails, the last list that
// loaded (up to three weeks old) is used before the hand-made fallback.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fetchProxyJson } from "./proxyFetch";
import { fetchOpggMetaAllRoles, opggSavedListAt } from "./opggMeta";

vi.mock("./riotApi", () => ({ getRiotProxyUrl: vi.fn(() => "https://proxy.test") }));
vi.mock("./proxyFetch", () => ({ fetchProxyJson: vi.fn() }));
vi.mock("./breadcrumbs", () => ({ trackFetch: vi.fn() }));
vi.mock("./fetchNotify", () => ({ emitFetchFailure: vi.fn() }));

const mFetch = vi.mocked(fetchProxyJson);
const NAMES = new Map([
  ["Ahri", "103"],
  ["Garen", "86"],
]);
const row = (name: string, tier = "S") => ({ name, tier, winRate: 0.52, pickRate: 0.08, banRate: 0.03, kda: 2.5, rank: 1 });
const LIST = { top: [row("Garen", "A")], mid: [row("Ahri")], jungle: [], adc: [], support: [] };
const DAY = 24 * 60 * 60 * 1000;

// Node has no usable localStorage here: a plain in-memory one.
const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

beforeEach(() => {
  mFetch.mockReset();
  store.clear();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("fetchOpggMetaAllRoles: exact rates", () => {
  it("uses wins / games and works the pick rate out from games", async () => {
    // op.gg rounds: 51.71 % arrives as 0.52, 1.3 % as 0.01.
    mFetch.mockResolvedValueOnce({
      top: [
        { ...row("Garen"), pickRate: 0.1, games: 1000, exactWinRate: 0.5171 },
        { ...row("Ahri"), pickRate: 0.01, games: 130 },
      ],
      mid: [],
      jungle: [],
      adc: [],
      support: [],
    });
    const [garen, ahri] = await fetchOpggMetaAllRoles(NAMES);
    expect(garen.winRate).toBe(0.5171);
    expect(ahri.winRate).toBe(0.52);
    expect(ahri.pickRate).toBeCloseTo(0.013);
    expect(garen).not.toHaveProperty("games");
  });
});

describe("fetchOpggMetaAllRoles: last good list", () => {
  it("uses the saved list when op.gg fails afterwards", async () => {
    mFetch.mockResolvedValueOnce(LIST);
    const live = await fetchOpggMetaAllRoles(NAMES);
    expect(live).toHaveLength(2);

    mFetch.mockRejectedValueOnce(new Error("502"));
    const fallback = await fetchOpggMetaAllRoles(NAMES);
    expect(fallback).toEqual(live);
  });

  it("uses it too when op.gg answers with an empty list", async () => {
    mFetch.mockResolvedValueOnce(LIST);
    await fetchOpggMetaAllRoles(NAMES);
    mFetch.mockResolvedValueOnce({ top: [], mid: [], jungle: [], adc: [], support: [] });
    expect(await fetchOpggMetaAllRoles(NAMES)).toHaveLength(2);
  });

  it("ignores a saved list older than three weeks", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-01T12:00:00Z"));
    mFetch.mockResolvedValueOnce(LIST);
    await fetchOpggMetaAllRoles(NAMES);
    vi.setSystemTime(new Date(Date.parse("2026-11-01T12:00:00Z") + 22 * DAY));
    mFetch.mockRejectedValueOnce(new Error("502"));
    expect(await fetchOpggMetaAllRoles(NAMES)).toEqual([]);
  });

  it("says when the served list was saved, and nothing for a live one", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-01T12:00:00Z"));
    mFetch.mockResolvedValueOnce(LIST);
    await fetchOpggMetaAllRoles(NAMES, "16.23.1");
    expect(opggSavedListAt()).toBeNull();
    vi.setSystemTime(new Date(Date.parse("2026-11-01T12:00:00Z") + 2 * DAY));
    mFetch.mockRejectedValueOnce(new Error("502"));
    expect(await fetchOpggMetaAllRoles(NAMES, "16.23.1")).toHaveLength(2);
    expect(opggSavedListAt()).toBe(Date.parse("2026-11-01T12:00:00Z"));
  });

  it("ignores a list saved on another patch", async () => {
    mFetch.mockResolvedValueOnce(LIST);
    await fetchOpggMetaAllRoles(NAMES, "16.22.1");
    mFetch.mockRejectedValueOnce(new Error("502"));
    expect(await fetchOpggMetaAllRoles(NAMES, "16.23.1")).toEqual([]);
    expect(opggSavedListAt()).toBeNull();
  });

  it("returns nothing on a first launch with op.gg down", async () => {
    mFetch.mockRejectedValueOnce(new Error("502"));
    expect(await fetchOpggMetaAllRoles(NAMES)).toEqual([]);
  });
});
