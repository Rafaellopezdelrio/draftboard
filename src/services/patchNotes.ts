// Patch notes service — fetches Riot's official patch notes feed via our
// CF Worker proxy (primary), with Leaguepedia as fallback.
//
// Worker endpoint `/riot/patch-notes?patch=X.Y` scrapes the official page
// and returns structured changes. Leaguepedia (`lol.fandom.com/api.php`)
// is a backup when Riot's page format changes; its data is sparser but
// at least exposes patch metadata.

import { httpFetch } from "./httpClient";
import { getRiotProxyUrl } from "./riotApi";
import { withRetry, RateLimitError, throwIfRateLimited } from "./retry";
import { trackFetch } from "./breadcrumbs";
import { BadAnswerError, isNum, isText, listOf, oneOf, readJson, shape, withoutAddress } from "./answer";

export interface PatchChange {
  championId: string; // Data Dragon id (e.g. "LeeSin")
  type: "buff" | "nerf" | "rework" | "adjust";
  details: string[]; // human-readable bullets
}

export interface PatchSummary {
  patch: string; // "16.10"
  url?: string;
  changes: PatchChange[];
  fetchedAt: number;
  /** Our server couldn't be asked: no changes here doesn't mean there are none. */
  unread?: boolean;
}

// v2: drop summaries cached from the broken pre-26.21 worker parser.
const STORAGE_KEY = "lol-draft-advisor:patch-notes:v2";
/** Older than this, a summary is one kept from before (its `fetchedAt` says when). */
export const PATCH_NOTES_FRESH_MS = 24 * 60 * 60 * 1000;

const isChanges = listOf(shape({ championId: isText, type: oneOf("buff", "nerf", "rework", "adjust"), details: listOf(isText) }));
const isNotes = shape({ patch: isText, changes: isChanges });
const isKeptNotes = shape({ patch: isText, changes: isChanges, fetchedAt: isNum });

/**
 * Returns the latest patch summary, fetching from CDragon if cache is stale.
 * CommunityDragon mirrors patch metadata in a stable JSON format.
 */
export async function getLatestPatchSummary(
  patch: string
): Promise<PatchSummary | null> {
  // DDragon hands us the "X.Y.Z" build version; the worker (and Leaguepedia)
  // use "X.Y". Normalise once so the cache check and both fetchers agree.
  const key = patch.split(".").slice(0, 2).join(".");
  // Cache for 24h; an older copy of the same patch stays in case nothing answers.
  let kept: PatchSummary | null = null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const cached = JSON.parse(raw) as PatchSummary;
      if (isKeptNotes(cached) && cached.patch === key) {
        if (Date.now() - cached.fetchedAt < PATCH_NOTES_FRESH_MS) return cached;
        kept = cached;
      }
    }
  } catch {
    // ignore
  }

  // Primary: our worker scrapes Riot's official patch notes page.
  let summary = await fetchFromRiotProxy(key);
  const unread = summary?.unread;
  // Fallback: Leaguepedia Cargo. Works for older patches but rarely has
  // the same level of structured detail as Riot's own page.
  if (!summary || summary.changes.length === 0) {
    summary = await fetchFromLeaguepedia(key);
  }
  if (summary.changes.length === 0 && kept) return kept;
  if (summary.changes.length === 0 && unread) return { ...summary, unread };
  // Don't cache an empty summary: it usually means "worker down" or "notes not
  // published yet", and caching it would hide the real notes for 24h.
  if (summary.changes.length > 0) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...summary, patch: key }));
    } catch {
      // ignore quota
    }
  }
  return summary;
}

/**
 * Primary source: our CF worker (which scrapes Riot's official patch
 * notes page). Returns null when it has no notes for the patch, and an
 * `unread` summary when it couldn't be asked; Leaguepedia is tried in both.
 */
