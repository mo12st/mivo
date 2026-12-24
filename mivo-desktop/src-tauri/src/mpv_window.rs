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
        pub fn GetClientRect(h: Hwnd, rect: *mut Rect) -> c_int;
        pub fn EnumChildWindows(h: Hwnd, cb: Option<unsafe extern "system" fn(Hwnd, isize) -> c_int>, lp: isize) -> c_int;
        pub fn SetCursor(cursor: isize) -> isize;
        pub fn GetClassNameW(h: Hwnd, name: *mut u16, max: c_int) -> c_int;
        pub fn LoadCursorW(instance: isize, name: *const u16) -> isize;
    }
    #[link(name = "comctl32")]
    extern "system" {
        pub fn SetWindowSubclass(h: Hwnd, proc_: Option<unsafe extern "system" fn(Hwnd,u32,usize,isize,usize,usize)->isize>, id: usize, data: usize) -> c_int;
        pub fn RemoveWindowSubclass(h: Hwnd, proc_: Option<unsafe extern "system" fn(Hwnd,u32,usize,isize,usize,usize)->isize>, id: usize) -> c_int;
        pub fn DefSubclassProc(h: Hwnd, m: u32, w: usize, l: isize) -> isize;
    }
    #[repr(C)] pub struct Rect { pub left:c_int, pub top:c_int, pub right:c_int, pub bottom:c_int }
    #[repr(C)]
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
        // mpv creates its presentation child after loadfile; subclass it
        // as soon as Windows tells us it exists.
        if m == 0x0210 { // WM_PARENTNOTIFY
            EnumChildWindows(h, Some(super::subclass_child), 0);
        }
        if super::forward_pointer(h, m, w, l) { return if m == 0x0020 { 1 } else { 0 }; }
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
static LAST_MOVE_MS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
#[cfg(target_os = "windows")]
#[derive(Clone, serde::Serialize)]
#[serde(rename_all="camelCase")]
struct MpvPointer { kind: String, x_frac: f64, y_frac: f64, delta: i32 }
#[cfg(target_os="windows")]
fn pointer_sink() -> &'static Mutex<Option<tauri::WebviewWindow>> {
    POINTER_SINK.get_or_init(|| Mutex::new(None))
}
#[cfg(target_os="windows")]
unsafe fn forward_pointer(h: Hwnd, m: u32, w: usize, l: isize) -> bool {
    // WM_MOUSEMOVE, LBUTTONDOWN/UP, RBUTTONDOWN, MOUSEWHEEL, LBUTTONDBLCLK
    let kind = match m {
        0x0200 => "move", 0x0201 => "down", 0x0202 => "up",
        0x0204 => "rightdown", 0x020A => "wheel", 0x0203 => "dblclick",
        0x0020 => { // WM_SETCURSOR
            if POINTER_IDLE.load(Ordering::SeqCst) {
                win::SetCursor(0); return true;
            }
            return false;
        }
        _ => return false,
    };
    if kind == "move" {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64).unwrap_or(0);
        let last = LAST_MOVE_MS.load(Ordering::SeqCst);
        if now.saturating_sub(last) < 50 { return true; }
        LAST_MOVE_MS.store(now, Ordering::SeqCst);
    }
    let mut rect = win::Rect { left:0, top:0, right:1, bottom:1 };
    win::GetClientRect(h, &mut rect);
    let x = (l & 0xffff) as i16 as f64;
    let y = ((l >> 16) & 0xffff) as i16 as f64;
    let payload = MpvPointer { kind: kind.to_string(),
        x_frac: (x / (rect.right-rect.left).max(1) as f64).clamp(0.0,1.0),
        y_frac: (y / (rect.bottom-rect.top).max(1) as f64).clamp(0.0,1.0),
        delta: if kind=="wheel" { ((w>>16)&0xffff) as i16 as i32 } else { 0 } };
    let window = pointer_sink().lock().ok().and_then(|g| g.clone());
    if let Some(window) = window {
        use tauri::Emitter;
        let _ = window.emit("mivo://mpv-pointer", payload);
    }
    true
}
#[cfg(target_os="windows")]
unsafe extern "system" fn child_subclass(h:Hwnd,m:u32,w:usize,l:isize,_id:usize,_data:usize)->isize {
    if forward_pointer(h,m,w,l) { return if m == 0x0020 { 1 } else { 0 }; }
    win::DefSubclassProc(h,m,w,l)
}
#[cfg(target_os="windows")]
static SUBCLASSED_CHILD: std::sync::atomic::AtomicIsize =
    std::sync::atomic::AtomicIsize::new(0);
