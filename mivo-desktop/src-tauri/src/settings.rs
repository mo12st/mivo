//! HISTORICAL REFERENCE ONLY — NOT COMPILED, DO NOT WIRE UP.
//!
//! There is no `mod settings` in lib.rs. The Rust settings
//! commands were deregistered in v0.6.9 after settings_get /
//! settings_set were implicated in the app dying seconds to
//! minutes after launch on the user's PC. Settings are
//! localStorage-only in the frontend by design (see the comment
//! in src/main.js and ARCHITECTURE.md v1.4.5). This file stays
//! for reference; the description below is the old, abandoned
//! design and does NOT describe the running app.
//!
//! Typed, versioned user settings (Settings Center).
//!
//! The canonical copy lives in `<app_data>/settings.json`. The frontend
//! keeps a localStorage mirror (`mivo-settings`) for instant paint and
//! passes it as `legacy` on first load: when no settings file exists
//! yet, that legacy object is migrated (unknown keys dropped, values
//! validated/clamped) and persisted. Once the file exists it wins.
//! Every field here is wired to real behaviour in the frontend; there
//! are no decorative controls.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use tauri::Manager;

pub const SETTINGS_VERSION: u32 = 1;

fn d_true() -> bool { true }
fn d_lang() -> String { "en".into() }
fn d_startup() -> String { "home".into() }
fn d_accent() -> String { "crimson".into() }
fn d_density() -> String { "comfortable".into() }
fn d_reduced_motion() -> String { "auto".into() }
fn d_quality() -> String { "auto".into() }
fn d_open_mode() -> String { "cinematic".into() }
fn d_dub() -> String { "original".into() }
fn d_sub() -> String { "ar".into() }
fn d_rate() -> f64 { 1.0 }
fn d_intensity() -> u32 { 70 }
fn d_volume() -> u32 { 100 }
fn d_seek() -> u32 { 10 }
fn d_vol_step() -> u32 { 10 }
fn d_hide() -> u32 { 3 }
fn d_history_limit() -> u32 { 100 }
fn d_timeout() -> u32 { 6 }
fn d_toast() -> u32 { 3 }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SubStyle {
    pub size: u32,
    pub color: String,
    pub bg: u32,
    pub line: i32,
    pub delay: f64,
}
impl Default for SubStyle {
    fn default() -> Self {
        Self { size: 100, color: "#F2EEEE".into(), bg: 72, line: -4, delay: 0.0 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub version: u32,
    // General
    #[serde(default = "d_lang")] pub lang: String,
    #[serde(default = "d_startup")] pub startup: String,
    pub collapsed: bool,
    #[serde(default = "d_true")] pub spoilers: bool,
    // Appearance
    #[serde(default = "d_accent")] pub accent: String,
    #[serde(default = "d_density")] pub density: String,
    #[serde(default = "d_reduced_motion")] pub reduced_motion: String,
    #[serde(default = "d_true")] pub spotlight_rotate: bool,
    // Playback
    /// How an episode/movie opens: "cinematic" (dedicated player,
    /// the pre-existing behaviour), "watch" (embedded player on a
    /// watch page), or "fullscreen" (direct fullscreen playback).
    /// Missing in older settings files -> cinematic, so upgrading
    /// changes nothing until the user picks another mode.
    #[serde(default = "d_open_mode")] pub episode_open_mode: String,
    /// When on, switching mode in the player rewrites
    /// `episode_open_mode`, so the next open uses the last mode.
    pub remember_playback_mode: bool,
    #[serde(default = "d_quality")] pub quality: String,
    #[serde(default = "d_dub")] pub dub_lang: String,
    #[serde(default = "d_sub")] pub sub_lang: String,
    #[serde(default = "d_true")] pub autoplay_next: bool,
    #[serde(default = "d_true")] pub skip_intro: bool,
    #[serde(default = "d_rate")] pub playback_rate: f64,
    pub audio8d: bool,
    #[serde(default = "d_intensity")] pub audio8d_intensity: u32,
    #[serde(default = "d_volume")] pub default_volume: u32,
    #[serde(default = "d_true")] pub remember_volume: bool,
    // Player
    #[serde(default = "d_true")] pub fullscreen_on_play: bool,
    #[serde(default = "d_seek")] pub seek_step: u32,
    #[serde(default = "d_vol_step")] pub volume_step: u32,
    #[serde(default = "d_hide")] pub controls_hide_sec: u32,
    #[serde(default = "d_true")] pub double_click_seek: bool,
    pub sub_style: SubStyle,
    // Downloads
    pub smart_downloads: bool,
    pub delete_watched: bool,
    #[serde(default = "d_quality")] pub download_quality: String,
    // Keyboard & controls
    #[serde(default = "d_true")] pub gamepad: bool,
    // Library & data
    #[serde(default = "d_true")] pub history_enabled: bool,
    #[serde(default = "d_true")] pub resume_enabled: bool,
    #[serde(default = "d_history_limit")] pub history_limit: u32,
    // Network & sources
    #[serde(default = "d_timeout")] pub source_timeout_sec: u32,
    #[serde(default = "d_true")] pub prefetch_sources: bool,
    pub stream_url: String,
    pub os_api_key: String,
    // Notifications
    #[serde(default = "d_true")] pub notify_download_complete: bool,
    #[serde(default = "d_true")] pub notify_download_failed: bool,
    pub notify_new_episodes: bool,
    #[serde(default = "d_toast")] pub toast_sec: u32,
    // Privacy & security
    #[serde(default = "d_true")] pub confirm_destructive: bool,
    pub google_client_id: String,
    pub google_client_secret: String,
    // Advanced
    #[serde(default = "d_true")] pub candidate_cache: bool,
    #[serde(default = "d_true")] pub remember_source: bool,
}

impl Default for Settings {
    fn default() -> Self {
        // Round-trip through serde so the per-field defaults above are
        // the single source of truth.
        serde_json::from_value(Value::Object(Default::default()))
            .expect("empty object yields default settings")
    }
}

fn one_of(v: &str, allowed: &[&str], fallback: &str) -> String {
    if allowed.contains(&v) { v.to_string() } else { fallback.to_string() }
}

impl Settings {
    /// Clamp/normalise every field. Unknown enum values fall back to
    /// defaults rather than failing the whole load.
    pub fn validated(mut self) -> Self {
        self.version = SETTINGS_VERSION;
        self.lang = one_of(&self.lang, &["en", "ar"], "en");
        self.startup = one_of(&self.startup, &["home", "discover", "library"], "home");
        // Gem app-icon colours; legacy accent names migrate to their gem.
        self.accent = match self.accent.as_str() {
            "violet" => "purple".into(),
            "amber" => "gold".into(),
            "teal" => "green".into(),
            "ivory" => "red".into(),
            _ => one_of(&self.accent, &["red", "purple", "gold", "blue", "green", "crimson"], "crimson"),
        };
        self.density = one_of(&self.density, &["comfortable", "compact"], "comfortable");
        self.reduced_motion = one_of(&self.reduced_motion, &["auto", "on", "off"], "auto");
        self.episode_open_mode =
            one_of(&self.episode_open_mode, &["cinematic", "watch", "fullscreen"], "cinematic");
        self.quality = one_of(&self.quality, &["auto", "2160", "1080", "720", "480"], "auto");
        self.download_quality =
            one_of(&self.download_quality, &["auto", "1080", "720", "480"], "auto");
        self.dub_lang = one_of(&self.dub_lang, &["original", "ar", "en"], "original");
        self.sub_lang = one_of(&self.sub_lang, &["off", "ar", "en"], "ar");
        if !self.playback_rate.is_finite() { self.playback_rate = 1.0; }
        self.playback_rate = (self.playback_rate.clamp(0.25, 3.0) * 100.0).round() / 100.0;
        self.audio8d_intensity = self.audio8d_intensity.min(100);
        self.default_volume = self.default_volume.min(100);
        self.seek_step = self.seek_step.clamp(5, 60);
        self.volume_step = self.volume_step.clamp(1, 50);
        self.controls_hide_sec = self.controls_hide_sec.clamp(1, 15);
        self.history_limit = self.history_limit.clamp(25, 500);
        self.source_timeout_sec = self.source_timeout_sec.clamp(3, 30);
        self.toast_sec = self.toast_sec.clamp(2, 10);
        self.stream_url = self.stream_url.trim().chars().take(2048).collect();
        self.os_api_key = self.os_api_key.trim().chars().take(256).collect();
        self.google_client_id = self.google_client_id.trim().chars().take(256).collect();
        self.google_client_secret =
            self.google_client_secret.trim().chars().take(256).collect();
        let st = &mut self.sub_style;
        st.size = st.size.clamp(50, 200);
        st.bg = st.bg.min(100);
        st.line = st.line.clamp(-12, 2);
        if !st.delay.is_finite() { st.delay = 0.0; }
        st.delay = (st.delay.clamp(-5.0, 5.0) * 10.0).round() / 10.0;
        let hex_ok = st.color.len() == 7
            && st.color.starts_with('#')
            && st.color[1..].chars().all(|c| c.is_ascii_hexdigit());
        if !hex_ok { st.color = "#F2EEEE".into(); }
        self
    }

    /// Migrate a legacy (pre-versioning) settings object, e.g. the old
    /// localStorage `mivo-settings` blob. Missing/new fields take
    /// defaults; unknown keys are dropped by serde.
    pub fn migrate(legacy: &Value) -> Self {
        let mut v = legacy.clone();
        if let Value::Object(map) = &mut v {
            // Future migrations key off `version`; v0 == unversioned.
            map.entry("version".to_string()).or_insert(Value::from(0));
        }
        serde_json::from_value::<Settings>(v)
            .unwrap_or_default()
            .validated()
    }
}

fn settings_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    // No cached path, no lock: a poisoned/held mutex must never be
    // able to wedge boot (v0.5.5 hung at the settings step).
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let _ = std::fs::create_dir_all(&dir);
    Ok(dir.join("settings.json"))
}

fn load_from(path: &PathBuf) -> Option<Settings> {
    if std::fs::metadata(path).map(|m| m.len()).unwrap_or(0) > 1_048_576 {
        return None;
    }
    let text = std::fs::read_to_string(path).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    Some(Settings::migrate(&value))
}

fn save_to(path: &PathBuf, settings: &Settings) -> Result<(), String> {
    let text = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    // Atomic-ish: write a temp sibling, then rename over the target so
    // a crash mid-write never leaves a truncated settings file.
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsInfo {
    pub settings: Settings,
    pub path: String,
    pub migrated: bool,
}

/// Load settings. If no file exists yet and the frontend passes its
/// legacy localStorage object, migrate + persist it (`migrated: true`).
fn settings_get_blocking(app: tauri::AppHandle, legacy: Option<Value>) -> SettingsInfo {
    // Total: every failure path yields defaults, never Err/panic.
    let path = settings_path(&app).unwrap_or_else(|_| PathBuf::from("settings.json"));
    if let Some(existing) = load_from(&path) {
        return SettingsInfo {
            settings: existing,
            path: path.to_string_lossy().into_owned(),
            migrated: false,
        };
    }
    let settings = match &legacy {
        Some(v) if v.is_object() && !v.as_object().map(|m| m.is_empty()).unwrap_or(true) => {
            Settings::migrate(v)
        }
        _ => Settings::default().validated(),
    };
    let _ = save_to(&path, &settings);
    SettingsInfo {
        settings,
        path: path.to_string_lossy().into_owned(),
        migrated: legacy.is_some(),
    }
}

/// Async + blocking-pool + hard timeout: a hung disk/AV scan in
/// settings file IO can never block the main thread or boot.
/// On timeout the frontend gets defaults and keeps its local mirror.
#[tauri::command]
pub async fn settings_get(
    app: tauri::AppHandle,
    legacy: Option<Value>,
) -> SettingsInfo {
    let task = tauri::async_runtime::spawn_blocking(move || {
        settings_get_blocking(app, legacy)
    });
    match tokio::time::timeout(std::time::Duration::from_secs(3), task).await {
        Ok(Ok(info)) => info,
        _ => SettingsInfo {
            settings: Settings::default().validated(),
            path: String::new(),
            migrated: false,
        },
    }
}

/// Validate + persist a full settings object; returns the stored copy
/// so the frontend can adopt any clamped values.
#[tauri::command]
pub async fn settings_set(
    app: tauri::AppHandle,
    settings: Settings,
) -> Settings {
    let settings = settings.validated();
    let out = settings.clone();
    let _ = tokio::time::timeout(
        std::time::Duration::from_secs(3),
        tauri::async_runtime::spawn_blocking(move || {
            if let Ok(path) = settings_path(&app) {
                let _ = save_to(&path, &settings);
            }
        }),
    )
    .await;
    out
}

#[tauri::command]
pub fn settings_defaults() -> Settings {
    Settings::default().validated()
}

/// Reset everything to defaults (per-section restore is done by the
/// frontend merging defaults for that section, then settings_set).
#[tauri::command]
pub async fn settings_reset(app: tauri::AppHandle) -> Settings {
    let settings = Settings::default().validated();
    let out = settings.clone();
    let _ = tokio::time::timeout(
        std::time::Duration::from_secs(3),
        tauri::async_runtime::spawn_blocking(move || {
            if let Ok(path) = settings_path(&app) {
                let _ = save_to(&path, &settings);
            }
        }),
    )
    .await;
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_migration_keeps_known_and_defaults_new() {
        let legacy = serde_json::json!({
            "lang": "ar", "quality": "720", "spoilers": false,
            "subStyle": {"size": 130, "color": "#FFD54F", "bg": 50, "line": -2, "delay": 0.5},
            "unknownOldKey": 42
        });
        let s = Settings::migrate(&legacy);
        assert_eq!(s.version, SETTINGS_VERSION);
        assert_eq!(s.lang, "ar");
        assert_eq!(s.quality, "720");
        assert!(!s.spoilers);
        assert_eq!(s.sub_style.size, 130);
        assert_eq!(s.accent, "crimson");
        assert_eq!(s.seek_step, 10);
        assert!(s.autoplay_next);
        // Episode opening behaviour is new: older files must keep
        // opening exactly as before (cinematic, not remembered).
        assert_eq!(s.episode_open_mode, "cinematic");
        assert!(!s.remember_playback_mode);
    }

    #[test]
    fn episode_open_mode_round_trips_and_falls_back() {
        let s = Settings::migrate(&serde_json::json!({
            "episodeOpenMode": "watch", "rememberPlaybackMode": true
        }));
        assert_eq!(s.episode_open_mode, "watch");
        assert!(s.remember_playback_mode);
        let s = Settings::migrate(&serde_json::json!({ "episodeOpenMode": "bogus" }));
        assert_eq!(s.episode_open_mode, "cinematic");
    }

    #[test]
    fn validation_clamps_and_falls_back() {
        let s = Settings::migrate(&serde_json::json!({
            "lang": "fr", "seekStep": 9999, "defaultVolume": 400,
            "playbackRate": 99.0, "subStyle": {"color": "red"}
        }));
        assert_eq!(s.lang, "en");
        assert_eq!(s.seek_step, 60);
        assert_eq!(s.default_volume, 100);
        assert_eq!(s.playback_rate, 3.0);
        assert_eq!(s.sub_style.color, "#F2EEEE");
    }
}
