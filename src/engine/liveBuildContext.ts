// Live build in context (Rafael, 07/12): who on their team is fed, whether
// your team is ahead or behind, the damage they really deal judged by what
// they bought (not by the champion's class), and what to buy with the gold
// you have right now. All from the official Live Client API snapshot.

import type { Champion } from "../types/champion";
import { ITEM_TAGS } from "../data/itemTags";

type Damage = "ap" | "ad";

export interface LivePlayerLike {
  championName: string;
  scores: { kills: number; deaths: number };
  items: Array<{ itemID: number }>;
}

export interface ItemInfo {
  goldTotal: number;
  from: number[];
  /** False when the item isn't sold on the Rift this patch. */
  onRift: boolean;
}

export interface LiveBuildContext {
  /** Kill lead of your team: ahead / behind from KILL_GAP on. */
  state: "ahead" | "behind" | "even";
  killDiff: number;
  /** The enemy most ahead, when someone clearly is. */
  fed: { name: string; kills: number; deaths: number; damage: Damage } | null;
  /** What their items say they deal, once they own enough of them. */
  teamDamage: Damage | "mixed" | null;
  /** One item that answers the fed enemy, or their main damage when behind. */
  defensive: { itemId: number; vs: Damage; reason?: string } | null;
  /** The biggest piece of `target` your gold pays for now. */
  nextBuy: { itemId: number; price: number; target: number } | null;
}

/** Team kill lead that counts as ahead / behind. */
export const KILL_GAP = 5;
/** Fed: this many kills and this many more kills than deaths. */
export const FED_KILLS = 5;
export const FED_LEAD = 4;
/** Their items must add up to this much AP + AD before the split means anything. */
const MIN_DAMAGE_STAT = 150;
const SPLIT = 0.6;

/** Defensive answer by your class and their damage. Checked against the
 * patch's item list by the caller (onRift) before it is shown. */
const DEFENSIVE: Record<"tank" | "fighter" | "marksman" | "assassin" | "mage", Record<Damage, number>> = {
  tank: { ap: 4401, ad: 3110 }, // Force of Nature / Frozen Heart
  fighter: { ap: 3156, ad: 6333 }, // Maw of Malmortius / Death's Dance
  marksman: { ap: 3156, ad: 3026 }, // Maw of Malmortius / Guardian Angel
  assassin: { ap: 3156, ad: 3026 }, // Maw of Malmortius / Guardian Angel
  mage: { ap: 3102, ad: 3157 }, // Banshee's Veil / Zhonya's Hourglass
};

function classOf(c: Champion): keyof typeof DEFENSIVE {
  const tags = c.tags;
  // Riot lists the main class first: Malphite is Tank/Fighter, Garen Fighter/Tank.
  if (tags[0] === "Tank") return "tank";
  if (tags.includes("Marksman")) return "marksman";
  if (tags[0] === "Assassin" && !tags.includes("Mage")) return "assassin";
  if (tags.includes("Fighter") && !tags.includes("Mage")) return "fighter";
  return "mage";
}

function itemDamage(items: Array<{ itemID: number }>): { ap: number; ad: number } {
  let ap = 0;
  let ad = 0;
  for (const i of items) {
    ap += ITEM_TAGS[i.itemID]?.ap ?? 0;
    ad += ITEM_TAGS[i.itemID]?.ad ?? 0;
  }
  return { ap, ad };
}

function damageOf(p: LivePlayerLike): Damage | null {
  const { ap, ad } = itemDamage(p.items);
  return ap === ad ? null : ap > ad ? "ap" : "ad";
}

/** The most expensive part of `target` (itself included) you can pay now. */
function bestPiece(target: number, gold: number, info: (id: number) => ItemInfo | null, owned: Set<number>) {
  let best: { itemId: number; price: number } | null = null;
  const walk = (id: number) => {
    const it = info(id);
    // Already bought (or the whole target is): nothing to buy down this branch.
    if (!it || owned.has(id)) return;
    if (it.goldTotal <= gold) {
      if (!best || it.goldTotal > best.price) best = { itemId: id, price: it.goldTotal };
      return;
    }
    it.from.forEach(walk);
  };
  walk(target);
  return best as { itemId: number; price: number } | null;
}

export function liveBuildContext({
  me,
  myChampion,
  myTeamKills,
  theirKills,
  enemies,
  championOf,
  gold,
  target,
  tankDefense,
  itemInfo,
}: {
  me: LivePlayerLike | null;
  myChampion: Champion;
  myTeamKills: number;
  theirKills: number;
  enemies: LivePlayerLike[];
  /** Live player -> champion (liveChampionKey). */
  championOf: (p: LivePlayerLike) => Champion | undefined;
  gold: number;
  /** The item you are saving for (first counter suggestion), if any. */
  target: number | null;
  /** null means the live inventory did not justify a tank purchase. */
  tankDefense?: LiveBuildContext["defensive"];
  itemInfo: (id: number) => ItemInfo | null;
}): LiveBuildContext {
  const killDiff = myTeamKills - theirKills;
  const behindMe = me ? me.scores.deaths - me.scores.kills >= FED_LEAD : false;
  const state = killDiff >= KILL_GAP ? "ahead" : killDiff <= -KILL_GAP || behindMe ? "behind" : "even";

  const fedPlayer = enemies
    .filter((p) => p.scores.kills >= FED_KILLS && p.scores.kills - p.scores.deaths >= FED_LEAD)
    .sort((a, b) => b.scores.kills - b.scores.deaths - (a.scores.kills - a.scores.deaths))[0];
  const damage = fedPlayer && damageOf(fedPlayer);
  const fed = fedPlayer && damage
    ? {
        name: championOf(fedPlayer)?.name ?? fedPlayer.championName,
        kills: fedPlayer.scores.kills,
        deaths: fedPlayer.scores.deaths,
        damage,
      }
    : null;

  const total = enemies.reduce(
    (acc, p) => {
      const d = itemDamage(p.items);
      return { ap: acc.ap + d.ap, ad: acc.ad + d.ad };
    },
    { ap: 0, ad: 0 }
  );
  const sum = total.ap + total.ad;
  const teamDamage: LiveBuildContext["teamDamage"] =
    sum < MIN_DAMAGE_STAT ? null : total.ap / sum >= SPLIT ? "ap" : total.ad / sum >= SPLIT ? "ad" : "mixed";

  // Only use the general damage split when no specific tank decision applies.
  const vs: Damage | null = fed
    ? fed.damage
    : state === "behind" && teamDamage && teamDamage !== "mixed"
      ? teamDamage
      : null;
  const owned = new Set((me?.items ?? []).map((i) => i.itemID));
  let defensive = tankDefense ?? null;
  if (tankDefense === undefined && vs) {
    const itemId = DEFENSIVE[classOf(myChampion)][vs];
    if (!owned.has(itemId) && itemInfo(itemId)?.onRift !== false) defensive = { itemId, vs };
  }

  const goal = tankDefense?.itemId ?? target ?? defensive?.itemId ?? null;
  const piece = goal ? bestPiece(goal, gold, itemInfo, owned) : null;
  return {
    state,
    killDiff,
    fed,
    teamDamage,
    defensive,
    nextBuy: piece && goal ? { ...piece, target: goal } : null,
  };
}
