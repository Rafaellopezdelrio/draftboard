import { describe, it, expect } from "vitest";
import es from "./locales/es.json";
import en from "./locales/en.json";
import { OFFER, ORDERS, withoutOrders } from "./orders";

// Riot's game policy: a product may highlight a decision and give several choices, never dictate it. Everything shown
// or spoken in champ select and in game goes through these sections.
const SECTIONS = ["liveCoach", "simpleLive", "liveBuild", "liveTimers", "overlay", "lt", "liveView", "sel", "scout", "lobby", "winConditions", "simple", "bans", "buildArchetype", "aram", "teamMode", "runeAdvice", "bt", "inGameAdapt", "build.laneEdgeTheirs"];
// Buttons, headings, hints about using the app, the "Ban" tag, and names or descriptions of a team style ("how it usually wins: ...").
const NOT_ADVICE = /^(liveView|overlay)\.close$|^teamMode\.(styles\.|banTag$)|^simple\.(buyTitle|needRole|banEmpty|buyGenericNote|dmg\.mixedText|tour\.)/;

const texts = (o: unknown, at = ""): [string, string][] =>
  typeof o === "string" ? [[at, o]] : Object.entries(o as object).flatMap(([k, v]) => texts(v, at ? `${at}.${k}` : k));

describe.each([["es", es], ["en", en]] as const)("%s: nothing in champ select or in game gives an order", (lang, all) => {
  const live = texts(all).filter(([k]) => !NOT_ADVICE.test(k) && SECTIONS.some((s) => k === s || k.startsWith(s + ".")));
  it("covers the screens, the overlay and the voice", () => expect(live.length).toBeGreaterThan(300));
  it("states facts or offers options", () => {
    expect(live.filter(([, v]) => ORDERS[lang].test((v + ".").replace(OFFER[lang], "")))).toEqual([]);
  });
});

it("a real order would be caught", () => {
  for (const v of ["Prioriza NO morir sobre conseguir kills.", "HP al 10%: retírate o recall.", "Débil ahora. Juega seguro."]) expect(v).toMatch(ORDERS.es);
  for (const v of ["Prioritize NOT dying over getting kills.", "HP at 10%: retreat or recall.", "Weak right now. Play safe."]) expect(v).toMatch(ORDERS.en);
});

// Real answers of the AI to the old request (names of abilities as it wrote them), and the same ideas in English.
describe("what the AI answers before and during a game", () => {
  it.each([
    ["es", "**Niveles 1-3:** Urgot gana al principio; espera a que use su Q y responde con tu E."],
    ["es", "**A nivel 6:** tu definitiva te da salto, así puedes evadir el suyo; respeta su E."],
    ["es", "A nivel 6: tu definitiva rompe su escudo, así que guarda la R para cuando salte."],
    ["es", "Tu definitiva puede robar la suya, pero respeta su E."],
    ["es", "Peleas: mantén la distancia, usa tu Q y compra Malla de espinas."],
    ["es", "No lo enfrentes cuando su pasiva esté cargada. Debes jugar lejos."],
    ["en", "**Levels 1-3:** Urgot wins early; wait for his Q and answer with your E."],
    ["en", "**At 6:** you can dodge his jump, so save your ultimate."],
    ["en", "Teamfights: keep your distance, use your Q and buy Thornmail."],
    ["en", "You should stay back. Make sure his Q is down. Don't fight him at 6."],
  ] as const)("%s: drops «%s»", (lang, text) => expect(withoutOrders(text, lang)).toBe(""));

  it.each([
    ["es", "**Niveles 1-3:** Viego suele ganar: su Q y su W le curan. Cuando gasta la Q queda sin daño unos segundos."],
    ["es", "**Peleas:** puedes entrar por un lado o quedarte con tu tirador. Malla de espinas reduce su curación."],
    ["en", "**Levels 1-3:** Viego usually wins: his Q and W heal him. Once his Q is gone he has little damage for a few seconds."],
    ["en", "**Teamfights:** you can come in from the side or stay with your carry. Thornmail cuts his healing."],
  ] as const)("%s: keeps «%s»", (lang, text) => expect(withoutOrders(text, lang)).toBe(text));

  it("keeps the facts of a mixed answer, with their label", () =>
    expect(withoutOrders("**A nivel 6:** su definitiva le cura. Guarda la tuya.\n**Peleas:** retrocede.", "es")).toBe("**A nivel 6:** su definitiva le cura."));

  it.each([["es", es], ["en", en]] as const)("%s: hardly touches texts already known to be fine", (lang, all) => {
    const fine = texts(all).filter(([k, v]) => !NOT_ADVICE.test(k) && !/[{}]/.test(v) && v.length > 40 && SECTIONS.some((s) => k.startsWith(s + ".")));
    const lost = fine.filter(([, v]) => withoutOrders(v, lang) !== v);
    expect(fine.length).toBeGreaterThan(80);
    expect(lost.length / fine.length, lost.map(([, v]) => v).join("\n")).toBeLessThan(0.05);
  });
});

it("es: the reasons for the spells use their Spanish names", () =>
  expect(texts(es.build.spellReason).filter(([, v]) => /\b(Ignite|Smite|Heal|Exhaust|Flash|TP|Teleport)\b/.test(v))).toEqual([]));
