import { describe, expect, it } from "vitest";
import { parseMayhemOffers, updateMayhemOffers } from "./mayhemOffers";
const three = {
  augment_1: { name: "Scopier Weapons" },
  augment_2: { name: "Rabble Rousing" },
  augment_3: { name: "Soul Eater" },
};
describe("Mayhem offer adapter", () => {
  it("preserves 3 offer slots from a JSON event", () => {
    expect(parseMayhemOffers(JSON.stringify(three)).map(x => x.slot)).toEqual([1, 2, 3]);
  });
  it("handles a fourth offer, even when incoming keys are out of order", () => {
    const payload = { augment_4: { name: "Example" }, ...three };
    expect(parseMayhemOffers(payload).map(x => x.slot)).toEqual([1, 2, 3, 4]);
  });
  it("does not shift labels left when a card is missing", () => {
    expect(parseMayhemOffers({ augment_2: null, augment_3: { name: " Soul Eater " } }))
      .toEqual([{ slot: 3, name: "Soul Eater" }]);
  });
  it.each(["picked", "closed", "gameEnded", "sourceLost"] as const)("hides on %s", kind => {
    expect(updateMayhemOffers({ kind })).toEqual({ open: false, offers: [] });
  });
  it.each(["{", "{}", "[]", null, { augment_1: { name: " " } }])("hides on an invalid update", payload => {
    expect(updateMayhemOffers({ kind: "offers", payload })).toEqual({ open: false, offers: [] });
  });
});
