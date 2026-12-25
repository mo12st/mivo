//! The native player: libmpv draws into a top-level window owned by the
//! main window, positioned over the player rectangle, and the WebView
//! keeps the rest of the app. It is the default player.
//!
//! It was a child window first, and that cannot work: WebView2 composites
//! with DirectComposition above every GDI child HWND, so mpv decoded and
//! drew a correct picture that never reached the screen (measured
//! 2026-12-24, run 51631898844: mpv screenshot full of picture, desktop
//! capture of the same rect black). An owned top-level window sits above
//! its owner in z-order and hides with it on minimise, which is the
//! hosting shape that can actually be seen.
//!
//! NEVER COMPILED on anything but CI. Written without a Windows host.
//!
//! Loading: libmpv-2.dll is loaded at the first play, not at boot, so a
//! broken or missing DLL can never affect startup. The installer carries
//! it (bundle.resources -> the resource directory, which on Windows is the
//! install directory next to Mivo.exe), so there is nothing to place by
//! hand. A copy beside the exe still wins if one is there, which is how a
//! hand-placed DLL keeps working.
//!
//! The player reports its own clock back to the app (mivo://mpv-state) so
//! the resume point, the watched mark and the end of a film behave the
//! same as they do on the HTML5 path. See the list at the bottom of this
//! file for what is still missing.

use std::ffi::{c_char, c_int, c_void, CString};
use std::ptr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

type Handle = *mut c_void;
type Hwnd = isize;

#[cfg(target_os = "windows")]
mod win {
    use super::*;
    #[link(name = "kernel32")]
    extern "system" {
        pub fn LoadLibraryW(name: *const u16) -> Handle;
        pub fn GetProcAddress(module: Handle, name: *const c_char) -> *mut c_void;
        pub fn GetModuleHandleW(name: *const u16) -> isize;
        pub fn GetCurrentThreadId() -> u32;
        pub fn GetLastError() -> u32;
    }
    #[link(name = "user32")]
    extern "system" {
        pub fn CreateWindowExW(
            ex: u32, class: *const u16, title: *const u16, style: u32,
            x: c_int, y: c_int, w: c_int, h: c_int,
            parent: Hwnd, menu: Hwnd, instance: isize, param: *mut c_void) -> Hwnd;
        pub fn DestroyWindow(h: Hwnd) -> c_int;
        pub fn SetWindowPos(h: Hwnd, after: Hwnd, x: c_int, y: c_int,
                            cx: c_int, cy: c_int, flags: u32) -> c_int;
        pub fn ShowWindow(h: Hwnd, cmd: c_int) -> c_int;
        pub fn DefWindowProcW(h: Hwnd, msg: u32, wp: usize, lp: isize) -> isize;
        pub fn RegisterClassW(class: *const WndClassW) -> u16;
        pub fn ClientToScreen(h: Hwnd, point: *mut Point) -> c_int;
        pub fn SetCursor(cursor: isize) -> isize;
        pub fn LoadCursorW(instance: isize, name: *const u16) -> isize;
        pub fn SetWindowsHookExW(id: c_int,
            proc_: Option<unsafe extern "system" fn(c_int, usize, isize) -> isize>,
            module: isize, thread: u32) -> isize;
        pub fn UnhookWindowsHookEx(hook: isize) -> c_int;
        pub fn CallNextHookEx(hook: isize, code: c_int, w: usize, l: isize) -> isize;
        pub fn GetMessageW(msg: *mut Msg, h: Hwnd, min: u32, max: u32) -> c_int;
        pub fn PostThreadMessageW(thread: u32, msg: u32, w: usize, l: isize) -> c_int;
        pub fn WindowFromPoint(point: Point) -> Hwnd;
        pub fn GetParent(h: Hwnd) -> Hwnd;
        pub fn IsIconic(h: Hwnd) -> c_int;
        pub fn IsWindowVisible(h: Hwnd) -> c_int;
    }
    #[repr(C)]
    pub struct Msg {
        pub hwnd: Hwnd, pub message: u32, pub w_param: usize,
        pub l_param: isize, pub time: u32, pub pt: Point, pub private: u32,
    }
    /// MSLLHOOKSTRUCT: screen point, wheel delta in the high word of
    /// mouse_data, flags (LLMHF_INJECTED is deliberately not filtered:
    /// the proof harness and accessibility tools inject real clicks).
    #[repr(C)]
    pub struct MsllHook {
        pub pt: Point, pub mouse_data: u32, pub flags: u32,
        pub time: u32, pub extra: usize,
    }
    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct Point { pub x: c_int, pub y: c_int }
    #[repr(C)]
    pub struct WndClassW {
        pub style: u32,
        pub wnd_proc: Option<unsafe extern "system" fn(Hwnd, u32, usize, isize) -> isize>,
        pub cls_extra: c_int,
        pub wnd_extra: c_int,
        pub instance: isize,
        pub icon: isize,
        pub cursor: isize,
        pub background: isize,
        pub menu_name: *const u16,
        pub class_name: *const u16,
    }
    pub unsafe extern "system" fn wnd_proc(h: Hwnd, m: u32, w: usize, l: isize) -> isize {
        // Pointer activity over the picture reaches the app through the
        // WH_MOUSE_LL hook (mouse_hook_proc below), never from here:
        // mpv's presentation child covers this container and owns its
        // own thread, so neither this proc nor a subclass of the child
        // ever sees the mouse (measured run 51694500853: subclass rc=0
        // on every retry). One source only, or a click would arrive
        // twice and read as a double-click. This proc keeps just the
        // idle-cursor answer for the container's own edges.
        if super::forward_pointer(h, m, w, l) { return 1; }
        DefWindowProcW(h, m, w, l)
    }
}

#[repr(C)]
struct MpvEvent {
    event_id: c_int,
    error: c_int,
    reply_userdata: u64,
    data: *mut c_void,
}

const MPV_FORMAT_INT64: c_int = 4;
const MPV_FORMAT_DOUBLE: c_int = 5;
const MPV_FORMAT_FLAG: c_int = 3;
const MPV_FORMAT_STRING: c_int = 1;
const MPV_EVENT_SHUTDOWN: c_int = 1;
const MPV_EVENT_LOG_MESSAGE: c_int = 2;
const MPV_EVENT_END_FILE: c_int = 7;
const MPV_EVENT_CLIENT_MESSAGE: c_int = 16;
const MPV_EVENT_PROPERTY_CHANGE: c_int = 22;
/// mpv_event_end_file.reason values that mean the file did not end by
/// playing to the end.
const MPV_END_FILE_REASON_EOF: c_int = 0;
const MPV_END_FILE_REASON_ERROR: c_int = 4;
/// How many of mpv's own log lines one play may write. Info level covers
/// the whole load (the URL, the tracks it found, what ffmpeg said when it
/// could not), which is where a failure's reason lives; the budget keeps a
/// long film from filling crash.log with demuxer chatter.
const MPV_LOG_LINES_PER_PLAY: usize = 400;

/// What mpv reports about its own clock, so the app can keep the resume
/// point and the watched mark without a <video> element to read.
#[derive(Clone, serde::Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct MpvTrack { id: i64, kind: String, lang: String, title: String,
    codec: String, selected: bool, external: bool }
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct MpvState {
    time: f64,
    dur: f64,
    paused: bool,
    eof: bool,
    error: String,
    /// Source size and what is actually being drawn. They differ whenever the
    /// picture is scaled, which is the whole point of the 4K row: the app
    /// keeps both so the readout can never claim more than mpv is drawing.
    w: i64,
    h: i64,
    out_w: i64,
    out_h: i64,
    volume: f64, mute: bool, speed: f64,
    aid: String, sid: String, buffering: bool, cache_time: f64,
    tracks: Vec<MpvTrack>,
}

#[repr(C)]
struct MpvEventLogMessage {
    prefix: *const c_char,
    level: *const c_char,
    text: *const c_char,
    log_level: c_int,
}

#[repr(C)]
struct MpvEventProperty {
    name: *const c_char,
    format: c_int,
    data: *mut c_void,
}

#[repr(C)]
struct MpvEventEndFile {
    reason: c_int,
    error: c_int,
    playlist_entry_id: i64,
    playlist_insert_id: i64,
    playlist_insert_num_entries: c_int,
}

/// The player settings mpv has to act on itself. The app sends them with the
/// play, so a row in Settings changes the native path too instead of being
/// honoured by HTML5 alone. Every field is optional on the wire: a play that
/// sends nothing gets exactly the player this file had before.
#[derive(Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NativeOptions {
    pub speed: f64,
    pub volume: f64,
    pub mute: bool,
    pub alang: String,
    pub slang: String,
    pub sub_size: f64,
    pub sub_color: String,
    pub sub_bg: f64,
    pub sub_pos: f64,
    pub sub_delay: f64,
    pub hwdec: String,
    pub normalize: bool,
    /// How the picture is scaled to the window: "fast", "balanced" or "best".
    /// libplacebo renders every frame at the window size, so a 1080 source on
    /// a 4K display is being scaled whatever this says; this chooses which
    /// scaler does it instead of leaving it to a default.
    pub upscale: String,
    /// A detail-reconstruction shader stage: "off", "anime" or "gentle".
    /// These are vendored Anime4K hooks (MIT); they rebuild edges that
    /// compression destroyed, which is not the same thing as inventing
    /// resolution, and the preset is named by what it does.
    pub shader: String,
}

impl Default for NativeOptions {
    fn default() -> Self {
        NativeOptions {
            speed: 1.0,
            volume: 100.0,
            mute: false,
            alang: String::new(),
            slang: String::new(),
            sub_size: 100.0,
            sub_color: "#F2EEEE".to_string(),
            sub_bg: 72.0,
            sub_pos: -4.0,
            sub_delay: 0.0,
            hwdec: "auto".to_string(),
            normalize: false,
            upscale: "balanced".to_string(),
            shader: "off".to_string(),
        }
    }
}

/// What a `script-message` from the bar looks like once it reaches the app.
#[derive(Clone, serde::Serialize)]
struct MpvMessage {
    name: String,
    arg: String,
}

