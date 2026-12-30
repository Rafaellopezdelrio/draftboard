import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import type { Role } from "../types/champion";

export interface LcuSummoner {
  puuid: string;
  gameName?: string;
  tagLine?: string;
  displayName?: string;
  summonerLevel?: number;
  region?: string;
  /** Which login of the client this is: another number, someone else may have
   * been in meanwhile, even with the same name before and after (`Logins`, lcu.rs). */
  session?: number;
}

export async function getCurrentSummoner(): Promise<LcuSummoner | null> {
  if (!isTauri()) return null;
  try {
    return await invoke<LcuSummoner>("lcu_current_summoner");
  } catch {
    return null;
  }
}

export interface LcuSummonerLite {
  puuid: string;
  gameName?: string;
  tagLine?: string;
  summonerId?: number;
}

export async function getSummonerById(
  summonerId: number
): Promise<LcuSummonerLite | null> {
  if (!isTauri()) return null;
  try {
    return await invoke<LcuSummonerLite>("lcu_summoner_by_id", { summonerId });
  } catch {
    return null;
  }
}

export interface RunePageInput {
  name: string;
  primaryStyleId: number;
  subStyleId: number;
  selectedPerkIds: number[];
}

export type RuneApplyResult =
  | { ok: true }
  | { ok: false; reason: "page-limit" | "error"; detail: string };

/**
 * Push a rune page and say why it failed: "page-limit" means every rune page
 * slot is taken by the player's own pages (Draftboard never deletes those),
 * so the UI can ask them to free one instead of "open the client".
 */
export async function applyRunesResult(page: RunePageInput): Promise<RuneApplyResult> {
  if (!isTauri()) return { ok: false, reason: "error", detail: "not running in the desktop app" };
  try {
    await invoke("lcu_apply_runes", { page });
    return { ok: true };
  } catch (e) {
    const detail = String(e);
    return { ok: false, reason: detail.includes("PAGE_LIMIT") ? "page-limit" : "error", detail };
  }
}

/**
 * Push a recommended item set to the LCU. Shows up in the in-game shop's
 * left sidebar so the user can buy each block with a click.
 *
 * Blocks are labelled groups of items (e.g. "Starter", "Core", "Vs AP")
 * with stable order. Riot's schema is loose (item IDs are strings, fields
 * are mostly optional) — our Rust wrapper builds a valid payload around
 * the minimal shape callers provide.
 *
 * Returns true on success, false when the LCU isn't ready (login screen
 * or client closed) or on any error. Never throws.
 */
export interface ItemSetInput {
  championId: number;
  title: string;
  blocks: Array<{
    type: string;
    items: Array<{ id: number; count?: number }>;
  }>;
}
export async function pushItemSet(set: ItemSetInput): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    const ok = await invoke<boolean>("lcu_push_item_set", { set });
    return ok;
  } catch {
    return false;
  }
}

/**
 * Apply two summoner spells to the local player's current pick in champ
 * select. Returns `true` if the LCU accepted the change, `false` if we're
 * not in champ select (404) or the call failed for any other reason —
 * never throws so callers can fire-and-forget.
 *
 * Riot spell IDs: 4=Flash, 14=Ignite, 11=Smite, 12=Teleport, 7=Heal,
 * 3=Exhaust, 1=Cleanse, 6=Ghost, 21=Barrier.
 */
export async function applySummonerSpells(
  spell1: number,
  spell2: number
): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    const ok = await invoke<boolean>("lcu_apply_summoner_spells", {
      spell1,
      spell2,
    });
    return ok;
  } catch {
    return false;
  }
}

export interface LcuStatus {
  connected: boolean;
  reason?: string | null;
}

