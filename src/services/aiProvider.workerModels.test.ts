// The worker only forwards the Groq models it lists (GROQ_ALLOWED_MODELS), so
// a model added here but not there would make the hosted AI coach go silent.
// Static check on the worker source: the submodule may be absent (CI), then skip.

import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { GROQ_MODELS } from "./aiProvider";

const WORKER = resolve(__dirname, "../../cloudflare-worker/src/worker.js");

describe.skipIf(!existsSync(WORKER))("Groq models allowed by the worker", () => {
  it("lists every model the app tries", () => {
    const src = readFileSync(WORKER, "utf-8");
    const line = src.split("\n").find((l) => l.includes("GROQ_ALLOWED_MODELS = new Set("));
    expect(line).toBeDefined();
    for (const m of GROQ_MODELS) expect(line).toContain(`"${m}"`);
  });
});
