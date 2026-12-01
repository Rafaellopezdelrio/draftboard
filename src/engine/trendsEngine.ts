import type { MatchRow } from "../services/matchRepo";
import { i18n } from "../i18n";

function avgKda(ms: MatchRow[]): number {
  if (ms.length === 0) return 0;
  const sum = ms.reduce(
    (a, m) => a + (m.kills + m.assists) / Math.max(1, m.deaths),
    0
  );
  return sum / ms.length;
}
function avgDeathsPerMin(ms: MatchRow[]): number {
  if (ms.length === 0) return 0;
  const sum = ms.reduce((a, m) => a + m.deaths / (m.durationSec / 60), 0);
  return sum / ms.length;
}
function avgCspm(ms: MatchRow[]): number {
  if (ms.length === 0) return 0;
  const sum = ms.reduce((a, m) => a + m.cs / (m.durationSec / 60), 0);
  return sum / ms.length;
}

export interface WeakestArea {
  category: string;
  detail: string;
}

export function detectWeakestArea(matches: MatchRow[]): WeakestArea | null {
  if (matches.length < 5) return null;
  const dps = matches.filter((m) => m.position !== "UTILITY");
  // Junglers farm camps, not waves: their baseline sits about 1 CS/min lower.
  const cspmTarget =
    dps.reduce((a, m) => a + (m.position === "JUNGLE" ? 4.5 : 5.5), 0) /
    Math.max(1, dps.length);
  if (dps.length >= 5 && avgCspm(dps) < cspmTarget) {
    return {
      category: i18n.t("trends.weak.farming"),
      detail: i18n.t("trends.weak.farmingDetail", { v: avgCspm(dps).toFixed(1) }),
    };
  }
  if (avgKda(matches) < 1.5) {
    return {
      category: i18n.t("trends.weak.deaths"),
      detail: i18n.t("trends.weak.kdaDetail", { v: avgKda(matches).toFixed(2) }),
    };
  }
  if (avgDeathsPerMin(matches) > 0.3) {
    return {
      category: i18n.t("trends.weak.deaths"),
      detail: i18n.t("trends.weak.dpmDetail", { v: avgDeathsPerMin(matches).toFixed(2) }),
    };
  }
  return null;
}
