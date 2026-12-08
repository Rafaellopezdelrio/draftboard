// Team mode: five friends in one lobby draft as a team. Before champ select
// they agree on a style (all-in engage, poke and zone control...) and the
// picks that fit it are shown first. Solo and duo play keep the usual advice.
// Rafael and the testers, 24/11: "we start picking with no idea what to
// play; better to settle on a style first".

import type { Archetype, Champion, Role } from "../types/champion";
import { CHAMPION_ARCHETYPES } from "../data/championArchetypes";

export type TeamStyle = "engage" | "poke" | "protect" | "pick" | "split";

/** Also the tie-break order of the suggestion: the plans easiest to agree on first. */
export const TEAM_STYLES: TeamStyle[] = ["engage", "pick", "protect", "poke", "split"];

/** Champion kinds (tags in the champion data) that carry each style. */
export const STYLE_ARCHETYPES: Record<TeamStyle, Archetype[]> = {
  engage: ["engage", "frontline"],
  poke: ["poke", "wave-clear"],
  protect: ["peel", "sustain-dps"],
  pick: ["pick", "burst"],
  split: ["splitpush"],
};

/** A full premade: five players in the lobby. */
export const TEAM_PARTY_SIZE = 5;
/** Modes without lanes or a real draft: no team style there. */
const NO_TEAM_MODES = new Set(["ARAM", "CHERRY"]);

export interface PartyInfo {
  /** Players in the lobby (the party). */
  size: number;
  /** Lobby game mode ("CLASSIC", "ARAM", "CHERRY"…); null when unknown. */
  gameMode: string | null;
  /** Summoner ids of the lobby members, to read their champions. */
  summonerIds: number[];
}

/** Five together in any Summoner's Rift queue (Flex, Clash, normal draft,
 * customs to practise): ranked solo/duo can never have five. */
export function isTeamParty(party: PartyInfo | null): boolean {
  if (!party || party.size < TEAM_PARTY_SIZE) return false;
  return !party.gameMode || !NO_TEAM_MODES.has(party.gameMode.toUpperCase());
}

export function fitsStyle(champion: Pick<Champion, "archetypes"> | undefined, style: TeamStyle): boolean {
  const kinds = STYLE_ARCHETYPES[style];
  return !!champion?.archetypes?.some((a) => kinds.includes(a));
}

/** The picks that fit the style first, each group keeping its own order:
 * the style decides what comes first, the draft still ranks inside. */
export function orderByStyle<T extends { champion: Pick<Champion, "archetypes"> }>(
  list: T[],
  style: TeamStyle | null
): T[] {
  if (!style) return list;
  const fit = list.filter((s) => fitsStyle(s.champion, style));
  if (fit.length === 0 || fit.length === list.length) return list;
  return [...fit, ...list.filter((s) => !fitsStyle(s.champion, style))];
}

type LaneAware = {
  champion: Pick<Champion, "archetypes">;
  breakdown?: { lane?: { winRate: number } | null };
};

/** Team mode order. Before your lane rival picks: the style first. Once they
 * picked, the matchup leads: first what fits the style AND beats them, then
 * everything else in the usual order (which already weighs the matchup).
 * Tester, 24/11: "advise champions against the rival's pick, to be more
 * comfortable in the matchup". */
export function orderForTeam<T extends LaneAware>(list: T[], style: TeamStyle | null): T[] {
  if (!style) return list;
  if (!list.some((s) => s.breakdown?.lane)) return orderByStyle(list, style);
  const first = (s: T) => fitsStyle(s.champion, style) && (s.breakdown?.lane?.winRate ?? 0) >= 0.5;
  const lead = list.filter(first);
  if (lead.length === 0 || lead.length === list.length) return list;
  return [...lead, ...list.filter((s) => !first(s))];
}

/** Share of all champions that fit each style: engage, pick and protect fit
 * about half the roster, split only a tenth. */
const STYLE_BASE_RATE: Record<TeamStyle, number> = (() => {
  const all = Object.values(CHAMPION_ARCHETYPES).map((archetypes) => ({ archetypes }));
  const rate = {} as Record<TeamStyle, number>;
  for (const style of TEAM_STYLES) {
    rate[style] = Math.max(all.filter((c) => fitsStyle(c, style)).length / Math.max(all.length, 1), 0.05);
  }
  return rate;
})();

