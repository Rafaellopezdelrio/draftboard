// Only for tests with the real aiGate. The gate remembers the last sign of a
// game, as it must, and the tests of one file share it: a test that needs the
// AI on first has to go through the calm a player would, not skip it.

import { vi, type Mock } from "vitest";
import { requireAiGate } from "../services/aiGate";

/** What the app asks for after any sign of a game (SETTLES_MS in aiGate.ts). */
export const CALM_MS = 20_000;

/** The client in the lobby, nobody on the game's port and `ms` going by, all
 * simulated. Nothing is reset or opened by hand: the gate decides, as always. */
export async function calmLobby(invoke: Mock, ms = CALM_MS): Promise<void> {
  const was = invoke.getMockImplementation();
  const look = () => requireAiGate().catch(() => {});
  vi.useFakeTimers();
  try {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "lcu_get_json") return "Lobby";
      throw Error("error sending request");
    });
    await look();
    vi.advanceTimersByTime(ms);
    await look();
  } finally {
    vi.useRealTimers();
    if (was) invoke.mockImplementation(was);
    else invoke.mockReset();
  }
}
