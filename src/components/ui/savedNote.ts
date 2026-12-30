import type { TFunction } from "i18next";

/** "Saved 3 h ago: …" for data shown from before because a new read failed.
 * `at` null = kept by an older version, which didn't write down when. */
export function savedNote(t: TFunction, at: number | null): string {
  if (at === null) return t("savedData.undated");
  const min = Math.max(1, Math.round((Date.now() - at) / 60_000));
  const ago =
    min < 60
      ? t("simpleHome.agoMin", { n: min })
      : min < 60 * 24
        ? t("simpleHome.agoHours", { n: Math.round(min / 60) })
        : t("simpleHome.agoDays", { count: Math.round(min / (60 * 24)) });
  return t("savedData.ago", { ago });
}
