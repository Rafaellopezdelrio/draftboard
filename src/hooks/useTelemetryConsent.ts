// Bridges the telemetryEnabled pref to (a) localStorage for the NEXT
// boot (so error capture can decide to start synchronously before SQLite
// hydrates), (b) the usage counter ("open" once per session) and (c) a
// mid-session shutdown when the user flips the toggle off. Without (c),
// opting out from Settings would only take effect after restart.
//
// Extracted from App.tsx — small effect but pref-side-effect logic
// doesn't belong in the layout shell.

import { useEffect, useRef } from "react";
import { forgetInstallId, trackUsage } from "../services/reports";
import { usePrefsStore } from "../state/prefsStore";

const KEY = "draftboard:telemetry";

/** The last answer given on this PC; null = none, or it can't be read. */
function lastAnswer(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function remember(answer: "true" | "false" | null): void {
  try {
    if (answer === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, answer);
  } catch {
    // localStorage unavailable (private mode) — next boot stays off.
  }
}

function stopCapture(): void {
  import("../services/sentry").then(({ shutdownSentry }) => shutdownSentry());
}

export function useTelemetryConsent(telemetryEnabled: boolean, prefsLoaded: boolean, termsOk: boolean): void {
  const checked = useRef(false);
  useEffect(() => {
    // Before prefs load the value is just the default (off): acting on it
    // would wipe the install id on every boot.
    if (!prefsLoaded) return;
    // The notice is waiting for an answer: nothing is sent meanwhile, and an
    // older yes doesn't count for the new text.
    if (!termsOk) {
      remember(null);
      stopCapture();
      return;
    }
    const first = !checked.current;
    checked.current = true;
    // A restored copy brings back the preferences of its day. If the last
    // answer on this PC was no, it stays no.
    if (first && telemetryEnabled && lastAnswer() === "false") {
      void usePrefsStore.getState().set("telemetryEnabled", false);
      return;
    }
    remember(telemetryEnabled ? "true" : "false");
    if (telemetryEnabled) {
      trackUsage("open");
      // Turned on mid-session: start error capture now, not next boot.
      import("../services/sentry").then(({ initSentry }) => initSentry());
      return;
    }
    // Opt-out: drop the install id and stop error capture right away.
    forgetInstallId();
    stopCapture();
  }, [telemetryEnabled, prefsLoaded, termsOk]);
}
