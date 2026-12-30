// SQLite client wrapper. The page never opens the DB: Rust does it before any
// window exists, in this order (lib.rs):
//
//   1. `prepare_db`: a corrupt file is moved to `corrupt-{epoch}.db`, and a
//      verified copy is made if an update is pending.
//   2. tauri-plugin-sql opens it and runs the migrations (`preload` in
//      tauri.conf.json). If that fails, the app shows a message and stops.
//
// So a page always finds the DB open and up to date. It used to open it itself:
// after a failed update a second caller opened it again without updating, and
// the app went on, writing, behind the message.

import Database from "@tauri-apps/plugin-sql";

let _db: Database | null = null;

const DB_URI = "sqlite:lol-draft-advisor.db";

export async function getDb(): Promise<Database> {
  // `get`, not `load`: it only points at the DB that is already open. If there
  // were none, every query would fail instead of opening it again.
  return (_db ??= Database.get(DB_URI));
}

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}
