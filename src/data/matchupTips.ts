// Curated matchup-specific tips. Triggers for every enemy on this list (most
// tips are team-wide); your lane opponent's tips come first. Each champion has parallel `es` / `en` arrays so the user
// gets tips in the language they picked for the AI Coach (prefs.aiCoachLanguage).
//
// New tips: add the same number of entries to both arrays. If you only
// have one language, paste the original into the other so callers never
// receive an empty list while we wait for a translation.

import type { Role } from "../types/champion";
import { CHAMPION_ROLES } from "./championRoles";

export type TipLang = "es" | "en";

export interface MatchupTip {
  versus: string;
  tip: string;
}

interface BilingualTips {
  es: string[];
  en: string[];
}

const TIPS: Record<string, BilingualTips> = {
  Yasuo: {
    es: [
      "No empujes la oleada hacia él: cerca de su torre tiene súbditos para moverse con su E y su definitiva entra fácil.",
      "Su muro de viento (W) para todo lo que se lanza a distancia: guarda tu habilidad clave hasta que lo gaste.",
      "Si su equipo se cura mucho, compra pronto un objeto contra curación.",
    ],
    en: [
      "Don't push the wave: a high minion count means a free ult for him.",
      "Buy Executioner's or Bramble if there's lifesteal on his team.",
      "His Wind Wall blocks ALL projectiles — bait it with an auto before your key skill.",
    ],
  },
  Yone: {
    es: [
      "Mantén la distancia cuando use su E: al acabar vuelve a donde empezó, y ahí lo pillas.",
      "Tras su tercera Q (la que lanza por los aires) se queda un momento vendido: pega entonces.",
    ],
    en: [
      "Keep distance from his E — he can't ult if you're far.",
      "Right after his Q3 he's vulnerable for ~1s — punish.",
    ],
  },
  Zed: {
    es: [
      "Compra pronto el Cronómetro: te salva de su definitiva.",
      "Si suelta una sombra cerca de ti, apártate de lado o usa Destello: su daño entra por la sombra.",
    ],
    en: [
      "Buy Stopwatch by 5min (build into Seeker's or Zhonya's).",
      "If he places a shadow near you, flash or dash perpendicular.",
    ],
  },
  Akali: {
    es: [
      "Lleva guardianes de control a cada pelea: dentro de su nube es invisible y así la ves.",
      "Después de su E se queda sin su forma de escapar unos segundos: es el momento de pegarle.",
    ],
    en: [
      "Your team needs red Control Wards every fight (her shroud makes her invisible).",
      "After her E, she has 2.5s with no recast — punish that window.",
    ],
  },
  Darius: {
    es: [
      "No pelees largo cuando tenga 5 marcas: su daño se dispara y te gana el cambio de golpes.",
      "Aléjate de su E (te atrae) y ponte en el borde exterior de su Q: así casi no se cura.",
    ],
    en: [
      "Don't trade when he has 5 passive stacks — you'll bleed.",
      "Stay away from his E (pull); stand at the outer edge of his Q (minimal heal).",
    ],
  },
  Garen: {
    es: [
      "Su pasiva le cura mucho si deja de recibir daño: pégale poco y a menudo, y compra algo contra curación.",
      "Para su giro (E) con un control o aléjate: dentro de él pierdes el cambio.",
    ],
    en: [
      "Buy Executioner's — his passive regen is brutal.",
      "Cancel his E with CC or disengage.",
    ],
  },
  Vayne: {
    es: [
      "No te quedes pegado a una pared: su E te lanza contra ella y te aturde.",
      "Mátala rápido antes del tercer golpe seguido: con su Q se vuelve muy difícil de alcanzar.",
    ],
    en: [
      "Don't give her walls (3rd passive stack = stun + bonus dmg).",
      "Burst her before the 3rd stack — her tumble makes her untargetable.",
    ],
  },
  Riven: {
    es: [
      "Espera a que gaste la tercera Q y la definitiva antes de entrar a por ella.",
      "Compra armadura pronto: casi todo su daño es físico.",
    ],
    en: [
      "Wait until she dumps Q3 + R before all-inning.",
      "Buy armor early (Plated Steelcaps + Bramble).",
    ],
  },
  Camille: {
    es: [
      "Esquiva su E (se engancha a la pared y salta): sin ella pierde casi todo su daño.",
      "No pelees pegado a paredes: su E te aturde si te alcanza junto a una.",
    ],
    en: [
      "Dodge her E (wall hookshot) — without it she loses most kill pressure.",
      "Stay away from walls — her E stuns you against them.",
    ],
  },
  Fiora: {
    es: [
      "Cuidado cerca de paredes: le dan más formas de llegar a ti con su Q.",
      "Muévete para no dejarle sus puntos débiles a tiro: cada uno que te rompe la cura y le da velocidad.",
    ],
    en: [
      "Stay off walls — her Q chains forever next to them.",
      "Block her vitals by repositioning so she can't free-Q them.",
    ],
  },
  Irelia: {
    es: [
      "No te pongas entre súbditos con poca vida: su Q se recarga al rematarlos y salta de uno a otro.",
      "Botas con tenacidad: su E y su definitiva encadenan controles.",
    ],
    en: [
      "Don't bunch up with minions — her Q resets between targets.",
      "Buy Mercury's Treads — her E + R chain CC you.",
    ],
  },
  Jax: {
    es: [
      "Cuando active su E esquiva tus ataques básicos unos segundos: espera a que acabe o aléjate.",
      "No pelees largo a partir de su segundo objeto: gana los cambios largos.",
    ],
    en: [
      "Stun him before he uses E (3s auto-attack immunity).",
      "Buy Bramble early to counter his sustain.",
    ],
  },
  Renekton: {
    es: [
      "Con la barra de furia llena sus golpes son mucho más fuertes: aléjate hasta que la gaste.",
      "Pégale cuando no tenga furia y su W (el aturdimiento) esté gastada.",
    ],
    en: [
      "When his Fury bar is full he's an assassin — bait the empowered combo.",
      "All-in when he's out of Fury and W is on cooldown.",
    ],
  },
  Sett: {
    es: [
      "Espera a que gaste su W (el golpe fuerte que hace daño verdadero) antes de pelear.",
      "Su E te agarra aunque haya súbditos en medio: no te pongas a su lado sin motivo.",
    ],
    en: [
      "Wait until his W (true damage) is spent before all-inning.",
      "His grab (E) ignores minions — keep vision around you.",
    ],
  },
  Mordekaiser: {
    es: [
      "Su definitiva te lleva solo con él a otro sitio: compra algo para quitarte controles si te la tira siempre.",
      "Aléjate de su E: te atrae hacia él y te separa de tu equipo.",
    ],
    en: [
      "Buy QSS or Mercurial — his R isolates you from your team.",
      "Stay away from his E (pull) — also a separator.",
    ],
  },
  Aatrox: {
    es: [
      "Su Q hace más daño y lanza por los aires en el borde: ponte dentro o fuera, nunca en el filo.",
      "Se cura mucho: compra pronto un objeto contra curación.",
    ],
    en: [
      "His Q has a sweet spot — stand at the edge to dodge the knock-up.",
      "Buy Mortal Reminder or Executioner's against his healing.",
    ],
  },
  Gangplank: {
    es: [
      "Rompe sus barriles con tus ataques antes de que los use.",
      "Su Q hace mucho daño a distancia: no te quedes al alcance cuando está libre.",
    ],
    en: [
      "Break his barrels with autos — punish with burst when he wastes one.",
      "His curse-stack Q deals huge damage — bait it out before trading.",
    ],
  },
  Ahri: {
    es: [
      "Esquiva su E (el beso que te atrae): sin ella pierde casi toda su capacidad de matar.",
      "Si te mata mucho, compra pronto resistencia mágica.",
    ],
    en: [
      "Dodge her Charm (E) — without it she loses 60% of kill pressure.",
      "Buy Banshee's Veil as your second item.",
    ],
  },
  Syndra: {
    es: [
      "Aléjate de sus esferas: su E las empuja y te aturde si te tocan.",
      "Su definitiva mata de un golpe a un solo objetivo: no te quedes solo con poca vida.",
    ],
    en: [
      "Stay away from her orbs — her E stuns through any of them.",
      "Her R is a single-target nuke — stay with your team.",
    ],
  },
  Orianna: {
    es: [
      "Fíjate dónde está su bola: todo su daño sale de ahí.",
      "En peleas busca juntarlos con su definitiva: no os agrupéis alrededor de la bola.",
    ],
    en: [
      "Mind your distance from her ball — don't sit inside her Shockwave radius.",
      "Flash + R is her teamfight combo — ward flanks and spread out.",
    ],
  },
  Leblanc: {
    es: [
      "Si va a por ti siempre, compra algo para quitarte controles: su cadena (E) te deja sin poder moverte.",
      "Tras su W vuelve al sitio de salida: no la persigas lejos.",
    ],
    en: [
      "Buy QSS — her R chain CC can instant you.",
      "Track her clone — her W return is her escape.",
    ],
  },
  Talon: {
    es: [
      "Compra el Cronómetro: su entrada te mata de golpe.",
      "Pon visión en tu jungla: salta muros con su E y aparece por sitios raros.",
    ],
    en: [
      "Buy Stopwatch — his all-in is an instant nuke.",
      "Ward your jungle — his passive lets him vault walls.",
    ],
  },
  Diana: {
    es: [
      "Si te marca con su Q, puede saltar a ti con su R: aléjate.",
      "No os agrupéis: su definitiva atrae a todos los que estén cerca.",
    ],
    en: [
      "When she has 3 Q stacks be careful — her E + R combo is lethal.",
      "Stay spread — her R deals AoE if you bunch up.",
    ],
  },
  Katarina: {
    es: [
      "Aléjate de sus dagas en el suelo: al recogerlas hace daño y recarga su salto.",
      "Cualquier control corta su definitiva: guárdalo para ese momento.",
    ],
    en: [
      "Step on her daggers before she picks them up — kills her resets.",
      "Any CC on her ult cancels it — Banshee's stops the opening stun.",
    ],
  },
  Veigar: {
    es: [
      "No te acerques al borde de su jaula (E): si la tocas te aturde.",
      "Su daño crece toda la partida: compra resistencia mágica a tiempo.",
    ],
    en: [
      "Stay off his Cage (E) — the stun on touching it costs you Flash + 2k damage.",
      "Buy MR early — he scales with infinite AP.",
    ],
  },
  Annie: {
    es: [
      "Cuenta sus cargas: con 4, su siguiente habilidad aturde.",
      "Con el aturdimiento listo no te acerques: espera a que lo gaste.",
    ],
    en: [
      "Count her stacks (4 = next spell stuns).",
      "When she has the stun ready, don't approach — bait the Q.",
    ],
  },
  Ekko: {
    es: [
      "Su definitiva lo devuelve atrás y lo cura: espera a que la gaste antes de ir a por él.",
      "Su tercer golpe seguido hace mucho daño: no pelees largo con él.",
    ],
    en: [
      "His R makes him untargetable mid-cast — burn it before focusing.",
      "Buy Executioner's — his passive heal is massive.",
    ],
  },
  Sylas: {
    es: [
      "Puede robar tu definitiva: no la uses cuando esté encima de ti.",
      "Cuando tiene su W lista se cura mucho: no pelees largo con él.",
    ],
    en: [
      "Don't use your ult when he's nearby — he'll steal it.",
      "Stay back during his empowered Q (sustain + heavy damage).",
    ],
  },
  Caitlyn: {
    es: [
      "Rompe o esquiva sus trampas antes de pelear.",
      "Su E (el salto atrás con red) tarda en recargar: entra cuando la haya gastado.",
    ],
    en: [
      "Destroy her traps before someone steps on them.",
      "Her net (E) has a long CD — punish her while it's down.",
    ],
  },
  Draven: {
    es: [
      "Si se le cae un hacha, pégale: sin recogerla pierde mucho daño.",
      "Empieza con vida y armadura: en los primeros niveles hace muchísimo daño.",
    ],
    en: [
      "If he drops his Spinning Axe, harass — he loses damage without the pickup.",
      "Buy HP + armor early (Doran's Shield + Plated Steelcaps).",
    ],
  },
  Jhin: {
    es: [
      "Cuenta sus balas: la cuarta siempre es crítica.",
      "Su W tarda en salir y se ve venir: apártate de la línea.",
    ],
    en: [
      "Count his bullets (4 = the 4th shot is a guaranteed crit).",
      "Dodge his W (1.5s wind-up) — visible and predictable.",
    ],
  },
  Lucian: {
    es: [
      "Quédate detrás de tus súbditos: su Q te alcanza a través de ellos.",
      "Tras gastar su salto (E) le cuesta escapar: castígale entonces.",
    ],
    en: [
      "Hide behind minions — his passive dash needs a nearby target.",
      "Punish him right after his Q + dash — he has no escape for a moment.",
    ],
  },
  MissFortune: {
    es: [
      "Esquiva su Q rebotada: si te alcanza tras un súbdito hace mucho daño.",
      "Su definitiva se corta con cualquier control: guárdalo para cuando la lance.",
    ],
    en: [
      "Dodge her Double Up (Q) — without it her poke disappears.",
      "Any CC on her ult cancels the channel.",
    ],
  },
  Twitch: {
    es: [
      "Compra la Lente del oráculo: su Q lo hace invisible.",
      "Lleva guardianes de control a las peleas: cuando aparece hace mucho daño de golpe.",
    ],
    en: [
      "Buy an Oracle Lens / Sweeper — his Q is stealth.",
      "Pink wards before fights — he comes out of stealth with massive damage.",
    ],
  },
  Sivir: {
    es: [
      "Su E bloquea una habilidad: amenaza con otra antes de usar la importante.",
      "Si te gana la línea, juega seguro y espera a tu jungla.",
    ],
    en: [
      "Her E Spell Shield blocks your key skill — bait it with a dummy cast.",
      "Buy Edge of Night or early MR against Sivir crit.",
    ],
  },
  Thresh: {
    es: [
      "Esquiva su gancho (Q): es casi todo su peligro.",
      "Si su jungla está cerca, su linterna la trae al momento: no te alejes de tu torre.",
    ],
    en: [
      "Dodge his hook (Q) — that's his main kill pressure.",
      "Don't stand behind minions near him — his lantern enables jungle ganks.",
    ],
  },
  Leona: {
    es: [
      "Botas con tenacidad: encadena un control tras otro.",
      "Con su definitiva lista y su jungla cerca, no te adelantes.",
    ],
    en: [
      "Buy Mercury's Treads — her CC chain is lethal without tenacity.",
      "Stay back when she hits 6 with her jungler nearby.",
    ],
  },
  Nautilus: {
    es: [
      "Esquiva su gancho (Q): tarda un poco en salir y se ve venir.",
      "Si te encadena controles una y otra vez, compra algo para quitártelos.",
    ],
    en: [
      "Dodge his hook (Q) — visible 1s wind-up.",
      "Buy QSS if he chain-CCs you.",
    ],
  },
  Pyke: {
    es: [
      "Esquiva su Q (el arpón que te atrae) y no le persigas cuando desaparece.",
      "Su definitiva remata a cualquiera con poca vida: no te quedes a medio pelear con la vida baja.",
    ],
    en: [
      "Stay out of his Q range (hook + slow) — easy escape via his E (stealth).",
      "Buy Mercury's Treads — his R execute is lethal when chained with CC.",
    ],
  },
  Lulu: {
    es: [
      "Su W te convierte en un bicho sin poder usar habilidades: haz que la gaste antes de entrar.",
      "Ve a por su tirador con controles fuertes: el escudo de Lulu no lo salva de eso.",
    ],
    en: [
      "Her W polymorph cancels your key dash — bait it before all-inning.",
      "Hard CC the carry she's shielding.",
    ],
  },
  Janna: {
    es: [
      "Esquiva su Q (el tornado lento): si la gasta, entra.",
      "Pelead cuando no tenga su definitiva: con ella os separa y cura a los suyos.",
    ],
    en: [
      "Dodge her Q (slow-moving Howling Gale).",
      "All-in while her Q is on cooldown.",
    ],
  },
  Rakan: {
    es: [
      "Pon visión en los arbustos: entra de golpe con su W.",
      "Si os controla mucho, botas con tenacidad.",
    ],
    en: [
      "Ward flanks to see his W engage (charge).",
      "Mercury's Treads if he keeps CCing you.",
    ],
  },
  Yuumi: {
    es: [
      "Controla al que lleva encima: si se baja, Yuumi queda muy vendida.",
      "Mata rápido al que va con ella: sus curas no alcanzan contra mucho daño de golpe.",
    ],
    en: [
      "Hard CC the carry she's attached to — Yuumi drops when she unattaches.",
      "Burst the carry — Yuumi's heal isn't enough.",
    ],
  },
  Zilean: {
    es: [
      "Si te pone dos bombas, aléjate de tu equipo: explotan juntas y aturden.",
      "Su definitiva revive a un aliado: haz que la gaste y luego vuelve a por ese.",
    ],
    en: [
      "Dodge his double bomb — it triggers on second placement.",
      "Bait his revive ult — refocus the target after it pops.",
    ],
  },
};

