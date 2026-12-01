import { describe, it, expect } from "vitest";
import { accentVars, DEFAULT_ACCENT, parseAccent } from "./accentColor";

describe("accentColor", () => {
  it("reads any HTML hex code, with or without # and in short form", () => {
    expect(parseAccent("#FF6B8A")).toBe("#ff6b8a");
    expect(parseAccent(" ff6b8a ")).toBe("#ff6b8a");
    expect(parseAccent("#abc")).toBe("#aabbcc");
  });

  it("rejects what is not a colour", () => {
    for (const bad of ["", "#12345", "#ggg000", "red", null, undefined]) {
      expect(parseAccent(bad)).toBeNull();
    }
  });

  it("still understands the old theme names", () => {
    expect(parseAccent("mint")).toBe(DEFAULT_ACCENT);
    expect(parseAccent("sapphire")).toBe("#4dabf7");
  });

  it("derives the light, soft and deep shades from the colour", () => {
    const v = accentVars("#7b6dff");
    expect(v["--color-accent"]).toBe("#7b6dff");
    expect(v["--brand-rgb"]).toBe("123 109 255");
    // Within a step of App.css's hand-picked violet (#a99fff, #8f83ff).
    expect(v["--color-accent-soft"]).toBe("#a9a0ff");
    expect(v["--primary"]).toBe("linear-gradient(180deg, #8f83ff, #6c60e0)");
  });
});
