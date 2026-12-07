import { describe, it, expect } from "vitest";
import { mainPosition, queueLabel, queueSummary, teamGameLine } from "./coachTeamContext";
import type { MatchFull, MatchParticipant } from "../services/riotApi";

const p = (puuid: string, championId: number, teamId: number, position: string, phys: number, magic: number, vision: number) =>
  ({
    puuid,
    championId,
    teamId,
    position,
    win: teamId === 100,
    physicalDamageDealtToChampions: phys,
    magicDamageDealtToChampions: magic,
    visionScore: vision,
  }) as MatchParticipant;

const obj = (dragon: number, baron: number, tower: number) => ({
  baron: { kills: baron },
  dragon: { kills: dragon },
  tower: { kills: tower },
  riftHerald: { kills: 0 },
  inhibitor: { kills: 0 },
});

const full: MatchFull = {
  matchId: "EUW1_1",
  durationSec: 1860,
  endTsMs: 0,
  queueId: 710,
  participants: [
    p("top", 86, 100, "TOP", 9000, 0, 10),
    p("me", 254, 100, "JUNGLE", 12000, 0, 30),
    p("mid", 103, 100, "MIDDLE", 0, 15000, 20),
    p("adc", 222, 100, "BOTTOM", 14000, 0, 12),
    p("sup", 412, 100, "UTILITY", 0, 0, 48),
    p("e1", 122, 200, "TOP", 10000, 0, 8),
    p("e2", 121, 200, "JUNGLE", 9000, 0, 20),
    p("e3", 238, 200, "MIDDLE", 12000, 0, 15),
    p("e4", 51, 200, "BOTTOM", 13000, 0, 10),
    p("e5", 117, 200, "UTILITY", 0, 6000, 40),
  ],
  teams: [
    { teamId: 100, win: true, objectives: obj(3, 1, 8) },
    { teamId: 200, win: false, objectives: obj(1, 0, 3) },
  ],
};

const names: Record<number, string> = { 86: "Garen", 254: "Vi", 103: "Ahri", 222: "Jinx", 412: "Thresh", 122: "Darius", 121: "Kha'Zix", 238: "Zed", 51: "Caitlyn", 117: "Lulu" };

describe("coachTeamContext", () => {
  it("names the 5-player queue apart from flex", () => {
    expect(queueLabel(710, "es")).toBe("Cola de 5");
    expect(queueLabel(440, "es")).toBe("Flex");
    expect(queueLabel(999, "es")).toBe("Otra");
  });

  it("counts games and wins per queue", () => {
    const games = [
      { queueId: 710, win: true },
      { queueId: 710, win: false },
      { queueId: 420, win: true },
    ];
    expect(queueSummary(games, "es")).toBe("Cola de 5: 2 (1 ganadas); Solo/Dúo: 1 (1 ganadas)");
  });

  it("finds the main position", () => {
    expect(mainPosition([{ position: "JUNGLE" }, { position: "JUNGLE" }, { position: "TOP" }])).toBe("JUNGLE");
    expect(mainPosition([])).toBeNull();
  });

  it("writes both teams by position with damage type, vision and objectives", () => {
    expect(teamGameLine(full, "me", names, "es")).toBe(
      "W · Cola de 5 · 31 min | tu equipo: Garen top, Vi jungla (tú), Ahri medio, Jinx tirador, Thresh apoyo (daño 70 % físico)" +
        " | rivales: Darius top, Kha'Zix jungla, Zed medio, Caitlyn tirador, Lulu apoyo (daño 88 % físico)" +
        " | tu visión 30, media de tu equipo 24 | dragones 3-1, barones 1-0, torres 8-3"
    );
  });

  it("skips games you are not in and remakes", () => {
    expect(teamGameLine(full, "nobody", names, "es")).toBeNull();
    expect(teamGameLine({ ...full, durationSec: 200 }, "me", names, "es")).toBeNull();
  });
});
