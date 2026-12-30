import type { ChampionDb, MetaTier } from "../types/champion";
import { fetchChampions, fetchLatestPatch } from "./dataDragon";
import { all, isFilled, isNum, isRecord, isText, listOf, shape } from "./answer";
import { buildMetaList } from "../data/metaTierList";
import { loadAggregatedCounters, loadAggregatedMeta } from "./aggregateRepo";
import { fetchOpggMetaAllRoles, fetchOpggMetaForRank, opggSavedListAt } from "./opggMeta";
import {
  fetchDpmMeta,
  type DpmTier,
  type DpmPlatform,
  type DpmTimeframe,
} from "./dpmTierlist";
import { CHAMPION_ROLES } from "../data/championRoles";
import { usePrefsStore } from "../state/prefsStore";
import { DATA_UPDATED_EVENT } from "../state/dataSyncStore";
import { trackFeature } from "./reports";
import { listGrade } from "./listGrade";

/** How long a load waits for the per-rank list before going on with the
 * general one. The server builds a rank it has not stored in 5-8 s; the app
 * must not open that much slower for it. */
export const RANK_LIST_WAIT_MS = 2500;

/**
 * The per-rank list if it arrives within RANK_LIST_WAIT_MS, else [] (the
 * general list is used). When a late one does arrive, the server has it
 * stored by then: announce new data once, so the app loads again, fast, with
 * the list for the rank.
 */
function rankListWithoutHoldingBoot(pending: Promise<MetaTier[]>): Promise<MetaTier[]> {
  let late = false;
  pending.then((rows) => {
    if (late && rows.length > 0 && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(DATA_UPDATED_EVENT));
    }
  });
  return Promise.race([
    pending,
    new Promise<MetaTier[]>((resolve) =>
      setTimeout(() => {
        late = true;
        resolve([]);
      }, RANK_LIST_WAIT_MS)
    ),
  ]);
}

// v16: add dpm.lol per-bracket tier list as a meta source. New "S+" tier
// added to the type union. Bump key so users with v15 cache pick up the new
// shape on first launch.
const STORAGE_KEY = "lol-draft-advisor:championDb:v16";
// Reduced from 12h to 1h. Op.gg data updates daily, so 12h was overkill and
// caused stale-cache headaches when worker logic changes.
const STALE_AFTER_MS = 1000 * 60 * 60 * 1;
// How long a better saved list is kept over a poorer new one. Same limit as
// the saved op.gg list (opggMeta.ts): the meta moves every patch.
const KEEP_BETTER_MS = 21 * 24 * 60 * 60 * 1000;

/** `waitForRankList`: the user just picked a rank and is watching "Actualizando…":
 * wait for that rank's list instead of showing the general one meanwhile. */
