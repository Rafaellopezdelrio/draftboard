// LP over time. Riot has no LP-history endpoint, so the app keeps its own:
// a point each time the rank read differs from the last one stored, per
// account and queue, in local storage (the newest MAX points).

export type LpQueue = "solo" | "flex";

/** Games of a season as Riot counts them. */
interface Counts {
  wins?: number;
  losses?: number;
}

export interface LpPoint {
  /** Queue-specific LCU ID. Older points and Riot league entries lack it. */
  seasonId?: number;
  /** Latest repeat at the Solo/Duo floor, not another change on the chart. */
  zeroConfirmedAt?: number;
  /** Season wins and losses at the first read. Older points lack them. */
  wins?: number;
  losses?: number;
  /** Highest counts read later with this same rank and season: games that left the LP as it was. */
  seen?: Counts & { t: number };
  /** The same, from reads that didn't say their season. */
  seenBare?: Counts & { t: number };
  /** When it was read (ms). */
  t: number;
  tier: string;
  division: string;
  lp: number;
}

const MAX = 300;
/** A read with fewer games than one this recent is an old answer, not a new season. */
const STALE_MS = 15 * 60_000;
/** Fewer than any ranked game takes, with its queue and champion select. */
const GAME_MS = 10 * 60_000;
/** How long a season that looks older has to go on, with games played, before it is believed. */
const OLDER_MS = 24 * 60 * 60_000;
/** With more games than these, a season that has just started would show it in the ones before. */
const FRESH_GAMES = 10;
const key = (account: string, queue: LpQueue) => `draftboard:lp-history:${queue}:${account}`;
/** The read that contradicts the last point, waiting for another one to back it. */
const heldKey = (account: string, queue: LpQueue) => `draftboard:lp-held:${queue}:${account}`;
const TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"];
const DIVISION: Record<string, number> = { IV: 0, III: 1, II: 2, I: 3 };
const APEX = TIERS.indexOf("MASTER");

/** Place on one LP scale: each division is 100 LP; Master and above share one ladder. */
export function ladderValue(p: Pick<LpPoint, "tier" | "division" | "lp">): number {
  const i = TIERS.indexOf(p.tier.toUpperCase());
  if (i < 0) return 0;
  if (i >= APEX) return APEX * 400 + p.lp;
  return i * 400 + (DIVISION[p.division] ?? 0) * 100 + p.lp;
}

/** The reads that can be trusted, in the order they were taken. */
export function loadLpHistory(account: string, queue: LpQueue): LpPoint[] {
  return settled(stored(account, queue));
}

/** A read without season after one that has it could be an old answer, however well its numbers fit: it waits,
 *  stored, until a read with season gives that same rank and games. One from before the first season is wrong if that one
 *  has the same games and another rank. */
function settled(points: LpPoint[]): LpPoint[] {
  const first = points.findIndex((p) => p.seasonId);
  if (first < 0) return points;
  const start = points[first];
  const wrong = (p: LpPoint) => p.wins != null && !!p.losses && p.wins === start.wins && p.losses === start.losses && !sameRank(p, start);
  return points.filter((p, i) => p.seasonId || (i < first && !wrong(p)));
}

function stored(account: string, queue: LpQueue): LpPoint[] {
  try {
    const raw = localStorage.getItem(key(account, queue));
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (!Array.isArray(v)) return [];
    return v.filter(
      (p): p is LpPoint =>
        !!p && typeof p.t === "number" && typeof p.tier === "string" && typeof p.division === "string" && typeof p.lp === "number"
    );
  } catch {
    return [];
  }
}

/** Games Riot counted between two reads; null where it cannot be known.
 *  Not verified that the client always fills `losses`, so 0 counts as unknown. */
export function countedBetween(a: Counts, b: Counts): { wins: number | null; losses: number | null } {
  return {
    wins: a.wins != null && b.wins != null ? b.wins - a.wins : null,
    losses: a.losses && b.losses ? b.losses - a.losses : null,
  };
}

/** Within a season both counts only go up: one that falls is another season, or a wrong or old answer. */
function countsFell(a: Counts, b: Counts): boolean {
  const c = countedBetween(a, b);
  return (c.wins ?? 0) < 0 || (c.losses ?? 0) < 0;
}

const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;

/** The highest of each count; one that is missing, or not a count, takes nothing away. */
function highest(...all: Array<Counts | null | undefined>): Counts {
  const max = (k: keyof Counts) => {
    const v = all.map((c) => c?.[k]).filter(isCount);
    return v.length ? Math.max(...v) : undefined;
  };
  return { wins: max("wins"), losses: max("losses") };
}