#[repr(C)]
struct MpvEventClientMessage {
    num_args: c_int,
    args: *mut *mut c_char,
}

#[derive(Clone, Copy)]
struct Api {
    create: unsafe extern "C" fn() -> Handle,
    initialize: unsafe extern "C" fn(Handle) -> c_int,
    set_option_string: unsafe extern "C" fn(Handle, *const c_char, *const c_char) -> c_int,
    set_property: unsafe extern "C" fn(Handle, *const c_char, c_int, *mut c_void) -> c_int,
    command: unsafe extern "C" fn(Handle, *const *const c_char) -> c_int,
    observe_property: unsafe extern "C" fn(Handle, u64, *const c_char, c_int) -> c_int,
    request_log_messages: unsafe extern "C" fn(Handle, *const c_char) -> c_int,
    wait_event: unsafe extern "C" fn(Handle, f64) -> *mut MpvEvent,
    terminate_destroy: unsafe extern "C" fn(Handle),
    get_property_string: unsafe extern "C" fn(Handle, *const c_char) -> *mut c_char,
    free: unsafe extern "C" fn(*mut c_void),
}

struct SendMpvHandle(Handle);
unsafe impl Send for SendMpvHandle {}
impl SendMpvHandle {
    fn into_raw(self) -> Handle { self.0 }
}

struct Session {
    handle: Handle,
    api: Api,
    container: Hwnd,
    /// The main window: owner of the video window, and the origin the
    /// client rectangle JS sends is converted from.
    owner: Hwnd,
    stop: std::sync::Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
    /// The WH_MOUSE_LL thread (HTML-row controls only) and its id, so
    /// stop can post WM_QUIT and join it. None in native-bar mode.
    hook_thread: Option<std::thread::JoinHandle<()>>,
    hook_tid: u32,
}

unsafe impl Send for Session {}

static SESSION: OnceLock<Mutex<Option<Session>>> = OnceLock::new();
fn slot() -> &'static Mutex<Option<Session>> {
    SESSION.get_or_init(|| Mutex::new(None))
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn cs(s: &str) -> CString {
    CString::new(s.replace('\0', "")).unwrap_or_else(|_| CString::new("").unwrap())
}

/// The resource directory Tauri resolves for this app, recorded once at
/// startup by lib.rs. On Windows that is the install directory, so the
/// bundled DLL and Mivo.exe sit together; the extra candidates below also
/// cover a build that nests resources one level down.
static RESOURCE_DIR: OnceLock<String> = OnceLock::new();

pub fn set_resource_dir(dir: String) {
    let _ = RESOURCE_DIR.set(dir);
}

/// Where the DLL may live, in the order tried. The exe directory first:
/// a DLL placed by hand there keeps working, and the installer puts the
/// bundled one in the same place.
fn dll_candidates() -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut add = |p: String| {
        if !out.contains(&p) {
            out.push(p);
        }
    };
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            add(dir.join("libmpv-2.dll").to_string_lossy().into_owned());
            add(dir.join("resources").join("libmpv-2.dll").to_string_lossy().into_owned());
        }
    }
    if let Some(dir) = RESOURCE_DIR.get() {
        let dir = std::path::PathBuf::from(dir);
        add(dir.join("libmpv-2.dll").to_string_lossy().into_owned());
        add(dir.join("resources").join("libmpv-2.dll").to_string_lossy().into_owned());
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        add(format!("{appdata}\\Mivo\\libmpv-2.dll"));
    }
    add("libmpv-2.dll".to_string());
    out
}

/// Mivo's own player bar, compiled into the binary. mpv loads it as a
/// Lua script and draws it over the picture through its own OSD overlay:
/// no second window, no compositing, no new dependency, and the same
/// script on every machine.
/// Where the vendored shader hooks live once the installer has run.
fn shader_dir() -> Option<std::path::PathBuf> {
    if let Some(dir) = RESOURCE_DIR.get() {
        let direct = std::path::PathBuf::from(dir).join("shaders");
        if direct.is_dir() {
            return Some(direct);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let beside = dir.join("shaders");
            if beside.is_dir() {
                return Some(beside);
            }
        }
    }
    None
}

/// The files a preset needs, or None when any of them is missing. A preset
/// that cannot load is never half-applied.
fn shader_files(preset: &str) -> Option<Vec<String>> {
    let names: &[&str] = match preset {
        "anime" => &["Anime4K_Clamp_Highlights.glsl", "Anime4K_Restore_CNN_M.glsl"],
        "gentle" => &["Anime4K_Clamp_Highlights.glsl", "Anime4K_Restore_CNN_Soft_M.glsl"],
        _ => return None,
    };
    let dir = shader_dir()?;
    let mut out = Vec::new();
    for name in names {
        let path = dir.join(name);
        if !path.is_file() {
            return None;
        }
        out.push(path.to_string_lossy().into_owned());
    }
    Some(out)
}

