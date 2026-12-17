# Draftboard — Session Handoff (2026-11-17)

Internal working notes: where the repo stands, what's verified, what's still
open. Not user documentation — see [`../README.md`](../README.md) for that.

## Status

- **2026-12-17 — v0.6.27 released** (3432e77, release run 50097465926, worker 932eff2 / 2026-12-17.2, deployment f44fc87e-687e-4097-a03d-64cb327d3ed6). Home and manual draft navigation fixed. Scout publishes seasons independently and reuses completed rows on retries. Verified the installer signature, published SHA-256 digests and live updater. The native game cycle remains unverified.

- **2026-12-17 — v0.6.26 released** (de26e6d, release run 50036693131, worker cd9de87 / 2026-12-17.1, deployment 3f515540-6bba-455f-8232-5ec7eef806ea). Both views show the SoloQ source, sample count and missing or retained data. The 12 s budget includes local lookups. Manual updates offer a retry and only stable is available. Verified the NSIS signature, published SHA-256 digests, live updater and data sources. The main coverage run exposed a race in ProfileView's LP assertion, fixed separately from the release. A native game cycle is still unverified.

- **2026-12-16 — v0.6.25 released** (Rafael: "publica 0.6.25 cuando Codex lo apruebe"; Codex astra-high reviewed the lobby scout over 10 rounds, last round APROBADO; worker 2026-12-16.1, version 94603e8e; signature decodes to `file:Draftboard_0.6.25_x64-setup.exe`, same key id as the app pubkey, installer 7 228 643 bytes; updater serves 0.6.25). Ships (fee7a0b, e6aeb04): Riot fill-in resolves each Riot ID to the Riot PUUID (the LCU PUUID is refused by Riot), exact names only, 25 matches max in groups of 4, stops at the 12 s deadline; own PUUID from `useLcuSync` state (never hidden, never looks up a hidden teammate); retries merge with what was shown (missing fields, failed rank lookup = null + zeros, failed player lookup = null row keep the old value; season beats recent; null row = incomplete; scout input sorted by cell so a null row keeps its own player); worker `/opgg/summoner` → 502 (not cached) without the stats block. Also ships Codex's own commit 5bf190a (accepted-terms wait for automation, team-mode profile retry, unknown vs unranked rank, stale coach answers dropped, history clear also clears cached games, release.yml runs CI first, React chunk). **Open:** (1) `useTeamMode` masteries send the client PUUID (36 chars) to the worker, which wants a Riot PUUID (60-100) → 403; resolve via Riot ID like the lobby scout. (2) Accepted limit: `api()` 429 retries of in-flight calls keep going after the scout's 12 s deadline (≤4 calls × 5 retries, each waits Retry-After); real fix = a deadline threaded through `api`/`getAccountByRiotId`/`getRecentMatchIds`/`loadMatches`. (3) Local E2E flakes in parallel (Tier List, Ctrl+K); CI runs 1 worker + 2 retries and passed. Not yet seen in a real champ select.
- **2026-12-13 — v0.6.24 released** (Rafael: "Publica 0.6.24"; worker 2026-12-13.4, version d98ccf9a; signature decodes to `file:Draftboard_0.6.24_x64-setup.exe`, same key, installer 7 227 232 bytes; updater serves 0.6.24). Ships: champ select solo queue row = the season's 3 most played (worker `/opgg/summoner`, op.gg MCP `lol_get_summoner_profile`, 1h cache) when 80 %+ of the player's ranked games this season are solo queue ("SoloQ temporada"); op.gg's profile mixes every ranked queue in its champion list and no tool filters by queue, hence the share rule. Otherwise recent solo games ("SoloQ últimas N"), filled in from Riot's queue-420 list (last 10) under 3 champions. The Riot ID tag comes from the client (`/lol-summoner/v2/summoners/puuid/{puuid}`); hidden players are never looked up. Also: history retry + re-scout (8f29829), lane-opponent tips in the In game tab. Facts checked 13/12: the client gives other players only their newest 21 games (begIndex 20 returns none), so HISTORY_PAGES only helps for your own account; the LCU career-stats routes are gone (404).
- **2026-12-13 — v0.6.23 released** (Rafael: "publica y despliega cuando termines"; worker 2026-12-13.2, version aa157d95; signature decodes to `file:Draftboard_0.6.23_x64-setup.exe`, same key, installer 7 226 372 bytes; updater serves 0.6.23). Ships: safe blind picks per lane (sheet rule: pick ≥1.25 %, win >51.7 %, worst matchup >43 %; a worst counter is named only with 5+ known matchups), exact win/pick rates in the op.gg tier list (worker `exactWinRate`, cache `opgg-tierlist-v15`), Build tab before lock-in, In game role fallback, Arena queue 1750, remakes out of worst matchups. **Open, found in the 5s champ select right after:** the real log (`%LOCALAPPDATA%\com.draftboard.app\logs\draftboard.log`, read via a WMI copy, the shell sees a sandbox ghost) showed `match history unavailable for a player: LCU GET request` for a whole team at champ select start (client slow >5 s; both apps open), and that failed scout was cached 10 min: no solo queue rows, no ban calls. Fixed after the release in 8f29829 (3 tries per history page, re-scout up to 3× 5 s apart), NOT in 0.6.23. The same log shows few solo games in 100 for those players ([1,4,0,2,1], [2,3,2,20,6]), so the team coach's ban calls (≥5 solo games and ≥55 %) rarely fire for groups that play Flex/5s.
- **2026-12-13 — v0.6.22 released** (Rafael: "Publica"; worker 2026-12-13.1, version 3f854830; signature decodes to `file:Draftboard_0.6.22_x64-setup.exe`, same key, identical to the release .sig, installer 7 222 875 bytes; updater serves 0.6.22; verify-data all green). Ships: detailed view by default (`simpleView` false, switch in Preferences > Interface); lobby scout pages the LCU match history up to 5×20 games until 10 solo games, looks players up by the champ select PUUID (summoner lookup as fallback) and logs `[lobbyScout] x/y found, n histories, solo games [...]` per team; off-role role kept between champ select and game (`useRoleDerivation` corrects only on a new champion; 12/12 log: Sion JUNGLE runes then `Sion TOP: page from op.gg` 1 s after leaving) and runes written only in champ select; one draft per champ select once suggestions exist; empty pro sync waits 24 h; two stale lcuSync warnings removed. **Open:** 5-player queue showed no solo queue mains at all (dev and release). Team mode found the same players with the summoner lookup (drafts 37-39 have team_style), so the cause is NOT the lookup; next 5s champ select, read the `[lobbyScout]` lines in the log.
- **2026-12-08 — v0.6.21 released** (Rafael: "Publica"; worker 2026-12-08.1, version 47343f15; signature decodes to `file:Draftboard_0.6.21_x64-setup.exe`, same key, identical to the release .sig, installer 7 224 742 bytes; updater serves 0.6.21; verify-data all green). Ships: off-role picks keep the assigned/live role (`useRoleDerivation` gets `assignedRole` = live position ?? champ select position; before, Sion jungle flipped TOP/JUNGLE and in game looped into React #185 "Algo se rompió"), team style by mains weighting + gaps by role, adherence counts any of the 3 shown, crash screen / Unranked / overlay pill / two es strings follow the UI language. Not yet seen in a real game: first check = an off-role pick (role stays, no crash).
- **2026-12-07 — v0.6.20 released** (Rafael: "publica la versión con los arreglos de drafts"; worker 2026-12-07.2, version 4b577fa6; signature decodes to `file:Draftboard_0.6.20_x64-setup.exe`, same key, identical to the release .sig, installer 7 224 453 bytes; updater serves 0.6.20; verify-data all green). Ships the drafts fix below (migration 012) + the jungle "dragons lost" tip. Not yet seen in a real game: first check = next 5-stack game, read `drafts.team_mode` / `team_style`.
- **2026-12-07 — drafts: team mode stored + one row per champ select (released in 0.6.20)**: migration 012 adds `drafts.team_mode` / `team_style` (NULL = before v12), filled at lock-in from `teamMode.active` + `liveStyle`. The ids 15/16 double row was a champion trade, not a misread: allies `102,…,904` → `904,…,102` (Rafael locked Zaahen for the top laner, traded for Shyvana 4 s later); `useDraftLogger` saved a row per lock. Now a new lock within 5 min of the first one is a trade and updates that row (`updateDraftPick`: pick + allies, followed checked against the suggestions at the pick turn).
- **2026-12-07 — team test 6/12 read from the DB (no code change)**: the 5-stack (Zenith Málaga) played 8 games on 6-7/12 (Flex 3-1, Ranked 5s 1-3; Rafael jungled 6). Rafael says all 5 had the app open, but does not remember whether team mode showed. `drafts` in `%APPDATA%\com.draftboard.app` (read from `backups/auto-2026-12-07.db`, v0.6.18) holds 5 of Rafael's 6 games (ids 12-17; the 01:36 one is missing, app likely closed): his pick was in `suggested_keys` 3 of 5 (Rammus, Shyvana, Wukong; not Graves, Xin Zhao), `followed_suggestion` 0 in all. **Team mode is not stored anywhere**, so whether it showed or which style it proposed cannot be checked. Ids 15/16 are two rows 3 s apart for one draft (EUW1_8068363268): not a misread, Rafael locked Zaahen and swapped it with the top laner for Shyvana (fixed in 74d1298: a swap updates the same row). Also seen: in Ranked 5s the enemy banned Smolder and Lissandra 4/4, Jarvan IV and Sett 3/4 (our players' champions); not in Flex. Team mode + style per draft: stored since 74d1298 (migration 012). Detail in `docs/PLAN_CONSEJO.md`.
- **2026-12-07 — v0.6.19 released** (Rafael: "publica la versión"; worker 2026-12-07.1, version cf8b3d2a; signature decodes to `file:Draftboard_0.6.19_x64-setup.exe`, same key as 0.6.18, installer 7 220 421 bytes; updater serves 0.6.19; verify-data all green). Ships: detailed view as three tabs from the approved mockup (`src/components/detail/` SelectionTab, BuildTab, LiveTab; old panels moved to `archivo/paneles-viejos`, outside src, not built/linted/tested), AI coach with queue + real teams, draft in words, shortcut keydown fix. First health check right after deploy still answered 2026-12-01.1 (edge delay, ~15 s), then 2026-12-07.1 and held. Not yet seen in a real game.
- **2026-12-01 — v0.6.18 released** (Rafael: "publica"; worker 2026-12-01.1, version 82551d55; signature decodes to `file:Draftboard_0.6.18_x64-setup.exe`, installer 7 213 587 bytes; updater serves 0.6.18; verify-data all green): ships everything marked "unreleased" below (Invade look, Home/Profile/post-game/live redone, grade 0-10, Historial inside Perfil, Tendencias in blocks, 7-day plan by days, Buscar jugador in words, Settings tabs, powerSpikes 173/173). Odd: 28 s after the first deploy (bdebab3a) an unknown upload (2fb0fc7e, same account) put the old 2026-11-30.13 code back; redeployed, held. If the manifest goes back to an old version, look for another deploy running. Not yet seen in a real game.
- **2026-11-30 — Invade look (app, unreleased)** (Rafael: "quiero la estetica completa de esa app" + their sidebar + in-game look): tokens from Invade DESIGN.md (values only; their code is PolyForm Noncommercial, not copied). `App.css`: night ink + one violet light top-right + grain; violet brand #7b6dff replaces mint; good=blue #4c9bff / bad=red #ff5d6e (good/bad FOR YOU); radii 3/5/8/12; Archivo variable font bundled (`@fontsource-variable/archivo`, no CDN; Inter CDN gone); recipes `.iv-panel` (sheen+lit, no 4-side outline), `.iv-float`, `.iv-btn`, `.iv-primary`, `.iv-seg`, `.iv-page`. New `SideNav.tsx` replaces the header buttons/menus (one place open at a time via `goTo`, icon-only under 1024px via `--nav-w`); header = Ctrl K search + role + ES/EN. The 15 full-screen views open as pages beside the nav (`iv-page`). Overlay chip + InGameTimers restyled (opaque lit card, blue/red teams, violet UP). Not checked in a real game yet.
- **2026-11-30 — powerSpikes 173/173 (app, unreleased)** (Rafael: "Sí, escríbelas"): 120 new hand profiles (0-10 per window + one-line es/en summary; player judgement, no data source: op.gg MCP has no win rate by game length). The 53 old Spanish summaries rewritten in plain Spanish (no English item names); bar labels/tips and panel title ("Cuándo es fuerte") in Spanish. Fixed a long-standing bug: the bars never drew (their % height had a parent with no height), only the labels showed. `powerSpikes.test.ts` checks every champion has a profile + es/en summary; `verify-data` flags new Data Dragon champions without one.
- **2026-11-30 — v0.6.17 released** (Rafael: "Sí, publica"; worker 2026-11-30.13, version cf8e8708; signature decodes to `file:Draftboard_0.6.17_x64-setup.exe`, installer 6 879 990 bytes; updater endpoint serves 0.6.17; verify-data all green): ships the app parts above — game names (abilities, runes, summoner spells, items) follow the UI language (`ddragonLocale()`, CommunityDragon `global/es_es`, `simple.spell.<id>`), this season's `itemTags`, saved tier list age (`metaSavedAt`), skill order back. Not yet seen in a real game.
- **2026-11-30 — hand data vs Data Dragon 16.23 (app part unreleased)**: `championRoles` / `championArchetypes` cover 173/173; `itemTags` was a season old — Banshee's Veil is an AP item now (was tagged 450 HP), Edge of Night has no MR, Thornmail 150 HP, Rapid Firecannon / Navori no AD. All 55 tagged items now carry Data Dragon's exact armor/MR/HP/AD/AP; added this season's Kaenic Rookern, Unending Despair, Hollow Radiance, Overlord's Bloodmail, Titanic Hydra, Protoplasm Harness, Blade of The Ruined King (healer), Hexoptics, Fiendhunter Bolts, Runaan's (crit); Shieldbow gets crit, Scimitar heal. `verify-data` gains `checkHandData` (every 6 h): fails when a tagged item leaves the Rift or a new champion is missing from roles/archetypes. `powerSpikes` still 53/173 (needs hand-written profiles in es/en, not done).
- **2026-11-30 — tier list: A under 50 % → B (worker 2026-11-30.12 deployed, version 5b332c46, Rafael: "Sí, despliega"; verify-data all green; live: S 20, A 42, B 67, Lee Sin B)**: review vs u.gg (Emerald+, 26.23) without Rafael's own rules: our 20 S are all S/S+ on u.gg, but op.gg's A held 12 champions u.gg puts in B or lower (Lee Sin 48.5 %, Yasuo, Zed, Akali…). `rankLaneRows` now drops an A under `A_MIN_WIN_RATE` 0.50 to B, using exact wins / games from the lane list (`exactWinRate`; op.gg rounds win_rate) and op.gg's rounded rate in the per-rank list (its summary has no win count). Same band as u.gg 47.9 % → 53.9 %, bad A 12 → 1, S unchanged. Main list cache `opgg-tierlist-v14`; per-rank lanes regrade on read. The rounding is NOT used for S on purpose: exact rates would drop Garen/TF/Jinx/Thresh (50.7-51 %), which u.gg rates S/S+.
- **2026-11-30 — op.gg watch (worker 2026-11-30.11 deployed, version 6ec7bcc6, Rafael: "Sí, despliega"; verify-data all green; app part unreleased)**: op.gg now sends the skill order as a list, so every build had no skills; `extractSkills` reads both shapes (cache `opgg-build-v9`). `scripts/verify-data.mjs` now checks all 5 lanes (items >= 1000, spells, skills, runes), the tier list (5 lanes, sane rates, every S >= 51 %), a per-rank lane, and Riot/Groq through allowed routes. The `scraper-watch` workflow was `disabled_inactivity` since 2026-10-23: re-enable it in GitHub Actions. App: the saved op.gg list says how old it is on the tier list screen and is dropped on another patch (`metaSavedAt`).
- **2026-11-30 — v0.6.16 released** (Rafael: "Sí, publica"; worker 2026-11-30.10, version 24d70182; signature identical, installer 6 876 823 bytes): `onlyRealItems` (item sets), simple screens keep columns from 768px, tier list fallback = last good op.gg list (localStorage `draftboard-opgg-tierlist`, max 21 days) before `data/metaTierList`, four retired items out of `itemTags`. Not yet seen in a real game.
- **2026-11-30 — worker 2026-11-30.9 deployed** (Rafael: "Sí, despliega"; version b77daf3f): op.gg now sends `SummonerSpells(ids, ids_names, win, play, pick_rate)`; the fixed regex expected pick_rate first and failed on any decimal pick rate, so only junglers got op.gg spells. `extractSummonerSpells` reads the field order from the class header; build cache v8. Checked Ahri/Jinx/Thresh/Mordekaiser/Diana/Garen: spells present, no spell ids in items.
- **2026-11-30 — worker 2026-11-30.8 deployed** (Rafael: "Sí, despliega"; version 9ebb5d58): op.gg sends summoner spells in the CoreItems shape, so `[4, 11]` landed in the 6th-item options and 7 of 21 saved item sets had blank slots in "Finales". `classifyItems` drops ids < 1000; build cache key v7 flushes the 6h edge cache; the app also filters (`onlyRealItems`, unreleased).
- **2026-11-30 — v0.6.15 released** (Rafael: "publica ahora"; worker 2026-11-30.6, version ce208575; signature identical, installer 6 878 262 bytes): percentages as "52%" everywhere (was "52 de cada 100"); simple in-game "Next up" card shows `simpleLive.buyNone` instead of an empty box. In-game screen checked in the dev browser with a faked `__TAURI_INTERNALS__` (mute the voice first: it speaks through the real speakers). Not yet seen in a real game.
- **2026-11-30 — v0.6.14 released** (Rafael ordered it; worker 2026-11-30.5, version 04ac0012; signature identical, installer 6 880 626 bytes): ordered simple screens from the design canvas — `SimpleLayout.tsx` (`MomentBar`, `MoreDetails`), draft = teams · pick · ban grid + prepare card, live = now + objectives (all four timers from `deriveTimers`). Not yet seen in a real game.
- **2026-11-30 — v0.6.13 released** (Rafael: "Publica"; worker 2026-11-30.4, version 6e4027fb; signature identical, installer 6 875 258 bytes): objective timers follow the 2026 map — `InGameTimers` and `liveTimers` share `deriveTimers` (Baron 20:00, grubs 8:00, herald 15:00, no Atakhan, first dragon no longer vanishes, Elder excluded from drake count, Swiftplay rules). Not yet seen in a real game.
- **2026-11-30 — v0.6.12 released** (Rafael: "Publica"; worker 2026-11-30.3, version d568cb6f; signature identical, installer 6 873 760 bytes): the window reveal moved to Rust (`champ_select_step` + `reveal_main_window` in `lcu.rs`, LCU websocket) because a hidden WebView2 throttles page timers; the JS hook `useRevealOnChampSelect` is gone. Not yet seen live.
- **2026-11-30 — v0.6.11 released** (worker 2026-11-30.2, version 45f170c7; signature identical, installer 6 878 349 bytes): a hidden or minimized window comes up when champ select starts (`useRevealOnChampSelect`), new installs start with Windows unless unticked (TermsGate). **v0.6.10 released** (Rafael: "Publica"). Team mode reads
  the style from the draft (`liveStyle`/`styleGaps` in `teamStyle.ts`, card
  `TeamStyleCard`, the manual buttons and `useTeamStyleStore` are gone);
  second ban phase bans for the enemy's open positions (`banEngine`
  `enemyKeys`); my-turn alert needs `isInProgress`; Ranked 5s (710) and
  Swiftplay (480) in History / My champions / season backfill. Real Ranked 5s
  champ select shape (no names): `D:\Claude\draftboard\lcu-muestras\`.
  Council 30/11: test the small team mode on 5-6/12 before building the big
  one; bar to continue in `docs/PLAN_CONSEJO.md`. Team mode still never seen
  live with 5.
- **2026-11-29 — security pass (skill proteger-app); worker 2026-11-29.1
  deployed** (Rafael: "publica el servidor"; version 0354b3de). Live check:
  /health 2026-11-29.1, gpt-oss-20b 200, llama-3.1-405b 400 "model not
  allowed", manifest still offers 0.6.9.
  Worker: `/groq` only forwards the app's models (`GROQ_ALLOWED_MODELS`,
  400 otherwise, the app moves on to its next model); app test
  `aiProvider.workerModels` keeps both lists in sync. Checked and fine: rate limits,
  no real key in git history, parameterised SQL, signed updates, cargo audit 0
  vulns. Left on purpose: `*.workers.dev` in CSP/http scope (self-hosted
  proxies use it), the spell-text allowlist sanitizer (tested, keeps Riot's
  colours), i18next moderate advisory (only our own bundles; needs a major).
- **2026-11-23 — v0.6.6 published** (Rafael: "despliega", server + app;
  it breaks the 0.6.5 tester freeze, his call). Worker 2026-11-23.2 deployed
  (version 47d81ec7): manifest offers 0.6.6, signature checked identical to
  the release .sig, installer 6 869 470 bytes downloads, /health ok, a Riot
  call through the worker answers 200. Contents = the list below.
- **Shipped in 0.6.6 (was the "next package"):**
  - Worker `c3608f1` + `5dcb7fa`: each IP may spend at most 80 calls per
    2 min that reach Riot (cache misses; `RIOT_UPSTREAM_PER_IP`), and every
    worker 429 sends Retry-After. Needs `wrangler deploy` (bump
    `WORKER_VERSION`). 80, not 50: the loading-screen scout spends ~14 calls
    per enemy (summoner, masteries, ids, league, 10 matches) = ~70 in a
    burst; 50 starved the 4th-5th enemy (Rafael chose 80 on 23/11). Two
    testers loading at once still pass the key's 100: only the production
    key fixes that.
  - Coach (from Rafael's 23/11 games, Ornn/Mordekaiser top): real lane
    opponent from minute 3-14 positions (`laneMatchups.ts`, lane swaps
    followed), lane result at 14, "where the game was lost" after a loss,
    team-fight deaths counted apart, deaths in fights taken outnumbered
    (rotate instead), no armor/MR advice when already built (Data Dragon
    item tags). Build: full rune pages (9) in Prepare and the matchup card,
    4th-6th items from the general build after the matchup core.
  - App: enemy-scout streak / one-trick toasts and voice line, and the boot
    skeleton title, were Spanish-only; now `scout.toastHot*`,
    `scout.voiceHot*`, `scout.toastOneTrick`, `common.loadingDraft`. Same
    for the cached-data / data-updated / database-reset toasts
    (`systemToast.stale*`, `refreshed*`, `recovered*`). A sweep of
    components, engines, services, hooks, state and the Rust tray found no
    other Spanish-only user text (AI prompts stay Spanish on purpose: they
    already ask for the reply language).
- **2026-11-23 — v0.6.5 tagged = the tester build** (0.6.4 built only: the
  CI cargo-audit gate had been red since 22/11 on cookie RUSTSEC-2026-0594 and
  url RUSTSEC-2026-0592; 0.6.5 = 0.6.4 + `cargo update -p cookie -p url`).
  Users go 0.6.3 → 0.6.5. Contents: natural voices + picker, encrypted legacy
  keys, install counter, trinket swap reminder (live voice at minute 15, ADC
  also level 9; post-game insight), post-game coach and Trends tab in es/en,
  past 7-day plans open in full, SoloQ/blend sources hidden without data,
  opt-in feature counter (`trackFeature`, `f-*` names, terms v3; `npm run
  reports` lists failures first), what's-new modal bilingual
  (`highlightsEn`). Not checked yet: the voices in an installed release build,
  a non-jungle game, the Start menu shortcut on a first install (Tauri creates
  it; updates don't — `shortcuts.nsh`).
- **2026-11-18 — v0.6.3 published** (worker 2026-11-18.1, manifest checked
  live, installer 3 966 739 bytes downloads). Users go 0.5.9 → 0.6.3
  (0.6.0–0.6.2 built, never offered). Contents: Mis campeones (whole season,
  ranked first, Clash apart), automatic account + smurf separation (migration
  011 `matches.account`), player Ajustes (language/updates/account only; data
  tools DEV-only), bans filtered by lane, ELO card. In-app update from an
  installed 0.5.9 not checked yet.
- **2026-11-18 — security pass 2 (c3e7897, not released).** Git history of
  both repos (both public: GitHub app, GitLab worker): no real secrets (only
  test placeholders; an EC key inside a `node_modules/miniflare` committed and
  removed 2026-05-15 is the library's sample). Installed exe + dist: no keys.
  Shipped npm packages: 0 advisories; dev tools 41 → 30 after `npm audit fix`
  (rest need major bumps: vitest 5, typescript-eslint). **Found and fixed:**
  keys saved before DPAPI stayed plaintext until re-saved — the real install
  had its Groq key and a Riot key readable in the DB; now encrypted on load,
  and `riot_config.api_key` is encrypted too (`secretStore.ts`). The Riot key
  there is unused (the app always goes through the worker). Open: one IP can
  spend the shared Riot quota (300/min per IP > key's 100/2 min) — no key
  leak, only a slowdown for everyone. User actions advised: 2FA on GitHub
  (release workflow signs updates), GitLab, Cloudflare, Riot; consider new
  Groq/Riot keys (they sat in plaintext while the PC had malware in 08/2026).
- **Not released:** voice picker (88d016d) + natural Piper voices
  (`src/services/neuralVoice.ts`, `@mintplex-labs/piper-tts-web` +
  `onnxruntime-web`). Voices: es Dave (CC0), Sharvard (CC BY 3.0); en Joe
  (CC0), Cori medium (CC BY 4.0); credits shown under the picker. Only voices
  whose data allows commercial use (Lessac, Ryan, HFC are NC). Measured in
  DEV: first use ~4-7 s (model ~63 MB from Hugging Face mirror
  diffusionstudio/piper-voices, kept in OPFS; phonemizer 18 MB from jsdelivr,
  HTTP cache only), then ~0.5 s per phrase (Cori *high* was 2.3 s → dropped).
  ort wasm (14.8 MB) ships in the bundle → installer grows ~4 MB. CSP:
  `wasm-unsafe-eval`, `media-src blob:`, connect-src huggingface/*.hf.co/
  jsdelivr — checked in the dev server only; **check a release build before
  shipping**. If the voice fails to load, the PC voice speaks instead.
  Samples for the user: D:\Claude\voces-draftboard. **User picked Dave
  (18/11):** "automatic" = Dave (es) / Joe (en) (`DEFAULT_NEURAL`). The voice
  is preloaded when the voice coach is on (on by default → ~80 MB per new
  player, once); a live line never waits for the download (PC voice speaks
  meanwhile), the "Probar" sample does. Checked under the **release CSP**
  (dist served with tauri.conf `csp`): preload, Dave and Joe play, 0 CSP
  violations. Not checked: a real installed build (DPAPI etc.).
  espeak-ng phonemizer is GPL (matters if monetized).

- **Roadmap (2026-11-17): `docs/PLAN_CONSEJO.md`** — council verdict (stop
  polishing, closed test with 5-10 people for 3 weeks, decide on day 21), Riot
  key rules (personal key = small private community only; public download is a
  violation), plan B per dependency. Work through it step by step.
- **2026-11-17 — user reports (not released):** published builds had no
  Sentry DSN, so error reporting was off and the feedback box said "sent"
  while nothing arrived. Now: header button "Sugerencia / Error" → worker
  `POST /report` → D1 `draftboard-reports`; failures are shown. Automatic
  errors still use the Sentry SDK for capture only, with a transport that
  posts a scrubbed summary to `/report` (nothing goes to Sentry). Opt-in
  usage counter `POST /usage` (random install id, views per day). Consent is
  an unticked box in TermsGate (TERMS_VERSION 2); `telemetryEnabled` now
  defaults to false. Worker 2026-11-17.15 deployed with D1
  `draftboard-reports` (live POST checked, test rows deleted). App side ships
  with the tester build. Reading them: `docs/REPORTS.md`.
- **2026-11-17 — v0.5.9 published** (manifest on worker 2026-11-17.14): AI
  coach by role + facts block + facts-only, model fall-through on Groq 429.
  Next-version AI fixes committed (cf791bf: data-picked main topic, role
  targets, no "cost you the game" on wins) — not released. Eval on the same
  20 jungle games (40 answers), before → 0.5.9 → cf791bf: lane-wave advice to
  a jungler 28 → 2 → 0; "cost you the game" on wins 1 → 3 → 0; first-drake
  owner wrong 4 → 0 → 0; numbers backed by the data 94 → 91 → 98 %; both
  answers open on the data-picked topic in 18/20 games. Run it again with
  `AI_EVAL=<dir with ids.json> npx vitest run src/eval/aiCoach.eval.test.ts`.

- **2026-11-17 — v0.5.8 published** (tag v0.5.8, manifest live on worker
  2026-11-17.9): tier list S needs a 51 % win rate, Cho'Gath/Qiyana jungle
  back, Trends in plain words, builds most-played first, more tests.
  Installer answers 200, `/updater/latest.json` serves 0.5.8. Not verified:
  the in-app update 0.5.7 → 0.5.8 and a live champ select.
- **2026-11-17 — cleanup + security pass.** Dead code out (2 modules,
  25 exports, legacy op.gg parser; −1028 lines); aiMemory now capped at 200
  rows on every save (the trim existed but was never called). Security
  review: npm audit 0; no secrets in git; CSP strict (`script-src 'self'`);
  ability HTML goes through an allowlist sanitizer; SQL is parameterised
  (table/column names are constants); Riot relay is path+query allow-listed;
  BYO AI keys encrypted with DPAPI. **Found and fixed (HIGH):** `/groq/*`
  forwarded ANY Groq endpoint with our key (audio, files, batches, unlimited
  tokens). Worker 2026-11-17.13 allows only POST chat completions, body ≤
  64 KB, max_tokens ≤ 2048, n = 1, no stream (`groqProxy.test.js`).
  Deployed and checked live: models/audio/files → 404, chat → 200 "ok".
  Left as LOW: http/CSP allow `*.workers.dev` (could be our subdomain only);
  per-IP limit lives in each Cloudflare datacenter's cache.
- **2026-11-17 — worker 2026-11-17.12:** every S wins ≥ 51 %, in every list.
  The general (fallback) list now uses `rankLaneRows` like the per-rank one
  (old 0-2 → S + crutch blacklist gone: S 74 → 20, Lee Sin 48 % was S);
  fill-ins also need 51 %, so a lane may have fewer than 3 S (Iron mid/ADC
  have 1). Stored rank lanes are regraded when served, so a rule change
  applies at once without cold rebuilds. Live scan: 50 rank×lane lists +
  general, 0 S under 51 %. Owner's rule: criteria over number of S.
- **2026-11-17 — worker 2026-11-17.10:** removed the public `/dpm/tierlist`
  route (scraped dpm.lol against its terms; the app stopped calling it on
  2026-10-29). The app's paused dpm code stays until dpm.lol answers.
- **2026-11-17 — v0.5.7 published** (tag v0.5.7, manifest live on worker
  2026-11-17.7): per-rank champion list from op.gg, op.gg grades per rank,
  pick advice where the draft decides inside your pool, "best for this
  game". Installer answers 200, `/updater/latest.json` serves 0.5.7. Not
  verified: the in-app update 0.5.6 → 0.5.7 and a live champ select.
- **2026-11-17 — v0.5.6 published** (tag v0.5.6, manifest live on worker
  2026-11-17.1): updater recheck, "best players" sync, background downloads.
  Installer answers 200, `/updater/latest.json` serves 0.5.6. Not verified:
  the in-app update from an installed 0.5.5, and a real game on 0.5.6.
  CI was red since before 0.5.5 for two stale reasons, fixed in 20fa4d5:
  e2e smoke looked for English labels ("Patch", "TOP", "Tier List") and
  RUSTSEC-2026-0538 (quinn-udp → 0.5.16, lockfile only; landed after the
  0.5.6 tag, so the 0.5.6 binary still has 0.5.14).
- **2026-11-16 — v0.5.5 published; "best players" sync + updater recheck
  built (released in 0.5.6).**
  - **Working rule from the owner (2026-11-16): never start something new
    until the previous thing is finished** — done, checked in the real app
    and released if it applies. Open items go first, one at a time.
  - **v0.5.5 (released, manifest live):** pro games from GRID Open Access
    with Leaguepedia as fallback (`services/gridProPlay.ts`,
    `proPlayAggregator.ts`; GRID has no lanes → roles from
    `inferEnemyRoles`; ban rate only with GRID), clean-install audit
    (features work with no saved account; scout uses the client's region
    through the proxy), AI on by default, plain texts. GRID is
    non-commercial: fine while the app is free.
  - **Released in 0.5.6:**
    - Updater: an open app re-checks every 30 min until an update is found
      (`UPDATE_RECHECK_MS`, `useUpdateCheck`).
    - Settings → "🏆 Actualizar con los mejores jugadores"
      (`aggregateMultiRegion`): top 100 Challenger by LP in KR and in EUW,
      ranked solo only (`queue=420`), both regions in parallel, timeline for
      every other match. The old button took the first 150 entries of the
      unsorted 10,000-entry Master list in KR/EUW/NA (≈2 h 50 min, not the
      "~30 min" it claimed). `riotApi.ts` keeps one rate limiter per
      regional cluster (Riot limits are per region).
    - The single-region sync (`aggregateFromMaster`, automatic job with a
      personal key) is unchanged: still the first 150 Master entries.
  - **Worker 2026-11-16.6 (deployed):** allow-list takes
    `challengerleagues` and the `queue` param on match ids; per-IP Riot
    limit 300/min; a refused Riot call forwards `Retry-After` and
    `X-Rate-Limit-Type` so the app waits what Riot asks. 0.5.6 needs this
    worker (0.5.5 does not).
  - **Measured through the worker (2026-11-16, ~22:45 CET):** KR 689 unique
    matches ≈ 24 min, EUW ≈ 700 ≈ 25 min at ~47 requests/min per region.
    Europe's match service answers 429 `x-rate-limit-type: server` in bursts
    (≈9 calls pass, then ≈25 s refused) even at one call per 10 s; KR never
    did. Peak-hour EUW can stretch the run to 30–35 min.
  - **Real-app run:** done 2026-11-16 23:02→23:27 (24.5 min) in the dev app,
    through the worker, no saved key. 100 + 100 players listed in 2 min, 689 KR
    + 708 EUW matches, none lost, no region failed. Stored for patch 16.22.1:
    312 meta rows (130 with ≥30 games, 106 with <10), 1528 counter rows (196
    with ≥10 games), 1782 rune rows, 662 build rows.
    **Weak spot found:** a build row is one exact item set, so no build has
    more than 8 games and `loadAggregatedBuilds` sorts by win rate first →
    one-game 100 % builds on top. This data is only the backup: op.gg is the
    default for meta, builds and runes (`resolveMeta`, `BuildPanel`,
    `autoActions`), ours shows when op.gg fails or the user picks it.
    A first run was cut by me: editing any repo file while the dev app runs
    makes Vite reload the page (Tailwind scans `docs/*.md` too) and the sync
    dies with it. Don't touch the repo during a long run in `tauri dev`.
  - **Driving the dev app headless:** computer-use cannot target the dev
    exe. Launch with
    `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222 npm run tauri dev`
    and talk CDP to `http://127.0.0.1:9222/json/list` (main page = the one
    without `?overlay=1`): `Runtime.evaluate` to click by text,
    `Page.captureScreenshot` to look.
  - **Shared-key risk:** the proxy's Riot allowance is one per region for
    every user; one person running the 25-min sync uses nearly all of it.
    Next improvement (designed, not started): compute the aggregate once a
    night outside the app (GitHub scheduled job calling the worker, result
    served as a file) so installs only download it.
  - **Owner rules (2026-11-16):** a change that makes things worse is not
    done — keep what there is; only build what improves, and say which with
    numbers. An own tier list from Riot data was dropped for that reason
    (≈1,400 matches vs hundreds of thousands per champion at op.gg).
  - **Tier list per rank (on main, NOT released; worker 2026-11-17.5 live).**
    Worker `/opgg/tierlist-rank?tier=&lane=`: the lane's champions from the
    default op.gg list, each asked `lol_get_champion_analysis` with `tier`
    and the lane's own `positions[].stats` (NOT `average_stats`, which mixes
    every lane — first version read that and matched op.gg 4/10). One retry
    pass for dropped calls within the 50-subrequest budget; a stored copy is
    served at once and rebuilt behind (fresh 3h, 10 min with gaps); a cold
    build keeps running after the client leaves (`waitUntil`). Cold rank:
    ~9 s for the five lanes, 0-2 gaps; stored: ~0.1 s.
    Checked: 10 random champions/lanes/ranks match op.gg's own pages 10/10.
    App: `fetchOpggMetaForRank` (all five lanes or nothing, 25 s cap),
    `resolveMeta` source `opggRank` behind dpm for the "by rank" choice
    (pref `dpmTier`). Boot waits at most `RANK_LIST_WAIT_MS` (2.5 s), then
    shows the general list and reloads via `DATA_UPDATED_EVENT` when the rank
    arrives; picking a rank in the list waits for it ("Actualizando…").
    A missed rank list is not cached for the hour, and the rank select stays
    with the note so the user can retry. Rows flag "pocos datos" under 1000
    games; op.gg rates are whole percents, shown without a decimal.
    Checked in the dev app: Grandmaster, Gold, Diamond+, Silver, Iron.
    Not released: goes out with the next version.
    **Grades (worker 2026-11-17.6):** the per-rank list uses op.gg's own
    grade one to one (`gradeForRankList`: OP,1,2,3,4,5 → S+,S,A,B,C,D). The
    old mapping (0-2 → S, kept for the general list) put 11-24 champions per
    lane in S; now 3-11, 5.5 on average. Check vs other sites (2026-11-17):
    77 % of our S are in lolalytics' top 10 for the same rank and lane (the
    misses are very popular picks — Malphite, Garen, Lux — op.gg weighs pick
    rate, lolalytics win rate); u.gg Gold top S+/S holds 5/5 of ours.
    Owner's rating of the per-rank list: 7/10 before this, target 8.
    Ideas above 8 (owner agreed order): order by reliability (games),
    trend arrows (op.gg rank_prev_patch), a personal list.
  - **Pick advice: stale mains (on main, NOT released, 2026-11-17).** The
    owner (jungle; recent games J4 14, Viego/Vi/Wukong a few) got Lee Sin
    every draft: M11 128k points, last played 2026-05-25, 1 stored game.
    Mastery is lifetime and the one-trick boost (+0.12) ignored recency, so
    mastery alone gave him +0.32 out of 1. `masteryRecency(lastPlayTime)`
    now scales the mastery score (full ≤30 d, 85 % ≤90 d, 60 % ≤1 y, 40 %
    beyond; no date = full); the one-trick boost needs ≤30 d and the
    comfort / "perfect pick" label ≤90 d. His Lee Sin: 0.320 → 0.136.
    Still weak: recent games only enter as win rate (`personalScore`), not
    as how much a champion is played — that is the personal-list idea.
  - **Pick advice: your champions filter, the game decides (2026-11-17).**
    Owner: "no porque sea el campeón más jugado es el pick más adecuado".
    Measured before: mastery could move a pick by 0.28, a 45 vs 55 % lane by
    0.02; no read of the enemy comp. Now `score = 0.5·context + 0.25·meta +
    comfort step` (unranked 0.6/0.15). Context = counter 0.55 (lane opponent
    from `inferEnemyRoles` counted ×2, win rate stretched ×5 around 50 %),
    comp 0.2 (`compFitScore`: vs 3+ engage/divers → peel/frontline, vs 2+
    poke → engage, vs 2+ assassins → frontline/peel, own team ≥75 % one
    damage type over 3+ sources → the other type), synergy 0.1, team gap
    0.15 (only from 2 allies picked). Comfort is a step (`comfortTier`):
    pool +0.25 (3+ games in the role or recent mastery ≥0.7, dropped if
    losing badly), known +0.12. "Best for this game" (`bestForDraft`
    reason, `breakdown.fit`): best fit outside the pool when ≥0.05 above #1;
    simple view gives it the third slot. Checked on the owner's jungle (16
    logged + 40 synthetic drafts, real op.gg matchups at gold, real
    mastery): top pick lane WR 49.2 → 52.1 %, losing lanes 12 → 1, top pick
    from the pool 55 → 56/56, 3 → 6 different top picks, best-for-game shown
    8/56. Not checked in a live champ select (needs LoL open).
  - **Installed app showed 0.5.1 (2026-11-17):** the desktop icon
    `Draftboard.lnk` points at an old local build
    (`src-tauri/target/release/…`, 0.5.1 from 2026-11-12); the updater
    updates `C:\Program Files\Draftboard` (0.5.6). Not an app bug.
    Fixed with the owner's yes: the icon now opens
    `C:\Program Files\Draftboard\lol-draft-advisor-app.exe` (0.5.7, updated
    in-app); old icon kept at `D:\Claude\Draftboard.lnk.backup-2026-11-17`.
    Also: the installed app and `tauri dev` cannot run at once (WebView2
    0x8007139F on the shared data folder) — close the installed one first.
  - **Background downloads (0.5.6, 1953bd7):** the pro, ranked
    and best-players downloads live in `state/dataSyncStore.ts`
    (`runDataSync`): footer pill "Actualizando datos · N%" then the result
    (`AppFooter` → `DataSyncPill`), Settings shows the progress again when
    reopened and keeps the download buttons disabled, no second run on top,
    and `DATA_UPDATED_EVENT` makes `useChampionDbBoot` reload the champion
    data in place (the "reload the app" hints are gone). Checked in the dev
    app with the pro download: 1 % → 99 % with Settings closed, 613 games,
    data reloaded the same second. Closing the app still stops a download.
  - **Next:** release the tier list per rank.
    The "compute the aggregate once a night" idea is parked under the
    owner's rule: our aggregate is only the backup behind op.gg, so making
    it faster to get improves little.
  - **dpm.lol-style grade tested, NOT adopted (2026-11-17):** from the
    owner's capture of dpm's Emerald+ list (202 rows) its grade fits
    `WR% + 0.45 × pick%` (Spearman 0.93; cuts S+ 56.9 / S 55.05 / A 53.8 /
    B 52.8 / C 51.35 reproduce 151/202 grades). dpm's FAQ/tier pages do not
    explain the method. On our op.gg data (5 ranks × 5 lanes) vs the current
    rule: S also S on lolalytics 55 → 39 %, recall 42 → 26 %, S that lose
    (< 50 %) 0 → 6, 2 lanes left without S; better only against dpm itself
    (circular). Variants with the 51 % rule or shrunk WR also worse. Kept the
    current rule. op.gg and dpm win/pick rates match (median pick ratio
    1.00, WR within 0.3 pts), so the data is fine; only the formula differs.
  - **Test quality pass (2026-11-17, not released):** mutation testing with
    Stryker (`npx stryker run`, ~12 min; narrow set in
    `vitest.stryker.config.ts`): pick engine 41 → 90 %, op.gg tier grading
    72 → 92 % after edge tests (`suggestionEngine.edges.test.ts`,
    `opggTier.parse.test.js`). Property tests with a new seed every run
    (`src/test/random.ts`, replay `PROP_SEED=<seed>`):
    `suggestionEngine.props.test.ts`, `opggTier.props.test.js`. They caught
    "best for this game" overwriting #1 on a one-pick list (fixed). Also:
    the hand role map hid Qiyana/Cho'Gath jungle in the tier list and in the
    pick engine — op.gg lane lists now count too; Trends window in plain
    words. Owner rules: re-run Stryker on changed brain files before a
    release; clean-up pass after each release.
  - **Per-rank S needs a real win rate (worker 2026-11-17.8, live, no app
    release needed):** owner saw Lee Sin S in Challenger. op.gg's grade
    leans on pick rate (Lee 50 % WR, 19 % pick → S; Nidalee 56 % → B).
    `rankLaneRows`: op.gg S/S+ under 51 % → A; a lane with < 3 S is filled
    by shrunk win rate (K 400 games) among picks ≥ 2 %; S rows move to the
    top. Cache key v5. 25 rank×lane lists vs lolalytics: S under 50 % 9 → 0,
    avg S win rate 51.2 → 52.1 %, S also S on lolalytics 53 → 55 % (Master+
    and Challenger 35 → 50 %), recall same 42 %. Capping S at 5/6/8 per lane
    was worse on both (not done). Challenger jungle now: Qiyana, Nidalee,
    Nunu S; Lee Sin A. op.gg gives win rate in whole percents only.
  - **Fixed after 0.5.7 (released in 0.5.8):** best-players button is 🌍
    (pro stays 🏆); ranked tooltip in plain words; `loadAggregatedBuilds`
    sorts most-played first, then win rate. Measured on the owner's DB
    (16.22.1, 108 champion+lane lists): shown build 2.26 → 2.65 games on
    average, "100 % on ≤3 games" shown 61 → 42. Per-build data is thin
    (512 of 662 rows have 2 games); op.gg stays the main build source.
  - **Still open from before:** real-game pass of the simple screens and
    the list below; Spanish item names in in-game/build advice; matchup tip
    text in Spanish.
- **2026-11-12 — simple view complete + v0.5.0 tagged.**
  - `prefs.simpleView` (default on) picks one screen per moment in
    `App.tsx` (`mainView`): `SimpleHomeView` (no draft, no game),
    `SimpleDraftView` (champ select or a hand-filled board) and
    `SimpleLiveView` (in game). "More details" shows the full panel layout.
    The simple screens use plain-language twins of the engine texts
    (`simple.why.*`, `simple.banWhy.*`, `simpleLive.coach.*`) and fall back
    to the engine text; the full layout and the voice keep the original ones.
  - `SimpleLiveView` replaces `LiveGamePanel` on screen, so it also mounts
    `LiveVoice` and drives `setOverlayVisible`.
  - Header language switch sets `aiCoachLanguage` too.
  - `PerkIcon` reads its URL from the CDragon perks manifest (was a dead URL).
  - CI green again: rustfmt, ubuntu pinned to 24.04, RUSTSEC-2026-0459
    (bundled SQLite) accepted in `src-tauri/.cargo/audit.toml` until sqlx
    allows libsqlite3-sys >= 0.39.
  - **Not verified in a real game**: the three simple screens (home with
    real stored matches, live screen with a real snapshot), plus the list
    below. v0.5.0 was tagged at the owner's request before that pass; the
    updater manifest was deployed the same day (worker version
    2026-11-12.1), so 0.4.0 installs now get the update banner. Rollback:
    put LATEST_VERSION back to 0.4.0 in the worker and redeploy.
- **2026-11-09..11 — two review rounds + contextual builds (all pushed; worker
  deployed 2026-11-11, version a86ed1fa).**
  - Round 1 (32 issues, commit 2062737): advice that ignored role/mode —
    soul/elder/baron timers, ARAM/Arena gating, counter items per class,
    role-aware matchup tips + win conditions, GPI/coach/trends baselines for
    jungle/support, scout + lobby fixes. Round 2 (30 issues, dd2c83d +
    ecf447a): item-set push now GET+merge (it used to wipe the player's other
    sets), Flash key kept, rune retry only on "Max pages reached", safe DB
    backup/restore (VACUUM INTO), AI features via proxy without a personal
    key, resync probes a real match before wiping, more i18n.
  - **Contextual builds v1.** Worker `/opgg/matchup-build?champion&role&
    opponent&lang` (op.gg MCP `lol_get_lane_matchup_guide`, mapper
    `matchupBuildFromGuide`). App: `services/opggMatchupBuild.ts`,
    `components/build/MatchupBuildCard.tsx`, `engine/matchupPlan.ts`. The card
    shows ONE buy order: start + first item from the lane matchup; boots and
    2nd/3rd slots give way to `suggestBuildAdaptations` "core" items (user
    rule: "ganar solo tu línea no sirve, es un juego de equipo"). Lane
    opponent = `inferEnemyRoles` guess in champ select, with a chooser when
    several enemies can play the role (flex picks); in game it is the real
    one (`liveLaneOpponentKey`, Live Client positions).
  - **Not verified in a real game**: the matchup card, item-set merge, Flash
    key, jungle scout notes, Baron timer (shows from 17:00).
  - Known gaps: op.gg's tip text comes in English even with `lang=es_ES`;
    team needs come from tag rules, not stats; matchup runes are shown, not
    applied (auto-runes still use the generic page).
  - Ideas parked: push-to-talk "ask the coach" (seen in Amokk; allowed if it
    only uses on-screen data + mic consent); Production key application text
    is ready in docs/RIOT_KEY_APPLICATION.md (user submits).
  - Session tooling: scratchpad helpers get wiped between runs; recreate
    `phase.ps1` (LCU gameflow phase via lockfile) before trusting any
    "is the user in game" check.

- **main is green locally.** `tsc --noEmit`, `eslint src`, **2603 vitest tests** (+170 worker, 35 Rust)
  (145 files, 0 skipped; worker tests excluded when the submodule is absent),
  `cargo check --all-targets`.
- **2026-10-29 Tauri 2.11 → 2.12.5** (+ all plugins to latest 2.x, npm
  @tauri-apps/* to matching minors, windows-rs 0.61 → 0.62). `cargo audit`
  passes: zip advisories fixed by updater 2.14.1 (zip 9.1.3); rkyv
  (RUSTSEC-2026-0235) ignored with owner approval (not compiled).
  Follow-ups from the changelog review:
  - **Overlay focus**: tao 0.37.1 makes `show()` activate a `focus:false`
    window, which would steal focus from LoL. Overlay now has
    `"focusable": false`. **Not yet verified in game** — check the game keeps
    focus when the overlay appears, and that drag + click-through still work.
  - **Updater signed version**: CLI ≥ 2.12 writes `version:<x>` into the
    .sig trusted comment and updater 2.14 checks it. The worker's
    `LATEST_VERSION.version` must equal the tauri.conf.json version of the
    build that produced the .sig. Don't enable `requireSignedVersion` yet.
  - Capabilities: added `fs:allow-write-text-file` (prefs export was
    missing it) and `opener:allow-open-path` on `$APPLOG` (About → open logs
    folder). Retest both in the built app.
  - Tray icon now comes from the exe's embedded ICO (largest entry) — check
    it looks right.
- **2026-10-28 coverage push**: 37.2% → **69.8% statements**, 57.6% → 78.3%
  functions (meets TESTING_POLICY 60/70). 10 file groups, each written by one
  agent and adversarially reviewed by another; gate ratcheted to 65/85/73/65.
  The push surfaced **14 real bugs, all fixed with regression tests** (one
  commit each): lane deaths for MID/BOT, spectator 404 by status (EN UI),
  English AI prompt rank, pro-meta wiped on failed download, tier-list
  reload failure + count, op.gg region slug, champion-guide + matchup-panel
  tips for id≠name champions, LeBlanc tips key, prefs reset no-op in Tauri,
  lobby-scout collapse state, enemy-scout retry, BuildPanel stale aggregates.
- **Also 2026-10-27/28**: voice reads K/D/A as a score (not a date); death
  warning needs KDA < 2; Diagnostics no longer flags keys the worker provides;
  lookup accepts "Name#TAG" in the name box; `verify-data.mjs` probes the
  worker's Riot + Groq keys.
- **Keys**: worker `RIOT_API_KEY` = the non-expiring personal "Draftboard"
  app key (no secret change since June, still valid); the portal's
  "Development App" key expires daily but nothing uses it. Groq key valid.
- **GitHub `scraper-watch.yml` is `disabled_inactivity`** (GitHub turns
  scheduled workflows off after 60 days without commits). Re-enable in the
  Actions tab; it is the only thing that pages on a dead key/scraper.
- `git stash@{0}` holds the stray local Cargo.lock re-resolve (tempfile's
  getrandom 0.4.2 → 0.3.4) — not from these sessions; drop it if unneeded.
- **Nothing after v0.4.0 has reached users.** Tag `v0.4.1` exists only locally
  (never pushed → no CI Release), `0.4.2` is bumped in the manifests but not
  tagged, and the worker updater still advertises **0.4.0**. Publishing =
  release flow below (push tag → CI → signature into worker → deploy). Waiting
  on the user's go.
- **2026-10-27 data-rot pass** (app unused ~3 months; all committed + pushed):
  - Worker patch-notes parser rewritten for Riot's `h3.change-title` layout +
    buff/nerf from `A ⇒ B` numbers (26.21 returned 3 junk entries for 25
    champs → banner said "mains unchanged"). Cache key v6. **Committed in the
    submodule but NOT deployed yet** — `npx wrangler deploy` pending user OK.
  - Locke / Yunara added to `championRoles` + `championArchetypes` (were
    missing → never suggested). Fiddlesticks recovered in dpm meta (dpm sends
    `FiddleSticks`; fall back to numeric `championId`).
  - Verified fine: Riot API key (account/match-v5/timeline/league), op.gg
    tierlist/build/matchups, DDragon 16.21.1, worker `/health`.
- **2026-10-27 (later) — lolvvv pro builds** (worker **deployed**,
  `WORKER_VERSION 2026-10-27.2`, together with the patch-notes fix above):
  - Worker `GET /lolvvv/build?champion=<DDragon id>` scrapes lolvvv.com's
    public build page (`__NEXT_DATA__`; robots.txt allows `/champion/`).
    Only the champion's PRIMARY role is server-rendered — other roles load
    through lolvvv's own GraphQL, which we deliberately don't call. Rune rows
    come from DDragon `runesReforged.json` → a legal 9-perk page.
  - App: `LolvvvProBuild` panel above the u.gg variants (items, spells, skill
    order, rune page + apply). Hidden on off-role picks and on 404 (no pros).
- Tooling lesson: never create a git worktree INSIDE the repo while
  `tauri dev` runs — Vite sees the worktree's index.html/tsconfig and
  full-reloads the app. Use a sibling dir (e.g. `D:\APPS\draftboard-cov`) with
  a `node_modules` junction; run vitest there with `--no-cache`.

## Release flow (see also docs/releasing.md)

1. Bump version in package.json + src-tauri/tauri.conf.json + Cargo.toml
   (+ Cargo.lock), commit.
2. `git tag -a vX.Y.Z` + `git push origin vX.Y.Z` → CI builds and publishes the
   signed Release.
3. Grab the `.exe.sig` — fastest:
   `curl -sL <release>/download/vX.Y.Z/Draftboard_X.Y.Z_x64-setup.exe.sig`
   (public asset, no auth). Verify it decodes to
   `file:Draftboard_X.Y.Z_x64-setup.exe`.
4. Paste into `cloudflare-worker/src/worker.js` `LATEST_VERSION.signature`
   (submodule = GitLab `draft_cloudflare`; commit there, then bump the pointer
   in the parent).
5. `cd cloudflare-worker && npx wrangler deploy`. Needs `npx wrangler login`
   (CLI OAuth, not the dashboard login) on the account that owns the worker —
   verify with `npx wrangler whoami` (account `8c973372…`).

**Steps 3–5 are manual and easy to forget.** Skipping them ships an installer
that existing users never get offered: the updater manifest still advertises
the old version.

## Repo facts / commands

- Path: `D:\APPS\lol-draft-advisor`. Bash cwd resets to `C:\Users\rafae` each
  call → prefix `cd /d/APPS/lol-draft-advisor`.
- Stack: Tauri 2 (Rust) + React 19 + Vite 7 + TS + Tailwind 4 + Zustand + SQLite.
- Verify: `npm run check:all` (typecheck + vitest + clippy + fmt). E2E:
  `npm run test:e2e` (needs `npx playwright install chromium` once).
- Screenshots for the README: `npm run dev`, then `node scripts/screenshots.mjs`.
  Runs the app outside Tauri, so LCU/Live panels stay empty by design.
- i18n: locale JSON `src/i18n/locales/{es,en}.json`; parity guarded by
  `src/i18n/i18n.test.ts` (es/en key sets must match, no empty values; arrays
  count as one leaf). Components use `const { t } = useTranslation()`;
  services use `import { i18n } from "../i18n"; i18n.t(...)`. Watch for
  `.map((t) => ...)` shadowing the translation `t` — rename the param.
- Two language prefs, deliberately separate: `uiLocale` (interface, and the
  curated matchup tips) vs `aiCoachLanguage` (what the AI replies in).
- Preview/browser audit: `.claude/launch.json` → `npm run dev` on port 1420.
  TermsGate then the onboarding wizard gate the UI; both must be dismissed
  before anything else is reachable.
- Commit convention: end messages with the Co-Authored-By line.

## Open

- **Riot policy 25.17 vs the live coach (found 2026-11-30, not fixed):** Riot DevRel (30/08/2025, policies/general; Overwolf lists it as "strictly prohibited") no longer approves notifying a power spike, dictating player actions from the game state, or tracking enemy ability/summoner cooldowns. `liveCoachEngine.ts` `spike-strong` ("Ahora eres fuerte. Busca peleas y objetivos.") and `spike-weak` do the first two. The champion guide bars (info, not an in-game alert) are a safer place. Decide before the Production key application.
- **Compliance audit (2026-11-01/02).** No cheating/bannable behavior found.
  Confirmed violations: (1) public app on a *personal* Riot key — needs a
  Production key (form answers ready in docs/RIOT_KEY_APPLICATION.md; user applies in the portal; describe the real features,
  incl. enemy scout, overlay, live coach, LCU writes); (2) open proxy relay —
  fixed in worker 5149610 (app-only allow-list, typed ids, 120/min);
  (3) op.gg web scrape — replaced by op.gg's public MCP. (2) and (3) are
  live (every worker deploy since includes them); (1) still open. User decision: gray
  areas (in-game voice coach, in-game scout, auto-runes, lolvvv/u.gg, TermsGate
  wording) are kept and should be improved to real-coach quality.
- **Roadmap order set by the user (2026-11-02):** 1) polish the existing base,
  2) gray-area features as a real coach, 3) contextual builds. For (3): op.gg
  MCP `lol_get_lane_matchup_guide` (my_champion vs opponent, UPPER_SNAKE
  names, e.g. LEE_SIN / NUNU_WILLUMP) returns a matchup-specific build (core
  items, boots, starters, runes, skills), `opponent_champion_tip` and lane
  advantage — the natural source. (3) is built: `opggMatchupBuild.ts` /
  worker `opggMatchups.js`.
- **Champ-select pick detection under Riot's anonymized champ select** (mostly resolved — see 2026-10-29 below). The LCU
  session carries `obfuscatedPuuid` / `playerAlias`, and `myTeam[].championId` +
  `session.actions[].championId` read 0 where the app looks, so the local
  champion never resolves *during champ select*.
  - Mitigated end-to-end everywhere else: in-game rosters come from the Live
    Client player list, the loading screen fills from the gameflow session,
    the empty board auto-hides and the Build tab falls back to Picks.
  - The parse itself is pinned by a regression test against the real
    anonymized shape — it is not the bug. Remaining suspect: Riot omitting the
    other players' pick actions entirely.
  - Diagnosis needs a live game: `[lcu-shape]` dumps the unresolved session
    to the disk log (throttled). Run `npm run tauri dev`, enter a real champ
    select, then read where Riot puts `championId` now.
  - 2026-10-27 real draft (16:05 UTC): `myTeamCells=[0:777,1:0,2:0,3:0,4:0]`,
    `actionPickCells=[0,1,2,4]` with the local player on cell 3 — the local
    cell had NO pick action at all. The old dump was sliced inside the bans
    (second action group starts `id 100, actorCellId -1`), so it showed
    nothing more. Now compacted to `id:type:actorCell:champ+flags` tokens —
    the next real champ select logs the whole draft.
  - 2026-10-29 compact dumps (8 drafts) read on 2026-11-01: picks DO live in
    `actions[].championId` (e.g. `10:pick:0:39+`, `11:pick:5:21+A`), every
    dump was the normal pre-hover state (my pick action pending, champ 0), and
    dumps stopped on the local player's turn — i.e. resolution works. The
    dump now fires only on real gaps (my pick completed with champ 0, or picks
    exist but none is mine). Also seen: the local cellId can change mid-draft
    (7 → 9, pick-order swap); applySession re-resolves it every frame.
  - Open: all 8 games hit the gameflow refill at GameStart, so the board was
    empty there — leaveChampSelect reset it (last phase not FINALIZATION /
    GAME_STARTING?). It now logs `[lcuSync] left champ select — last phase X
    → board kept|reset`; read it after the next real game.
    **Resolved (log read 2026-11-30):** 6 real games on 2026-11-23 all left
    on `GAME_STARTING → board kept`; the 2 `BAN_PICK → board reset` were
    dodges, where a reset is right. The board survives into the game.
  - Log lives at `%LOCALAPPDATA%\com.draftboard.app\logs\draftboard.log`
    (timestamps UTC).
- **Live-game surfaces are not verifiable headless**: overlay topmost /
  click-through, auto-apply runes and items, live coach, lobby scout. They need
  LoL actually running.
- **metaAggregator does non-atomic per-table DELETE+INSERT.** Left alone on
  purpose — tauri-plugin-sql can't hold BEGIN/COMMIT across `execute()` calls
  (pooled connections); batching already minimizes the partial-write window.
  A documented tradeoff, not a bug.