/** Whether b counts a game that a doesn't have. */
function countsGrew(a: Counts, b: Counts): boolean {
  return (b.wins ?? -1) > (a.wins ?? -1) || (b.losses || 0) > (a.losses || 0);
}

const games = (c: Counts) => (c.wins ?? 0) + (c.losses ?? 0);

/** Whether the time between two reads proves them of one season: a new one could not have p's games yet,
 *  nor could this one have grown that much. Counts that merely fit prove nothing after a few games. */
function noTimeForAnother(prev: LpPoint, p: LpPoint): boolean {
  const from = prev.seen ? { ...highest(prev, prev.seen), t: prev.seen.t } : prev;
  const time = p.t - from.t + STALE_MS;
  return games(p) * GAME_MS > time && (games(p) - games(from)) * GAME_MS <= time && !countsFell(from, p);
}

/** Points that nothing proves to be of the same season as the one before. In a history without any season ID,
 *  those that earlier versions stored without counts have nothing to tell them by: they stay as they were. */
function unproved(points: LpPoint[]): Set<LpPoint> {
  const out = new Set<LpPoint>();
  const next: Array<number | undefined> = [];
  for (let i = points.length - 1; i >= 0; i--) next[i] = points[i].seasonId || next[i + 1];
  let before: number | undefined;
  points.forEach((p, i) => {
    // Between two reads of one season there is no other.
    if (i && (next[0] || p.wins != null) && (!before || before !== next[i]) && !noTimeForAnother(points[i - 1], p)) out.add(p);
    before = p.seasonId || before;
  });
  return out;
}

/** What the reads so far confirm, whatever the last one leaves out. */
interface Known {
  /** Per season ID: its counts, its last point, and the seasons proved to come before it. */
  seasons: Map<number, { counts: Counts; last: LpPoint; older: Set<number> }>;
  points: LpPoint[];
  /** The last season ID read. */
  season?: number;
  last?: LpPoint;
  /** Counts since the last point that starts over, and the season they are of, if any read said it. */
  run: Counts;
  runSeason?: number;
}

/** Adds a point to what is known. True if the counts say it can't be compared with the ones before. */
function learn(known: Known, p: LpPoint): boolean {
  const own = p.seasonId ? known.seasons.get(p.seasonId) : undefined;
  const ownFell = !!own && countsFell(own.counts, p);
  const fell = ownFell || countsFell(known.run, p);
  if (fell || (p.seasonId && known.runSeason && known.runSeason !== p.seasonId)) {
    known.run = {};
    known.runSeason = undefined;
  }
  // Once the season is known, counts read without it prove nothing.
  known.run = highest(known.run, p, p.seen, p.seasonId ? null : p.seenBare);
  if (p.seasonId) {
    const prev = known.season ? known.seasons.get(known.season) : undefined;
    // IDs are not assumed to grow. Counts that start over under a new ID prove which season came first.
    const older = own?.older ?? new Set(prev && countsFell(prev.counts, p) ? [...prev.older, known.season!] : []);
    const counts = highest(ownFell ? null : own?.counts, p, p.seen);
    known.seasons.set(p.seasonId, { counts, last: p, older });
    known.season = known.runSeason = p.seasonId;
    known.run = highest(known.run, counts);
  }
  known.last = p;
  known.points.push(p);
  return fell;
}

/** Same place on the ladder: Master and above have no division, and each source names it its own way. */
const sameRank = (a: LpPoint, b: LpPoint) => a.tier === b.tier && ladderValue(a) === ladderValue(b);

/** When the last point was read, or read again with more games. */
const lastRead = (p: LpPoint) => Math.max(p.t, p.seen?.t ?? 0, p.seenBare?.t ?? 0);

/** Whether a point already says the same rank with the same games: the read is that old answer again. */
const isRepeat = (known: Known, r: LpPoint) =>
  known.points.some((p) => (!r.seasonId || p.seasonId === r.seasonId) && sameRank(p, r) && !countsFell(p, r) && !countsGrew(highest(p, p.seen, p.seenBare), r));

/** Why a read can't just follow what is known: "late" is an old answer for sure, "hold" and "older" need
 *  another read with more games to back them, "start" can only be a new start (or an old answer, if it comes too soon). */
