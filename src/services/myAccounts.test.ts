import { describe, it, expect, vi, beforeEach } from "vitest";
import { loadMyAccounts, rememberAccount } from "./myAccounts";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

const acc = (puuid: string, name = puuid) => ({ puuid, name, tag: "EUW", region: "euw1" as const });

describe("myAccounts", () => {
  beforeEach(() => store.clear());

  it("keeps each account once, newest first, at most eight", () => {
    rememberAccount(acc("main"));
    rememberAccount(acc("smurf"));
    rememberAccount(acc("main", "Main renamed"));
    expect(loadMyAccounts().map((a) => a.name)).toEqual(["Main renamed", "smurf"]);
    for (let i = 0; i < 10; i++) rememberAccount(acc(`a${i}`));
    expect(loadMyAccounts()).toHaveLength(8);
  });

  it("ignores a broken stored list", () => {
    store.set("draftboard:my-accounts", "{nope");
    expect(loadMyAccounts()).toEqual([]);
  });
});
