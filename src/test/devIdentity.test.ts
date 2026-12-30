// `npm run app:dev` lays tauri.dev.conf.json over the public config, so whatever
// that file does not replace is inherited. These checks keep the DEV build from
// passing for the installed app or updating itself from the public channel.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inflateSync } from "node:zlib";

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
  bundle: { active: boolean; icon: string[] };
  plugins: { updater: { endpoints: string[]; pubkey: string } };
}

const live = read("src-tauri/tauri.conf.json") as unknown as Config;
const dev = merge(live, read("src-tauri/tauri.dev.conf.json")) as Config;

/** How much of the middle of a PNG (8-bit RGBA) is the mint of the DEV badge, 0 to 1. */
function badge(png: Buffer): number {
  expect([png[24], png[25], png[28]]).toEqual([8, 6, 0]);
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const data: Buffer[] = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    if (png.toString("latin1", at + 4, at + 8) === "IDAT") data.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  }
  const raw = inflateSync(Buffer.concat(data));
  const row = width * 4;
  const px = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)];
    for (let i = 0; i < row; i++) {
      const left = i < 4 ? 0 : px[y * row + i - 4];
      const up = y === 0 ? 0 : px[(y - 1) * row + i];
      const corner = i < 4 || y === 0 ? 0 : px[(y - 1) * row + i - 4];
      const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
      const paeth = a <= b && a <= c ? left : b <= c ? up : corner;
      px[y * row + i] = raw[y * (row + 1) + 1 + i] + [0, left, up, (left + up) >> 1, paeth][filter];
    }
  }
  let mint = 0;
  let all = 0;
  for (let y = Math.ceil(height * 0.2); y < height * 0.8; y++) {
    for (let x = Math.ceil(width * 0.2); x < width * 0.8; x++) {
      const [r, g, b] = px.subarray(y * row + x * 4);
      all++;
      if (r < 170 && g > 190 && b > 170) mint++;
    }
  }
  return mint / all;
}

/** Every picture of an icon file: one in a .png, one per size in a .ico. */
function pictures(file: string): Buffer[] {
  const f = readFileSync(resolve(root, "src-tauri", file));
  if (file.endsWith(".png")) return [f];
  return Array.from({ length: f.readUInt16LE(4) }, (_, i) => {
    const at = f.readUInt32LE(6 + 16 * i + 12);
    return f.subarray(at, at + f.readUInt32LE(6 + 16 * i + 8));
  });
}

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

  // The tray, the window, the program and the installer all take these.
  it("only the DEV icons say DEV, at every size", () => {
    expect(dev.bundle.icon).toEqual(["icons/dev/icon.png", "icons/dev/icon.ico"]);
    for (const png of dev.bundle.icon.flatMap(pictures)) expect(badge(png)).toBeGreaterThan(0.05);
    expect(live.bundle.icon).toEqual(["icons/icon.png", "icons/icon.ico"]);
    for (const png of live.bundle.icon.flatMap(pictures)) expect(badge(png)).toBe(0);
  });

  it("leaves the public app as it was", () => {
    expect(live.identifier).toBe("com.draftboard.app");
    expect(live.productName).toBe("Draftboard");
    expect(live.bundle.active).toBe(true);
    expect(live.plugins.updater.endpoints).toHaveLength(1);
    expect(live.plugins.updater.pubkey).not.toBe("");
  });
});
