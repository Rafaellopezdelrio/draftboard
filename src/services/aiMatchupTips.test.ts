import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const selectMock = vi.fn();
const executeMock = vi.fn();
const getDbMock = vi.fn();
let tauri = true;
vi.mock("../db/client", () => ({
  isTauri: () => tauri,
  getDb: () => getDbMock(),
}));

const callAi = vi.fn();
vi.mock("./aiProvider", () => ({
  callAi: (...a: unknown[]) => callAi(...a),
}));

import {
  getCachedMatchupTips,
  generateMatchupTips,
  type GenerateMatchupInput,
} from "./aiMatchupTips";

const NOW = 1_700_000_000_000;

const cachedRow = {
  champion_a: 103,
  champion_b: 157,
  position: "MIDDLE",
  patch: "14.20",
  tips_text: "- Tradea cuando gaste el Q",
  generated_ts_ms: 123,
};

function input(over: Partial<GenerateMatchupInput> = {}): GenerateMatchupInput {
  return {
    provider: "groq",
    apiKey: "",
    championA: 103,
    championAName: "Ahri",
    championB: 157,
    championBName: "Yasuo",
    position: "MIDDLE",
    patch: "14.20",
    ...over,
  };
}

beforeEach(() => {
  tauri = true;
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  selectMock.mockReset().mockResolvedValue([]);
  executeMock.mockReset().mockResolvedValue({ lastInsertId: 0, rowsAffected: 1 });
  getDbMock.mockReset().mockResolvedValue({ select: selectMock, execute: executeMock });
  callAi.mockReset().mockResolvedValue("- tip nuevo");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("getCachedMatchupTips", () => {
  it("returns null outside Tauri without opening the DB", async () => {
    tauri = false;
    expect(await getCachedMatchupTips(103, 157, "MIDDLE", "14.20")).toBeNull();
    expect(getDbMock).not.toHaveBeenCalled();
  });

  it("returns null on a cache miss", async () => {
    expect(await getCachedMatchupTips(103, 157, "MIDDLE", "14.20")).toBeNull();
    expect(selectMock.mock.calls[0][1]).toEqual([103, 157, "v2:es:MIDDLE", "14.20"]);
  });

  it("maps a cached row to camelCase", async () => {
    selectMock.mockResolvedValue([cachedRow]);
    expect(await getCachedMatchupTips(103, 157, "MIDDLE", "14.20")).toEqual({
      championA: 103,
      championB: 157,
      position: "MIDDLE",
      patch: "14.20",
      tipsText: "- Tradea cuando gaste el Q",
      generatedTsMs: 123,
    });
  });
});

describe("generateMatchupTips", () => {
  it("returns the cached tips without calling the AI", async () => {
    selectMock.mockResolvedValue([cachedRow]);
    expect(await generateMatchupTips(input())).toBe("- Tradea cuando gaste el Q");
    // Lookup must use (you, enemy, role, patch) in that order.
    expect(selectMock.mock.calls[0][1]).toEqual([103, 157, "v2:es:MIDDLE", "14.20"]);
    expect(callAi).not.toHaveBeenCalled();
    expect(executeMock).not.toHaveBeenCalled();
  });

  it("on a miss asks the AI about the exact matchup and caches the answer", async () => {
    const out = await generateMatchupTips(input({ apiKey: "k" }));

    expect(out).toBe("- tip nuevo");
    expect(callAi).toHaveBeenCalledTimes(1);
    const p = callAi.mock.calls[0][0];
    expect(p).toMatchObject({ provider: "groq", apiKey: "k", maxTokens: 400 });
    expect(p.userPrompt).toContain("yo juego Ahri MIDDLE, enemigo es Yasuo MIDDLE. Parche 14.20.");
    expect(p.systemPrompt).toContain("Responde en español de España: tú, nunca vos.");

    const [sql, params] = executeMock.mock.calls[0];
    expect(sql).toMatch(/INSERT OR REPLACE INTO ai_matchup_tips/);
    expect(params).toEqual([103, 157, "v2:es:MIDDLE", "14.20", "- tip nuevo", NOW]);
  });

  // Riot policy: tips saved before the "facts and options" prompt told the player what to do.
  it("asks for facts and options, and never reuses an answer from the old prompt", async () => {
    selectMock.mockImplementation((_sql: string, p: unknown[]) => Promise.resolve(p[2] === "MIDDLE" ? [cachedRow] : []));
    expect(await generateMatchupTips(input())).toBe("- tip nuevo");
    const { systemPrompt, userPrompt } = callAi.mock.calls[0][0];
    expect(systemPrompt).toContain("nunca des órdenes");
    expect(userPrompt).not.toMatch(/cuándo irte|cuándo pegar|qué respetar|cómo jugarle/i);
  });

  it("each language has its own memory", async () => {
    await generateMatchupTips(input({ language: "en" }));
    expect(selectMock.mock.calls[0][1][2]).toBe("v2:en:MIDDLE");
    expect(executeMock.mock.calls[0][1][2]).toBe("v2:en:MIDDLE");
  });

  it("orders in the answer are left out; an answer with nothing else fails and is not kept", async () => {
    callAi.mockResolvedValue("**Niveles 1-3:** Yasuo suele ganar. Espera a que gaste la Q.\n**Peleas:** retrocede.");
    expect(await generateMatchupTips(input())).toBe("**Niveles 1-3:** Yasuo suele ganar.");
    executeMock.mockClear();
    callAi.mockResolvedValue("**Peleas:** retrocede y compra armadura.");
    await expect(generateMatchupTips(input())).rejects.toThrow("only answered with orders");
    expect(executeMock).not.toHaveBeenCalled();
  });

  it("asks for English when language is en", async () => {
    await generateMatchupTips(input({ language: "en" }));
    expect(callAi.mock.calls[0][0].systemPrompt).toContain("Respond in English.");
  });

  it("force=true skips the cache lookup and regenerates", async () => {
    selectMock.mockResolvedValue([cachedRow]);
    const out = await generateMatchupTips(input({ force: true }));
    expect(out).toBe("- tip nuevo");
    expect(selectMock).not.toHaveBeenCalled();
    expect(executeMock.mock.calls[0][1][4]).toBe("- tip nuevo");
  });

  it("still generates outside Tauri but persists nothing", async () => {
    tauri = false;
    expect(await generateMatchupTips(input())).toBe("- tip nuevo");
    expect(getDbMock).not.toHaveBeenCalled();
  });

  it("propagates an AI failure and caches nothing", async () => {
    callAi.mockRejectedValue(new Error("rate limited"));
    await expect(generateMatchupTips(input())).rejects.toThrow("rate limited");
    expect(executeMock).not.toHaveBeenCalled();
  });
});

describe("generateMatchupTips — enemy role", () => {
  it("off-lane enemy gets a non-laning prompt and its own cache key", async () => {
    await generateMatchupTips(
      input({ apiKey: "k", championAName: "Kha'Zix", position: "JUNGLE", championBName: "Jinx", enemyPosition: "BOTTOM" })
    );
    // Old wrong rows were cached under bare "JUNGLE"; they must not be hit.
    expect(selectMock.mock.calls[0][1]).toEqual([103, 157, "v2:es:JUNGLE|vs:BOTTOM", "14.20"]);
    const p = callAi.mock.calls[0][0];
    expect(p.userPrompt).not.toContain("Jinx JUNGLE");
    expect(p.userPrompt).not.toContain("Niveles 1-3");
    expect(p.userPrompt).toContain("Jinx es del equipo enemigo y juega BOTTOM");
    expect(executeMock.mock.calls[0][1][2]).toBe("v2:es:JUNGLE|vs:BOTTOM");
  });

  it("bot-lane pair keeps the laning prompt with the enemy's real role", async () => {
    await generateMatchupTips(
      input({ position: "UTILITY", championBName: "Jinx", enemyPosition: "BOTTOM" })
    );
    const p = callAi.mock.calls[0][0];
    expect(p.userPrompt).toContain("enemigo es Jinx BOTTOM");
    expect(p.userPrompt).toContain("Niveles 1-3");
    expect(selectMock.mock.calls[0][1][2]).toBe("v2:es:UTILITY|vs:BOTTOM");
  });

  it("same-role enemy uses the role alone as its key", async () => {
    await generateMatchupTips(input({ enemyPosition: "MIDDLE" }));
    expect(selectMock.mock.calls[0][1]).toEqual([103, 157, "v2:es:MIDDLE", "14.20"]);
    expect(callAi.mock.calls[0][0].userPrompt).toContain("Niveles 1-3");
  });
});