export async function loadChampionDb(
  force = false,
  { waitForRankList = false }: { waitForRankList?: boolean } = {}
): Promise<ChampionDb> {
  if (!force) {
    const cached = readCache();
    // A by-rank list that fell back to the general one is not kept for an
    // hour: the next load tries the rank again.
    const missedRank =
      cached?.metaSourceRequested === "dpm" &&
      cached.metaSourceUsed !== "dpm" &&
      cached.metaSourceUsed !== "opggRank";
    // Same for the saved op.gg list: try the live one again next load.
    // The built-in list is not kept either, nor one saved for another choice.
    if (
      cached &&
      !missedRank &&
      !cached.metaSavedAt &&
      cached.metaSourceUsed !== "static" &&
      isForChoice(cached, readMetaSourcePref()) &&
      Date.now() - cached.fetchedAt < STALE_AFTER_MS
    )
      return cached;
  }
  const patch = await fetchLatestPatch();
  const proPatch = `proplay-${patch}`;
  // Champions first so we can build the name→key map for op.gg
  const champions = await fetchChampions(patch);
  const nameToKey = new Map<string, string>();
  for (const c of Object.values(champions)) {
    nameToKey.set(c.id, c.key); // id is "Aatrox" (data dragon convention)
    nameToKey.set(c.name, c.key); // name is "Aatrox" (display)
    // op.gg sometimes uses different naming; alias common ones
    if (c.id === "MonkeyKing") nameToKey.set("Wukong", c.key);
    if (c.id === "Belveth") nameToKey.set("Bel'Veth", c.key);
    if (c.id === "Chogath") nameToKey.set("Cho'Gath", c.key);
    if (c.id === "Khazix") nameToKey.set("Kha'Zix", c.key);
    if (c.id === "KogMaw") nameToKey.set("Kog'Maw", c.key);
    if (c.id === "Velkoz") nameToKey.set("Vel'Koz", c.key);
    if (c.id === "RekSai") nameToKey.set("Rek'Sai", c.key);
    if (c.id === "DrMundo") nameToKey.set("Dr. Mundo", c.key);
    if (c.id === "JarvanIV") nameToKey.set("Jarvan IV", c.key);
    if (c.id === "MissFortune") nameToKey.set("Miss Fortune", c.key);
    if (c.id === "MasterYi") nameToKey.set("Master Yi", c.key);
    if (c.id === "AurelionSol") nameToKey.set("Aurelion Sol", c.key);
    if (c.id === "TahmKench") nameToKey.set("Tahm Kench", c.key);
    if (c.id === "TwistedFate") nameToKey.set("Twisted Fate", c.key);
    if (c.id === "XinZhao") nameToKey.set("Xin Zhao", c.key);
    if (c.id === "LeeSin") nameToKey.set("Lee Sin", c.key);
    if (c.id === "Leblanc") nameToKey.set("LeBlanc", c.key);
    if (c.id === "Kaisa") nameToKey.set("Kai'Sa", c.key);
    if (c.id === "KSante") nameToKey.set("K'Sante", c.key);
  }

  // Read user pref for source. Default opgg.
  const pref = readMetaSourcePref();
  const { source, dpmTier, dpmPlatform, dpmTimeframe } = pref;

  // dpm.lol is only fetched when actually selected — it's a bracket-specific
  // request that varies per (tier, platform, timeframe) so there's no point
  // pre-warming all sources every refresh.
  const dpmPromise: Promise<MetaTier[]> =
    source === "dpm"
      ? fetchDpmMeta(dpmTier, dpmPlatform, dpmTimeframe, nameToKey)
      : Promise.resolve([]);

  // The "by rank" source while dpm.lol is paused: op.gg's own numbers for the
  // chosen bracket. Same pref (dpmTier): both use the same bracket names.
  const opggRankPromise: Promise<MetaTier[]> =
    source !== "dpm"
      ? Promise.resolve([])
      : waitForRankList
        ? fetchOpggMetaForRank(dpmTier, nameToKey)
        : rankListWithoutHoldingBoot(fetchOpggMetaForRank(dpmTier, nameToKey));

  const [opggMeta, soloqMeta, proplayMeta, aggCounters, dpmMeta, opggRankMeta] =
    await Promise.all([
      fetchOpggMetaAllRoles(nameToKey, patch), // op.gg MCP — 170 champs with real games data
      loadAggregatedMeta(patch), // SoloQ Master+ (our own sync)
      loadAggregatedMeta(proPatch), // Pro play (our own sync)
      loadAggregatedCounters(patch),
      dpmPromise,
      opggRankPromise,
    ]);

  // op.gg is the default and most accurate source (live data, millions of
  // games). Only fall back to user-synced data if they explicitly chose it.
  // The full fallback matrix lives in resolveMeta (pure + unit-tested).
  const { meta, used: metaSourceUsed } = resolveMeta(
    source,
    { opgg: opggMeta, soloq: soloqMeta, proplay: proplayMeta, dpm: dpmMeta, opggRank: opggRankMeta },
    () => buildMetaList(champions)
  );

  // OFF-META FILTER: drop entries where the champion isn't legitimately
  // played in that role (Vayne TOP, Shaco SUPPORT, Yasuo ADC, etc.).
  // Authoritative source: CHAMPION_ROLES hand-curated map.
  // If a champion isn't in CHAMPION_ROLES at all (e.g. brand-new release),
  // we keep all their meta entries — fall back to data.
  const keyToDDId = new Map<string, string>();
  for (const c of Object.values(champions)) keyToDDId.set(c.key, c.id);

  // op.gg's per-lane lists are already lane-curated by op.gg's own data; the
  // hand map only guards our small self-synced samples. On op.gg it hid real
  // picks it had not caught up with (Cho'Gath jungle, S at Emerald+, 5 % pick;
  // Qiyana jungle, 8-14 % pick) and hid nothing else.
  const trustLaneLists = metaSourceUsed === "opgg" || metaSourceUsed === "opggRank";
  const roleFilteredMeta = meta.filter((m) => {
    if (trustLaneLists) return true;
    const ddId = keyToDDId.get(m.championKey);
    if (!ddId) return true; // unknown — keep
    const allowedRoles = CHAMPION_ROLES[ddId];
    if (!allowedRoles) return true; // not in our map — keep (new champ)
    return allowedRoles.includes(m.role);
  });

  // FASE 3: cross-reference with pro play data. If a champion is S-tier in
  // op.gg's plat+ aggregated data BUT pros never pick them (0 games in
  // LCK/LEC/LCS/LPL), they're a low-elo crutch — demote.
  //
  // Pro data is auto-synced in background via startAutoProSync. On first
  // run it may not be present yet; subsequent loads have it.
  const proKeys = new Set(proplayMeta.map((m) => `${m.championKey}|${m.role}`));
  const proGamesByChamp = new Map<string, number>();
  for (const p of proplayMeta) {
    proGamesByChamp.set(
      p.championKey,
      (proGamesByChamp.get(p.championKey) ?? 0) + (p.pickRate * 1000)
    );
  }

  // Pro-play demotion only applies to the plat+ aggregated sources where
  // low-elo crutches are the main failure mode. When the user explicitly
  // picked dpm.lol's Challenger/Master bracket, the data is already
  // high-elo-coherent and there's no reason to override it with pro presence
  // (some champs are SoloQ kings the pros never touch — Yi, Master Yi mid in
  // Challenger KR — and that's fine).
  const skipProDemotion = source === "dpm";
  const filteredMeta = roleFilteredMeta.map((m) => {
    // Only adjust S-tier picks; S+/A/B/C/D stay as-is. S+ is dpm-only and is
    // already a strong signal we don't want to fight.
    if (m.tier !== "S") return m;
    if (skipProDemotion) return m;
    const hasProPresence = proKeys.has(`${m.championKey}|${m.role}`);
    // If we have pro data AND this champ has 0 presence → demote to A
    if (proplayMeta.length > 0 && !hasProPresence) {
      return { ...m, tier: "A" as const };
    }
    return m;
  });

  // eslint-disable-next-line no-console
  console.log(
    `[meta] ${meta.length} total → ${roleFilteredMeta.length} after off-meta filter` +
      (proplayMeta.length > 0
        ? ` → cross-referenced with ${proplayMeta.length} pro entries (${proGamesByChamp.size} unique champs in pro)`
        : " (no pro data yet — will refine after auto-sync)")
  );

  trackFeature(`meta-${metaSourceUsed}`);
  const counters = aggCounters;
  const db: ChampionDb = {
    patch,
    champions,
    counters,
    meta: filteredMeta,
    metaSourceRequested: source,
    metaSourceUsed,
    metaFilters:
      source === "dpm" ? { tier: dpmTier, platform: dpmPlatform, timeframe: dpmTimeframe } : undefined,
    metaSavedAt: metaSourceUsed === "opgg" ? (opggSavedListAt() ?? undefined) : undefined,
    metaSourceCounts: {
      opgg: opggMeta.length,
      proplay: proplayMeta.length,
      soloq: soloqMeta.length,
      dpm: dpmMeta.length,
    },
    fetchedAt: Date.now(),
  };
  // A source that is down leaves a poorer list. It must not replace a better
  // saved one: that one would be gone the next time the app opens.
  const saved = readCache();
  if (!saved || Date.now() - saved.fetchedAt > KEEP_BETTER_MS || listGrade(db) >= listGrade(saved)) {
    writeCache(db);
    return db;
  }
  const usable = isForChoice(saved, pref) && saved.patch === patch;
  // op.gg answered, only the chosen list is missing: show today's general one.
  if (opggMeta.length > 0 && opggSavedListAt() === null) {
    if (!usable) writeCache(db);
    return db;
  }
  if (!usable) return db;
  return {
    ...db,
    meta: saved.meta,
    metaSourceUsed: saved.metaSourceUsed,
    metaSavedAt: saved.metaSavedAt ?? saved.fetchedAt,
  };
}

