// Blind picks for the player's lane (engine/blindPicks): the candidates from
// the meta list, then op.gg's matchups for each (worst counter) and the duo
// stats of each ally already picked (synergy).
import { useEffect, useState } from "react";
import type { ChampionDb, Role } from "../types/champion";
import {
  blindCandidates,
  rankBlindPicks,
  worstMatchup,
  type BlindPick,
  type CounterCheck,
  type DuoRow,
} from "../engine/blindPicks";
import { fetchOpggMatchups } from "../services/opggMatchups";
import { fetchOpggSynergies } from "../services/opggSynergies";

export interface PickedAlly {
  key: string;
  role: Role;
}

/** null while loading or when off; the list otherwise. */
export function useBlindPicks(
  db: ChampionDb | null,
  role: Role | null,
  takenKeys: string[],
  allies: PickedAlly[],
  enabled: boolean
): BlindPick[] | null {
  const [picks, setPicks] = useState<BlindPick[] | null>(null);
  // Strings so the effect reruns on real changes, not on new array identities.
  const taken = takenKeys.join(",");
  const allyKey = allies.map((a) => `${a.key}:${a.role}`).join(",");

  useEffect(() => {
    if (!db || !role || !enabled) {
      setPicks(null);
      return;
    }
    let cancelled = false;
    const cands = blindCandidates(db.meta, role, new Set(taken ? taken.split(",") : []));
    const pickedAllies = allyKey
      ? allyKey.split(",").map((s) => {
          const [key, r] = s.split(":");
          return { key, role: r as Role };
        })
      : [];
    void (async () => {
      const counters = new Map<string, CounterCheck | null>();
      const worst = await Promise.all(
        cands.map(async (c) => {
          const champ = db.champions[c.championKey];
          return champ ? worstMatchup(await fetchOpggMatchups(champ.id, role)) : null;
        })
      );
      cands.forEach((c, i) => counters.set(c.championKey, worst[i]));
      const duoLists = await Promise.all(
        pickedAllies.map(async (a) => {
          const champ = db.champions[a.key];
          const rows = champ ? await fetchOpggSynergies(champ.id, a.role, role) : [];
          return rows.map<DuoRow>((r) => ({ allyKey: a.key, championKey: String(r.championId), winRate: r.winRate }));
        })
      );
      if (!cancelled) setPicks(rankBlindPicks(cands, counters, duoLists.flat()));
    })();
    return () => {
      cancelled = true;
    };
  }, [db, role, enabled, taken, allyKey]);

  return picks;
}
