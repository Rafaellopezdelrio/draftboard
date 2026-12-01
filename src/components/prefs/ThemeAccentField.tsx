// Brand colour: any HTML hex code typed in a box, or picked with the
// system colour picker. useThemeAccent applies it at once, no reload.

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePrefsStore } from "../../state/prefsStore";
import { DEFAULT_ACCENT, parseAccent } from "../../services/accentColor";

const FULL = /^#?[0-9a-f]{6}$/i;

export function ThemeAccentField() {
  const { t } = useTranslation();
  const saved = usePrefsStore((s) => s.prefs.accentTheme);
  const set = usePrefsStore((s) => s.set);
  const current = parseAccent(saved) ?? DEFAULT_ACCENT;
  const [text, setText] = useState(current);
  // Follow the saved colour (prefs load late, picker, reset).
  useEffect(() => setText(current), [current]);

  const save = (value: string) => {
    const c = parseAccent(value);
    if (c && c !== current) void set("accentTheme", c);
    return c;
  };
  const valid = parseAccent(text) !== null;

  return (
    <section>
      <h3 className="text-xs uppercase tracking-wide text-white/50 mb-2">
        {t("prefs.theme.title")}
      </h3>
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={current}
          onChange={(e) => save(e.target.value)}
          aria-label={t("prefs.theme.picker")}
          title={t("prefs.theme.picker")}
          className="w-9 h-9 p-0.5 rounded cursor-pointer bg-transparent border border-border-subtle"
        />
        <input
          type="text"
          value={text}
          // A full code applies while typing; "#abc" waits for the box to lose focus.
          onChange={(e) => {
            setText(e.target.value);
            if (FULL.test(e.target.value.trim())) save(e.target.value);
          }}
          onBlur={() => setText(save(text) ?? current)}
          spellCheck={false}
          maxLength={7}
          placeholder={DEFAULT_ACCENT}
          aria-label={t("prefs.theme.code")}
          aria-invalid={!valid}
          className={`w-28 bg-bg text-white text-sm font-mono px-2 py-1.5 rounded border ${
            valid ? "border-border-subtle" : "border-bad"
          }`}
        />
        <button
          type="button"
          onClick={() => save(DEFAULT_ACCENT)}
          disabled={current === DEFAULT_ACCENT}
          className="iv-btn text-xs px-2.5 py-1.5 disabled:opacity-40"
        >
          {t("prefs.theme.reset")}
        </button>
      </div>
      <p className={`text-[11px] mt-2 ${valid ? "text-white/40" : "text-bad"}`}>
        {valid ? t("prefs.theme.desc") : t("prefs.theme.invalid")}
      </p>
    </section>
  );
}