/** Was this db loaded for the source (and rank, region, period) now chosen?
 * Caches from before `metaFilters` always matched the choice of the moment. */
function isForChoice(db: ChampionDb, pref: MetaSourcePref): boolean {
  if (db.metaSourceRequested && db.metaSourceRequested !== pref.source) return false;
  const f = db.metaFilters;
  return (
    !f || (f.tier === pref.dpmTier && f.platform === pref.dpmPlatform && f.timeframe === pref.dpmTimeframe)
  );
}

/**
 * Blend pro-play winrate + SoloQ Master winrate. Pro-play has small sample
 * but high signal; SoloQ has volume. Weighted average favors pro for picks
 * with >5 pro games, otherwise leans SoloQ.
 */
function blendMetaSources(pro: MetaTier[], soloq: MetaTier[]): MetaTier[] {
  const map = new Map<string, MetaTier>();
  for (const s of soloq) map.set(`${s.championKey}|${s.role}`, { ...s });
  for (const p of pro) {
    const k = `${p.championKey}|${p.role}`;
    const existing = map.get(k);
    if (!existing) {
      map.set(k, { ...p });
      continue;
    }
    // Weight the pro winrate by its pro PICK RATE — MetaTier carries no raw
    // game count, so pick rate is our proxy for "how much pro signal exists".
    // 0.4 floor + pickRate*5, capped at 0.75 so SoloQ volume always keeps a say.
    const proPickRate = p.pickRate ?? 0;
    const proWeight = Math.min(0.75, 0.4 + proPickRate * 5);
    const blended: MetaTier = {
      championKey: p.championKey,
      role: p.role,
      tier: p.tier, // pro-play tier label takes priority
      winRate: p.winRate * proWeight + existing.winRate * (1 - proWeight),
      pickRate: Math.max(p.pickRate, existing.pickRate),
      banRate: Math.max(p.banRate, existing.banRate),
    };
    map.set(k, blended);
  }
  return Array.from(map.values());
}

