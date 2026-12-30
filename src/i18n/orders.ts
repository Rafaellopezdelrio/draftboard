// Riot's game policy: a product may highlight a decision and give several
// choices, never dictate it. Used by the test over the app's own texts and,
// at run time, on what the AI answers before and during a game.

const VERBS = {
  es: "juega(?! (su|casi) )|jugad|farmea|farmead|fuerza|forzad|retírate|vuelve|empuja|empujad|quédate|colócate|compra|comprad|pon|poned|id|ve(?! desde)|busca|buscad|evita|prioriza|niega|espera|esperad|aprovecha|castiga|respeta|presiona|snowballea|wardea|defended|cerrad|guarda|avisa|pide|mira|asume|ejecuta|sigue|valora|cambia|recupera|transfiere|coge|cogedlo|disputa|elige|banea|quítaselo|quítale",
  en: "don't|never|play|farm|force|retreat|recall|go|push|stay|stand|buy|place|ward|look for|avoid|prioritize|deny|wait|use|punish|respect|press|snowball|defend|close|keep|save|call|ask|check|assume|execute|track|consider|swap|pick|take|expect|contest|hunt|gank|light|join|send|ban",
};

export const ORDERS = {
  es: new RegExp(`(^|[.:;,!¡]\\s*|\\b(y|o)\\s)(no (?!os falta)(te|os|le|les|pelees|peleéis|vayas|fuerces|dejes|dejéis|gastes|gastéis|expongas|entres|cedas|abandones|pongas|busques)|${VERBS.es})(?![a-záéíóúñ])`, "i"),
  en: new RegExp(`(^|[.:;,!]\\s*|\\b(and|or)\\s)(${VERBS.en})\\b(?! (it|its|them) is\\b)`, "i"),
};

/** "Options: farm or ..." and "You can ..." offer; what follows them isn't an order. */
export const OFFER = {
  es: /(opciones|alternativa|puedes|podéis|perfil)[^.]*\./gi,
  en: /(options|alternative|you can|profile)[^.]*\./gi,
};

// The AI says it in more ways than the app, and hides an order behind an offer:
// "you can jump in, so save your ult". Here the offer ends at its own clause.
const AI_OFFER = {
  es: /(opciones|alternativa|puedes|podéis)[^.,;]*/gi,
  en: /(options|alternative|you can)[^.;]*?(?=[.;]|,? (so|but|then)\b)/gi,
};
const AI_ORDERS = {
  es: new RegExp(
    "\\b(debes|deberías|tienes que|hay que|intenta|procura|recuerda|asegúrate|no olvides|lo mejor es|es mejor)\\b" +
      `|(^|[.:;,!¡]\\s*|\\b(y|o|pero|entonces|luego|después|así que|por lo que|tú)\\s)(no (te|lo|la|le|los|las) [a-záéíóúñ]+|no [a-záéíóúñ]+(es|as)|${VERBS.es}|[a-záéíóúñ]*[áéíóú][a-záéíóúñ]*(te|lo|la|le|los|las)|mantente|mantén|sal|haz|usa|lleva|ataca|contraataca|pega|golpea|tradea|limpia|controla|esquiva|rota|entra|ten|cuida|deja|corta|protege|engaña|bloquea|interrumpe|flanquea|pelea|roamea|reserva|activa|lanza|tira|intercambia|congela|persigue|invade|gankea|embosca|apunta|separa|agrupa|prepara|retrocede|responde|inicia|aguanta|aguarda|enfoca|asesta|escapa|suelta)(?![a-záéíóúñ])`,
    "i"
  ),
  en: new RegExp(
    "\\b(you (must|should|need to|have to|want to)|make sure|remember to|try to|be careful|be sure|it's best to)\\b" +
      `|(^|[.:;,!]\\s*|\\b(and|or|but|then|so)\\s)(do not|${VERBS.en}|hold|move|dodge|trade|attack|engage|poke|freeze|roam|position|flank|hit|fight|focus|bait|walk|back off|disengage|rotate|invade|set up|get|build|rush|peel|kite|let|bring|run|start|spam|clear|protect|jump|block|interrupt|cancel|step|give up|look)\\b`,
    "i"
  ),
};

/**
 * The AI's answer without the sentences that tell the player what to do; ""
 * when nothing else is left. The request already asks for facts and options,
 * but an AI doesn't always obey. When in doubt a sentence goes.
 */
export function withoutOrders(text: string, lang: "es" | "en"): string {
  const kept = text.split("\n").flatMap((line) => {
    // "**Levels 1-3:** ...", "At 6: ..." or "- ...": the label stays with whatever is left.
    const [, label, body] = /^(\s*(?:[-*•]\s+)?(?:\*\*[^*]+\*\*:?\s*|[^.:;,]{1,30}:\s+)?)(.*)$/.exec(line)!;
    const good = body.split(/(?<=[.!?])\s+/).filter((s) => !AI_ORDERS[lang].test((s + ".").replace(AI_OFFER[lang], "")));
    const out = good.join(" ").trim();
    return out ? [label + out] : [];
  });
  return kept.join("\n");
}