/** The style the group leans to. Only styles that at least half the players
 * can play (one main that fits) count; among them, the one their mains fit
 * most, weighting the most played main highest and comparing with how common
 * the style is (fitting engage is easy, fitting split is not). Counting only
 * "has one main that fits" gave engage almost every time: with five mains
 * each, engage, pick and protect all reached 5 of 5 and the tie went to
 * engage (Rafael, 07/12). The same lobby gives the same answer in every
 * friend's app. Null without enough data. */
export function suggestStyle(pools: Array<Array<Pick<Champion, "archetypes">>>): TeamStyle | null {
  const players = pools.filter((p) => p.length > 0);
  if (players.length < 2) return null;
  const minPlayers = Math.ceil(players.length / 2);
  let best: TeamStyle | null = null;
  let bestScore = 0;
  for (const style of TEAM_STYLES) {
    const count = players.filter((pool) => pool.some((c) => fitsStyle(c, style))).length;
    if (count < minPlayers) continue;
    let score = 0;
    for (const pool of players) {
      // Mains come best mastery first: weights n..1.
      const total = (pool.length * (pool.length + 1)) / 2;
      const fit = pool.reduce((s, c, i) => s + (fitsStyle(c, style) ? pool.length - i : 0), 0);
      score += fit / total;
    }
    score /= STYLE_BASE_RATE[style];
    if (score > bestScore + 1e-9) {
      best = style;
      bestScore = score;
    }
  }
  return best;
}

/** The style the draft is taking, read from the team's champions so far
 * (locked or hovered). Nobody picks it: with no champion yet it is the
 * group's suggestion, and it follows the picks when the draft goes another
 * way. Ties keep the suggestion, then the TEAM_STYLES order, so it does not
 * flip on every pick. Rafael, 30/11: "I shouldn't decide the comp; mid-draft
 * what we wanted may not come out". */
export function liveStyle(
  team: Array<Pick<Champion, "archetypes"> | undefined>,
  suggested: TeamStyle | null
): TeamStyle | null {
  const picked = team.filter((c): c is Pick<Champion, "archetypes"> => !!c?.archetypes?.length);
  if (picked.length === 0) return suggested;
  const order = suggested ? [suggested, ...TEAM_STYLES.filter((s) => s !== suggested)] : TEAM_STYLES;
  let best: TeamStyle | null = null;
  let bestCount = 0;
  for (const style of order) {
    const count = picked.filter((c) => fitsStyle(c, style)).length;
    if (count > bestCount) {
      best = style;
      bestCount = count;
    }
  }
  return best ?? suggested;
}

/** One lobby member and their main champions (best mastery first). */
export interface PlayerPool {
  summonerId: number;
  name: string;
  champions: Champion[];
}

export interface GapPick {
  kind: Archetype;
  player: string;
  champion: Champion;
}

/** Who can cover each missing kind, and with which of their mains: for each
 * gap, the first player still without a champion who has a free main of that
 * kind. One player per gap. Rafael, 07/12: "it says what we lack but not who
 * should pick it". With roles (champ select positions, summonerId -> role) a
 * player is only offered mains that play their role: no engage support for
 * the ADC. Champions with no role data are not filtered out. */
export function gapPicks(
  gaps: Archetype[],
  pools: PlayerPool[],
  freeIds: Set<number>,
  takenKeys: Set<string>,
  roles?: Map<number, Role>
): GapPick[] {
  const used = new Set<number>();
  const out: GapPick[] = [];
  for (const kind of gaps) {
    for (const p of pools) {
      if (!freeIds.has(p.summonerId) || used.has(p.summonerId)) continue;
      const role = roles?.get(p.summonerId);
      const champion = p.champions.find(
        (c) =>
          c.archetypes?.includes(kind) &&
          !takenKeys.has(c.key) &&
          (!role || !c.roles?.length || c.roles.includes(role))
      );
      if (!champion) continue;
      used.add(p.summonerId);
      out.push({ kind, player: p.name, champion });
      break;
    }
  }
  return out;
}

/** The champion kinds the style needs that nobody in the team brings yet. */
export function styleGaps(style: TeamStyle, team: Array<Pick<Champion, "archetypes"> | undefined>): Archetype[] {
  return STYLE_ARCHETYPES[style].filter((kind) => !team.some((c) => c?.archetypes?.includes(kind)));
}
