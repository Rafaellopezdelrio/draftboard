// "Changed: Bone Plating -> Second Wind (lots of poke)": what the applied rune
// page swaps for the enemy team, with Riot's own rune names and icons.

import { useEffect, useReducer } from "react";
import { useTranslation } from "react-i18next";
import type { RuneChange } from "../../engine/runeAdvice";
import { getPerkName, subscribeToPerkIcons } from "../../services/perkIcons";
import { PerkIcon } from "./icons";

export function RuneChanges({ changes }: { changes: RuneChange[] }) {
  const { t } = useTranslation();
  const [, loaded] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribeToPerkIcons(loaded), []);
  if (changes.length === 0) return null;
  const name = (id: number) => getPerkName(id) ?? t("build.perkFallback", { id });
  return (
    <div className="rounded-md border border-good/30 bg-good/5 p-2" data-testid="rune-changes">
      <p className="text-[10px] uppercase tracking-wide text-good font-semibold mb-1">{t("build.runeChangeTitle")}</p>
      <ul className="space-y-1">
        {changes.map((c) => (
          <li key={`${c.from}-${c.to}`} className="flex items-center gap-1.5 text-[11px] text-white/80 leading-tight">
            <PerkIcon id={c.from} small />
            <span className="text-white/40">→</span>
            <PerkIcon id={c.to} small />
            <span>{t("build.runeChange", { from: name(c.from), to: name(c.to), why: t(c.reasonKey) })}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
