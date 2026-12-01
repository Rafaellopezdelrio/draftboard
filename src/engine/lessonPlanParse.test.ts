import { describe, it, expect } from "vitest";
import { parsePlan } from "./lessonPlanParse";

const NEW_ES = `Día 1: Menos muertes
Objetivo: morir 5 veces o menos por partida.
Ejercicio: juega 2 partidas mirando el minimapa cada vez que vuelvas de la base.
Cómo comprobarlo: mira tus muertes en el resumen.

Día 2: Más visión
Objetivo: poner 3 guardianes antes del minuto 10.
Ejercicio: en cada vuelta a base compra un guardián de control.
Cómo comprobarlo: cuenta los guardianes en el resumen.

Día 3: Súbditos
Objetivo: llegar a 6 súbditos por minuto.
Ejercicio: 15 minutos en la herramienta de práctica rematando súbditos.
Cómo comprobarlo: mira tus súbditos por minuto al acabar.`;

// As saved by the old prompt (Rafael's plan of 1/12/2026, shortened).
const OLD_ES = `- Día 1: objetivo = ganar al menos 6 de cada 10 gankings en la botlane. ejercicio = juega 30 min de jungla enfocándote solo en gankear botlane; registra cuántas veces llegas. verifica mirando el resumen de partida.
- Día 2: objetivo=reducir las muertes a menos de 5 por partida; ejercicio=juega 2 partidas intentando no morir más de 4 veces; verifica contando tus muertes al final de cada partida.
- Día 3: objetivo = tener visión en el río; ejercicio = coloca guardianes; verifica que al menos 3 de 5 ganks salen bien.`;

describe("parsePlan", () => {
  it("reads the current format: one line per part, with a title", () => {
    const days = parsePlan(NEW_ES)!;
    expect(days).toHaveLength(3);
    expect(days[0]).toEqual({
      day: 1,
      title: "Menos muertes",
      goal: "Morir 5 veces o menos por partida.",
      drill: "Juega 2 partidas mirando el minimapa cada vez que vuelvas de la base.",
      check: "Mira tus muertes en el resumen.",
    });
    expect(days[2].title).toBe("Súbditos");
  });

  it("reads the old one-line format with = and a bare 'verifica'", () => {
    const days = parsePlan(OLD_ES)!;
    expect(days).toHaveLength(3);
    expect(days[0].title).toBe("");
    expect(days[0].goal).toBe("Ganar al menos 6 de cada 10 gankings en la botlane.");
    expect(days[0].drill).toBe(
      "Juega 30 min de jungla enfocándote solo en gankear botlane; registra cuántas veces llegas."
    );
    expect(days[0].check).toBe("Mirando el resumen de partida.");
    expect(days[1].goal).toBe("Reducir las muertes a menos de 5 por partida");
    expect(days[2].check).toBe("Que al menos 3 de 5 ganks salen bien.");
  });

  it("reads English labels and keeps a bare 'check' inside the text", () => {
    const en = `Day 1: Fewer deaths
Goal: check the minimap before every fight and die 5 times or fewer.
Drill: play 2 games.
How to check: count your deaths.
Day 2: Vision
Goal: 3 wards before minute 10.
Drill: buy a control ward every back.
How to check: look at the summary.
Day 3: Minions
Goal: 6 minions per minute.
Drill: practice tool for 15 minutes.
How to check: look at the summary.`;
    const days = parsePlan(en)!;
    expect(days[0].goal).toBe("Check the minimap before every fight and die 5 times or fewer.");
    expect(days[0].check).toBe("Count your deaths.");
  });

  it("gives up on text that is not a day plan", () => {
    expect(parsePlan("Juega más seguro y mira el minimapa.")).toBeNull();
    expect(parsePlan("Día 1: algo\nDía 2: otra cosa\nDía 3: y otra")).toBeNull();
  });
});
