// TrackingStatusBar contract:
//   - Every pill says its state in plain words, no "LCU OK" / "10b 1p".
//   - Client pill: open/closed with the connection reason (or default copy) as title.
//   - Draft pill: "Bloqueos: N · Elegidos: N" once there is any pick/ban.
//   - Phase pill: where the player is in the client, in words.
//   - Live pill: game minute while the snapshot is < 10s old, "parados hace N s"
//     when older, "No llegan datos" when phase=InProgress but no live data.
//   - A 1s tick re-renders so the freshness counter advances on its own.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { TrackingStatusBar } from "./TrackingStatusBar";
import { useDraftStore } from "../state/draftStore";
import type { LiveGameState } from "../hooks/useLiveGame";
import type { GamePhase } from "../state/inGameDetection";
import es from "../i18n/locales/es.json";
import en from "../i18n/locales/en.json";

const live = vi.hoisted(() => ({ state: { inGame: false, snapshot: null } as unknown }));
vi.mock("../hooks/useLiveGame", () => ({
  useLiveGame: () => live.state,
}));

const NOW = 1_000_000;

function setLive(s: Partial<LiveGameState>) {
  live.state = { inGame: false, snapshot: null, ...s };
}

function snap(gameTime: number) {
  return { gameData: { gameMode: "CLASSIC", gameTime, mapNumber: 11 } } as unknown as LiveGameState["snapshot"];
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  useDraftStore.getState().reset();
  setLive({});
});

afterEach(() => {
  vi.useRealTimers();
});

