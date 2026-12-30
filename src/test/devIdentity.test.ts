// `npm run app:dev` lays tauri.dev.conf.json over the public config, so whatever
// that file does not replace is inherited. These checks keep the DEV build from
// passing for the installed app or updating itself from the public channel.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

type Json = Record<string, unknown>;

const root = resolve(__dirname, "../..");
const read = (file: string): Json => JSON.parse(readFileSync(resolve(root, file), "utf-8"));

/** The merge Tauri does with --config (JSON Merge Patch): objects merge, anything else is replaced. */
function merge(base: unknown, patch: unknown): unknown {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) return patch;
  const out: Json = typeof base === "object" && base !== null && !Array.isArray(base) ? { ...(base as Json) } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete out[key];
    else out[key] = merge(out[key], value);
  }
  return out;
}

interface Config {
  identifier: string;
  productName: string;
  bundle: { active: boolean };
  plugins: { updater: { endpoints: string[]; pubkey: string } };
}

const live = read("src-tauri/tauri.conf.json") as unknown as Config;
const dev = merge(live, read("src-tauri/tauri.dev.conf.json")) as Config;

describe("DEV build identity", () => {
  it("app:dev uses the DEV config", () => {
    const { scripts } = read("package.json") as { scripts: Record<string, string> };
    expect(scripts["app:dev"]).toBe("tauri dev --config src-tauri/tauri.dev.conf.json");
  });

  it("has its own identifier and name, so its own data and autostart entry", () => {
    expect(dev.identifier).toBe("com.fiveshift.dev");
    expect(dev.productName).toBe("Five Shift DEV");
  });

  it("has no update channel and makes no installer", () => {
    expect(dev.plugins.updater.endpoints).toEqual([]);
    expect(dev.bundle.active).toBe(false);
  });

  it("leaves the public app as it was", () => {
    expect(live.identifier).toBe("com.draftboard.app");
    expect(live.productName).toBe("Draftboard");
    expect(live.bundle.active).toBe(true);
    expect(live.plugins.updater.endpoints).toHaveLength(1);
    expect(live.plugins.updater.pubkey).not.toBe("");
  });
});
