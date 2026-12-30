import { describe, it, expect, vi, beforeEach } from "vitest";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

const selectMock = vi.fn();
const executeMock = vi.fn();
vi.mock("../db/client", () => ({
  isTauri: () => true,
  getDb: async () => ({ select: selectMock, execute: executeMock }),
}));

import { loadSettings, saveSettings } from "./settingsRepo";

const row = (api_key: string) => [
  { api_key, region: "euw1", riot_id_name: "Name", riot_id_tag: "EUW", puuid: null },
];

beforeEach(() => {
  invokeMock.mockReset();
  selectMock.mockReset().mockResolvedValue([]);
  executeMock.mockReset().mockResolvedValue({});
});

describe("Riot key encryption at rest", () => {
  it("encrypts a key an older version saved in plaintext, and still returns it", async () => {
    selectMock.mockResolvedValue(row("RGAPI-plain"));
    invokeMock.mockImplementation(async (cmd: unknown) => (cmd === "dpapi_protect" ? "RU5D" : ""));

    const s = await loadSettings();

    expect(s?.apiKey).toBe("RGAPI-plain");
    expect(executeMock).toHaveBeenCalledWith("UPDATE riot_config SET api_key = $1 WHERE id = 1 AND api_key = $2", ["dpapi:RU5D", "RGAPI-plain"]);
  });

  it("decrypts a stored key without writing", async () => {
    selectMock.mockResolvedValue(row("dpapi:RU5D"));
    invokeMock.mockResolvedValue("RGAPI-secret");

    expect((await loadSettings())?.apiKey).toBe("RGAPI-secret");
    expect(executeMock).not.toHaveBeenCalled();
  });

  it("leaves an empty key empty", async () => {
    selectMock.mockResolvedValue(row(""));
    expect((await loadSettings())?.apiKey).toBe("");
    expect(invokeMock).not.toHaveBeenCalled();
    expect(executeMock).not.toHaveBeenCalled();
  });

  it("saves the key encrypted", async () => {
    invokeMock.mockResolvedValue("RU5D");
    await saveSettings({ apiKey: " RGAPI-new\n", region: "euw1", riotIdName: "N", riotIdTag: "T" });
    expect(invokeMock).toHaveBeenCalledWith("dpapi_protect", { plaintext: "RGAPI-new" });
    expect(executeMock.mock.calls[0][1][0]).toBe("dpapi:RU5D");
  });
});

describe("the same Riot ID with another puuid (another API key)", () => {
  const next = { apiKey: "", region: "euw1" as const, riotIdName: "name ", riotIdTag: "euw", puuid: "new" };
  // One statement does it all (settingsRepo.account.test.ts runs it on a real SQLite).
  const moved = () =>
    executeMock.mock.calls.flatMap(([q]) => {
      const who = /OLD\.puuid = '(\w+)' AND NEW\.puuid = '(\w+)'/.exec(String(q));
      return who ? [...String(q).matchAll(/UPDATE OR IGNORE (\w+)/g)].map((m) => [m[1], [who[2], who[1]]]) : [];
    });

  it("takes its games, drafts, memory, chats and plans along", async () => {
    selectMock.mockResolvedValue([{ ...row("")[0], puuid: "old" }]);
    await saveSettings(next);
    expect(moved()).toEqual(["matches", "drafts", "ai_memory", "chat_conversations", "lesson_plans"].map((t) => [t, ["new", "old"]]));
  });

  it("another Riot ID or server is another account: nothing moves", async () => {
    selectMock.mockResolvedValue([{ ...row("")[0], puuid: "old" }]);
    await saveSettings({ ...next, riotIdName: "Smurf" });
    await saveSettings({ ...next, region: "na1" });
    await saveSettings({ ...next, puuid: "old" });
    expect(moved()).toEqual([]);
  });
});
