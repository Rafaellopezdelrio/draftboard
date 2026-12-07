import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { ChampionDb, Champion } from "../../types/champion";
import type { ScoredSuggestion } from "../../engine/suggestionEngine";
import type { LcuChampSelectSession } from "../../services/lcuService";
import type { ScoutedPlayer } from "../../services/lobbyScout";

vi.mock("../../hooks/useBanSuggestions", () => ({
  useBanSuggestions: () => [
    { championKey: "121", championName: "Kha'Zix", iconUrl: "kz.png", reason: "", severity: "high", source: "global" },
  ],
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
  theirTeam: [player(5, "Kaito", { soloRank: "DIAMOND IV", streak: { win: true, n: 4 }, soloRecent: 15, soloChamps: [{ championId: 122, games: 15, wins: 10 }] })],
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
    expect(within(rows[0]).getByTestId("sel-soloq")).toHaveTextContent("Garen 9 p. · 67 %");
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
});
