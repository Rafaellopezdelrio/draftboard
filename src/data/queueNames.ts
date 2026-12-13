// Riot queue ids -> human readable names.
// Source: https://static.developer.riotgames.com/docs/lol/queues.json
export const QUEUE_NAMES: Record<number, string> = {
  0: "Custom",
  400: "Normal Draft",
  420: "SoloQ",
  430: "Normal Blind",
  440: "Flex",
  450: "ARAM",
  720: "ARAM Clash",
  480: "Swiftplay",
  490: "Normal Quickplay",
  700: "Clash",
  // Not in queues.json yet; read from the client's queue list (29/11/2026).
  710: "Ranked 5s",
  830: "Co-op vs AI Intro",
  840: "Co-op vs AI Beginner",
  850: "Co-op vs AI Intermediate",
  900: "URF",
  1020: "One for All",
  1300: "Nexus Blitz",
  1400: "Ultimate Spellbook",
  1700: "Arena",
  1710: "Arena",
  // Not in queues.json; Arena (gameMode CHERRY, map 30) per match-v5 (13/12/2026).
  1750: "Arena",
  1900: "URF",
  2000: "Tutorial 1",
  2010: "Tutorial 2",
  2020: "Tutorial 3",
  2300: "Brawl",
  2400: "ARAM: Mayhem",
  3140: "Custom/Bot",
};

// NOTE: Queue 6000 was previously listed as "ARAM Chaos" — that's not a
// real Riot queue. ARAM CHAOS-team games still use queueId 450 (CHAOS is
// the team side, not a queue). Removed to avoid confusion in filters.

// Queues we consider "real PvP ranked-relevant matches" — used to filter noise
// (custom games, tutorials, very old modes).
export const RELEVANT_QUEUE_IDS = new Set<number>([
  400, 420, 430, 440, 450, 480, 490, 700, 710, 720, 900, 1020, 1300, 1400, 1700, 1710, 1750, 1900,
]);

/** Every Arena queue id; filters treat them as one mode. */
export const ARENA_QUEUE_IDS = new Set<number>([1700, 1710, 1750]);

export function isRelevantQueue(queueId: number): boolean {
  return RELEVANT_QUEUE_IDS.has(queueId);
}

export function queueLabel(queueId: number): string {
  return QUEUE_NAMES[queueId] ?? `Queue ${queueId}`;
}
