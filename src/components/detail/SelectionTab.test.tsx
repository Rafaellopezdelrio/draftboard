import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { ChampionDb, Champion } from "../../types/champion";
import type { ScoredSuggestion } from "../../engine/suggestionEngine";
import type { LcuChampSelectSession } from "../../services/lcuService";
import type { ScoutedPlayer } from "../../services/lobbyScout";
import { SoloQRoster } from "../SoloQRoster";

vi.mock("../../hooks/useBanSuggestions", () => ({
  useBanSuggestions: () => [
    { championKey: "121", championName: "Kha'Zix", iconUrl: "kz.png", reason: "", severity: "high", source: "global" },
  ],
}));

const blind = vi.hoisted(() => ({ picks: null as unknown, calls: [] as unknown[][] }));
vi.mock("../../hooks/useBlindPicks", () => ({
  useBlindPicks: (...args: unknown[]) => {
    blind.calls.push(args);
    return blind.picks;
  },
}));

import { SelectionTab } from "./SelectionTab";

const champ = (key: string, id: string, name: string, tags: string[], archetypes: string[] = []): Champion =>
  ({ key, id, name, tags, archetypes, iconUrl: `${id}.png` }) as unknown as Champion;

const db = {
  patch: "16.1.1",
  champions: {
    "86": champ("86", "Garen", "Garen", ["Fighter", "Tank"], ["frontline"]),
    "103": champ("103", "Ahri", "Ahri", ["Mage", "Assassin"], ["burst"]),
    "122": champ("122", "Darius", "Darius", ["Fighter", "Tank"], ["frontline"]),
    "238": champ("238", "Zed", "Zed", ["Assassin"], ["burst"]),
    "134": champ("134", "Syndra", "Syndra", ["Mage"], ["burst", "poke"]),
  },
  counters: [],
  meta: {},
} as unknown as ChampionDb;

const session = {
  localPlayerCellId: 1,
  myTeam: [
    { cellId: 0, championId: 86, assignedPosition: "top", summonerId: 10 },
    { cellId: 1, championId: 0, championPickIntent: 0, assignedPosition: "middle", summonerId: 11 },
  ],
  theirTeam: [{ cellId: 5, championId: 122, assignedPosition: "", summonerId: 20 }],
  bans: { myTeamBans: [], theirTeamBans: [] },
} as unknown as LcuChampSelectSession;

const player = (cellId: number, name: string, extra: Partial<ScoutedPlayer> = {}): ScoutedPlayer => ({
  cellId,
  championId: 0,
  summonerId: cellId,
  summonerName: name,
  level: 300,
  soloRank: "EMERALD II",
  soloLp: 40,
  soloWinRate: 0.55,
  soloGames: 100,
  loaded: true,
  ...extra,
});

const scout = {
  myTeam: [player(0, "Ana", { soloRecent: 12, soloChamps: [{ championId: 86, games: 9, wins: 6 }] })],
  theirTeam: [player(5, "Kaito", { soloRank: "DIAMOND IV", streak: { win: true, n: 4 }, soloRecent: 15, soloSeason: 240, soloChamps: [{ championId: 122, games: 15, wins: 10 }] })],
  loading: false,
  hiddenCount: 0,
};

const syndra: ScoredSuggestion = {
  champion: db.champions["134"],
  score: 0.7,
  breakdown: { lane: null } as unknown as ScoredSuggestion["breakdown"],
  reasons: ["suggestions.reason.youKnowIt"],
  color: "good",
};

function renderTab(over: Partial<Parameters<typeof SelectionTab>[0]> = {}) {
  return render(
    <SelectionTab
      db={db}
      session={session}
      meCell={1}
      scout={scout}
      allyKeys={["86"]}
      enemyKeys={["122"]}
      bannedKeys={[]}
      enemySummonerIds={[]}
      myRole="MIDDLE"
      myChampionKey={null}
      myLocked={false}
      suggestions={[syndra]}
      counters={[{ championKey: "134", vsChampionKey: "122", role: "MIDDLE", winRate: 0.54, sampleSize: 400 }]}
      prediction={{ winrate: 0.56, reasons: [] }}
      calls={[]}
      team={null}
      noLaneMode={false}
      manualBoard={<div data-testid="manual-board" />}
      {...over}
    />
  );
}

