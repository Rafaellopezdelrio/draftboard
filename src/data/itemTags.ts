// Curated item → defensive/offensive properties map. Only items whose
// presence is a strong *signal* to adapt your own build (heavy armor,
// heavy MR, heavy healing, heavy HP, heavy crit). Used by the in-game
// build adapter to react to what the enemy actually bought, not just
// their champion tags.
//
// IDs come from Riot's Data Dragon item catalog. Patch-stable for the
// items we care about; values are rough magnitudes (not exact stats)
// since we only need ordinal "is this a big armor/MR/HP piece" signal.
//
// Keep this small — every item added is a maintenance cost across
// patches. Add only when its presence meaningfully changes counter-play.

export interface ItemSignal {
  /** Bonus armor granted (rough). */
  armor?: number;
  /** Bonus magic resist granted (rough). */
  mr?: number;
  /** Bonus health granted (rough). */
  hp?: number;
  /** Has lifesteal / omnivamp / spellvamp / healing-on-hit. */
  heal?: boolean;
  /** Has shielding / damage-conversion mechanic (Sterak's, Maw, Riftmaker). */
  shield?: boolean;
  /** Provides crit chance (AD carry indicator). */
  crit?: boolean;
  /** Provides AP. */
  ap?: number;
  /** Provides AD. */
  ad?: number;
}

export const ITEM_TAGS: Record<number, ItemSignal> = {
  // Numbers from Data Dragon 16.23 (2026-11-30). Riot reworks items between
  // seasons (Banshee's Veil turned AP, Edge of Night lost its MR), so check
  // them against item.json when a season starts.

  // --- ARMOR PIECES (high → low) ---
  3143: { armor: 75, hp: 350 },              // Randuin's Omen
  3075: { armor: 75, hp: 150 },              // Thornmail
  3110: { armor: 75 },                       // Frozen Heart
  3742: { armor: 55, hp: 350 },              // Dead Man's Plate
  3068: { armor: 50, hp: 350 },              // Sunfire Aegis
  6662: { armor: 50, hp: 300 },              // Iceborn Gauntlet
  2502: { armor: 50, hp: 400 },              // Unending Despair
  6665: { armor: 45, mr: 45, hp: 350 },      // Jak'Sho, The Protean
  3047: { armor: 25 },                       // Plated Steelcaps
  3190: { armor: 30, mr: 30, hp: 200 },      // Locket of the Iron Solari

  // --- MR PIECES (high → low) ---
  2504: { mr: 80, hp: 400, shield: true },   // Kaenic Rookern (magic shield)
  4401: { mr: 55, hp: 400 },                 // Force of Nature
  3065: { mr: 50, hp: 400 },                 // Spirit Visage
  3091: { mr: 45 },                          // Wit's End
  8020: { mr: 45, hp: 350 },                 // Abyssal Mask
  3102: { mr: 40, ap: 105 },                 // Banshee's Veil (AP item now)
  3156: { mr: 40, ad: 60, shield: true },    // Maw of Malmortius
  6664: { mr: 40, hp: 400 },                 // Hollow Radiance
  3139: { mr: 35, ad: 50, heal: true },      // Mercurial Scimitar (10 % lifesteal)
  3111: { mr: 20 },                          // Mercury's Treads
  3157: { ap: 105, armor: 50 },              // Zhonya's (also armor!)

  // --- HP / TANK STACKS ---
  3083: { hp: 1000 },                        // Warmog's
  3084: { hp: 900 },                         // Heartsteel
  3748: { hp: 600, ad: 40 },                 // Titanic Hydra
  2525: { hp: 600 },                         // Protoplasm Harness
  2501: { hp: 550, ad: 40 },                 // Overlord's Bloodmail
  3211: { hp: 200, mr: 35 },                 // Spectre's Cowl
  3071: { hp: 400, ad: 45 },                 // Black Cleaver — armor shred + rage, no lifesteal

  // --- HEAL / LIFESTEAL (triggers grievous wounds rec) ---
  3072: { ad: 80, heal: true },              // Bloodthirster
  6333: { ad: 60, armor: 50, heal: true },   // Death's Dance
  3074: { ad: 65, heal: true },              // Ravenous Hydra
  3153: { ad: 40, heal: true },              // Blade of The Ruined King (10 % lifesteal)
  6673: { ad: 55, shield: true, heal: true, crit: true }, // Immortal Shieldbow
  1053: { ad: 15, heal: true },              // Vampiric Scepter
  3877: { hp: 200, heal: true },             // Bloodsong (support)
  6610: { ad: 40, hp: 400, heal: true },     // Sundered Sky
  4633: { ap: 70, hp: 350, shield: true, heal: true }, // Riftmaker
  3152: { ap: 60, hp: 350, shield: true },   // Hextech Rocketbelt (no heal, just AP/HP/shield)

  // --- SHIELD-FOCUSED ---
  3053: { hp: 400, shield: true },           // Sterak's Gage
  3814: { ad: 50, hp: 250, shield: true },   // Edge of Night (spell shield, no MR now)

  // --- CRIT (signals AD carry threat) ---
  3031: { ad: 75, crit: true },              // Infinity Edge
  3046: { crit: true },                      // Phantom Dancer
  3095: { ad: 50, crit: true },              // Stormrazor
  3094: { crit: true },                      // Rapid Firecannon
  3036: { ad: 35, crit: true },              // Lord Dominik's Regards
  3033: { ad: 35, crit: true },              // Mortal Reminder (also grievous wounds itself)
  6676: { ad: 50, crit: true },              // The Collector
  3508: { ad: 50, crit: true },              // Essence Reaver
  6675: { crit: true },                      // Navori Flickerblade
  2523: { ad: 55, crit: true },              // Hexoptics C44
  2512: { crit: true },                      // Fiendhunter Bolts
  3085: { crit: true },                      // Runaan's Hurricane

  // --- AP THREATS (only for awareness; AP enemies already counted via tags) ---
  3089: { ap: 130 },                         // Rabadon's Deathcap
  4645: { ap: 110 },                         // Shadowflame
  3115: { ap: 80 },                          // Nashor's Tooth
};

