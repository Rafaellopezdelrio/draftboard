// No AI advice while a game runs, nor while nobody can tell. Everything here is
// a local stand-in: the LoL client, the running game and the AI. What counts is
// how many requests try to leave.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { act, renderHook } from "@testing-library/react";

vi.unmock("./aiGate");

const http = vi.fn();
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: (...a: unknown[]) => http(...a) }));

const CLOSED = "LoL client lockfile not found";
const NOBODY = "error sending request for url (https://127.0.0.1:2999/liveclientdata/allgamedata)";
/** A phase name, or an Error the client's side fails with. */
let client: unknown = "None";
/** What the game's own port says; an Error when it fails. */
let live: unknown = new Error(NOBODY);
const answer = async (cmd: string) => {
  const say = cmd === "lcu_get_json" ? client : cmd === "live_client_all_game_data" ? live : null;
  if (say instanceof Error) throw say.message;
  return say;
};
const invoke = vi.fn(answer);
vi.mock("@tauri-apps/api/core", () => ({ invoke: (cmd: string) => invoke(cmd) }));

const saved = vi.fn(async () => ({ lastInsertId: 1, rowsAffected: 1 }));
vi.mock("../db/client", () => ({
  isTauri: () => true,
  getDb: async () => ({ select: async () => [], execute: saved }),
}));

let proxy: string | null = null;
vi.mock("./riotApi", () => ({ getRiotProxyUrl: () => proxy }));

const ANSWER = {
  choices: [{ message: { content: "- Un consejo" } }],
  content: [{ type: "text", text: "- Un consejo" }],
  candidates: [{ content: { parts: [{ text: "- Un consejo" }] } }],
};
const res = (status: number, body: unknown) => ({
  status,
  ok: status < 300,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

/** Fresh modules each time: the gate remembers the last game it saw. */
async function app() {
  vi.resetModules();
  const { callAi } = await import("./aiProvider");
  const { generateMatchupTips } = await import("./aiMatchupTips");
  const { getChampionTips } = await import("./championTips");
  const ask = (provider: "groq" | "anthropic" | "gemini" = "groq") =>
    callAi({ provider, apiKey: "inventada", systemPrompt: "s", userPrompt: "u" });
  const matchup = () =>
    generateMatchupTips({
      provider: "groq", apiKey: "inventada", championA: 103, championAName: "Ahri",
      championB: 134, championBName: "Syndra", position: "MIDDLE", patch: "16.24",
    });
  const tips = () =>
    getChampionTips({ provider: "groq", apiKey: "inventada", championId: 103, championName: "Ahri", role: "MIDDLE", patch: "16.24" });
  return { ask, matchup, tips };
}

const GAME = { gameData: { gameTime: 60 }, allPlayers: [] };
const WATCHING = { ...GAME, activePlayer: { error: "Spectator mode doesn't currently support this feature" } };

beforeEach(() => {
  client = "None";
  live = new Error(NOBODY);
  proxy = null;
  invoke.mockReset().mockImplementation(answer);
  http.mockReset().mockImplementation(async () => res(200, ANSWER));
  saved.mockClear();
});
afterEach(() => vi.useRealTimers());

const BLOCKED: [string, unknown, unknown][] = [
  ["GameStart", "GameStart", new Error(NOBODY)],
  ["InProgress", "InProgress", GAME],
  ["InProgress, the game not answering yet", "InProgress", new Error("live client returned 404 Not Found")],
  ["Reconnect (thrown out of the game)", "Reconnect", new Error(NOBODY)],
  ["watching a game from the lobby", "Lobby", WATCHING],
  ["watching a game, client idle", "None", WATCHING],
  ["a game running with the client closed", new Error(CLOSED), GAME],
  ["loading, client closed", new Error(CLOSED), new Error("live client returned 404 Not Found")],
  ["the game answers rubbish", new Error(CLOSED), new Error("error decoding response body")],
  ["the client does not answer", new Error("LCU GET request"), new Error(NOBODY)],
  ["the client answers with an error", new Error("LCU GET /x returned 500"), new Error(NOBODY)],
  ["no phase at all", null, new Error(NOBODY)],
  ["not a phase", { phase: "None" }, new Error(NOBODY)],
  ["a phase nobody knows", "WatchInProgress", new Error(NOBODY)],
  ["FailedToLaunch", "FailedToLaunch", new Error(NOBODY)],
  ["TerminatedInError", "TerminatedInError", new Error(NOBODY)],
];
const ALLOWED: [string, unknown][] = [
  ...["None", "Lobby", "Matchmaking", "CheckedIntoTournament", "ReadyCheck", "ChampSelect", "WaitingForStats", "PreEndOfGame", "EndOfGame"].map(
    (p): [string, unknown] => [p, p]
  ),
  ["client closed, no game", new Error(CLOSED)],
];

describe("AI requests by state", () => {
  it.each(BLOCKED)("blocked, nothing leaves: %s", async (_n, phase, game) => {
    client = phase;
    live = game;
    const { ask, matchup, tips } = await app();
    for (const p of ["groq", "anthropic", "gemini"] as const) await expect(ask(p)).rejects.toThrow(/IA/);
    proxy = "https://proxy.test";
    await expect(ask()).rejects.toThrow(/IA/);
    await expect(matchup()).rejects.toThrow(/IA/);
    expect(await tips()).toEqual([]);
    expect(http).not.toHaveBeenCalled();
    expect(saved).not.toHaveBeenCalled();
  });

  it.each(ALLOWED)("allowed, it answers: %s", async (_n, phase) => {
    client = phase;
    const { ask, matchup, tips } = await app();
    for (const p of ["groq", "anthropic", "gemini"] as const) expect(await ask(p)).toContain("consejo");
    expect(await matchup()).toContain("consejo");
    expect(await tips()).toHaveLength(1);
    expect(http).toHaveBeenCalledTimes(5);
  });

  it("a game port that hangs counts as a game", async () => {
    vi.useFakeTimers();
    client = new Error(CLOSED);
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "lcu_get_json") throw CLOSED;
      await new Promise((r) => setTimeout(r, 4000));
      throw NOBODY;
    });
    const { ask } = await app();
    const asked = expect(ask()).rejects.toThrow(/IA/);
    await vi.advanceTimersByTimeAsync(4100);
    await asked;
    expect(http).not.toHaveBeenCalled();
  });
});

