// A rank emblem with a glow and slow light rays in the rank's colour (home
// and profile rank cards). Long and short rays end at different distances and
// fade out gradually, so no circle shows; everything stays within `size/2 +
// size*rays` of the centre, so the card must leave that much room or its edge
// cuts the light. The rays stay still when the system asks for less motion (App.css).

/** Fades the rays out gradually, so their ends never form a visible ring. */
const FADE = "radial-gradient(circle closest-side, #000 45%, rgba(0,0,0,0.6) 65%, rgba(0,0,0,0.22) 82%, rgba(0,0,0,0.06) 93%, transparent 100%)";

/** `color` is the tier colour as #rrggbb (TIER_COLOR). */
export function GlowEmblem({ src, color, size = 84, rays = 0.48, className = "", onError, testId }: {
  src: string;
  color: string;
  size?: number;
  /** How far the rays reach past the emblem, as a share of its size (lower on short cards, so the card edge doesn't cut them). */
  rays?: number;
  className?: string;
  onError?: () => void;
  testId?: string;
}) {
  const reach = Math.round(size * rays);
  const short = Math.round(reach * 0.55);
  return (
    <span className={`relative shrink-0 grid place-items-center ${className}`} style={{ width: size, height: size }} data-testid={testId}>
      <span
        aria-hidden="true"
        className="absolute rounded-full"
        style={{
          inset: -Math.round(reach * 0.5),
          background: `radial-gradient(circle closest-side, ${color}aa 0%, ${color}40 60%, transparent 100%)`,
        }}
      />
      <span
        aria-hidden="true"
        className="rank-rays absolute"
        style={{
          inset: -reach,
          background: `conic-gradient(from 0deg, transparent 0deg, ${color}dd 18deg, transparent 46deg, transparent 90deg, ${color}99 112deg, transparent 140deg, transparent 180deg, ${color}dd 198deg, transparent 226deg, transparent 270deg, ${color}99 292deg, transparent 320deg)`,
          maskImage: FADE,
          WebkitMaskImage: FADE,
        }}
      />
      <span
        aria-hidden="true"
        className="rank-rays-rev absolute"
        style={{
          inset: -short,
          background: `conic-gradient(from 0deg, transparent 52deg, ${color}88 64deg, transparent 76deg, transparent 142deg, ${color}88 154deg, transparent 166deg, transparent 232deg, ${color}88 244deg, transparent 256deg, transparent 322deg, ${color}88 334deg, transparent 346deg)`,
          maskImage: FADE,
          WebkitMaskImage: FADE,
        }}
      />
      <img
        src={src}
        alt=""
        className="rank-emblem relative"
        style={{ width: size, height: size, filter: `drop-shadow(0 0 10px ${color}aa)` }}
        onError={onError}
      />
    </span>
  );
}
