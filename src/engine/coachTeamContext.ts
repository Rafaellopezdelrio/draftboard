// What the AI chat coach knows about each game beyond your own line: the
// queue and both teams, read from the match-v5 details already kept on this
// PC (matchCache). Without it the coach invented drafts, vision and early
// deaths, and mixed the 5-player queue up with flex (Rafael, 07/12).

import type { MatchFull } from "../services/riotApi";
import { isRemake } from "./remake";

type Lang = "es" | "en";

const QUEUE: Record<number, { es: string; en: string }> = {
  420: { es: "Solo/Dúo", en: "Solo/Duo" },
  440: { es: "Flex", en: "Flex" },
  710: { es: "Cola de 5", en: "5-player queue" },
  700: { es: "Clash", en: "Clash" },
  450: { es: "ARAM", en: "ARAM" },
  400: { es: "Normal", en: "Normal" },
  430: { es: "Normal", en: "Normal" },
  490: { es: "Normal", en: "Normal" },
};

export function queueLabel(queueId: number, lang: Lang): string {
  return QUEUE[queueId]?.[lang] ?? (lang === "en" ? "Other" : "Otra");
}

const POS: Record<string, { es: string; en: string }> = {
  TOP: { es: "top", en: "top" },
  JUNGLE: { es: "jungla", en: "jungle" },
  MIDDLE: { es: "medio", en: "mid" },
  BOTTOM: { es: "tirador", en: "bot" },
  UTILITY: { es: "apoyo", en: "support" },
};
const POS_ORDER = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"];

export function positionLabel(pos: string, lang: Lang): string {
  return POS[pos]?.[lang] ?? pos.toLowerCase();
}

/** Games per queue, e.g. "Cola de 5: 6 (4 ganadas); Solo/Dúo: 10 (5 ganadas)". */
export function queueSummary(games: { queueId: number; win: boolean }[], lang: Lang): string {
  const by = new Map<string, { games: number; wins: number }>();
  for (const g of games) {
    const q = queueLabel(g.queueId, lang);
    const s = by.get(q) ?? { games: 0, wins: 0 };
    s.games += 1;
    if (g.win) s.wins += 1;
    by.set(q, s);
  }
  const won = lang === "en" ? "won" : "ganadas";
  return [...by.entries()].map(([q, s]) => `${q}: ${s.games} (${s.wins} ${won})`).join("; ");
}

/** Most played position in these games (null without any). */
export function mainPosition(games: { position: string }[]): string | null {
  const n = new Map<string, number>();
  for (const g of games) if (POS[g.position]) n.set(g.position, (n.get(g.position) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

function physicalShare(ps: MatchFull["participants"]): number | null {
  let phys = 0;
  let magic = 0;
  for (const p of ps) {
    phys += p.physicalDamageDealtToChampions ?? 0;
    magic += p.magicDamageDealtToChampions ?? 0;
  }
  return phys + magic > 0 ? phys / (phys + magic) : null;
}

/** One line per game with both teams by position, damage type, vision and
 *  objectives. Only end-of-game numbers: nothing about when things happened. */
export function teamGameLine(full: MatchFull, puuid: string, names: Record<number, string>, lang: Lang): string | null {
  const me = full.participants.find((p) => p.puuid === puuid);
  if (!me || isRemake(full)) return null;
  const name = (id: number) => names[id] ?? `#${id}`;
  const sorted = (team: number) =>
    full.participants
      .filter((p) => p.teamId === team)
      .sort((a, b) => POS_ORDER.indexOf(a.position) - POS_ORDER.indexOf(b.position));
  const mine = sorted(me.teamId);
  const theirs = full.participants.filter((p) => p.teamId !== me.teamId);
  const theirTeam = theirs[0]?.teamId;
  const en = lang === "en";
  const roster = (ps: MatchFull["participants"]) =>
    ps
      .map((p) => `${name(p.championId)} ${positionLabel(p.position, lang)}${p.puuid === puuid ? (en ? " (you)" : " (tú)") : ""}`)
      .join(", ");
  const dmg = (ps: MatchFull["participants"]) => {
    const s = physicalShare(ps);
    if (s === null) return "";
    const pct = Math.round(Math.max(s, 1 - s) * 100);
    const kind = s >= 0.5 ? (en ? "physical" : "físico") : en ? "magic" : "mágico";
    return en ? ` (damage ${pct}% ${kind})` : ` (daño ${pct} % ${kind})`;
  };
  const teamVision = mine.reduce((a, p) => a + (p.visionScore ?? 0), 0) / Math.max(1, mine.length);
  const obj = (team: number | undefined) => full.teams.find((t) => t.teamId === team)?.objectives;
  const a = obj(me.teamId);
  const b = obj(theirTeam);
  const result = me.win ? "W" : "L";
  const q = queueLabel(full.queueId, lang);
  const minutes = Math.round(full.durationSec / 60);
  const sorted2 = sorted(theirTeam ?? -1);
  const objectives =
    a && b
      ? en
        ? ` | dragons ${a.dragon.kills}-${b.dragon.kills}, barons ${a.baron.kills}-${b.baron.kills}, towers ${a.tower.kills}-${b.tower.kills}`
        : ` | dragones ${a.dragon.kills}-${b.dragon.kills}, barones ${a.baron.kills}-${b.baron.kills}, torres ${a.tower.kills}-${b.tower.kills}`
      : "";
  return en
    ? `${result} · ${q} · ${minutes} min | your team: ${roster(mine)}${dmg(mine)} | enemies: ${roster(sorted2)}${dmg(theirs)} | your vision ${me.visionScore}, team average ${Math.round(teamVision)}${objectives}`
    : `${result} · ${q} · ${minutes} min | tu equipo: ${roster(mine)}${dmg(mine)} | rivales: ${roster(sorted2)}${dmg(theirs)} | tu visión ${me.visionScore}, media de tu equipo ${Math.round(teamVision)}${objectives}`;
}
