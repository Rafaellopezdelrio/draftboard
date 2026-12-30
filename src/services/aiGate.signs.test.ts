// Every reliable sign of a game arms the 20 s wait again, wherever it comes from:
// the client's phase, the game's own port or what App sees. What counts is how
// many requests leave. The client, the game and the AI are local stand-ins.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";

vi.unmock("./aiGate");
const h = vi.hoisted(() => ({ http: vi.fn(), invoke: vi.fn(), silence: vi.fn() }));
vi.mock("./voiceCoach", () => ({ voiceCoach: { silence: h.silence } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("./httpClient", () => ({ httpFetch: h.http, isTauri: () => true }));
vi.mock("./termsConsent", () => ({ requireTerms: vi.fn() }));
vi.mock("./riotApi", () => ({ getRiotProxyUrl: () => null }));

const CLOSED = "LoL client lockfile not found";
const NOBODY = "error sending request for url (https://127.0.0.1:2999/liveclientdata/allgamedata)";
/** What the client and the game's port say now. An Error is a failure. */
let client: unknown;
let port: unknown;
const GAME = { activePlayer: {} };
const say = async (cmd: string) => {
  const v = cmd === "lcu_get_json" ? client : port;
  if (v instanceof Error) throw v.message;
  return v;
};

async function app(phase: string | null = null, live = false) {
  vi.resetModules();
  const { callAi } = await import("./aiProvider");
  const { useAiGate, useAiGatePoll } = await import("./aiGate");
  const ask = () =>
    callAi({ provider: "groq", apiKey: "inventada", systemPrompt: "s", userPrompt: "u" }).then(() => true, () => false);
  return {
    ask,
    mount: () => renderHook((p: { phase: string | null; live: boolean }) => {
      useAiGatePoll(0, p.phase, p.live);
      return { ai: useAiGate(), advice: useAiGate(true) };
    }, { initialProps: { phase, live } }),
  };
}
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  h.silence.mockReset();
  client = "None";
  port = new Error(NOBODY);
  h.invoke.mockReset().mockImplementation(say);
  h.http.mockReset().mockImplementation(async () => new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] })));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const OVER = ["None", "Lobby", "Matchmaking", "ReadyCheck", "ChampSelect", "EndOfGame"];

describe("the game's own port answered", () => {
  it.each(OVER)("then it goes quiet and the client says %s: 20 s with nothing sent, then it opens", async (says) => {
    const { ask } = await app();
    client = says;
    port = GAME;
    expect(await ask()).toBe(false);
    port = new Error(NOBODY);
    for (const ms of [0, 5000, 14_000]) {
      await pass(ms);
      expect(await ask()).toBe(false);
    }
    expect(h.http).not.toHaveBeenCalled();
    await pass(2000);
    expect(await ask()).toBe(true);
    expect(h.http).toHaveBeenCalledTimes(1);
  });

  it("one more answer in the middle starts the 20 s again", async () => {
    const { ask } = await app();
    port = GAME;
    await ask();
    port = new Error(NOBODY);
    await pass(15_000);
    expect(await ask()).toBe(false);
    port = GAME;
    expect(await ask()).toBe(false);
    port = new Error(NOBODY);
    await pass(15_000);
    expect(await ask()).toBe(false);
    await pass(4000);
    expect(await ask()).toBe(false);
    expect(h.http).not.toHaveBeenCalled();
    await pass(21_000);
    expect(await ask()).toBe(true);
  });

  it("a game still loading (it answers with an error) counts the same", async () => {
    const { ask } = await app();
    port = new Error("live client returned 404 Not Found");
    expect(await ask()).toBe(false);
    port = new Error(NOBODY);
    await pass(10_000);
    expect(await ask()).toBe(false);
    expect(h.http).not.toHaveBeenCalled();
  });

  it("client closed too: off until the client says it is over, not after one failed look", async () => {
    const { ask } = await app();
    client = new Error(CLOSED);
    port = GAME;
    await ask();
    port = new Error(NOBODY);
    await pass(60_000);
    expect(await ask()).toBe(false);
    expect(h.http).not.toHaveBeenCalled();
    client = "EndOfGame";
    expect(await ask()).toBe(false); // a new answer, against a port seen: it has to last too
    await pass(21_000);
    expect(await ask()).toBe(true);
  });

  it("a slow PC at startup is not a game seen: client closed, it opens after 20 s, not an hour", async () => {
    const { ask } = await app();
    client = new Error(CLOSED);
    h.invoke.mockImplementation(async (cmd: string) => {
      if (cmd !== "lcu_get_json") await new Promise((r) => setTimeout(r, 4000));
      return say(cmd);
    });
    const slow = ask();
    await pass(4100);
    expect(await slow).toBe(false);
    h.invoke.mockImplementation(say);
    await pass(10_000);
    expect(await ask()).toBe(false);
    await pass(21_000);
    expect(await ask()).toBe(true);
  });

  it("a slow look that saw the game counts although a newer one answered first", async () => {
    const { ask } = await app();
    let end!: (v: unknown) => void;
    h.invoke.mockImplementation((cmd: string) => (cmd === "lcu_get_json" ? say(cmd) : new Promise((r) => (end = r))));
    const slow = ask();
    h.invoke.mockImplementation(say);
    client = new Error("LCU GET request"); // the newer look can't tell
    expect(await ask()).toBe(false);
    end(GAME);
    expect(await slow).toBe(false);
    client = "None";
    expect(await ask()).toBe(false);
    expect(h.http).not.toHaveBeenCalled();
  });
});

