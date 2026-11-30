import { describe, it, expect } from "vitest";
import { coachLiveGame } from "./liveCoachEngine";
import type { LiveGamePlayer, LiveGameScores } from "../services/liveClient";
import type { PowerSpikeProfile } from "../data/powerSpikes";
import es from "../i18n/locales/es.json";
import en from "../i18n/locales/en.json";

function spike(over: Partial<PowerSpikeProfile>): PowerSpikeProfile {
  return {
    level1to3: 5,
    level4to6: 6,
    firstItem: 7,
    twoItems: 9,
    fullBuild: 8,
    summaryKey: "powerSpikes.summary.Yasuo",
    ...over,
  };
}

function sc(o: Partial<LiveGameScores>): LiveGameScores {
  return { assists: 0, creepScore: 0, deaths: 0, kills: 0, wardScore: 0, ...o };
}

function p(over: Partial<LiveGamePlayer>): LiveGamePlayer {
  return {
    championName: "Ahri",
    isBot: false,
    isDead: false,
    level: 6,
    position: "MIDDLE",
    rawChampionName: "game_character_displayname_Ahri",
    scores: sc({}),
    skinID: 0,
    summonerName: "me",
    summonerSpells: {
      summonerSpellOne: { displayName: "Flash", rawDescription: "" },
      summonerSpellTwo: { displayName: "Ignite", rawDescription: "" },
    },
    team: "ORDER",
    items: [],
    ...over,
  };
}

const base = {
  laneOpponent: null,
  gameTime: 1200,
  nextDragonAt: null,
  nextBaronAt: null,
  currentGold: 0,
};

