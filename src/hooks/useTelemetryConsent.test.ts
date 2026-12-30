// A "no" to telemetry stays a no: after a restored copy, and while the legal
// notice waits for an answer.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const rep = vi.hoisted(() => ({ forgetInstallId: vi.fn(), trackUsage: vi.fn() }));
vi.mock("../services/reports", () => rep);
const sen = vi.hoisted(() => ({ initSentry: vi.fn(), shutdownSentry: vi.fn() }));
vi.mock("../services/sentry", () => sen);

import { useTelemetryConsent } from "./useTelemetryConsent";
import { DEFAULT_PREFS, usePrefsStore } from "../state/prefsStore";

const KEY = "draftboard:telemetry";
let store: Map<string, string>;
const setPref = vi.fn();
const initial = usePrefsStore.getState();

type P = { on: boolean; loaded: boolean; terms: boolean };
const run = (p: P) =>
  renderHook((x: P) => useTelemetryConsent(x.on, x.loaded, x.terms), { initialProps: p });

beforeEach(() => {
  vi.clearAllMocks();
  store = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  usePrefsStore.setState({ prefs: DEFAULT_PREFS, loaded: true, set: setPref as never });
});
afterEach(() => {
  usePrefsStore.setState(initial, true);
  vi.unstubAllGlobals();
});

describe("useTelemetryConsent", () => {
  it("refused: nothing counted, the install number is dropped and capture stops", async () => {
    run({ on: false, loaded: true, terms: true });
    expect(rep.trackUsage).not.toHaveBeenCalled();
    expect(rep.forgetInstallId).toHaveBeenCalled();
    expect(store.get(KEY)).toBe("false");
    await waitFor(() => expect(sen.shutdownSentry).toHaveBeenCalled());
    expect(sen.initSentry).not.toHaveBeenCalled();
  });

  it("accepted: counts the opening and starts capture", async () => {
    run({ on: true, loaded: true, terms: true });
    expect(rep.trackUsage).toHaveBeenCalledWith("open");
    await waitFor(() => expect(sen.initSentry).toHaveBeenCalled());
  });

  it("an old yes sends nothing while the new notice waits", async () => {
    store.set(KEY, "true");
    run({ on: true, loaded: true, terms: false });
    await waitFor(() => expect(sen.shutdownSentry).toHaveBeenCalled());
    expect(rep.trackUsage).not.toHaveBeenCalled();
    expect(sen.initSentry).not.toHaveBeenCalled();
    expect(store.has(KEY)).toBe(false);
  });

  it("a restored copy with telemetry on doesn't undo a later no", () => {
    store.set(KEY, "false");
    run({ on: true, loaded: true, terms: true });
    expect(setPref).toHaveBeenCalledWith("telemetryEnabled", false);
    expect(rep.trackUsage).not.toHaveBeenCalled();
    expect(sen.initSentry).not.toHaveBeenCalled();
    expect(store.get(KEY)).toBe("false");
  });

  it("turning it on in Preferences after a no works", () => {
    store.set(KEY, "false");
    const { rerender } = run({ on: false, loaded: true, terms: true });
    rerender({ on: true, loaded: true, terms: true });
    expect(setPref).not.toHaveBeenCalled();
    expect(rep.trackUsage).toHaveBeenCalledWith("open");
    expect(store.get(KEY)).toBe("true");
  });

  it("does nothing until the preferences are read", () => {
    run({ on: false, loaded: false, terms: false });
    expect(rep.forgetInstallId).not.toHaveBeenCalled();
    expect(store.size).toBe(0);
  });
});
