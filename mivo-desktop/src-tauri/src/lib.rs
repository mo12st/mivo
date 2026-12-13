//! Mivo desktop core (Rust).
//!
//! Phase 1 is the shell: window, identity, and the command surface the
//! frontend talks to. Providers, catalog sync, and playback land in later
//! phases; until then `get_catalog` returns an empty list and the UI shows
//! honest empty states — no placeholder titles are presented as real.

use serde::Serialize;

/// One catalog entry as the frontend renders it.
/// Deliberately carries no source/provider name: that never reaches the
/// surface, matching the Android app's rule.
#[derive(Debug, Clone, Serialize)]
pub struct CatalogItem {
    pub id: String,
    pub title: String,
    pub year: Option<u32>,
    /// Arabic kind label, e.g. "فيلم" / "مسلسل".
    pub kind: Option<String>,
    pub plot: Option<String>,
    pub poster_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub platform: String,
}

/// Returns the home catalog. Empty until providers are wired (phase 2).
#[tauri::command]
fn get_catalog() -> Vec<CatalogItem> {
    Vec::new()
}

#[tauri::command]
fn app_info() -> AppInfo {
    AppInfo {
        name: "Mivo".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS.to_string(),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_catalog, app_info])
        .run(tauri::generate_context!())
        .expect("error while running Mivo desktop");
}