export interface MetaSourceArrays {
  opgg: MetaTier[];
  soloq: MetaTier[];
  proplay: MetaTier[];
  dpm: MetaTier[];
  /** op.gg for the chosen rank bracket; only fetched for the "dpm" source. */
  opggRank: MetaTier[];
}

/**
 * Decide which meta source to actually use from the user's preferred source
 * and what each fetch returned. Pure + exported so the full fallback matrix is
 * unit-tested: preferred source → (if empty) op.gg → pro → soloq → static.
 * This chain is the data-moat resilience for when op.gg / dpm.lol break or a
 * source the user picked was never synced.
 */
export function resolveMeta(
  source: NonNullable<ChampionDb["metaSourceRequested"]>,
  s: MetaSourceArrays,
  staticFallback: () => MetaTier[]
): { meta: MetaTier[]; used: NonNullable<ChampionDb["metaSourceUsed"]> } {
  if (source === "dpm" && s.dpm.length > 0) return { meta: s.dpm, used: "dpm" };
  if (source === "dpm" && s.opggRank.length > 0) return { meta: s.opggRank, used: "opggRank" };
  if (source === "opgg" && s.opgg.length > 0) return { meta: s.opgg, used: "opgg" };
  if (source === "proplay" && s.proplay.length > 0) return { meta: s.proplay, used: "proplay" };
  if (source === "soloq" && s.soloq.length > 0) return { meta: s.soloq, used: "soloq" };
  if (source === "blend" && (s.proplay.length > 0 || s.soloq.length > 0))
    return { meta: blendMetaSources(s.proplay, s.soloq), used: "blend" };
  // Preferred source empty → fall back to whatever DID return data, op.gg first
  // (the most accurate general source), then our own synced data, then static.
  if (s.opgg.length > 0) return { meta: s.opgg, used: "opgg" };
  if (s.proplay.length > 0) return { meta: s.proplay, used: "proplay" };
  if (s.soloq.length > 0) return { meta: s.soloq, used: "soloq" };
  return { meta: staticFallback(), used: "static" };
}

