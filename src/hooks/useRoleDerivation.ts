// Two-step role derivation that runs whenever the picked/hovered
// champion or current role changes:
//
//   1. If myRole is null (Practice Tool / blind pick with no assigned
//      position) AND we have a hovered/locked champion → derive role
//      from the champion's primary role in CHAMPION_ROLES.
//
//   2. If myRole IS set but the picked champion CAN'T play that role
//      (e.g. queue assigned UTILITY but user picked Kha'Zix who's
//      JUNGLE-only) → override to the champion's primary role.
//      Without this, BuildPanel + spell coherence + matchup grid all
//      use the wrong role, producing nonsense ("Soporte pick → Ignite"
//      for a jungler) and empty build data because op.gg has no
//      support stats for Kha'Zix.
//      Only when champ select assigned no position (blind, customs: a role
//      carried from the last game). An assigned position is the player's
//      call: Sion is TOP-only in CHAMPION_ROLES, yet Sion jungle is real, and
//      overriding it fought lcuSync (role flipped TOP/JUNGLE every update).
//      Only on a new champion: leaving champ select drops the assigned
//      position before the game gives the live one (12/12: Sion JUNGLE ->
//      TOP runes while the game loaded).
//
// We don't auto-override for borderline cases like Vayne TOP — those
// are listed in CHAMPION_ROLES with both BOTTOM and TOP, so the role
// check passes. Override only fires when the role is truly impossible.

import { useEffect, useRef } from "react";
import type { ChampionDb, Role } from "../types/champion";
import { CHAMPION_ROLES } from "../data/championRoles";
import { isNoLaneMode } from "../state/draftStore";

interface Args {
  db: ChampionDb | null;
  myChampionLocked: string | null;
  myChampionIntent: string | null;
  myRole: Role | null;
  setMyRole: (role: Role | null) => void;
  /** Position champ select assigned to the local player (null in blind,
   *  customs and outside champ select). Never overridden. */
  assignedRole?: Role | null;
  /** Champ-select queue mode (e.g. "ARAM", "CHERRY"). Modes without SR
   *  lanes must keep myRole null, or every panel gets lane/jungle advice. */
  gameMode?: string | null;
}


export function useRoleDerivation({
  db,
  myChampionLocked,
  myChampionIntent,
  myRole,
  setMyRole,
  assignedRole,
  gameMode,
}: Args): void {
  // Champion whose role was last checked: the override fires on a new
  // champion only, not when the assigned position merely goes away
  // (leaving champ select, before the game gives the live one).
  const checkedChampion = useRef<string | null>(null);
  useEffect(() => {
    if (!db) return;
    if (isNoLaneMode(gameMode)) {
      // Drop a role kept from a previous SR game too.
      if (myRole) setMyRole(null);
      return;
    }
    const championKey = myChampionLocked ?? myChampionIntent;
    if (!championKey) return;
    const champ = db.champions[championKey];
    if (!champ) return;
    const allowedRoles = CHAMPION_ROLES[champ.id];
    if (!allowedRoles || allowedRoles.length === 0) return;

    const newChampion = checkedChampion.current !== championKey;
    checkedChampion.current = championKey;
    if (!myRole) {
      setMyRole(assignedRole ?? allowedRoles[0]);
      return;
    }
    if (newChampion && !assignedRole && !allowedRoles.includes(myRole)) {
      // Hard role mismatch — switch to the champion's primary role.
      setMyRole(allowedRoles[0]);
    }
  }, [myRole, myChampionLocked, myChampionIntent, db, setMyRole, assignedRole, gameMode]);
}
