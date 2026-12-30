// What a server answers is checked before the app uses it. A 200 can carry a web
// page, a cut body or half an answer; taken as data it broke whole screens or
// showed made-up numbers. The checks look only at the fields the app reads.

import { i18n } from "../i18n";

/** The server answered, but not with what was asked. Never carries the body or
 * the address: both can hold player names. */
export class BadAnswerError extends Error {
  constructor() {
    super(i18n.t("serviceErrors.badAnswer"));
  }
}

/** The JSON body; undefined when it isn't JSON (no check accepts that). Losing
 * the connection halfway still throws, as a network error. */
export async function readJson(res: Pick<Response, "json">): Promise<unknown> {
  try {
    return await res.json();
  } catch (e) {
    if ((e as Error)?.name === "SyntaxError") return undefined;
    throw e;
  }
}

/** Tauri's network errors carry the address asked, player names included. */
export const withoutAddress = (e: unknown): string => String(e).replace(/\(?https?:\/\/\S+/g, "").trim();

export type Check = (v: unknown) => boolean;

export const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const isText: Check = (v) => typeof v === "string";
export const isFilled: Check = (v) => typeof v === "string" && v !== "";
export const isNum: Check = (v) => typeof v === "number" && Number.isFinite(v);
export const isBool: Check = (v) => typeof v === "boolean";
export const optional = (ok: Check): Check => (v) => v == null || ok(v);
export const oneOf = (...values: unknown[]): Check => (v) => values.includes(v);
export const listOf = (ok: Check, min = 0): Check => (v) => Array.isArray(v) && v.length >= min && v.every(ok);
/** An object whose named fields pass; other fields don't matter. */
export const shape = (fields: Record<string, Check>): Check => (v) =>
  isRecord(v) && Object.entries(fields).every(([k, ok]) => ok(v[k]));
/** Same check for several fields of a shape. */
export const all = (ok: Check, ...keys: string[]): Record<string, Check> => Object.fromEntries(keys.map((k) => [k, ok]));