describe("SelectionTab", () => {
  it("uses completed actions for locks and bans, including action-only picks", () => {
    renderTab({ session: {
      ...session,
      actions: [[
        { id: 1, type: "pick", actorCellId: 0, championId: 86, completed: false, isAllyAction: true },
        { id: 2, type: "pick", actorCellId: 1, championId: 103, completed: true, isAllyAction: true },
        { id: 3, type: "ban", actorCellId: 5, championId: 238, completed: true, isAllyAction: false },
        { id: 4, type: "ban", actorCellId: 0, championId: 134, completed: false, isAllyAction: true },
      ]],
    } });
    const [hover, locked, enemy] = screen.getAllByTestId("sel-player");
    expect(hover).toHaveTextContent("GarenPreselección");
    expect(locked).toHaveTextContent("AhriConfirmado");
    expect(within(enemy.closest("section")!).getByAltText("Zed")).toBeVisible();
    expect(screen.queryByAltText("Syndra")).toBeNull();
  });

  it("keeps the final roster and bans when there is no action feed", () => {
    renderTab({ session: { ...session, bans: { myTeamBans: [238, -1], theirTeamBans: [] } } });
    const [ally, empty] = screen.getAllByTestId("sel-player");
    expect(ally).toHaveTextContent("GarenConfirmado");
    expect(empty).not.toHaveTextContent(/Confirmado|Preselección/);
    expect(within(ally.closest("section")!).getByAltText("Zed")).toBeVisible();
  });

  it("distinguishes season, recent, retained and missing data in both views", () => {
    const partial = { ...scout, myTeam: [{ ...scout.myTeam[0], retained: true }],
      missing: [{ cellId: 1, enemy: false, name: "Bea", pending: true }] };
    const simple = render(<SoloQRoster db={db} scout={partial} />);
    expect(screen.getByRole("button", { name: /Kaito/ })).toHaveTextContent(/15 \/ 240\s*Temporada/);
    expect(screen.getByRole("button", { name: /Ana/ })).toHaveTextContent(/9 \/ 12\s*Recientes/);
    expect(screen.getByText("Datos conservados")).toBeVisible();
    expect(screen.getByText("Bea")).toBeVisible();
    expect(screen.getByText("Cargando…")).toBeVisible();
    simple.rerender(<SoloQRoster db={db} scout={{ ...scout, theirTeam: [player(5, "Kaito")] }} />);
    expect(screen.getByText("Datos no disponibles")).toBeVisible();
    simple.unmount();
    renderTab({ scout: partial });
    expect(screen.getByText("SoloQ temporada: 240 p.")).toBeVisible();
    expect(screen.getByText("Datos conservados")).toBeVisible();
    expect(screen.getByText("Consultando SoloQ…")).toBeVisible();
  });

  // Codex review 16/12: the client's history failed but op.gg had the season.
  it("shows the season row even when the client's history failed", () => {
    const seasonOnly = player(5, "Kaito", { soloSeason: 240, soloChamps: [{ championId: 122, games: 90, wins: 50 }] });
    renderTab({ scout: { ...scout, theirTeam: [seasonOnly] } });
    const row = screen.getAllByTestId("sel-player")[2];
    expect(within(row).getByTestId("sel-soloq")).toHaveTextContent("SoloQ temporada:");
  });

  it("shows the draft win chance", () => {
    renderTab();
    expect(screen.getByTestId("sel-winrate")).toHaveTextContent("Probabilidad del draft 56 %");
  });

  it("writes one row per player with line, rank, tags and their solo queue picks", () => {
    renderTab();
    const rows = screen.getAllByTestId("sel-player");
    expect(rows[0]).toHaveTextContent("Ana");
    expect(rows[0]).toHaveTextContent("Arriba");
    expect(rows[0]).toHaveTextContent("Esmeralda II");
    expect(within(rows[0]).getByTestId("sel-soloq")).toHaveTextContent("SoloQ últimas 12:");
    expect(within(rows[0]).getByTestId("sel-soloq")).toHaveTextContent("Garen 9 p. · 67 %");
    expect(within(rows[2]).getByTestId("sel-soloq")).toHaveTextContent("SoloQ temporada:");
    // You, still picking.
    expect(rows[1]).toHaveTextContent("Tú");
    expect(rows[1]).toHaveTextContent("eligiendo");
    // Enemy: rank in Spanish, streak tag.
    expect(rows[2]).toHaveTextContent("Kaito");
    expect(rows[2]).toHaveTextContent("Diamante IV");
    expect(rows[2]).toHaveTextContent("racha 4 victorias");
  });

  it("gives each pick its reason, the bans and nothing once you've locked", () => {
    const { unmount } = renderTab();
    expect(screen.getByTestId("sel-pick")).toHaveTextContent("Syndra· le gana a Darius · lo dominas");
    expect(screen.getByTestId("sel-bans")).toHaveTextContent("Kha'Zix");
    unmount();
    renderTab({ myLocked: true });
    expect(screen.queryByTestId("sel-pick")).toBeNull();
  });

  it("shows the team coach calls", () => {
    renderTab({
      calls: [{ champion: db.champions["122"], rival: "Kaito", games: 15, wr: 67, action: "ban" }],
    });
    expect(screen.getByTestId("sel-call")).toHaveTextContent("Coach de 5");
    expect(screen.getByTestId("sel-call")).toHaveTextContent("Darius");
  });

  it("sums up both comps and what's missing in a few lines", () => {
    renderTab();
    const plan = screen.getByTestId("sel-plan");
    expect(plan).toHaveTextContent("Vosotros: 100 % daño físico");
    expect(plan).toHaveTextContent("Ellos: 100 % daño físico");
    expect(plan).toHaveTextContent("Falta:");
  });

  it("keeps the manual board when there is no client session", () => {
    renderTab({ session: null });
    expect(screen.getByTestId("manual-board")).toBeInTheDocument();
    expect(screen.queryByTestId("sel-player")).toBeNull();
  });
  // Blind picks (Rafael, 13/12): safe picks for your lane, with the worst
  // counter, or a synergy with an ally already picked.
  it("lists blind picks with their numbers, synergy and worst counter", () => {
    blind.calls = [];
    blind.picks = [
      { championKey: "103", winRate: 0.53, pickRate: 0.046, worstCounter: { opponentId: 238, winRate: 46.5 }, synergy: { allyKey: "86", winRate: 57.4 } },
      { championKey: "134", winRate: 0.52, pickRate: 0.0125, worstCounter: null, synergy: null },
    ];
    renderTab();
    const rows = screen.getAllByTestId("sel-blind-pick");
    expect(rows[0]).toHaveTextContent("Ahri· 53 % victorias · elegido 4,6 %con Garen 57 %peor counter: Zed 47 %");
    expect(rows[1]).toHaveTextContent("Syndra· 52 % victorias · elegido 1,3 %counters sin comprobar");
    // Asked for your lane, with the picked ally (Garen top) and every taken champion.
    expect(blind.calls[0]).toEqual([db, "MIDDLE", ["86", "122"], [{ key: "86", role: "TOP" }], true]);
  });

  it("hides blind picks once you lock or an enemy picks your lane", () => {
    blind.picks = [];
    renderTab({ myLocked: true });
    expect(screen.queryByTestId("sel-blind")).toBeNull();
    // Zed is a mid laner: your lane opponent is known.
    renderTab({ enemyKeys: ["238"] });
    expect(screen.queryByTestId("sel-blind")).toBeNull();
    renderTab();
    expect(screen.getByTestId("sel-blind")).toHaveTextContent("Ningún campeón de tu línea cumple las reglas");
  });
});
