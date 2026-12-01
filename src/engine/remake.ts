// Remakes: games that ended in the first minutes because someone never
// loaded in (or a similar failure). Like the LoL client, they count as
// neither a win nor a loss: shown grey and left out of win rates, streaks
// and averages. A known duration under five minutes is a remake (no normal
// surrender can end a game that early).

/** Games shorter than this (seconds) are remakes. */
export const REMAKE_SEC = 300;

export type GameResult = "win" | "loss" | "remake";

/** True for a remake. Duration 0 means "unknown", not a remake. */
export function isRemake(m: { durationSec: number }): boolean {
  return m.durationSec > 0 && m.durationSec < REMAKE_SEC;
}

export function resultOf(m: { win: boolean; durationSec: number }): GameResult {
  return isRemake(m) ? "remake" : m.win ? "win" : "loss";
}

/** The games that count for wins, losses and averages. */
export function played<T extends { durationSec: number }>(games: T[]): T[] {
  return games.filter((m) => !isRemake(m));
}
