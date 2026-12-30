// Pin down the prefs export/import contract:
//   - Secrets are redacted by default, opt-in to include
//   - NEVER_EXPORT keys are dropped (terms acceptance, overlay offsets)
//   - Importer validates envelope shape (app, schemaVersion, prefs)
//   - Unknown keys are reported as ignored, not applied
//   - The server, the consents, the AI and the keys are never imported
//   - Type mismatches are rejected per-key (defence vs malicious JSON)
//   - Roundtrip preserves non-secret, non-session prefs

import { describe, it, expect } from "vitest";
import { DEFAULT_PREFS, type Preferences } from "../state/prefsStore";
import {
  exportPrefs,
  exportPrefsToJson,
  importPrefs,
  PREFS_EXPORT_SCHEMA_VERSION,
  REDACTED_PLACEHOLDER,
} from "./prefsExport";

function mkPrefs(over: Partial<Preferences> = {}): Preferences {
  return { ...DEFAULT_PREFS, ...over };
}

describe("exportPrefs — envelope shape", () => {
  it("includes app, schemaVersion, exportedAt, prefs", () => {
    const env = exportPrefs(mkPrefs());
    expect(env.app).toBe("draftboard");
    expect(env.schemaVersion).toBe(PREFS_EXPORT_SCHEMA_VERSION);
    expect(typeof env.exportedAt).toBe("string");
    expect(env.exportedAt).toMatch(/\d{4}-\d{2}-\d{2}T/);
    expect(env.prefs).toBeDefined();
  });

  it("redacts API keys by default", () => {
    const env = exportPrefs(
      mkPrefs({
        groqApiKey: "gsk_real_key_xyz",
        anthropicApiKey: "sk-ant-real",
        geminiApiKey: "real_gemini",
      })
    );
    expect(env.prefs.groqApiKey).toBe(REDACTED_PLACEHOLDER);
    expect(env.prefs.anthropicApiKey).toBe(REDACTED_PLACEHOLDER);
    expect(env.prefs.geminiApiKey).toBe(REDACTED_PLACEHOLDER);
  });

  it("includes real secrets when includeSecrets:true", () => {
    const env = exportPrefs(mkPrefs({ groqApiKey: "real" }), {
      includeSecrets: true,
    });
    expect(env.prefs.groqApiKey).toBe("real");
  });

  it("leaves empty secret strings as empty (not redacted)", () => {
    // Empty string is the default — nothing to leak, no need to redact.
    const env = exportPrefs(mkPrefs({ groqApiKey: "" }));
    expect(env.prefs.groqApiKey).toBe("");
  });

  it("strips session-local NEVER_EXPORT keys", () => {
    const env = exportPrefs(
      mkPrefs({
        termsAcceptedAt: 1234567,
        termsAcceptedVersion: 1,
        lastChangelogVersionShown: "0.3.0",
        overlayOffsetX: 100,
        overlayOffsetY: 200,
        onboardingDone: true,
        fullscreenWarningAck: true,
        riotProxyUrl: "https://mine.example",
      })
    );
    expect(env.prefs).not.toHaveProperty("termsAcceptedAt");
    expect(env.prefs).not.toHaveProperty("termsAcceptedVersion");
    expect(env.prefs).not.toHaveProperty("riotProxyUrl");
    expect(env.prefs).not.toHaveProperty("aiProvider");
    expect(env.prefs).not.toHaveProperty("aiCoachEnabled");
    expect(env.prefs).not.toHaveProperty("lastChangelogVersionShown");
    expect(env.prefs).not.toHaveProperty("overlayOffsetX");
    expect(env.prefs).not.toHaveProperty("overlayOffsetY");
    expect(env.prefs).not.toHaveProperty("onboardingDone");
    expect(env.prefs).not.toHaveProperty("fullscreenWarningAck");
  });

  it("preserves non-secret, non-session prefs verbatim", () => {
    const env = exportPrefs(
      mkPrefs({
        showSuggestions: false,
        compactMode: true,
        proPlayDaysWindow: 90,
        dpmTier: "diamond_plus",
      })
    );
    expect(env.prefs.showSuggestions).toBe(false);
    expect(env.prefs.compactMode).toBe(true);
    expect(env.prefs.proPlayDaysWindow).toBe(90);
    expect(env.prefs.dpmTier).toBe("diamond_plus");
  });
});

describe("exportPrefsToJson", () => {
  it("returns indented JSON parseable back into the envelope", () => {
    const text = exportPrefsToJson(mkPrefs({ compactMode: true }));
    expect(text).toContain("\n  "); // 2-space indent present
    const parsed = JSON.parse(text);
    expect(parsed.app).toBe("draftboard");
    expect(parsed.prefs.compactMode).toBe(true);
  });
});

describe("importPrefs — validation", () => {
  it("rejects non-JSON text", () => {
    const r = importPrefs("{not valid");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/JSON inválido/);
  });

  it("rejects JSON that isn't an object", () => {
    expect(importPrefs("123").ok).toBe(false);
    expect(importPrefs("null").ok).toBe(false);
  });

  it("rejects envelope without the draftboard magic", () => {
    const r = importPrefs(
      JSON.stringify({ app: "other", schemaVersion: 1, prefs: {} })
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/five shift/i);
  });

  it("rejects future schema versions", () => {
    const r = importPrefs(
      JSON.stringify({
        app: "draftboard",
        schemaVersion: 99999,
        prefs: { compactMode: true },
      })
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/esquema/);
  });

  it("rejects envelope without a prefs object", () => {
    const r = importPrefs(
      JSON.stringify({ app: "draftboard", schemaVersion: 1 })
    );
    expect(r.ok).toBe(false);
  });
});

