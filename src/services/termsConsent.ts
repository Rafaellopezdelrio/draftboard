// Has the player accepted the CURRENT legal notice? Until then nothing about
// anyone leaves the PC: App waits to start its background work, and the three
// ways out with player data or typed text (Riot, op.gg by name, the AIs) refuse
// to send. Read from the store on every call, so no caller can be ahead of it.

import { TERMS_VERSION } from "../config";
import { usePrefsStore, type Preferences } from "../state/prefsStore";

export function termsAccepted(p: Pick<Preferences, "termsAcceptedAt" | "termsAcceptedVersion">): boolean {
  return !!p.termsAcceptedAt && p.termsAcceptedVersion === TERMS_VERSION;
}

const MIRROR = "draftboard:terms-ok";

/** The in-game window can't read the preferences: the main one leaves it a note. */
export function shareTermsAnswer(ok: boolean): void {
  try {
    if (ok) localStorage.setItem(MIRROR, String(TERMS_VERSION));
    else localStorage.removeItem(MIRROR);
  } catch {
    // no storage: the in-game window stays off
  }
}

export function termsAcceptedInMainWindow(): boolean {
  try {
    return localStorage.getItem(MIRROR) === String(TERMS_VERSION);
  } catch {
    return false;
  }
}

/** Throws unless the current notice is accepted. */
export function requireTerms(): void {
  const { loaded, prefs } = usePrefsStore.getState();
  if (!loaded || !termsAccepted(prefs)) throw new Error("Legal notice not accepted yet");
}
