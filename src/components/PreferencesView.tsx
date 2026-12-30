// Preferences page — every toggle, preset and provider key, laid out
// like the other pages: header with search, quick-start presets, a
// section index on the left and one card per section. Heavy lifting
// (section fields, data tables) lives in src/components/prefs/*.

import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Search, X } from "lucide-react";
import { DEFAULT_PREFS, usePrefsStore } from "../state/prefsStore";
import { useEscape } from "../hooks/useKeyboardShortcuts";
import { useFocusTrap } from "../hooks/useFocusTrap";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import {
  SECTIONS,
  PRESETS,
  matchesQuery,
  type BoolPrefKey,
  type Preset,
} from "./prefs/prefsConfig";
import { Toggle } from "./prefs/Toggle";
import { AutostartField } from "./prefs/AutostartField";
import { RiotProxyField } from "./prefs/RiotProxyField";
import { MetaSourceField } from "./prefs/MetaSourceField";
import { ThemeAccentField } from "./prefs/ThemeAccentField";
import { AnthropicKeyField } from "./prefs/AnthropicKeyField";
import { VoicePickerField } from "./prefs/VoicePickerField";
import { UpdateChannelField } from "./prefs/UpdateChannelField";
import { RecoveryField } from "./prefs/RecoveryField";

const PREFS_TITLE_ID = "preferences-view-title";
const GENERAL_ID = "prefs-general";
const RECOVERY = { label: "recovery.sectionTitle", detail: "recovery.sectionDetail" };

interface Props {
  onClose: () => void;
  onOpenRecovery: () => void;
}

