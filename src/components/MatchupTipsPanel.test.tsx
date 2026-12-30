// Curated tips are keyed by DDragon id ("MissFortune"), while the panel used
// to match them by display name ("Miss Fortune"): for every champion whose
// id differs from its name the tip header showed the raw id and the enemy
// was also queued for an AI tip as if it had none.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { MatchupTipsPanel } from "./MatchupTipsPanel";
import * as ai from "../services/aiMatchupTips";
import type { ChampionDb } from "../types/champion";
import { axe } from "vitest-axe";
import { useAiGate } from "../services/aiGate";
import { DEFAULT_PREFS, usePrefsStore } from "../state/prefsStore";

vi.mock("../services/aiMatchupTips", () => ({
  getCachedMatchupTips: vi.fn(async () => null),
  generateMatchupTips: vi.fn(),
}));

const db = {
  patch: "16.21.1",
  champions: {
    "21": { id: "MissFortune", key: "21", name: "Miss Fortune" },
    "22": { id: "Ashe", key: "22", name: "Ashe" },
    "121": { id: "Khazix", key: "121", name: "Kha'Zix" },
    "222": { id: "Jinx", key: "222", name: "Jinx" },
  },
} as unknown as ChampionDb;

describe("MatchupTipsPanel", () => {
  beforeEach(() => {
    localStorage?.clear?.();
    vi.mocked(ai.getCachedMatchupTips).mockClear();
  });

  it("shows curated tips under the display name, plus tips for your champion against her", () => {
    render(<MatchupTipsPanel db={db} enemyKeys={["21"]} myChampionKey="22" myRole="BOTTOM" />);

    expect(screen.getAllByText(/vs Miss Fortune/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/vs MissFortune/)).toBeNull();
    // Curated notes are generic; the pair-specific tips are still looked up.
    expect(ai.getCachedMatchupTips).toHaveBeenCalledWith(22, 21, "BOTTOM", "16.21.1", "BOTTOM", "es");
  });

  it("lists who beats each enemy and how your champion does", () => {
    const counters = [
      { championKey: "22", vsChampionKey: "21", role: "BOTTOM" as const, winRate: 0.46, sampleSize: 500 },
      { championKey: "222", vsChampionKey: "21", role: "BOTTOM" as const, winRate: 0.55, sampleSize: 800 },
      { championKey: "121", vsChampionKey: "21", role: "BOTTOM" as const, winRate: 0.6, sampleSize: 20 },
    ];
    render(<MatchupTipsPanel db={db} enemyKeys={["21"]} myChampionKey="22" myRole="BOTTOM" counters={counters} />);
    const row = screen.getByTestId("matchup-counters");
    expect(row.textContent).toContain("Jinx");
    // Too few games to count.
    expect(row.textContent).not.toContain("Kha'Zix");
    expect(screen.getByText("pierdes: ganas el 46 %")).toBeTruthy();
  });

  it("asks the AI on its own for the lane opponent, but not with AI analysis turned off", async () => {
    const saved = usePrefsStore.getState();
    const lane = () => render(<MatchupTipsPanel db={db} enemyKeys={["21"]} myChampionKey="22" myRole="BOTTOM" />);
    vi.mocked(ai.generateMatchupTips).mockReset().mockResolvedValue("- consejo");
    try {
      usePrefsStore.setState({ prefs: { ...DEFAULT_PREFS, riotProxyUrl: "https://proxy.test", aiCoachEnabled: false } });
      const off = lane();
      await act(async () => {});
      expect(ai.getCachedMatchupTips).toHaveBeenCalled();
      expect(ai.generateMatchupTips).not.toHaveBeenCalled();
      off.unmount();

      usePrefsStore.setState({ prefs: { ...DEFAULT_PREFS, riotProxyUrl: "https://proxy.test", aiCoachEnabled: true } });
      lane();
      await waitFor(() => expect(ai.generateMatchupTips).toHaveBeenCalledTimes(1));
    } finally {
      usePrefsStore.setState(saved, true);
    }
  });

  it.each([
    ["game", /La IA está apagada mientras juegas o ves una partida/],
    ["unknown", /La IA espera: no se sabe si estás en partida/],
  ] as const)("%s: asks nothing, hides saved tips, says why once, and comes back on its own", async (gate, why) => {
    const saved = usePrefsStore.getState();
    vi.mocked(ai.generateMatchupTips).mockReset().mockResolvedValue("- consejo");
    vi.mocked(useAiGate).mockReturnValue(gate);
    const panel = () => <MatchupTipsPanel db={db} enemyKeys={["21", "121"]} myChampionKey="22" myRole="BOTTOM" key="p" />;
    try {
      usePrefsStore.setState({ prefs: { ...DEFAULT_PREFS, riotProxyUrl: "https://proxy.test", aiCoachEnabled: true } });
      const view = render(panel());
      await act(async () => {});
      expect(ai.getCachedMatchupTips).not.toHaveBeenCalled();
      expect(ai.generateMatchupTips).not.toHaveBeenCalled();
      expect(screen.getAllByRole("status")).toHaveLength(1);
      expect(screen.getByRole("status")).toHaveTextContent(why);
      expect(screen.queryByRole("button", { name: /Consejos con IA|consejos/i })).toBeNull();
      expect(await axe(view.container)).toHaveNoViolations();
      view.unmount();

      vi.mocked(useAiGate).mockReturnValue("open");
      render(panel());
      expect(await screen.findByText("consejo")).toBeInTheDocument();
      expect(ai.generateMatchupTips).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("status")).toBeNull();
    } finally {
      vi.mocked(useAiGate).mockReturnValue("open");
      usePrefsStore.setState(saved, true);
    }
  });

  it("asks the AI about the enemy's own role, not mine", () => {
    // Jungler vs Jinx: she is the enemy ADC, not "Jinx JUNGLE".
    render(<MatchupTipsPanel db={db} enemyKeys={["222"]} myChampionKey="121" myRole="JUNGLE" />);

    expect(ai.getCachedMatchupTips).toHaveBeenCalledWith(121, 222, "JUNGLE", "16.21.1", "BOTTOM", "es");
  });
});
