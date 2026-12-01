// Update channel (stable / beta). Shown to every player in Preferences;
// the developer Riot page reuses the picker.

import { useTranslation } from "react-i18next";
import { usePrefsStore } from "../../state/prefsStore";

/** Update channel picker. Stable (default) = vetted releases only.
 * Beta = opt-in to pre-release builds for early access (may have bugs).
 * appUpdater reads `prefs.updateChannel` on every check + selects the
 * matching manifest URL — flipping this triggers a new check on next
 * mount of useUpdateCheck. */
export function UpdateChannelPicker() {
  const { t } = useTranslation();
  const channel = usePrefsStore((s) => s.prefs.updateChannel);
  const setPref = usePrefsStore((s) => s.set);
  return (
    <select
      value={channel}
      onChange={(e) =>
        setPref("updateChannel", e.target.value as "stable" | "beta")
      }
      aria-label={t("settings.updateChannel")}
      className="iv-btn w-full h-9 px-3 text-[13px] text-white"
    >
      <option value="stable">{t("settings.stableOption")}</option>
      <option value="beta">{t("settings.betaOption")}</option>
    </select>
  );
}

export function UpdateChannelField() {
  const { t } = useTranslation();
  return (
    <section>
      <h3 className="text-xs uppercase tracking-wide text-white/50 mb-2">{t("settings.updateChannel")}</h3>
      <UpdateChannelPicker />
      <p className="text-xs text-white/50 mt-1.5">{t("settings.updateChannelHint")}</p>
    </section>
  );
}
