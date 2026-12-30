// @vitest-environment jsdom
//
// The page never opens, updates or replaces the DB. Rust does it before any
// window exists (tauri.conf.json "preload") and stops the app if it can't.
// What we're locking down: a page that could open the DB again after a failed
// update kept working, and writing, behind the "it stopped" message.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Database from "@tauri-apps/plugin-sql";
import { invoke } from "@tauri-apps/api/core";
import conf from "../../src-tauri/tauri.conf.json";
import capability from "../../src-tauri/capabilities/default.json";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const select = vi.fn();
const opened = { select } as unknown as Database;

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.spyOn(Database, "get").mockReturnValue(opened);
  vi.spyOn(Database, "load").mockResolvedValue(opened);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("db/client", () => {
  it("uses the DB Rust opened, once, however many ask for it at the same time", async () => {
    const { getDb } = await import("./client");
    const all = await Promise.all(Array.from({ length: 50 }, () => getDb()));
    expect(new Set(all)).toEqual(new Set([opened]));
    expect(Database.get).toHaveBeenCalledTimes(1);
    expect(Database.load).not.toHaveBeenCalled();
  });

  it("asks for the very DB that is opened before the first window", async () => {
    const { getDb } = await import("./client");
    await getDb();
    const preload = (conf.plugins as { sql?: { preload?: string[] } }).sql?.preload ?? [];
    expect(preload).toEqual([vi.mocked(Database.get).mock.calls[0]?.[0]]);
  });

  it("a DB that isn't open fails the query: nothing is opened or moved aside", async () => {
    select.mockRejectedValue(new Error("database sqlite:lol-draft-advisor.db not loaded"));
    const { getDb } = await import("./client");
    const tries = await Promise.allSettled(
      Array.from({ length: 20 }, async () => (await getDb()).select("SELECT 1"))
    );
    expect(tries.every((t) => t.status === "rejected")).toBe(true);
    expect(Database.load).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("the window has no permission to open a DB", () => {
    expect(capability.permissions).not.toContain("sql:default"); // includes load
    expect(capability.permissions).not.toContain("sql:allow-load");
    expect(capability.permissions).toEqual(expect.arrayContaining(["sql:allow-select", "sql:allow-execute"]));
  });
});