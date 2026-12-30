import { describe, it, expect, vi, beforeEach } from "vitest";

const loadSettings = vi.hoisted(() => vi.fn());
const saveSettings = vi.hoisted(() => vi.fn());
const getCurrentSummoner = vi.hoisted(() => vi.fn());
const getAccount = vi.hoisted(() => vi.fn());
const proxy = vi.hoisted(() => ({ url: "https://server.test" as string | null }));
vi.mock("./settingsRepo", () => ({ loadSettings, saveSettings }));
vi.mock("./lcuService", () => ({ getCurrentSummoner }));
vi.mock("./riotApi", () => ({ getAccount, getRiotProxyUrl: () => proxy.url }));

import { regionFromClient, resolveAccount, settingsOrDefault, followClientAccount } from "./accountResolve";

beforeEach(() => {
  proxy.url = "https://server.test";
  loadSettings.mockReset().mockResolvedValue(null);
  saveSettings.mockReset().mockResolvedValue(undefined);
  getCurrentSummoner.mockReset().mockResolvedValue({ puuid: "lcu-format", gameName: "Rafa", tagLine: "EUW", region: "EUW" });
  getAccount.mockReset().mockResolvedValue({ puuid: "riot-format" });
});

describe("regionFromClient", () => {
  it("maps the client's short names and platform ids, and rejects the unknown", () => {
    expect(regionFromClient("EUW")).toBe("euw1");
    expect(regionFromClient("eune")).toBe("eun1");
    expect(regionFromClient("LA2")).toBe("la2");
    expect(regionFromClient("KR")).toBe("kr");
    expect(regionFromClient("PBE")).toBeNull();
    expect(regionFromClient(undefined)).toBeNull();
  });
});

