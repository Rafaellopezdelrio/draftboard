import { useTranslation } from "react-i18next";

// Both the check and installation use Tauri's configured stable manifest.
// Ignore legacy beta preferences until a separate channel is available.
export function UpdateChannelPicker() {
  const { t } = useTranslation();
  return (
    <select disabled value="stable" aria-label={t("settings.updateChannel")}
      className="iv-btn w-full h-9 px-3 text-[13px] text-white">
      <option value="stable">{t("settings.stableOption")}</option>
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
