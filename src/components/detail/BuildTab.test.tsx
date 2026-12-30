import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { i18n } from "../../i18n";
import type { ChampionDb, Champion } from "../../types/champion";

const h = vi.hoisted(() => ({
  applyRunes: vi.fn(async () => ({ ok: true })),
  applySpells: vi.fn(async () => true),
}));

const NAMES: Record<number, string> = {
  1055: "Espada de Doran",
  3047: "Grebas de acero",
  3111: "Botas de mercurio",
  6631: "Rompelíneas",
  3071: "Cortacielos",
  3053: "Esterak",
  8010: "Conquistador",
  5011: "Vida",
  5001: "Resistencia mágica",
  3102: "Velo de la banshee",
};

vi.mock("../../services/opggBuilds", async (orig) => ({
  ...(await orig<typeof import("../../services/opggBuilds")>()),
  fetchOpggBuild: vi.fn(async () => ({
    coreItems: [{ ids: [6631, 3071, 3053], names: [], play: 900, win: 500, pickRate: 0.3 }],
    boots: [{ ids: [3047], names: [], play: 900, win: 500, pickRate: 0.5 }],
    starterItems: [{ ids: [1055], names: [], play: 900, win: 500, pickRate: 0.6 }],
    fourthItems: [],
    fifthItems: [],
    sixthItems: [],
    runes: [{ primaryPage: "Precision", primaryRunes: [], secondaryPage: "Resolve", secondaryRunes: [], statMods: [], play: 1, pickRate: 1 }],
    skills: [{ order: "QEWQQRQEQEREEWWRWW", play: 900, win: 500, pickRate: 0.5 }],
    strongCounters: [],
    weakCounters: [{ championId: 85, name: "Kennen", play: 300, win: 120, winRate: 0.4 }],
    summonerSpells: [{ ids: [4, 14], pickRate: 0.8, play: 900, win: 500, winRate: 0.52 }],
  })),
}));
vi.mock("../../services/opggMatchupBuild", () => ({ fetchMatchupBuild: vi.fn(async () => null) }));
vi.mock("../../services/opggMatchups", () => ({
  fetchOpggMatchups: vi.fn(async (id: string) =>
    id === "Garen"
      ? [
          { play: 300, win: 120, winRate: 40, championKey: "kennen", championName: "Kennen", championId: 85 },
          { play: 300, win: 180, winRate: 60, championKey: "teemo", championName: "Teemo", championId: 17 },
        ]
      : []
  ),
}));
vi.mock("../../services/runePages", () => ({
  opggRunesToPage: () => ({ name: "x", primaryStyleId: 8000, subStyleId: 8400, selectedPerkIds: [8010, 9111, 9104, 8299, 8444, 8242, 5005, 5008, 5011] }),
}));
vi.mock("../../engine/runeAdvice", () => ({
  adaptRunePageFor: (page: unknown) => ({ page, changes: [{ from: 5011, to: 5001, reasonKey: "tips.mr" }] }),
}));
vi.mock("../../engine/adaptiveBuildEngine", () => ({
  suggestBuildAdaptations: () => [
    { itemId: 3111, itemName: "Mercury", reason: i18n.language === "en" ? "lots of control" : "mucho control", priority: "core" },
    { itemId: 3102, itemName: "Banshee", reason: "tienen 3 magos", priority: "situational" },
  ],
}));
vi.mock("../../services/perkIcons", () => ({ getPerkName: (id: number) => NAMES[id] ?? null, subscribeToPerkIcons: () => () => {} }));
vi.mock("../../services/itemMeta", () => ({
  localItemName: (id: number, fb: string) => NAMES[id] ?? fb,
  loadItemMeta: async () => {},
  subscribeToItemMeta: () => () => {},
}));
vi.mock("../../services/lcuService", () => ({ applyRunesResult: h.applyRunes, applySummonerSpells: h.applySpells }));
vi.mock("../MatchupTipsPanel", () => ({ AiMatchupRow: () => <div data-testid="ai-tips" /> }));
vi.mock("../build/SkillIcon", () => ({ SkillIcon: ({ letter }: { letter: string }) => <span>{letter}</span> }));
vi.mock("../build/icons", () => ({
  ItemIcon: ({ id }: { id: number }) => <span>[{id}]</span>,
  PerkIcon: () => <span />,
  SpellIcon: () => <span />,
  summonerSpellName: (id: number) => ({ 4: "Destello", 14: "Prender" })[id] ?? String(id),
}));

