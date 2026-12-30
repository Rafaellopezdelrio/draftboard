// Export / import user preferences as a portable JSON file.
//
// Why this exists alongside the SQLite backup:
//   - DB backup ships EVERYTHING (matches, prefs, scout data). Big,
//     opaque, can't be edited.
//   - Prefs export ships ONLY user-configurable knobs. Small, readable,
//     editable in any text editor, easy to diff between machines.
//   - Migration story: paste JSON into Discord / GitHub gist, friend
//     restores their setup in one click.
//
// Security posture:
//   - API keys (groqApiKey, geminiApiKey, anthropicApiKey) are
//     REDACTED by default. The user has to explicitly opt into
//     `includeSecrets: true` if they're exporting for their own backup.
//   - A file never sets where data goes, what the player agreed to, or a
//     key: whoever wrote it could be someone else. See PROTECTED_KEYS. The
//     restore of a whole DB follows the same rule (src-tauri/src/db_admin.rs).
//
// Schema versioning:
//   - Every export carries `schemaVersion`. The importer rejects
//     anything with a version it doesn't understand so we never apply
//     a future-shape payload to an old build.

import { i18n } from "../i18n";
import { DEFAULT_PREFS, type Preferences } from "../state/prefsStore";

/** Bump when the exported shape changes in a way that breaks older
 * importers (e.g. a key is renamed or its type changes). */
export const PREFS_EXPORT_SCHEMA_VERSION = 1;

/** Sentinel value used in place of a real secret when exporting without
 * `includeSecrets`. */
export const REDACTED_PLACEHOLDER = "***REDACTED***";

/** Keys whose values are secret-bearing. Listed explicitly so a new
 * pref doesn't accidentally leak when we add it — TypeScript catches
 * the keyof Preferences typing if a key gets renamed. */
const SECRET_KEYS: ReadonlyArray<keyof Preferences> = [
  "groqApiKey",
  "geminiApiKey",
  "anthropicApiKey",
];

/** Where data goes and what the player agreed to. Set by hand on each PC:
 * never exported, never imported. */
const CONSENT_KEYS: ReadonlyArray<keyof Preferences> = [
  "riotProxyUrl",
  "termsAcceptedAt",
  "termsAcceptedVersion",
  "telemetryEnabled",
  // Which AI receives the chats, and whether it is asked by itself.
  "aiProvider",
  "aiCoachEnabled",
];

/** What an import leaves as it was, whatever the file says. */
const PROTECTED_KEYS: ReadonlyArray<keyof Preferences> = [...CONSENT_KEYS, ...SECRET_KEYS];

/** Keys that are NEVER exported regardless of opts. These are
 * session-local state (acceptance timestamps, last-shown versions,
 * overlay offsets) that would corrupt the new machine's state if
 * imported. */
const NEVER_EXPORT: ReadonlyArray<keyof Preferences> = [
  ...CONSENT_KEYS,
  "lastChangelogVersionShown",
  "overlayOffsetX",
  "overlayOffsetY",
  "onboardingDone",
  "fullscreenWarningAck",
];

export interface ExportOptions {
  /** When true, real secret values are included in the export. Use
   * for self-backup only — never share the resulting file. Defaults
   * to false. */
  includeSecrets?: boolean;
}

export interface PrefsExportEnvelope {
  /** Magic identifier so the importer can quickly reject foreign
   * JSON (e.g. user picked the wrong file). */
  app: "draftboard";
  schemaVersion: number;
  /** ISO-8601 UTC. Informational only — used in error messages and
   * for the user to know when they made the backup. */
  exportedAt: string;
  prefs: Partial<Preferences>;
}

/** Serialise the current prefs into a JSON-stringifiable envelope.
 * Secret keys are redacted by default; opt in via includeSecrets. */
