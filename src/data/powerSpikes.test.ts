// Every champion in the role map has a spike profile, and every profile has a
// one-line summary in both UI languages (the live coach reads it aloud).

import { describe, it, expect } from "vitest";
import { CHAMPION_ROLES } from "./championRoles";
import { getPowerSpikes, powerSpikeBars } from "./powerSpikes";
import es from "../i18n/locales/es.json";
import en from "../i18n/locales/en.json";

const ids = Object.keys(CHAMPION_ROLES);

describe("powerSpikes coverage", () => {
  it("has a profile for every champion", () => {
    expect(ids.filter((id) => !getPowerSpikes(id))).toEqual([]);
  });

  it("rates every window 0-10", () => {
    for (const id of ids) {
      for (const bar of powerSpikeBars(getPowerSpikes(id)!)) {
        expect(Number.isInteger(bar.value) && bar.value >= 0 && bar.value <= 10, `${id} ${bar.labelKey}`).toBe(true);
      }
    }
  });

  it("has an es and en summary for every profile", () => {
    const esSum = es.powerSpikes.summary as Record<string, string>;
    const enSum = en.powerSpikes.summary as Record<string, string>;
    const missing = ids.filter((id) => {
      const key = getPowerSpikes(id)!.summaryKey.replace("powerSpikes.summary.", "");
      return !esSum[key]?.trim() || !enSum[key]?.trim();
    });
    expect(missing).toEqual([]);
  });
});
