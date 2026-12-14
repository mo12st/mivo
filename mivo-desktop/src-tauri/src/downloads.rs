//! Smart Downloads engine (Rust).
//!
//! Real downloads of direct streams only (the frontend resolves the
//! best direct candidate first; embed-only titles never reach here):
//!   * Progressive files (mp4/mkv/webm/…): streamed to disk in chunks
//!     with HTTP Range resume — pausing or quitting keeps the partial
//!     file and resuming continues from its exact length.
//!   * HLS (.m3u8): the master playlist's best variant (respecting the
//!     quality cap) is chosen, then every segment (+ AES-128 key /
//!     init segment when present) is downloaded into the title folder
//!     and a local index.m3u8 is written pointing at the local files,
//!     so hls.js plays it fully offline. Segments are written to
//!     `.part` first and renamed, so a resume only skips whole
//!     segments. DRM (SAMPLE-AES etc.) fails honestly.
//! State lives in `<app_data>/downloads-index.json`; media files live
//! in `<app_data>/downloads/<Title S1 E2 id>/` unless the user picks a
//! custom folder in Settings. Progress is emitted to the frontend as
//! `download-progress` events carrying the full record. Offline
//! playback goes through the existing mivo-stream scheme
//! (`?f=<id>&file=<name>`), which serves only files inside a
//! registered download folder, with Range support for seeking.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};

const MAX_PARALLEL: usize = 2;
const CTRL_RUN: u8 = 0;
const CTRL_PAUSE: u8 = 1;
const CTRL_CANCEL: u8 = 2;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadRecord {
    pub id: String,
    pub item_id: String,
    pub media_type: String,
    pub title: String,
    #[serde(default)]
    pub episode_label: Option<String>,
    #[serde(default)]
    pub season: Option<i64>,
    #[serde(default)]
    pub episode: Option<i64>,
    #[serde(default)]
    pub episode_name: Option<String>,
    #[serde(default)]
    pub poster_url: Option<String>,
    #[serde(default)]
    pub poster_file: Option<String>,
    #[serde(default)]
    pub quality: Option<String>,
    /// queued | downloading | paused | completed | failed | cancelled
    pub status: String,
    /// file | hls
    pub kind: String,
    pub source_url: String,
    #[serde(default)]
    pub referer: Option<String>,
    /// Absolute path of the playable file (video.mp4 / index.m3u8).
    pub file_path: String,
    /// Absolute path of this download's folder.
    pub dir_path: String,
    #[serde(default)]
    pub downloaded_bytes: u64,
    #[serde(default)]
    pub total_bytes: Option<u64>,
    #[serde(default)]
    pub speed_bps: u64,
    #[serde(default)]
    pub eta_secs: Option<u64>,
    #[serde(default)]
    pub segments_done: u64,
    #[serde(default)]
    pub segments_total: u64,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub created_at: u64,
    #[serde(default)]
    pub updated_at: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadRequest {
    pub item_id: String,
    pub media_type: String,
    pub title: String,
    pub episode_label: Option<String>,
    pub season: Option<i64>,
    pub episode: Option<i64>,
    pub episode_name: Option<String>,
    pub poster_url: Option<String>,
    pub quality: Option<String>,
    pub url: String,
    pub referer: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DownloadDir {
    pub path: String,
    pub custom: bool,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct IndexFile {
    #[serde(default)]
    dir: Option<String>,
    #[serde(default)]
    records: Vec<DownloadRecord>,
}

static APP_DATA: OnceLock<PathBuf> = OnceLock::new();
static INDEX: Mutex<Option<IndexFile>> = Mutex::new(None);
static CONTROLS: Mutex<Option<HashMap<String, Arc<AtomicU8>>>> = Mutex::new(None);
static ACTIVE: Mutex<usize> = Mutex::new(0);

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Called once from setup; also lazily from commands if setup missed.
pub fn init(app: &tauri::AppHandle) {
    if APP_DATA.get().is_some() {
        return;
    }
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = std::fs::create_dir_all(&dir);
        let _ = APP_DATA.set(dir);
    }
    load_index();
    // Anything mid-flight when the app last closed is resumable, not lost.
    let mut changed = false;
    {
        let mut guard = lock(&INDEX);
        if let Some(idx) = guard.as_mut() {
            for r in idx.records.iter_mut() {
                if r.status == "downloading" || r.status == "queued" {
                    r.status = "paused".to_string();
                    r.speed_bps = 0;
                    r.eta_secs = None;
                    changed = true;
                }
            }
        }
    }
    if changed {
        save_index();
    }
}

fn index_path() -> Option<PathBuf> {
    APP_DATA.get().map(|d| d.join("downloads-index.json"))
}

fn load_index() {
    let mut guard = lock(&INDEX);
    if guard.is_some() {
        return;
    }
    let parsed = index_path()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|t| serde_json::from_str::<IndexFile>(&t).ok())
        .unwrap_or_default();
    *guard = Some(parsed);
}

fn save_index() {
    let Some(path) = index_path() else { return };
    let text = {
        let guard = lock(&INDEX);
        match guard.as_ref() {
            Some(idx) => serde_json::to_string_pretty(idx).unwrap_or_default(),
            None => return,
        }
    };
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, text).is_ok() {
        let _ = std::fs::rename(&tmp, &path);
    }
}

