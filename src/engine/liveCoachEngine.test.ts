import { describe, it, expect } from "vitest";
import { coachLiveGame } from "./liveCoachEngine";
import type { LiveGamePlayer, LiveGameScores } from "../services/liveClient";
import es from "../i18n/locales/es.json";
import en from "../i18n/locales/en.json";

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
    });
    expect(r).toHaveLength(3);
    expect(r[0].severity).toBe("critical");
  });

  it("mentions critically low HP, but not when healthy", () => {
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

  // In game the app says what is happening, never what to do about it.
  it("says nothing about a trinket to swap: it would only be advice", () => {
    expect(coachLiveGame({ ...base, me: p({ position: "JUNGLE", items: [{ itemID: 3340 } as never] }) })).toEqual([]);
  });

  it("advice does not take the place of a fact in the top 3", () => {
    const r = coachLiveGame({
      ...base,
      me: p({ position: "JUNGLE", level: 2, items: [{ itemID: 3340 } as never], scores: sc({ deaths: 5 }) }),
      myHpPct: 0.1,
      nextDragonAt: 1230,
    });
    expect(r.map((i) => i.key)).toEqual(["deaths-warn", "low-hp", "obj-dragon"]);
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
      { me: p({ position: "JUNGLE" }), myTeam: "ORDER" as const, lastBaronTeam: "CHAOS" as const, lastBaronAt: 1100 },
      { me: p({ position: "JUNGLE" }), myTeam: "ORDER" as const, lastBaronTeam: "ORDER" as const, lastBaronAt: 1100 },
    ];
    const seen = new Set<string>();
    for (const s of scenarios) {
      for (const i of coachLiveGame({ ...base, ...s })) seen.add(i.textKey);
    }
    const orphans = [...seen].filter(
      (k) => !(k.replace("liveCoach.", "") in notes)
    );
    expect(orphans).toEqual([]);
    // Every line there is gets used, and each has its plain-language twin.
    expect([...seen].map((x) => x.replace("liveCoach.", "")).sort()).toEqual(Object.keys(es.simpleLive.coach).sort());
    // On screen, in the overlay and out loud: facts, no options to pick from.
    const OFFERS = /Opci|[Pp]uede|[Pp]odéi|Suele|[Oo]ption|\b[Cc]an\b|often|typical|normal/;
    for (const all of [es, en] as unknown as Array<{ liveCoach: Record<string, string>; simpleLive: { coach: Record<string, string> } }>)
      for (const k of [...seen].map((x) => x.replace("liveCoach.", "")))
        for (const line of [all.liveCoach[k], all.simpleLive.coach[k]]) expect(line).not.toMatch(OFFERS);
  });
});
