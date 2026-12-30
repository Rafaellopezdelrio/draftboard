// The health probe: a web page answering 200 (hotel wifi, a gateway) is not our server.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: fetchMock }));
vi.mock("../services/riotApi", () => ({ getRiotProxyUrl: () => "https://proxy.test" }));

import { useNetworkStatus } from "./useNetworkStatus";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const answer = (type: string) => fetchMock.mockImplementation(async () => new Response("x", { status: 200, headers: { "content-type": type } }));

it("a page in HTML counts as not reachable, and it recovers with the real answer", async () => {
  answer("text/html; charset=utf-8");
  const { result } = renderHook(() => useNetworkStatus());
  await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
  expect(fetchMock).toHaveBeenCalled();
  expect(result.current.workerReachable).toBe(false);
  answer("application/json");
  await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
  expect(result.current.workerReachable).toBe(true);
});