function doubtOf(known: Known, r: LpPoint): "late" | "hold" | "older" | "start" | null {
  const own = r.seasonId ? known.seasons.get(r.seasonId) : undefined;
  const current = known.season ? known.seasons.get(known.season) : undefined;
  // Read before the last one, or with a clock that went back: only more games are news.
  const newer = !!r.seasonId && !own && r.seasonId > (known.season ?? 0);
  if (known.last && r.t < lastRead(known.last) && !newer && !countsGrew(own?.counts ?? known.run, r)) return "late";
  if (own && current?.older.has(r.seasonId!)) return countsGrew(own.counts, r) ? "older" : "late";
  if (own && countsFell(own.counts, r)) return isRepeat(known, r) ? "late" : "hold";
  // A lower ID never read before is a new season only if it could have started since the last read of this one.
  if (r.seasonId && !own && current && r.seasonId < known.season!) {
    if (games(r) * GAME_MS > r.t - lastRead(current.last) + STALE_MS) return "older";
    if (games(r) > FRESH_GAMES && !countsFell(current.counts, r)) return "older";
  }
  const comparable = !r.seasonId || !known.runSeason || known.runSeason === r.seasonId;
  if (!comparable || !countsFell(known.run, r)) return null;
  return isRepeat(known, r) ? "late" : "start";
}

function isRead(v: unknown): v is LpPoint {
  const p = v as LpPoint | null;
  return !!p && Number.isFinite(p.t) && typeof p.tier === "string" && TIERS.includes(p.tier.toUpperCase())
    && typeof p.division === "string" && Number.isFinite(p.lp) && p.lp >= 0
    && (p.wins == null || isCount(p.wins)) && (p.losses == null || isCount(p.losses));
}

/** The read held long enough before, if it is a sound one and this one backs it with games played since: the
 *  same answer again backs nothing. If not, holds this one. */
function backsHeld(at: string, point: LpPoint, known: Known, doubt: "hold" | "older"): LpPoint | null {
  try {
    const held = JSON.parse(localStorage.getItem(at) ?? "null") as unknown;
    if (isRead(held) && held.t <= point.t && held.seasonId === point.seasonId && !countsFell(held, point) && doubtOf(known, held) === doubt) {
      return countsGrew(held, point) && point.t - held.t >= (doubt === "older" ? OLDER_MS : STALE_MS) ? held : null;
    }
  } catch {
    // unreadable: hold this one
  }
  try {
    localStorage.setItem(at, JSON.stringify(point));
  } catch {
    // storage full or blocked: it is just not stored
  }
  return null;
}

/** Adds the rank if it changed since the last point; returns the history. */
export function recordLp(
  account: string,
  queue: LpQueue,
  rank: Omit<LpPoint, "t" | "zeroConfirmedAt" | "seen" | "seenBare">,
  now = Date.now()
): LpPoint[] {
  const list = stored(account, queue);
  const trusted = settled(list);
  let last = trusted[trusted.length - 1];
  const point: LpPoint = { t: now, tier: rank.tier, division: rank.division, lp: rank.lp, seasonId: rank.seasonId };
  if (rank.wins != null) point.wins = rank.wins;
  if (rank.losses != null) point.losses = rank.losses;
  if (!account || !isRead(point)) return trusted;
  const held = heldKey(account, queue);
  const known: Known = { seasons: new Map(), points: [], run: {} };
  for (const p of trusted) learn(known, p);
  const end = list[list.length - 1];
  const waiting = known.season && !end.seasonId ? end : null;
  const doubt = doubtOf(known, point);
  if (doubt === "late") return trusted;
  if (doubt === "start" && now - lastRead(last) < STALE_MS) return trusted;
  if (known.season && !rank.seasonId) {
    const seen = waiting ?? last;
    if (now < Math.max(lastRead(last), seen.t) || (sameRank(seen, point) && !countsGrew(highest(seen, seen.seen), point))) return trusted;
    return save(account, queue, [...list, point]);
  }
  let backed: LpPoint | null = null;
  if (doubt === "hold" || doubt === "older") {
    // Impossible, unless the client restarted the counts and kept the ID, or the last season was a wrong read.
    // Then it stays that way, and moves on.
    backed = backsHeld(held, point, known, doubt);
    if (!backed) return trusted;
    list.push(backed);
    learn(known, backed);
    last = backed;
  }
  try {
    if (localStorage.getItem(held)) localStorage.removeItem(held);
  } catch {
    // storage blocked: nothing was held
  }
  const same = last && doubt !== "start" && sameRank(last, point);
  if (same && (!rank.seasonId || last.seasonId === rank.seasonId)) {
    const floor = queue === "solo" && rank.seasonId && atIronFloor(point) && now > (last.zeroConfirmedAt ?? last.t);
    if (floor) last.zeroConfirmedAt = now;
    const counts = rank.seasonId ? known.seasons.get(rank.seasonId)!.counts : known.run;
    const grew = countsGrew(counts, point);
    if (grew) last[rank.seasonId ? "seen" : "seenBare"] = { ...highest(counts, point), t: now };
    if (!floor && !grew && !backed) return trusted;
  } else if (!backed && waiting && (known.season === rank.seasonId || now - waiting.t < STALE_MS) && sameRank(waiting, point) && !countsFell(waiting, point) && !countsGrew(waiting, point)) {
    // The one that waited is now proved, by the season it was read in or a moment later: it keeps the time it was read.
    waiting.seasonId = rank.seasonId;
  } else if (same && !last.seasonId && !countsFell(known.run, point) && (now - last.t < STALE_MS || noTimeForAnother(last, point))) {
    // A Riot read can arrive first. Keep its timestamp when LCU confirms the same rank.
    last.seasonId = rank.seasonId;
    if (countsGrew(last, point)) last.seen = { ...highest(point), t: now };
  } else list.push(point);
  return save(account, queue, list);
}

