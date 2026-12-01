// The user's own accounts seen on this PC (main and smurfs), newest first,
// for the profile's account switcher. Kept on this PC only.

import type { Region } from "./riotApi";

export interface MyAccount {
  puuid: string;
  name: string;
  tag: string;
  region: Region;
}

const KEY = "draftboard:my-accounts";
const MAX = 8;

export function loadMyAccounts(): MyAccount[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(v)
      ? v.filter((a): a is MyAccount => !!a && typeof a.puuid === "string" && typeof a.name === "string" && typeof a.region === "string")
      : [];
  } catch {
    return [];
  }
}

/** Puts the account first (once), keeping the newest MAX. */
export function rememberAccount(a: MyAccount): MyAccount[] {
  const list = [a, ...loadMyAccounts().filter((x) => x.puuid !== a.puuid)].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // storage blocked: the switcher shows only this session's account
  }
  return list;
}
