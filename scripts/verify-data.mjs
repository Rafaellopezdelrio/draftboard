// Data-layer health check. Probes the live Cloudflare Worker end-to-end and
// asserts the scraped data the app depends on actually flows — counter
// matchups (+ the inversion spread that reorders suggestions), the
// Wukong/monkeyking slug fix, champion builds, and the meta tier list.
//
// Run it after `wrangler deploy` to confirm the data layer works WITHOUT
// launching a game (the gap that used to need a live match to validate).
//
// Usage:
//   node scripts/verify-data.mjs
//   node scripts/verify-data.mjs https://my-worker.workers.dev
//   WORKER_BASE_URL=... node scripts/verify-data.mjs
//
// Exit 0 = all green. Exit 1 = a data source is broken (CI-friendly).

const BASE = (
  process.argv[2] ||
  process.env.WORKER_BASE_URL ||
  "https://draftboard-riot-proxy.rafael-lopez-serrano-99.workers.dev"
).replace(/\/$/, "");

import { readFileSync } from "node:fs";

const TIMEOUT_MS = 20000;
let failures = 0;

const pass = (name, detail = "") =>
  console.log(`  ✓ ${name}${detail ? " — " + detail : ""}`);
const fail = (name, detail = "") => {
  console.error(`  ✗ ${name}${detail ? " — " + detail : ""}`);
  failures++;
};

async function getJson(path) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(BASE + path, {
      headers: { Accept: "application/json" },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

async function checkHealth() {
  try {
    const j = await getJson("/health");
    if (j.ok) pass("health", `worker version ${j.version ?? "(none)"}`);
    else fail("health", "ok=false");
  } catch (e) {
    fail("health", e.message);
  }
}

async function checkCounters() {
  // Enemy Lee Sin jungle -> invert each matchup to "my candidate vs Lee Sin".
  // A healthy scrape returns ~50 matchups with a wide WR spread; that spread
  // is the signal that actually reorders the engine's suggestions.
  try {
    const j = await getJson("/opgg/matchups?champion=leesin&role=jungle");
    const m = j.matchups ?? [];
    if (m.length === 0) return fail("counters (leesin/jungle)", "0 matchups");
    const inv = m.map((x) => 100 - x.winRate).sort((a, b) => b - a);
    const spread = inv[0] - inv[inv.length - 1];
    if (spread >= 8)
      pass("counters (leesin/jungle)", `${m.length} matchups, spread ${spread.toFixed(1)}pp`);
    else fail("counters (leesin/jungle)", `spread only ${spread.toFixed(1)}pp (weak signal)`);
  } catch (e) {
    fail("counters (leesin/jungle)", e.message);
  }
}

async function checkWukongSlug() {
  // Regression guard: ddIdToOpggKey must map Wukong -> "monkeyking" (op.gg's
  // internal id), not "wukong" (which 404s). The inverted mapping silently
  // zeroed every Wukong matchup.
  try {
    const j = await getJson("/opgg/matchups?champion=monkeyking&role=jungle");
    const n = (j.matchups ?? []).length;
    if (n > 0) pass("wukong slug (monkeyking)", `${n} matchups`);
    else fail("wukong slug (monkeyking)", "0 matchups — slug regressed?");
  } catch (e) {
    fail("wukong slug (monkeyking)", e.message);
  }
}

// One champion per lane, and every part of the build the app shows. op.gg
// changes its answer format without notice and our readers then return
// nothing instead of failing: spells (field order, 2026-11) and the skill
// order (string → list, 2026-11) both went blank for weeks unnoticed while
// this only counted core items.
const BUILD_PROBES = [
  ["aatrox", "TOP"],
  ["leesin", "JUNGLE"],
  ["ahri", "MID"],
  ["jinx", "ADC"],
  ["thresh", "SUPPORT"],
];
const ITEM_LISTS = ["coreItems", "boots", "starterItems", "lastItems", "fourthItems", "fifthItems", "sixthItems"];

function buildProblems(j) {
  const bad = [];
  if (!(j.coreItems ?? []).length) bad.push("no core items");
  for (const list of ITEM_LISTS)
    for (const e of j[list] ?? [])
      if (!(e.ids ?? []).length || e.ids.some((id) => !(id >= 1000))) bad.push(`${list}: non-item id ${JSON.stringify(e.ids)}`);
  const spells = j.summonerSpells ?? [];
  if (!spells.length) bad.push("no summoner spells");
  else if (spells.some((s) => (s.ids ?? []).length !== 2 || s.ids.some((id) => !(id > 0)))) bad.push("bad spell pair");
  const skills = j.skills ?? [];
  if (!skills.length) bad.push("no skill order");
  else if (!/^[QWER]{10,}$/.test(skills[0].order ?? "")) bad.push(`odd skill order "${skills[0].order}"`);
  const runes = j.runes ?? [];
  if (!runes.length) bad.push("no runes");
  else if ((runes[0].primaryRunes ?? []).length !== 4) bad.push("primary rune page not 4 runes");
  return [...new Set(bad)];
}

async function checkBuilds() {
  for (const [champ, role] of BUILD_PROBES) {
    const name = `build (${champ}/${role.toLowerCase()})`;
    try {
      const bad = buildProblems(await getJson(`/opgg/build?champion=${champ}&role=${role}`));
      if (bad.length) fail(name, bad.join("; "));
      else pass(name, "items, spells, skills, runes");
    } catch (e) {
      fail(name, e.message);
    }
  }
}

const LANES = ["top", "jungle", "mid", "adc", "support"];

function tierListProblems(j) {
  const bad = [];
  for (const lane of LANES) {
    const rows = j[lane] ?? [];
    if (rows.length < 15) {
      bad.push(`${lane}: only ${rows.length} champs`);
      continue;
    }
    if (rows.some((r) => !r.name || !(r.winRate >= 0.4 && r.winRate <= 0.6))) bad.push(`${lane}: win rate out of 40-60 %`);
    if (rows.some((r) => !(r.pickRate >= 0 && r.pickRate <= 1))) bad.push(`${lane}: pick rate out of range`);
    const s = rows.filter((r) => r.tier === "S" || r.tier === "S+");
    if (!s.length) bad.push(`${lane}: no S`);
    if (s.some((r) => r.winRate < 0.51)) bad.push(`${lane}: an S under 51 %`);
  }
  return bad;
}

async function checkMeta() {
  try {
    const bad = tierListProblems(await getJson("/opgg/tierlist"));
    if (bad.length) fail("meta tierlist", bad.join("; "));
    else pass("meta tierlist", "5 lanes, rates sane, every S wins 51 %+");
  } catch (e) {
    fail("meta tierlist", e.message);
  }
}

// The per-rank list reads another op.gg answer (lane summary per champion).
async function checkRankMeta() {
  try {
    const rows = (await getJson("/opgg/tierlist-rank?tier=gold&lane=mid")).champions ?? [];
    if (rows.length < 15) fail("rank tierlist (gold/mid)", `only ${rows.length} champs`);
    else if (rows.some((r) => !(r.games > 0) || !(r.winRate >= 0.4 && r.winRate <= 0.6)))
      fail("rank tierlist (gold/mid)", "games or win rate missing");
    else pass("rank tierlist (gold/mid)", `${rows.length} champs`);
  } catch (e) {
    fail("rank tierlist (gold/mid)", e.message);
  }
}

// The Riot + Groq keys live as worker secrets. Dev keys expire after 24h and
// any key can be revoked — probe both so an expiry fails this check (and
// notifies the owner) instead of silently breaking scout / match history / AI.
// The worker only lets through the Riot paths the app uses (status and the
// model list were closed off, so the old probes failed for the wrong reason).
async function checkRiotKey() {
  try {
    const j = await getJson("/api/euw1/lol/league/v4/challengerleagues/by-queue/RANKED_SOLO_5x5");
    if ((j.entries ?? []).length > 0) pass("riot key", `${j.entries.length} challenger entries`);
    else fail("riot key", "unexpected payload");
  } catch (e) {
    fail("riot key", e.message);
  }
}

// The worker only accepts a chat completion: send the smallest one with the
// app's first model (GROQ_MODELS[0] in src/services/aiProvider.ts). Groq
// retires models without notice (llama-3.3-70b-versatile, 2026-10).
async function checkGroqKey() {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(BASE + "/groq/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openai/gpt-oss-120b", messages: [{ role: "user", content: "ok" }], max_tokens: 8 }),
      signal: ctrl.signal,
    });
    if (res.ok) pass("groq key", "openai/gpt-oss-120b answers");
    else fail("groq key", `HTTP ${res.status}`);
  } catch (e) {
    fail("groq key", e.message);
  } finally {
    clearTimeout(t);
  }
}

