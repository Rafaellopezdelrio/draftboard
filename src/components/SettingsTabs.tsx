// One "Settings" place in the side nav: Preferences, Riot config and
// Diagnostics stay their own pages, with this tab bar on top to switch.

import { useTranslation } from "react-i18next";

export type SettingsTab = "prefs" | "riot" | "diag";

interface Props {
  active: SettingsTab;
  onPick: (tab: SettingsTab) => void;
}

export function SettingsTabs({ active, onPick }: Props) {
  const { t } = useTranslation();
  const tabs: { key: SettingsTab; label: string }[] = [
    { key: "prefs", label: t("nav.preferences") },
    { key: "riot", label: t("nav.riotConfig") },
    { key: "diag", label: t("nav.diagnostics") },
  ];
  return (
    <div
      className="fixed top-0 right-0 z-[55] flex justify-center pt-5 pointer-events-none"
      style={{ left: "var(--nav-w)" }}
    >
      <div className="iv-seg pointer-events-auto" role="tablist" aria-label={t("nav.settings")}>
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={active === tab.key}
            aria-pressed={active === tab.key}
            onClick={() => onPick(tab.key)}
            className="iv-seg-key"
          >
            {tab.label}
          </button>
        ))}
      </div>
    </div>
  );
}