describe("answers that arrive late", () => {
  it.each([
    ["the game starts", "GameStart"],
    ["the client stops answering", new Error("LCU GET request")],
  ])("are thrown away and not saved: %s", async (_n, next) => {
    client = "ChampSelect";
    http.mockImplementation(async () => {
      client = next;
      return res(200, ANSWER);
    });
    const { matchup } = await app();
    await expect(matchup()).rejects.toThrow(/IA/);
    expect(http).toHaveBeenCalledTimes(1);
    expect(saved).not.toHaveBeenCalled();
  });

  it("a game that starts between two models stops the second one", async () => {
    client = "ChampSelect";
    http.mockImplementation(async () => {
      client = "InProgress";
      return res(404, { error: { code: "model_not_found" } });
    });
    const { ask } = await app();
    await expect(ask()).rejects.toThrow(/IA/);
    expect(http).toHaveBeenCalledTimes(1);
  });
});

describe("the client closes", () => {
  it("in the middle of a game: stays off until the client says it is over, for 20 seconds", async () => {
    vi.useFakeTimers();
    const { ask } = await app();
    client = "Reconnect";
    await expect(ask()).rejects.toThrow(/IA/);
    client = new Error(CLOSED);
    await expect(ask()).rejects.toThrow(/IA/);
    client = "EndOfGame";
    await expect(ask()).rejects.toThrow(/IA/);
    expect(http).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await ask()).toContain("consejo");
    client = new Error(CLOSED);
    expect(await ask()).toContain("consejo");
  });

  it("but not for ever: an hour later that game is over", async () => {
    vi.useFakeTimers();
    const { ask } = await app();
    client = "InProgress";
    await expect(ask()).rejects.toThrow(/IA/);
    client = new Error(CLOSED);
    vi.setSystemTime(Date.now() + 61 * 60_000); // only the PC's clock: no time has passed
    await expect(ask()).rejects.toThrow(/IA/);
    await vi.advanceTimersByTimeAsync(61 * 60_000);
    expect(await ask()).toContain("consejo");
  });
});

