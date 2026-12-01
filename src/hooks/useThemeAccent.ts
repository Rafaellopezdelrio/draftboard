// Applies the user's brand colour (prefs.accentTheme: an HTML hex code, or
// an old theme name) to the CSS variables on <html>, so every
// accent-coloured element, the window light and the primary buttons
// re-style at once. The default colour leaves App.css untouched.
//
// Extracted from App.tsx as part of the monolith-split effort —
// keeps the shell file focused on layout + composition instead of
// theme glue.

import { useEffect } from "react";
import { usePrefsStore } from "../state/prefsStore";
import { accentVars, DEFAULT_ACCENT, parseAccent } from "../services/accentColor";

/** Mirror `prefs.accentTheme` onto the root CSS variables. SSR-safe. */
export function useThemeAccent(): void {
  const accentTheme = usePrefsStore((s) => s.prefs.accentTheme);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    const hex = parseAccent(accentTheme) ?? DEFAULT_ACCENT;
    for (const [name, value] of Object.entries(accentVars(hex))) {
      if (hex === DEFAULT_ACCENT) root.style.removeProperty(name);
      else root.style.setProperty(name, value);
    }
  }, [accentTheme]);
}
