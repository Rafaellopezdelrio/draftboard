// What to buy next, the way a player reads it at the shop: the next item of
// the planned build, the parts of it already owned, the parts the gold buys
// right now, and how much gold is still missing. Pure: the planned build, the
// items in the inventory (Live Client) and the item recipes (Data Dragon).

export interface RecipeItem {
  goldTotal: number;
  /** Direct components, in recipe order. */
  from: number[];
}

export type RecipeLookup = (id: number) => RecipeItem | null;

export interface PathPart {
  id: number;
  /** Price still to pay for this part (0 when owned). */
  cost: number;
  owned: boolean;
  /** Affordable now, in recipe order, with the gold left after the parts before. */
  buyNow: boolean;
}

export interface NextPurchase {
  /** The next item of the plan not owned yet. */
  target: number;
  parts: PathPart[];
  /** Gold the buy-now parts cost together. */
  buyNowTotal: number;
  /** Gold still missing for the whole item after spending the current gold. */
  toGo: number;
  /** The planned items in order, with the ones already finished. */
  route: Array<{ id: number; owned: boolean; current: boolean }>;
}

/** Price of `id` still to pay, taking owned parts out of `pool` (consumed). */
function remainingCost(id: number, pool: Map<number, number>, recipe: RecipeLookup, depth = 0): number {
  const have = pool.get(id) ?? 0;
  if (have > 0) {
    pool.set(id, have - 1);
    return 0;
  }
  const item = recipe(id);
  if (!item) return 0;
  if (depth > 3 || item.from.length === 0) return item.goldTotal;
  const partsFull = item.from.reduce((sum, c) => sum + (recipe(c)?.goldTotal ?? 0), 0);
  const combine = Math.max(0, item.goldTotal - partsFull);
  return combine + item.from.reduce((sum, c) => sum + remainingCost(c, pool, recipe, depth + 1), 0);
}

export function planNextPurchase(opts: {
  plan: number[];
  owned: number[];
  gold: number;
  recipe: RecipeLookup;
}): NextPurchase | null {
  const { recipe } = opts;
  const plan = [...new Set(opts.plan.filter((id) => id > 0))];
  const ownedSet = new Set(opts.owned);
  const targetIdx = plan.findIndex((id) => !ownedSet.has(id));
  if (targetIdx < 0) return null;
  const target = plan[targetIdx];
  const item = recipe(target);
  if (!item) return null;

  // Owned items that are not finished plan items can be parts of the target.
  const pool = new Map<number, number>();
  for (const id of opts.owned) {
    if (plan.includes(id)) continue;
    pool.set(id, (pool.get(id) ?? 0) + 1);
  }

  let gold = Math.max(0, Math.floor(opts.gold));
  let buyNowTotal = 0;
  // An item with no recipe (basic boots, a component) is its own only part.
  const partIds = item.from.length > 0 ? item.from : [target];
  const parts: PathPart[] = partIds.map((id) => {
    const cost = remainingCost(id, pool, recipe);
    const owned = cost === 0;
    const buyNow = !owned && cost <= gold;
    if (buyNow) {
      gold -= cost;
      buyNowTotal += cost;
    }
    return { id, cost, owned, buyNow };
  });
  const partsFull = item.from.reduce((sum, c) => sum + (recipe(c)?.goldTotal ?? 0), 0);
  const combine = item.from.length > 0 ? Math.max(0, item.goldTotal - partsFull) : 0;
  const missing = combine + parts.reduce((sum, p) => sum + p.cost, 0);
  const toGo = Math.max(0, missing - Math.max(0, Math.floor(opts.gold)));

  return {
    target,
    parts,
    buyNowTotal,
    toGo,
    route: plan.map((id, i) => ({ id, owned: ownedSet.has(id), current: i === targetIdx })),
  };
}

/** The planned order of an op.gg build: first core item, boots, then the rest. */
export function planFromBuild(b: {
  core: { ids: number[] } | null;
  boots: { ids: number[] } | null;
  fourth: { ids: number[] } | null;
  fifth: { ids: number[] } | null;
  sixth: { ids: number[] } | null;
}): number[] {
  const core = b.core?.ids ?? [];
  const boots = b.boots?.ids[0];
  return [
    ...core.slice(0, 1),
    ...(boots ? [boots] : []),
    ...core.slice(1),
    ...(b.fourth?.ids.slice(0, 1) ?? []),
    ...(b.fifth?.ids.slice(0, 1) ?? []),
    ...(b.sixth?.ids.slice(0, 1) ?? []),
  ];
}