import { BuildTab, maxOrder } from "./BuildTab";

const champ = (key: string, id: string, tags: string[] = ["Fighter"]): Champion =>
  ({ key, id, name: id, tags, archetypes: [], iconUrl: `${id}.png` }) as unknown as Champion;

const db = {
  patch: "16.1.1",
  champions: { "86": champ("86", "Garen"), "122": champ("122", "Darius"), "17": champ("17", "Teemo"), "85": champ("85", "Kennen") },
  counters: [],
  meta: {},
} as unknown as ChampionDb;

function renderTab() {
  return render(
    <BuildTab
      db={db}
      championKey="86"
      role="TOP"
      enemyKeys={["122"]}
      counters={[{ championKey: "17", vsChampionKey: "122", role: "TOP", winRate: 0.55, sampleSize: 500 }]}
    />
  );
}

describe("maxOrder", () => {
  it("lists abilities in the order they reach five points", () => {
    expect(maxOrder("QEWQQRQEQEREEWWRWW")).toEqual(["Q", "E", "W"]);
  });
});

describe("BuildTab with the server down when the champion is picked", () => {
  it("fills itself in when the server comes back, without leaving the draft", async () => {
    const { fetchOpggBuild } = await import("../../services/opggBuilds");
    vi.mocked(fetchOpggBuild).mockResolvedValueOnce(null);
    vi.useFakeTimers();
    try {
      renderTab();
      await act(async () => {});
      expect(screen.getByText(/No se pudo cargar la build/)).toBeInTheDocument();
      await act(async () => void vi.advanceTimersByTime(15_000));
      expect(screen.queryByText(/No se pudo cargar la build/)).toBeNull();
      expect(screen.getAllByText("[6631]").length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("BuildTab", () => {
  beforeEach(() => {
    h.applyRunes.mockClear();
    h.applySpells.mockClear();
  });

  it("shows runes and items with what changed against their team", async () => {
    renderTab();
    expect(await screen.findByTestId("bt-rune-change")).toHaveTextContent("Cambiado: Vida → Resistencia mágica");
    expect(screen.getByTestId("bt-runes")).toHaveTextContent("Conquistador");
    const items = await screen.findByTestId("bt-items");
    expect(items).toHaveTextContent("[1055]");
    expect(items).toHaveTextContent("[3111]");
    expect(screen.getByTestId("bt-item-change")).toHaveTextContent("Cambiado: Grebas de acero → Botas de mercurio (mucho control)");
    expect(screen.getByTestId("bt-item-extra")).toHaveTextContent("Si hace falta:[3102]Velo de la banshee(tienen 3 magos)");
  });

  it("switching language also changes the reasons already on screen", async () => {
    renderTab();
    expect(await screen.findByTestId("bt-item-change")).toHaveTextContent("mucho control");
    await act(() => i18n.changeLanguage("en"));
    expect(screen.getByTestId("bt-item-change")).toHaveTextContent("lots of control");
    await act(() => i18n.changeLanguage("es"));
  });

  it("shows spells and the ability order", async () => {
    renderTab();
    // Role defaults render before the fetched spells and skill order arrive.
    const skills = await screen.findByTestId("bt-skills");
    const spells = screen.getByTestId("bt-spells");
    expect(spells).toHaveTextContent("Destello");
    expect(spells).toHaveTextContent("Prender");
    expect(skills).toHaveTextContent("Primeros nivelesQEW");
    expect(skills).toHaveTextContent("SubirQ>E>W");
  });

  it("names the lane opponent, who beats them and who beats you", async () => {
    renderTab();
    const opp = await screen.findByTestId("bt-opp");
    expect(opp).toHaveTextContent("Darius");
    expect(opp).toHaveTextContent("Le ganan:Teemo");
    await waitFor(() => expect(opp).toHaveTextContent("Te gana a ti:Kennen"));
    expect(screen.getByTestId("ai-tips")).toBeInTheDocument();
  });

  it("lists the strong moments", () => {
    renderTab();
    expect(screen.getByTestId("bt-spikes")).toHaveTextContent("primer objeto");
  });

  it("applies runes and spells with one button", async () => {
    renderTab();
    await screen.findByTestId("bt-runes");
    fireEvent.click(screen.getByTestId("bt-apply"));
    await waitFor(() => expect(h.applyRunes).toHaveBeenCalled());
    expect(h.applySpells).toHaveBeenCalledWith(4, 14);
    expect(await screen.findByText("Runas y hechizos puestos")).toBeInTheDocument();
  });
});