describe("coachLiveGame", () => {
  it("returns nothing without a player or too early", () => {
    expect(coachLiveGame({ ...base, me: null })).toEqual([]);
    expect(coachLiveGame({ ...base, me: p({}), gameTime: 30 })).toEqual([]);
  });

  it("flags heavy deaths as critical and ranks it first", () => {
    const r = coachLiveGame({
      ...base,
      me: p({ position: "JUNGLE", scores: sc({ kills: 1, deaths: 8, assists: 1 }) }),
    });
    expect(r[0].key).toBe("deaths-critical");
    expect(r[0].severity).toBe("critical");
  });

  it("does not scold a good game just for reaching 7 deaths (11/7/15)", () => {
    const r = coachLiveGame({
      ...base,
      me: p({ position: "JUNGLE", scores: sc({ kills: 11, deaths: 7, assists: 15 }) }),
    });
    expect(r.some((i) => i.key.startsWith("deaths-"))).toBe(false);
  });

  it("warns when behind your direct lane opponent in CS", () => {
    const r = coachLiveGame({
      ...base,
      me: p({ position: "MIDDLE", scores: sc({ creepScore: 80 }) }),
      laneOpponent: p({ championName: "Zed", position: "MIDDLE", scores: sc({ creepScore: 110 }) }),
      gameTime: 900,
    });
    expect(r.map((i) => i.key)).toContain("lane-behind");
  });

  it("praises a CS lead as a convertible advantage", () => {
    const r = coachLiveGame({
      ...base,
      me: p({ position: "MIDDLE", scores: sc({ creepScore: 120 }) }),
      laneOpponent: p({ championName: "Zed", position: "MIDDLE", scores: sc({ creepScore: 90 }) }),
      gameTime: 900,
    });
    const ahead = r.find((i) => i.key === "lane-ahead");
    expect(ahead?.severity).toBe("good");
  });

  it("falls back to an absolute CS-pace check without a resolved opponent", () => {
    const r = coachLiveGame({
      ...base,
      me: p({ position: "MIDDLE", scores: sc({ creepScore: 20 }) }),
      gameTime: 600,
    });
    expect(r.map((i) => i.key)).toContain("cs-pace");
  });

  it("prompts objective prep inside the spawn window", () => {
    const r = coachLiveGame({
      ...base,
      me: p({ position: "JUNGLE" }),
      gameTime: 300,
      nextDragonAt: 330,
    });
    expect(r).toEqual([
      expect.objectContaining({ key: "obj-dragon", severity: "warn" }),
    ]);
  });

  it("caps at 3 insights, highest severity first", () => {
    const r = coachLiveGame({
      ...base,
      me: p({ position: "MIDDLE", level: 3, scores: sc({ deaths: 8, creepScore: 10 }) }),
      laneOpponent: p({ championName: "Zed", position: "MIDDLE", level: 7, scores: sc({ creepScore: 120 }) }),
      gameTime: 900,
      nextDragonAt: 920,
      currentGold: 2500,
    });
    expect(r).toHaveLength(3);
    expect(r[0].severity).toBe("critical");
    expect(r.some((i) => i.severity === "info")).toBe(false); // recall dropped by cap
  });

  it("suggests a reset when sitting on gold", () => {
    const r = coachLiveGame({
      ...base,
      me: p({ position: "JUNGLE" }),
      gameTime: 900,
      currentGold: 2100,
    });
    expect(r).toEqual([
      expect.objectContaining({ key: "recall", severity: "info" }),
    ]);
  });

  it("nudges a retreat at critically low HP, but not when healthy", () => {
    const low = coachLiveGame({
      ...base,
      me: p({ position: "JUNGLE" }),
      myHpPct: 0.15,
    });
    expect(low).toContainEqual(
      expect.objectContaining({ key: "low-hp", severity: "warn" })
    );
    const healthy = coachLiveGame({
      ...base,
      me: p({ position: "JUNGLE" }),
      myHpPct: 0.6,
    });
    expect(healthy.some((i) => i.key === "low-hp")).toBe(false);
  });

  it("flags a power spike as a good aggression window", () => {
    const r = coachLiveGame({
      ...base,
      me: p({ position: "JUNGLE", level: 12 }),
      spikeProfile: spike({ twoItems: 9 }),
    });
    expect(r).toContainEqual(
      expect.objectContaining({ key: "spike-strong", severity: "good" })
    );
  });

  it("warns during a weak power window", () => {
    const r = coachLiveGame({
      ...base,
      me: p({ position: "JUNGLE", level: 2 }),
      spikeProfile: spike({ level1to3: 2 }),
    });
    expect(r).toContainEqual(
      expect.objectContaining({ key: "spike-weak", severity: "warn" })
    );
  });

  it("raises a critical soul-deny when the enemy is on soul point", () => {
    const r = coachLiveGame({
      ...base,
      me: p({ position: "JUNGLE" }),
      myTeam: "ORDER",
      dragonsByTeam: { ORDER: 1, CHAOS: 3 },
    });
    expect(r).toContainEqual(
      expect.objectContaining({ key: "soul-deny", severity: "critical" })
    );
  });

  it("flags our own soul point as a good objective to force", () => {
    const r = coachLiveGame({
      ...base,
      me: p({ position: "JUNGLE" }),
      myTeam: "ORDER",
      dragonsByTeam: { ORDER: 3, CHAOS: 0 },
    });
    expect(r).toContainEqual(
      expect.objectContaining({ key: "soul-take", severity: "good" })
    );
  });

  it("drops soul-deny / soul-take once the other team already has Soul", () => {
    const iHaveSoul = coachLiveGame({
      ...base,
      me: p({ position: "JUNGLE" }),
      myTeam: "ORDER",
      dragonsByTeam: { ORDER: 4, CHAOS: 3 },
    });
    expect(iHaveSoul.some((i) => i.key === "soul-deny")).toBe(false);
    const theyHaveSoul = coachLiveGame({
      ...base,
      me: p({ position: "JUNGLE" }),
      myTeam: "ORDER",
      dragonsByTeam: { ORDER: 3, CHAOS: 4 },
    });
    expect(theyHaveSoul.some((i) => i.key === "soul-take")).toBe(false);
  });

  it("Swiftplay: Soul is both drakes, so one drake is soul point unless split", () => {
    const swift = { ...base, me: p({ position: "JUNGLE" }), myTeam: "ORDER" as const, swiftplay: true };
    const theyHaveOne = coachLiveGame({ ...swift, dragonsByTeam: { ORDER: 0, CHAOS: 1 } });
    expect(theyHaveOne).toContainEqual(expect.objectContaining({ key: "soul-deny" }));
    const iHaveOne = coachLiveGame({ ...swift, dragonsByTeam: { ORDER: 1, CHAOS: 0 } });
    expect(iHaveOne).toContainEqual(expect.objectContaining({ key: "soul-take" }));
    // 1-1: nobody can get Soul any more.
    const split = coachLiveGame({ ...swift, dragonsByTeam: { ORDER: 1, CHAOS: 1 } });
    expect(split.some((i) => i.key.startsWith("soul-"))).toBe(false);
  });

  it("skips the recall tip off Summoner's Rift, keeps it when unspecified", () => {
    const args = { ...base, me: p({ position: "JUNGLE" }), gameTime: 900, currentGold: 2500 };
    expect(coachLiveGame({ ...args, isRift: false }).some((i) => i.key === "recall")).toBe(false);
    expect(coachLiveGame({ ...args, isRift: true }).some((i) => i.key === "recall")).toBe(true);
    expect(coachLiveGame(args).some((i) => i.key === "recall")).toBe(true);
  });

  it("warns while the enemy Baron buff is active, then stops once it expires", () => {
    const active = coachLiveGame({
      ...base,
      me: p({ position: "JUNGLE" }),
      gameTime: 1500,
      myTeam: "ORDER",
      lastBaronTeam: "CHAOS",
      lastBaronAt: 1440, // 60s ago -> still active
    });
    expect(active).toContainEqual(
      expect.objectContaining({ key: "baron-enemy", severity: "warn" })
    );

    const expired = coachLiveGame({
      ...base,
      me: p({ position: "JUNGLE" }),
      gameTime: 1700,
      myTeam: "ORDER",
      lastBaronTeam: "CHAOS",
      lastBaronAt: 1440, // 260s ago -> buff gone
    });
    expect(expired.some((i) => i.key === "baron-enemy")).toBe(false);
  });

  it("every emitted textKey resolves to a real translation", () => {
    const notes = (es as { liveCoach: Record<string, string> }).liveCoach;
    const scenarios = [
      { me: p({ scores: sc({ deaths: 8 }) }) },
      { me: p({ scores: sc({ deaths: 5 }) }) },
      { me: p({ position: "JUNGLE" }), myHpPct: 0.1 },
      {
        me: p({ position: "MIDDLE", scores: sc({ creepScore: 80 }) }),
        laneOpponent: p({ position: "MIDDLE", scores: sc({ creepScore: 115 }), level: 9 }),
        gameTime: 900,
      },
      {
        me: p({ position: "MIDDLE", scores: sc({ creepScore: 120 }) }),
        laneOpponent: p({ position: "MIDDLE", scores: sc({ creepScore: 90 }) }),
        gameTime: 900,
      },
      { me: p({ position: "MIDDLE", scores: sc({ creepScore: 10 }) }), gameTime: 600 },
      { me: p({ position: "JUNGLE" }), nextBaronAt: 1230 },
      { me: p({ position: "JUNGLE" }), nextDragonAt: 1230 },
      { me: p({ position: "JUNGLE" }), myTeam: "ORDER" as const, dragonsByTeam: { ORDER: 1, CHAOS: 3 } },
      { me: p({ position: "JUNGLE" }), myTeam: "ORDER" as const, dragonsByTeam: { ORDER: 3, CHAOS: 0 } },
      { me: p({ position: "JUNGLE", level: 12 }), spikeProfile: spike({ twoItems: 9 }) },
      { me: p({ position: "JUNGLE", level: 2 }), spikeProfile: spike({ level1to3: 2 }) },
      { me: p({ position: "JUNGLE" }), currentGold: 2500 },
      { me: p({ position: "JUNGLE", items: [{ itemID: 3340 } as never] }) },
      { me: p({ position: "BOTTOM", level: 9, items: [{ itemID: 3340 } as never] }) },
    ];
    const seen = new Set<string>();
    for (const s of scenarios) {
      for (const i of coachLiveGame({ ...base, ...s })) seen.add(i.textKey);
    }
    const orphans = [...seen].filter(
      (k) => !(k.replace("liveCoach.", "") in notes)
    );
    expect(orphans).toEqual([]);
    expect(seen.size).toBeGreaterThan(8);
  });
});