describe("the client's phase alone", () => {
  it.each(OVER)("InProgress and then %s: 20 s with nothing sent, whatever the PC's clock says", async (says) => {
    const { ask } = await app();
    client = "InProgress";
    expect(await ask()).toBe(false);
    client = says;
    for (const ms of [0, 6000, 13_900]) {
      await pass(ms);
      vi.setSystemTime(Date.now() + 3_600_000);
      expect(await ask()).toBe(false);
    }
    expect(h.http).not.toHaveBeenCalled();
    await pass(200);
    expect(await ask()).toBe(true);
  });
});

describe("the app's own advice, apart from the AI", () => {
  /** A game seen by everybody, and then what the client says once it is gone. */
  async function after(says: unknown, appSays: string | null = String(says)) {
    client = "InProgress";
    port = GAME;
    const { ask, mount } = await app("InProgress", true);
    const hook = mount();
    await pass(6000);
    expect(hook.result.current).toEqual({ ai: "game", advice: "game" });
    client = says;
    port = new Error(NOBODY);
    hook.rerender({ phase: appSays, live: false });
    await pass(0);
    return { ask, hook };
  }

  it.each(["ChampSelect", "PreEndOfGame", "EndOfGame"])("%s, and nobody against it: back in a second, the AI in 20", async (says) => {
    const { ask, hook } = await after(says);
    expect(hook.result.current.advice).toBe("unknown"); // one look is not enough
    await pass(1100);
    expect(hook.result.current).toEqual({ ai: "unknown", advice: "open" });
    expect(await ask()).toBe(false);
    await pass(17_000);
    expect(await ask()).toBe(false);
    expect(h.http).not.toHaveBeenCalled();
    await pass(6000);
    expect(hook.result.current).toEqual({ ai: "open", advice: "open" });
    expect(await ask()).toBe(true);
  });

  it.each(["None", "Lobby", "Matchmaking", "ReadyCheck", "WaitingForStats"])("%s proves nothing: it waits with the AI", async (says) => {
    const { hook } = await after(says);
    await pass(18_000);
    expect(hook.result.current).toEqual({ ai: "unknown", advice: "unknown" });
    await pass(8000);
    expect(hook.result.current).toEqual({ ai: "open", advice: "open" });
  });

  it.each([
    ["App still sees the game", () => {}, { phase: "InProgress", live: false }],
    ["App's game screen is still there", () => {}, { phase: "EndOfGame", live: true }],
    ["the game's port still answers", () => { port = GAME; }, { phase: "EndOfGame", live: false }],
    ["the client doesn't answer", () => { client = new Error("LCU GET request"); }, { phase: "EndOfGame", live: false }],
    ["the client is closed", () => { client = new Error(CLOSED); }, { phase: null, live: false }],
  ])("stays off for as long as %s", async (_n, make, seen) => {
    client = "InProgress";
    const { mount } = await app("InProgress", true);
    const hook = mount();
    await pass(0);
    client = "EndOfGame";
    make();
    hook.rerender(seen as { phase: string | null; live: boolean });
    for (let i = 0; i < 12; i++) {
      await pass(5000);
      expect(hook.result.current.advice).not.toBe("open");
      expect(hook.result.current.ai).not.toBe("open");
    }
  });

  it("a replay watched from the end screen: its port failing once is not its end", async () => {
    client = "EndOfGame";
    port = GAME;
    const { mount } = await app("EndOfGame");
    const hook = mount();
    await pass(6000);
    port = new Error(NOBODY);
    await pass(15_000);
    expect(hook.result.current.advice).not.toBe("open");
    port = GAME;
    await pass(6000);
    expect(hook.result.current.advice).toBe("game");
  });

  it("the game comes back between the two looks: they don't add up", async () => {
    const { hook } = await after("EndOfGame");
    await pass(500);
    hook.rerender({ phase: "Reconnect", live: false });
    await pass(200);
    hook.rerender({ phase: "EndOfGame", live: false });
    await pass(600);
    expect(hook.result.current.advice).toBe("unknown");
    await pass(600);
    expect(hook.result.current.advice).toBe("open");
  });

  it("a slow look that saw a game closes the advice too, although a newer one saw none", async () => {
    const { hook } = await after("EndOfGame");
    await pass(1100);
    expect(hook.result.current.advice).toBe("open");
    let end!: (v: unknown) => void;
    h.invoke.mockImplementation((cmd: string) => (cmd === "lcu_get_json" ? say(cmd) : new Promise((r) => (end = r))));
    hook.rerender({ phase: "PreEndOfGame", live: false }); // looks again, and waits for the port
    h.invoke.mockImplementation(say);
    hook.rerender({ phase: "EndOfGame", live: false });
    await pass(0);
    expect(hook.result.current.advice).toBe("open");
    end(GAME);
    await pass(0);
    expect(hook.result.current).toEqual({ ai: "unknown", advice: "unknown" });
    expect(h.silence).toHaveBeenCalledTimes(1);
  });

  it("end, lobby and next draft in seconds: advice stays, the AI waits, and the next game cuts both and the voice", async () => {
    const { ask, hook } = await after("EndOfGame");
    await pass(1100);
    for (const says of ["Lobby", "Matchmaking", "ReadyCheck", "ChampSelect"]) {
      client = says;
      hook.rerender({ phase: says, live: false });
      await pass(5000);
      expect([says, hook.result.current]).toEqual([says, { ai: "unknown", advice: "open" }]);
      expect(await ask()).toBe(false);
    }
    expect(h.silence).not.toHaveBeenCalled();
    client = "InProgress";
    hook.rerender({ phase: "GameStart", live: false });
    expect(hook.result.current).toEqual({ ai: "game", advice: "game" });
    expect(h.silence).toHaveBeenCalledTimes(1);
    await pass(30_000);
    expect(hook.result.current).toEqual({ ai: "game", advice: "game" });
    expect(h.http).not.toHaveBeenCalled();
  });

  it("whatever happens, the AI is never on with the advice off, nor anything with a sign of a game", async () => {
    let seed = 2812;
    const pick = <T,>(from: T[]): T => from[(seed = (seed * 16807) % 2147483647) % from.length];
    client = "None";
    const { mount } = await app("None");
    const hook = mount();
    const seen = { ai: 0, advice: 0 };
    for (let i = 0; i < 1500; i++) {
      client = pick<unknown>(["None", "Lobby", "ChampSelect", "EndOfGame", "EndOfGame", "EndOfGame", "InProgress", "Reconnect", new Error(CLOSED), new Error("LCU GET request")]);
      port = pick<unknown>([GAME, ...Array.from({ length: 6 }, () => new Error(NOBODY))]);
      const phase = pick<string | null>([typeof client === "string" ? client : null, typeof client === "string" ? client : null, "InProgress", "Lobby"]);
      const live = port === GAME || pick([true, false, false, false, false, false]);
      hook.rerender({ phase, live });
      await pass(pick([0, 300, 1100, 5100, 26_000]));
      const { ai, advice } = hook.result.current;
      if (ai === "open") expect(advice).toBe("open");
      if (live || phase === "InProgress" || phase === "Reconnect") expect([ai, advice]).not.toContain("open");
      if (ai === "open") seen.ai++;
      if (advice === "open") seen.advice++;
    }
    expect(seen.ai).toBeGreaterThan(20);
    expect(seen.advice).toBeGreaterThan(seen.ai);
  });
});

