// The user's own masteries as Riot last sent them, kept on this PC with their
// date for when Riot or the server can't be read. Never other players'.
import type { ChampionMasteryDto } from "./riotApi";
import { isNum, shape } from "./answer";
import { isMasteries } from "./riotAnswers";

const key = (account: string) => `draftboard:last-masteries:${account}`;
const isKept = shape({ at: isNum, list: isMasteries });

export function saveLastMasteries(account: string, list: ChampionMasteryDto[]): void {
  try {
    localStorage.setItem(key(account), JSON.stringify({ at: Date.now(), list }));
  } catch {
    // storage unavailable: nothing to remember
  }
}

export function loadLastMasteries(account: string): { at: number; list: ChampionMasteryDto[] } | null {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key(account)) ?? "null");
    return isKept(v) ? (v as { at: number; list: ChampionMasteryDto[] }) : null;
  } catch {
    return null;
  }
}

export function forgetLastMasteries(account: string): void {
  globalThis.localStorage?.removeItem(key(account));
}
