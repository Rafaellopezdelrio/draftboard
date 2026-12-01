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
import {
  applyAccent,
  DEFAULT_ACCENT,
  parseAccent,
  shareAccent,
  sharedAccent,
  SHARED_ACCENT_KEY,
} from "../services/accentColor";

/** Main window: apply `prefs.accentTheme` and share it with the in-game windows. */
export function useThemeAccent(): void {
  const accentTheme = usePrefsStore((s) => s.prefs.accentTheme);
  const loaded = usePrefsStore((s) => s.loaded);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const hex = parseAccent(accentTheme) ?? DEFAULT_ACCENT;
    applyAccent(hex);
    // Before the saved prefs load this is only the default: don't share it.
    if (loaded) shareAccent(hex);
  }, [accentTheme, loaded]);
}

/** In-game windows: follow the colour the main window shares, live. */
export function useSharedAccent(): void {
  useEffect(() => {
    if (typeof window === "undefined") return;
    applyAccent(sharedAccent());
    const onStorage = (e: StorageEvent) => {
      if (e.key === SHARED_ACCENT_KEY) applyAccent(sharedAccent());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
}
