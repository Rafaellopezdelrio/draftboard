// For running the auditor's files in a block without changing them
// (vitest.audit.config.ts). Three of their cases begin with a player who is
// calmly in the lobby, and the case before leaves a game behind. Only those
// three get their 20 seconds first; every other one, P2, X16 and B12 included,
// finds the gate exactly as the previous case left it.

import { beforeEach, vi, type Mock } from "vitest";

const NEEDS_CALM = /^(P3|P4|X17) /;
/** Only for the negative controls: less calm than the app asks for. */
const ms = process.env.QA_CALM_MS ? Number(process.env.QA_CALM_MS) : undefined;

beforeEach(async (ctx) => {
  if (!NEEDS_CALM.test(ctx.task.name)) return;
  // Loaded here and not above: the setup must not load any of the app before the file under test does.
  const { invoke } = await import("@tauri-apps/api/core");
  const { calmLobby } = await import("./aiGateCalm");
  await calmLobby(invoke as unknown as Mock, ms);
  vi.clearAllMocks();
});
