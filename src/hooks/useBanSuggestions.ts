// Ban suggestions for your role: your worst matchups, the meta and the
// rivals' mains (same inputs as BanSuggestionsPanel).

import { useEffect, useState } from "react";
import type { ChampionDb, Role } from "../types/champion";
import { personalMatchupsByRole, type PersonalMatchupStat } from "../services/matchRepo";
import { suggestBans, type BanSuggestion } from "../engine/banEngine";
import { useEnemyMains } from "./useEnemyMains";

export function useBanSuggestions(args: {
  db: ChampionDb;
  role: Role | null;
  bannedKeys: string[];
  pickedKeys: string[];
  enemySummonerIds: number[];
  enemyKeys: string[];
  limit?: number;
}): BanSuggestion[] {
  const { db, role, bannedKeys, pickedKeys, enemySummonerIds, enemyKeys, limit = 3 } = args;
  const [matchups, setMatchups] = useState<PersonalMatchupStat[]>([]);
  const enemyMains = useEnemyMains(enemySummonerIds);
  useEffect(() => {
    let alive = true;
    if (!role) setMatchups([]);
    else void personalMatchupsByRole(role).then((m) => alive && setMatchups(m));
    return () => {
      alive = false;
    };
  }, [role]);
  if (!role) return [];
  return suggestBans({ db, role, matchups, bannedKeys, pickedKeys, enemyMains, enemyKeys, limit });
}
