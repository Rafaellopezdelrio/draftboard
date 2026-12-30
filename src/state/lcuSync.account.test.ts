import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ me: vi.fn() }));
vi.mock("../services/lcuService", async (original) => ({
  ...(await original<typeof import("../services/lcuService")>()),
  getCurrentSummoner: m.me,
  subscribeStatus: async () => () => {},
  subscribeChampSelect: async () => () => {},
  fetchCurrentChampSelect: async () => null,
}));

import { ACCOUNT_CHANGED_EVENT } from "../services/accountResolve";
import { useLcuSync } from "./lcuSync";

it("another account: the player's identity is read again, and a late answer of the old one is dropped", async () => {
  let old!: (v: unknown) => void;
  m.me.mockReturnValueOnce(new Promise((r) => (old = r))).mockResolvedValue({ puuid: "B" });
  const { result, unmount } = renderHook(() => useLcuSync());
  await act(async () => { window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT)); });
  await act(async () => { old({ puuid: "A" }); });
  expect(result.current.myPuuid).toBe("B");
  m.me.mockResolvedValue({ puuid: "C" });
  await act(async () => { window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT)); });
  expect(result.current.myPuuid).toBe("C");
  unmount();
});