fn downloads_root() -> PathBuf {
    load_index();
    let custom = {
        let guard = lock(&INDEX);
        guard.as_ref().and_then(|i| i.dir.clone())
    };
    match custom {
        Some(d) if !d.trim().is_empty() => PathBuf::from(d),
        _ => APP_DATA
            .get()
            .cloned()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("downloads"),
    }
}

fn get_record(id: &str) -> Option<DownloadRecord> {
    load_index();
    let guard = lock(&INDEX);
    guard
        .as_ref()
        .and_then(|i| i.records.iter().find(|r| r.id == id).cloned())
}

fn update_record<F: FnOnce(&mut DownloadRecord)>(id: &str, f: F) -> Option<DownloadRecord> {
    load_index();
    let rec = {
        let mut guard = lock(&INDEX);
        let idx = guard.as_mut()?;
        let r = idx.records.iter_mut().find(|r| r.id == id)?;
        f(r);
        r.updated_at = now_secs();
        r.clone()
    };
    save_index();
    Some(rec)
}

fn emit(app: &tauri::AppHandle, rec: &DownloadRecord) {
    let _ = app.emit("download-progress", rec.clone());
}

fn control_for(id: &str) -> Arc<AtomicU8> {
    let mut guard = lock(&CONTROLS);
    guard
        .get_or_insert_with(HashMap::new)
        .entry(id.to_string())
        .or_insert_with(|| Arc::new(AtomicU8::new(CTRL_RUN)))
        .clone()
}

fn set_control(id: &str, v: u8) {
    control_for(id).store(v, Ordering::SeqCst);
}

fn dir_size(dir: &Path) -> u64 {
    let mut total = 0u64;
    if let Ok(entries) = std::fs::read_dir(dir) {
        for e in entries.flatten() {
            if let Ok(m) = e.metadata() {
                if m.is_file() {
                    total += m.len();
                }
            }
        }
    }
    total
}

fn sanitize(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.') {
                c
            } else {
                ' '
            }
        })
        .collect();
    let cleaned = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let truncated: String = cleaned.chars().take(60).collect();
    let trimmed = truncated.trim().trim_end_matches('.').trim().to_string();
    if trimmed.is_empty() {
        "Download".to_string()
    } else {
        trimmed
    }
}

