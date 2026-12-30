import { loadSettings } from "./settingsRepo";

/** Riot puuid of the account the app is on; null when none is saved yet. */
export async function currentAccount(): Promise<string | null> {
  return (await loadSettings().catch(() => null))?.puuid || null;
}

/** How a coach row's owner is stored: "" when no account was set up. NULL is
 *  only for rows from before owners were kept, which belong to nobody here. */
export const ownerOf = (account: string | null): string => account ?? "";

/** SQL: rows for the archive of owner `$n`, i.e. those nobody can claim but by hand. */
export const archivedSql = (n: number) => `(account IS NULL OR (account = '' AND $${n} <> ''))`;