// Hand-written data in src/data does not renew itself. Riot's Data Dragon
// says when it went stale: a tagged item removed from Summoner's Rift, or a
// new champion missing from the role / archetype maps.
async function checkHandData() {
  const read = (f) => readFileSync(new URL(`../src/data/${f}.ts`, import.meta.url), "utf8");
  try {
    const dd = "https://ddragon.leagueoflegends.com";
    const [version] = await (await fetch(`${dd}/api/versions.json`)).json();
    const [champs, items] = await Promise.all(
      ["champion", "item"].map(async (f) => (await (await fetch(`${dd}/cdn/${version}/data/en_US/${f}.json`)).json()).data)
    );
    const bad = [];
    const tagged = [...read("itemTags").matchAll(/^\s*(\d{4,6}): \{/gm)].map((m) => m[1]);
    const gone = tagged.filter((id) => !items[id]?.maps?.["11"] || items[id].gold?.purchasable === false);
    if (gone.length) bad.push(`itemTags: not on the Rift any more ${gone.join(", ")}`);
    for (const f of ["championRoles", "championArchetypes"]) {
      const keys = new Set([...read(f).matchAll(/^\s+([A-Za-z]+): \[/gm)].map((m) => m[1]));
      const missing = Object.keys(champs).filter((id) => !keys.has(id));
      if (missing.length) bad.push(`${f}: missing ${missing.join(", ")}`);
    }
    const spikes = new Set([...read("powerSpikes").matchAll(/^\s+(\w+): \{ level1to3/gm)].map((m) => m[1]));
    const noSpikes = Object.keys(champs).filter((id) => !spikes.has(id));
    if (noSpikes.length) bad.push(`powerSpikes: missing ${noSpikes.join(", ")}`);
    if (bad.length) fail(`hand data (Data Dragon ${version})`, bad.join("; "));
    else pass(`hand data (Data Dragon ${version})`, `${tagged.length} items, ${Object.keys(champs).length} champions`);
  } catch (e) {
    fail("hand data", e.message);
  }
}

console.log(`Draftboard data-layer check -> ${BASE}\n`);
await checkHealth();
await checkCounters();
await checkWukongSlug();
await checkBuilds();
await checkMeta();
await checkRankMeta();
await checkRiotKey();
await checkGroqKey();
await checkHandData();

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll data sources healthy.");