describe("coachLiveGame — trinket swap reminder", () => {
  const item = (itemID: number) => ({
    itemID,
    count: 1,
    slot: 6,
    price: 0,
    canUse: true,
    displayName: String(itemID),
    consumable: false,
  });
  const ward = [item(3340)];
  const swap = (r: ReturnType<typeof coachLiveGame>) => r.find((i) => i.key === "trinket-swap");

  it("tells a support once the support item places wards (Runic Compass on), out loud", () => {
    const at = (supportItem: number) =>
      swap(coachLiveGame({ ...base, gameTime: 420, me: p({ position: "UTILITY", items: [item(supportItem), item(3340)] }) }));
    expect(at(3865)).toBeUndefined(); // World Atlas: no wards yet
    for (const id of [3866, 3867, 3869, 3876])
      expect(at(id)).toMatchObject({ severity: "warn", textKey: "liveCoach.trinketSupport", speak: true });
  });

  it("tells a jungler from minute 8, around the first or second trip to base", () => {
    const at = (gameTime: number) => swap(coachLiveGame({ ...base, gameTime, me: p({ position: "JUNGLE", items: ward }) }));
    expect(at(479)).toBeUndefined();
    expect(at(480)).toMatchObject({ severity: "warn", textKey: "liveCoach.trinketOracle", speak: true });
  });

  it("tells an ADC at level 9, whatever the minute (Farsight is not sold before)", () => {
    const at = (level: number) =>
      swap(coachLiveGame({ ...base, gameTime: 600, me: p({ position: "BOTTOM", level, items: ward }) }));
    expect(at(8)).toBeUndefined();
    expect(at(9)).toMatchObject({ textKey: "liveCoach.trinketFarsight", speak: true });
  });

  it("goes away once swapped, and never shows for top or mid", () => {
    for (const id of [3364, 3363]) {
      expect(swap(coachLiveGame({ ...base, me: p({ position: "UTILITY", items: [item(id)] }) }))).toBeUndefined();
    }
    for (const position of ["TOP", "MIDDLE"]) {
      expect(swap(coachLiveGame({ ...base, me: p({ position, items: ward }) }))).toBeUndefined();
    }
  });

  it("not off the Rift", () => {
    const me = p({ position: "JUNGLE", items: ward });
    expect(swap(coachLiveGame({ ...base, me, isRift: false }))).toBeUndefined();
  });

  it("survives the top-3 cut ahead of other warnings", () => {
    const r = coachLiveGame({
      ...base,
      me: p({ position: "JUNGLE", items: ward, scores: sc({ deaths: 5 }) }),
      myHpPct: 0.1,
      nextDragonAt: 1230,
      nextBaronAt: 1230,
    });
    expect(r).toHaveLength(3);
    expect(swap(r)).toBeDefined();
  });

  it("has Spanish and English lines", () => {
    expect(es.liveCoach.trinketOracle).toMatch(/Lente del oráculo/);
    expect(es.liveCoach.trinketSupport).toMatch(/Lente del oráculo/);
    expect(en.liveCoach.trinketSupport).toMatch(/Oracle Lens/);
    expect(es.liveCoach.trinketFarsight).toMatch(/azul/);
    expect(en.liveCoach.trinketOracle).toMatch(/Oracle Lens/);
    expect(en.liveCoach.trinketFarsight).toMatch(/Farsight/);
  });
});