describe("TrackingStatusBar", () => {
  it("shows LCU OFF, empty draft, no phase and idle live when nothing is connected", () => {
    render(<TrackingStatusBar lcuStatus={{ connected: false }} gamePhase={null} />);

    const lcu = screen.getByTitle(/Five Shift no ve el cliente/);
    expect(lcu).toHaveTextContent("Cliente cerrado");
    expect(lcu).toHaveClass("text-bad");

    const draft = screen.getByTitle(/Aún no hay selección/);
    expect(draft).toHaveTextContent("Sin selección");
    expect(draft).toHaveClass("text-white/45");

    const phase = screen.getByTitle("Dónde estás ahora en el cliente de LoL");
    expect(phase).toHaveTextContent("Sin partida");

    const liveEl = screen.getByTitle("Los datos de la partida llegan solo mientras juegas");
    expect(liveEl).toHaveTextContent("Datos de partida: aún no");
    // No jargon left anywhere in the bar.
    expect(document.body).not.toHaveTextContent(/LCU|Live|Draft|FALTA/);
  });

  it("uses the LCU reason as title when provided, and default copy when connected", () => {
    const { rerender } = render(
      <TrackingStatusBar lcuStatus={{ connected: false, reason: "lockfile missing" }} gamePhase={null} />
    );
    expect(screen.getByTitle("lockfile missing")).toHaveTextContent("Cliente cerrado");

    rerender(<TrackingStatusBar lcuStatus={{ connected: true }} gamePhase="Lobby" />);
    const lcu = screen.getByTitle("Five Shift ve el cliente de LoL");
    expect(lcu).toHaveTextContent("Cliente abierto");
    expect(lcu).toHaveClass("text-good");
    const phase = screen.getByTitle("Dónde estás ahora en el cliente de LoL");
    expect(phase).toHaveTextContent("En la sala");
    expect(phase).toHaveClass("text-accent");
  });

  it("counts picks and bans from the draft store", () => {
    const s = useDraftStore.getState();
    s.setPick("ally", 0, "266");
    s.setPick("enemy", 2, "64");
    s.setPick("enemy", 3, "1");
    s.setBan("ally", 0, "10");

    render(<TrackingStatusBar lcuStatus={{ connected: true }} gamePhase="ChampSelect" />);
    const draft = screen.getByTitle("Selección leída del cliente de LoL");
    expect(draft).toHaveTextContent("Bloqueos: 1 · Elegidos: 3");
    expect(screen.getByTitle("Dónde estás ahora en el cliente de LoL")).toHaveTextContent("Selección de campeones");
    expect(draft).toHaveClass("text-good");
  });

  it("counts two locked bans and no picks despite ten slots and a hovered pick", () => {
    const s = useDraftStore.getState();
    for (let i = 0; i < 5; i++) {
      s.setBan("ally", i, null);
      s.setBan("enemy", i, null);
    }
    s.setPick("ally", 0, "14");
    const ban = { type: "ban", id: 1, actorCellId: 0, championId: 90, completed: true, isAllyAction: true };
    const actions = [[ban, { ...ban, id: 2, actorCellId: 1, championId: 17 },
      { ...ban, id: 3, actorCellId: 2, completed: false },
      { ...ban, id: 4, type: "pick", championId: 14, completed: false }]];
    render(<TrackingStatusBar lcuStatus={{ connected: true }} gamePhase="ChampSelect" actions={actions} />);
    expect(screen.getByText("Bloqueos: 2 · Elegidos: 0")).toBeInTheDocument();
  });

  it("ignores empty ban slots when actions are unavailable", () => {
    useDraftStore.getState().setBan("enemy", 4, null);
    render(<TrackingStatusBar lcuStatus={{ connected: true }} gamePhase="Lobby" />);
    expect(screen.getByText("Sin selección")).toBeInTheDocument();
  });

  it("treats bans alone (enemy side) as draft data", () => {
    useDraftStore.getState().setBan("enemy", 0, "10");
    render(<TrackingStatusBar lcuStatus={{ connected: true }} gamePhase="ChampSelect" />);
    expect(screen.getByTitle("Selección leída del cliente de LoL")).toHaveTextContent("Bloqueos: 1 · Elegidos: 0");
  });

  it("shows the game minute for a fresh live snapshot", () => {
    setLive({ inGame: true, snapshot: snap(312), snapshotAt: NOW - 3000 });
    render(<TrackingStatusBar lcuStatus={{ connected: true }} gamePhase="InProgress" />);

    const liveEl = screen.getByTitle("Llegan los datos de la partida");
    expect(liveEl).toHaveTextContent("Minuto 5");
    expect(liveEl).toHaveClass("text-good");
    expect(liveEl.querySelector("svg")).toHaveClass("animate-pulse");
  });

  it("flips to stale once the snapshot is 10s or older", () => {
    setLive({ inGame: true, snapshot: snap(600), snapshotAt: NOW - 9000 });
    render(<TrackingStatusBar lcuStatus={{ connected: true }} gamePhase="InProgress" />);
    expect(screen.getByTitle("Llegan los datos de la partida")).toHaveTextContent("Minuto 10");

    // The 1s tick moves it on its own.
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    const liveEl = screen.getByTitle(/Hace más de 10 segundos/);
    expect(liveEl).toHaveTextContent("Datos parados hace 10 s");
    expect(liveEl).toHaveClass("text-meh");
  });

  it("flags missing live data when the phase is InProgress but no game is detected", () => {
    setLive({ inGame: false });
    render(<TrackingStatusBar lcuStatus={{ connected: true }} gamePhase="InProgress" />);
    const liveEl = screen.getByTitle(/Estás en partida pero no llegan datos/);
    expect(liveEl).toHaveTextContent("No llegan datos");
    expect(liveEl).toHaveClass("text-bad");
  });

  it("names every phase the client can report, reconnecting included", () => {
    render(<TrackingStatusBar lcuStatus={{ connected: true }} gamePhase={"Reconnect" as GamePhase} />);
    expect(screen.getByTitle("Dónde estás ahora en el cliente de LoL")).toHaveTextContent("Reconectando");

    const phases = ["None", "Lobby", "Matchmaking", "CheckedIntoTournament", "ReadyCheck", "ChampSelect", "GameStart",
      "FailedToLaunch", "InProgress", "Reconnect", "WaitingForStats", "PreEndOfGame", "EndOfGame", "TerminatedInError"];
    for (const names of [es.tracking.phase, en.tracking.phase] as Record<string, string>[]) {
      expect(phases.filter((p) => !names[p])).toEqual([]);
    }
  });

  it("clears its tick interval on unmount", () => {
    const { unmount } = render(<TrackingStatusBar lcuStatus={{ connected: true }} gamePhase={null} />);
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