/** Over the limit, the reads that wait go first, then the oldest ones. */
function save(account: string, queue: LpQueue, list: LpPoint[]): LpPoint[] {
  while (list.length > MAX) {
    const good = settled(list);
    list.splice(Math.max(0, list.findIndex((p) => !good.includes(p))), 1);
  }
  try {
    localStorage.setItem(key(account, queue), JSON.stringify(list));
  } catch {
    // storage full or blocked: the chart just doesn't grow
  }
  return settled(list);
}

export function atIronFloor(p: LpPoint): boolean {
  return p.tier === "IRON" && p.division === "IV" && p.lp === 0;
}

/** Points that cannot be compared to the preceding reading. */
export function lpReferences(points: LpPoint[], scope: LpQueue | "match" = "match"): Set<LpPoint> {
  return new Set([...newStarts(points, scope), ...unproved(points)]);
}

/** Points where a season starts, or that contradict what came before. */
function newStarts(points: LpPoint[], scope: LpQueue | "match"): Set<LpPoint> {
  const starts = new Set<LpPoint>();
  const counts: Known = { seasons: new Map(), points: [], run: {} };
  let known = -1;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const prev = points[i - 1];
    // Counts only go down when a season starts, or in a wrong read: neither is LP won or lost.
    if (learn(counts, p)) {
      starts.add(p);
      known = -1;
    } else if (prev && (scope === "match" || !prev.seasonId || !p.seasonId)) {
      // Flex visits can span many games. A fall to the floor is ambiguous even there.
      const drop = ladderValue(prev) - ladderValue(p);
      const counted = countedBetween(prev, p);
      // Enough counted losses make a big fall a real one.
      const real = counted.wins != null && counted.losses != null && drop <= counted.losses * 100;
      // Solo may already have won once when Iron IV is first read.
      const possibleReset = drop >= 100 && p.tier === "IRON" && p.division === "IV"
        && (p.lp === 0 || scope !== "flex");
      // Flex keeps a real tier-long decline, but two tiers at once is a reset read late.
      if (!real && (possibleReset || drop >= (scope === "flex" ? 800 : 400))) {
        starts.add(p);
        known = -1;
      }
    }
    if (!p.seasonId) continue;
    if (known >= 0 && points[known].seasonId !== p.seasonId) {
      // Riot-only reads between different IDs cannot safely be assigned to either season.
      for (let j = known + 1; j <= i; j++) starts.add(points[j]);
    }
    known = i;
  }
  return starts;
}

/** Points of the season under way, up to the last one proved to be of it. */
export function currentLpPoints(points: LpPoint[], queue: LpQueue = "solo"): LpPoint[] {
  points = settled(points);
  const starts = newStarts(points, queue);
  const doubted = unproved(points);
  let from = points.length - 1;
  while (from > 0 && !starts.has(points[from]) && !(points[from].seasonId && doubted.has(points[from]))) from--;
  const end = points.findIndex((p, i) => i > from && doubted.has(p));
  return points.slice(Math.max(0, from), end < 0 ? undefined : end);
}

/** Whether the points shown are not the first ones because a new season started. */
export function startsNewSeason(points: LpPoint[], queue: LpQueue): boolean {
  return newStarts(points, queue).has(currentLpPoints(points, queue)[0]);
}

export interface LpSummary {
  /** LP won or lost since the first point. */
  delta: number;
  since: number;
  changes: number;
  peak: LpPoint;
}

export function lpSummary(history: LpPoint[], queue: LpQueue = "solo"): LpSummary | null {
  const points = currentLpPoints(history, queue);
  if (points.length === 0) return null;
  let peak = points[0];
  for (const p of points) if (ladderValue(p) > ladderValue(peak)) peak = p;
  return {
    delta: ladderValue(points[points.length - 1]) - ladderValue(points[0]),
    since: points[0].t,
    changes: points.length - 1,
    peak,
  };
}