fn download_id(item_id: &str, season: Option<i64>, episode: Option<i64>) -> String {
    let mut h = Sha256::new();
    h.update(format!(
        "{}|{}|{}",
        item_id,
        season.unwrap_or(0),
        episode.unwrap_or(0)
    ));
    let digest = h.finalize();
    digest.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

fn is_hls_url(url: &str) -> bool {
    let path = url.split(['?', '#']).next().unwrap_or(url);
    path.to_lowercase().ends_with(".m3u8")
}

fn file_ext(url: &str) -> String {
    let path = url.split(['?', '#']).next().unwrap_or(url);
    let ext = path
        .rsplit('/')
        .next()
        .and_then(|f| f.rsplit_once('.').map(|(_, e)| e.to_lowercase()))
        .unwrap_or_default();
    match ext.as_str() {
        "mp4" | "mkv" | "webm" | "mov" | "m4v" | "ts" | "avi" => ext,
        _ => "mp4".to_string(),
    }
}

fn download_client() -> Result<reqwest::Client, String> {
    // No total timeout: a movie download legitimately runs for a long
    // time. Connect timeout only; stalls surface as chunk errors.
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .pool_max_idle_per_host(8)
        .tcp_keepalive(Duration::from_secs(30))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36")
        .build()
        .map_err(|e| e.to_string())
}

fn request(
    client: &reqwest::Client,
    url: &str,
    referer: Option<&str>,
) -> reqwest::RequestBuilder {
    let mut req = client
        .get(url)
        .header("Accept", "*/*")
        .header("Accept-Language", "ar,en;q=0.8");
    if let Some(r) = referer.filter(|r| !r.is_empty()) {
        req = req.header("Referer", r);
        let scheme = if r.starts_with("http://") { "http" } else { "https" };
        req = req.header("Origin", format!("{scheme}://{}", crate::host_of(r)));
    }
    req
}

/// Progress reporter: throttled record updates + events with a
/// windowed speed estimate.
struct Progress {
    app: tauri::AppHandle,
    id: String,
    last_emit: Instant,
    last_bytes: u64,
    speed: f64,
}

impl Progress {
    fn new(app: tauri::AppHandle, id: String, start_bytes: u64) -> Self {
        Self {
            app,
            id,
            last_emit: Instant::now(),
            last_bytes: start_bytes,
            speed: 0.0,
        }
    }

    fn report(
        &mut self,
        downloaded: u64,
        total: Option<u64>,
        segments_done: u64,
        segments_total: u64,
        force: bool,
    ) {
        let dt = self.last_emit.elapsed().as_secs_f64();
        if !force && dt < 0.5 {
            return;
        }
        if dt > 0.05 && downloaded >= self.last_bytes {
            let inst = (downloaded - self.last_bytes) as f64 / dt;
            self.speed = if self.speed <= 0.0 {
                inst
            } else {
                self.speed * 0.6 + inst * 0.4
            };
        }
        self.last_emit = Instant::now();
        self.last_bytes = downloaded;
        let speed = self.speed;
        let eta = match total {
            Some(t) if t > downloaded && speed > 1024.0 => {
                Some(((t - downloaded) as f64 / speed) as u64)
            }
            _ => None,
        };
        if let Some(rec) = update_record(&self.id, |r| {
            r.downloaded_bytes = downloaded;
            if total.is_some() {
                r.total_bytes = total;
            }
            r.speed_bps = speed as u64;
            r.eta_secs = eta;
            r.segments_done = segments_done;
            r.segments_total = segments_total;
        }) {
            emit(&self.app, &rec);
        }
    }
}

enum Outcome {
    Completed,
    Paused,
    Cancelled,
    Failed(String),
}

async fn fetch_poster(rec: &DownloadRecord) {
    let Some(url) = rec.poster_url.clone() else { return };
    let dest = Path::new(&rec.dir_path).join("poster.jpg");
    if dest.exists() {
        return;
    }
    let Ok(client) = download_client() else { return };
    if let Ok(resp) = request(&client, &url, None).send().await {
        if resp.status().is_success() {
            if let Ok(bytes) = resp.bytes().await {
                if !bytes.is_empty() && bytes.len() < 8 * 1024 * 1024 {
                    if std::fs::write(&dest, &bytes).is_ok() {
                        update_record(&rec.id, |r| {
                            r.poster_file = Some("poster.jpg".to_string());
                        });
                    }
                }
            }
        }
    }
}

async fn run_file(app: &tauri::AppHandle, rec: &DownloadRecord, ctrl: &AtomicU8) -> Outcome {
    let dest = PathBuf::from(&rec.file_path);
    if let Some(parent) = dest.parent() {
        if let Err(e) = std::fs::create_dir_all(parent) {
            return Outcome::Failed(format!("Could not create download folder: {e}"));
        }
    }
    let mut have = std::fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
    let client = match download_client() {
        Ok(c) => c,
        Err(e) => return Outcome::Failed(e),
    };
    let mut req = request(&client, &rec.source_url, rec.referer.as_deref());
    if have > 0 {
        req = req.header("Range", format!("bytes={have}-"));
    }
    let mut resp = match req.send().await {
        Ok(r) => r,
        Err(e) => return Outcome::Failed(format!("Connection failed: {e}")),
    };
    let status = resp.status().as_u16();
    if status == 416 && have > 0 {
        // Range beyond EOF: the partial file is already complete.
        return Outcome::Completed;
    }
    if status != 200 && status != 206 {
        return Outcome::Failed(format!("Server responded with {status}"));
    }
    let ctype = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    if ctype.contains("text/html") {
        return Outcome::Failed(
            "This source returned a web page, not a video file".to_string(),
        );
    }
    // 200 to a Range request means the server ignored it: restart.
    let append = status == 206 && have > 0;
    if !append {
        have = 0;
    }
    let total = resp
        .headers()
        .get("content-range")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.rsplit('/').next().and_then(|t| t.parse::<u64>().ok()))
        .or_else(|| resp.content_length().map(|n| n + have));
    let mut file = match std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(append)
        .truncate(!append)
        .open(&dest)
    {
        Ok(f) => f,
        Err(e) => return Outcome::Failed(format!("Could not write file: {e}")),
    };
    let mut downloaded = have;
    let mut prog = Progress::new(app.clone(), rec.id.clone(), downloaded);
    prog.report(downloaded, total, 0, 0, true);
    loop {
        match ctrl.load(Ordering::SeqCst) {
            CTRL_PAUSE => {
                let _ = file.flush();
                prog.report(downloaded, total, 0, 0, true);
                return Outcome::Paused;
            }
            CTRL_CANCEL => {
                drop(file);
                let _ = std::fs::remove_file(&dest);
                return Outcome::Cancelled;
            }
            _ => {}
        }
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                if let Err(e) = file.write_all(&chunk) {
                    return Outcome::Failed(format!("Could not write file: {e}"));
                }
                downloaded += chunk.len() as u64;
                prog.report(downloaded, total, 0, 0, false);
            }
            Ok(None) => break,
            Err(e) => {
                let _ = file.flush();
                prog.report(downloaded, total, 0, 0, true);
                return Outcome::Failed(format!(
                    "Connection interrupted ({e}). Resume to continue."
                ));
            }
        }
    }
    let _ = file.flush();
    drop(file);
    if downloaded == 0 {
        return Outcome::Failed("The server sent an empty file".to_string());
    }
    if let Some(t) = total {
        if downloaded < t {
            return Outcome::Failed(
                "Download ended early. Resume to continue.".to_string(),
            );
        }
    }
    prog.report(downloaded, Some(downloaded), 0, 0, true);
    Outcome::Completed
}

// ---------- HLS ----------

fn attr_value(line: &str, key: &str) -> Option<String> {
    // KEY="value" or KEY=value (up to comma)
    let needle = format!("{key}=");
    let i = line.find(&needle)? + needle.len();
    let rest = &line[i..];
    if let Some(stripped) = rest.strip_prefix('"') {
        stripped.split('"').next().map(|s| s.to_string())
    } else {
        rest.split(',').next().map(|s| s.trim().to_string())
    }
}

