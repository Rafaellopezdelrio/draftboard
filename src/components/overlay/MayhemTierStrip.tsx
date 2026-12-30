import type { MayhemOffer, MayhemTier } from "../../services/mayhemOffers";

type CardBox = Readonly<{ x: number; y: number; width: number; height: number }>;
type TierRating = Readonly<{ tier: MayhemTier; reason?: string }>;

interface Props {
  open: boolean;
  championKey: string;
  offers: readonly MayhemOffer[];
  // CSS-pixel card rectangles in the overlay's coordinate space. Supplied by a
  // validated layout/geometry adapter, not inferred from card count or string width.
  cardBoxes: Readonly<Partial<Record<number, CardBox>>>;
  ratingFor: (championKey: string, augmentName: string) => TierRating | null;
  locale?: "es" | "en";
}

/** Display only; the native overlay window still needs OS-level click-through and no focus. */
export function MayhemTierStrip({
  open, championKey, offers, cardBoxes, ratingFor, locale = "es",
}: Props) {
  if (!open || !championKey || !offers.length) return null;
  const labels = offers.flatMap(({ slot, name }) => {
    const box = cardBoxes[slot];
    if (
      !box || ![box.x, box.y, box.width, box.height].every(Number.isFinite) ||
      box.width < 36 || box.height <= 0
    ) return [];
    const rating = ratingFor(championKey, name);
    if (!rating) return [];
    const maxWidth = Math.min(box.width, 240);
    const high = rating.tier === "S+" || rating.tier === "S";
    return [
      <span
        key={slot}
        data-mayhem-slot={slot}
        aria-label={name + ": " + rating.tier + (rating.reason ? ". " + rating.reason : "")}
        style={{
          position: "absolute", left: box.x + box.width / 2, top: box.y + box.height + 5,
          transform: "translateX(-50%)", color: "#f7f4ed", background: "#0d182d",
          border: "1px solid " + (high ? "#79e4d1" : "#7f96c3"), borderRadius: 5,
          boxSizing: "border-box", padding: "2px 6px", maxWidth, whiteSpace: "nowrap",
          overflow: "hidden", textOverflow: "ellipsis", fontSize: 12, fontWeight: 650,
        }}
      >
        <b style={{ color: high ? "#92ffe8" : "#ffe5b5" }}>{rating.tier}</b>
        {rating.reason && <span> · {rating.reason}</span>}
      </span>,
    ];
  });
  return labels.length ? (
    <div
      role="group"
      aria-label={locale === "en" ? "Augment tiers for your champion" : "Tiers de aumentos para tu campeón"}
      style={{ position: "absolute", inset: 0, pointerEvents: "none", userSelect: "none" }}
    >
      {labels}
    </div>
  ) : null;
}
