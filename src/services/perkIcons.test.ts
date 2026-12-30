import { afterEach, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

it("downloads nothing until a rune is on screen, and then only once", async () => {
  const list = [{ id: 8010, iconPath: "/lol-game-data/assets/v1/perk-images/Styles/Precision/Conqueror/Conqueror.png", name: "Conqueror" }];
  const net = vi.fn(async (_url: string) => ({ ok: true, json: async () => list }));
  vi.stubGlobal("fetch", net);
  vi.resetModules();
  const { getPerkIconUrl, subscribeToPerkIcons } = await import("./perkIcons");
  await Promise.resolve();
  // This module loads at startup, before the legal notice is accepted.
  expect(net).not.toHaveBeenCalled();

  const seen = vi.fn();
  const stop = subscribeToPerkIcons(seen);
  subscribeToPerkIcons(() => {});
  await vi.waitFor(() => expect(seen).toHaveBeenCalled());
  stop();
  expect(net).toHaveBeenCalledTimes(1);
  expect(getPerkIconUrl(8010)).toMatch(/perk-images\/styles\/precision\/conqueror\/conqueror\.png$/);
});
