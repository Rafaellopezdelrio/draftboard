use anyhow::{anyhow, Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager as _};
use tokio::sync::Mutex;
use tokio::time::sleep;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::Connector;

#[derive(Debug, Clone, Serialize)]
pub struct LcuStatus {
    pub connected: bool,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Lockfile {
    port: u16,
    password: String,
}

pub struct LcuState {
    pub status: Mutex<LcuStatus>,
    logins: std::sync::Mutex<Logins>,
}

impl LcuState {
    fn logins(&self) -> std::sync::MutexGuard<'_, Logins> {
        self.logins.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Tells one login of the client from the next, with a number: someone can log
/// in and out between two questions, and the name is the same before and after.
/// It goes up whenever anything says that who is there may have changed. A
/// switch the client gives no sign of can't be seen.
#[derive(Default)]
struct Logins {
    /// Another one every time the client starts, and changing account restarts it.
    lock: Option<Lockfile>,
    who: Option<String>,
    count: u64,
}

impl Logins {
    fn next(&mut self, who: Option<String>) {
        self.who = who;
        self.count += 1;
    }

    /// The login of the client with that lockfile.
    fn at(&mut self, lock: &Lockfile) -> u64 {
        if self.lock.as_ref() != Some(lock) {
            self.lock = Some(lock.clone());
            self.next(None);
        }
        self.count
    }

    /// The client answered that `who` is there, asked during login `at`.
    /// Returns the login that answer is of.
    fn seen(&mut self, at: u64, who: &str) -> u64 {
        if at != self.count {
            return at; // changed meanwhile: it is not of the one of now
        }
        if self.who.as_deref().is_some_and(|before| before != who) {
            self.next(None);
        }
        self.who = Some(who.to_string());
        self.count
    }

    /// The client told by itself that its player changed (or was updated).
    fn told(&mut self, envelope: &Value) {
        let deleted = envelope.get("eventType").and_then(Value::as_str) == Some("Delete");
        let who = envelope.pointer("/data/puuid").and_then(Value::as_str);
        let who = who.filter(|w| !deleted && !w.is_empty()).map(String::from);
        if who.is_none() || (self.who.is_some() && self.who != who) {
            self.next(who);
        } else {
            self.who = who;
        }
    }
}

impl Default for LcuState {
    fn default() -> Self {
        Self {
            status: Mutex::new(LcuStatus {
                connected: false,
                reason: None,
            }),
            logins: Default::default(),
        }
    }
}

pub fn spawn_watcher(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        // Backoff so we don't hammer the filesystem when LoL isn't
        // running. Fast reconnect (3s) keeps the user's lock-in flow
        // responsive AFTER LoL launches; slower (10s) baseline before
        // they launch keeps the idle CPU near zero.
        loop {
            let lockfile_existed = match try_connect(&app).await {
                Ok(()) => {
                    update_status(&app, false, Some("disconnected".into())).await;
                    true
                }
                Err(e) => {
                    let was_present = !e.to_string().contains("lockfile not found");
                    update_status(&app, false, Some(e.to_string())).await;
                    was_present
                }
            };
            let delay_secs = if lockfile_existed { 3 } else { 10 };
            sleep(Duration::from_secs(delay_secs)).await;
        }
    });
}

/// Who is logged in, whenever it changes.
const PLAYER_EVENT: &str = "OnJsonApiEvent_lol-summoner_v1_current-summoner";

async fn try_connect(app: &AppHandle) -> Result<()> {
    // No eprintln on lockfile-missing — that's the expected steady state
    // while LoL is closed. Previously every 3s a "[LCU] read_lockfile
    // failed: ..." line spammed stderr + the log file, costing disk
    // I/O and bloating logs. The watcher loop already broadcasts the
    // disconnected status to the frontend; no log needed.
    let lf = read_lockfile()?;
    eprintln!(
        "[LCU] lockfile OK port={} password=({} chars)",
        lf.port,
        lf.password.len()
    );

    let auth = format!("riot:{}", lf.password);
    let auth_b64 = B64.encode(auth.as_bytes());

    let url = format!("wss://127.0.0.1:{}/", lf.port);
    eprintln!("[LCU] connecting to {}", url);
    let mut req = url.into_client_request()?;
    req.headers_mut()
        .insert("Authorization", format!("Basic {}", auth_b64).parse()?);

    // The LCU uses a self-signed cert. Disable verification only against localhost.
    let tls = rustls_dangerous_config()?;
    let connector = Connector::Rustls(std::sync::Arc::new(tls));
    let (mut stream, _) =
        tokio_tungstenite::connect_async_tls_with_config(req, None, false, Some(connector))
            .await
            .map_err(|e| {
                eprintln!("[LCU] websocket connect failed: {}", e);
                anyhow!("LCU websocket connect: {}", e)
            })?;

    eprintln!("[LCU] WebSocket connected ✓");

    // Subscribe to champion select session updates.
    let sub = serde_json::to_string(&serde_json::json!([
        5,
        "OnJsonApiEvent_lol-champ-select_v1_session"
    ]))?;
    stream.send(Message::Text(sub)).await?;
    let sub = serde_json::to_string(&serde_json::json!([5, PLAYER_EVENT]))?;
    stream.send(Message::Text(sub)).await?;
    // Until now the client could not tell about a change of player. Before the
    // screens know: what they ask from here on already has the new number.
    if let Some(state) = app.try_state::<LcuState>() {
        state.logins().next(None);
    }
    update_status(app, true, None).await;

    // Bootstrap: the WebSocket only fires when the session CHANGES.
    // If the user is already in champ select when Draftboard launches,
    // we'd never see them until the next state transition. Do an initial
    // REST GET to seed the frontend immediately. Failure is fine — we
    // just rely on the websocket from that point.
    // Already in champ select when we connect: the app was just opened, so
    // that champ select does not bring the window up again.
    let mut in_session = false;
    if let Ok(initial) = fetch_lcu_json("/lol-champ-select/v1/session").await {
        if initial.is_object() {
            in_session = true;
            let _ = app.emit("lcu:champ-select", &initial);
        }
    }

    while let Some(msg) = stream.next().await {
        let msg = match msg {
            Ok(m) => m,
            Err(_) => break,
        };
        if let Message::Text(txt) = msg {
            if let Ok(val) = serde_json::from_str::<Value>(&txt) {
                // LCU websocket payload shape: `[8, "OnJsonApiEvent_<topic>",
                // { eventType: "Create"|"Update"|"Delete", uri, data }]`.
                // We need `.data` for the actual session — emitting the
                // wrapper means the frontend reads `eventType.myTeam` which
                // is undefined and the champion select detection silently
                // fails (this was the bug behind "Draftboard didn't detect
                // my champ pick").
                if let Some(envelope) = val.get(2) {
                    if val.get(1).and_then(Value::as_str) == Some(PLAYER_EVENT) {
                        if let Some(state) = app.try_state::<LcuState>() {
                            state.logins().told(envelope);
                        }
                        continue;
                    }
                    let (now_in, reveal) = champ_select_step(in_session, envelope);
                    in_session = now_in;
                    if reveal {
                        reveal_main_window(app);
                    }
                    // LCU sends `eventType: "Delete"` with `data: null` when
                    // the user leaves champ select. Emitting `null` made the
                    // frontend listener access `.myTeam` on null and silently
                    // halt — picks would freeze on the last known state.
                    // Only emit when `data` is an actual object.
                    if let Some(data) = envelope.get("data") {
                        if data.is_object() {
                            let _ = app.emit("lcu:champ-select", data);
                        }
                    }
                }
            }
        }
    }

    Ok(())
}