unsafe extern "system" fn subclass_child(h:Hwnd,_lp:isize)->c_int {
    if SUBCLASSED_CHILD.load(Ordering::SeqCst) == h { return 1; }
    let rc = win::SetWindowSubclass(h, Some(child_subclass), 0x4d49564f, 0);
    let mut name = [0u16; 128];
    let n = win::GetClassNameW(h, name.as_mut_ptr(), name.len() as c_int);
    let class = if n > 0 { String::from_utf16_lossy(&name[..n as usize]) }
        else { "?".to_string() };
    crate::log_line("mpv-pointer",
        &format!("subclass child hwnd={h} class={class} rc={rc}"));
    if rc != 0 { SUBCLASSED_CHILD.store(h, Ordering::SeqCst); }
    1
}
#[cfg(target_os="windows")]
unsafe fn subclass_children(container:Hwnd) {
    win::EnumChildWindows(container, Some(subclass_child), 0);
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
    // HTML-row path: pointer messages on the container and mpv's child
    // are forwarded to the webview (forward_pointer). WS_EX_TRANSPARENT
    // was not a mechanism: it needs WS_EX_LAYERED and would not cover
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
        if !native_controls { subclass_children(container); }
        let stop = std::sync::Arc::new(AtomicBool::new(false));
        let stop_thread = stop.clone();
        let thread_handle = SendMpvHandle(handle);
        let events_to = window.clone();
        let subclass_container = container;
        let forward_pointer_enabled = !native_controls;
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
            let subclass_started = std::time::Instant::now();
            let mut last_subclass_try = subclass_started
                - std::time::Duration::from_secs(5);
            loop {
                // mpv may create its VO child after loadfile and without
                // WM_PARENTNOTIFY; keep looking briefly instead of once.
                if forward_pointer_enabled
                    && subclass_started.elapsed() < std::time::Duration::from_secs(15)
                    && last_subclass_try.elapsed() >= std::time::Duration::from_millis(500) {
                    last_subclass_try = std::time::Instant::now();
                    subclass_children(subclass_container);
                }
                if stop_thread.load(Ordering::SeqCst) {
                    break;
                }
                let ev = (api.wait_event)(handle, 0.1);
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
        *guard = Some(Session { handle, api, container, owner: parent as Hwnd, stop, thread: Some(thread) });
        Ok("playing".to_string())
    }
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub fn mpv_stop() -> Result<String, String> {
    POINTER_IDLE.store(false, Ordering::SeqCst);
    SUBCLASSED_CHILD.store(0, Ordering::SeqCst);
    let mut session = {
        let mut guard = slot().lock().map_err(|_| "native player lock poisoned".to_string())?;
        let Some(session) = guard.take() else {
            if let Ok(mut sink) = pointer_sink().lock() { *sink = None; }
            return Ok("idle".to_string());
        };
        session
    };
    if let Ok(mut sink) = pointer_sink().lock() { *sink = None; }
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
            // invisible, so the picture hides until it closes.
            win::ShowWindow(session.container, 0); // SW_HIDE
            return Ok(());
        }
        win::ShowWindow(session.container, 8); // SW_SHOWNA
        // SWP_NOZORDER | SWP_NOACTIVATE: never steal focus from the app.
        // Owned windows keep their z-order above the owner by themselves.
        let (sx, sy) = to_screen(session.owner, x, y);
        win::SetWindowPos(session.container, 0, sx, sy, w, h, 0x0004 | 0x0010);
    }
    Ok(())
}

#[cfg(target_os="windows")]
#[tauri::command]
pub fn mpv_cursor(idle: bool) { POINTER_IDLE.store(idle, Ordering::SeqCst); }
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
