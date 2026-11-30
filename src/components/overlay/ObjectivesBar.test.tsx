import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ObjectivesBar, objectiveCells } from "./ObjectivesBar";
import type { DerivedTimers } from "../../services/liveTimers";

const T: DerivedTimers = {
  nextDragonAt: 600,
  nextDragonElder: false,
  nextBaronAt: null,
  grubsAt: 480,
  heraldAt: null,
};

describe("objectiveCells", () => {
  it("keeps the objectives still to come, soonest first", () => {
    expect(objectiveCells(T)).toEqual([
      { key: "grubs", at: 480 },
      { key: "drake", at: 600 },
    ]);
  });

  it("names the Elder when the next dragon is the Elder", () => {
    expect(objectiveCells({ ...T, nextDragonElder: true })[1].key).toBe("elder");
  });
});

describe("ObjectivesBar", () => {
  it("shows a countdown, 'up' once spawned, and the soul race dots", () => {
    render(<ObjectivesBar timers={T} gameTime={500} dragons={{ mine: 2, theirs: 1 }} />);
    // grubs are up (480 < 500), drake in 1:40
    expect(screen.getByTitle("Larvas del Vacío")).toHaveTextContent("¡Ya!");
    expect(screen.getByTitle("Dragón")).toHaveTextContent("1:40");
    const race = screen.getByLabelText("Dragones: tu equipo 2, rival 1");
    expect(race.querySelectorAll(".bg-good.rounded-full")).toHaveLength(2);
    expect(race.querySelectorAll(".bg-bad.rounded-full")).toHaveLength(1);
  });

  it("renders nothing with no objectives and no soul race", () => {
    const { container } = render(
      <ObjectivesBar
        timers={{ nextDragonAt: null, nextDragonElder: false, nextBaronAt: null, grubsAt: null, heraldAt: null }}
        gameTime={0}
        dragons={null}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });
});
