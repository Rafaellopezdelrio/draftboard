// ARAM Mayhem: parse only the local player's documented Overwolf augments payload.
// This is a pure adapter. It does not subscribe to the game, load an SDK or access memory.
export type MayhemTier = "S+" | "S" | "A" | "B" | "C";
export type MayhemOffer = Readonly<{ slot: number; name: string }>;

export function parseMayhemOffers(payload: unknown): MayhemOffer[] {
  let value: unknown = payload;
  if (typeof value === "string") {
    if (value.length > 8192) return [];
    try { value = JSON.parse(value); } catch { return []; }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const offers: MayhemOffer[] = [];
  for (const [key, card] of Object.entries(value)) {
    const match = /^augment_([1-4])$/.exec(key);
    if (!match || !card || typeof card !== "object" || Array.isArray(card)) continue;
    const raw = (card as { name?: unknown }).name;
    if (typeof raw !== "string") continue;
    const name = raw.trim();
    if (!name || name.length > 160) continue;
    offers.push({ slot: Number(match[1]), name });
  }
  return offers.sort((a, b) => a.slot - b.slot);
}

type MayhemOfferState = { open: false; offers: [] } | { open: true; offers: MayhemOffer[] };
type MayhemOfferUpdate =
  | { kind: "offers"; payload: unknown }
  | { kind: "picked" | "closed" | "gameEnded" | "sourceLost" };

export function updateMayhemOffers(event: MayhemOfferUpdate): MayhemOfferState {
  // Clear on pick, loss of a source, exit, or invalid/empty update. Do not retain stale tiers.
  const offers = event.kind === "offers" ? parseMayhemOffers(event.payload) : [];
  return offers.length ? { open: true, offers } : { open: false, offers: [] };
}
