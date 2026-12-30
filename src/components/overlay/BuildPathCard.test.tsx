// usePlannedBuild: the buying plan used in game.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

vi.mock("../../services/opggBuilds", () => ({ fetchOpggBuild: vi.fn(), topBuild: (b: unknown) => b }));
vi.mock("../../engine/buildPath", () => ({ planFromBuild: () => [3118, 3157], planNextPurchase: () => null }));

import { fetchOpggBuild } from "../../services/opggBuilds";
import { usePlannedBuild } from "./BuildPathCard";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("usePlannedBuild", () => {
  it("server down when the game starts: the plan arrives once it is back, and is not asked for again", async () => {
    vi.mocked(fetchOpggBuild).mockReset().mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue({} as never);
    const { result } = renderHook(() => usePlannedBuild("Ahri", "MIDDLE"));
    await act(async () => {});
    expect(result.current).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(15_000)));
    expect(result.current).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(30_000)));
    expect(result.current).toEqual([3118, 3157]);
    await act(async () => void (await vi.advanceTimersByTimeAsync(3_600_000)));
    expect(fetchOpggBuild).toHaveBeenCalledTimes(3);
  });
});