export interface LcuPlayer {
  cellId: number;
  championId: number;
  championPickIntent?: number;
  assignedPosition?: string;
  summonerId?: number;
  /** Real PUUID for your OWN team (obfuscated/empty for enemies under
   *  privacy mode). Used to resolve the local player by a STABLE identity
   *  instead of `localPlayerCellId`, which the LCU reports transiently wrong
   *  during early PLANNING before settling. */
  puuid?: string;
  /** Riot ID name, filled for players the game shows. */
  gameName?: string;
  /** "HIDDEN" when the game hides this player on purpose (ranked champ
   *  select, streamer mode); "VISIBLE" / "UNHIDDEN" otherwise. */
  nameVisibilityType?: string;
}

/** Riot's policy: products cannot identify or analyze players the game
 *  deliberately hides. Such a player is never looked up. */
export function hiddenByGame(p: Pick<LcuPlayer, "nameVisibilityType">): boolean {
  return p.nameVisibilityType === "HIDDEN";
}

export interface LcuChampSelectAction {
  actorCellId: number;
  championId: number;
  completed: boolean;
  id: number;
  isAllyAction: boolean;
  isInProgress?: boolean;
  type: "ban" | "pick" | string;
}

export interface LcuChampSelectSession {
  gameId?: number;
  myTeam: LcuPlayer[];
  theirTeam: LcuPlayer[];
  bans: { myTeamBans: number[]; theirTeamBans: number[] };
  /** Riot delivers ban + pick actions as a 2D array: outer = turn groups,
   *  inner = each player's action in that turn. We scan this for live
   *  ban hovers because `bans.myTeamBans` is only populated AFTER the
   *  ban phase completes — during hover/timer it stays empty, which
   *  hid all banned champs from our UI until the phase ended. */
  actions?: LcuChampSelectAction[][];
  localPlayerCellId: number;
  timer?: { phase: string; adjustedTimeLeftInPhase: number };
}

export type LcuListener = (s: LcuChampSelectSession) => void;
export type StatusListener = (s: LcuStatus) => void;

export async function subscribeChampSelect(
  cb: LcuListener
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const unlisten = await listen<LcuChampSelectSession>(
    "lcu:champ-select",
    (e) => cb(e.payload)
  );
  return unlisten;
}

/**
 * Pull the CURRENT champ-select session on demand. The WS only fires on
 * CHANGE, and the Rust bootstrap GET emits once when the watcher connects
 * — which can land BEFORE this app's listener mounts (cold boot while
 * already in champ select, or an HMR remount). Callers seed themselves
 * with this so the board fills immediately instead of waiting for the next
 * pick/ban. Returns null when not in champ select (404) or on error.
 */
export async function fetchCurrentChampSelect(): Promise<LcuChampSelectSession | null> {
  if (!isTauri()) return null;
  try {
    return (
      (await invoke<LcuChampSelectSession>("lcu_get_json", {
        path: "/lol-champ-select/v1/session",
      })) ?? null
    );
  } catch {
    return null;
  }
}

export async function subscribeStatus(
  cb: StatusListener
): Promise<() => void> {
  if (!isTauri()) {
    cb({ connected: false, reason: "running in browser" });
    return () => {};
  }
  // 1) Subscribe FIRST so we don't miss events arriving between calls.
  const unlisten = await listen<LcuStatus>("lcu:status", (e) => cb(e.payload));
  // 2) Then ask for the current cached status — the watcher only emits on
  // change, so after HMR / late mount the frontend needs to seed itself.
  try {
    const current = await invoke<LcuStatus>("lcu_status");
    cb(current);
  } catch {
    // command not available (older binary, etc.) — listener will catch the
    // next change.
  }
  return unlisten;
}

export function lcuPositionToRole(p?: string): Role | null {
  switch ((p ?? "").toUpperCase()) {
    case "TOP":
      return "TOP";
    case "JUNGLE":
      return "JUNGLE";
    case "MIDDLE":
    case "MID":
      return "MIDDLE";
    case "BOTTOM":
    case "BOT":
    case "ADC":
      return "BOTTOM";
    case "UTILITY":
    case "SUPPORT":
    case "SUP":
      return "UTILITY";
    default:
      return null;
  }
}

function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}