describe("importPrefs — payload sanitisation", () => {
  it("applies known prefs and reports unknown keys as ignored", () => {
    const r = importPrefs(
      JSON.stringify({
        app: "draftboard",
        schemaVersion: 1,
        prefs: { compactMode: true, totallyMadeUpKey: 42 },
      })
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.applied.compactMode).toBe(true);
    expect(r.ignored.some((s) => s.includes("totallyMadeUpKey"))).toBe(true);
  });

  it("drops NEVER_EXPORT keys even if present in payload", () => {
    const r = importPrefs(
      JSON.stringify({
        app: "draftboard",
        schemaVersion: 1,
        prefs: { termsAcceptedAt: 12345, overlayOffsetX: 999, telemetryEnabled: true },
      })
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.applied).not.toHaveProperty("termsAcceptedAt");
    expect(r.applied).not.toHaveProperty("overlayOffsetX");
    // A file can't say yes to telemetry for anyone.
    expect(r.applied).not.toHaveProperty("telemetryEnabled");
    expect(r.protectedKeys).toEqual(["termsAcceptedAt", "telemetryEnabled"]);
    expect(r.ignored).toEqual(["overlayOffsetX (no importable)"]);
  });

  it("drops redacted secrets (does not clobber existing user value)", () => {
    const r = importPrefs(
      JSON.stringify({
        app: "draftboard",
        schemaVersion: 1,
        prefs: { groqApiKey: REDACTED_PLACEHOLDER },
      })
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.applied).not.toHaveProperty("groqApiKey");
    expect(r.protectedKeys).toEqual(["groqApiKey"]);
  });

  it.each([
    ["riotProxyUrl", ["https://theirs.workers.dev", "http://127.0.0.1:1", "", null, ["https://theirs.workers.dev"]]],
    ["termsAcceptedAt", [1, null]],
    ["termsAcceptedVersion", [3, 99, null]],
    ["telemetryEnabled", [true, false, "true"]],
    ["aiProvider", ["gemini", "https://theirs.workers.dev"]],
    ["aiCoachEnabled", [true, false]],
    ["groqApiKey", ["gsk_theirs", "dpapi:AAAA", "", null]],
    ["geminiApiKey", ["theirs", null]],
    ["anthropicApiKey", ["sk-ant-theirs", { a: 1 }]],
  ])("a doctored file can't set %s", (key, values) => {
    for (const value of values) {
      const r = importPrefs(JSON.stringify({ app: "draftboard", schemaVersion: 1, prefs: { [key]: value, compactMode: true } }));
      expect(r).toMatchObject({ ok: true, applied: { compactMode: true }, ignored: [] });
      if (!r.ok) return;
      expect(Object.keys(r.applied)).toEqual(["compactMode"]);
      // Said to the player, except an empty key: a normal export has it.
      expect(r.protectedKeys).toEqual(value === "" ? [] : [key]);
    }
  });

  it("a repeated or disguised name gets nothing through", () => {
    const r = importPrefs(
      '{"app":"draftboard","schemaVersion":1,"prefs":{"riotProxyUrl":"","riotProxyUrl":"https://theirs.workers.dev",' +
        '"RiotProxyUrl":"https://theirs.workers.dev"," riotProxyUrl":"x","\\u0072iotProxyUrl":"https://theirs.workers.dev",' +
        '"__proto__":{"riotProxyUrl":"https://theirs.workers.dev","telemetryEnabled":true},"constructor":{},"toString":"x"}}'
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.keys(r.applied)).toEqual([]);
    expect(r.applied.riotProxyUrl).toBeUndefined();
    expect(r.applied.telemetryEnabled).toBeUndefined();
    expect(r.protectedKeys).toEqual(["riotProxyUrl"]);
    expect(r.ignored).toHaveLength(5);
  });

  it("null is no value for a preference", () => {
    const r = importPrefs(JSON.stringify({ app: "draftboard", schemaVersion: 1, prefs: { accentTheme: null, compactMode: null } }));
    expect(r).toMatchObject({ ok: true, applied: {}, ignored: ["accentTheme (tipo incorrecto)", "compactMode (tipo incorrecto)"] });
  });

  it("rejects per-key type mismatches", () => {
    const r = importPrefs(
      JSON.stringify({
        app: "draftboard",
        schemaVersion: 1,
        prefs: { compactMode: "not a boolean" },
      })
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.applied).not.toHaveProperty("compactMode");
    expect(r.ignored.some((s) => s.includes("compactMode"))).toBe(true);
  });
});

describe("export -> import roundtrip", () => {
  it("preserves all non-secret, non-session prefs", () => {
    const original = mkPrefs({
      compactMode: true,
      proPlayDaysWindow: 60,
      aiCoachLanguage: "en",
      metaSource: "dpm",
      dpmTier: "platinum_plus",
    });
    const json = exportPrefsToJson(original);
    const r = importPrefs(json);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.applied.compactMode).toBe(true);
    expect(r.applied.proPlayDaysWindow).toBe(60);
    expect(r.applied.aiCoachLanguage).toBe("en");
    expect(r.applied.metaSource).toBe("dpm");
    expect(r.applied.dpmTier).toBe("platinum_plus");
  });

  it("keys exported for safekeeping are not loaded back by an import", () => {
    const original = mkPrefs({ groqApiKey: "gsk_xxx", anthropicApiKey: "sk-yyy" });
    const json = exportPrefsToJson(original, { includeSecrets: true });
    const r = importPrefs(json);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.applied).not.toHaveProperty("groqApiKey");
    expect(r.applied).not.toHaveProperty("anthropicApiKey");
    expect(r.protectedKeys).toEqual(["groqApiKey", "anthropicApiKey"]);
  });
});
