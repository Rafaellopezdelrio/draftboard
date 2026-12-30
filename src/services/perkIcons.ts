// CommunityDragon perks.json loader. The simple URL pattern
// `/plugins/rcp-be-lol-game-data/global/default/v1/perks/{id}.png`
// doesn't actually exist — perk PNGs are served from per-perk paths
// like `/perk-images/Styles/Precision/Conqueror/Conqueror.png`.
//
// We load the full perks manifest ONCE per session (~50KB JSON) and
// derive icon URLs from each entry's `iconPath` field. Map is cached
// in-module so subsequent lookups are O(1). Manifest is patch-stable
// (perks don't move paths mid-season) so we never need to invalidate.
//
// Fallback URL is the generic runes-style icon — when a perk ID isn't
// in the manifest (rare; usually a typo or removed perk), the user
// sees a generic rune symbol instead of a broken image.

const PERKS_JSON_URL =
  "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/perks.json";

const FALLBACK_URL =
  "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/perk-images/styles/runesicon.png";

interface CDragonPerk {
  id: number;
  iconPath: string; // e.g. "/lol-game-data/assets/v1/perk-images/Styles/Precision/Conqueror/Conqueror.png"
  shortDesc?: string;
  longDesc?: string;
  name?: string;
}

import { i18n } from "../i18n";

let cache: Record<number, string> | null = null;
/** Rune names per CommunityDragon locale ("default" = English). */
const names = new Map<string, Record<number, string>>();
const namesLoading = new Set<string>();
let loadPromise: Promise<void> | null = null;
const subscribers = new Set<() => void>();

function rawIconPathToUrl(iconPath: string): string {
  // CDragon convention: drop the `/lol-game-data/assets` prefix and
  // lowercase the rest so it matches their served file structure.
  const stripped = iconPath.toLowerCase().replace(/^\/lol-game-data\/assets/, "");
  return `https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default${stripped}`;
}

function notifyLoaded(): void {
  for (const cb of subscribers) {
    try {
      cb();
    } catch {
      /* never let a single subscriber crash the others */
    }
  }
}

async function loadPerks(): Promise<void> {
  if (cache) return;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const res = await fetch(PERKS_JSON_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const list = (await res.json()) as CDragonPerk[];
      const map: Record<number, string> = {};
      for (const p of list) {
        if (typeof p.id === "number" && typeof p.iconPath === "string") {
          map[p.id] = rawIconPathToUrl(p.iconPath);
        }
      }
      cache = map;
      if (!names.has("default")) names.set("default", namesOf(list));
      notifyLoaded();
    } catch {
      // Network down or CDragon offline — leave cache null (fallback URL
      // meanwhile) and try again soon: one hiccup at startup used to leave
      // every rune icon broken for the whole session. Don't throw to caller;
      // that would make every RuneIcon render error.
      loadPromise = null;
      if (retries < MAX_RETRIES) {
        retries++;
        setTimeout(() => void loadPerks(), RETRY_MS);
      }
    }
  })();
  return loadPromise;
}

const MAX_RETRIES = 5;
const RETRY_MS = 15_000;
let retries = 0;

// The load starts with the first subscriber (a rune on screen), not on module
// import: the module loads at startup, before the legal notice is accepted.
let started = false;

/**
 * Return the URL for a perk icon by ID. Returns a fallback rune icon
 * when the manifest hasn't loaded yet OR the ID is unknown — caller
 * doesn't need to handle null. Call `subscribeToPerkIcons` to re-render
 * when the manifest finishes loading.
 */
export function getPerkIconUrl(id: number): string {
  if (cache && cache[id]) return cache[id];
  return FALLBACK_URL;
}

function namesOf(list: CDragonPerk[]): Record<number, string> {
  const out: Record<number, string> = {};
  for (const p of list) if (typeof p.id === "number" && p.name) out[p.id] = p.name;
  return out;
}

/** CommunityDragon folder for the UI language (Spanish or English). */
function cdragonLocale(lang: string | undefined = i18n.language): string {
  return lang?.startsWith("es") ? "es_es" : "default";
}

async function loadNames(locale: string): Promise<void> {
  try {
    const res = await fetch(PERKS_JSON_URL.replace("/global/default/", `/global/${locale}/`));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    names.set(locale, namesOf((await res.json()) as CDragonPerk[]));
    notifyLoaded();
  } catch {
    namesLoading.delete(locale); // ask again on the next render
  }
}

/**
 * Rune name in the UI language (Riot's own: "Conquistador" in Spanish),
 * or null until that language's list has loaded; then subscribers fire.
 */
export function getPerkName(id: number): string | null {
  const locale = cdragonLocale();
  const list = names.get(locale);
  if (list) return list[id] ?? null;
  if (!namesLoading.has(locale)) {
    namesLoading.add(locale);
    void loadNames(locale);
  }
  return null;
}

/**
 * Register a callback to fire when perks.json (icons) or a language's rune
 * names finish loading. Used by RuneIcon to re-render so the fallback icon
 * and op.gg's English name are replaced as soon as the data is there.
 */
export function subscribeToPerkIcons(cb: () => void): () => void {
  if (cache) cb();
  subscribers.add(cb);
  if (!started) {
    started = true;
    void loadPerks();
  }
  return () => subscribers.delete(cb);
}
