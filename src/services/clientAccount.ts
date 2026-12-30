// Whose data the LoL client is giving: it always answers for the player logged
// in, who may not be the app's account (a smurf Riot couldn't be asked about yet).

import { getCurrentSummoner } from "./lcuService";
import type { StoredSettings } from "./settingsRepo";

type SavedAccount = Pick<StoredSettings, "puuid" | "riotIdName" | "riotIdTag"> | null;

export const sameText = (a: string | undefined, b: string | undefined) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether the player logged into the client is the saved account. One saved
 * without a name can't be checked, so nothing is taken as its own; with no
 * account saved at all there is nobody to mix it up with. */
export function isClientAccount(saved: SavedAccount, me: { gameName?: string; tagLine?: string } | null): boolean {
  if (!saved?.riotIdName) return !saved?.puuid;
  return sameText(saved.riotIdName, me?.gameName) && sameText(saved.riotIdTag, me?.tagLine);
}

/** What the client says about the saved account; null when it is on another one
 * or doesn't say which. Checked before and after: someone may log in meanwhile,
 * and out again, which only the session tells. */
export async function fromMyClient<T>(saved: SavedAccount, read: () => Promise<T>): Promise<T | null> {
  if (!saved?.riotIdName) return saved?.puuid ? null : read();
  const before = await getCurrentSummoner().catch(() => null);
  if (!isClientAccount(saved, before)) return null;
  const value = await read();
  const after = await getCurrentSummoner().catch(() => null);
  return isClientAccount(saved, after) && after?.session === before?.session ? value : null;
}
