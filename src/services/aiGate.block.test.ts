// Several sessions one after another in the same process: the gate keeps what
// the one before saw. These go in order and leave their game behind on purpose.
vi.unmock("./aiGate");
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";

const m = vi.hoisted(() => ({ invoke: vi.fn(), http: vi.fn(), silence: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: m.invoke }));
vi.mock("./httpClient", () => ({ httpFetch: m.http, isTauri: () => true }));
vi.mock("./voiceCoach", () => ({ voiceCoach: { silence: m.silence } }));
vi.mock("./reports", () => ({ trackFeature: vi.fn() }));
vi.mock("./riotApi", () => ({ getRiotProxyUrl: () => "https://qa.invalid" }));

import { callAi } from "./aiProvider";
import { requireAiGate, useAiGatePoll } from "./aiGate";
import { CALM_MS, calmLobby } from "../test/aiGateCalm";

const ask = () => callAi({ provider: "groq", apiKey: "", systemPrompt: "test", userPrompt: "test" });
const client = (phase: string) =>
  m.invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "lcu_get_json") return phase;
    throw Error("error sending request");
  });

/** What a previous case can leave behind. */
const LEFT_BY: Record<string, () => Promise<void>> = {
  "a game in the client": async () => { client("InProgress"); await expect(requireAiGate()).rejects.toThrow(); },
  "Reconnect": async () => { client("Reconnect"); await expect(requireAiGate()).rejects.toThrow(); },
  "only the game's port": async () => {
    m.invoke.mockImplementation(async (cmd: string) => (cmd === "lcu_get_json" ? "None" : { activePlayer: {} }));
    await expect(requireAiGate()).rejects.toThrow();
  },
  "App seeing a game until it closed": async () => {
    client("None");
    const h = renderHook(() => useAiGatePoll(0, "Reconnect", false));
    await act(async () => {});
    h.unmount();
  },
};

describe("AI gate, one session after another", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.http.mockImplementation(async () => new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] })));
  });

  describe.each(Object.keys(LEFT_BY))("after %s", (left) => {
    it("a lobby right away sends nothing", async () => {
      await LEFT_BY[left]();
      client("Lobby");
      await expect(ask()).rejects.toThrow();
      expect(m.http).not.toHaveBeenCalled();
    });

    it.each([0, 6_000, 19_000, CALM_MS - 1])("nor with %i ms of calm", async (ms) => {
      await LEFT_BY[left]();
      await calmLobby(m.invoke, ms);
      client("Lobby");
      await expect(ask()).rejects.toThrow();
      expect(m.http).not.toHaveBeenCalled();
    });

    it("with the whole calm it does, once", async () => {
      await LEFT_BY[left]();
      await calmLobby(m.invoke);
      client("Lobby");
      await ask();
      expect(m.http).toHaveBeenCalledTimes(1);
    });
  });

  it("the calm is not a pass: a game that begins right after it blocks at once", async () => {
    await calmLobby(m.invoke);
    client("InProgress");
    await expect(ask()).rejects.toThrow();
    client("Lobby");
    await expect(ask()).rejects.toThrow();
    expect(m.http).not.toHaveBeenCalled();
  });

  it("two halves with a sign in between are not a calm", async () => {
    await LEFT_BY["Reconnect"]();
    await calmLobby(m.invoke, CALM_MS - 1);
    await LEFT_BY["only the game's port"]();
    await calmLobby(m.invoke, CALM_MS - 1);
    client("Lobby");
    await expect(ask()).rejects.toThrow();
    expect(m.http).not.toHaveBeenCalled();
  });
});