/// Pick the variant playlist URL from a master playlist: highest
/// resolution at or under the quality cap, else the highest overall.
fn pick_variant(text: &str, base: &str, quality: Option<&str>) -> Option<String> {
    let cap: u32 = quality
        .and_then(|q| q.trim_end_matches('p').parse::<u32>().ok())
        .unwrap_or(2160);
    let mut variants: Vec<(u32, u64, String)> = Vec::new();
    let mut pending: Option<(u32, u64)> = None;
    for line in text.lines() {
        let t = line.trim();
        if t.starts_with("#EXT-X-STREAM-INF") {
            let height = attr_value(t, "RESOLUTION")
                .and_then(|r| r.split('x').nth(1).and_then(|h| h.parse::<u32>().ok()))
                .unwrap_or(0);
            let bandwidth = attr_value(t, "BANDWIDTH")
                .and_then(|b| b.parse::<u64>().ok())
                .unwrap_or(0);
            pending = Some((height, bandwidth));
        } else if !t.is_empty() && !t.starts_with('#') {
            if let Some((h, bw)) = pending.take() {
                if let Some(abs) = crate::absolutize(base, t) {
                    variants.push((h, bw, abs));
                }
            }
        }
    }
    if variants.is_empty() {
        return None;
    }
    variants.sort_by_key(|(h, bw, _)| (*h, *bw));
    let under: Vec<_> = variants.iter().filter(|(h, _, _)| *h == 0 || *h <= cap).collect();
    let chosen = under.last().copied().or_else(|| variants.last());
    chosen.map(|(_, _, u)| u.clone())
}

struct HlsPlan {
    /// Rewritten local playlist text.
    local_playlist: String,
    /// (remote url, local file name) in download order.
    parts: Vec<(String, String)>,
    segment_count: u64,
}

fn plan_hls(text: &str, base: &str) -> Result<HlsPlan, String> {
    let mut out = String::new();
    let mut parts: Vec<(String, String)> = Vec::new();
    let mut seg_idx = 0u64;
    let mut key_idx = 0u64;
    let mut map_idx = 0u64;
    let mut seen_parts: HashMap<String, String> = HashMap::new();
    let mut local_name = |parts: &mut Vec<(String, String)>,
                          seen: &mut HashMap<String, String>,
                          remote: &str,
                          name: String|
     -> String {
        if let Some(existing) = seen.get(remote) {
            return existing.clone();
        }
        seen.insert(remote.to_string(), name.clone());
        parts.push((remote.to_string(), name.clone()));
        name
    };
    for line in text.lines() {
        let t = line.trim();
        if t.is_empty() {
            continue;
        }
        if let Some(rest) = t.strip_prefix('#') {
            if rest.starts_with("EXT-X-KEY") {
                let method = attr_value(t, "METHOD").unwrap_or_default();
                if method != "NONE" && method != "AES-128" {
                    return Err(format!(
                        "This stream is DRM-protected ({method}) and cannot be downloaded"
                    ));
                }
                if let Some(uri) = attr_value(t, "URI") {
                    let abs = crate::absolutize(base, &uri)
                        .ok_or_else(|| "Invalid key URI in playlist".to_string())?;
                    let name = format!("key-{key_idx}.key");
                    key_idx += 1;
                    let local = local_name(&mut parts, &mut seen_parts, &abs, name);
                    out.push_str(&t.replace(&format!("URI=\"{uri}\""), &format!("URI=\"{local}\"")));
                    out.push('\n');
                    continue;
                }
            }
            if rest.starts_with("EXT-X-MAP") {
                if let Some(uri) = attr_value(t, "URI") {
                    let abs = crate::absolutize(base, &uri)
                        .ok_or_else(|| "Invalid init segment URI in playlist".to_string())?;
                    let ext = file_ext(&abs);
                    let name = format!("init-{map_idx}.{ext}");
                    map_idx += 1;
                    let local = local_name(&mut parts, &mut seen_parts, &abs, name);
                    out.push_str(&t.replace(&format!("URI=\"{uri}\""), &format!("URI=\"{local}\"")));
                    out.push('\n');
                    continue;
                }
            }
            out.push_str(t);
            out.push('\n');
            continue;
        }
        // Segment URI line.
        let abs = crate::absolutize(base, t)
            .ok_or_else(|| "Invalid segment URI in playlist".to_string())?;
        let ext = {
            let e = file_ext(&abs);
            if e == "mp4" && !abs.to_lowercase().contains(".mp4") {
                "ts".to_string()
            } else {
                e
            }
        };
        let name = format!("seg-{seg_idx:05}.{ext}");
        seg_idx += 1;
        let local = local_name(&mut parts, &mut seen_parts, &abs, name);
        out.push_str(&local);
        out.push('\n');
    }
    if seg_idx == 0 {
        return Err("Playlist contained no segments".to_string());
    }
    if !out.contains("#EXT-X-ENDLIST") {
        out.push_str("#EXT-X-ENDLIST\n");
    }
    Ok(HlsPlan {
        local_playlist: out,
        parts,
        segment_count: seg_idx,
    })
}

async fn fetch_text(
    client: &reqwest::Client,
    url: &str,
    referer: Option<&str>,
) -> Result<(String, String), String> {
    let resp = request(client, url, referer)
        .send()
        .await
        .map_err(|e| format!("Connection failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Server responded with {}", resp.status().as_u16()));
    }
    let final_url = resp.url().to_string();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("Could not read playlist: {e}"))?;
    Ok((text, final_url))
}