describe("what the screens are told", () => {
  it("nothing known at first, then follows the client within 5 seconds, and forgets on another account", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { useAiGate, useAiGatePoll } = await import("./aiGate");
    const { result, rerender, unmount } = renderHook(({ account }) => {
      useAiGatePoll(account, null, false);
      return useAiGate();
    }, { initialProps: { account: 0 } });
    expect(result.current).toBe("unknown");
    const later = () => act(async () => void (await vi.advanceTimersByTimeAsync(5100)));
    await act(async () => {});
    expect(result.current).toBe("open");
    for (const [phase, want] of [["GameStart", "game"], ["InProgress", "game"], ["Reconnect", "game"], [new Error("LCU GET request"), "unknown"], ["EndOfGame", "unknown"]] as const) {
      client = phase;
      await later();
      expect([String(phase), result.current]).toEqual([String(phase), want]);
    }
    for (let i = 0; i < 4; i++) await later(); // the end of a game has to last 20 s
    expect(result.current).toBe("open");
    client = new Error("LCU GET request");
    rerender({ account: 1 });
    expect(result.current).toBe("unknown");
    await later();
    expect(result.current).toBe("unknown");
    client = "None";
    await later();
    expect(result.current).toBe("open");
    unmount();
    const asked = invoke.mock.calls.length;
    await later();
    expect(invoke.mock.calls.length).toBe(asked);
  });

  it.each([
    ["the client's phase", "InProgress", false],
    ["the running game", null, true],
  ])("off at once when the app learns of a game from %s", async (_n, phase, live) => {
    vi.useFakeTimers();
    vi.resetModules();
    const { useAiGate, useAiGatePoll } = await import("./aiGate");
    const { result, rerender } = renderHook((p: { phase: string | null; live: boolean }) => {
      useAiGatePoll(0, p.phase, p.live);
      return useAiGate();
    }, { initialProps: { phase: "ChampSelect", live: false } as { phase: string | null; live: boolean } });
    await act(async () => {});
    expect(result.current).toBe("open");
    client = "InProgress";
    rerender({ phase, live });
    expect(result.current).toBe("game"); // no waiting for the next look
    await act(async () => {});
    expect(result.current).toBe("game");
    client = "EndOfGame";
    rerender({ phase: "EndOfGame", live: false });
    await act(async () => {});
    expect(result.current).toBe("unknown");
    await act(async () => void (await vi.advanceTimersByTimeAsync(25_000)));
    expect(result.current).toBe("open");
  });

  it("a client that closes right after the game began still leaves it in doubt", async () => {
    vi.resetModules();
    const { useAiGate, useAiGatePoll, requireAiGate } = await import("./aiGate");
    const { result, rerender } = renderHook(({ phase }) => {
      useAiGatePoll(0, phase, false);
      return useAiGate();
    }, { initialProps: { phase: "ChampSelect" } });
    await act(async () => {});
    client = new Error(CLOSED);
    rerender({ phase: "InProgress" });
    await act(async () => {});
    expect(result.current).toBe("unknown");
    await expect(requireAiGate()).rejects.toThrow(/IA/);
  });

  it.each([
    ["a game", "InProgress"],
    ["not knowing", new Error("LCU GET request")],
  ])("%s cuts the voice short, once", async (_n, next) => {
    vi.resetModules();
    const { voiceCoach } = await import("./voiceCoach");
    const { requireAiGate } = await import("./aiGate");
    const silence = vi.spyOn(voiceCoach, "silence");
    await requireAiGate();
    expect(silence).not.toHaveBeenCalled();
    client = next;
    await requireAiGate().catch(() => {});
    expect(silence).toHaveBeenCalledTimes(1);
    client = "Reconnect"; // still closed: what is said now are facts of this game
    await requireAiGate().catch(() => {});
    expect(silence).toHaveBeenCalledTimes(1);
  });

  it("an old look that ends late does not undo a newer one", async () => {
    vi.resetModules();
    const { requireAiGate, useAiGate } = await import("./aiGate");
    const { result } = renderHook(() => useAiGate());
    let endOld!: () => void;
    invoke.mockImplementationOnce(() => new Promise((r) => { endOld = () => r("None"); }));
    const old = requireAiGate();
    client = "InProgress";
    await act(async () => void (await requireAiGate().catch(() => {})));
    expect(result.current).toBe("game");
    // The old look said "None", but by then a game was known: it allows nothing.
    await act(async () => { endOld(); await expect(old).rejects.toThrow(/IA/); });
    expect(result.current).toBe("game");
  });
});

