import { CHAMPION_ARCHETYPES } from "../data/championArchetypes";
import { suggestInGameAdaptations, type InGameSuggestion } from "../engine/inGameAdapter";
import { FED_KILLS, FED_LEAD } from "../engine/liveBuildContext";
import { i18n } from "../i18n";
import { getItemMeta } from "../services/itemMeta";
import { liveChampionKey, type LiveGamePlayer } from "../services/liveClient";
import { SUMMONERS_RIFT_MAP } from "../services/liveTimers";
import type { Champion, ChampionDb } from "../types/champion";

const answers = {
  crit: [3143, 3110],
  attacks: [3110, 3143],
  burst: [2504, 4401],
  sustained: [4401, 2504],
} as const;
type Threat = keyof typeof answers;
type Defense = InGameSuggestion & { vs: "ap" | "ad" };

function threat(db: ChampionDb, player: LiveGamePlayer): Threat | null {
  const key = liveChampionKey(db, player);
  const champ = key && db.champions[key];
  if (!champ) return null;
  const items = player.items.map(i => getItemMeta(db.patch, i.itemID))
    .filter(i => i?.onRift && i.finished && i.goldTotal >= 2200);
  const count = (tag: string) => items.filter(i => i?.tags.includes(tag)).length;
  const crit = count("CriticalStrike");
  const speed = count("AttackSpeed");
  const magic = count("SpellDamage");
  if (magic && magic > crit && magic > speed) {
    // Repeated damage from burns matters even for champions with a burst combo.
    const traits = CHAMPION_ARCHETYPES[champ.id] ?? champ.archetypes ?? [];
    if (["Malzahar", "Brand"].includes(champ.id) || traits.includes("sustain-dps")) return "sustained";
    return traits.includes("burst") ? "burst" : null;
  }
  if (speed > crit && speed > magic) return "attacks";
  return crit > magic ? "crit" : null;
}

function tankDefense(db: ChampionDb, me: LiveGamePlayer, enemies: LiveGamePlayer[]): Defense | null {
  const ranked = enemies.map(player => ({
    player, kind: threat(db, player), lead: player.scores.kills - player.scores.deaths,
  })).sort((a, b) => b.lead - a.lead);
  const fed = ranked.filter(r => r.lead >= FED_LEAD && r.player.scores.kills >= FED_KILLS);
  const threats = ranked.filter(r => r.kind && r.lead > 0);
  const top = fed[0] ?? threats.find(r => threats.filter(t => t.kind === r.kind).length * 2 > threats.length);
  if (!top?.kind) return null;
  const kind = top.kind;
  const same = threats.filter(r => r.kind === kind);
  // One proven carry can outweigh numbers. Do not break ties by team slot.
  if (fed.some(r => r.lead === top.lead && r.kind !== kind)) return null;
  if (!fed.length && same.length < 2) return null;

  const [itemId, altId] = answers[kind];
  const item = getItemMeta(db.patch, itemId);
  const alt = getItemMeta(db.patch, altId);
  if (!item?.onRift || !alt?.onRift || me.items.some(i => i.itemID === itemId)) return null;
  const { championName: name, scores } = top.player;
  const reason = i18n.t(`liveBuild.tank.${kind === "crit" && same.length > 1 ? "several" : kind}`, {
    name, k: scores.kills, d: scores.deaths, n: same.length, alt: alt.name,
  });
  const vs = kind === "crit" || kind === "attacks" ? "ad" : "ap";
  return { itemId, itemName: item.name, reason, priority: "core", key: "tank-defense", vs };
}

/** One decision for both live views. Leave other classes and non-Rift modes alone. */
export function livePurchases(
  db: ChampionDb, champion: Champion, me: LiveGamePlayer, enemies: LiveGamePlayer[],
  gameTime: number, map: number
) {
  const counters = suggestInGameAdaptations({ champion, enemyPlayers: enemies, gameTime, myItems: me.items });
  if (champion.tags[0] !== "Tank" || map !== SUMMONERS_RIFT_MAP) return { counters, defense: undefined };
  return {
    counters: counters.filter(s => s.key !== "anti-crit"),
    defense: gameTime >= 8 * 60 ? tankDefense(db, me, enemies) : null,
  };
}