async fn run_hls(app: &tauri::AppHandle, rec: &DownloadRecord, ctrl: &AtomicU8) -> Outcome {
    let dir = PathBuf::from(&rec.dir_path);
    if let Err(e) = std::fs::create_dir_all(&dir) {
        return Outcome::Failed(format!("Could not create download folder: {e}"));
    }
    let client = match download_client() {
        Ok(c) => c,
        Err(e) => return Outcome::Failed(e),
    };
    let referer = rec.referer.as_deref();
    let (mut text, mut base) = match fetch_text(&client, &rec.source_url, referer).await {
        Ok(x) => x,
        Err(e) => return Outcome::Failed(e),
    };
    if !text.contains("#EXTM3U") {
        return Outcome::Failed("This source did not return an HLS playlist".to_string());
    }
    if text.contains("#EXT-X-STREAM-INF") {
        let Some(variant) = pick_variant(&text, &base, rec.quality.as_deref()) else {
            return Outcome::Failed("No playable variant in playlist".to_string());
        };
        match fetch_text(&client, &variant, referer).await {
            Ok((t, b)) => {
                text = t;
                base = b;
            }
            Err(e) => return Outcome::Failed(e),
        }
    }
    let plan = match plan_hls(&text, &base) {
        Ok(p) => p,
        Err(e) => return Outcome::Failed(e),
    };
    // Local playlist up front: partial downloads stay inspectable and
    // a resume rewrites the same file.
    let playlist_path = dir.join("index.m3u8");
    if let Err(e) = std::fs::write(&playlist_path, &plan.local_playlist) {
        return Outcome::Failed(format!("Could not write playlist: {e}"));
    }
    let total_parts = plan.parts.len() as u64;
    let mut downloaded: u64 = 0;
    let mut done: u64 = 0;
    for (_, name) in &plan.parts {
        let p = dir.join(name);
        if let Ok(m) = std::fs::metadata(&p) {
            if m.len() > 0 {
                downloaded += m.len();
                done += 1;
            }
        }
    }
    let mut prog = Progress::new(app.clone(), rec.id.clone(), downloaded);
    let estimate = |downloaded: u64, done: u64| -> Option<u64> {
        if done >= 3 && total_parts > 0 {
            Some(downloaded / done.max(1) * total_parts)
        } else {
            None
        }
    };
    prog.report(downloaded, estimate(downloaded, done), done, plan.segment_count, true);
    for (remote, name) in &plan.parts {
        match ctrl.load(Ordering::SeqCst) {
            CTRL_PAUSE => {
                prog.report(downloaded, estimate(downloaded, done), done, plan.segment_count, true);
                return Outcome::Paused;
            }
            CTRL_CANCEL => {
                clear_download_files(&dir);
                return Outcome::Cancelled;
            }
            _ => {}
        }
        let dest = dir.join(name);
        if std::fs::metadata(&dest).map(|m| m.len()).unwrap_or(0) > 0 {
            continue; // whole segment from an earlier run
        }
        let part = dir.join(format!("{name}.part"));
        let _ = std::fs::remove_file(&part);
        let mut resp = match request(&client, remote, referer).send().await {
            Ok(r) => r,
            Err(e) => {
                return Outcome::Failed(format!(
                    "Connection interrupted ({e}). Resume to continue."
                ))
            }
        };
        if !resp.status().is_success() {
            return Outcome::Failed(format!(
                "Segment request failed with {}. Resume to retry.",
                resp.status().as_u16()
            ));
        }
        let mut file = match std::fs::File::create(&part) {
            Ok(f) => f,
            Err(e) => return Outcome::Failed(format!("Could not write segment: {e}")),
        };
        let mut seg_bytes: u64 = 0;
        loop {
            // Pause/cancel mid-segment: drop the partial segment;
            // whole segments already on disk are kept for resume.
            match ctrl.load(Ordering::SeqCst) {
                CTRL_PAUSE => {
                    drop(file);
                    let _ = std::fs::remove_file(&part);
                    prog.report(downloaded, estimate(downloaded, done), done, plan.segment_count, true);
                    return Outcome::Paused;
                }
                CTRL_CANCEL => {
                    drop(file);
                    clear_download_files(&dir);
                    return Outcome::Cancelled;
                }
                _ => {}
            }
            match resp.chunk().await {
                Ok(Some(chunk)) => {
                    if let Err(e) = file.write_all(&chunk) {
                        return Outcome::Failed(format!("Could not write segment: {e}"));
                    }
                    seg_bytes += chunk.len() as u64;
                    prog.report(
                        downloaded + seg_bytes,
                        estimate(downloaded, done),
                        done,
                        plan.segment_count,
                        false,
                    );
                }
                Ok(None) => break,
                Err(e) => {
                    drop(file);
                    let _ = std::fs::remove_file(&part);
                    return Outcome::Failed(format!(
                        "Connection interrupted ({e}). Resume to continue."
                    ));
                }
            }
        }
        drop(file);
        if seg_bytes == 0 {
            let _ = std::fs::remove_file(&part);
            return Outcome::Failed("A segment arrived empty. Resume to retry.".to_string());
        }
        if let Err(e) = std::fs::rename(&part, &dest) {
            return Outcome::Failed(format!("Could not save segment: {e}"));
        }
        downloaded += seg_bytes;
        done += 1;
        prog.report(downloaded, estimate(downloaded, done), done, plan.segment_count, false);
    }
    prog.report(downloaded, Some(downloaded), plan.segment_count, plan.segment_count, true);
    Outcome::Completed
}