describe("signs that contradict each other, or are old", () => {
  /** What App last read, next to what the gate reads for itself. */
  async function seenByApp(phase: string | null, live: boolean) {
    const { ask, matchup, tips } = await app();
    const { useAiGate, useAiGatePoll } = await import("./aiGate");
    const hook = renderHook((p: { phase: string | null; live: boolean }) => {
      useAiGatePoll(0, p.phase, p.live);
      return useAiGate();
    }, { initialProps: { phase, live } });
    await act(async () => {});
    return { ask, matchup, tips, hook };
  }

  it.each([
    ["Reconnect", false, "None"], ["Reconnect", false, "Lobby"], ["Reconnect", false, "EndOfGame"],
    ["InProgress", false, "None"], ["GameStart", false, "ChampSelect"], [null, true, "None"], [null, true, new Error(CLOSED)],
  ] as const)("App saw %s (game answering: %s), the client now says %s: nothing leaves", async (phase, live, says) => {
    vi.useFakeTimers();
    client = says;
    const { ask, matchup, tips, hook } = await seenByApp(phase, live);
    expect(hook.result.current).toBe("unknown");
    for (const p of ["groq", "anthropic", "gemini"] as const) await expect(ask(p)).rejects.toThrow(/IA/);
    proxy = "https://proxy.test";
    await expect(ask()).rejects.toThrow(/IA/);
    await expect(matchup()).rejects.toThrow(/IA/);
    expect(await tips()).toEqual([]);
    expect(http).not.toHaveBeenCalled();
    // Both agree again: it comes back once that has lasted.
    client = "Lobby";
    hook.rerender({ phase: "Lobby", live: false });
    await act(async () => {});
    expect(hook.result.current).toBe("unknown");
    await act(async () => void (await vi.advanceTimersByTimeAsync(25_000)));
    expect(hook.result.current).toBe("open");
    expect(await ask()).toContain("consejo");
  });

  it("a doubt silences the voice once", async () => {
    client = "Lobby";
    const { hook } = await seenByApp("Lobby", false);
    const { voiceCoach } = await import("./voiceCoach");
    const silence = vi.spyOn(voiceCoach, "silence");
    client = "None";
    hook.rerender({ phase: "Reconnect", live: false });
    await act(async () => {});
    expect(hook.result.current).toBe("unknown");
    expect(silence).toHaveBeenCalledTimes(1);
  });

  it("a client opened again mid-game says None before Reconnect: not enough until it lasts", async () => {
    vi.useFakeTimers();
    const { ask } = await app();
    client = "InProgress";
    await expect(ask()).rejects.toThrow(/IA/);
    client = new Error(CLOSED);
    await expect(ask()).rejects.toThrow(/IA/);
    client = "None";
    await expect(ask()).rejects.toThrow(/IA/);
    await vi.advanceTimersByTimeAsync(15_000);
    await expect(ask()).rejects.toThrow(/IA/);
    client = "Reconnect"; // it was a game all along: the wait starts again
    await expect(ask()).rejects.toThrow(/IA/);
    client = "None";
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(ask()).rejects.toThrow(/IA/);
    expect(http).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await ask()).toContain("consejo");
  });

  it("a question asked before a game is known does not leave with the old answer", async () => {
    const { ask } = await app();
    let endOld!: () => void;
    invoke.mockImplementationOnce(() => new Promise((r) => { endOld = () => r("Lobby"); }));
    const old = ask();
    client = "InProgress";
    await expect(ask()).rejects.toThrow(/IA/);
    endOld();
    await expect(old).rejects.toThrow(/IA/);
    expect(http).not.toHaveBeenCalled();
  });

  it("an answer that took too long is not about now", async () => {
    vi.useFakeTimers();
    const { ask } = await app();
    invoke.mockImplementationOnce(async () => { await new Promise((r) => setTimeout(r, 4000)); return "Lobby"; });
    const asked = expect(ask()).rejects.toThrow(/IA/);
    await vi.advanceTimersByTimeAsync(4100);
    await asked;
    expect(http).not.toHaveBeenCalled();
    client = "Lobby";
    expect(await ask()).toContain("consejo");
  });
});

