// One ability (Q/W/E/R) with its real icon and the key on a corner badge;
// the plain letter until Data Dragon's champion data has loaded.

import { useEffect, useReducer } from "react";
import { getChampionSpells, spellIconUrl, subscribeToChampionSpells } from "../../services/championSpells";

const SLOT: Record<string, number> = { Q: 0, W: 1, E: 2, R: 3 };

export function SkillIcon({ letter, championId, patch }: { letter: string; championId: string; patch: string }) {
  const [, loaded] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribeToChampionSpells(loaded), []);
  const spell = getChampionSpells(patch, championId)?.spells[SLOT[letter] ?? -1];
  return (
    <span className="relative inline-flex w-7 h-7 shrink-0" title={spell ? `${letter}: ${spell.name}` : letter} data-testid="skill-icon">
      {spell ? (
        <img src={spellIconUrl(patch, spell.image)} alt={spell.name} className="w-7 h-7 rounded-md border border-border-subtle" />
      ) : (
        <span className="w-7 h-7 rounded-md bg-blue-500/15 text-blue-300 text-sm font-bold grid place-items-center">{letter}</span>
      )}
      {spell && (
        <span className="absolute -bottom-1 -right-1 text-[9px] font-bold bg-bg text-white rounded px-0.5 leading-tight ring-1 ring-border-subtle">
          {letter}
        </span>
      )}
    </span>
  );
}