export function PreferencesView({ onClose, onOpenRecovery }: Props) {
  const { t } = useTranslation();
  useEscape(onClose);
  const { prefs, set, reset } = usePrefsStore();
  const [query, setQuery] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);

  // Filter sections by query. If a section has zero matching items, we
  // hide it entirely so the user sees a focused result list.
  const visibleSections = useMemo(() => {
    if (!query.trim()) return SECTIONS;
    return SECTIONS.map((sec) => ({
      ...sec,
      items: sec.items.filter((it) => matchesQuery(it, query, t)),
    })).filter((sec) => sec.items.length > 0);
  }, [query, t]);

  const showRecovery = matchesQuery(RECOVERY, query, t);

  // Apply a preset: write each declared key, leave the rest alone. We
  // await each set() so the SQLite-backed persistence finishes before
  // the user closes the page.
  const applyPreset = async (preset: Preset) => {
    for (const [key, value] of Object.entries(preset.values)) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await set(key as any, value as any);
    }
  };

  const disableAllLcuAuto = async () => {
    const keys: BoolPrefKey[] = [
      "autoApplyRunes",
      "autoApplyOnHover",
      "autoApplySpells",
      "autoApplyItemSet",
    ];
    for (const k of keys) await set(k, false);
  };

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(dialogRef, true);

  // Jump to a section card from the left index.
  const jump = (id: string) =>
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  const indexRow =
    "w-full text-left min-h-8 px-3 rounded-md text-[13px] text-white/60 hover:text-white hover:bg-white/[0.035] leading-tight py-1.5 transition-colors";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={PREFS_TITLE_ID}
      className="fixed inset-0 z-50 iv-page overflow-y-auto"
    >
      <div ref={dialogRef} className="animate-fade-in max-w-[1040px] mx-auto px-6 py-6">
        {/* Header: title, search, reset, done */}
        <div className="flex items-end justify-between gap-4 flex-wrap mb-5">
          <div>
            <h2 id={PREFS_TITLE_ID} className="text-[24px] font-semibold text-white leading-tight">
              {t("preferences.title")}
            </h2>
            <p className="text-[13px] text-white/50 mt-1">{t("preferences.subtitle")}</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-white/40" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("preferences.searchPlaceholder")}
                className="iv-btn h-9 w-[260px] pl-8 pr-8 text-[13px] text-white placeholder:text-white/40 outline-none focus:ring-1 focus:ring-accent"
              />
              {query && (
                <button
                  onClick={() => setQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-white/40 hover:text-white/70"
                  aria-label={t("preferences.clearSearch")}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button
              onClick={() => setConfirmReset(true)}
              className="iv-btn h-9 px-3 text-[13px] text-white/60 hover:text-bad"
            >
              {t("preferences.resetAll")}
            </button>
            <button onClick={onClose} className="iv-primary h-9 px-4 text-[13px] font-semibold">
              {t("preferences.done")}
            </button>
          </div>
        </div>

        {/* Presets — hidden during search to keep results focused */}
        {!query && (
          <section className="mb-5">
            <p className="text-[11px] uppercase tracking-widest text-white/40 mb-2">
              {t("preferences.presetsLabel")}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  onClick={() => applyPreset(p)}
                  className="iv-panel text-left px-4 py-3 hover:brightness-125 transition"
                  title={t(p.description)}
                >
                  <p className="text-[14px] font-semibold text-white">{t(p.label)}</p>
                  <p className="text-[12px] text-white/50 mt-0.5 leading-snug">{t(p.description)}</p>
                </button>
              ))}
            </div>
          </section>
        )}

        <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-5 items-start">
          {/* Section index */}
          {!query && (
            <nav aria-label={t("preferences.sectionsNav")} className="hidden md:block sticky top-6 space-y-0.5">
              <button onClick={() => jump(GENERAL_ID)} className={indexRow}>
                {t("preferences.general")}
              </button>
              {SECTIONS.map((sec) => (
                <button key={sec.title} onClick={() => jump(sec.title)} className={indexRow}>
                  {t(sec.title)}
                </button>
              ))}
              <button onClick={() => jump(RECOVERY.label)} className={indexRow}>
                {t(RECOVERY.label)}
              </button>
            </nav>
          )}

          <div className={`space-y-4 min-w-0 ${query ? "md:col-span-2" : ""}`}>
            {!query && (
              <section id={GENERAL_ID} className="iv-panel p-4 space-y-5 scroll-mt-6">
                <h3 className="text-[15px] font-semibold text-white">{t("preferences.general")}</h3>
                <AutostartField />
                <UpdateChannelField />
                <ThemeAccentField />
                <MetaSourceField />
                {/* Only shown when the address was changed: normal users never need it. */}
                {prefs.riotProxyUrl !== DEFAULT_PREFS.riotProxyUrl && <RiotProxyField />}
              </section>
            )}
            {visibleSections.map((sec) => (
              <section key={sec.title} id={sec.title} className="iv-panel p-2 scroll-mt-6">
                <div className="flex items-center justify-between gap-3 px-3 pt-2 pb-1">
                  <h3 className="text-[15px] font-semibold text-white">{t(sec.title)}</h3>
                  {sec.title === "prefsConfig.sections.lcuAuto" && !query && (
                    <button
                      onClick={disableAllLcuAuto}
                      className="text-[12px] text-bad/80 hover:text-bad"
                      title={t("preferences.disableAllTitle")}
                    >
                      {t("preferences.disableAll")}
                    </button>
                  )}
                </div>
                <div className="divide-y divide-[var(--line)]">
                  {sec.items.map((item) => (
                    <Toggle
                      key={item.key}
                      label={t(item.label)}
                      detail={item.detail ? t(item.detail) : undefined}
                      danger={item.danger}
                      checked={prefs[item.key] as boolean}
                      onChange={(v) => set(item.key, v)}
                    />
                  ))}
                </div>
                {sec.title === "prefsConfig.sections.voiceCoach" && (
                  <div className="px-3 pb-2 pt-1">
                    <VoicePickerField />
                  </div>
                )}
                {sec.title === "prefsConfig.sections.aiCoach" && !query && (
                  <div className="px-3 pb-2 pt-3">
                    <AnthropicKeyField />
                  </div>
                )}
              </section>
            ))}
            {showRecovery && (
              <section id={RECOVERY.label} className="iv-panel p-4 scroll-mt-6">
                <h3 className="text-[15px] font-semibold text-white">{t(RECOVERY.label)}</h3>
                <p className="text-[13px] text-white/60 mt-1">{t(RECOVERY.detail)}</p>
                <RecoveryField onOpen={onOpenRecovery} />
              </section>
            )}
            {visibleSections.length === 0 && !showRecovery && (
              <p className="text-sm text-white/40 italic text-center py-6">
                {t("preferences.noResults", { query })}
              </p>
            )}
          </div>
        </div>
      </div>
      {confirmReset && (
        <ConfirmDialog
          title={t("preferences.confirmResetTitle")}
          message={t("preferences.confirmResetMsg")}
          confirmLabel={t("preferences.confirmResetLabel")}
          destructive
          onConfirm={() => {
            reset();
            setConfirmReset(false);
          }}
          onCancel={() => setConfirmReset(false)}
        />
      )}
    </div>
  );
}
