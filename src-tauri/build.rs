/// Windows shows the name inside the program (Task Manager, file properties).
/// `productName` has to stay "Draftboard" (see nsis/hooks.nsh), so only this
/// build script sees the new one; the app and the installer keep the config's.
fn show_new_name() {
    let mut config: serde_json::Value = std::env::var("TAURI_CONFIG")
        .ok()
        .and_then(|c| serde_json::from_str(&c).ok())
        .unwrap_or_else(|| serde_json::json!({}));
    // A test or DEV build brings its own name: leave it.
    if config.get("productName").is_none_or(|n| n == "Draftboard") {
        config["productName"] = "Five Shift".into();
        std::env::set_var("TAURI_CONFIG", config.to_string());
    }
}

fn main() {
    show_new_name();
    tauri_build::build()
}