/// Which presets this install can actually run, for the Settings row: a
/// preset with no files is offered as unavailable rather than silently doing
/// nothing when it is picked.
#[derive(Clone, serde::Serialize)]
pub struct ShaderPresets {
    pub dir: String,
    pub anime: bool,
    pub gentle: bool,
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub fn mpv_shader_presets() -> ShaderPresets {
    ShaderPresets {
        dir: shader_dir().map(|d| d.to_string_lossy().into_owned()).unwrap_or_default(),
        anime: shader_files("anime").is_some(),
        gentle: shader_files("gentle").is_some(),
    }
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub fn mpv_shader_presets() -> ShaderPresets {
    ShaderPresets { dir: String::new(), anime: false, gentle: false }
}

#[cfg(target_os = "windows")]
const MIVO_BAR_LUA: &str = include_str!("mivo_bar.lua");

/// The static faces the bar names by family. libass selects a face by name
/// and cannot read woff2 or a weight axis, so each weight ships as its own
/// TTF; fonts/OFL.txt carries their licences.
#[cfg(target_os = "windows")]
const BAR_FONTS: [(&str, &[u8]); 5] = [
    ("MivoDisplay-Regular.ttf", include_bytes!("fonts/MivoDisplay-Regular.ttf")),
    ("MivoText-Regular.ttf", include_bytes!("fonts/MivoText-Regular.ttf")),
    ("MivoTextBold-Regular.ttf", include_bytes!("fonts/MivoTextBold-Regular.ttf")),
    ("MivoTextBlack-Regular.ttf", include_bytes!("fonts/MivoTextBlack-Regular.ttf")),
    ("MivoArabic-Regular.ttf", include_bytes!("fonts/MivoArabic-Regular.ttf")),
];

/// mpv reads scripts from a file and fonts from a directory, so the
/// compiled-in bar is written out under the temp directory on every play.
/// Forward slashes because both paths are handed to mpv as option strings.
#[cfg(target_os = "windows")]
fn write_bar_script() -> Option<(String, Option<String>)> {
    let dir = std::env::temp_dir().join("mivo-bar");
    std::fs::create_dir_all(&dir).ok()?;
    let path = dir.join("mivo_bar.lua");
    std::fs::write(&path, MIVO_BAR_LUA).ok()?;
    let font_dir = dir.join("fonts");
    let mut fonts = None;
    if std::fs::create_dir_all(&font_dir).is_ok() {
        let mut wrote = true;
        for (name, bytes) in BAR_FONTS.iter() {
            let target = font_dir.join(name);
            let same = std::fs::read(&target)
                .map(|have| have == *bytes)
                .unwrap_or(false);
            if !same && std::fs::write(&target, bytes).is_err() {
                wrote = false;
                break;
            }
        }
        if wrote {
            fonts = Some(font_dir.to_string_lossy().replace('\\', "/"));
        }
    }
    Some((path.to_string_lossy().replace('\\', "/"), fonts))
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub fn mpv_dll_path() -> Option<String> {
    dll_candidates().into_iter()
        .find(|path| std::path::Path::new(path).is_file())
}

#[cfg(target_os = "windows")]
unsafe fn load_api() -> Result<(Handle, Api), String> {
    use std::mem::transmute;
    let mut module: Handle = ptr::null_mut();
    let mut tried = Vec::new();
    for path in dll_candidates() {
        tried.push(path.clone());
        let w = wide(&path);
        module = win::LoadLibraryW(w.as_ptr());
        if !module.is_null() {
            break;
        }
    }
    if module.is_null() {
        // Two different failures, and the app says which one: a file that
        // is not there is a broken install, a file that is there but will
        // not load is a wrong-architecture or missing-dependency DLL.
        return Err(match tried.iter().find(|p| std::path::Path::new(p).is_file()) {
            Some(path) => format!("load-failed: {path} is there but Windows would not load it"),
            None => format!(
                "missing-dll: libmpv-2.dll was not found (tried {})",
                tried.join(" | ")
            ),
        });
    }
    let get = |name: &str| -> Result<*mut c_void, String> {
        let p = win::GetProcAddress(module, cs(name).as_ptr());
        if p.is_null() { Err(format!("libmpv is missing {name}")) } else { Ok(p) }
    };
    // Resolve all symbols before creating a handle. Initialization is left
    // to mpv_play, after wid and every startup option have been set.
    let api = Api {
        create: transmute(get("mpv_create")?),
        initialize: transmute(get("mpv_initialize")?),
        set_option_string: transmute(get("mpv_set_option_string")?),
        set_property: transmute(get("mpv_set_property")?),
        command: transmute(get("mpv_command")?),
        observe_property: transmute(get("mpv_observe_property")?),
        request_log_messages: transmute(get("mpv_request_log_messages")?),
        wait_event: transmute(get("mpv_wait_event")?),
        terminate_destroy: transmute(get("mpv_terminate_destroy")?),
        get_property_string: transmute(get("mpv_get_property_string")?),
        free: transmute(get("mpv_free")?),
    };
    let handle = (api.create)();
    if handle.is_null() {
        return Err("mpv_create returned null".to_string());
    }
    Ok((handle, api))
}


#[cfg(target_os = "windows")]
static POINTER_SINK: OnceLock<Mutex<Option<tauri::WebviewWindow>>> = OnceLock::new();
#[cfg(target_os = "windows")]
static POINTER_IDLE: AtomicBool = AtomicBool::new(false);
#[cfg(target_os = "windows")]
#[derive(Clone, serde::Serialize)]
#[serde(rename_all="camelCase")]
struct MpvPointer { kind: String, x_frac: f64, y_frac: f64, delta: i32 }
#[cfg(target_os="windows")]
fn pointer_sink() -> &'static Mutex<Option<tauri::WebviewWindow>> {
    POINTER_SINK.get_or_init(|| Mutex::new(None))
}
#[cfg(target_os="windows")]
unsafe fn forward_pointer(_h: Hwnd, m: u32, _w: usize, _l: isize) -> bool {
    // WM_SETCURSOR only: hide the cursor over the picture while the
    // controls are idle. Mouse activity itself is the hook's job.
    if m == 0x0020 && POINTER_IDLE.load(Ordering::SeqCst) {
        win::SetCursor(0);
        return true;
    }
    false
}

/// The picture rectangle in screen coordinates, cached in atomics so
/// the hook proc filters with plain loads: no syscall, no allocation
/// before an event is known to be ours. mpv_place keeps it current
/// (resize, fullscreen, scroll, window move all re-place); a hidden
/// picture (dialog up) is an empty rectangle. The rectangle alone
/// is NOT the gate: it is a screen area, and another app (or Mivo
/// minimised, or a dialog) can sit over that area while the hook —
/// system-wide by necessity — still sees the clicks. The proc
/// therefore also asks WindowFromPoint whether the picture window
/// is really the topmost window at the point (picture_is_topmost).
#[cfg(target_os = "windows")]
static HOOK_RECT: [std::sync::atomic::AtomicI32; 4] = [
    std::sync::atomic::AtomicI32::new(0), std::sync::atomic::AtomicI32::new(0),
    std::sync::atomic::AtomicI32::new(0), std::sync::atomic::AtomicI32::new(0),
];
#[cfg(target_os = "windows")]
static HOOK_ACTIVE: AtomicBool = AtomicBool::new(false);
/// Install failed, timed out, or the hook thread died: controls
/// fail open. mpv_cursor refuses to idle-hide while this is set,
/// and JS keeps the row up on the hook-failed event.
#[cfg(target_os = "windows")]
static HOOK_FAILED: AtomicBool = AtomicBool::new(false);
/// The container window the picture lives in, for the topmost
/// check. 0 when no hook is armed.
#[cfg(target_os = "windows")]
static HOOK_CONTAINER: std::sync::atomic::AtomicI64 =
    std::sync::atomic::AtomicI64::new(0);
/// One generation per start_mouse_hook. The proc slot is gen % 4,
/// so a hook that installs late (after its start timed out and a
/// new play armed a new hook) is gated off by its slot even though
/// HOOK_ACTIVE is true again for the new play — two live hooks
/// would double every click into a double-click. Four slots make
/// the collision need four starts while one thread is still stuck
/// before installing; the reaper quits it long before that.
#[cfg(target_os = "windows")]
static HOOK_GENERATION: std::sync::atomic::AtomicU64 =
    std::sync::atomic::AtomicU64::new(0);
/// Last forwarded move, as MSLLHOOKSTRUCT.time + 1 (0 = none yet).
/// The message's own tick, not the wall clock: SystemTime can step
/// backwards (NTP, manual change) and freeze the throttle, and
/// reading it is a syscall the proc does not need. u32 tick wraps
/// every ~49 days; wrapping_sub keeps the comparison right.
#[cfg(target_os = "windows")]
static LAST_MOVE_TICK: std::sync::atomic::AtomicU64 =
    std::sync::atomic::AtomicU64::new(0);
#[cfg(target_os = "windows")]
fn set_hook_rect(left: i32, top: i32, w: i32, h: i32) {
    HOOK_RECT[0].store(left, Ordering::SeqCst);
    HOOK_RECT[1].store(top, Ordering::SeqCst);
    HOOK_RECT[2].store(left + w.max(0), Ordering::SeqCst);
    HOOK_RECT[3].store(top + h.max(0), Ordering::SeqCst);
}
/// The last client rect JS placed the picture at (x, y, w, h).
/// w <= 0 means JS hid it (dialog/panel) and nothing may reshow
/// it. The event thread re-places the container from this rect
/// when the owner window moves: an owned top-level window does
/// not follow its owner, and JS onMoved alone left the picture
/// behind (run 51780273590: container=missing after a move).
#[cfg(target_os = "windows")]
static PLACED_RECT: [std::sync::atomic::AtomicI32; 4] = [
    std::sync::atomic::AtomicI32::new(0), std::sync::atomic::AtomicI32::new(0),
    std::sync::atomic::AtomicI32::new(0), std::sync::atomic::AtomicI32::new(0),
];
#[cfg(target_os = "windows")]
fn set_placed_rect(x: i32, y: i32, w: i32, h: i32) {
    PLACED_RECT[0].store(x, Ordering::SeqCst);
    PLACED_RECT[1].store(y, Ordering::SeqCst);
    PLACED_RECT[2].store(w, Ordering::SeqCst);
    PLACED_RECT[3].store(h, Ordering::SeqCst);
}
/// Last screen origin the container was placed at, shared by the
/// synchronous window-event path and the event-thread tick.
#[cfg(target_os = "windows")]
static FOLLOW_ORIGIN: [std::sync::atomic::AtomicI32; 2] = [
    std::sync::atomic::AtomicI32::new(0),
    std::sync::atomic::AtomicI32::new(0),
];
#[cfg(target_os = "windows")]
static FOLLOW_SET: AtomicBool = AtomicBool::new(false);
/// Re-place the container at the placed client rect if the owner
/// has moved since the last placement. Called synchronously from
/// the app's own window Moved/Resized events (WM_MOVE/WM_SIZE on
/// our window, our thread — no cross-thread subclass, which
/// Windows refuses) so a drag does not trail, and again on the
/// mpv event thread's 100 ms tick as the safety net for anything
/// the messages miss. A no-op when nothing moved, when JS hid
/// the picture, or while the owner is minimised (the owned
/// window hides with it and the restore move re-places it).
#[cfg(target_os = "windows")]
unsafe fn follow_owner(container: Hwnd, owner: Hwnd) {
    let x = PLACED_RECT[0].load(Ordering::SeqCst);
    let y = PLACED_RECT[1].load(Ordering::SeqCst);
    let w = PLACED_RECT[2].load(Ordering::SeqCst);
    let h = PLACED_RECT[3].load(Ordering::SeqCst);
    if w <= 0 || h <= 0 || container == 0 || owner == 0 { return; }
    if win::IsIconic(owner) != 0 { return; }
    let origin = to_screen(owner, x, y);
    let last = if FOLLOW_SET.load(Ordering::SeqCst) {
        Some((FOLLOW_ORIGIN[0].load(Ordering::SeqCst),
              FOLLOW_ORIGIN[1].load(Ordering::SeqCst)))
    } else { None };
    if last == Some(origin)
        && win::IsWindowVisible(container) != 0 { return; }
    let moved = last.is_some() && last != Some(origin);
    FOLLOW_ORIGIN[0].store(origin.0, Ordering::SeqCst);
    FOLLOW_ORIGIN[1].store(origin.1, Ordering::SeqCst);
    FOLLOW_SET.store(true, Ordering::SeqCst);
    win::ShowWindow(container, 8); // SW_SHOWNA
    set_hook_rect(origin.0, origin.1, w, h);
    win::SetWindowPos(container, 0, origin.0, origin.1, w, h,
        0x0004 | 0x0010); // SWP_NOZORDER | SWP_NOACTIVATE
    if moved {
        crate::log_line("mpv-pointer", &format!(
            "container-follow x={} y={} w={w} h={h}", origin.0, origin.1));
    }
}
/// Synchronous follow for the app window's Moved/Resized events.
#[cfg(target_os = "windows")]
pub fn follow_owner_now() {
    if let Ok(guard) = slot().try_lock() {
        if let Some(session) = guard.as_ref() {
            unsafe { follow_owner(session.container, session.owner); }
        }
    }
}
#[cfg(not(target_os = "windows"))]
pub fn follow_owner_now() {}
/// Diagnostic only: how many pointer events the hook has emitted this
/// play, per kind (move, down, up, rightdown, wheel). Nothing in the
/// player reads these; the proof harness reads the throttled log lines
/// deliver_pointer writes from them to tell "the hook never fired" from
/// "the hook fired and the page ignored it" — the two failures look
/// identical from a clock that did not stop. Counters are plain atomic
/// adds; logging is throttled in deliver_pointer, off the hook thread.
#[cfg(target_os = "windows")]
static POINTER_EMITS: [std::sync::atomic::AtomicU64; 5] = [
    std::sync::atomic::AtomicU64::new(0), std::sync::atomic::AtomicU64::new(0),
    std::sync::atomic::AtomicU64::new(0), std::sync::atomic::AtomicU64::new(0),
    std::sync::atomic::AtomicU64::new(0),
];
/// Events the bounded queue refused (full) this play. Diagnostic.
#[cfg(target_os = "windows")]
static POINTER_DROPPED: std::sync::atomic::AtomicU64 =
    std::sync::atomic::AtomicU64::new(0);
#[cfg(target_os = "windows")]
fn pointer_kind_index(kind: &str) -> Option<usize> {
    match kind {
        "move" => Some(0), "down" => Some(1), "up" => Some(2),
        "rightdown" => Some(3), "wheel" => Some(4),
        _ => None,
    }
}
#[cfg(target_os = "windows")]
fn reset_pointer_emits() {
    for counter in POINTER_EMITS.iter() {
        counter.store(0, Ordering::Relaxed);
    }
    POINTER_DROPPED.store(0, Ordering::Relaxed);
}
/// One pointer event on its way to the page. Copy, no allocation:
/// the hook proc builds it on the stack and try_sends it.
#[cfg(target_os = "windows")]
#[derive(Clone, Copy)]
struct PointerEvent {
    kind: &'static str, x_frac: f64, y_frac: f64, delta: i32,
}
/// The emit path, off the hook thread. Tauri's emit and the log
/// file are both unbounded-latency work; doing either inside the
/// low-level proc risks exceeding LowLevelHooksTimeout, after
/// which Windows silently removes the hook and the controls can
/// never wake again — with no failure signal anywhere. So the
/// proc only try_sends into this bounded queue and a dedicated
/// emitter thread counts, logs and emits. The queue is sized far
/// beyond the throttled move rate; a full queue drops (counted),
/// it never blocks the proc.
#[cfg(target_os = "windows")]
static POINTER_QUEUE: OnceLock<
    std::sync::mpsc::SyncSender<PointerEvent>> = OnceLock::new();
#[cfg(target_os = "windows")]
fn pointer_queue() -> &'static std::sync::mpsc::SyncSender<PointerEvent> {
    POINTER_QUEUE.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::sync_channel::<PointerEvent>(256);
        // If the emitter cannot spawn, rx drops with the closure
        // and every try_send reports Disconnected, which the send
        // paths below turn into fail-open + direct delivery.
        let _ = std::thread::Builder::new()
            .name("mivo-pointer-emit".to_string())
            .spawn(move || {
                while let Ok(event) = rx.recv() {
                    // One bad emit must not kill the only path
                    // picture clicks have to the page.
                    let _ = std::panic::catch_unwind(
                        std::panic::AssertUnwindSafe(
                            || deliver_pointer(event)));
                }
            });
        tx
    })
}
/// Count, log (throttled) and emit one event. Runs on the emitter
/// thread, or directly from a non-hook caller when the queue
/// refused the event — never inside the hook proc on the normal
/// path.
#[cfg(target_os = "windows")]
fn deliver_pointer(event: PointerEvent) {
    let PointerEvent { kind, x_frac, y_frac, delta } = event;
    // Count first, log throttled: a click (down/up) is rare and is the
    // event the harness judges, so each one logs; moves and wheel are
    // counted and logged only on the first emit and every hundredth,
    // so a hand sweeping the picture cannot flood crash.log.
    // Fractions only, never screen coordinates.
    if let Some(index) = pointer_kind_index(kind) {
        let kind_count = POINTER_EMITS[index]
            .fetch_add(1, Ordering::Relaxed) + 1;
        let total: u64 = POINTER_EMITS.iter()
            .map(|counter| counter.load(Ordering::Relaxed)).sum();
        if kind == "down" || kind == "up" || total == 1 || total % 100 == 0 {
            crate::log_line("mpv-pointer", &format!(
                "emit kind={kind} count={total} kindCount={kind_count} \
                 xFrac={:.3} yFrac={:.3}",
                x_frac.clamp(0.0, 1.0), y_frac.clamp(0.0, 1.0)));
        }
    }
    let window = pointer_sink().lock().ok().and_then(|g| g.clone());
    if let Some(window) = window {
        use tauri::Emitter;
        let _ = window.emit("mivo://mpv-pointer", MpvPointer {
            kind: kind.to_string(),
            x_frac: x_frac.clamp(0.0, 1.0),
            y_frac: y_frac.clamp(0.0, 1.0),
            delta,
        });
    }
}
/// The hook proc's send: try_send only, never a lock, never IO.
/// A full queue drops the event (counted). A disconnected queue
/// means the emitter thread is gone; fail open once and deliver
/// the hook-failed event directly — that one synchronous emit is
/// the price of the page ever learning the hook is dead.
#[cfg(target_os = "windows")]
fn queue_pointer(kind: &'static str, x_frac: f64, y_frac: f64, delta: i32) {
    let event = PointerEvent { kind, x_frac, y_frac, delta };
    match pointer_queue().try_send(event) {
        Ok(()) => {}
        Err(std::sync::mpsc::TrySendError::Full(_)) => {
            POINTER_DROPPED.fetch_add(1, Ordering::Relaxed);
        }
        Err(std::sync::mpsc::TrySendError::Disconnected(_)) => {
            if !HOOK_FAILED.swap(true, Ordering::SeqCst) {
                POINTER_IDLE.store(false, Ordering::SeqCst);
                deliver_pointer(PointerEvent {
                    kind: "hook-failed", x_frac: 0.5, y_frac: 0.5,
                    delta: 0,
                });
            }
        }
    }
}
/// Send from outside the hook (install failure, timeout, thread
/// death). The event must not be dropped — it is the fail-open
/// signal — so a refused queue falls back to direct delivery;
/// the caller is not on a hook deadline.
#[cfg(target_os = "windows")]
fn emit_pointer(kind: &'static str, x_frac: f64, y_frac: f64, delta: i32) {
    let event = PointerEvent { kind, x_frac, y_frac, delta };
    if pointer_queue().try_send(event).is_err() {
        deliver_pointer(event);
    }
}
/// Is the picture really the window under this screen point?
/// WindowFromPoint names the topmost window there; the click is
/// ours only if walking its parent/owner chain reaches the
/// container (mpv's presentation child is inside it, or owned by
/// it). Another app over the rect, Mivo minimised (the owned
/// container hides with it), or Mivo's own dialog/panel on top
/// all name some other window and the event is not forwarded —
/// rectangle-only filtering let all of those pause the film.
/// A handful of syscalls, only for events already inside the
/// rect (moves already throttled), on the hook thread.
#[cfg(target_os = "windows")]
unsafe fn picture_is_topmost(x: i32, y: i32) -> bool {
    let container = HOOK_CONTAINER.load(Ordering::Relaxed) as Hwnd;
    if container == 0 {
        return false;
    }
    let mut hit = win::WindowFromPoint(win::Point { x, y });
    for _ in 0..16 {
        if hit == 0 {
            return false;
        }
        if hit == container {
            return true;
        }
        hit = win::GetParent(hit);
    }
    false
}
/// WH_MOUSE_LL proc body, one slot per generation (see
/// HOOK_GENERATION). Runs on the hook thread for every mouse event
/// in the system while a native play with HTML controls is up, so
/// the filter is the cheapest possible: code, active flag, slot,
/// message kind, cached-rect test, move throttle, topmost test,
/// and only then a try_send. It never swallows an event (always
/// CallNextHookEx) and never logs a coordinate. A double-click
/// arrives as two up events, exactly as it did from the child
/// window; JS already synthesises dblclick from that, so the
/// meanings downstream are unchanged.
#[cfg(target_os = "windows")]
unsafe fn mouse_hook_proc_slot<const SLOT: u64>(
    code: c_int, w: usize, l: isize) -> isize {
    if code >= 0 && HOOK_ACTIVE.load(Ordering::Relaxed)
        && HOOK_GENERATION.load(Ordering::Relaxed) % 4 == SLOT {
        let kind = match w as u32 {
            0x0200 => Some("move"),      // WM_MOUSEMOVE
            0x0201 => Some("down"),      // WM_LBUTTONDOWN
            0x0202 => Some("up"),        // WM_LBUTTONUP
            0x0204 => Some("rightdown"), // WM_RBUTTONDOWN
            0x020A => Some("wheel"),     // WM_MOUSEWHEEL
            _ => None,
        };
        if let (Some(kind), true) = (kind, l != 0) {
            let info = &*(l as *const win::MsllHook);
            let left = HOOK_RECT[0].load(Ordering::Relaxed);
            let top = HOOK_RECT[1].load(Ordering::Relaxed);
            let right = HOOK_RECT[2].load(Ordering::Relaxed);
            let bottom = HOOK_RECT[3].load(Ordering::Relaxed);
            // Rect first: moves outside the picture (the common
            // case, system-wide) must not consume the throttle
            // slot a move inside it needs to wake the controls.
            if info.pt.x >= left && info.pt.x < right
                && info.pt.y >= top && info.pt.y < bottom {
                let mut forward = true;
                if kind == "move" {
                    let last = LAST_MOVE_TICK.load(Ordering::Relaxed);
                    if last != 0
                        && info.time.wrapping_sub((last - 1) as u32) < 50 {
                        forward = false;
                    } else {
                        LAST_MOVE_TICK.store(
                            info.time as u64 + 1, Ordering::Relaxed);
                    }
                }
                if forward && picture_is_topmost(info.pt.x, info.pt.y) {
                    queue_pointer(kind,
                        (info.pt.x - left) as f64 / (right - left).max(1) as f64,
                        (info.pt.y - top) as f64 / (bottom - top).max(1) as f64,
                        if kind == "wheel" {
                            ((info.mouse_data >> 16) & 0xffff) as i16 as i32
                        } else { 0 });
                }
            }
        }
    }
    win::CallNextHookEx(0, code, w, l)
}
#[cfg(target_os = "windows")]
unsafe extern "system" fn mouse_hook_proc_0(
    code: c_int, w: usize, l: isize) -> isize {
    mouse_hook_proc_slot::<0>(code, w, l)
}
#[cfg(target_os = "windows")]
unsafe extern "system" fn mouse_hook_proc_1(
    code: c_int, w: usize, l: isize) -> isize {
    mouse_hook_proc_slot::<1>(code, w, l)
}
#[cfg(target_os = "windows")]
unsafe extern "system" fn mouse_hook_proc_2(
    code: c_int, w: usize, l: isize) -> isize {
    mouse_hook_proc_slot::<2>(code, w, l)
}
#[cfg(target_os = "windows")]
unsafe extern "system" fn mouse_hook_proc_3(
    code: c_int, w: usize, l: isize) -> isize {
    mouse_hook_proc_slot::<3>(code, w, l)
}
#[cfg(target_os = "windows")]
fn hook_proc_for(
    generation: u64,
) -> Option<unsafe extern "system" fn(c_int, usize, isize) -> isize> {
    match generation % 4 {
        0 => Some(mouse_hook_proc_0),
        1 => Some(mouse_hook_proc_1),
        2 => Some(mouse_hook_proc_2),
        _ => Some(mouse_hook_proc_3),
    }
}
/// Install the hook on a dedicated thread with its own message loop:
/// WH_MOUSE_LL callbacks are delivered to the installing thread, and
/// a thread that does not pump messages gets its hook removed. The
/// mpv event thread and the Tauri command thread are both the wrong
/// home for it. Returns the thread to join at stop and its id for
/// the WM_QUIT post (0 when there is nothing to post to). Every
/// failure — install refused, install timed out, thread died
/// mid-play — fails open the same way: HOOK_FAILED, idle cursor
/// released, and a hook-failed pointer event JS turns into "never
/// idle-hide this play", with the reason in the log.
#[cfg(target_os = "windows")]
fn start_mouse_hook(container: Hwnd, sx: i32, sy: i32, w: i32, h: i32)
    -> (Option<std::thread::JoinHandle<()>>, u32) {
    let generation = HOOK_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    HOOK_CONTAINER.store(container as i64, Ordering::SeqCst);
    set_hook_rect(sx, sy, w, h);
    reset_pointer_emits();
    LAST_MOVE_TICK.store(0, Ordering::SeqCst);
    HOOK_FAILED.store(false, Ordering::SeqCst);
    HOOK_ACTIVE.store(true, Ordering::SeqCst);
    // (tid, installed, error, pumping): pumping says the thread is
    // in its message loop and a WM_QUIT post is safe and needed;
    // not pumping means it already unhooked and is exiting, and
    // posting to its id could hit a recycled thread.
    let (tx, rx) = std::sync::mpsc::channel::<(u32, bool, u32, bool)>();
    let thread = std::thread::spawn(move || unsafe {
        let tid = win::GetCurrentThreadId();
        // WH_MOUSE_LL = 14; dwThreadId 0 = system-wide, filtered to
        // the picture rect and topmost window in the proc.
        let hook = win::SetWindowsHookExW(14, hook_proc_for(generation),
            win::GetModuleHandleW(ptr::null()), 0);
        if hook == 0 {
            let err = win::GetLastError();
            let _ = tx.send((tid, false, err, false));
            return;
        }
        if HOOK_GENERATION.load(Ordering::SeqCst) != generation
            || !HOOK_ACTIVE.load(Ordering::SeqCst) {
            // Installed after its start already timed out (or a
            // stop raced it): unhook at once instead of pumping a
            // second, stale hook beside the next play's.
            win::UnhookWindowsHookEx(hook);
            let _ = tx.send((tid, true, 0, false));
            return;
        }
        let _ = tx.send((tid, true, 0, true));
        let mut msg = win::Msg { hwnd: 0, message: 0, w_param: 0,
            l_param: 0, time: 0, pt: win::Point { x: 0, y: 0 },
            private: 0 };
        // GetMessageW returns 0 on WM_QUIT (posted by mpv_stop), -1
        // on error; either ends the loop and unhooks below.
        while win::GetMessageW(&mut msg, 0, 0, 0) > 0 {}
        win::UnhookWindowsHookEx(hook);
        if HOOK_GENERATION.load(Ordering::SeqCst) == generation
            && HOOK_ACTIVE.load(Ordering::SeqCst) {
            // The loop ended while this play still wanted the hook:
            // GetMessage error, or Windows removed it and the loop
            // drained. Stop and timeout both clear HOOK_ACTIVE
            // first, so reaching here armed means death — fail
            // open instead of leaving controls that can never wake.
            HOOK_ACTIVE.store(false, Ordering::SeqCst);
            HOOK_FAILED.store(true, Ordering::SeqCst);
            POINTER_IDLE.store(false, Ordering::SeqCst);
            crate::log_line("mpv-pointer",
                "mouse hook thread exited unexpectedly; controls fail open, picture clicks will not pause");
            emit_pointer("hook-failed", 0.5, 0.5, 0);
        }
    });
    match rx.recv_timeout(std::time::Duration::from_millis(1000)) {
        Ok((tid, true, _, true)) => {
            crate::log_line("mpv-pointer",
                "mouse hook installed WH_MOUSE_LL (picture rect + topmost filter, fail-open on error)");
            (Some(thread), tid)
        }
        Ok((tid, false, err, _)) => {
            HOOK_ACTIVE.store(false, Ordering::SeqCst);
            HOOK_FAILED.store(true, Ordering::SeqCst);
            HOOK_CONTAINER.store(0, Ordering::SeqCst);
            POINTER_IDLE.store(false, Ordering::SeqCst);
            crate::log_line("mpv-pointer", &format!(
                "mouse hook FAILED to install (GetLastError={err}); controls fail open, picture clicks will not pause"));
            emit_pointer("hook-failed", 0.5, 0.5, 0);
            // The thread sent its report and exited; tid 0 so stop
            // never posts WM_QUIT to a possibly-recycled thread id.
            let _ = tid;
            (Some(thread), 0)
        }
        Ok((_, true, _, false)) => {
            // Installed into a generation that was already gone
            // and unhooked itself; this play has no hook.
            HOOK_ACTIVE.store(false, Ordering::SeqCst);
            HOOK_FAILED.store(true, Ordering::SeqCst);
            HOOK_CONTAINER.store(0, Ordering::SeqCst);
            POINTER_IDLE.store(false, Ordering::SeqCst);
            crate::log_line("mpv-pointer",
                "mouse hook installed late into a superseded generation; controls fail open");
            emit_pointer("hook-failed", 0.5, 0.5, 0);
            (Some(thread), 0)
        }
        Err(_) => {
            // The thread may still install late. Gate it off now —
            // ACTIVE false, empty rect, no container — so its proc
            // forwards nothing, and its slot keeps it gated even
            // after the next play re-arms HOOK_ACTIVE. Reap it when
            // it reports: a late hook left pumping would double
            // every pointer event on the next play.
            HOOK_ACTIVE.store(false, Ordering::SeqCst);
            HOOK_FAILED.store(true, Ordering::SeqCst);
            HOOK_CONTAINER.store(0, Ordering::SeqCst);
            set_hook_rect(0, 0, 0, 0);
            POINTER_IDLE.store(false, Ordering::SeqCst);
            crate::log_line("mpv-pointer",
                "mouse hook install timed out after 1000ms; controls fail open");
            emit_pointer("hook-failed", 0.5, 0.5, 0);
            std::thread::spawn(move || {
                if let Ok((tid, _, _, pumping)) = rx.recv() {
                    if pumping {
                        unsafe { win::PostThreadMessageW(tid, 0x0012, 0, 0); }
                    }
                }
                let _ = thread.join();
            });
            (None, 0)
        }
    }
}
/// Stop the hook thread: gate the proc off first, then WM_QUIT, then
/// join so the unhook has happened before the container is destroyed.
/// tid 0 means nothing to post to (install failed and the thread
/// exited, or it timed out and a reaper owns it); the gate above
/// already silences the proc, and dropping the handle of an exited
/// thread is not a leak.
#[cfg(target_os = "windows")]
fn stop_mouse_hook(thread: Option<std::thread::JoinHandle<()>>, tid: u32) {
    HOOK_ACTIVE.store(false, Ordering::SeqCst);
    HOOK_FAILED.store(false, Ordering::SeqCst);
    HOOK_CONTAINER.store(0, Ordering::SeqCst);
    set_hook_rect(0, 0, 0, 0);
    // Diagnostic summary, outside the hook: the whole play's emit
    // counts in one line, so a log whose throttled lines were rotated
    // away still says whether the picture pointer ever fired.
    let counts: Vec<u64> = POINTER_EMITS.iter()
        .map(|counter| counter.load(Ordering::Relaxed)).collect();
    let dropped = POINTER_DROPPED.load(Ordering::Relaxed);
    if counts.iter().sum::<u64>() > 0 || dropped > 0 {
        crate::log_line("mpv-pointer", &format!(
            "emit-summary total={} move={} down={} up={} rightdown={} wheel={} dropped={}",
            counts.iter().sum::<u64>(),
            counts[0], counts[1], counts[2], counts[3], counts[4],
            dropped));
        reset_pointer_emits();
    }
    if tid != 0 {
        unsafe { win::PostThreadMessageW(tid, 0x0012, 0, 0); } // WM_QUIT
        if let Some(t) = thread {
            let _ = t.join();
        }
    }
}

