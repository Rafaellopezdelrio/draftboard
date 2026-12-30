import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { TeamStyleCard } from "./TeamStyleCard";
import type { Archetype, Champion } from "../types/champion";

const champ = (...archetypes: Archetype[]) => ({ archetypes }) as unknown as Champion;

describe("TeamStyleCard", () => {
  it("before any pick: the group's style, and that it follows the draft", () => {
    render(<TeamStyleCard style="poke" suggested="poke" team={[]} />);
    expect(screen.getByText(/Por vuestros campeones os va mejor: Poke y control de zonas/)).toBeInTheDocument();
    expect(screen.getByText(/la app cambia sola/)).toBeInTheDocument();
    expect(screen.getByText(/^Cómo suele ganar: pegar de lejos/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("no suggestion and no pick yet: says it waits for the first pick", () => {
    render(<TeamStyleCard style={null} suggested={null} team={[]} />);
    expect(screen.getByText("Cuando elija el primero de tu equipo, aquí sale a qué se parece vuestra composición.")).toBeInTheDocument();
  });

  it("with picks: what you are going for and what is still missing", () => {
    render(<TeamStyleCard style="engage" suggested="engage" team={[champ("engage")]} compact />);
    expect(screen.getByText("Vuestra composición apunta a: Engage")).toBeInTheDocument();
    expect(screen.getByTestId("team-style-gap")).toHaveTextContent("No tenéis alguien que aguante golpes.");
  });

  it("the draft went another way: says so", () => {
    render(<TeamStyleCard style="engage" suggested="poke" team={[champ("engage"), champ("frontline")]} />);
    expect(screen.getByText("El draft os lleva a Engage (por campeones os iba Poke y control de zonas).")).toBeInTheDocument();
    expect(screen.queryByTestId("team-style-gap")).toBeNull();
  });

  it("team complete: no missing line", () => {
    const five = [champ("engage"), champ("poke"), champ("poke"), champ("poke"), champ("poke")];
    render(<TeamStyleCard style="poke" suggested={null} team={five} />);
    expect(screen.queryByTestId("team-style-gap")).toBeNull();
  });
});