describe("App sees the game", () => {
  it.each(["None", "Lobby"])("one frame without it, the client still saying %s: 20 s with nothing sent", async (says) => {
    client = says;
    const { ask, mount } = await app(says, true);
    const hook = mount();
    await pass(0);
    expect(await ask()).toBe(false);
    hook.rerender({ phase: says, live: false });
    await pass(0);
    expect(await ask()).toBe(false);
    await pass(12_000);
    expect(await ask()).toBe(false);
    hook.rerender({ phase: says, live: true }); // back: it starts again
    await pass(0);
    hook.rerender({ phase: says, live: false });
    await pass(12_000);
    expect(await ask()).toBe(false);
    expect(h.http).not.toHaveBeenCalled();
    await pass(16_000);
    expect(await ask()).toBe(true);
  });

  it("App stops seeing Reconnect and the client says None: the 20 s count from then", async () => {
    client = "Reconnect";
    const { ask, mount } = await app("Reconnect");
    const hook = mount();
    await pass(4000);
    client = "None"; // the client changed first; App hears it 5 s later, at most
    await pass(23_000);
    expect(await ask()).toBe(false);
    hook.rerender({ phase: "None", live: false });
    await pass(18_000);
    expect(await ask()).toBe(false);
    expect(h.http).not.toHaveBeenCalled();
    await pass(6000);
    expect(await ask()).toBe(true);
  });

  it("the PC's clock set back an hour: still 20 s, not an hour", async () => {
    const { ask } = await app();
    port = GAME;
    await ask();
    port = new Error(NOBODY);
    vi.setSystemTime(Date.now() - 3_600_000);
    expect(await ask()).toBe(false);
    await pass(15_000);
    expect(await ask()).toBe(false);
    expect(h.http).not.toHaveBeenCalled();
    await pass(6000);
    expect(await ask()).toBe(true);
  });

  it("signs that take turns (port, App, phase) never add up to a safe moment", async () => {
    const { ask, mount } = await app(null, false);
    const hook = mount();
    for (let i = 0; i < 4; i++) {
      port = GAME;
      await pass(5000);
      port = new Error(NOBODY);
      await pass(10_000);
      expect(await ask()).toBe(false);
      hook.rerender({ phase: "None", live: true });
      await pass(5000);
      hook.rerender({ phase: "None", live: false });
      await pass(10_000);
      expect(await ask()).toBe(false);
      client = "Reconnect";
      await pass(5000);
      client = "None";
      await pass(10_000);
      expect(await ask()).toBe(false);
    }
    expect(h.http).not.toHaveBeenCalled();
  });
});