interface MetaSourcePref {
  source: "opgg" | "proplay" | "soloq" | "blend" | "dpm";
  dpmTier: DpmTier;
  dpmPlatform: DpmPlatform;
  dpmTimeframe: DpmTimeframe;
}

// Read prefs from the zustand store FIRST (works in Tauri, where prefs live
// in SQLite via tauri-plugin-sql), then fall back to localStorage for
// browser/dev mode AND for the very first load before the store has
// hydrated. The early-bootstrap case is why we keep both paths instead of
// only the store — if loadChampionDb runs before usePrefsStore.load()
// completes, the store still contains DEFAULT_PREFS and our selector
// changes would be invisible to the very next refresh.
function readMetaSourcePref(): MetaSourcePref {
  const defaults: MetaSourcePref = {
    source: "opgg",
    dpmTier: "emerald_plus",
    dpmPlatform: "euw1",
    dpmTimeframe: "7days",
  };

  const state = usePrefsStore.getState();
  if (state.loaded) {
    return {
      source: state.prefs.metaSource,
      dpmTier: state.prefs.dpmTier,
      dpmPlatform: state.prefs.dpmPlatform,
      dpmTimeframe: state.prefs.dpmTimeframe,
    };
  }

  try {
    const raw = localStorage.getItem("lol-draft-prefs");
    if (!raw) return defaults;
    const j = JSON.parse(raw);
    return {
      source: j.metaSource ?? defaults.source,
      dpmTier: j.dpmTier ?? defaults.dpmTier,
      dpmPlatform: j.dpmPlatform ?? defaults.dpmPlatform,
      dpmTimeframe: j.dpmTimeframe ?? defaults.dpmTimeframe,
    };
  } catch {
    return defaults;
  }
}

/** A damaged copy counts as none: the data is downloaded again. */
const isChampionDb = shape({
  patch: isFilled,
  champions: (c) => isRecord(c) && listOf(shape({ ...all(isText, "id", "key", "name"), ...all(Array.isArray, "tags", "roles") }), 1)(Object.values(c)),
  meta: listOf(shape({ championKey: isText, role: isText, tier: isText, winRate: isNum })),
  counters: listOf(isRecord),
  fetchedAt: isNum,
});

function readCache(): ChampionDb | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const db: unknown = raw ? JSON.parse(raw) : null;
    return isChampionDb(db) ? (db as ChampionDb) : null;
  } catch {
    return null;
  }
}

/**
 * Public escape hatch: return whatever cached ChampionDb we have, ignoring
 * the freshness check. App.tsx uses this when `loadChampionDb()` fails
 * (CF Worker down, DDragon unreachable, offline) so the user can still
 * use the app with last-known data instead of being stuck on an error
 * screen. The age-warning UI compares cached.fetchedAt vs now to inform
 * the user "data is N hours old".
 */
export function readChampionDbCacheUnsafe(): ChampionDb | null {
  return readCache();
}

function writeCache(db: ChampionDb) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    // ignore quota errors; we'll refetch next launch
  }
}