async function fetchFromRiotProxy(patch: string): Promise<PatchSummary | null> {
  const proxyUrl = getRiotProxyUrl();
  if (!proxyUrl) return null;
  // Normalise DDragon's "X.Y.Z" build version to the "X.Y" form Riot
  // uses on their patch notes URL. Worker also accepts X.Y.Z now but
  // we strip client-side too so the cache key is consistent.
  const normalised = patch.split(".").slice(0, 2).join(".");
  const url = `${proxyUrl}/riot/patch-notes?patch=${encodeURIComponent(normalised)}`;
  try {
    // Worker scrapes Riot's patch notes page — transient 5xx from cold
    // starts / origin restarts are common. Retry 3x; 4xx (patch not
    // indexed yet) doesn't retry since waiting won't fix it.
    const data = await withRetry(
      async () => {
        const res = await httpFetch(url, { headers: { Accept: "application/json" } });
        throwIfRateLimited(res);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await readJson(res);
        if (!isNotes(body)) throw new BadAnswerError();
        trackFetch(url, "ok");
        return body as {
          patch: string;
          url?: string;
          changes: Array<{
            championName: string;
            championId: string;
            type: PatchChange["type"];
            details: string[];
          }>;
        };
      },
      {
        attempts: 3,
        baseDelayMs: 500,
        // Allow 429 retries via RateLimitError + Retry-After. Other 4xx
        // are non-retriable (patch index missing, won't be there next try).
        shouldRetry: (err, attempt) => {
          if (err instanceof RateLimitError) return true;
          if (err instanceof BadAnswerError) return attempt < 2;
          return !String((err as Error)?.message ?? "").match(/HTTP 4\d\d/);
        },
        onRetry: (e, n) =>
          trackFetch(url, "fail", `attempt ${n}: ${withoutAddress(e).slice(0, 80)}`),
      }
    );
    return {
      patch: data.patch,
      url: data.url,
      changes: data.changes.map((c) => ({
        championId: c.championId,
        type: c.type,
        details: c.details,
      })),
      fetchedAt: Date.now(),
    };
  } catch (e) {
    if (String((e as Error)?.message ?? "").includes("HTTP 404")) return null;
    return { patch, changes: [], fetchedAt: Date.now(), unread: true };
  }
}

async function fetchFromLeaguepedia(patch: string): Promise<PatchSummary> {
  // Leaguepedia stores per-champion patch data in "ChampionStats" / "Patches"
  // tables but the schema is dense. For now we fetch the patch row to verify
  // it exists, and rely on user-submitted summaries via curated DB.
  try {
    const params = new URLSearchParams({
      action: "cargoquery",
      tables: "Patches",
      fields: "Version,ReleaseDate,Notes",
      where: `Version = "${patch}"`,
      limit: "1",
      format: "json",
    });
    const url = `https://lol.fandom.com/api.php?${params.toString()}`;
    const res = await httpFetch(url, {
      headers: { "User-Agent": "LolDraftAdvisor/0.1" },
    });
    if (res.ok) {
      const json = (await res.json()) as {
        cargoquery?: Array<{ title: { Notes?: string; Version?: string } }>;
      };
      const row = json.cargoquery?.[0]?.title;
      if (row) {
        return {
          patch,
          changes: parseChampionsFromNotes(row.Notes ?? ""),
          fetchedAt: Date.now(),
        };
      }
    }
  } catch {
    // ignore network issues
  }
  return { patch, changes: [], fetchedAt: Date.now() };
}

// Heuristic parser: extract "Champion: ..." lines from raw patch notes blob
function parseChampionsFromNotes(notes: string): PatchChange[] {
  if (!notes) return [];
  const out: PatchChange[] = [];
  const lines = notes.split(/\n+/);
  let current: PatchChange | null = null;
  for (const line of lines) {
    const trimmed = line.trim();
    // Champion header looks like "Lee Sin (Buff)" or "Aatrox: Adjusted"
    const headerMatch = trimmed.match(
      /^([A-Z][A-Za-z' ]+?)\s*[:(]\s*(buff|nerf|rework|adjust)/i
    );
    if (headerMatch) {
      if (current) out.push(current);
      const name = headerMatch[1].trim();
      const type = headerMatch[2].toLowerCase() as PatchChange["type"];
      current = { championId: name.replace(/\s+/g, ""), type, details: [] };
      continue;
    }
    if (current && trimmed.startsWith("-")) {
      current.details.push(trimmed.replace(/^-\s*/, ""));
    }
  }
  if (current) out.push(current);
  return out;
}
