// The brand colour the user picks (any HTML hex code) and the shades the
// look derives from it. Old saves hold a theme name; those still work.

export const DEFAULT_ACCENT = "#7b6dff";

const LEGACY: Record<string, string> = {
  mint: DEFAULT_ACCENT,
  sapphire: "#4dabf7",
  amber: "#fbbf24",
  rose: "#ff6b8a",
};

/** "#7b6dff" from "#7B6DFF", "7b6dff", "#abc" or an old theme name; null when it is not a colour. */
export function parseAccent(value: string | null | undefined): string | null {
  const s = (value ?? "").trim().toLowerCase();
  if (LEGACY[s]) return LEGACY[s];
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (!m) return null;
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return `#${hex}`;
}

type Rgb = [number, number, number];
const rgbOf = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
/** Moves `c` a share `t` of the way to `to`, as a hex code. */
function mix(c: Rgb, to: Rgb, t: number): string {
  return `#${c.map((x, i) => Math.round(x + (to[i] - x) * t).toString(16).padStart(2, "0")).join("")}`;
}

/** Sets the brand colour on <html>; the default colour leaves App.css alone. */
export function applyAccent(hex: string): void {
  const root = document.documentElement;
  for (const [name, value] of Object.entries(accentVars(hex))) {
    if (hex === DEFAULT_ACCENT) root.style.removeProperty(name);
    else root.style.setProperty(name, value);
  }
}

// The in-game windows cannot read the preferences database: the main
// window leaves the colour in the storage all windows share.
export const SHARED_ACCENT_KEY = "draftboard:accent";

export function shareAccent(hex: string): void {
  try {
    localStorage.setItem(SHARED_ACCENT_KEY, hex);
  } catch {
    // storage blocked: the in-game windows stay violet
  }
}

export function sharedAccent(): string {
  try {
    return parseAccent(localStorage.getItem(SHARED_ACCENT_KEY)) ?? DEFAULT_ACCENT;
  } catch {
    return DEFAULT_ACCENT;
  }
}

/** The CSS variables (App.css) that carry the brand colour, for `hex`. */
export function accentVars(hex: string): Record<string, string> {
  const c = rgbOf(hex);
  return {
    "--color-accent": hex,
    "--color-accent-soft": mix(c, WHITE, 0.35),
    "--color-accent-deep": mix(c, BLACK, 0.12),
    "--brand-rgb": c.join(" "),
    "--primary": `linear-gradient(180deg, ${mix(c, WHITE, 0.15)}, ${mix(c, BLACK, 0.12)})`,
    "--primary-hover": `linear-gradient(180deg, ${mix(c, WHITE, 0.24)}, ${mix(c, BLACK, 0.03)})`,
  };
}