fn clear_download_files(dir: &Path) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name != "poster.jpg" {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
}

async fn run_download(app: tauri::AppHandle, id: String) {
    let ctrl = control_for(&id);
    // Queue: at most MAX_PARALLEL transfers at once.
    loop {
        match ctrl.load(Ordering::SeqCst) {
            CTRL_PAUSE => {
                finish(&app, &id, Outcome::Paused);
                return;
            }
            CTRL_CANCEL => {
                finish(&app, &id, Outcome::Cancelled);
                return;
            }
            _ => {}
        }
        {
            let mut active = lock(&ACTIVE);
            if *active < MAX_PARALLEL {
                *active += 1;
                break;
            }
        }
        tokio::time::sleep(Duration::from_millis(400)).await;
    }
    let Some(rec) = get_record(&id) else {
        release_slot();
        return;
    };
    if let Some(r) = update_record(&id, |r| {
        r.status = "downloading".to_string();
        r.error = None;
    }) {
        emit(&app, &r);
    }
    fetch_poster(&rec).await;
    let outcome = if rec.kind == "hls" {
        run_hls(&app, &rec, &ctrl).await
    } else {
        run_file(&app, &rec, &ctrl).await
    };
    release_slot();
    finish(&app, &id, outcome);
}

fn release_slot() {
    let mut active = lock(&ACTIVE);
    *active = active.saturating_sub(1);
}

fn finish(app: &tauri::AppHandle, id: &str, outcome: Outcome) {
    let rec = update_record(id, |r| {
        r.speed_bps = 0;
        r.eta_secs = None;
        match &outcome {
            Outcome::Completed => {
                r.status = "completed".to_string();
                r.error = None;
                let size = dir_size(Path::new(&r.dir_path));
                if size > 0 {
                    r.downloaded_bytes = size;
                    r.total_bytes = Some(size);
                }
            }
            Outcome::Paused => r.status = "paused".to_string(),
            Outcome::Cancelled => {
                r.status = "cancelled".to_string();
                r.downloaded_bytes = 0;
                r.total_bytes = None;
                r.segments_done = 0;
            }
            Outcome::Failed(e) => {
                r.status = "failed".to_string();
                r.error = Some(e.clone());
            }
        }
    });
    if let Some(rec) = rec {
        emit(app, &rec);
    }
}

fn spawn(app: &tauri::AppHandle, id: String) {
    set_control(&id, CTRL_RUN);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        run_download(app, id).await;
    });
}

// ---------- commands ----------

#[tauri::command]
pub fn download_start(
    app: tauri::AppHandle,
    request: DownloadRequest,
) -> Result<DownloadRecord, String> {
    init(&app);
    let url = request.url.trim().to_string();
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Only direct http(s) streams can be downloaded".to_string());
    }
    if url.contains("mivo-stream.localhost") {
        return Err("Internal proxy URLs cannot be downloaded".to_string());
    }
    let id = download_id(&request.item_id, request.season, request.episode);
    if let Some(existing) = get_record(&id) {
        match existing.status.as_str() {
            "completed" | "downloading" | "queued" | "paused" => return Ok(existing),
            _ => {
                // Failed/cancelled: retry with the fresh source URL.
                let rec = update_record(&id, |r| {
                    r.source_url = url.clone();
                    r.referer = request.referer.clone();
                    r.quality = request.quality.clone();
                    r.kind = if is_hls_url(&url) { "hls" } else { "file" }.to_string();
                    r.file_path = Path::new(&r.dir_path)
                        .join(if r.kind == "hls" {
                            "index.m3u8".to_string()
                        } else {
                            format!("video.{}", file_ext(&url))
                        })
                        .to_string_lossy()
                        .to_string();
                    r.status = "queued".to_string();
                    r.error = None;
                })
                .ok_or("Download not found")?;
                spawn(&app, id);
                return Ok(rec);
            }
        }
    }
    let kind = if is_hls_url(&url) { "hls" } else { "file" }.to_string();
    let folder = {
        let mut name = sanitize(&request.title);
        if let Some(label) = &request.episode_label {
            name = format!("{name} {}", sanitize(label));
        }
        format!("{name} [{}]", &id[..8])
    };
    let dir = downloads_root().join(folder);
    std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create download folder: {e}"))?;
    let file_path = dir.join(if kind == "hls" {
        "index.m3u8".to_string()
    } else {
        format!("video.{}", file_ext(&url))
    });
    let rec = DownloadRecord {
        id: id.clone(),
        item_id: request.item_id,
        media_type: request.media_type,
        title: request.title,
        episode_label: request.episode_label,
        season: request.season,
        episode: request.episode,
        episode_name: request.episode_name,
        poster_url: request.poster_url,
        poster_file: None,
        quality: request.quality,
        status: "queued".to_string(),
        kind,
        source_url: url,
        referer: request.referer,
        file_path: file_path.to_string_lossy().to_string(),
        dir_path: dir.to_string_lossy().to_string(),
        downloaded_bytes: 0,
        total_bytes: None,
        speed_bps: 0,
        eta_secs: None,
        segments_done: 0,
        segments_total: 0,
        error: None,
        created_at: now_secs(),
        updated_at: now_secs(),
    };
    {
        load_index();
        let mut guard = lock(&INDEX);
        if let Some(idx) = guard.as_mut() {
            idx.records.retain(|r| r.id != id);
            idx.records.insert(0, rec.clone());
        }
    }
    save_index();
    emit(&app, &rec);
    spawn(&app, id);
    Ok(rec)
}

