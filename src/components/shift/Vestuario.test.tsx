import { afterEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { Vestuario } from "./Vestuario";

afterEach(() => window.history.replaceState(null, "", "/"));

it("shows only unassigned slots and disabled actions without demo mode", () => {
  render(<Vestuario demo={vi.fn()} />);
  expect(screen.getByText("Todavía no tienes equipo")).toBeVisible();
  expect(screen.getAllByText("Sin asignar")).toHaveLength(5);
  expect(screen.getByRole("button", { name: /Crear equipo.*Próximamente/ })).toBeDisabled();
  expect(screen.getByRole("button", { name: /Unirme a un equipo.*Próximamente/ })).toBeDisabled();
  expect(screen.queryByText(/Equipo de ejemplo|Jugador 1|Rival A/)).toBeNull();
});

it("mounts the public example only for ?demo and drops it when leaving", async () => {
  window.history.replaceState(null, "", "/?demo");
  const demo = vi.fn();
  const { rerender } = render(<Vestuario demo={demo} />);
  expect(await screen.findByText("Equipo de ejemplo")).toBeVisible();
  expect(screen.getByText("Jugador 1")).toBeVisible();
  window.history.replaceState(null, "", "/");
  rerender(<Vestuario demo={demo} />);
  expect(screen.getByText("Todavía no tienes equipo")).toBeVisible();
  expect(screen.queryByText(/Equipo de ejemplo|Jugador 1|Rival A/)).toBeNull();
});
