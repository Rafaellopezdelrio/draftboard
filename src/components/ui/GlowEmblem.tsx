// A rank emblem with a glow and slow light rays in the rank's colour (home
// and profile rank cards). The rays fade out before their edge, so no circle
// shows, and stay still when the system asks for less motion (App.css).

/** `color` is the tier colour as #rrggbb (TIER_COLOR). */
export function GlowEmblem({ src, color, size = 84, rays = 0.48, onError, testId }: {
  src: string;
  color: string;
  size?: number;
  /** How far the rays reach past the emblem, as a share of its size (lower on short cards, so the card edge doesn't cut them). */
  rays?: number;
  onError?: () => void;
  testId?: string;
}) {
  const reach = Math.round(size * rays);
  return (
    <span className="relative shrink-0 grid place-items-center" style={{ width: size, height: size }} data-testid={testId}>
      <span
        aria-hidden="true"
        className="rank-rays absolute"
        style={{
          inset: -reach,
          background: `conic-gradient(from 0deg, transparent 0deg, ${color}dd 18deg, transparent 46deg, transparent 90deg, ${color}99 112deg, transparent 140deg, transparent 180deg, ${color}dd 198deg, transparent 226deg, transparent 270deg, ${color}99 292deg, transparent 320deg)`,
          maskImage: "radial-gradient(circle closest-side, #000 25%, transparent 100%)",
          WebkitMaskImage: "radial-gradient(circle closest-side, #000 25%, transparent 100%)",
        }}
      />
      <span
        aria-hidden="true"
        className="absolute -inset-3 rounded-full blur-2xl"
        style={{ background: `radial-gradient(circle, ${color}bb, transparent 70%)` }}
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