/// One champ-select websocket event: (in champ select now, bring the window
/// up). Up only on the step in, so closing the window during that champ
/// select sticks until the next one. Done here, not in the page: a hidden
/// WebView2 window slows its timers down to once a minute.
pub(crate) fn champ_select_step(was_in: bool, envelope: &Value) -> (bool, bool) {
    let deleted = envelope.get("eventType").and_then(Value::as_str) == Some("Delete");
    let has_session = envelope.get("data").map(Value::is_object).unwrap_or(false);
    let now_in = has_session && !deleted;
    (now_in, now_in && !was_in)
}

/// Started with Windows (hidden by the clock) or minimized: champ select is
/// when the app is useful, so show it (Rafael played a Ranked 5s with it
/// closed, 30/11). Already on screen: left alone.
fn reveal_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        if !w.is_visible().unwrap_or(true) {
            let _ = w.show();
        }
        if w.is_minimized().unwrap_or(false) {
            let _ = w.unminimize();
        }
    }
}

async fn update_status(app: &AppHandle, connected: bool, reason: Option<String>) {
    if let Some(state) = app.try_state::<LcuState>() {
        let mut s = state.status.lock().await;
        s.connected = connected;
        s.reason = reason.clone();
    }
    let _ = app.emit("lcu:status", LcuStatus { connected, reason });
}

/// Parse the raw lockfile string into structured Port + Password.
/// Pure function — no IO — so it's directly unit-testable. Real
/// production callers use `read_lockfile` which walks candidate paths
/// + reads the file before delegating here.
///
/// LCU lockfile format: `LeagueClient:PID:PORT:PASSWORD:PROTOCOL`
/// (colon-separated, 5 fields, always trailing newline that we trim).
pub(crate) fn parse_lockfile_content(content: &str) -> Result<Lockfile> {
    let trimmed = content.trim();
    let parts: Vec<&str> = trimmed.split(':').collect();
    if parts.len() < 4 {
        return Err(anyhow!(
            "lockfile has only {} fields, expected at least 4",
            parts.len()
        ));
    }
    let port: u16 = parts[2].parse().context("parse lockfile port")?;
    let password = parts[3].to_string();
    if password.is_empty() {
        return Err(anyhow!("lockfile password is empty"));
    }
    Ok(Lockfile { port, password })
}

fn read_lockfile() -> Result<Lockfile> {
    let candidates = lockfile_candidates();
    for path in candidates {
        if let Ok(content) = std::fs::read_to_string(&path) {
            if let Ok(lock) = parse_lockfile_content(&content) {
                return Ok(lock);
            }
        }
    }
    Err(anyhow!("LoL client lockfile not found"))
}

fn lockfile_candidates() -> Vec<PathBuf> {
    let mut out = Vec::new();

    // Step 1: Auto-detect from running LeagueClient.exe process. This is the
    // most reliable: works for ANY install path the user picked.
    if let Some(path) = detect_lol_install_from_process() {
        out.push(path.join("lockfile"));
    }

    // Step 2: Read Riot's installs config (works even when client not running)
    if let Some(paths) = detect_lol_installs_from_config() {
        for p in paths {
            out.push(p.join("lockfile"));
        }
    }

    // Step 3: Fallback hardcoded common paths (covers users with weird env)
    let drives = ["C", "D", "E", "F", "G"];
    for d in drives {
        out.push(PathBuf::from(format!(
            "{}:\\Riot Games\\League of Legends\\lockfile",
            d
        )));
        out.push(PathBuf::from(format!(
            "{}:\\Program Files\\Riot Games\\League of Legends\\lockfile",
            d
        )));
        out.push(PathBuf::from(format!(
            "{}:\\Program Files (x86)\\Riot Games\\League of Legends\\lockfile",
            d
        )));
    }
    out
}

/// Walk running processes looking for LeagueClient.exe; return its folder.
fn detect_lol_install_from_process() -> Option<PathBuf> {
    use sysinfo::{ProcessRefreshKind, RefreshKind, System};
    let sys = System::new_with_specifics(
        RefreshKind::new().with_processes(ProcessRefreshKind::everything()),
    );
    for proc in sys.processes().values() {
        let name = proc.name().to_string_lossy();
        if name.eq_ignore_ascii_case("LeagueClient.exe") {
            if let Some(exe) = proc.exe() {
                if let Some(dir) = exe.parent() {
                    return Some(dir.to_path_buf());
                }
            }
        }
    }
    None
}

/// Read RiotClientInstalls.json (maintained by Riot Client) to find LoL paths.
/// Works even when League client isn't running.
fn detect_lol_installs_from_config() -> Option<Vec<PathBuf>> {
    let candidates = [
        PathBuf::from(std::env::var("PROGRAMDATA").ok()?)
            .join("Riot Games")
            .join("RiotClientInstalls.json"),
        PathBuf::from(std::env::var("LOCALAPPDATA").ok()?)
            .join("Riot Games")
            .join("RiotClientInstalls.json"),
    ];
    for path in candidates {
        if let Ok(content) = std::fs::read_to_string(&path) {
            if let Ok(val) = serde_json::from_str::<Value>(&content) {
                let mut out = Vec::new();
                if let Some(map) = val.get("associated_client").and_then(|v| v.as_object()) {
                    for key in map.keys() {
                        // Keys are install paths like "C:/Riot Games/League of Legends/"
                        out.push(PathBuf::from(key.replace('/', "\\")));
                    }
                }
                if !out.is_empty() {
                    return Some(out);
                }
            }
        }
    }
    None
}

