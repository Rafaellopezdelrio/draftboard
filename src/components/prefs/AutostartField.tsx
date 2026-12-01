// "Start with Windows" toggle. Not a regular pref because the source of
// truth is the Windows registry, not our SQLite prefsStore — we read it
// on mount and re-read after every flip so the UI reflects the actual
// OS state even if another process (uninstaller, registry cleaner)
// changed it.

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Toggle } from "./Toggle";
import {
  disableAutostart,
  enableAutostart,
  isAutostartEnabled,
} from "../../services/autostart";

export function AutostartField() {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    isAutostartEnabled().then(setEnabled);
  }, []);

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (enabled) await disableAutostart();
      else await enableAutostart();
      const next = await isAutostartEnabled();
      setEnabled(next);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <h3 className="text-xs uppercase tracking-wide text-white/50 mb-2">
        {t("prefs.autostart.title")}
      </h3>
      <div className="-mx-3">
        <Toggle
          label={
            busy
              ? `${t("prefs.autostart.toggle")} · ${t("prefs.autostart.applying")}`
              : t("prefs.autostart.toggle")
          }
          detail={t("prefs.autostart.desc")}
          checked={!!enabled}
          onChange={() => {
            if (enabled !== null) void toggle();
          }}
        />
      </div>
    </section>
  );
}