#[cfg(target_os = "windows")]
unsafe fn make_container(parent: Hwnd, x: i32, y: i32, w: i32, h: i32, click_through: bool) -> Hwnd {
    let instance = win::GetModuleHandleW(ptr::null());
    let class_name = wide("MivoNativeVideo");
    let class = win::WndClassW {
        style: 0x0002 | 0x0001 | 0x0008, // + CS_DBLCLKS
        wnd_proc: Some(win::wnd_proc),
        cls_extra: 0,
        wnd_extra: 0,
        instance,
        icon: 0,
        cursor: 0,
        background: 0,
        menu_name: ptr::null(),
        class_name: class_name.as_ptr(),
    };
    let _ = win::RegisterClassW(&class);
    // WS_POPUP | WS_VISIBLE | WS_CLIPCHILDREN with the main window as
    // owner, WS_EX_TOOLWINDOW so it never takes a taskbar button, and
    // WS_EX_NOACTIVATE so clicking the picture never steals keyboard
    // focus from the app: mouse messages still reach the window (the
    // bar is pointer-driven), activation does not.
    // A WS_CHILD here is painted under WebView2's composition surface
    // and never seen; an owned top-level window is above its owner.
    // x/y arrive as client coordinates and are converted by the caller.
    // HTML-row path: pointer activity over the picture is forwarded
    // to the webview by the WH_MOUSE_LL hook (mouse_hook_proc), since
    // mpv's child covers this container from its own thread and can
    // be neither subclassed nor seen from here. WS_EX_TRANSPARENT was
    // not a mechanism: it needs WS_EX_LAYERED and would not cover
    // mpv's child HWND anyway.
    let _ = click_through;
    let ex_style = 0x0000_0080 | 0x0800_0000;
    let hwnd = win::CreateWindowExW(
        ex_style, class_name.as_ptr(), ptr::null(),
        0x8000_0000 | 0x1000_0000 | 0x0200_0000,
        x, y, w, h, parent, 0, instance, ptr::null_mut());
    if hwnd != 0 {
        win::ShowWindow(hwnd, 5); // SW_SHOW
    }
    hwnd
}