fn rustls_dangerous_config() -> Result<rustls::ClientConfig> {
    use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
    use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
    use rustls::DigitallySignedStruct;

    #[derive(Debug)]
    struct NoVerify;
    impl ServerCertVerifier for NoVerify {
        fn verify_server_cert(
            &self,
            _end_entity: &CertificateDer<'_>,
            _intermediates: &[CertificateDer<'_>],
            _server_name: &ServerName<'_>,
            _ocsp: &[u8],
            _now: UnixTime,
        ) -> std::result::Result<ServerCertVerified, rustls::Error> {
            Ok(ServerCertVerified::assertion())
        }
        fn verify_tls12_signature(
            &self,
            _: &[u8],
            _: &CertificateDer<'_>,
            _: &DigitallySignedStruct,
        ) -> std::result::Result<HandshakeSignatureValid, rustls::Error> {
            Ok(HandshakeSignatureValid::assertion())
        }
        fn verify_tls13_signature(
            &self,
            _: &[u8],
            _: &CertificateDer<'_>,
            _: &DigitallySignedStruct,
        ) -> std::result::Result<HandshakeSignatureValid, rustls::Error> {
            Ok(HandshakeSignatureValid::assertion())
        }
        fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
            vec![
                rustls::SignatureScheme::RSA_PKCS1_SHA256,
                rustls::SignatureScheme::RSA_PKCS1_SHA384,
                rustls::SignatureScheme::RSA_PKCS1_SHA512,
                rustls::SignatureScheme::ECDSA_NISTP256_SHA256,
                rustls::SignatureScheme::ECDSA_NISTP384_SHA384,
                rustls::SignatureScheme::RSA_PSS_SHA256,
                rustls::SignatureScheme::RSA_PSS_SHA384,
                rustls::SignatureScheme::RSA_PSS_SHA512,
                rustls::SignatureScheme::ED25519,
            ]
        }
    }

    let cfg = rustls::ClientConfig::builder()
        .dangerous()
        .with_custom_certificate_verifier(std::sync::Arc::new(NoVerify))
        .with_no_client_auth();
    Ok(cfg)
}