describe("a key the AI repeats in its error", () => {
  it.each([
    ["groq", "gsk_inventadaNoEsUnaClave0000000000000000"],
    ["anthropic", "sk-ant-inventada-no-es-una-clave"],
    ["gemini", "AIzaInventadaNoEsUnaClave000000"],
    ["gemini", "canario_sin_forma_de_clave"],
  ] as const)("never reaches the message: %s %s", async (provider, key) => {
    vi.resetModules();
    const { callAi } = await import("./aiProvider");
    const say = (k: string) =>
      callAi({ provider, apiKey: k, systemPrompt: "s", userPrompt: "u" }).then(() => "", (e: Error) => String(e) + e.stack);
    // Also right where a long reason is cut, so no piece is left over.
    for (const reason of [`bad credential ${key}`, `${"x".repeat(185)}${key}`]) {
      http.mockImplementation(async () => res(400, { error: { message: reason } }));
      const said = await say(` ${key}\n`);
      expect(said).toContain("400");
      expect(said).not.toContain(key.slice(0, 12));
    }
    http.mockImplementation(async () => { throw new Error(`invalid header value: ${key}`); });
    expect(await say(key)).not.toContain(key.slice(0, 12));
  });
});

describe("ways out", () => {
  const SRC = resolve(__dirname, "..");
  const files = (d: string): string[] =>
    readdirSync(d).flatMap((n) => {
      const f = join(d, n);
      return statSync(f).isDirectory() ? files(f) : /\.tsx?$/.test(n) && !/\.test\.|[\\/]test[\\/]/.test(f) ? [f] : [];
    });
  const text = (f: string) => readFileSync(f, "utf8");

  it("only aiProvider.ts knows how to reach an AI, and it asks the gate", () => {
    const reach = files(SRC).filter((f) => /chat\/completions|v1\/messages|generateContent/.test(text(f)));
    expect(reach.map((f) => relative(SRC, f).replace(/\\/g, "/"))).toEqual(["services/aiProvider.ts"]);
    expect(text(reach[0])).toContain("requireAiGate()");
  });

  it("nothing on the in-game screens works out purchases, and nobody new speaks", () => {
    const rel = (re: RegExp) => files(SRC).filter((f) => re.test(text(f))).map((f) => relative(SRC, f).replace(/\\/g, "/")).sort();
    // LiveGamePanel is only there for its LiveVoice; nobody draws it.
    expect(rel(/\b(livePurchases|liveBuildContext)\(/).filter((f) => !/^engine|components\/livePurchases/.test(f))).toEqual(["components/LiveGamePanel.tsx"]);
    expect(rel(/<(LiveGamePanel|BuildPathCard)\b/)).toEqual([]);
    expect(rel(/\bvoiceCoach\.speak\(/)).toEqual([
      "components/CoachView.tsx", "components/EnemyScoutPanel.tsx", "components/LiveGamePanel.tsx", "hooks/useAutoOpenCoach.ts", "state/lcuSync.ts",
    ]);
  });

  it("the in-game overlay cannot reach it", () => {
    const seen = new Set<string>();
    const walk = (f: string) => {
      if (seen.has(f)) return;
      seen.add(f);
      for (const [, to] of text(f).matchAll(/(?:from|import)\s*\(?\s*"(\.{1,2}\/[^"]+)"/g)) {
        const base = resolve(dirname(f), to);
        const hit = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")].find(
          (x) => /\.tsx?$/.test(x) && statSync(x, { throwIfNoEntry: false })?.isFile()
        );
        if (hit) walk(hit);
      }
    };
    walk(join(SRC, "OverlayApp.tsx"));
    expect(seen.size).toBeGreaterThan(10);
    expect([...seen].filter((f) => /aiProvider\.ts$/.test(f))).toEqual([]);
  });
});
