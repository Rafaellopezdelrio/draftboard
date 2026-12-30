// App-lifecycle commands: restart, emergency reset, window centering, tray
// tooltip updates. Each is a thin shim over Tauri primitives that the
// frontend invokes from Settings / Diagnostics views.

use tauri::Manager as _;

/// Restart the running app — kills the current process and spawns a
/// fresh one with the same args. Used after DB restore (SQLite handle is
/// cached, new DB file isn't visible until reopen) and after critical
/// settings changes that need a clean boot. The auto-updater plugin
/// uses the same primitive internally.
#[tauri::command]
pub async fn restart_app(app: tauri::AppHandle) {
    app.restart();
}

/// Second half of `--reset`: the DB is already gone, with a verified copy in
/// `backups` (see `db_admin::reset_db`). Touches a marker file so the JS side
/// also clears localStorage on this boot. The marker is consumed (deleted) by
/// the frontend so subsequent launches don't keep wiping prefs.
pub fn mark_reset(app: &tauri::AppHandle) {
    if let Ok(app_data) = app.path().app_data_dir() {
        let _ = std::fs::write(app_data.join(".reset-pending"), b"1");
    }
}

/// Frontend-callable: returns true and CONSUMES the reset marker created
/// by `mark_reset`. App.tsx reads this at boot and, when true,
/// also clears localStorage before any pref/Sentry init reads it.
#[tauri::command]
pub async fn consume_reset_marker(app: tauri::AppHandle) -> Result<bool, String> {
    use std::fs;
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app data dir: {e}"))?;
    let marker = app_data.join(".reset-pending");
    if marker.exists() {
        let _ = fs::remove_file(&marker);
        return Ok(true);
    }
    Ok(false)
}

/// Center the main window on the active monitor. Recovery action for
/// the "I dragged the window off-screen and now I can't reach it" case
/// — common with multi-monitor setups where the user disconnects the
/// second monitor while Draftboard was on it.
#[tauri::command]
pub async fn center_main_window(app: tauri::AppHandle) -> Result<(), String> {
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    win.center().map_err(|e| e.to_string())
}

/// Update the system tray tooltip with a live health string ("LCU: OK ·
/// Worker: OK"). Called by the frontend at ~5s cadence from the
/// existing diagnostic poll loop. Keeps the UX promise "hover the tray
/// icon to see if everything's reachable" without needing a separate
/// always-on background watcher in Rust.
#[tauri::command]
pub async fn set_tray_tooltip(app: tauri::AppHandle, text: String) -> Result<(), String> {
    if let Some(tray) = app.tray_by_id("main") {
        tray.set_tooltip(Some(text)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Handles to the tray menu items, kept in managed state so the frontend
/// can relabel them when the UI locale changes. The menu is built once in
/// lib.rs with Spanish defaults (first paint before prefs hydrate); the
/// frontend then calls `set_tray_labels` with the i18n-resolved strings on
/// boot and on every locale switch — without this, EN users keep a Spanish
/// tray (Mostrar/Ocultar/Salir) forever.
pub struct TrayMenuItems {
    pub show: tauri::menu::MenuItem<tauri::Wry>,
    pub hide: tauri::menu::MenuItem<tauri::Wry>,
    pub quit: tauri::menu::MenuItem<tauri::Wry>,
}

#[tauri::command]
pub async fn set_tray_labels(
    items: tauri::State<'_, TrayMenuItems>,
    show: String,
    hide: String,
    quit: String,
) -> Result<(), String> {
    items.show.set_text(show).map_err(|e| e.to_string())?;
    items.hide.set_text(hide).map_err(|e| e.to_string())?;
    items.quit.set_text(quit).map_err(|e| e.to_string())?;
    Ok(())
}
