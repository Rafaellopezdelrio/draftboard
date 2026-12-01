// Single labelled switch row used throughout PreferencesView.
// The real checkbox (role="switch") stays for screen readers and tests;
// a pill drawn next to it shows the state in the app's look.

import { useTranslation } from "react-i18next";

interface Props {
  label: string;
  detail?: string;
  danger?: boolean;
  checked: boolean;
  onChange: (v: boolean) => void;
}

export function Toggle({ label, detail, danger, checked, onChange }: Props) {
  const { t } = useTranslation();
  const labelId = `pref-${label.replace(/\W+/g, "-").toLowerCase()}`;
  const detailId = detail ? `${labelId}-detail` : undefined;
  return (
    <label
      className="flex items-center gap-4 px-3 py-2.5 rounded-md hover:bg-white/[0.03] cursor-pointer transition-colors"
      htmlFor={labelId}
    >
      <div className="flex-1 min-w-0">
        <p className={`text-[13px] font-medium ${danger ? "text-meh" : "text-white"}`}>
          {label}
          {danger && (
            <span className="ml-2 text-[11px] text-meh" aria-label={t("prefs.toggle.advancedAria")}>
              ⚠️ {t("prefs.toggle.advanced")}
            </span>
          )}
        </p>
        {detail && (
          <p id={detailId} className="text-[12px] text-white/50 mt-0.5 leading-snug">
            {detail}
          </p>
        )}
      </div>
      <input
        id={labelId}
        type="checkbox"
        role="switch"
        aria-checked={checked}
        aria-describedby={detailId}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className="relative shrink-0 w-9 h-5 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent"
        style={{
          background: checked ? "var(--color-accent)" : "rgba(255,255,255,0.14)",
          boxShadow: checked ? "none" : "inset 0 0 0 1px rgba(255,255,255,0.08)",
        }}
      >
        <span
          className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full shadow transition-transform ${checked ? "bg-white" : "bg-white/60"} ${
            checked ? "translate-x-4" : ""
          }`}
        />
      </span>
    </label>
  );
}