/**
 * Aggregate enemy build signals into thresholds the engine can react to.
 * Returns sums so the caller can decide cut-offs (e.g. armor > 300 → buy
 * armor pen, heal count >= 2 → buy grievous wounds, etc).
 */
export interface EnemyBuildAggregate {
  totalArmor: number;
  totalMr: number;
  totalHp: number;
  healers: number;     // count of enemies with heal/lifesteal
  shielders: number;   // count with shield/conversion
  crits: number;       // count of crit-stacking enemies
  totalAd: number;
  totalAp: number;
}

export function aggregateEnemyItems(
  enemies: Array<{ items: Array<{ itemID: number }> }>
): EnemyBuildAggregate {
  let totalArmor = 0;
  let totalMr = 0;
  let totalHp = 0;
  let healers = 0;
  let shielders = 0;
  let crits = 0;
  let totalAd = 0;
  let totalAp = 0;

  for (const e of enemies) {
    let perPlayerHeal = false;
    let perPlayerShield = false;
    let perPlayerCrit = false;
    for (const slot of e.items ?? []) {
      const tag = ITEM_TAGS[slot.itemID];
      if (!tag) continue;
      totalArmor += tag.armor ?? 0;
      totalMr += tag.mr ?? 0;
      totalHp += tag.hp ?? 0;
      totalAd += tag.ad ?? 0;
      totalAp += tag.ap ?? 0;
      if (tag.heal) perPlayerHeal = true;
      if (tag.shield) perPlayerShield = true;
      if (tag.crit) perPlayerCrit = true;
    }
    if (perPlayerHeal) healers++;
    if (perPlayerShield) shielders++;
    if (perPlayerCrit) crits++;
  }

  return { totalArmor, totalMr, totalHp, healers, shielders, crits, totalAd, totalAp };
}
