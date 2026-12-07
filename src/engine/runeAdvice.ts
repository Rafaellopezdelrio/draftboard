// Rune / shard tweaks tuned to the enemy composition. The build panel already
// shows the aggregate recommended runes; this adds the situational layer —
// what to swap given who you're up against (MR vs heavy AP, armor + Bone
// Plating vs heavy AD, tenacity vs lockdown comps, Second Wind vs poke).
// Curated + pure, so it's instant and testable.

import type { Champion } from "../types/champion";

const ENGAGE_CC = new Set([
  "Leona",
  "Nautilus",
  "Malphite",
  "Sett",
  "Amumu",
  "Ashe",
  "Lissandra",
  "Morgana",
  "Maokai",
  "Sejuani",
  "Rell",
  "Skarner",
  "Alistar",
  "Jarvan IV",
  "Galio",
  "Ornn",
  "Hecarim",
  "Rammus",
  "Zac",
]);

const POKE = new Set([
  "Xerath",
  "Ziggs",
  "Vel'Koz",
  "Lux",
  "Jayce",
  "Nidalee",
  "Varus",
  "Caitlyn",
  "Zoe",
  "Ezreal",
  "Karthus",
  "Senna",
]);

interface CompCount {
  ap: number;
  ad: number;
  cc: number;
  poke: number;
}

function countComp(enemies: Champion[]): CompCount {
  let ap = 0;
  let ad = 0;
  let cc = 0;
  let poke = 0;
  for (const c of enemies) {
    const tags = new Set(c.tags);
    if (tags.has("Mage") || tags.has("Support")) ap++;
    if (tags.has("Marksman") || tags.has("Fighter")) ad++;
    // Assassins split by the same name list the rest of the app uses elsewhere.
    if (tags.has("Assassin")) {
      if (["Akali", "Diana", "Ekko", "Evelynn", "Fizz", "Katarina", "Kassadin", "LeBlanc"].includes(c.name)) ap++;
      else ad++;
    }
    if (ENGAGE_CC.has(c.name)) cc++;
    if (POKE.has(c.name)) poke++;
  }
  return { ap, ad, cc, poke };
}

/** Up to 3 rune/shard tweaks for the enemy comp, as i18n keys (runeAdvice.*)
 *  resolved by the panel via t(). Empty when there are no enemies yet (early
 *  draft) so the panel shows nothing instead of noise. */
export function runeAdvice(myChampion: Champion, enemies: Champion[]): string[] {
  if (enemies.length === 0) return [];
  const { ap, ad, cc, poke } = countComp(enemies);
  const squishy =
    !myChampion.tags.includes("Tank") && !myChampion.tags.includes("Fighter");
  const tips: string[] = [];

  if (ap >= 3) {
    tips.push("runeAdvice.apHeavy");
  } else if (ad >= 3) {
    tips.push("runeAdvice.adHeavy");
  }
  if (poke >= 2) {
    tips.push("runeAdvice.poke");
  }
  if (cc >= 2 && squishy) {
    tips.push("runeAdvice.ccHeavy");
  }
  if (tips.length === 0) {
    tips.push("runeAdvice.balanced");
  }
  return tips.slice(0, 3);
}

// ---------- The applied page itself, tuned to the enemy comp ----------
// Rafael, 07/12: "que las runas te las modifique vs ese equipo". Only swaps
// inside the same row (a page the client always accepts) and only runes the
// page already uses the tree of. Armor and magic resist shards left the game
// in 2024: the defense shard row is flat health / tenacity / health scaling.

const RESOLVE = 8400;
/** Resolve row 2: Conditioning, Second Wind, Bone Plating. */
const SECOND_WIND = 8444;
const BONE_PLATING = 8473;
const RESOLVE_ROW_2 = [8429, SECOND_WIND, BONE_PLATING];
/** Resolve row 3: Overgrowth, Revitalize, Unflinching. */
const UNFLINCHING = 8242;
const RESOLVE_ROW_3 = [8451, 8453, UNFLINCHING];
/** Defense shard row: flat health, tenacity and slow resist, health scaling. */
const TENACITY_SHARD = 5013;
const DEFENSE_SHARDS = [5011, TENACITY_SHARD, 5001];
/** Below this many enemies the comp is a guess, not a read. */
const MIN_ENEMIES = 3;

export interface RuneChange {
  from: number;
  to: number;
  /** runeAdvice.why.* */
  reasonKey: string;
}

export interface RunePage {
  primaryStyleId: number;
  subStyleId: number;
  /** 6 runes then 3 shards. */
  selectedPerkIds: number[];
}

export function adaptRunePage<P extends RunePage>(page: P, enemies: Champion[]): { page: P; changes: RuneChange[] } {
  const ids = [...page.selectedPerkIds];
  const changes: RuneChange[] = [];
  if (enemies.length < MIN_ENEMIES || ids.length !== 9) return { page, changes };
  const { ad, cc, poke } = countComp(enemies);
  const swap = (i: number, to: number, reasonKey: string) => {
    if (i < 0 || ids[i] === to) return;
    changes.push({ from: ids[i], to, reasonKey });
    ids[i] = to;
  };
  // Where a Resolve row sits in the page: its slot as primary (row n = slot
  // n) or as one of the two secondary runes.
  const slotOf = (row: number[]) =>
    page.primaryStyleId === RESOLVE || page.subStyleId === RESOLVE
      ? ids.findIndex((id, i) => i < 6 && row.includes(id))
      : -1;
  const row2 = slotOf(RESOLVE_ROW_2);
  if (poke >= 2) swap(row2, SECOND_WIND, "runeAdvice.why.poke");
  else if (ad >= 3) swap(row2, BONE_PLATING, "runeAdvice.why.ad");
  if (cc >= 2) {
    swap(slotOf(RESOLVE_ROW_3), UNFLINCHING, "runeAdvice.why.cc");
    if (DEFENSE_SHARDS.includes(ids[8])) swap(8, TENACITY_SHARD, "runeAdvice.why.cc");
  }
  return changes.length ? { page: { ...page, selectedPerkIds: ids }, changes } : { page, changes };
}

/** adaptRunePage for champion keys as held by the draft board. */
export function adaptRunePageFor<P extends RunePage>(
  page: P,
  champions: Record<string, Champion>,
  enemyKeys: string[]
): { page: P; changes: RuneChange[] } {
  return adaptRunePage(
    page,
    enemyKeys.map((k) => champions[k]).filter((c): c is Champion => Boolean(c))
  );
}
