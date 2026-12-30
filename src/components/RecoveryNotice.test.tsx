// The notice about damaged data, in both languages. When it shows and when it
// goes is covered with the whole shell in App.test.tsx.

import { describe, it, expect, vi, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { RecoveryNotice } from "./RecoveryNotice";
import * as dbBackup from "../services/dbBackup";
import * as settingsRepo from "../services/settingsRepo";
import { ACCOUNT_CHANGED_EVENT } from "../services/accountResolve";
import { setUiLocale, type UiLocale } from "../i18n";

afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => { await setUiLocale("es"); });
});

async function show(lang: string, status: dbBackup.RecoveryStatus) {
  vi.spyOn(dbBackup, "getRecoveryStatus").mockResolvedValue(status);
  await act(async () => { await setUiLocale(lang as UiLocale); });
  render(<RecoveryNotice onOpen={vi.fn()} />);
  await act(async () => {});
}

const damaged = [{ path: "x", foundSecs: 1_766_500_000, sizeBytes: 1 }];

describe("RecoveryNotice", () => {
  it.each([
    ["es", /empezado vacía.*23 de diciembre de 2025.*No se ha borrado nada.*Ajustes, Preferencias/, "Ver qué puedo recuperar", "Cerrar aviso"],
    ["en", /started empty.*December 23, 2025.*Nothing was deleted.*Settings, Preferences/, "See what I can recover", "Close notice"],
  ])("says what happened, when, and where to find it later (%s)", async (lang, text, open, close) => {
    await show(lang, { pending: true, damaged });
    expect(screen.getByRole("alert")).toHaveTextContent(text);
    expect(screen.getByRole("button", { name: open })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: close })).toBeInTheDocument();
  });

  it("still tells when the damaged file is no longer there", async () => {
    await show("es", { pending: true, damaged: [] });
    expect(screen.getByRole("alert")).not.toHaveTextContent(/1970|Pasó el/);
  });

  it.each([
    ["es", /no ha podido cifrar una clave.*Las copias de seguridad se hacen sin ella.*Ajustes/, "Cerrar aviso"],
    ["en", /couldn't encrypt a saved key.*Backups are made without it.*Settings/, "Close notice"],
  ])("tells that a key is not encrypted, until it is closed (%s)", async (lang, text, close) => {
    await show(lang, { pending: false, damaged: [], bareKeys: true });
    expect(screen.getByRole("alert")).toHaveTextContent(text);
    fireEvent.click(screen.getByRole("button", { name: close }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("damaged data first, then the key", async () => {
    await show("es", { pending: true, damaged, bareKeys: true });
    expect(screen.getByRole("alert")).toHaveTextContent(/empezado vacía/);
    fireEvent.click(screen.getByRole("button", { name: "Cerrar aviso" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/cifrar una clave/);
  });

  it.each([
    ["es", "keys", /No se ha restaurado la copia que elegiste.*Windows no ha podido cifrar una clave.*Tus datos siguen como estaban.*no se ha tocado/, "Elegir otra vez", "Cerrar aviso"],
    ["en", "keys", /The backup you chose was not restored.*Windows couldn't encrypt a key.*Your data is unchanged.*was not touched/, "Choose again", "Close notice"],
    ["es", "newer", /versión más nueva/, "Elegir otra vez", "Cerrar aviso"],
    ["en", "damaged", /damaged/, "Choose again", "Close notice"],
    ["es", "foreign", /no es una copia de esta app/, "Elegir otra vez", "Cerrar aviso"],
    ["en", "something-new", /couldn't apply it safely/, "Choose again", "Close notice"],
  ])("a restore dropped at start is told, with why (%s, %s)", async (lang, why, text, again, close) => {
    const closed = vi.spyOn(dbBackup, "dismissRestoreNotice").mockResolvedValue();
    await show(lang, { pending: false, damaged: [], restoreCancelled: why });
    expect(screen.getByRole("alert")).toHaveTextContent(text);
    expect(screen.getByRole("alert")).not.toHaveTextContent(/recovery\.|db:/);
    expect(screen.getByRole("button", { name: again })).toBeInTheDocument();
    expect(closed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: close }));
    expect(closed).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["es", 1, /Hay 1 partida guardada dos veces con datos distintos.*No ha juntado ni borrado nada/, "Cerrar aviso"],
    ["es", 3, /Hay 3 partidas guardadas dos veces/, "Cerrar aviso"],
    ["en", 1, /1 game is stored twice with different data.*Nothing was merged or deleted/, "Close notice"],
    ["en", 3, /3 games are stored twice/, "Close notice"],
  ])("games that contradict each other are told (%s, %i)", async (lang, n, text, close) => {
    vi.spyOn(settingsRepo, "doubtfulGames").mockResolvedValue(n);
    const closed = vi.spyOn(settingsRepo, "dismissDoubtfulGames").mockResolvedValue();
    await show(lang, { pending: false, damaged: [] });
    expect(screen.getByRole("alert")).toHaveTextContent(text);
    fireEvent.click(screen.getByRole("button", { name: close }));
    expect(closed).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("found while the app is open: told at once, and gone with another account", async () => {
    const games = vi.spyOn(settingsRepo, "doubtfulGames").mockResolvedValue(0);
    await show("es", { pending: false, damaged: [] });
    expect(screen.queryByRole("alert")).toBeNull();
    games.mockResolvedValue(2);
    await act(async () => { window.dispatchEvent(new CustomEvent(settingsRepo.DOUBTFUL_GAMES_EVENT)); });
    expect(screen.getByRole("alert")).toHaveTextContent(/Hay 2 partidas/);
    games.mockResolvedValue(0);
    await act(async () => { window.dispatchEvent(new CustomEvent(ACCOUNT_CHANGED_EVENT)); });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("one at a time, none is lost", async () => {
    vi.spyOn(settingsRepo, "doubtfulGames").mockResolvedValue(1);
    await show("es", { pending: true, damaged, bareKeys: true, restoreCancelled: "keys" });
    for (const text of [/empezado vacía/, /No se ha restaurado/, /guardada dos veces/, /cifrar una clave guardada/]) {
      expect(screen.getAllByRole("alert")).toHaveLength(1);
      expect(screen.getByRole("alert")).toHaveTextContent(text);
      fireEvent.click(screen.getByRole("button", { name: "Cerrar aviso" }));
    }
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows nothing once closed", async () => {
    await show("es", { pending: false, damaged });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