/// Client rect (what JS measures) to screen rect (what a top-level
/// window is positioned by).
#[cfg(target_os = "windows")]
unsafe fn to_screen(owner: Hwnd, x: i32, y: i32) -> (i32, i32) {
    let mut point = win::Point { x, y };
    if win::ClientToScreen(owner, &mut point) != 0 {
        (point.x, point.y)
    } else {
        (x, y)
    }
}

#[cfg(target_os = "windows")]
fn mpv_parent_hwnd(window: &tauri::WebviewWindow) -> Result<i64, String> {
    let hwnd = window.hwnd().map_err(|e| format!("no window handle: {e}"))?;
    Ok(hwnd.0 as isize as i64)
}

/// Play a URL in a top-level window owned by the app window. `x/y/w/h`
/// are the player rectangle in the window's client coordinates; they are
/// converted to screen coordinates here, and only that rectangle is
/// covered.
#[cfg(target_os = "windows")]
#[tauri::command]
pub fn mpv_play(
    window: tauri::WebviewWindow,
    url: String,
    headers: Vec<(String, String)>,
    native_controls: bool,
    start: Option<f64>,
    x: i32, y: i32, w: i32, h: i32,
    options: Option<NativeOptions>,
) -> Result<String, String> {
    // libmpv is not the webview: a Tauri custom scheme exists only inside
    // WebView2, and mpv asks the OS to resolve that name, which fails, and
    // the play stops with -13. The same proxy is served on a loopback socket
    // for exactly this caller; if it did not bind, the URL is left alone.
    let url = crate::loopback::for_mpv(&url);
    let mut guard = slot().lock().map_err(|_| "native player lock poisoned".to_string())?;
    if guard.is_some() {
        return Err("native player already playing; stop it first".to_string());
    }
    let parent = mpv_parent_hwnd(&window)?;
    if !native_controls {
        if let Ok(mut sink) = pointer_sink().lock() { *sink = Some(window.clone()); }
    }
    unsafe {
        let (handle, api) = load_api()?;
        let (sx, sy) = to_screen(parent as Hwnd, x, y);
        set_placed_rect(x, y, w, h);
        let container = make_container(parent as Hwnd, sx, sy, w, h, !native_controls);
        if container == 0 {
            (api.terminate_destroy)(handle);
            return Err("could not create the video window".to_string());
        }
        // wid must be set before the file loads: mpv creates its own
        // child inside this one and owns presentation from there.
        let mut wid: i64 = container as i64;
        let rc = (api.set_property)(handle, cs("wid").as_ptr(), MPV_FORMAT_INT64,
                                    &mut wid as *mut i64 as *mut c_void);
        if rc < 0 {
            (api.terminate_destroy)(handle);
            win::DestroyWindow(container);
            return Err(format!("mpv rejected wid (rc={rc})"));
        }
        let opt = |k: &str, v: &str| {
            (api.set_option_string)(handle, cs(k).as_ptr(), cs(v).as_ptr());
        };
        opt("config", "no");
        opt("terminal", "no");
        // Diagnostics for a proof run: mpv's own log on stdout, off unless
        // something asks for it.
        if std::env::var("MIVO_MPV_LOG").is_ok() {
            opt("terminal", "yes");
            opt("msg-level", "all=v");
        }
        opt("vo", "gpu-next");
        opt("gpu-api", "d3d11"); // his machine has a driver; d3d11 is the safe one
        opt("keep-open", "no");
        // Settings the app owns, applied here so the native path honours the
        // same rows the HTML5 path does. Anything left at its default is not
        // written at all, so mpv keeps its own default rather than ours.
        let nopt = options.unwrap_or_default();
        opt("hwdec", if nopt.hwdec == "off" { "no" } else { "auto-safe" });
        if nopt.speed.is_finite() && (nopt.speed - 1.0).abs() > 0.001 {
            opt("speed", &format!("{:.2}", nopt.speed.clamp(0.25, 4.0)));
        }
        if nopt.volume.is_finite() {
            opt("volume", &format!("{:.0}", nopt.volume.clamp(0.0, 100.0)));
        }
        if nopt.mute { opt("mute", "yes"); }
        // "original" and "off" are the app's words for "no preference", not
        // language codes: only a two-letter code reaches mpv.
        let language = |raw: &str| -> Option<String> {
            let code = raw.trim().to_ascii_lowercase();
            if code.len() == 2 && code.chars().all(|c| c.is_ascii_alphabetic()) {
                Some(code)
            } else {
                None
            }
        };
        if let Some(code) = language(&nopt.alang) { opt("alang", &code); }
        if let Some(code) = language(&nopt.slang) { opt("slang", &code); }
        // Subtitle rendering: the five values the HTML5 path writes as CSS,
        // as mpv's own options. mpv's sub-font-size is 55 at the app's 100%.
        let size = if nopt.sub_size.is_finite() { nopt.sub_size.clamp(50.0, 200.0) } else { 100.0 };
        opt("sub-font-size", &format!("{:.0}", (55.0 * size / 100.0).round()));
        let colour = nopt.sub_color.trim();
        let hex = colour.len() == 7 && colour.starts_with('#')
            && colour[1..].chars().all(|c| c.is_ascii_hexdigit());
        if hex { opt("sub-color", colour); }
        let bg = if nopt.sub_bg.is_finite() { nopt.sub_bg.clamp(0.0, 100.0) } else { 72.0 };
        opt("sub-back-color", &format!("#{:02X}000000", (bg * 2.55).round() as u8));
        let line = if nopt.sub_pos.is_finite() { nopt.sub_pos.clamp(-12.0, 2.0) } else { -4.0 };
        opt("sub-pos", &format!("{:.0}", (100.0 + line * 4.0).clamp(0.0, 150.0)));
        if nopt.sub_delay.is_finite() && nopt.sub_delay.abs() > 0.001 {
            opt("sub-delay", &format!("{:.2}", nopt.sub_delay.clamp(-5.0, 5.0)));
        }
        if nopt.normalize {
            opt("af", "dynaudnorm");
        }
        // Output scaling, chosen rather than inherited. A 1080 film on a 4K
        // window is scaled by one of these on every frame; the profile decides
        // which one and how much it costs the GPU.
        match nopt.upscale.as_str() {
            "fast" => {
                opt("scale", "spline36");
                opt("cscale", "spline36");
                opt("dscale", "mitchell");
            }
            "best" => {
                opt("scale", "ewa_lanczossharp");
                opt("cscale", "ewa_lanczossoft");
                opt("dscale", "mitchell");
                opt("deband", "yes");
            }
            _ => {
                opt("scale", "lanczos");
                opt("cscale", "lanczos");
                opt("dscale", "mitchell");
            }
        }
        // The window is the render target; dithering at the panel's depth is
        // what keeps a scaled gradient from banding.
        opt("dither-depth", "auto");
        // A detail-reconstruction stage, off unless asked for. The files are
        // vendored in the bundle, so this is a local path and never a
        // download; if a file is not there the stage is not set at all and
        // the app is told, rather than drawing the row as if it were on.
        if let Some(files) = shader_files(&nopt.shader) {
            opt("glsl-shaders", &files.join(","));
        } else if nopt.shader != "off" {
            eprintln!("mivo-bar: shader preset {} has no files in the bundle", nopt.shader);
        }
        // Proof-only, and it cannot exist in a shipped build: the whole block
        // is compiled only with the `devtools-port` feature, which the
        // installer build does not enable (see the Windows workflow: the
        // bundle comes from `npm run build`, the proof exe from a separate
        // `cargo build --features devtools-port`). The picture proof needs a
        // picture, not sound, and a runner without an audio endpoint kills
        // playback before the bar can be shot. The audio gate keeps its own
        // run with real audio, and any shot taken this way says so.
        #[cfg(feature = "devtools-port")]
        if std::env::var("MIVO_PROOF_NULL_AUDIO").is_ok() {
            opt("ao", "null");
        }
        opt("input-vo-keyboard", if native_controls { "yes" } else { "no" }); // only when the native video has focus
        opt("input-default-bindings", if native_controls { "yes" } else { "no" });
        opt("input-cursor", if native_controls { "yes" } else { "no" }); // the bar needs pointer events
        // Mivo's own bar replaces mpv's OSC: same overlay, Mivo's controls.
        opt("osc", "no");
        // The bar is attached with the load-script command after init, not
        // with the --script option. The option was accepted under libmpv and
        // then loaded nothing: mpv went from "Waiting for scripts" straight
        // to "Done loading scripts" with the bar already on disk, twice.
        let bar_script = if native_controls { write_bar_script() } else { None };
        if let Some((_, Some(fonts))) = bar_script.as_ref() {
            // libass looks here for the families the bar names.
            opt("fonts-dir", fonts);
        }
        if !headers.is_empty() {
            // mpv wants one comma-separated field list. Values are
            // whatever the play path already sends upstream.
            let joined = headers.iter()
                .map(|(k, v)| format!("{k}: {}", v.replace(',', " ")))
                .collect::<Vec<_>>().join(",");
            opt("http-header-fields", &joined);
        }
        drop(opt);
        // mpv's own log, not only warnings. A GUI build has no console, so
        // a failure mpv explains and the app can only number ("mpv stopped
        // on error -13") is unreadable unless the explanation is written
        // down. The shader check below still reads the same lines.
        let _ = (api.request_log_messages)(handle, cs("info").as_ptr());
        let init_rc = (api.initialize)(handle);
        if init_rc < 0 {
            (api.terminate_destroy)(handle);
            win::DestroyWindow(container);
            return Err(format!("mpv_initialize failed (rc={init_rc})"));
        }
        // The app's clock, pause state and end-of-file come from mpv itself:
        // without them the resume point, the watched mark and "the film
        // ended" would all be invisible on the native path.
        for (name, format) in [
            ("time-pos", MPV_FORMAT_DOUBLE),
            ("duration", MPV_FORMAT_DOUBLE),
            ("pause", MPV_FORMAT_FLAG),
            ("eof-reached", MPV_FORMAT_FLAG),
            ("width", MPV_FORMAT_INT64),
            ("height", MPV_FORMAT_INT64),
            ("osd-width", MPV_FORMAT_INT64),
            ("osd-height", MPV_FORMAT_INT64),
            ("volume", MPV_FORMAT_DOUBLE),
            ("mute", MPV_FORMAT_FLAG),
            ("speed", MPV_FORMAT_DOUBLE),
            ("aid", MPV_FORMAT_STRING),
            ("sid", MPV_FORMAT_STRING),
            ("paused-for-cache", MPV_FORMAT_FLAG),
            ("demuxer-cache-time", MPV_FORMAT_DOUBLE),
            ("track-list/count", MPV_FORMAT_INT64),
        ] {
            let key = cs(name);
            let rc = (api.observe_property)(handle, 0, key.as_ptr(), format);
            if rc < 0 {
                eprintln!("mivo-bar: could not observe {name} (rc={rc})");
            }
        }
        // The script must be attached before the file is loaded, so it sees
        // file-loaded. A rejected command is not fatal: the picture plays,
        // it just has no bar.
        if let Some((path, _)) = bar_script.as_ref() {
            let cmd = cs("load-script");
            let arg = cs(path);
            let args = [cmd.as_ptr(), arg.as_ptr(), ptr::null()];
            let rc = (api.command)(handle, args.as_ptr());
            if std::env::var("MIVO_MPV_LOG").is_ok() {
                eprintln!("mivo-bar: load-script rc={rc} path={path}");
            }
        }
        // A title resumes where it was left. `start` is mpv's own option, so
        // the file opens at that position instead of seeking after the fact.
        if let Some(seconds) = start {
            if seconds > 0.0 {
                let key = cs("start");
                let mut value: f64 = seconds;
                let rc = (api.set_property)(handle, key.as_ptr(), MPV_FORMAT_DOUBLE,
                    &mut value as *mut f64 as *mut std::ffi::c_void);
                if rc < 0 {
                    eprintln!("mivo-bar: start position refused (rc={rc})");
                }
            }
        }
        // Pass the URL as a distinct argument. mpv_command_string parses
        // quoting; URLs with query parameters should not need escaping.
        let command = cs("loadfile");
        let url_arg = cs(&url);
        let command_args = [command.as_ptr(), url_arg.as_ptr(), ptr::null()];
        let rc = (api.command)(handle, command_args.as_ptr());
        if rc < 0 {
            (api.terminate_destroy)(handle);
            win::DestroyWindow(container);
            return Err(format!("mpv refused the URL (rc={rc})"));
        }
        let stop = std::sync::Arc::new(AtomicBool::new(false));
        let stop_thread = stop.clone();
        let thread_handle = SendMpvHandle(handle);
        let events_to = window.clone();
        let follow_container = container;
        let follow_owner_hwnd = parent as Hwnd;
        let thread = std::thread::spawn(move || {
            let handle = thread_handle.into_raw();
            // The thread that owns the handle also destroys it: mpv is
            // not safe to tear down from a command while its own event
            // loop is running, and this is the one place that can wait.
            let mut state = MpvState {
                time: 0.0, dur: 0.0, paused: false, eof: false, error: String::new(),
                w: 0, h: 0, out_w: 0, out_h: 0,
                volume: 100.0, mute: false, speed: 1.0,
                aid: String::new(), sid: String::new(),
                buffering: false, cache_time: 0.0, tracks: Vec::new(),
            };
            // One state event a second is enough for a resume point, and
            // far below the rate mpv changes time-pos at.
            let mut last_state = std::time::Instant::now()
                - std::time::Duration::from_secs(5);
            let mut ended = false;
            // One play's budget for mpv's own lines, see
            // MPV_LOG_LINES_PER_PLAY.
            let mut mpv_log_lines = 0usize;
            loop {
                if stop_thread.load(Ordering::SeqCst) {
                    break;
                }
                let ev = (api.wait_event)(handle, 0.1);
                // The container follows its owner from here, on
                // the 100 ms tick, whether or not JS heard the
                // move: dragging the app window must not strand
                // or lose the picture.
                follow_owner(follow_container, follow_owner_hwnd);
                if ev.is_null() {
                    continue;
                }
                if (*ev).event_id == MPV_EVENT_SHUTDOWN {
                    break;
                }
                if (*ev).event_id == MPV_EVENT_LOG_MESSAGE && !(*ev).data.is_null() {
                    let msg = &*((*ev).data as *const MpvEventLogMessage);
                    if !msg.text.is_null() {
                        let text = std::ffi::CStr::from_ptr(msg.text)
                            .to_string_lossy().into_owned();
                        // The reason a load failed is in here and nowhere
                        // else: mpv reports -13 as a number and explains it
                        // in its log. Signed URLs are cut at '?' first.
                        if mpv_log_lines < MPV_LOG_LINES_PER_PLAY {
                            mpv_log_lines += 1;
                            let level = if msg.level.is_null() { "info".to_string() }
                                else { std::ffi::CStr::from_ptr(msg.level)
                                    .to_string_lossy().into_owned() };
                            let line: String = text.chars().take(600).collect();
                            crate::log_line(&format!("mpv:{level}"),
                                &crate::loopback::redact(&crate::strip_url_query(&line)));
                            if mpv_log_lines == MPV_LOG_LINES_PER_PLAY {
                                crate::log_line("mpv",
                                    "log line budget reached for this play; further mpv lines are dropped");
                            }
                        }
                        let lower = text.to_ascii_lowercase();
                        let shader_problem = lower.contains("shader")
                            && (lower.contains("error") || lower.contains("fail")
                                || lower.contains("compile") || lower.contains("invalid"));
                        if shader_problem {
                            use tauri::Emitter;
                            let line = text.chars().take(240).collect::<String>();
                            let _ = events_to.emit("mivo://mpv-shader-failed", line);
                        }
                    }
                }
                if (*ev).event_id == MPV_EVENT_PROPERTY_CHANGE && !(*ev).data.is_null() {
                    let prop = &*((*ev).data as *const MpvEventProperty);
                    if !prop.name.is_null() && !prop.data.is_null() {
                        let name = std::ffi::CStr::from_ptr(prop.name)
                            .to_string_lossy().into_owned();
                        let as_double = || *(prop.data as *const f64);
                        let as_flag = || *(prop.data as *const i32) != 0;
                        let as_int = || *(prop.data as *const i64);
                        let mut immediate = false;
                        match name.as_str() {
                            "time-pos" => state.time = as_double(),
                            "duration" => state.dur = as_double(),
                            "pause" => {
                                let now = as_flag();
                                if now != state.paused {
                                    // One line naming the state it
                                    // changed to; the click gate reads
                                    // this instead of inferring from
                                    // pixels. Here, not in mivo_bar.lua:
                                    // the bar script is not loaded when
                                    // the app row is the controls.
                                    crate::log_line("native-pause",
                                        &format!("state={} at={:.1}",
                                            if now { "paused" } else { "playing" },
                                            state.time));
                                }
                                state.paused = now; immediate = true;
                            }
                            "eof-reached" => { state.eof = as_flag(); immediate = true; }
                            "width" => { state.w = as_int(); immediate = true; }
                            "height" => { state.h = as_int(); immediate = true; }
                            "osd-width" => { state.out_w = as_int(); immediate = true; }
                            "osd-height" => { state.out_h = as_int(); immediate = true; }
                            "volume" => { state.volume = as_double(); immediate = true; }
                            "mute" => { state.mute = as_flag(); immediate = true; }
                            "speed" => { state.speed = as_double(); immediate = true; }
                            "paused-for-cache" => { state.buffering = as_flag(); immediate = true; }
                            "demuxer-cache-time" => { state.cache_time = as_double(); }
                            "aid" | "sid" => {
                                let raw = *(prop.data as *const *const c_char);
                                let value = if raw.is_null() { String::new() }
                                    else { std::ffi::CStr::from_ptr(raw).to_string_lossy().into_owned() };
                                // Keep the track-list snapshot coherent
                                // with aid/sid: `selected` was read when
                                // the list was built, so after a switch
                                // it still named the old track and the
                                // panel checked two rows. JS treats
                                // aid/sid as authoritative; this keeps
                                // every other reader honest too.
                                let kind = if name == "aid" { "audio" } else { "sub" };
                                for track in state.tracks.iter_mut() {
                                    if track.kind == kind {
                                        track.selected =
                                            track.id.to_string() == value;
                                    }
                                }
                                if name == "aid" { state.aid = value; } else { state.sid = value; }
                                immediate = true;
                            }
                            "track-list/count" => {
                                let count = as_int().clamp(0, 64);
                                let mut tracks = Vec::new();
                                for i in 0..count {
                                    let get = |field: &str| -> String {
                                        let key = cs(&format!("track-list/{i}/{field}"));
                                        let raw = (api.get_property_string)(handle, key.as_ptr());
                                        if raw.is_null() { return String::new(); }
                                        let value = std::ffi::CStr::from_ptr(raw)
                                            .to_string_lossy().into_owned();
                                        (api.free)(raw as *mut c_void);
                                        value
                                    };
                                    tracks.push(MpvTrack {
                                        id: get("id").parse().unwrap_or(0),
                                        kind: get("type"), lang: get("lang"),
                                        title: get("title"), codec: get("codec"),
                                        selected: get("selected") == "yes",
                                        external: get("external") == "yes",
                                    });
                                }
                                state.tracks = tracks;
                                immediate = true;
                            }
                            _ => {}
                        }
                        if immediate || last_state.elapsed().as_millis() >= 900 {
                            last_state = std::time::Instant::now();
                            use tauri::Emitter;
                            let _ = events_to.emit("mivo://mpv-state", state.clone());
                        }
                    }
                }
                // A file that stops on an error must not look like a film
                // that ended: the app gets the reason and says it.
                if (*ev).event_id == MPV_EVENT_END_FILE && !(*ev).data.is_null() {
                    let end = &*((*ev).data as *const MpvEventEndFile);
                    if end.reason == MPV_END_FILE_REASON_ERROR {
                        state.error = format!("mpv stopped on error {}", end.error);
                    } else if end.reason == MPV_END_FILE_REASON_EOF {
                        state.eof = true;
                    }
                    if !ended {
                        ended = true;
                        use tauri::Emitter;
                        let _ = events_to.emit("mivo://mpv-state", state.clone());
                    }
                }
                // The bar talks to the app with `script-message`; mpv hands
                // those to us as client messages, and the webview is where the
                // app's own commands live.
                if (*ev).event_id == MPV_EVENT_CLIENT_MESSAGE && !(*ev).data.is_null() {
                    let msg = &*((*ev).data as *const MpvEventClientMessage);
                    if msg.num_args > 0 && !msg.args.is_null() {
                        let mut parts: Vec<String> = Vec::new();
                        for i in 0..msg.num_args as isize {
                            let p = *msg.args.offset(i);
                            if p.is_null() {
                                continue;
                            }
                            parts.push(std::ffi::CStr::from_ptr(p).to_string_lossy().into_owned());
                        }
                        if !parts.is_empty() {
                            let name = parts.remove(0);
                            let payload = MpvMessage { name, arg: parts.join(" ") };
                            use tauri::Emitter;
                            let _ = events_to.emit("mivo://mpv-message", payload);
                        }
                    }
                }
            }
            (api.terminate_destroy)(handle);
        });
        // HTML-row controls need picture pointer activity, and the
        // hook is the only mechanism that can see it (see wnd_proc).
        // Native-bar mode keeps mpv's own input and installs nothing.
        let (hook_thread, hook_tid) = if native_controls {
            (None, 0)
        } else {
            start_mouse_hook(container, sx, sy, w, h)
        };
        *guard = Some(Session { handle, api, container, owner: parent as Hwnd, stop, thread: Some(thread), hook_thread, hook_tid });
        Ok("playing".to_string())
    }
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub fn mpv_stop() -> Result<String, String> {
    POINTER_IDLE.store(false, Ordering::SeqCst);
    set_placed_rect(0, 0, 0, 0);
    let mut session = {
        let mut guard = slot().lock().map_err(|_| "native player lock poisoned".to_string())?;
        let Some(session) = guard.take() else {
            if let Ok(mut sink) = pointer_sink().lock() { *sink = None; }
            stop_mouse_hook(None, 0); // gate off, belt and braces
            return Ok("idle".to_string());
        };
        session
    };
    if let Ok(mut sink) = pointer_sink().lock() { *sink = None; }
    stop_mouse_hook(session.hook_thread.take(), session.hook_tid);
    session.stop.store(true, Ordering::SeqCst);
    if let Some(t) = session.thread.take() {
        let _ = t.join();
    }
    unsafe { win::DestroyWindow(session.container); }
    Ok("stopped".to_string())
}

/// Reposition the video rectangle, for a resize or a fullscreen toggle.
#[cfg(target_os = "windows")]
#[tauri::command]
pub fn mpv_place(x: i32, y: i32, w: i32, h: i32) -> Result<(), String> {
    let guard = slot().lock().map_err(|_| "native player lock poisoned".to_string())?;
    let Some(session) = guard.as_ref() else { return Err("nothing playing".to_string()) };
    unsafe {
        if w <= 0 || h <= 0 {
            // A dialog is up: HTML drawn under a top-level window is
            // invisible, so the picture hides until it closes. The
            // hook rect empties with it, so clicks on the dialog are
            // never read as picture clicks.
            set_placed_rect(0, 0, 0, 0);
            set_hook_rect(0, 0, 0, 0);
            win::ShowWindow(session.container, 0); // SW_HIDE
            return Ok(());
        }
        win::ShowWindow(session.container, 8); // SW_SHOWNA
        // SWP_NOZORDER | SWP_NOACTIVATE: never steal focus from the app.
        // Owned windows keep their z-order above the owner by themselves.
        let (sx, sy) = to_screen(session.owner, x, y);
        set_placed_rect(x, y, w, h);
        set_hook_rect(sx, sy, w, h);
        win::SetWindowPos(session.container, 0, sx, sy, w, h, 0x0004 | 0x0010);
    }
    Ok(())
}

#[cfg(target_os="windows")]
#[tauri::command]
pub fn mpv_cursor(idle: bool) {
    // Fail open: with no working hook there is no way to wake the
    // controls from the picture, so the cursor (and, in JS, the row)
    // must never idle-hide.
    POINTER_IDLE.store(idle && !HOOK_FAILED.load(Ordering::SeqCst),
        Ordering::SeqCst);
}
#[cfg(not(target_os="windows"))]
#[tauri::command]
pub fn mpv_cursor(_idle: bool) {}

/// One transport command from the app's own control row. The video window
/// covers only the picture now (1.8.189 covered the controls and every
/// click died on it), so the HTML row is the controls and it drives mpv
/// through this allowlist - never an arbitrary command string.
#[cfg(target_os = "windows")]
#[tauri::command]
pub fn mpv_command(name: String, arg: String) -> Result<String, String> {
    let numeric = |lo: f64, hi: f64| -> Result<String, String> {
        let v: f64 = arg.parse().map_err(|_| format!("native command {name} needs a number"))?;
        if !v.is_finite() || v < lo || v > hi {
            return Err(format!("native command {name} out of range {lo}..{hi}"));
        }
        Ok(arg.clone())
    };
    let track = |arg: &str| -> Result<String, String> {
        if arg == "no" { return Ok(arg.to_string()); }
        let v: i64 = arg.parse().map_err(|_| "track id must be no or a positive integer".to_string())?;
        if v <= 0 || v > 10000 { return Err("track id out of range".to_string()); }
        Ok(arg.to_string())
    };
    let owned_parts: Vec<String> = match name.as_str() {
        "pause" => vec!["cycle".into(), "pause".into()],
        "seek" => vec!["seek".into(), numeric(0.0, 86400.0)?, "absolute".into()],
        "seek-rel" => vec!["seek".into(), numeric(-3600.0, 3600.0)?, "relative".into()],
        "volume" => vec!["set".into(), "volume".into(), numeric(0.0, 100.0)?],
        "mute" => if arg == "yes" || arg == "no" {
            vec!["set".into(), "mute".into(), arg.clone()]
        } else { vec!["cycle".into(), "mute".into()] },
        "speed" => vec!["set".into(), "speed".into(), numeric(0.25, 4.0)?],
        "aid" => vec!["set".into(), "aid".into(), track(&arg)?],
        "sid" => vec!["set".into(), "sid".into(), track(&arg)?],
        "sub-delay" => vec!["set".into(), "sub-delay".into(), numeric(-30.0, 30.0)?],
        "audio-delay" => vec!["set".into(), "audio-delay".into(), numeric(-30.0, 30.0)?],
        "sub-add" | "audio-add" => {
            let ok = (arg.starts_with("https://") || arg.starts_with("http://")
                || (!arg.contains("://") && !arg.contains('\n') && !arg.contains('\r')))
                && arg.len() < 4096;
            if !ok { return Err("subtitle/audio source refused".to_string()); }
            vec![name.clone(), arg.clone(), "select".into()]
        }
        _ => return Err(format!("unknown native command {name}")),
    };
    let guard = slot().lock().map_err(|_| "native player lock poisoned".to_string())?;
    let Some(session) = guard.as_ref() else { return Err("nothing playing".to_string()) };
    let api = session.api;
    let owned: Vec<_> = owned_parts.iter().map(|p| cs(p)).collect();
    let mut args: Vec<*const std::ffi::c_char> = owned.iter().map(|c| c.as_ptr()).collect();
    args.push(ptr::null());
    let rc = unsafe { (api.command)(session.handle, args.as_ptr()) };
    if rc < 0 { return Err(format!("mpv refused {name} (rc={rc})")); }
    Ok("sent".to_string())
}

/// Send one `script-message-to mivo_bar` line, which is how the app hands the
/// bar data it owns: the quality list, the UI language, a panel to open.
#[cfg(target_os = "windows")]
#[tauri::command]
pub fn mpv_send(name: String, arg: String) -> Result<String, String> {
    let guard = slot().lock().map_err(|_| "native player lock poisoned".to_string())?;
    let Some(session) = guard.as_ref() else { return Err("nothing playing".to_string()) };
    let api = session.api;
    unsafe {
        let cmd = cs("script-message-to");
        let script = cs("mivo_bar");
        let key = cs(&name);
        let value = cs(&arg);
        let args = [cmd.as_ptr(), script.as_ptr(), key.as_ptr(), value.as_ptr(), ptr::null()];
        let rc = (api.command)(session.handle, args.as_ptr());
        if rc < 0 {
            return Err(format!("mpv refused the message (rc={rc})"));
        }
    }
    Ok("sent".to_string())
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub fn mpv_status() -> String {
    match slot().lock() {
        Ok(g) => if g.is_some() { "playing".to_string() } else { "idle".to_string() },
        Err(_) => "unknown".to_string(),
    }
}

// Non-Windows stubs so the crate still builds and the command list stays
// the same everywhere. They are never registered on a Windows build.
#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub fn mpv_play(_u: String, _headers: Vec<(String, String)>, _native_controls: bool, _start: Option<f64>, _x: i32, _y: i32, _w: i32, _height: i32, _options: Option<NativeOptions>)
    -> Result<String, String> {
    Err("the native player is Windows-only".to_string())
}
#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub fn mpv_stop() -> Result<String, String> {
    Err("the native player is Windows-only".to_string())
}
#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub fn mpv_place(_x: i32, _y: i32, _w: i32, _h: i32) -> Result<(), String> {
    Err("the native player is Windows-only".to_string())
}
#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub fn mpv_command(_name: String, _arg: String) -> Result<String, String> {
    Err("the native player is Windows-only".to_string())
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub fn mpv_send(_name: String, _arg: String) -> Result<String, String> {
    Err("the native player is Windows-only".to_string())
}
#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub fn mpv_status() -> String {
    "unsupported".to_string()
}
#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub fn mpv_dll_path() -> Option<String> {
    None
}

// What is knowingly missing, so nobody has to discover it: the app still
// gets no subtitle tracks or chapter list from mpv (the bar's own panel is
// the only subtitle control on the native path); no frame export yet, so
// the up-next card's still is not filled by the app; fullscreen is handled
// by re-placing the child window, not by mpv's own fullscreen; and the
// native path has no failover to another source when a stream dies - it
// says what failed and leaves the pick to the viewer.