/** True when an enemy in `enemyRole` is who you actually lane against
 *  (same role, or the bot-lane pair for BOTTOM/UTILITY). */
export function isLaneOpponent(
  myRole: Role | null | undefined,
  enemyRole: Role | null | undefined
): boolean {
  if (!myRole || !enemyRole) return false;
  if (myRole === enemyRole) return true;
  const bot = (r: Role) => r === "BOTTOM" || r === "UTILITY";
  return bot(myRole) && bot(enemyRole);
}

/**
 * Best-guess role per enemy slot (champ select hides enemy positions).
 * Each role is used at most once; maximises how many enemies get a role,
 * then prefers each champion's primary role (CHAMPION_ROLES order). null for
 * unknown champions or when no free role fits. Input: DDragon ids.
 */
export function inferEnemyRoles(enemyIds: (string | null | undefined)[]): (Role | null)[] {
  const options = enemyIds.map((id) => (id ? (CHAMPION_ROLES[id] ?? []) : []));
  const best: { roles: (Role | null)[]; assigned: number; cost: number } = {
    roles: enemyIds.map(() => null),
    assigned: -1,
    cost: Infinity,
  };
  const cur: (Role | null)[] = [];
  const used = new Set<Role>();
  const walk = (i: number, assigned: number, cost: number) => {
    if (i === options.length) {
      if (assigned > best.assigned || (assigned === best.assigned && cost < best.cost)) {
        best.roles = [...cur];
        best.assigned = assigned;
        best.cost = cost;
      }
      return;
    }
    options[i].forEach((role, pref) => {
      if (used.has(role)) return;
      used.add(role);
      cur[i] = role;
      walk(i + 1, assigned + 1, cost + pref);
      used.delete(role);
    });
    cur[i] = null;
    walk(i + 1, assigned, cost);
  };
  walk(0, 0, 0);
  return best.roles;
}

export function getMatchupTips(
  _pickedChampionId: string | undefined,
  enemyChampionIds: (string | null | undefined)[],
  championIdToName: Map<string, string>,
  lang: TipLang = "es",
  /** When given, tips vs your lane opponent(s) come first. `enemyRoles` is
   *  parallel to `enemyChampionIds`. */
  opts?: { myRole?: Role | null; enemyRoles?: (Role | null)[] }
): MatchupTip[] {
  const lane: MatchupTip[] = [];
  const rest: MatchupTip[] = [];
  for (const [slot, enemyKey] of enemyChampionIds.entries()) {
    if (!enemyKey) continue;
    const out = isLaneOpponent(opts?.myRole, opts?.enemyRoles?.[slot]) ? lane : rest;
    const enemyName = championIdToName.get(enemyKey);
    if (!enemyName) continue;
    const entry = TIPS[enemyName];
    if (!entry) continue;
    // Fall back to Spanish if the English version is missing (shouldn't
    // happen but defensive — better a tip in the wrong language than no
    // tip at all).
    const tips = entry[lang] ?? entry.es;
    for (const tip of tips) {
      out.push({ versus: enemyName, tip });
    }
  }
  return [...lane, ...rest];
}
