// Rank tier colours and emblem, shared by the screens that show a rank.

export const TIER_COLOR: Record<string, string> = {
  IRON: "#9a9a9a",
  BRONZE: "#c08560",
  SILVER: "#aebbc8",
  GOLD: "#e2b25a",
  PLATINUM: "#4fc0b0",
  EMERALD: "#3ccb8c",
  DIAMOND: "#7d93ff",
  MASTER: "#b67cff",
  GRANDMASTER: "#ff6b78",
  CHALLENGER: "#f4d27a",
};

/** Master and above have no divisions. */
export const NO_DIVISION = new Set(["MASTER", "GRANDMASTER", "CHALLENGER"]);

/** CDragon emblem for a tier (show it with the `rank-emblem` class, which
 * crops the crest out of its 1280x720 canvas); null for unknown tiers. */
export function rankEmblemUrl(tier: string): string | null {
  const t = tier.toUpperCase();
  return TIER_COLOR[t]
    ? `https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-emblem/emblem-${t.toLowerCase()}.png`
    : null;
}