#[tauri::command]
pub fn download_list(app: tauri::AppHandle) -> Vec<DownloadRecord> {
    init(&app);
    load_index();
    let mut records = {
        let guard = lock(&INDEX);
        guard
            .as_ref()
            .map(|i| i.records.clone())
            .unwrap_or_default()
    };
    // Report the real on-disk size, not a stale counter.
    for r in records.iter_mut() {
        if r.status == "completed" || r.status == "paused" || r.status == "failed" {
            let size = dir_size(Path::new(&r.dir_path));
            if size > 0 {
                r.downloaded_bytes = size;
                if r.status == "completed" {
                    r.total_bytes = Some(size);
                }
            }
        }
    }
    records
}

#[tauri::command]
pub fn download_pause(app: tauri::AppHandle, id: String) -> Result<DownloadRecord, String> {
    init(&app);
    let rec = get_record(&id).ok_or("Download not found")?;
    if rec.status == "downloading" || rec.status == "queued" {
        set_control(&id, CTRL_PAUSE);
    }
    Ok(rec)
}

#[tauri::command]
pub fn download_resume(app: tauri::AppHandle, id: String) -> Result<DownloadRecord, String> {
    init(&app);
    let rec = get_record(&id).ok_or("Download not found")?;
    if rec.status == "completed" || rec.status == "downloading" || rec.status == "queued" {
        return Ok(rec);
    }
    let rec = update_record(&id, |r| {
        r.status = "queued".to_string();
        r.error = None;
    })
    .ok_or("Download not found")?;
    spawn(&app, id);
    Ok(rec)
}

#[tauri::command]
pub fn download_cancel(app: tauri::AppHandle, id: String) -> Result<DownloadRecord, String> {
    init(&app);
    let rec = get_record(&id).ok_or("Download not found")?;
    if rec.status == "downloading" || rec.status == "queued" {
        // The task observes the flag, removes partial files, and
        // transitions the record to cancelled.
        set_control(&id, CTRL_CANCEL);
        Ok(rec)
    } else {
        clear_download_files(Path::new(&rec.dir_path));
        let rec = update_record(&id, |r| {
            r.status = "cancelled".to_string();
            r.downloaded_bytes = 0;
            r.total_bytes = None;
            r.segments_done = 0;
            r.speed_bps = 0;
            r.eta_secs = None;
        })
        .ok_or("Download not found")?;
        emit(&app, &rec);
        Ok(rec)
    }
}

#[tauri::command]
pub async fn download_delete(app: tauri::AppHandle, id: String) -> Result<(), String> {
    init(&app);
    let rec = get_record(&id).ok_or("Download not found")?;
    if rec.status == "downloading" || rec.status == "queued" {
        set_control(&id, CTRL_CANCEL);
        // Wait (bounded) for the task to stop writing before deleting.
        for _ in 0..50 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            match get_record(&id) {
                Some(r) if r.status == "downloading" || r.status == "queued" => continue,
                _ => break,
            }
        }
    }
    let dir = PathBuf::from(&rec.dir_path);
    // Only ever delete inside a downloads root we manage.
    let root = downloads_root();
    let safe = dir
        .canonicalize()
        .ok()
        .zip(root.canonicalize().ok())
        .map(|(d, r)| d.starts_with(&r) && d != r)
        .unwrap_or(false);
    if safe {
        let _ = std::fs::remove_dir_all(&dir);
    } else if dir.exists() {
        // Custom folder changed since download: remove just our files.
        clear_download_files(&dir);
        let _ = std::fs::remove_file(dir.join("poster.jpg"));
        let _ = std::fs::remove_dir(&dir);
    }
    {
        load_index();
        let mut guard = lock(&INDEX);
        if let Some(idx) = guard.as_mut() {
            idx.records.retain(|r| r.id != id);
        }
    }
    save_index();
    Ok(())
}

#[tauri::command]
pub fn download_get_dir(app: tauri::AppHandle) -> DownloadDir {
    init(&app);
    load_index();
    let custom = {
        let guard = lock(&INDEX);
        guard
            .as_ref()
            .and_then(|i| i.dir.clone())
            .filter(|d| !d.trim().is_empty())
    };
    DownloadDir {
        path: downloads_root().to_string_lossy().to_string(),
        custom: custom.is_some(),
    }
}

#[tauri::command]
pub fn download_set_dir(
    app: tauri::AppHandle,
    dir: Option<String>,
) -> Result<DownloadDir, String> {
    init(&app);
    let cleaned = dir.map(|d| d.trim().to_string()).filter(|d| !d.is_empty());
    if let Some(d) = &cleaned {
        let path = Path::new(d);
        if !path.is_absolute() {
            return Err("Download folder must be an absolute path".to_string());
        }
        std::fs::create_dir_all(path)
            .map_err(|e| format!("Could not create that folder: {e}"))?;
    }
    {
        load_index();
        let mut guard = lock(&INDEX);
        if let Some(idx) = guard.as_mut() {
            idx.dir = cleaned;
        }
    }
    save_index();
    Ok(download_get_dir(app))
}