#[tauri::command]
pub async fn lcu_status(state: tauri::State<'_, LcuState>) -> Result<LcuStatus, String> {
    Ok(state.status.lock().await.clone())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LcuSummoner {
    pub puuid: String,
    #[serde(rename = "gameName")]
    pub game_name: Option<String>,
    #[serde(rename = "tagLine")]
    pub tag_line: Option<String>,
    #[serde(rename = "displayName")]
    pub display_name: Option<String>,
    #[serde(rename = "summonerLevel")]
    pub summoner_level: Option<u32>,
    pub region: Option<String>,
    /// See `Logins`. Ours: the client doesn't send it.
    #[serde(skip_deserializing)]
    pub session: u64,
}

#[tauri::command]
pub async fn lcu_current_summoner(
    state: tauri::State<'_, LcuState>,
) -> Result<LcuSummoner, String> {
    let lf = read_lockfile().map_err(|e| e.to_string())?;
    // Before asking: what changes from here on makes the next answer another one.
    let at = state.logins().at(&lf);
    let mut me = fetch_current_summoner(&lf)
        .await
        .map_err(|e| e.to_string())?;
    me.session = state.logins().seen(at, &me.puuid);
    Ok(me)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LcuSummonerLite {
    pub puuid: String,
    #[serde(rename = "gameName")]
    pub game_name: Option<String>,
    #[serde(rename = "tagLine")]
    pub tag_line: Option<String>,
    #[serde(rename = "summonerId")]
    pub summoner_id: Option<u64>,
}

#[tauri::command]
pub async fn lcu_summoner_by_id(summoner_id: u64) -> Result<LcuSummonerLite, String> {
    fetch_summoner_by_id(summoner_id)
        .await
        .map_err(|e| e.to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunePageInput {
    pub name: String,
    #[serde(rename = "primaryStyleId")]
    pub primary_style_id: u32,
    #[serde(rename = "subStyleId")]
    pub sub_style_id: u32,
    #[serde(rename = "selectedPerkIds")]
    pub selected_perk_ids: Vec<u32>,
}

/// Prefixes of every rune page the app writes (`runePageName` in the frontend),
/// today's and the one from when it was called Draftboard. Pages are matched by
/// name only, so keep the separator in them.
const RUNE_PAGE_PREFIXES: [&str; 2] = ["Five Shift · ", "Draftboard · "];

/// Serializes `apply_runes` (see its comment).
static RUNE_APPLY_LOCK: Mutex<()> = Mutex::const_new(());

/// True for the legacy auto-apply name `"<Champion> <ROLE> (auto)"`.
fn is_legacy_auto_page(name: &str) -> bool {
    name.strip_suffix(" (auto)")
        .and_then(|rest| rest.rsplit_once(' '))
        .is_some_and(|(champ, role)| {
            !champ.is_empty() && matches!(role, "TOP" | "JUNGLE" | "MIDDLE" | "BOTTOM" | "UTILITY")
        })
}

/// Ids of editable rune pages Draftboard created. The player's own pages are
/// never touched — the old code deleted the FIRST editable page, which could
/// be one of theirs.
fn draftboard_page_ids(pages: &[Value]) -> Vec<i64> {
    pages
        .iter()
        .filter(|p| {
            p.get("isEditable")
                .and_then(Value::as_bool)
                .unwrap_or(false)
        })
        .filter(|p| {
            let name = p.get("name").and_then(Value::as_str).unwrap_or("");
            RUNE_PAGE_PREFIXES.iter().any(|p| name.starts_with(p)) || is_legacy_auto_page(name)
        })
        .filter_map(|p| p.get("id").and_then(Value::as_i64))
        .collect()
}

/// Rune pages the player has created (editable, not the client's temporary
/// recommendation page) — what counts against the owned page slots.
fn used_page_slots(pages: &[Value]) -> usize {
    pages
        .iter()
        .filter(|p| p.get("isEditable").and_then(Value::as_bool) == Some(true))
        .filter(|p| p.get("isTemporary").and_then(Value::as_bool) != Some(true))
        .count()
}

/// True when the client rejected a new rune page because every slot is taken
/// (400 with `"message":"Max pages reached"`). Any other rejection — an
/// invalid page, a client hiccup — says nothing about slots.
fn is_page_limit_error(body: &str) -> bool {
    body.to_ascii_lowercase().contains("max pages reached")
}

#[tauri::command]
pub async fn lcu_apply_runes(page: RunePageInput) -> Result<(), String> {
    apply_runes(page).await.map_err(|e| e.to_string())
}

async fn apply_runes(page: RunePageInput) -> Result<()> {
    // Manual "Apply" buttons and the auto-apply can fire together; each does
    // GET → POST → DELETE, so interleaved runs would leave duplicate pages.
    let _guard = RUNE_APPLY_LOCK.lock().await;
    let lf = read_lockfile()?;
    let auth = format!("riot:{}", lf.password);
    let auth_b64 = B64.encode(auth.as_bytes());

    let tls = rustls_dangerous_config()?;
    let client = reqwest::Client::builder()
        .use_preconfigured_tls(tls)
        .timeout(Duration::from_secs(5))
        .connect_timeout(Duration::from_secs(2))
        .build()?;

    let base = format!("https://127.0.0.1:{}", lf.port);

    // 1) Get current rune page id
    let pages: Vec<serde_json::Value> = client
        .get(format!("{}/lol-perks/v1/pages", base))
        .header("Authorization", format!("Basic {}", auth_b64))
        .send()
        .await?
        .json()
        .await?;

    let ours = draftboard_page_ids(&pages);
    let body = serde_json::json!({
        "name": page.name,
        "primaryStyleId": page.primary_style_id,
        "subStyleId": page.sub_style_id,
        "selectedPerkIds": page.selected_perk_ids,
        "current": true,
    });
    let post = || {
        client
            .post(format!("{}/lol-perks/v1/pages", base))
            .header("Authorization", format!("Basic {}", auth_b64))
            .json(&body)
            .send()
    };
    let delete_ours = || async {
        for id in &ours {
            let _ = client
                .delete(format!("{}/lol-perks/v1/pages/{}", base, id))
                .header("Authorization", format!("Basic {}", auth_b64))
                .send()
                .await;
        }
    };

    // Create first, then drop the previous Draftboard page(s): a failed
    // create must not leave the player with no page at all.
    let resp = post().await?;
    if resp.status().is_success() {
        delete_ours().await;
        return Ok(());
    }
    let mut status = resp.status();
    let mut detail = resp.text().await.unwrap_or_default();
    // Only a full set of slots justifies freeing one of OUR pages; any other
    // rejection (invalid page, client hiccup) must leave them in place.
    let page_limit = is_page_limit_error(&detail);
    let owned = client
        .get(format!("{}/lol-perks/v1/inventory", base))
        .header("Authorization", format!("Basic {}", auth_b64))
        .send()
        .await
        .ok();
    let owned = match owned {
        Some(r) => r.json::<Value>().await.ok(),
        None => None,
    }
    .and_then(|v| v.get("ownedPageCount").and_then(Value::as_u64));
    let slots_full = owned.is_some_and(|n| used_page_slots(&pages) as u64 >= n);
    if page_limit && !ours.is_empty() {
        delete_ours().await;
        let retry = post().await?;
        if retry.status().is_success() {
            return Ok(());
        }
        status = retry.status();
        detail = retry.text().await.unwrap_or_default();
    } else if page_limit || (slots_full && ours.is_empty()) {
        // The frontend maps this prefix to a "free a rune page slot" message.
        // The player's own pages are never deleted.
        return Err(anyhow!("PAGE_LIMIT: all rune page slots are in use"));
    }
    Err(anyhow!(
        "apply runes returned {}: {}",
        status,
        detail.chars().take(200).collect::<String>()
    ))
}

#[tauri::command]
pub async fn lcu_get_json(path: String) -> Result<serde_json::Value, String> {
    fetch_lcu_json(&path).await.map_err(|e| e.to_string())
}

// ============================================================================
// Riot Live Client Data API (localhost:2999)
// ============================================================================
// Separate from the LCU because it's a DIFFERENT API: while you're in a real
// game, Riot exposes an HTTP server on port 2999 with current match data.
// Used by every overlay tool out there (Blitz, Mobalytics, Porofessor in-game,
// OBS LoL plugins, etc). Officially documented and read-only.
//
// Same self-signed-cert situation as the LCU, so we reuse rustls_dangerous_config.
// Different port + no auth header needed (it's localhost-only).
//
// Endpoint: https://127.0.0.1:2999/liveclientdata/allgamedata
// Returns: { activePlayer, allPlayers[], events: { Events[] }, gameData }

#[tauri::command]
pub async fn live_client_all_game_data() -> Result<serde_json::Value, String> {
    fetch_live_client_json("/liveclientdata/allgamedata")
        .await
        .map_err(|e| e.to_string())
}

async fn fetch_live_client_json(path: &str) -> Result<serde_json::Value> {
    let tls = rustls_dangerous_config()?;
    // Short timeouts: if we're not in a game the connection refuses immediately,
    // so a 1s connect timeout is plenty. The 4s read timeout covers the slow
    // initial response when a game JUST started and the API is warming up.
    let client = reqwest::Client::builder()
        .use_preconfigured_tls(tls)
        .timeout(Duration::from_secs(4))
        .connect_timeout(Duration::from_secs(1))
        .build()?;

    let url = format!("https://127.0.0.1:2999{}", path);
    let resp = client.get(&url).send().await?;
    if !resp.status().is_success() {
        return Err(anyhow!("live client returned {}", resp.status()));
    }
    let value: serde_json::Value = resp.json().await?;
    Ok(value)
}

/// Push a recommended item set to the LCU so it shows up in the in-game
/// shop's left sidebar. The user can click an item once and a full
/// build path expands.
///
/// LCU endpoint: PUT /lol-item-sets/v1/item-sets/{summonerId}/sets
/// Body shape per Riot's spec:
///   {
///     "accountId": <summonerId>,
///     "itemSets": [{
///       "uid": "...",            // unique-ish, we generate from champion+role
///       "title": "...",
///       "associatedChampions": [<championId>],
///       "associatedMaps": [11, 12],
///       "blocks": [
///         { "type": "Starter", "items": [{"id":"1054","count":1}] },
///         { "type": "Core",    "items": [...] },
///         { "type": "Situational", "items": [...] }
///       ]
///     }, ...]
///   }
///
/// Fail-soft: if we can't reach the LCU (client closed), return false
/// without raising. Caller can show a "open LoL client first" hint.

#[derive(Debug, serde::Deserialize)]
pub struct ItemSetInput {
    #[serde(rename = "championId")]
    pub champion_id: u32,
    pub title: String,
    pub blocks: Vec<ItemSetBlock>,
}

#[derive(Debug, serde::Deserialize)]
pub struct ItemSetBlock {
    /// Block label: "Starter" | "Core" | "Situational" | etc. — free text.
    #[serde(rename = "type")]
    pub block_type: String,
    pub items: Vec<ItemSetItem>,
}

#[derive(Debug, serde::Deserialize)]
pub struct ItemSetItem {
    /// Riot item id (will be stringified for the LCU body).
    pub id: u32,
    #[serde(default = "default_one")]
    pub count: u32,
}
fn default_one() -> u32 {
    1
}

/// Upsert `new_set` (matched by uid) into the player's saved item sets. The
/// PUT replaces the WHOLE collection, so every set already there has to be
/// sent back with it. None when the current list isn't in the expected shape:
/// writing then would wipe the player's sets.
fn merge_item_sets(existing: &Value, new_set: Value, account_id: u64) -> Option<Value> {
    let mut body = existing.as_object()?.clone();
    let mut sets = match body.get("itemSets") {
        Some(Value::Array(sets)) => sets.clone(),
        Some(Value::Null) | None => Vec::new(),
        Some(_) => return None,
    };
    let uid = new_set.get("uid").cloned();
    sets.retain(|s| s.get("uid") != uid.as_ref());
    sets.push(new_set);
    body.insert("accountId".to_string(), serde_json::json!(account_id));
    body.insert("itemSets".to_string(), Value::Array(sets));
    Some(Value::Object(body))
}

#[tauri::command]
pub async fn lcu_push_item_set(set: ItemSetInput) -> Result<bool, String> {
    push_item_set(set).await.map_err(|e| e.to_string())
}

async fn push_item_set(set: ItemSetInput) -> Result<bool> {
    let lf = read_lockfile()?;
    let auth = format!("riot:{}", lf.password);
    let auth_b64 = B64.encode(auth.as_bytes());

    let tls = rustls_dangerous_config()?;
    let client = reqwest::Client::builder()
        .use_preconfigured_tls(tls)
        .timeout(Duration::from_secs(5))
        .connect_timeout(Duration::from_secs(2))
        .build()?;
    let base = format!("https://127.0.0.1:{}", lf.port);

    // Resolve the current summoner so we can scope the item set to them.
    let me: serde_json::Value = client
        .get(format!("{}/lol-summoner/v1/current-summoner", base))
        .header("Authorization", format!("Basic {}", auth_b64))
        .send()
        .await?
        .json()
        .await?;
    let Some(summoner_id) = me.get("summonerId").and_then(|v| v.as_u64()) else {
        return Ok(false); // not logged in to client
    };

    // Build the body Riot expects. Items in the `items` array carry their
    // id as a STRING (their schema is loose — strings everywhere).
    let blocks: Vec<serde_json::Value> = set
        .blocks
        .iter()
        .map(|b| {
            serde_json::json!({
                "type": b.block_type,
                "items": b.items.iter().map(|it| serde_json::json!({
                    "id": it.id.to_string(),
                    "count": it.count,
                })).collect::<Vec<_>>(),
            })
        })
        .collect();

    let uid = format!("draftboard-{}-{}", set.champion_id, summoner_id);
    let new_set = serde_json::json!({
            "uid": uid,
            "title": set.title,
            "associatedChampions": [set.champion_id],
            "associatedMaps": [11, 12], // SR + ARAM
            "blocks": blocks,
            "mode": "any",
            "type": "custom",
            "map": "any",
            "priority": false,
            "sortrank": 1,
            "preferredItemSlots": [],
            "startedFrom": "Imported",
            "isGlobalForChampions": true,
    });

    // Read the sets the player already has and send them back with ours. If
    // they can't be read, don't write at all.
    let sets_url = format!("{}/lol-item-sets/v1/item-sets/{}/sets", base, summoner_id);
    let current = client
        .get(&sets_url)
        .header("Authorization", format!("Basic {}", auth_b64))
        .send()
        .await?;
    if current.status().as_u16() == 404 {
        return Ok(false);
    }
    if !current.status().is_success() {
        return Err(anyhow!("read item sets returned {}", current.status()));
    }
    let current: Value = current.json().await?;
    let Some(body) = merge_item_sets(&current, new_set, summoner_id) else {
        return Err(anyhow!("unexpected item sets payload"));
    };

    let resp = client
        .put(&sets_url)
        .header("Authorization", format!("Basic {}", auth_b64))
        .json(&body)
        .send()
        .await?;
    if resp.status().as_u16() == 404 {
        // Not in a state where sets can be written (login screen, etc).
        return Ok(false);
    }
    if !resp.status().is_success() {
        return Err(anyhow!("push item set returned {}", resp.status()));
    }
    Ok(true)
}

/// Apply two summoner spells to the local player's pick in champ select.
///
/// The LCU exposes spells through PATCH on
/// `/lol-champ-select/v1/session/my-selection` with `spell1Id` / `spell2Id`.
/// Riot's IDs are: 4=Flash, 14=Ignite, 11=Smite, 12=Teleport, 7=Heal,
/// 3=Exhaust, 1=Cleanse, 6=Ghost, 21=Barrier.
///
/// Returns Ok even if champ select is over or the player isn't in champ
/// select — fail-soft so an auto-apply on hover doesn't spam errors when
/// the user is just hovering outside a real lobby. Hard errors (lockfile
/// missing, network) still bubble up.
const FLASH_ID: u64 = 4;

/// The local player's current (spell1Id, spell2Id) from a champ-select session.
fn current_spells(session: &Value) -> Option<(u64, u64)> {
    let cell = session.get("localPlayerCellId")?.as_i64()?;
    let me = session
        .get("myTeam")?
        .as_array()?
        .iter()
        .find(|p| p.get("cellId").and_then(Value::as_i64) == Some(cell))?;
    Some((me.get("spell1Id")?.as_u64()?, me.get("spell2Id")?.as_u64()?))
}

/// Order the new pair so Flash stays on the key (D = spell1, F = spell2) the
/// player already has it on. Recommendations always list Flash first, which
/// would flip the keys of everyone who plays Flash on F.
fn keep_flash_key(spell1: u32, spell2: u32, current: Option<(u64, u64)>) -> (u32, u32) {
    let Some((cur1, cur2)) = current else {
        return (spell1, spell2);
    };
    let (new1, new2) = (u64::from(spell1), u64::from(spell2));
    let flash_on_f = cur2 == FLASH_ID && cur1 != FLASH_ID;
    let flash_on_d = cur1 == FLASH_ID && cur2 != FLASH_ID;
    if (flash_on_f && new1 == FLASH_ID && new2 != FLASH_ID)
        || (flash_on_d && new2 == FLASH_ID && new1 != FLASH_ID)
    {
        (spell2, spell1)
    } else {
        (spell1, spell2)
    }
}

#[tauri::command]
pub async fn lcu_apply_summoner_spells(spell1: u32, spell2: u32) -> Result<bool, String> {
    apply_summoner_spells(spell1, spell2)
        .await
        .map_err(|e| e.to_string())
}

async fn apply_summoner_spells(spell1: u32, spell2: u32) -> Result<bool> {
    let lf = read_lockfile()?;
    let auth = format!("riot:{}", lf.password);
    let auth_b64 = B64.encode(auth.as_bytes());

    let tls = rustls_dangerous_config()?;
    let client = reqwest::Client::builder()
        .use_preconfigured_tls(tls)
        .timeout(Duration::from_secs(5))
        .connect_timeout(Duration::from_secs(2))
        .build()?;

    let base = format!("https://127.0.0.1:{}", lf.port);

    // Best effort: without the current selection the pair goes out as given.
    let current = match client
        .get(format!("{}/lol-champ-select/v1/session", base))
        .header("Authorization", format!("Basic {}", auth_b64))
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r
            .json::<Value>()
            .await
            .ok()
            .and_then(|s| current_spells(&s)),
        _ => None,
    };
    let (spell1, spell2) = keep_flash_key(spell1, spell2, current);
    let body = serde_json::json!({
        "spell1Id": spell1,
        "spell2Id": spell2,
    });

    let resp = client
        .patch(format!("{}/lol-champ-select/v1/session/my-selection", base))
        .header("Authorization", format!("Basic {}", auth_b64))
        .json(&body)
        .send()
        .await?;

    // 204 No Content is the success path. 404 means we're not in champ
    // select right now — return false so the caller can no-op instead of
    // showing an error toast.
    if resp.status().as_u16() == 404 {
        return Ok(false);
    }
    if !resp.status().is_success() {
        return Err(anyhow!("apply summoner spells returned {}", resp.status()));
    }
    Ok(true)
}

/// Guard the frontend-supplied LCU path before it's concatenated into the
/// authenticated `https://127.0.0.1:{port}{path}` GET. Without this, any string
/// — including one smuggled through an interpolated puuid (lobbyScout,
/// lcuPersonalData) or injected via the frontend — could reach ARBITRARY LCU
/// endpoints as the logged-in user. Restrict to the read-only `/lol-<service>/
/// v<n>/...` shape we actually call: leading `/lol-`, no traversal, only
/// URL-safe characters (blocks `@` userinfo, whitespace, `\`, control chars).
fn validate_lcu_path(path: &str) -> Result<()> {
    if path.len() > 512 {
        return Err(anyhow!("LCU path too long"));
    }
    if !path.starts_with("/lol-") {
        return Err(anyhow!("LCU path must target a /lol- service"));
    }
    if path.contains("..") || path.contains("//") {
        return Err(anyhow!("LCU path contains traversal"));
    }
    // Validate the route and an optional query string separately.
    let (route, query) = match path.split_once('?') {
        Some((r, q)) => (r, Some(q)),
        None => (path, None),
    };
    let route_ok = route
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'-' | b'_' | b'.'));
    if !route_ok {
        return Err(anyhow!("LCU path has illegal characters"));
    }
    // Query is only used for match-history begIndex/endIndex pagination.
    if let Some(q) = query {
        let query_ok = q
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'=' | b'&' | b'_' | b'-' | b'.'));
        if !query_ok {
            return Err(anyhow!("LCU query has illegal characters"));
        }
    }
    Ok(())
}