describe("resolveAccount", () => {
  it("returns saved settings untouched when they already have a puuid", async () => {
    const saved = { apiKey: "", region: "kr", riotIdName: "A", riotIdTag: "B", puuid: "p" };
    loadSettings.mockResolvedValue(saved);
    expect(await resolveAccount()).toBe(saved);
    expect(getCurrentSummoner).not.toHaveBeenCalled();
  });

  it("clean install: reads the account from the client, asks Riot for the puuid and saves it", async () => {
    const out = await resolveAccount();
    const expected = { apiKey: "", region: "euw1", riotIdName: "Rafa", riotIdTag: "EUW", puuid: "riot-format" };
    expect(getAccount).toHaveBeenCalledWith({ apiKey: "", region: "euw1", riotIdName: "Rafa", riotIdTag: "EUW" });
    expect(saveSettings).toHaveBeenCalledWith(expected, null);
    // Never the client's own puuid: it is a different format.
    expect(out).toEqual(expected);
  });

  it("gives null and saves nothing when the client is closed, the region is unknown or Riot fails", async () => {
    getCurrentSummoner.mockResolvedValue(null);
    expect(await resolveAccount()).toBeNull();
    getCurrentSummoner.mockResolvedValue({ puuid: "x", gameName: "Rafa", tagLine: "EUW", region: "PBE" });
    expect(await resolveAccount()).toBeNull();
    getCurrentSummoner.mockResolvedValue({ puuid: "x", gameName: "Rafa", tagLine: "EUW", region: "EUW" });
    getAccount.mockRejectedValue(new Error("down"));
    expect(await resolveAccount()).toBeNull();
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it("does nothing without the server and without a personal key", async () => {
    proxy.url = null;
    expect(await resolveAccount()).toBeNull();
    expect(getCurrentSummoner).not.toHaveBeenCalled();
  });

  it("a late answer never replaces what was saved meanwhile, nor counts once that player is gone", async () => {
    const other = { apiKey: "", region: "euw1", riotIdName: "Other", riotIdTag: "1", puuid: "other" };
    loadSettings.mockResolvedValueOnce(null).mockResolvedValue(other);
    expect(await resolveAccount()).toBe(other);
    loadSettings.mockResolvedValue(null);
    getAccount.mockImplementation(async () => {
      getCurrentSummoner.mockResolvedValue({ puuid: "x", gameName: "Other", tagLine: "1", region: "EUW" });
      return { puuid: "riot-format" };
    });
    expect(await resolveAccount()).toBeNull();
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it("shares one run between concurrent callers", async () => {
    const [a, b] = await Promise.all([resolveAccount(), resolveAccount()]);
    expect(a).toBe(b);
    expect(getAccount).toHaveBeenCalledTimes(1);
  });
});

describe("settingsOrDefault", () => {
  it("uses the client's region when nothing is saved, and EUW as the last resort", async () => {
    getCurrentSummoner.mockResolvedValue({ puuid: "x", region: "NA" });
    expect((await settingsOrDefault()).region).toBe("na1");
    getCurrentSummoner.mockResolvedValue(null);
    expect((await settingsOrDefault()).region).toBe("euw1");
  });
});

describe("followClientAccount (main and smurf)", () => {
  const main = { apiKey: "", region: "euw1", riotIdName: "Rafa", riotIdTag: "EUW", puuid: "main" };

  it("same account in the client: keeps it, asks Riot nothing", async () => {
    loadSettings.mockResolvedValue(main);
    getCurrentSummoner.mockResolvedValue({ puuid: "x", gameName: "rafa", tagLine: "euw", region: "EUW" });
    expect(await followClientAccount()).toBe(main);
    expect(getAccount).not.toHaveBeenCalled();
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it("logged into a smurf: switches to it (Riot puuid, saved)", async () => {
    loadSettings.mockResolvedValue(main);
    getCurrentSummoner.mockResolvedValue({ puuid: "x", gameName: "Smurfy", tagLine: "123", region: "EUW" });
    getAccount.mockResolvedValue({ puuid: "smurf" });
    const out = await followClientAccount();
    expect(out).toEqual({ apiKey: "", region: "euw1", riotIdName: "Smurfy", riotIdTag: "123", puuid: "smurf" });
    expect(saveSettings).toHaveBeenCalledWith(out, main);
  });

  it("another account or key saved while Riot answered: that one is used", async () => {
    const other = { ...main, apiKey: "newer" };
    loadSettings.mockResolvedValueOnce(main).mockResolvedValue(other);
    getCurrentSummoner.mockResolvedValue({ puuid: "x", gameName: "Smurfy", tagLine: "123", region: "EUW" });
    saveSettings.mockRejectedValue(new Error("settings not saved: another change came first"));
    expect(await followClientAccount()).toBe(other);
  });

  it("client closed, Riot unreachable or no server: keeps the saved account", async () => {
    loadSettings.mockResolvedValue(main);
    getCurrentSummoner.mockResolvedValue(null);
    expect(await followClientAccount()).toBe(main);

    getCurrentSummoner.mockResolvedValue({ puuid: "x", gameName: "Smurfy", tagLine: "123", region: "EUW" });
    getAccount.mockRejectedValue(new Error("503"));
    expect(await followClientAccount()).toBe(main);

    proxy.url = null;
    expect(await followClientAccount()).toBe(main);
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it("client region unknown: the smurf is looked up on the saved account's server", async () => {
    loadSettings.mockResolvedValue(main);
    getCurrentSummoner.mockResolvedValue({ puuid: "x", gameName: "Faraón Gordo", tagLine: "EUW" });
    getAccount.mockResolvedValue({ puuid: "smurf" });
    const out = await followClientAccount();
    expect(getAccount).toHaveBeenCalledWith({ apiKey: "", region: "euw1", riotIdName: "Faraón Gordo", riotIdTag: "EUW" });
    expect(out?.puuid).toBe("smurf");
  });

  it("switching fires the account-changed event; staying does not", async () => {
    const seen = vi.fn();
    window.addEventListener("draftboard:account-changed", seen);
    loadSettings.mockResolvedValue(main);
    getCurrentSummoner.mockResolvedValue({ puuid: "x", gameName: "Rafa", tagLine: "EUW", region: "EUW" });
    await followClientAccount();
    expect(seen).not.toHaveBeenCalled();
    getCurrentSummoner.mockResolvedValue({ puuid: "x", gameName: "Smurfy", tagLine: "123", region: "EUW" });
    getAccount.mockResolvedValue({ puuid: "smurf" });
    await followClientAccount();
    expect(seen).toHaveBeenCalledTimes(1);
    window.removeEventListener("draftboard:account-changed", seen);
  });

  it.each([
    ["someone else is logged in", { puuid: "y", gameName: "Third", tagLine: "3", region: "EUW" }],
    ["nobody says who is", null],
  ])("Riot answers when %s: that answer is dropped", async (_when, now) => {
    const later = { ...main, riotIdName: "Third", riotIdTag: "3", puuid: "third" };
    loadSettings.mockResolvedValueOnce(main).mockResolvedValue(later);
    getCurrentSummoner.mockResolvedValue({ puuid: "x", gameName: "Smurfy", tagLine: "123", region: "EUW" });
    getAccount.mockImplementation(async () => {
      getCurrentSummoner.mockResolvedValue(now);
      return { puuid: "smurf" };
    });
    expect(await followClientAccount()).toBe(later);
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it("clean install: takes the client's account", async () => {
    const out = await followClientAccount();
    expect(out?.puuid).toBe("riot-format");
    expect(saveSettings).toHaveBeenCalledTimes(1);
  });
});