// ---------- offline playback through mivo-stream ----------

fn content_type_for(name: &str) -> &'static str {
    let lower = name.to_lowercase();
    if lower.ends_with(".m3u8") {
        "application/vnd.apple.mpegurl"
    } else if lower.ends_with(".ts") {
        "video/mp2t"
    } else if lower.ends_with(".mp4") || lower.ends_with(".m4v") {
        "video/mp4"
    } else if lower.ends_with(".m4s") {
        "video/iso.segment"
    } else if lower.ends_with(".webm") {
        "video/webm"
    } else if lower.ends_with(".mkv") {
        "video/x-matroska"
    } else if lower.ends_with(".mov") {
        "video/quicktime"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".png") {
        "image/png"
    } else {
        "application/octet-stream"
    }
}

/// Serve one file from a registered download folder.
/// URL form: http://mivo-stream.localhost/?f=<id>&file=<name>
/// Playlists are rewritten so segment/key/init URIs keep the f/file
/// query (relative resolution would otherwise lose it).
pub fn serve_local(
    id: &str,
    file: &str,
    range: Option<String>,
) -> (u16, Vec<(String, String)>, Vec<u8>) {
    let fail = |status: u16, msg: &str| {
        (
            status,
            vec![("Content-Type".to_string(), "text/plain".to_string())],
            msg.as_bytes().to_vec(),
        )
    };
    let Some(rec) = get_record(id) else {
        return fail(404, "download not found");
    };
    // Plain file names only: no separators, no traversal.
    let rel = Path::new(file);
    if file.is_empty()
        || rel.components().count() != 1
        || !matches!(rel.components().next(), Some(Component::Normal(_)))
    {
        return fail(400, "bad file name");
    }
    let dir = PathBuf::from(&rec.dir_path);
    let (Ok(dir_canon), Ok(file_canon)) = (dir.canonicalize(), dir.join(file).canonicalize())
    else {
        return fail(404, "file not found");
    };
    if !file_canon.starts_with(&dir_canon) || !file_canon.is_file() {
        return fail(404, "file not found");
    }
    let total = std::fs::metadata(&file_canon).map(|m| m.len()).unwrap_or(0);
    let mut headers = vec![
        ("Access-Control-Allow-Origin".to_string(), "*".to_string()),
        ("Accept-Ranges".to_string(), "bytes".to_string()),
        (
            "Content-Type".to_string(),
            content_type_for(file).to_string(),
        ),
        ("Cache-Control".to_string(), "private, max-age=3600".to_string()),
    ];
    if file.to_lowercase().ends_with(".m3u8") {
        let Ok(text) = std::fs::read_to_string(&file_canon) else {
            return fail(500, "could not read playlist");
        };
        let mut out = String::with_capacity(text.len() + 512);
        for line in text.lines() {
            let t = line.trim();
            if t.is_empty() {
                out.push('\n');
            } else if t.starts_with('#') {
                // URI="seg.ts" -> URI="?f=id&file=seg.ts"
                let mut rebuilt = t.to_string();
                if let Some(uri) = attr_value(t, "URI") {
                    if !uri.contains("://") && !uri.starts_with('?') {
                        rebuilt = t.replace(
                            &format!("URI=\"{uri}\""),
                            &format!("URI=\"?f={id}&file={uri}\""),
                        );
                    }
                }
                out.push_str(&rebuilt);
                out.push('\n');
            } else if t.contains("://") || t.starts_with('?') {
                out.push_str(t);
                out.push('\n');
            } else {
                out.push_str(&format!("?f={id}&file={t}\n"));
            }
        }
        let body = out.into_bytes();
        headers.push(("Content-Length".to_string(), body.len().to_string()));
        return (200, headers, body);
    }
    // Range slice read: never load a whole movie into memory.
    let (start, end, status) = match range
        .as_deref()
        .and_then(|r| crate::parse_range(r, total as usize))
    {
        Some((s, e)) => (s as u64, e as u64, 206u16),
        None => {
            if total > 64 * 1024 * 1024 {
                // No Range header on a big file: hand back the first
                // chunk as a proper 206 so the player switches to
                // ranged requests instead of buffering gigabytes.
                (0, 64 * 1024 * 1024 - 1, 206u16)
            } else {
                (0, total.saturating_sub(1), 200u16)
            }
        }
    };
    if total == 0 {
        headers.push(("Content-Length".to_string(), "0".to_string()));
        return (200, headers, Vec::new());
    }
    let len = (end - start + 1) as usize;
    let mut buf = vec![0u8; len];
    let read_ok = std::fs::File::open(&file_canon)
        .and_then(|mut f| {
            f.seek(SeekFrom::Start(start))?;
            f.read_exact(&mut buf)
        })
        .is_ok();
    if !read_ok {
        return fail(500, "could not read file");
    }
    if status == 206 {
        headers.push((
            "Content-Range".to_string(),
            format!("bytes {start}-{end}/{total}"),
        ));
    }
    headers.push(("Content-Length".to_string(), len.to_string()));
    (status, headers, buf)
}