async fn fetch_lcu_json(path: &str) -> Result<serde_json::Value> {
    validate_lcu_path(path)?;
    let lf = read_lockfile()?;
    let auth = format!("riot:{}", lf.password);
    let auth_b64 = B64.encode(auth.as_bytes());

    let tls = rustls_dangerous_config()?;
    let client = reqwest::Client::builder()
        .use_preconfigured_tls(tls)
        .timeout(Duration::from_secs(5))
        .connect_timeout(Duration::from_secs(2))
        .build()?;

    let url = format!("https://127.0.0.1:{}{}", lf.port, path);
    let resp = client
        .get(&url)
        .header("Authorization", format!("Basic {}", auth_b64))
        .send()
        .await
        .context("LCU GET request")?;
    if !resp.status().is_success() {
        return Err(anyhow!("LCU GET {} returned {}", path, resp.status()));
    }
    Ok(resp.json::<serde_json::Value>().await?)
}

async fn fetch_summoner_by_id(summoner_id: u64) -> Result<LcuSummonerLite> {
    let lf = read_lockfile()?;
    let auth = format!("riot:{}", lf.password);
    let auth_b64 = B64.encode(auth.as_bytes());

    let tls = rustls_dangerous_config()?;
    let client = reqwest::Client::builder()
        .use_preconfigured_tls(tls)
        .timeout(Duration::from_secs(5))
        .connect_timeout(Duration::from_secs(2))
        .build()?;

    let url = format!(
        "https://127.0.0.1:{}/lol-summoner/v2/summoners/{}",
        lf.port, summoner_id
    );
    let resp = client
        .get(&url)
        .header("Authorization", format!("Basic {}", auth_b64))
        .send()
        .await
        .context("LCU summoner-by-id request")?;
    if !resp.status().is_success() {
        return Err(anyhow!("LCU returned {}", resp.status()));
    }
    Ok(resp.json::<LcuSummonerLite>().await?)
}

