# Draftboard — rules for Codex

Read `docs/handoff.md` (Status at the top) before working. Claude and Codex
work on this repo together: one writes, the other reviews.

## Talking to Rafael

- Plain Spanish, short sentences, no jargon. Code comments in English.

## Hard rules

- No keys in code or commits: Riot API key, Groq key, Tauri signing key,
  `.env*` stay out. Never read `.env.local`.
- Nothing Riot could ban: official APIs only (LCU, Live Client, Riot API via
  the worker). No memory reads, no OCR of the game. Never look up players the
  game hides (`hiddenByGame`).
- op.gg data only through the official op.gg MCP (`mcp-api.op.gg/mcp`), never
  by scraping op.gg's website.
- Do not publish a version, push a tag or deploy the worker unless Rafael says
  so in plain words ("publica", "despliega").
- If League of Legends is in a game (`Get-Process "League of Legends"`), run
  nothing heavy: no tests, builds or commits.
- Do not touch files another agent is working on; the task brief names them.
- A change that makes things worse is not made. Say what improves, with data.

## Code

- Everything user-facing in Spanish AND English (`src/i18n/locales/es.json`,
  `en.json`), voice included; item, rune, spell and ability names in the
  app's language.
- Small, surgical changes in the existing style. Tests first-class: run the
  affected `npx vitest run <file>` and `npx tsc --noEmit` before calling a
  change done. Worker tests run from the repo root:
  `npx vitest run cloudflare-worker`.
- The shared Riot key allows 100 calls / 2 min for every user: keep calls per
  lobby low.
- Leave changes in the working tree unless told to commit; Claude reviews
  and commits.