export function exportPrefs(
  current: Preferences,
  opts: ExportOptions = {}
): PrefsExportEnvelope {
  const out: Partial<Preferences> = {};
  // Copy every known pref except the NEVER_EXPORT ones.
  for (const key of Object.keys(DEFAULT_PREFS) as Array<keyof Preferences>) {
    if (NEVER_EXPORT.includes(key)) continue;
    if (SECRET_KEYS.includes(key) && !opts.includeSecrets) {
      // Only redact if the value is actually set — empty string can pass
      // through unchanged (it's not a secret leak).
      const v = current[key];
      if (typeof v === "string" && v.length > 0) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (out as any)[key] = REDACTED_PLACEHOLDER;
        continue;
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (out as any)[key] = current[key];
  }
  return {
    app: "draftboard",
    schemaVersion: PREFS_EXPORT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    prefs: out,
  };
}

/** Pretty-printed JSON for file write. 2-space indent so the file is
 * readable / editable by a human. */
export function exportPrefsToJson(
  current: Preferences,
  opts: ExportOptions = {}
): string {
  return JSON.stringify(exportPrefs(current, opts), null, 2);
}

export type ImportResult =
  | { ok: true; applied: Partial<Preferences>; ignored: string[]; protectedKeys: string[] }
  | { ok: false; error: string };

/** Parse + validate + sanitise a JSON envelope. Returns the prefs
 * delta the caller should apply (e.g. via `set` calls), plus a list
 * of keys that were dropped (unknown keys, type mismatches) and those of
 * PROTECTED_KEYS that the file tried to set. NEVER throws — all failure cases return ok:false. */
export function importPrefs(jsonText: string): ImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (e) {
    return { ok: false, error: i18n.t("dataPrivacy.importError.json", { error: (e as Error).message }) };
  }
  if (!parsed || typeof parsed !== "object") {
    return { ok: false, error: i18n.t("dataPrivacy.importError.object") };
  }
  const env = parsed as Partial<PrefsExportEnvelope>;
  if (env.app !== "draftboard") {
    return {
      ok: false,
      error: i18n.t("dataPrivacy.importError.app"),
    };
  }
  if (
    typeof env.schemaVersion !== "number" ||
    env.schemaVersion > PREFS_EXPORT_SCHEMA_VERSION
  ) {
    return {
      ok: false,
      error: i18n.t("dataPrivacy.importError.schema", { version: String(env.schemaVersion) }),
    };
  }
  if (!env.prefs || typeof env.prefs !== "object") {
    return { ok: false, error: i18n.t("dataPrivacy.importError.prefs") };
  }

  const applied: Partial<Preferences> = {};
  const ignored: string[] = [];
  const protectedKeys: string[] = [];
  const ignore = (key: string, why: string) => ignored.push(`${key} (${i18n.t(`dataPrivacy.importIgnored.${why}`)})`);
  const incoming = env.prefs as Record<string, unknown>;

  for (const [key, value] of Object.entries(incoming)) {
    // Reject keys that aren't part of the known shape — protects against
    // a malformed or future-schema payload silently poisoning the store.
    // Own keys only: "__proto__" and the like are not preferences.
    if (!Object.keys(DEFAULT_PREFS).includes(key)) {
      ignore(key, "unknown");
      continue;
    }
    const typed = key as keyof Preferences;
    if (PROTECTED_KEYS.includes(typed)) {
      // An empty key is what a normal export has: nothing was tried.
      if (value !== "") protectedKeys.push(key);
      continue;
    }
    if (NEVER_EXPORT.includes(typed)) {
      ignore(key, "notImportable");
      continue;
    }
    // Type-check against the default's type. We don't have full schema
    // metadata, so we compare typeof — sufficient to catch JSON-injection
    // of objects where we expect booleans/strings/numbers.
    // (No importable preference can be null.)
    if (value === null || typeof value !== typeof DEFAULT_PREFS[typed]) {
      ignore(key, "wrongType");
      continue;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (applied as any)[typed] = value;
  }

  return { ok: true, applied, ignored, protectedKeys };
}