async fn fetch_current_summoner(lf: &Lockfile) -> Result<LcuSummoner> {
    let region = read_region().ok();
    let auth = format!("riot:{}", lf.password);
    let auth_b64 = B64.encode(auth.as_bytes());

    let tls = rustls_dangerous_config()?;
    let client = reqwest::Client::builder()
        .use_preconfigured_tls(tls)
        .timeout(Duration::from_secs(5))
        .connect_timeout(Duration::from_secs(2))
        .build()?;

    let url = format!(
        "https://127.0.0.1:{}/lol-summoner/v1/current-summoner",
        lf.port
    );
    let resp = client
        .get(&url)
        .header("Authorization", format!("Basic {}", auth_b64))
        .send()
        .await
        .context("LCU current-summoner request")?;
    if !resp.status().is_success() {
        return Err(anyhow!("LCU returned {}", resp.status()));
    }
    let mut s: LcuSummoner = resp.json().await.context("parse summoner")?;
    // The client itself knows its region ("EUW"); the settings file read
    // above is missing on some installs, which left the account unresolved.
    let from_client = client
        .get(format!(
            "https://127.0.0.1:{}/riotclient/region-locale",
            lf.port
        ))
        .header("Authorization", format!("Basic {}", auth_b64))
        .send()
        .await
        .ok();
    let client_region = match from_client {
        Some(r) if r.status().is_success() => {
            r.json::<serde_json::Value>().await.ok().and_then(|v| {
                v.get("region")
                    .and_then(|x| x.as_str())
                    .map(str::to_lowercase)
            })
        }
        _ => None,
    };
    s.region = client_region.or(region);
    Ok(s)
}

