import { describe, it, expect } from "vitest";
import { nota } from "./ScoreRing";

describe("nota", () => {
  it("shows the 0-100 score as a 0-10 grade", () => {
    expect(nota(72)).toBe("7.2");
    expect(nota(5)).toBe("0.5");
    expect(nota(66.6)).toBe("6.7");
    expect(nota(100)).toBe("10");
    expect(nota(0)).toBe("0.0");
  });
});
