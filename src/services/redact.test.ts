import { afterEach, beforeEach, expect, it, vi } from "vitest";

const log = vi.hoisted(() => ({ lines: [] as string[] }));
vi.mock("@tauri-apps/plugin-log", () => {
  const add = async (s: string) => void log.lines.push(s);
  return { error: add, warn: add, info: add };
});

import { redactSecrets } from "./redact";

// Made up, only their shape is right.
const KEYS = ["RGAPI-00000000-dead-beef-0000-000000000000", "sk-ant-inventada-0", "gsk_inventada0", "AIzaInventada0"];

it("hides every known key, the one in an address and the one just used", () => {
  for (const k of KEYS) expect(redactSecrets(`a ${k} b`)).not.toContain(k);
  expect(redactSecrets("https://x.test/v1?key=canario&z=1")).toBe("https://x.test/v1?key=***&z=1");
  expect(redactSecrets("bad canario-propio", " canario-propio\n")).toBe("bad ***");
  expect(redactSecrets("nothing to hide", "")).toBe("nothing to hide");
});

let undo: () => void;
beforeEach(() => {
  const { error, warn, info } = console;
  undo = () => Object.assign(console, { error, warn, info });
  Object.assign(console, { error: vi.fn(), warn: vi.fn(), info: vi.fn() });
  vi.stubGlobal("__TAURI_INTERNALS__", {});
});
afterEach(() => {
  undo();
  vi.unstubAllGlobals();
});

it("no key reaches the log file, however it gets there", async () => {
  const { installLogBridge } = await import("./logger");
  installLogBridge();
  for (const k of KEYS) {
    console.error("failed", new Error(k));
    console.warn({ apiKey: k });
    console.info(k);
    window.dispatchEvent(new ErrorEvent("error", { message: k }));
    window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new Error(k) }));
  }
  expect(log.lines).toHaveLength(KEYS.length * 5);
  for (const k of KEYS) expect(log.lines.join("\n")).not.toContain(k);
});