fn read_region() -> Result<String> {
    // ProductSettings is in: <LeagueInstall>\Config\LeagueClientSettings.yaml or
    // %LOCALAPPDATA%\Riot Games\Riot Client\Data\RiotClientSettings.yaml
    // Easier: read from LeagueClientSettings.yaml
    use std::fs;
    let candidates = [format!(
        "{}\\Riot Games\\Riot Client\\Data\\RiotClientSettings.yaml",
        std::env::var("LOCALAPPDATA").unwrap_or_default()
    )];
    for path in candidates {
        if let Ok(content) = fs::read_to_string(&path) {
            // very small parse: look for "region:"
            for line in content.lines() {
                let l = line.trim();
                if let Some(rest) = l.strip_prefix("region:") {
                    return Ok(rest.trim().trim_matches('"').to_lowercase());
                }
            }
        }
    }
    Err(anyhow!("region not found"))
}

// ──────────────────────────────────────────────────────────────────────
// Tests
// ──────────────────────────────────────────────────────────────────────
//
// Pure-function tests only — anything involving IO (file reads, HTTPS,
// LCU WebSocket) needs an integration test harness or a running client.
// `cargo test --lib` runs these without any LoL session present.

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)] // unwrap/expect idiomatic in tests

    use super::*;

    #[test]
    fn champ_select_step_brings_the_window_up_only_on_the_way_in() {
        use serde_json::json;
        let session = json!({ "eventType": "Update", "data": { "myTeam": [] } });
        let create = json!({ "eventType": "Create", "data": { "myTeam": [] } });
        let gone = json!({ "eventType": "Delete", "data": null });
        assert_eq!(champ_select_step(false, &create), (true, true));
        assert_eq!(champ_select_step(false, &session), (true, true));
        assert_eq!(champ_select_step(true, &session), (true, false));
        assert_eq!(champ_select_step(true, &gone), (false, false));
        assert_eq!(champ_select_step(false, &gone), (false, false));
    }

    #[test]
    fn a_login_in_between_gets_another_number_and_the_same_player_does_not() {
        use serde_json::json;
        let lock = |password: &str| Lockfile {
            port: 1,
            password: password.into(),
        };
        let event = |who: &str| json!({ "eventType": "Update", "data": { "puuid": who, "summonerLevel": 30 } });
        let mut l = Logins::default();
        let ask = |l: &mut Logins, password: &str, who: &str| {
            let at = l.at(&lock(password));
            l.seen(at, who)
        };
        // Always the same one, level and icon included.
        let a = ask(&mut l, "x", "A");
        l.told(&event("A"));
        assert_eq!(ask(&mut l, "x", "A"), a);

        // The client was closed and opened again, twice: nobody asked meanwhile.
        let a = ask(&mut l, "x", "A");
        assert_ne!(ask(&mut l, "z", "A"), a);
        // B answered to some other question of the app.
        let a = ask(&mut l, "z", "A");
        let b = ask(&mut l, "z", "B");
        assert!(a != b && ask(&mut l, "z", "A") != a);
        // The client told about B, or about nobody, and then about A again.
        for other in [
            event("B"),
            event(""),
            json!({ "eventType": "Delete", "data": null }),
        ] {
            let a = ask(&mut l, "z", "A");
            l.told(&other);
            l.told(&event("A"));
            assert_ne!(ask(&mut l, "z", "A"), a, "{other}");
        }
        // The line with the client was cut: something may have been missed.
        let a = ask(&mut l, "z", "A");
        l.next(None);
        assert_ne!(ask(&mut l, "z", "A"), a);

        // An answer that was on its way when the player changed keeps the old number.
        let at = l.at(&lock("z"));
        l.told(&event("B"));
        assert_eq!(l.seen(at, "A"), at);
        assert_ne!(ask(&mut l, "z", "B"), at);
    }

    #[test]
    fn the_session_is_never_taken_from_the_client() {
        let me: LcuSummoner = serde_json::from_str(r#"{"puuid":"A","session":99}"#).expect("parse");
        assert_eq!(me.session, 0);
        let told = serde_json::to_value(&me).expect("json");
        assert_eq!(told["session"], 0);
    }

    #[test]
    fn rune_replace_only_touches_draftboard_pages() {
        // Live client 2026-10-29: Riot's temporary recommendation page plus
        // two of the player's own pages. None of them may be deleted.
        let pages: Vec<Value> = serde_json::from_str(
            r#"[
              {"id": 1, "name": "Kayn - Conquistador", "isEditable": true, "isTemporary": true},
              {"id": 2, "name": "Pollito", "isEditable": true},
              {"id": 3, "name": "why not", "isEditable": true},
              {"id": 4, "name": "Draftboard · Kayn JUNGLE", "isEditable": true},
              {"id": 5, "name": "Kayn JUNGLE (auto)", "isEditable": true},
              {"id": 6, "name": "Draftboard preset", "isEditable": false},
              {"id": 7, "name": "Five Shift · Ahri MIDDLE", "isEditable": true},
              {"id": 8, "name": "Five Shift mine", "isEditable": true}
            ]"#,
        )
        .unwrap();
        assert_eq!(draftboard_page_ids(&pages), vec![4, 5, 7]);
        assert!(draftboard_page_ids(&pages[..3]).is_empty());
        // Temporary recommendation page doesn't take a slot.
        assert_eq!(used_page_slots(&pages), 6);
    }

    #[test]
    fn only_a_page_limit_rejection_frees_our_rune_pages() {
        // String present in LeagueClient.exe (checked 2026-11-10).
        assert!(is_page_limit_error(
            r#"{"errorCode":"RPC_ERROR","httpStatus":400,"implementationDetails":{},"message":"Max pages reached"}"#
        ));
        // An invalid page (or anything else) must leave our pages alone.
        assert!(!is_page_limit_error(
            r#"{"errorCode":"RPC_ERROR","httpStatus":400,"message":"Invalid perk selection"}"#
        ));
        assert!(!is_page_limit_error(""));
    }

    #[test]
    fn item_set_push_keeps_every_other_set() {
        let existing: Value = serde_json::from_str(
            r#"{
              "accountId": 7,
              "timestamp": 1730000000000,
              "itemSets": [
                {"uid": "mine-1", "title": "My Ahri"},
                {"uid": "draftboard-103-7", "title": "Draftboard - Ahri", "blocks": []},
                {"uid": "blitz-xyz", "title": "Blitz Zed"}
              ]
            }"#,
        )
        .unwrap();
        let new_set = serde_json::json!({"uid": "draftboard-103-7", "title": "Draftboard - Ahri", "blocks": [1]});
        let merged = merge_item_sets(&existing, new_set.clone(), 7).unwrap();
        let uids: Vec<&str> = merged["itemSets"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["uid"].as_str().unwrap())
            .collect();
        // Others kept, our previous set for the champion replaced (not duplicated).
        assert_eq!(uids, vec!["mine-1", "blitz-xyz", "draftboard-103-7"]);
        assert_eq!(merged["itemSets"][2], new_set);
        assert_eq!(merged["timestamp"], 1730000000000u64);
        assert_eq!(merged["accountId"], 7);

        // No sets yet → just ours.
        let fresh =
            merge_item_sets(&serde_json::json!({"accountId": 7}), new_set.clone(), 7).unwrap();
        assert_eq!(fresh["itemSets"].as_array().unwrap().len(), 1);

        // Unreadable list → refuse to build a body (the caller must not PUT).
        assert!(merge_item_sets(&serde_json::json!([]), new_set.clone(), 7).is_none());
        assert!(merge_item_sets(&serde_json::json!({"itemSets": "oops"}), new_set, 7).is_none());
    }

    #[test]
    fn spell_apply_keeps_flash_on_the_players_key() {
        let session: Value = serde_json::from_str(
            r#"{
              "localPlayerCellId": 2,
              "myTeam": [
                {"cellId": 1, "spell1Id": 4, "spell2Id": 12},
                {"cellId": 2, "spell1Id": 14, "spell2Id": 4}
              ]
            }"#,
        )
        .unwrap();
        assert_eq!(current_spells(&session), Some((14, 4)));
        assert_eq!(current_spells(&serde_json::json!({"myTeam": []})), None);

        // Flash on F: stays on F whatever comes with it.
        assert_eq!(keep_flash_key(4, 14, Some((14, 4))), (14, 4));
        assert_eq!(keep_flash_key(4, 11, Some((12, 4))), (11, 4));
        // Flash on D: stays on D even if the source lists it second.
        assert_eq!(keep_flash_key(14, 4, Some((4, 7))), (4, 14));
        assert_eq!(keep_flash_key(4, 14, Some((4, 12))), (4, 14));
        // No Flash now, no Flash in the new pair, or no session: as given.
        assert_eq!(keep_flash_key(4, 14, Some((6, 14))), (4, 14));
        assert_eq!(keep_flash_key(6, 14, Some((14, 4))), (6, 14));
        assert_eq!(keep_flash_key(4, 14, None), (4, 14));
    }

    #[test]
    fn legacy_auto_name_matches_only_the_old_shape() {
        assert!(is_legacy_auto_page("Kayn JUNGLE (auto)"));
        assert!(is_legacy_auto_page("Miss Fortune BOTTOM (auto)"));
        assert!(!is_legacy_auto_page("Ezreal (auto)"));
        assert!(!is_legacy_auto_page("my page (auto)"));
        assert!(!is_legacy_auto_page(" TOP (auto)"));
        assert!(!is_legacy_auto_page("Draftboard"));
    }

    #[test]
    fn parse_lockfile_canonical_format() {
        let lock = parse_lockfile_content("LeagueClient:12345:2999:abcdef:https")
            .expect("canonical format should parse");
        assert_eq!(lock.port, 2999);
        assert_eq!(lock.password, "abcdef");
    }

    #[test]
    fn parse_lockfile_trims_trailing_newline() {
        let lock = parse_lockfile_content("LeagueClient:12345:2999:abcdef:https\n")
            .expect("trailing newline should be stripped");
        assert_eq!(lock.port, 2999);
    }

    #[test]
    fn parse_lockfile_rejects_short_input() {
        assert!(parse_lockfile_content("only:three:fields").is_err());
    }

    #[test]
    fn parse_lockfile_rejects_non_numeric_port() {
        assert!(parse_lockfile_content("LeagueClient:pid:notaport:pw:https").is_err());
    }

    #[test]
    fn parse_lockfile_rejects_empty_password() {
        assert!(parse_lockfile_content("LeagueClient:12345:2999::https").is_err());
    }

    #[test]
    fn parse_lockfile_handles_extra_fields() {
        // Riot historically appended extra fields in some versions — we
        // ignore anything beyond field 4 instead of rejecting.
        let lock = parse_lockfile_content("LeagueClient:1:2999:pw:https:extra:more")
            .expect("extra fields should be tolerated");
        assert_eq!(lock.password, "pw");
    }

    #[test]
    fn validate_lcu_path_accepts_every_endpoint_we_call() {
        // The exact paths used across lcuPersonalData / lcuService / lobbyScout
        // / inGameDetection. A regression here would break a real feature.
        for p in [
            "/lol-summoner/v1/current-summoner",
            "/lol-match-history/v1/products/lol/abc-123-DEF/matches?begIndex=0&endIndex=20",
            "/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=5",
            "/lol-champion-mastery/v1/local-player/champion-mastery",
            "/lol-ranked/v1/current-ranked-stats",
            "/lol-champ-select/v1/session",
            "/lol-ranked/v1/ranked-stats/0a1b2c3d-4e5f-6789-abcd-ef0123456789",
            "/lol-gameflow/v1/session",
            "/lol-lobby/v2/lobby",
        ] {
            assert!(validate_lcu_path(p).is_ok(), "should accept: {p}");
        }
    }

    #[test]
    fn validate_lcu_path_rejects_attack_shapes() {
        for p in [
            "/riotclient/region-locale",              // non-/lol- root
            "/lol-summoner/../../riotclient/foo",     // traversal
            "/lol-summoner/v1//double-slash",         // smuggled //
            "/lol-summoner/v1/x@evil.com/y",          // userinfo injection
            "/lol-summoner/v1/x y",                   // whitespace
            "/lol-summoner/v1/x\\y",                  // backslash
            "https://evil.com/lol-x",                 // absolute URL (no leading /lol-)
            "/lol-match-history/v1/m?cb=http://evil", // illegal query chars (: /)
        ] {
            assert!(validate_lcu_path(p).is_err(), "should reject: {p}");
        }
    }
}
