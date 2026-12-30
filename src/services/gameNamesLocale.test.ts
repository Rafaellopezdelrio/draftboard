// Game names follow the UI language: Spanish UI shows Riot's Spanish ability
// and rune names, English UI the English ones (abilities were always English).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { i18n } from "../i18n";

const fetchMock = vi.fn();

function ddragonChampion(locale: string) {
  const q = locale === "es_ES" ? "Hoja de los darkin" : "The Darkin Blade";
  return {
    data: {
      Aatrox: {
        passive: { name: "p", image: { full: "p.png" } },
        spells: [q, "w", "e", "r"].map((name, i) => ({ id: `AatroxS${i}`, name, image: { full: `${i}.png` } })),
      },
    },
  };
}

function perks(locale: string) {
  return [{ id: 8010, name: locale === "es_es" ? "Conquistador" : "Conqueror", iconPath: "/lol-game-data/assets/v1/perk-images/x.png" }];
}

beforeEach(() => {
  vi.resetModules();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) => {
    const champ = url.match(/data\/(\w+)\/champion\//);
    if (champ) return { ok: true, json: async () => ddragonChampion(champ[1]) };
    const perk = url.match(/global\/(\w+)\/v1\/perks\.json/);
    if (perk) return { ok: true, json: async () => perks(perk[1]) };
    return { ok: false, json: async () => ({}) };
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await i18n.changeLanguage("es");
});

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("ability names", () => {
  it("come in the UI language, each language fetched once", async () => {
    const { getChampionSpells } = await import("./championSpells");
    await i18n.changeLanguage("es");
    getChampionSpells("16.23.1", "Aatrox");
    await settle();
    expect(getChampionSpells("16.23.1", "Aatrox")?.spells[0].name).toBe("Hoja de los darkin");

    await i18n.changeLanguage("en");
    expect(getChampionSpells("16.23.1", "Aatrox")).toBeNull(); // English not loaded yet
    await settle();
    expect(getChampionSpells("16.23.1", "Aatrox")?.spells[0].name).toBe("The Darkin Blade");
    expect(fetchMock.mock.calls.map((c) => c[0]).filter((u: string) => u.includes("/champion/"))).toHaveLength(2);
  });
});

describe("rune names", () => {
  it("come in the UI language", async () => {
    const { getPerkName } = await import("./perkIcons");
    await i18n.changeLanguage("es");
    getPerkName(8010);
    await settle();
    expect(getPerkName(8010)).toBe("Conquistador");

    await i18n.changeLanguage("en");
    getPerkName(8010);
    await settle();
    expect(getPerkName(8010)).toBe("Conqueror");
  });

  it("are null for an unknown rune and while the list loads", async () => {
    const { getPerkName } = await import("./perkIcons");
    await i18n.changeLanguage("es");
    expect(getPerkName(8010)).toBeNull();
    await settle();
    expect(getPerkName(99999)).toBeNull();
  });
});
