//! Smart Downloads engine (Rust).
//!
//! Real downloads of direct streams only (the frontend resolves a
//! ranked list of direct candidates; embed-only titles never reach
//! here). Download servers are treated like playback servers: each
//! source is probed before committing, transient failures retry
//! with resume, and a dead/expired source falls back to the next
//! server instead of failing the whole download:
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
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};

const MAX_PARALLEL: usize = 2;
const CTRL_RUN: u8 = 0;
const CTRL_PAUSE: u8 = 1;
const CTRL_CANCEL: u8 = 2;
/// Sentinel error from fetch_text/probe when pause/cancel landed
/// mid-wait; callers map it through the control flag, never show it.
const CTRL_STOPPED: &str = "__mivo_ctrl_stopped__";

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
    /// Explicit adult classification at download time. Old records
    /// default to false because they carry no classification; the
    /// frontend also checks the known catalog item before showing
    /// or playing a download under the content filter.
    #[serde(default)]
    pub adult: bool,
    #[serde(default)]
    pub quality: Option<String>,
    /// queued | downloading | paused | completed | failed | cancelled
    pub status: String,
    /// file | hls
    pub kind: String,
    pub source_url: String,
    #[serde(default)]
    pub referer: Option<String>,
    /// Allowlisted per-stream headers (v1.8.16); sanitized in Rust.
    #[serde(default)]
    pub headers: std::collections::BTreeMap<String, String>,
    /// Opaque provider-session id. Process-local: never written
    /// to the downloads index, so a restart re-hunts instead of
    /// resurrecting a credential-bearing session from disk.
    #[serde(default, skip_serializing)]
    pub session_id: Option<String>,
    /// Display name of the server actually in use (reputation only).
    #[serde(default)]
    pub source: Option<String>,
    /// Ranked fallback servers for this download.
    #[serde(default)]
    pub sources: Vec<DownloadSource>,
    /// Absolute path of the playable file (video.mp4 / index.m3u8).
    pub file_path: String,
    /// Absolute path of this download's folder.
    pub dir_path: String,
    #[serde(default)]
    pub downloaded_bytes: u64,
    #[serde(default)]
    pub total_bytes: Option<u64>,
    /// Validators captured on the first byte of a fresh download. They are
    /// what makes a resume safe: if the file behind the URL changed, the
    /// partial is discarded instead of appended to.
    #[serde(default)]
    pub etag: Option<String>,
    #[serde(default)]
    pub last_modified: Option<String>,
    /// The listing's declared size, kept for the completion verdict.
    #[serde(default)]
    pub declared_bytes: Option<u64>,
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

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadSource {
    pub url: String,
    #[serde(default)]
    pub referer: Option<String>,
    #[serde(default)]
    pub headers: std::collections::BTreeMap<String, String>,
    #[serde(default, skip_serializing)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub quality: Option<String>,
    #[serde(default)]
    pub source: Option<String>,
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
    #[serde(default)]
    pub adult: bool,
    pub quality: Option<String>,
    pub url: String,
    pub referer: Option<String>,
    #[serde(default)]
    pub headers: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    pub session_id: Option<String>,
    /// Ranked fallback servers (best first); `url` mirrors sources[0]
    /// for older frontends. Empty means single-source.
    #[serde(default)]
    pub sources: Vec<DownloadSource>,
    /// Explicit re-download (quality dialog): replace a completed
    /// download instead of returning it unchanged.
    #[serde(default)]
    pub force: bool,
    /// The size the listing showed the person before they pressed download.
    /// Optional: older frontends and HLS sources carry none.
    #[serde(default)]
    pub size_bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DownloadDir {
    pub path: String,
    pub custom: bool,
    /// Free bytes on the downloads volume (v1.8.23: the Downloads
    /// page shows disk headroom instead of failing mid-download).
    pub free_bytes: Option<u64>,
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

/// One live worker task per download id. The JoinHandle is the
/// lifecycle authority: deletion/cancellation await the actual task
/// instead of polling status for a fixed window and hoping the
/// worker stopped writing (the old 5s wait could delete a folder
/// under a still-running worker, which then recreated files).
struct WorkerState {
    gen: u64,
    done: AtomicBool,
    /// A resume/start arrived while the previous run was finishing
    /// (e.g. pause -> resume quickly): rerun once instead of
    /// spawning a second competing worker for the same folder.
    restart: AtomicBool,
}
struct WorkerEntry {
    state: Arc<WorkerState>,
    handle: Option<tauri::async_runtime::JoinHandle<()>>,
}
static WORKERS: Mutex<Option<HashMap<String, WorkerEntry>>> = Mutex::new(None);
static WORKER_GEN: AtomicU64 = AtomicU64::new(0);
/// Ids with a lifecycle operation in flight (delete/cancel awaiting
/// the worker): start/resume/spawn refuse them so a racing resume
/// cannot resurrect a download mid-deletion or fight a cancel that
/// is about to clear its files. Refcounted: concurrent delete+cancel
/// must not clear each other's guard early.
static BUSY: Mutex<Option<HashMap<String, usize>>> = Mutex::new(None);

fn worker_active(id: &str) -> bool {
    let guard = lock(&WORKERS);
    guard.as_ref()
        .and_then(|m| m.get(id))
        .map(|e| !e.state.done.load(Ordering::SeqCst))
        .unwrap_or(false)
}
fn is_busy(id: &str) -> bool {
    let guard = lock(&BUSY);
    guard.as_ref()
        .and_then(|m| m.get(id))
        .map(|n| *n > 0)
        .unwrap_or(false)
}
fn set_busy(id: &str, on: bool) {
    let mut guard = lock(&BUSY);
    let map = guard.get_or_insert_with(HashMap::new);
    if on {
        *map.entry(id.to_string()).or_insert(0) += 1;
    } else if let Some(n) = map.get_mut(id) {
        *n = n.saturating_sub(1);
        if *n == 0 { map.remove(id); }
    }
}
/// Take the worker handle out of the registry (awaiting it is the
/// caller's job). Returns None when no worker ever ran / finished
/// and already unregistered itself.
fn take_worker(id: &str) -> Option<WorkerEntry> {
    let mut guard = lock(&WORKERS);
    guard.as_mut().and_then(|m| m.remove(id))
}
/// Signal stop and await the real task. After this returns the
/// worker cannot write, recreate files, or touch the record.
async fn stop_and_await_worker(id: &str) {
    set_control(id, CTRL_CANCEL);
    if let Some(mut entry) = take_worker(id) {
        entry.state.restart.store(false, Ordering::SeqCst);
        if let Some(handle) = entry.handle.take() {
            let _ = handle.await;
        }
    }
}
/// Pause/cancel/delete are only meaningful against these states;
/// pure so the lifecycle rules are unit-testable without Tauri.
fn lifecycle_allows(status: &str, action: &str) -> bool {
    match action {
        "pause" | "cancel" => matches!(status, "downloading" | "queued"),
        "resume" => matches!(status, "paused" | "failed" | "cancelled"),
        "delete" => true,
        _ => false,
    }
}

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
    // Fall back to the .bak copy: a crash mid-write must not
    // silently empty the download library (v1.8.18 hardening).
    let parsed = index_path()
        .and_then(|p| {
            std::fs::read_to_string(&p).ok()
                .and_then(|t| serde_json::from_str::<IndexFile>(&t).ok())
                .or_else(|| std::fs::read_to_string(
                        p.with_extension("json.bak")).ok()
                    .and_then(|t| serde_json::from_str::<IndexFile>(&t).ok()))
        })
        .unwrap_or_default();
    *guard = Some(parsed);
}

static INDEX_SAVE_LOCK: Mutex<()> = Mutex::new(());
fn save_index() {
    // One writer at a time (v1.8.21): parallel transfers used to
    // interleave index writes, so an older snapshot could land
    // after a newer one. Snapshot AFTER taking the lock so the
    // last writer always writes the freshest state.
    let _writer = lock(&INDEX_SAVE_LOCK);
    let Some(path) = index_path() else { return };
    let text = {
        let guard = lock(&INDEX);
        match guard.as_ref() {
            Some(idx) => serde_json::to_string_pretty(idx).unwrap_or_default(),
            None => return,
        }
    };
    // Atomic write (v1.8.18 hardening): unique temp name (two
    // transfers no longer share one .tmp), flush+fsync, keep the
    // previous index as .bak, then rename. Errors are logged,
    // never silently swallowed into a stale index.
    use std::sync::atomic::AtomicU64 as AU64;
    static TMP_SEQ: AU64 = AU64::new(0);
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_extension(
        format!("json.{}.{seq}.tmp", std::process::id()));
    let write_tmp = (|| -> std::io::Result<()> {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(text.as_bytes())?;
        f.flush()?;
        f.sync_all()
    })();
    if let Err(e) = write_tmp {
        eprintln!("downloads index write failed: {e}");
        let _ = std::fs::remove_file(&tmp);
        return;
    }
    if path.exists() {
        let _ = std::fs::copy(&path, path.with_extension("json.bak"));
    }
    if let Err(e) = std::fs::rename(&tmp, &path) {
        // Windows rename can fail while the target is briefly
        // held; fall back to a direct write so the index never
        // silently reverts to a stale state after restart.
        eprintln!("downloads index rename failed ({e}); direct write");
        if let Err(e2) = std::fs::write(&path, &text) {
            eprintln!("downloads index direct write failed: {e2}");
        }
        let _ = std::fs::remove_file(&tmp);
    }
    LAST_INDEX_SAVE.store(now_secs(), Ordering::Relaxed);
}

/// Progress updates fire ~2x/s per transfer; rewriting the whole
/// JSON index each time is wasted disk/CPU on low-end hardware.
/// State changes still force a save via save_index() directly.
static LAST_INDEX_SAVE: AtomicU64 = AtomicU64::new(0);
fn save_index_throttled() {
    let now = now_secs();
    if now.saturating_sub(LAST_INDEX_SAVE.load(Ordering::Relaxed)) >= 2 {
        save_index();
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
        // Visible by default (Videos\Mivo), not buried in AppData.
        // Existing downloads keep their absolute paths and stay
        // playable; only new downloads land in the visible folder.
        _ => std::env::var("USERPROFILE").ok()
            .filter(|h| !h.trim().is_empty())
            .map(|h| PathBuf::from(h).join("Videos").join("Mivo"))
            .unwrap_or_else(|| APP_DATA
                .get()
                .cloned()
                .unwrap_or_else(|| PathBuf::from("."))
                .join("downloads")),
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
    save_index_throttled();
    Some(rec)
}

/// Progress/list payloads never carry signed source URLs, referers
/// or stream headers: the frontend needs status and progress only.
fn public_record(rec: &DownloadRecord) -> DownloadRecord {
    let mut out = rec.clone();
    out.sources = Vec::new();
    out.headers.clear();
    out.referer = None;
    out.source_url = String::new();
    out.session_id = None;
    out
}

fn emit(app: &tauri::AppHandle, rec: &DownloadRecord) {
    let _ = app.emit("download-progress", public_record(rec));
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

/// Await a network operation while honouring pause/cancel DURING
/// the wait. Checking the control flag only between chunks meant a
/// hung connection (no chunk, no error) ignored pause/cancel/delete
/// until the request eventually timed out — deletion then waited
/// on a worker that could not hear it. Polls the future, waking
/// every 150ms to re-check the flag; dropping the future cancels
/// the underlying request. Err carries the control value seen.
async fn controlled<F>(ctrl: &AtomicU8, fut: F) -> Result<F::Output, u8>
where
    F: std::future::Future,
{
    let mut fut = Box::pin(fut);
    loop {
        let c = ctrl.load(Ordering::SeqCst);
        if c != CTRL_RUN {
            return Err(c);
        }
        let sleep = tokio::time::sleep(Duration::from_millis(150));
        futures::pin_mut!(sleep);
        match futures::future::select(fut, sleep).await {
            futures::future::Either::Left((v, _)) => return Ok(v),
            futures::future::Either::Right((_, rest)) => fut = rest,
        }
    }
}

fn ctrl_outcome(c: u8) -> Outcome {
    if c == CTRL_CANCEL {
        Outcome::Cancelled
    } else {
        Outcome::Paused
    }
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

const WINDOWS_DEVICE_NAMES: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL",
    "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
    "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// A folder name Windows can actually create. Device names are reserved with
/// or without an extension, and a trailing dot or space is dropped by Win32,
/// so "NUL" would silently become a device handle instead of a directory.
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
    let stem = if trimmed.is_empty() { "Download".to_string() } else { trimmed };
    if WINDOWS_DEVICE_NAMES.contains(&stem.to_uppercase().as_str()) {
        format!("{stem} file")
    } else {
        stem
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
        .redirect(crate::safe_redirect_policy())
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(45))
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
    request_ctx(client, url, referer, &Default::default(), None)
}
fn request_ctx(
    client: &reqwest::Client,
    url: &str,
    referer: Option<&str>,
    headers: &std::collections::BTreeMap<String, String>,
    session_id: Option<&str>,
) -> reqwest::RequestBuilder {
    let declared = crate::sanitize_stream_headers(headers);
    let mut req = client
        .get(url)
        .header("Accept", "*/*");
    if !declared.contains_key("Accept-Language") {
        req = req.header("Accept-Language", "ar,en;q=0.8");
    }
    if let Some(r) = referer.filter(|r| !r.is_empty()) {
        if !declared.contains_key("Referer") {
            req = req.header("Referer", r);
        }
        // Declared Origin wins: reqwest appends, so deriving one
        // too sends both and a CDN checking Origin 403s.
        if !declared.contains_key("Origin") {
            let scheme = if r.starts_with("http://") { "http" } else { "https" };
            req = req.header("Origin",
                format!("{scheme}://{}", crate::host_of(r)));
        }
    }
    for (name, value) in &declared {
        req = req.header(name.as_str(), value.as_str());
    }
    crate::apply_session_id_to_request(req, session_id, url)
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

async fn fetch_poster(rec: &DownloadRecord, ctrl: &AtomicU8) {
    let Some(url) = rec.poster_url.clone() else { return };
    let dest = Path::new(&rec.dir_path).join("poster.jpg");
    if dest.exists() {
        return;
    }
    let Ok(client) = download_client() else { return };
    if let Ok(Ok(resp)) = controlled(ctrl, request(&client, &url, None).send()).await {
        if resp.status().is_success() {
            if let Ok(Ok(bytes)) = controlled(ctrl, resp.bytes()).await {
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
    let referer_owned = rec
        .referer
        .clone()
        .or_else(|| Some(rec.source_url.clone()));
    let mut req = request_ctx(&client, &rec.source_url,
        referer_owned.as_deref(), &rec.headers, rec.session_id.as_deref());
    if have > 0 {
        req = req.header("Range", format!("bytes={have}-"));
        if let Some(v) = resume_validator(rec) {
            req = req.header(reqwest::header::IF_RANGE, v);
        }
    }
    let mut resp = match controlled(ctrl, req.send()).await {
        Ok(Ok(r)) => r,
        Ok(Err(e)) => return Outcome::Failed(format!("Connection failed: {e}")),
        Err(c) => return ctrl_outcome(c),
    };
    crate::capture_set_cookies_for_session_id(rec.session_id.as_deref(),
        resp.url().as_str(), resp.headers());
    let status = resp.status().as_u16();
    if status == 416 && have > 0 {
        // Range beyond EOF: the partial file is already complete.
        return Outcome::Completed;
    }
    if status != 200 && status != 206 {
        return Outcome::Failed(format!("Server responded with {status}"));
    }
    let resp_etag = resp.headers().get(reqwest::header::ETAG)
        .and_then(|v| v.to_str().ok()).map(str::to_string);
    let resp_last_modified = resp.headers().get(reqwest::header::LAST_MODIFIED)
        .and_then(|v| v.to_str().ok()).map(str::to_string);
    if have > 0 && validator_changed(rec, resp_etag.as_deref(), resp_last_modified.as_deref()) {
        // Not the file the partial came from: start over rather than append.
        have = 0;
    } else if have == 0 && (resp_etag.is_some() || resp_last_modified.is_some()) {
        update_record(&rec.id, |r| {
            r.etag = resp_etag.clone();
            r.last_modified = resp_last_modified.clone();
        });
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
    // A 206 whose range does not start where our partial ends would
    // append a different encode: refuse instead of corrupting.
    if status == 206 && have > 0 {
        let start = resp
            .headers()
            .get("content-range")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| {
                v.trim_start_matches("bytes ")
                    .split('-')
                    .next()
                    .and_then(|n| n.trim().parse::<u64>().ok())
            });
        if start != Some(have) {
            return Outcome::Failed(
                "Server resumed from the wrong position".to_string(),
            );
        }
    }
    // Error/ad pages often arrive as a tiny "video": never truncate
    // a real partial for one, and let the caller try the next server.
    let declared_total = resp
        .headers()
        .get("content-range")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.rsplit('/').next().and_then(|t| t.parse::<u64>().ok()))
        .or_else(|| resp.content_length().map(|n| n + if status == 206 { have } else { 0 }));
    if let Some(t) = declared_total {
        if t < 256 * 1024 {
            return Outcome::Failed(
                "This source sent a file too small to be the video".to_string(),
            );
        }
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
        match controlled(ctrl, resp.chunk()).await {
            Err(c) => {
                let _ = file.flush();
                prog.report(downloaded, total, 0, 0, true);
                return ctrl_outcome(c);
            }
            Ok(Ok(Some(chunk))) => {
                if let Err(e) = file.write_all(&chunk) {
                    return Outcome::Failed(format!("Could not write file: {e}"));
                }
                downloaded += chunk.len() as u64;
                prog.report(downloaded, total, 0, 0, false);
            }
            Ok(Ok(None)) => break,
            Ok(Err(e)) => {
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
    ctrl: &AtomicU8,
) -> Result<(String, String), String> {
    fetch_text_ctx(client, url, referer, ctrl,
        &Default::default(), None).await
}
async fn fetch_text_ctx(
    client: &reqwest::Client,
    url: &str,
    referer: Option<&str>,
    ctrl: &AtomicU8,
    headers: &std::collections::BTreeMap<String, String>,
    session_id: Option<&str>,
) -> Result<(String, String), String> {
    let mut last_err = String::new();
    for attempt in 0..3 {
        if attempt > 0 {
            if controlled(ctrl,
                tokio::time::sleep(Duration::from_millis(700 * attempt)))
                .await.is_err() {
                return Err(CTRL_STOPPED.to_string());
            }
        }
        let resp = match controlled(ctrl,
            request_ctx(client, url, referer, headers, session_id)
                .send()).await {
            Ok(Ok(r)) => r,
            Ok(Err(e)) => {
                last_err = format!("Connection failed: {e}");
                continue;
            }
            Err(_) => return Err(CTRL_STOPPED.to_string()),
        };
        crate::capture_set_cookies_for_session_id(session_id,
            resp.url().as_str(), resp.headers());
        let status = resp.status().as_u16();
        if !resp.status().is_success() {
            last_err = format!("Server responded with {status}");
            // Expired/forbidden links will not heal by retrying.
            if matches!(status, 401 | 403 | 404 | 410) {
                return Err(last_err);
            }
            continue;
        }
        let final_url = resp.url().to_string();
        match controlled(ctrl, resp.text()).await {
            Ok(Ok(text)) => return Ok((text, final_url)),
            Ok(Err(e)) => last_err = format!("Could not read playlist: {e}"),
            Err(_) => return Err(CTRL_STOPPED.to_string()),
        }
    }
    Err(last_err)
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
    let referer_owned = rec
        .referer
        .clone()
        .or_else(|| Some(rec.source_url.clone()));
    let referer = referer_owned.as_deref();
    let (mut text, mut base) = match fetch_text_ctx(&client, &rec.source_url,
        referer, ctrl, &rec.headers, rec.session_id.as_deref()).await {
        Ok(x) => x,
        Err(e) if e == CTRL_STOPPED => {
            return ctrl_outcome(ctrl.load(Ordering::SeqCst));
        }
        Err(e) => return Outcome::Failed(e),
    };
    if !text.contains("#EXTM3U") {
        return Outcome::Failed("This source did not return an HLS playlist".to_string());
    }
    if text.contains("#EXT-X-STREAM-INF") {
        let Some(variant) = pick_variant(&text, &base, rec.quality.as_deref()) else {
            return Outcome::Failed("No playable variant in playlist".to_string());
        };
        match fetch_text_ctx(&client, &variant, referer, ctrl,
            &rec.headers, rec.session_id.as_deref()).await {
            Ok((t, b)) => {
                text = t;
                base = b;
            }
            Err(e) if e == CTRL_STOPPED => {
                return ctrl_outcome(ctrl.load(Ordering::SeqCst));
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
        // One bad segment must not kill a whole download: retry it
        // (whole segments already on disk are kept either way).
        let mut seg_bytes: u64 = 0;
        let mut seg_err = String::new();
        let mut seg_ok = false;
        for attempt in 0..3 {
            if attempt > 0 {
                if let Err(c) = controlled(ctrl,
                    tokio::time::sleep(Duration::from_millis(800 * attempt))).await {
                    return ctrl_outcome(c);
                }
            }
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
            let _ = std::fs::remove_file(&part);
            let mut resp = match controlled(ctrl, request_ctx(&client, remote, referer, &rec.headers, rec.session_id.as_deref()).send()).await {
                Ok(Ok(r)) => r,
                Ok(Err(e)) => {
                    seg_err = format!("Connection interrupted ({e}). Resume to continue.");
                    continue;
                }
                Err(c) => return ctrl_outcome(c),
            };
            crate::capture_set_cookies_for_session_id(
                rec.session_id.as_deref(), resp.url().as_str(),
                resp.headers());
            if !resp.status().is_success() {
                let status = resp.status().as_u16();
                seg_err = format!("Segment request failed with {status}. Resume to retry.");
                if matches!(status, 401 | 403 | 404 | 410) {
                    break; // expired segment link: caller tries next server
                }
                continue;
            }
            let ctype = resp
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_lowercase();
            if ctype.contains("text/html") {
                seg_err = "Segment request returned a web page, not video".to_string();
                break;
            }
            let mut file = match std::fs::File::create(&part) {
                Ok(f) => f,
                Err(e) => return Outcome::Failed(format!("Could not write segment: {e}")),
            };
            seg_bytes = 0;
            let mut chunk_err: Option<String> = None;
            loop {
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
                match controlled(ctrl, resp.chunk()).await {
                    Err(c) => {
                        drop(file);
                        let _ = std::fs::remove_file(&part);
                        return ctrl_outcome(c);
                    }
                    Ok(Ok(Some(chunk))) => {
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
                    Ok(Ok(None)) => break,
                    Ok(Err(e)) => {
                        chunk_err = Some(format!(
                            "Connection interrupted ({e}). Resume to continue."
                        ));
                        break;
                    }
                }
            }
            drop(file);
            if let Some(e) = chunk_err {
                seg_err = e;
                continue;
            }
            if seg_bytes == 0 {
                seg_err = "A segment arrived empty. Resume to retry.".to_string();
                continue;
            }
            seg_ok = true;
            break;
        }
        if !seg_ok {
            let _ = std::fs::remove_file(&part);
            return Outcome::Failed(if seg_err.is_empty() {
                "Segment download failed. Resume to retry.".to_string()
            } else {
                seg_err
            });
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

/// Probe one download server before committing to it: HLS must
/// return a real playlist; a file must answer a ranged request
/// (or a plain one, some CDNs reject Range) with video bytes, not
/// an HTML error/ad page or a tiny stub. Dead/expired signed URLs
/// are rejected here so the next server gets its chance.
async fn probe_source(client: &reqwest::Client, src: &DownloadSource, ctrl: &AtomicU8) -> Result<(), String> {
    let referer_owned = src.referer.clone().or_else(|| Some(src.url.clone()));
    let referer = referer_owned.as_deref();
    if is_hls_url(&src.url) {
        let (text, _) = fetch_text_ctx(client, &src.url, referer, ctrl,
            &src.headers, src.session_id.as_deref()).await?;
        if text.contains("#EXTM3U") {
            return Ok(());
        }
        return Err("This source did not return an HLS playlist".to_string());
    }
    for ranged in [true, false] {
        let mut req = request_ctx(client, &src.url, referer,
            &src.headers, src.session_id.as_deref())
            .timeout(Duration::from_secs(12));
        if ranged {
            req = req.header("Range", "bytes=0-1023");
        }
        let mut resp = match controlled(ctrl, req.send()).await {
            Ok(Ok(r)) => r,
            Ok(Err(e)) => return Err(format!("Connection failed: {e}")),
            Err(_) => return Err(CTRL_STOPPED.to_string()),
        };
        crate::capture_set_cookies_for_session_id(
            src.session_id.as_deref(), resp.url().as_str(),
            resp.headers());
        let status = resp.status().as_u16();
        if ranged && matches!(status, 403 | 405 | 416) {
            continue; // Range rejected: judge by a plain request
        }
        if status != 200 && status != 206 {
            return Err(format!("Server responded with {status}"));
        }
        let ctype = resp
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_lowercase();
        if ctype.contains("text/html") || ctype.contains("application/json") {
            return Err("This source returned a web page, not a video file".to_string());
        }
        let total = resp
            .headers()
            .get("content-range")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.rsplit('/').next().and_then(|t| t.parse::<u64>().ok()))
            .or_else(|| resp.content_length());
        if let Some(t) = total {
            if t < 256 * 1024 {
                return Err("This source sent a file too small to be the video".to_string());
            }
        }
        // Read one chunk to prove bytes actually flow, then drop the
        // response (never download the whole file as a "probe").
        match controlled(ctrl, resp.chunk()).await {
            Ok(Ok(Some(chunk))) if !chunk.is_empty() => return Ok(()),
            Ok(Ok(_)) => return Err("The server sent an empty file".to_string()),
            Ok(Err(e)) => return Err(format!("Connection interrupted ({e})")),
            Err(_) => return Err(CTRL_STOPPED.to_string()),
        }
    }
    Err("Server rejected the download request".to_string())
}

/// True when retrying the same server (with resume) can plausibly
/// heal; false when the link itself is dead and the next server
/// should be tried instead.
fn retry_same_server(msg: &str) -> bool {
    let m = msg.to_lowercase();
    if m.contains("responded with 401")
        || m.contains("responded with 403")
        || m.contains("responded with 404")
        || m.contains("responded with 410")
        || m.contains("failed with 401")
        || m.contains("failed with 403")
        || m.contains("failed with 404")
        || m.contains("failed with 410")
        || m.contains("web page")
        || m.contains("too small")
        || m.contains("drm")
        || m.contains("no segments")
        || m.contains("wrong position")
    {
        return false;
    }
    true
}

/// Point a record at a chosen server. Switching kind (HLS <-> file)
/// clears the other kind's artifacts; a same-kind switch with only
/// a small partial also clears, since segments/bytes from a
/// different encode cannot be mixed.
fn apply_source(id: &str, src: &DownloadSource, clear_partial: bool) -> Option<DownloadRecord> {
    let kind = if is_hls_url(&src.url) { "hls" } else { "file" }.to_string();
    let rec = update_record(id, |r| {
        if clear_partial || r.kind != kind {
            clear_download_files(Path::new(&r.dir_path));
            r.downloaded_bytes = 0;
            r.total_bytes = None;
            r.segments_done = 0;
            r.segments_total = 0;
        }
        r.source_url = src.url.clone();
        r.referer = src.referer.clone();
        r.headers = crate::sanitize_stream_headers(&src.headers);
        r.session_id = src.session_id.clone()
            .filter(|v| crate::valid_session_id(v));
        r.source = src.source.clone();
        if src.quality.is_some() {
            r.quality = src.quality.clone();
        }
        r.kind = kind.clone();
        r.file_path = Path::new(&r.dir_path)
            .join(if kind == "hls" {
                "index.m3u8".to_string()
            } else {
                format!("video.{}", file_ext(&src.url))
            })
            .to_string_lossy()
            .to_string();
    })?;
    Some(rec)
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
    fetch_poster(&rec, &ctrl).await;
    let outcome = run_with_fallback(&app, &rec, &ctrl).await;
    release_slot();
    finish(&app, &id, outcome);
}

/// Try download servers in ranked order, invisibly: probe, then
/// download with same-server resume retries for transient drops.
/// A dead server falls through to the next one while the partial
/// is still small enough to discard safely; a large partial is
/// kept and reported honestly (Retry re-hunts fresh servers).
async fn run_with_fallback(
    app: &tauri::AppHandle,
    rec: &DownloadRecord,
    ctrl: &AtomicU8,
) -> Outcome {
    let mut sources: Vec<DownloadSource> = rec
        .sources
        .iter()
        .filter(|x| x.url.starts_with("https://") || x.url.starts_with("http://"))
        .cloned()
        .collect();
    if sources.is_empty() {
        sources.push(DownloadSource {
            url: rec.source_url.clone(),
            referer: rec.referer.clone(),
            headers: rec.headers.clone(),
            session_id: rec.session_id.clone(),
            quality: rec.quality.clone(),
            source: rec.source.clone(),
        });
    }
    let client = match download_client() {
        Ok(c) => c,
        Err(e) => return Outcome::Failed(e),
    };
    let total_sources = sources.len();
    let mut last_err = String::new();
    for (idx, src) in sources.iter().enumerate() {
        match ctrl.load(Ordering::SeqCst) {
            CTRL_PAUSE => return Outcome::Paused,
            CTRL_CANCEL => return Outcome::Cancelled,
            _ => {}
        }
        // Resume of a large partial must stay on its own server:
        // only the first source may inherit existing bytes.
        let partial = dir_size(Path::new(&rec.dir_path));
        if idx > 0 && partial >= 4 * 1024 * 1024 {
            break;
        }
        if let Err(e) = probe_source(&client, src, ctrl).await {
            if e == CTRL_STOPPED {
                return ctrl_outcome(ctrl.load(Ordering::SeqCst));
            }
            last_err = e;
            continue;
        }
        let Some(current) = apply_source(&rec.id, src, idx > 0) else {
            return Outcome::Failed("Download not found".to_string());
        };
        if let Some(r) = get_record(&rec.id) {
            emit(app, &r);
        }
        for attempt in 0..3 {
            if attempt > 0 {
                if let Err(c) = controlled(ctrl,
                    tokio::time::sleep(Duration::from_millis(1200 * attempt))).await {
                    return ctrl_outcome(c);
                }
            }
            let Some(current) = get_record(&rec.id).or_else(|| Some(current.clone())) else {
                return Outcome::Failed("Download not found".to_string());
            };
            let outcome = if current.kind == "hls" {
                run_hls(app, &current, ctrl).await
            } else {
                run_file(app, &current, ctrl).await
            };
            match outcome {
                Outcome::Failed(e) => {
                    last_err = e.clone();
                    if retry_same_server(&e) && attempt < 2 {
                        continue;
                    }
                    break; // next server, if the partial allows it
                }
                done => return done,
            }
        }
    }
    if total_sources > 1 {
        Outcome::Failed(format!(
            "All {total_sources} download servers failed ({last_err}). Retry to find fresh servers."
        ))
    } else if last_err.is_empty() {
        Outcome::Failed("Download failed. Retry to find fresh servers.".to_string())
    } else {
        Outcome::Failed(last_err)
    }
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
                let size = dir_size(Path::new(&r.dir_path));
                if let Some(short) = completion_shortfall(r.declared_bytes, size) {
                    r.status = "failed".to_string();
                    r.error = Some(format!(
                        "The download ended {short} bytes short of the {} bytes the listing \
                         declared. Retry to resume.",
                        r.declared_bytes.unwrap_or(0)));
                    r.speed_bps = 0;
                    r.eta_secs = None;
                    r.downloaded_bytes = size;
                    return; // keep the partial: Retry resumes it
                }
                r.status = "completed".to_string();
                r.error = None;
                // Signed URLs/headers/referer have no life after
                // completion: never persist them in the index.
                r.sources = Vec::new();
                r.headers.clear();
                r.referer = None;
                r.source_url = String::new();
                r.session_id = None;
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
    save_index();
    if let Some(rec) = rec {
        emit(app, &rec);
    }
}

/// What a start/resume may do given deletion/worker state; pure so
/// the delete/start and resume-during-shutdown races are testable.
#[derive(Debug, PartialEq)]
enum SpawnDecision {
    /// Mid-deletion: refuse, never resurrect.
    Refuse,
    /// Previous worker still finishing: flag it to rerun once.
    Restart,
    /// No live worker: spawn a fresh one.
    Spawn,
}
fn spawn_decision(deleting: bool, existing_done: Option<bool>) -> SpawnDecision {
    if deleting {
        SpawnDecision::Refuse
    } else if existing_done == Some(false) {
        SpawnDecision::Restart
    } else {
        SpawnDecision::Spawn
    }
}
/// Whether a finishing worker reruns for a queued resume. The
/// finishing run's finish() overwrites "queued" with paused/failed,
/// so those statuses must still rerun when the control flag says
/// RUN (a resume landed mid-shutdown); a later pause/cancel flips
/// the flag and wins. Completed/cancelled never rerun.
fn should_rerun(restart: bool, busy: bool, status: Option<&str>, ctrl_run: bool) -> bool {
    restart && !busy && ctrl_run
        && matches!(status, Some("queued") | Some("paused") | Some("failed"))
}

fn spawn(app: &tauri::AppHandle, id: String) {
    // Register state AND handle atomically under the registry lock.
    // The old shape inserted a handle-less entry, spawned, then
    // stored the handle: a delete landing in that window took the
    // entry, found no handle to await, and deleted the folder
    // under a live worker that then recreated files.
    let mut guard = lock(&WORKERS);
    let map = guard.get_or_insert_with(HashMap::new);
    let existing_done = map.get(&id)
        .map(|e| e.state.done.load(Ordering::SeqCst));
    match spawn_decision(is_busy(&id), existing_done) {
        // Refuse must not touch the control flag: the old shape set
        // CTRL_RUN before this check, so a resume racing a delete
        // overwrote the delete's CTRL_CANCEL and the worker kept
        // downloading while deletion waited on it.
        SpawnDecision::Refuse => return,
        SpawnDecision::Restart => {
            // Worker still finishing the previous run: ask it to
            // rerun instead of spawning a duplicate that would
            // fight over the same folder/record. CTRL_RUN must be
            // set here too: pause -> quick-resume left the flag at
            // CTRL_PAUSE, so should_rerun refused and the resume
            // was silently lost.
            set_control(&id, CTRL_RUN);
            if let Some(entry) = map.get(&id) {
                entry.state.restart.store(true, Ordering::SeqCst);
            }
            return;
        }
        SpawnDecision::Spawn => {}
    }
    set_control(&id, CTRL_RUN);
    let state = Arc::new(WorkerState {
        gen: WORKER_GEN.fetch_add(1, Ordering::SeqCst) + 1,
        done: AtomicBool::new(false),
        restart: AtomicBool::new(false),
    });
    let app2 = app.clone();
    let id2 = id.clone();
    let state2 = state.clone();
    // Spawning while holding the lock is safe: the task's first
    // registry touch is its exit unregister, which simply waits.
    let handle = tauri::async_runtime::spawn(async move {
        loop {
            run_download(app2.clone(), id2.clone()).await;
            let status = get_record(&id2).map(|r| r.status);
            let again = should_rerun(
                state2.restart.swap(false, Ordering::SeqCst),
                is_busy(&id2),
                status.as_deref(),
                control_for(&id2).load(Ordering::SeqCst) == CTRL_RUN);
            if !again {
                break;
            }
            set_control(&id2, CTRL_RUN);
        }
        state2.done.store(true, Ordering::SeqCst);
        // Unregister only our own generation: a newer worker for
        // the same id must not be evicted by this one's exit.
        let mut guard = lock(&WORKERS);
        if let Some(map) = guard.as_mut() {
            if map.get(&id2).map(|e| e.state.gen) == Some(state2.gen) {
                map.remove(&id2);
            }
        }
    });
    map.insert(id.clone(), WorkerEntry { state, handle: Some(handle) });
}

/// App shutdown: flag every live worker to stop so partial files
/// stay resumable and no worker writes into a closing process.
/// Records left downloading/queued are marked paused on next init.
pub fn shutdown() {
    let ids: Vec<String> = {
        let guard = lock(&WORKERS);
        guard.as_ref()
            .map(|m| m.keys().cloned().collect())
            .unwrap_or_default()
    };
    for id in ids {
        set_control(&id, CTRL_PAUSE);
    }
}

/// Any worker still running (not merely registered-and-done)?
pub fn has_active_workers() -> bool {
    let guard = lock(&WORKERS);
    guard.as_ref()
        .map(|m| m.values().any(|e| !e.state.done.load(Ordering::SeqCst)))
        .unwrap_or(false)
}

/// Shutdown that actually waits: flag pause, then await every
/// worker task (bounded). ExitRequested used to flag-and-exit in
/// the same breath, so the process could die mid-chunk-write with
/// the record still "downloading". Workers honour pause within
/// ~150ms even on hung connections (controlled()), so this is
/// normally fast; the bound only guards a wedged task, and
/// partials stay resumable either way (next init marks paused).
pub async fn shutdown_and_wait(timeout: Duration) {
    shutdown();
    let entries: Vec<WorkerEntry> = {
        let mut guard = lock(&WORKERS);
        guard.as_mut()
            .map(|m| m.drain().map(|(_, e)| e).collect())
            .unwrap_or_default()
    };
    let wait_all = async {
        for mut entry in entries {
            entry.state.restart.store(false, Ordering::SeqCst);
            if let Some(handle) = entry.handle.take() {
                let _ = handle.await;
            }
        }
    };
    let _ = tokio::time::timeout(timeout, wait_all).await;
}

/// Free bytes on the volume holding `path` (nearest existing
/// ancestor), Windows only; None when it cannot be determined.
fn free_bytes(path: &Path) -> Option<u64> {
    #[cfg(windows)]
    {
        extern "system" {
            fn GetDiskFreeSpaceExW(dir: *const u16, avail: *mut u64,
                total: *mut u64, free: *mut u64) -> i32;
        }
        let mut cur = path.to_path_buf();
        while !cur.exists() {
            if !cur.pop() { return None; }
        }
        let wide: Vec<u16> = cur.to_string_lossy().encode_utf16()
            .chain([0]).collect();
        let mut avail: u64 = 0;
        let ok = unsafe {
            GetDiskFreeSpaceExW(wide.as_ptr(), &mut avail,
                std::ptr::null_mut(), std::ptr::null_mut())
        };
        if ok != 0 { return Some(avail); }
        None
    }
    #[cfg(not(windows))]
    { let _ = path; None }
}
fn ensure_free_space() -> Result<(), String> {
    // Refuse to start on a (nearly) full disk instead of failing
    // mid-download with a write error hours in.
    if let Some(free) = free_bytes(&downloads_root()) {
        if free < 300 * 1024 * 1024 {
            return Err(format!(
                "Not enough free disk space ({} MB left). Free some space or change the download folder in Settings.",
                free / (1024 * 1024)));
        }
    }
    Ok(())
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
    // Ranked fallback servers, deduped; the single url/referer pair
    // is the fallback for older frontends.
    let mut sources: Vec<DownloadSource> = Vec::new();
    for src in request.sources.iter().chain(std::iter::once(&DownloadSource {
        url: url.clone(),
        referer: request.referer.clone(),
        headers: request.headers.clone(),
        session_id: request.session_id.clone(),
        quality: request.quality.clone(),
        source: None,
    })) {
        let u = src.url.trim().to_string();
        if (u.starts_with("https://") || u.starts_with("http://"))
            && !crate::excluded_source_url(&u)
            && !src.source.as_deref()
                .map(crate::excluded_source_name).unwrap_or(false)
            && !src.referer.as_deref()
                .map(crate::excluded_source_url).unwrap_or(false)
            && !u.contains("mivo-stream.localhost")
            && !sources.iter().any(|x: &DownloadSource| x.url == u)
        {
            sources.push(DownloadSource {
                url: u,
                referer: src.referer.clone(),
                headers: crate::sanitize_stream_headers(&src.headers),
                session_id: src.session_id.clone()
                    .filter(|v| crate::valid_session_id(v)),
                quality: src.quality.clone(),
                source: src.source.clone(),
            });
        }
        if sources.len() >= 8 {
            break;
        }
    }
    if sources.is_empty() {
        return Err("Only direct http(s) streams can be downloaded".to_string());
    }
    let primary = sources[0].clone();
    let id = download_id(&request.item_id, request.season, request.episode);
    if is_busy(&id) {
        return Err("This download is busy (cancelling or deleting). Try again in a moment.".to_string());
    }
    ensure_free_space()?;
    if let Some(existing) = get_record(&id) {
        // A live worker owns the folder: never clear/replace files
        // under it (completed-replace included).
        if worker_active(&id) {
            return Ok(existing);
        }
        match existing.status.as_str() {
            "downloading" | "queued" | "paused" => return Ok(existing),
            // Completed returns as-is UNLESS the user explicitly
            // re-downloaded (quality dialog): then replace it, so
            // 480p can be upgraded to 1080p without deleting first.
            "completed" if !request.force => return Ok(existing),
            _ => {
                let replacing = existing.status == "completed";
                if replacing {
                    clear_download_files(Path::new(&existing.dir_path));
                }
                // Failed/cancelled/replace: retry with fresh source.
                let rec = update_record(&id, |r| {
                    r.source_url = primary.url.clone();
                    r.referer = primary.referer.clone();
                    r.headers = primary.headers.clone();
                    r.session_id = primary.session_id.clone();
                    r.source = primary.source.clone();
                    r.sources = sources.clone();
                    r.quality = primary.quality.clone().or_else(|| request.quality.clone());
                    r.kind = if is_hls_url(&primary.url) { "hls" } else { "file" }.to_string();
                    r.file_path = Path::new(&r.dir_path)
                        .join(if r.kind == "hls" {
                            "index.m3u8".to_string()
                        } else {
                            format!("video.{}", file_ext(&primary.url))
                        })
                        .to_string_lossy()
                        .to_string();
                    r.status = "queued".to_string();
                    r.error = None;
                    if replacing {
                        // Fresh copy: old counters must not fake
                        // progress. Failed/cancelled retries keep
                        // theirs so resume still works.
                        r.downloaded_bytes = 0;
                        r.total_bytes = None;
                        r.segments_done = 0;
                        r.segments_total = 0;
                    }
                    r.speed_bps = 0;
                    r.eta_secs = None;
                })
                .ok_or("Download not found")?;
                spawn(&app, id);
                return Ok(rec);
            }
        }
    }
    let kind = if is_hls_url(&primary.url) { "hls" } else { "file" }.to_string();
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
        format!("video.{}", file_ext(&primary.url))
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
        adult: request.adult,
        quality: primary.quality.clone().or(request.quality),
        status: "queued".to_string(),
        kind,
        source_url: primary.url.clone(),
        referer: primary.referer.clone(),
        headers: primary.headers.clone(),
        session_id: primary.session_id.clone(),
        source: primary.source.clone(),
        sources,
        file_path: file_path.to_string_lossy().to_string(),
        dir_path: dir.to_string_lossy().to_string(),
        downloaded_bytes: 0,
        total_bytes: None,
        declared_bytes: request.size_bytes,
        etag: None,
        last_modified: None,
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
    records.iter().map(public_record).collect()
}

#[tauri::command]
pub fn download_pause(app: tauri::AppHandle, id: String) -> Result<DownloadRecord, String> {
    init(&app);
    let rec = get_record(&id).ok_or("Download not found")?;
    if lifecycle_allows(&rec.status, "pause") {
        set_control(&id, CTRL_PAUSE);
        // Return the state the user just caused, not the stale
        // pre-pause record: "pausing" while the worker winds down,
        // "paused" when nothing is running.
        let next = if worker_active(&id) { "pausing" } else { "paused" };
        if let Some(updated) = update_record(&id, |r| {
            r.status = next.to_string();
            r.speed_bps = 0;
            r.eta_secs = None;
        }) {
            emit(&app, &updated);
            return Ok(public_record(&updated));
        }
    }
    Ok(public_record(&rec))
}

#[tauri::command]
pub fn download_resume(app: tauri::AppHandle, id: String) -> Result<DownloadRecord, String> {
    init(&app);
    if is_busy(&id) {
        return Err("This download is busy (cancelling or deleting). Try again in a moment.".to_string());
    }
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
pub async fn download_cancel(app: tauri::AppHandle, id: String) -> Result<DownloadRecord, String> {
    init(&app);
    // Busy guard for the whole cancel: a resume landing during the
    // worker await below would spawn a fresh run that this cancel
    // then clears files under / marks cancelled.
    set_busy(&id, true);
    let out = download_cancel_inner(&app, &id).await;
    set_busy(&id, false);
    out
}

async fn download_cancel_inner(app: &tauri::AppHandle, id: &str) -> Result<DownloadRecord, String> {
    let id = id.to_string();
    let rec = get_record(&id).ok_or("Download not found")?;
    if lifecycle_allows(&rec.status, "cancel") || worker_active(&id) {
        // Await the actual task: it removes partial files and
        // transitions the record. No file clearing from here while
        // a worker might still be writing.
        stop_and_await_worker(&id).await;
        let rec = get_record(&id).ok_or("Download not found")?;
        if rec.status == "cancelled" {
            // Worker is dead now; clearing here also covers the
            // queued/probe cancel paths that never wrote files.
            clear_download_files(Path::new(&rec.dir_path));
            return Ok(rec);
        }
        // Worker finished as paused/completed just before the flag
        // landed: fall through to the explicit cancel below.
    }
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
    emit(app, &rec);
    Ok(rec)
}

#[tauri::command]
pub async fn download_delete(app: tauri::AppHandle, id: String) -> Result<(), String> {
    init(&app);
    let rec = get_record(&id).ok_or("Download not found")?;
    // Tombstone first: a racing start/resume/spawn during the await
    // below must not resurrect this download.
    set_busy(&id, true);
    // Await the actual worker task (however long its current chunk
    // takes) — deleting under a live worker let it recreate files
    // and records after deletion.
    stop_and_await_worker(&id).await;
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
    set_busy(&id, false);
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
        free_bytes: free_bytes(&downloads_root()),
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

/// Open the downloads folder in the OS file manager (v1.8.23 UI
/// report: the path was dead text). Takes NO path from the
/// frontend: it opens only the app's own downloads root, so this
/// can never become an arbitrary-path opener.
#[tauri::command]
pub fn download_open_dir(app: tauri::AppHandle) -> Result<(), String> {
    init(&app);
    let root = downloads_root();
    std::fs::create_dir_all(&root)
        .map_err(|e| format!("Could not create the downloads folder: {e}"))?;
    #[cfg(windows)]
    let mut cmd = {
        let mut c = std::process::Command::new("explorer");
        c.arg(&root);
        c
    };
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = std::process::Command::new("open");
        c.arg(&root);
        c
    };
    #[cfg(all(not(windows), not(target_os = "macos")))]
    let mut cmd = {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(&root);
        c
    };
    cmd.spawn().map(|_| ()).map_err(|e| format!("Could not open the folder: {e}"))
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
        if total > 4 * 1024 * 1024 {
            return fail(500, "playlist too large");
        }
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
    // Every response is one bounded window (v1.8.21): even a valid
    // open-ended Range used to allocate the entire remainder.
    const MAX_LOCAL_WINDOW: u64 = 8 * 1024 * 1024;
    let (start, end, status) = match range
        .as_deref()
        .and_then(|r| crate::parse_range(r, total as usize))
    {
        Some((s, e)) => {
            let (s, e) = (s as u64, e as u64);
            (s, e.min(s + MAX_LOCAL_WINDOW - 1), 206u16)
        }
        None => {
            if total > MAX_LOCAL_WINDOW {
                // No Range header on a big file: hand back the first
                // window as a proper 206 so the player switches to
                // ranged requests instead of buffering gigabytes.
                (0, MAX_LOCAL_WINDOW - 1, 206u16)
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

/// The validator to send as If-Range: ETag first, Last-Modified second.
fn resume_validator(rec: &DownloadRecord) -> Option<String> {
    rec.etag.clone().filter(|s| !s.is_empty())
        .or_else(|| rec.last_modified.clone().filter(|s| !s.is_empty()))
}

/// True when the response proves the file changed under us. A response with
/// no validator at all cannot prove anything, so it is not a change.
fn validator_changed(rec: &DownloadRecord, etag: Option<&str>,
                     last_modified: Option<&str>) -> bool {
    let Some(stored) = resume_validator(rec) else { return false };
    let now = etag.filter(|s| !s.is_empty()).map(str::to_string)
        .or_else(|| last_modified.filter(|s| !s.is_empty()).map(str::to_string));
    matches!(now, Some(n) if n != stored)
}

/// Bytes short of the declared size, when the shortfall is beyond the same
/// tolerance the frontend uses (2%, at least 8 MB). None means "not short".
fn completion_shortfall(declared: Option<u64>, actual: u64) -> Option<u64> {
    let d = declared?;
    if d == 0 { return None; }
    let tol = std::cmp::max(8 * 1024 * 1024, (d as f64 * 0.02) as u64);
    if actual + tol < d { Some(d.saturating_sub(actual)) } else { None }
}

#[cfg(test)]
mod lifecycle_tests {
    use super::*;

    #[test]
    fn windows_device_names_are_not_used_as_folder_names() {
        for name in ["CON", "con", "NUL", "COM1", "lpt9", "AUX"] {
            let got = sanitize(name);
            assert!(!WINDOWS_DEVICE_NAMES.contains(&got.to_uppercase().as_str()),
                "{name} sanitized to a reserved device name: {got}");
        }
        assert_eq!(sanitize("NUL"), "NUL file");
        // Ordinary names are untouched.
        assert_eq!(sanitize("Blue Box S02"), "Blue Box S02");
        // The existing rules still hold.
        assert_eq!(sanitize("  ...  "), "Download");
        assert_eq!(sanitize("a/b\\c:d"), "a b c d");
        assert_eq!(sanitize(&"x".repeat(200)).len(), 60);
    }

    #[test]
    fn a_short_file_is_not_complete() {
        let d = 5_000_000_000u64;          // 5 GB declared
        assert_eq!(completion_shortfall(Some(d), d), None);
        assert_eq!(completion_shortfall(Some(d), d - 4_000_000), None); // within tolerance
        assert_eq!(completion_shortfall(Some(d), d - 900_000_000), Some(900_000_000));
        assert_eq!(completion_shortfall(None, 1), None);   // nothing declared
        assert_eq!(completion_shortfall(Some(0), 0), None);
        // A bigger-than-declared file is not a shortfall.
        assert_eq!(completion_shortfall(Some(d), d + 1_000_000), None);
    }

    fn record_with_validator(etag: Option<&str>, last_modified: Option<&str>) -> DownloadRecord {
        DownloadRecord {
            id: "dl-test".to_string(),
            item_id: "tt-test".to_string(),
            media_type: "movie".to_string(),
            title: "Test".to_string(),
            episode_label: None,
            season: None,
            episode: None,
            episode_name: None,
            poster_url: None,
            poster_file: None,
            adult: false,
            quality: None,
            status: "downloading".to_string(),
            kind: "file".to_string(),
            source_url: "https://example.test/video.mp4".to_string(),
            referer: None,
            headers: Default::default(),
            session_id: None,
            source: None,
            sources: Vec::new(),
            file_path: "C:/tmp/video.mp4".to_string(),
            dir_path: "C:/tmp".to_string(),
            downloaded_bytes: 0,
            total_bytes: None,
            declared_bytes: None,
            etag: etag.map(str::to_string),
            last_modified: last_modified.map(str::to_string),
            speed_bps: 0,
            eta_secs: None,
            segments_done: 0,
            segments_total: 0,
            error: None,
            created_at: 0,
            updated_at: 0,
        }
    }

    #[test]
    fn a_changed_validator_discards_the_partial() {
        let mut rec = record_with_validator(Some("\"v1\""), None);
        assert!(!validator_changed(&rec, Some("\"v1\""), None));
        assert!(validator_changed(&rec, Some("\"v2\""), None));
        // No validator on the response proves nothing.
        assert!(!validator_changed(&rec, None, None));
        // Last-Modified is the fallback when there is no ETag.
        rec.etag = None;
        rec.last_modified = Some("Wed, 23 Dec 2026 10:00:00 GMT".into());
        assert!(validator_changed(&rec, None, Some("Thu, 24 Dec 2026 10:00:00 GMT")));
        assert!(!validator_changed(&rec, None, Some("Wed, 23 Dec 2026 10:00:00 GMT")));
        // A record with no validator never claims a change.
        let bare = record_with_validator(None, None);
        assert!(!validator_changed(&bare, Some("\"x\""), None));
    }

    #[test]
    fn pause_cancel_only_while_active() {
        for st in ["downloading", "queued"] {
            assert!(lifecycle_allows(st, "pause"));
            assert!(lifecycle_allows(st, "cancel"));
            assert!(!lifecycle_allows(st, "resume"));
        }
        for st in ["paused", "failed", "cancelled"] {
            assert!(!lifecycle_allows(st, "pause"));
            assert!(lifecycle_allows(st, "resume"));
        }
        assert!(!lifecycle_allows("completed", "resume"));
        assert!(!lifecycle_allows("completed", "cancel"));
        assert!(lifecycle_allows("completed", "delete"));
        assert!(!lifecycle_allows("bogus", "pause"));
    }

    #[test]
    fn delete_start_race_refuses_spawn() {
        // Mid-deletion, start/resume must never resurrect — whether
        // or not a worker entry still exists.
        assert_eq!(spawn_decision(true, None), SpawnDecision::Refuse);
        assert_eq!(spawn_decision(true, Some(false)), SpawnDecision::Refuse);
        assert_eq!(spawn_decision(true, Some(true)), SpawnDecision::Refuse);
    }

    #[test]
    fn resume_during_worker_shutdown_restarts_once() {
        // Previous worker still finishing: rerun flag, no duplicate.
        assert_eq!(spawn_decision(false, Some(false)), SpawnDecision::Restart);
        // Worker done or absent: fresh spawn.
        assert_eq!(spawn_decision(false, Some(true)), SpawnDecision::Spawn);
        assert_eq!(spawn_decision(false, None), SpawnDecision::Spawn);
        // Rerun for a resume that landed mid-shutdown: finish()
        // overwrote "queued" with paused/failed, control says RUN.
        assert!(should_rerun(true, false, Some("queued"), true));
        assert!(should_rerun(true, false, Some("paused"), true));
        assert!(should_rerun(true, false, Some("failed"), true));
        // Never mid-delete/cancel, never after a later pause/cancel
        // (control flag flipped), never completed/cancelled.
        assert!(!should_rerun(true, true, Some("queued"), true));
        assert!(!should_rerun(true, false, Some("paused"), false));
        assert!(!should_rerun(true, false, Some("completed"), true));
        assert!(!should_rerun(true, false, Some("cancelled"), true));
        assert!(!should_rerun(false, false, Some("queued"), true));
        assert!(!should_rerun(true, false, None, true));
    }

    #[test]
    fn cancellation_interrupts_network_wait() {
        // A hung request (future never ready) must still observe
        // pause/cancel promptly instead of waiting for a timeout.
        for flag in [CTRL_PAUSE, CTRL_CANCEL] {
            let ctrl = Arc::new(AtomicU8::new(CTRL_RUN));
            let flip = ctrl.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(60));
                flip.store(flag, Ordering::SeqCst);
            });
            let started = Instant::now();
            let out = tauri::async_runtime::block_on(
                controlled(&ctrl, futures::future::pending::<()>()));
            assert_eq!(out, Err(flag));
            assert!(started.elapsed() < Duration::from_secs(2),
                "cancellation took {:?}", started.elapsed());
        }
        // A ready future passes through untouched while running.
        let ctrl = AtomicU8::new(CTRL_RUN);
        let out = tauri::async_runtime::block_on(
            controlled(&ctrl, async { 42 }));
        assert_eq!(out, Ok(42));
    }

    /// Register a fake worker in the real registry: it "downloads"
    /// (writes a file after a delay) unless its control flag stops
    /// it first, exactly like run_file/run_hls via controlled().
    fn fake_worker(id: &str, dest: PathBuf) -> Arc<AtomicU8> {
        let ctrl = control_for(id);
        ctrl.store(CTRL_RUN, Ordering::SeqCst);
        let state = Arc::new(WorkerState {
            gen: WORKER_GEN.fetch_add(1, Ordering::SeqCst) + 1,
            done: AtomicBool::new(false),
            restart: AtomicBool::new(false),
        });
        let c2 = ctrl.clone();
        let st2 = state.clone();
        let handle = tauri::async_runtime::spawn(async move {
            let out = controlled(&c2,
                tokio::time::sleep(Duration::from_millis(400))).await;
            if out.is_ok() {
                let _ = std::fs::write(&dest, b"bytes");
            }
            st2.done.store(true, Ordering::SeqCst);
        });
        let mut guard = lock(&WORKERS);
        guard.get_or_insert_with(HashMap::new)
            .insert(id.to_string(), WorkerEntry { state, handle: Some(handle) });
        ctrl
    }

    #[test]
    fn busy_guard_is_refcounted() {
        // Concurrent delete+cancel: first finisher must not clear
        // the other's guard.
        let id = "test-busy-refcount";
        set_busy(id, true);
        set_busy(id, true);
        set_busy(id, false);
        assert!(is_busy(id));
        set_busy(id, false);
        assert!(!is_busy(id));
    }

    #[test]
    fn delete_await_worker_never_recreates_files() {
        // Integration: worker mid-"download", delete path stops and
        // awaits it, folder removed — nothing recreates afterwards.
        let dir = std::env::temp_dir()
            .join(format!("mivo-test-del-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let id = "test-delete-await";
        set_busy(id, true);
        let _ctrl = fake_worker(id, dir.join("video.mp4"));
        assert!(worker_active(id));
        tauri::async_runtime::block_on(stop_and_await_worker(id));
        assert!(!worker_active(id));
        std::fs::remove_dir_all(&dir).unwrap();
        set_busy(id, false);
        std::thread::sleep(Duration::from_millis(500));
        assert!(!dir.exists(), "deleted folder was recreated");
    }

    #[test]
    fn shutdown_waits_for_workers_and_pauses() {
        // Integration: shutdown_and_wait must not return while the
        // worker is still alive, and must flag pause (resumable),
        // never cancel.
        let dir = std::env::temp_dir()
            .join(format!("mivo-test-shutdown-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let id = "test-shutdown-wait";
        let ctrl = fake_worker(id, dir.join("video.mp4"));
        assert!(has_active_workers());
        let started = Instant::now();
        tauri::async_runtime::block_on(
            shutdown_and_wait(Duration::from_secs(5)));
        assert_eq!(ctrl.load(Ordering::SeqCst), CTRL_PAUSE);
        assert!(!has_active_workers());
        // Paused before its write landed: partial state preserved
        // (no fake completion), and we did not block for the full
        // worker duration either — pause is honoured promptly.
        assert!(!dir.join("video.mp4").exists());
        assert!(started.elapsed() < Duration::from_secs(2),
            "shutdown wait took {:?}", started.elapsed());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn shutdown_flags_pause_not_cancel() {
        // Shutdown must leave partials resumable: workers get
        // CTRL_PAUSE (finish() records paused), never CTRL_CANCEL
        // (which would delete partial files).
        assert!(matches!(ctrl_outcome(CTRL_PAUSE), Outcome::Paused));
        assert!(matches!(ctrl_outcome(CTRL_CANCEL), Outcome::Cancelled));
    }
}
