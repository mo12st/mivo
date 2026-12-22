// MIVO libmpv pilot.
//
// NEVER COMPILED. This file was written without a Rust toolchain and
// without a Windows host, so the first `cargo build` on the Windows
// runner is also its first compile. Treat a compile error here as
// expected work, not as a surprise, and do not read anything into a
// green run until the job has actually produced frames.
//
// What it does: loads libmpv-2.dll at runtime (no link-time dependency,
// no mpv.exe), decodes a local file inside this process, and either
// reports decode facts or embeds libmpv into a window this process
// creates.
//
// Modes:
//   --decode-only <file>          vo=null ao=null, decode to EOF, report
//   --embed <file> [--seconds N]  HWND embedding, vo=gpu-next d3d11
//   --render <file>               NOT IMPLEMENTED in this commit
//
// Every mode writes <outdir>/<mode>.json and exits non-zero on failure.

#![allow(non_snake_case)]

use std::env;
use std::ffi::{CStr, CString};
use std::fs;
use std::os::raw::{c_char, c_int, c_void};
use std::path::PathBuf;
use std::ptr;
use std::time::{Duration, Instant};

type Handle = *mut c_void;
type Hwnd = isize;
type Hinstance = isize;

#[link(name = "kernel32")]
extern "system" {
    fn LoadLibraryW(name: *const u16) -> Handle;
    fn GetProcAddress(module: Handle, name: *const c_char) -> *mut c_void;
    fn GetModuleHandleW(name: *const u16) -> Hinstance;
}

#[link(name = "user32")]
extern "system" {
    fn RegisterClassW(class: *const WndClassW) -> u16;
    fn CreateWindowExW(
        ex_style: u32,
        class_name: *const u16,
        title: *const u16,
        style: u32,
        x: c_int,
        y: c_int,
        w: c_int,
        h: c_int,
        parent: Hwnd,
        menu: Hwnd,
        instance: Hinstance,
        param: *mut c_void,
    ) -> Hwnd;
    fn DefWindowProcW(hwnd: Hwnd, msg: u32, wp: usize, lp: isize) -> isize;
    fn ShowWindow(hwnd: Hwnd, cmd: c_int) -> c_int;
    fn UpdateWindow(hwnd: Hwnd) -> c_int;
    fn PeekMessageW(msg: *mut Msg, hwnd: Hwnd, min: u32, max: u32, remove: u32) -> c_int;
    fn TranslateMessage(msg: *const Msg) -> c_int;
    fn DispatchMessageW(msg: *const Msg) -> isize;
    fn DestroyWindow(hwnd: Hwnd) -> c_int;
}

#[repr(C)]
struct WndClassW {
    style: u32,
    wnd_proc: Option<unsafe extern "system" fn(Hwnd, u32, usize, isize) -> isize>,
    cls_extra: c_int,
    wnd_extra: c_int,
    instance: Hinstance,
    icon: isize,
    cursor: isize,
    background: isize,
    menu_name: *const u16,
    class_name: *const u16,
}

#[repr(C)]
struct Point {
    x: i32,
    y: i32,
}

#[repr(C)]
struct Msg {
    hwnd: Hwnd,
    message: u32,
    w_param: usize,
    l_param: isize,
    time: u32,
    pt: Point,
}

#[repr(C)]
struct MpvEvent {
    event_id: c_int,
    error: c_int,
    reply_userdata: u64,
    data: *mut c_void,
}

const MPV_FORMAT_INT64: c_int = 4;
const MPV_EVENT_NONE: c_int = 0;
const MPV_EVENT_SHUTDOWN: c_int = 1;
const MPV_EVENT_END_FILE: c_int = 7;
const MPV_EVENT_FILE_LOADED: c_int = 8;
const MPV_EVENT_VIDEO_RECONFIG: c_int = 17;

struct Mpv {
    handle: *mut c_void,
    set_option_string: unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int,
    set_property: unsafe extern "C" fn(*mut c_void, *const c_char, c_int, *mut c_void) -> c_int,
    set_property_string: unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int,
    get_property_string: unsafe extern "C" fn(*mut c_void, *const c_char) -> *mut c_char,
    command: unsafe extern "C" fn(*mut c_void, *const *const c_char) -> c_int,
    error_string: unsafe extern "C" fn(c_int) -> *const c_char,
    wait_event: unsafe extern "C" fn(*mut c_void, f64) -> *mut MpvEvent,
    free: unsafe extern "C" fn(*mut c_void),
    terminate_destroy: unsafe extern "C" fn(*mut c_void),
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn cs(s: &str) -> CString {
    CString::new(s).unwrap_or_else(|_| CString::new("").unwrap())
}

unsafe fn sym(module: Handle, name: &str) -> *mut c_void {
    let p = GetProcAddress(module, cs(name).as_ptr());
    if p.is_null() {
        eprintln!("missing symbol in libmpv-2.dll: {}", name);
        std::process::exit(2);
    }
    p
}

unsafe fn load_mpv(dll: &str) -> Mpv {
    let path = wide(dll);
    let module = LoadLibraryW(path.as_ptr());
    if module.is_null() {
        eprintln!("could not load {}", dll);
        std::process::exit(2);
    }
    let create: unsafe extern "C" fn() -> *mut c_void = std::mem::transmute(sym(module, "mpv_create"));
    let initialize: unsafe extern "C" fn(*mut c_void) -> c_int =
        std::mem::transmute(sym(module, "mpv_initialize"));
    let handle = create();
    if handle.is_null() {
        eprintln!("mpv_create returned null");
        std::process::exit(2);
    }
    let api = Mpv {
        handle,
        set_option_string: std::mem::transmute(sym(module, "mpv_set_option_string")),
        set_property: std::mem::transmute(sym(module, "mpv_set_property")),
        set_property_string: std::mem::transmute(sym(module, "mpv_set_property_string")),
        get_property_string: std::mem::transmute(sym(module, "mpv_get_property_string")),
        command: std::mem::transmute(sym(module, "mpv_command")),
        error_string: std::mem::transmute(sym(module, "mpv_error_string")),
        wait_event: std::mem::transmute(sym(module, "mpv_wait_event")),
        free: std::mem::transmute(sym(module, "mpv_free")),
        terminate_destroy: std::mem::transmute(sym(module, "mpv_terminate_destroy")),
    };
    if (initialize)(handle) < 0 {
        eprintln!("mpv_initialize failed");
        std::process::exit(2);
    }
    api
}

impl Mpv {
    unsafe fn opt(&self, name: &str, value: &str) {
        let rc = (self.set_option_string)(self.handle, cs(name).as_ptr(), cs(value).as_ptr());
        if rc < 0 {
            eprintln!("option {}={} rejected rc={}", name, value, rc);
        }
    }

    unsafe fn prop(&self, name: &str) -> Option<String> {
        let p = (self.get_property_string)(self.handle, cs(name).as_ptr());
        if p.is_null() {
            return None;
        }
        let s = CStr::from_ptr(p).to_string_lossy().into_owned();
        (self.free)(p as *mut c_void);
        Some(s)
    }

    unsafe fn load_file(&self, path: &str) -> Result<(), (c_int, String)> {
        eprintln!("libmpv loadfile path={}", path);
        let command = cs("loadfile");
        let path_arg = cs(path);
        let args = [command.as_ptr(), path_arg.as_ptr(), ptr::null()];
        let rc = (self.command)(self.handle, args.as_ptr());
        if rc >= 0 {
            eprintln!("libmpv loadfile accepted path={} rc={}", path, rc);
            return Ok(());
        }
        let error = (self.error_string)(rc);
        let text = if error.is_null() {
            "unknown libmpv error".to_string()
        } else {
            CStr::from_ptr(error).to_string_lossy().into_owned()
        };
        Err((rc, text))
    }

    unsafe fn wait(&self, seconds: f64) -> *mut MpvEvent {
        (self.wait_event)(self.handle, seconds)
    }
}

fn json_escape(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', " ")
}

unsafe extern "system" fn wnd_proc(hwnd: Hwnd, msg: u32, wp: usize, lp: isize) -> isize {
    DefWindowProcW(hwnd, msg, wp, lp)
}

unsafe fn make_window(title: &str, w: i32, h: i32) -> Hwnd {
    let instance = GetModuleHandleW(ptr::null());
    // Both wide strings must outlive the calls that read them, so they
    // are built once here and not inline in the struct literal.
    let class_name = wide("MivoPilotWindow");
    let title_w = wide(title);
    let class = WndClassW {
        style: 0x0002 | 0x0001, // CS_HREDRAW | CS_VREDRAW
        wnd_proc: Some(wnd_proc),
        cls_extra: 0,
        wnd_extra: 0,
        instance,
        icon: 0,
        cursor: 0,
        background: 0,
        menu_name: ptr::null(),
        class_name: class_name.as_ptr(),
    };
    if RegisterClassW(&class) == 0 {
        eprintln!("RegisterClassW failed");
        std::process::exit(2);
    }
    let hwnd = CreateWindowExW(
        0,
        class_name.as_ptr(),
        title_w.as_ptr(),
        0x00CF_0000 | 0x1000_0000, // WS_OVERLAPPEDWINDOW | WS_VISIBLE
        100,
        100,
        w,
        h,
        0,
        0,
        instance,
        ptr::null_mut(),
    );
    if hwnd == 0 {
        eprintln!("CreateWindowExW failed");
        std::process::exit(2);
    }
    ShowWindow(hwnd, 1);
    UpdateWindow(hwnd);
    hwnd
}

unsafe fn pump(hwnd: Hwnd, for_ms: u64) {
    let deadline = Instant::now() + Duration::from_millis(for_ms);
    let mut msg: Msg = std::mem::zeroed();
    while Instant::now() < deadline {
        while PeekMessageW(&mut msg, 0, 0, 0, 1) != 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        std::thread::sleep(Duration::from_millis(16));
    }
}

fn out_dir() -> PathBuf {
    let d = env::var("PILOT_OUT").unwrap_or_else(|_| ".".to_string());
    let p = PathBuf::from(d);
    let _ = fs::create_dir_all(&p);
    p
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let mode = args.get(1).cloned().unwrap_or_default();
    let file = args.get(2).cloned().unwrap_or_default();
    if file.is_empty() {
        eprintln!("usage: mivo-mpv-pilot <--decode-only|--embed|--render> <file> [--seconds N]");
        std::process::exit(64);
    }
    if mode == "--render" {
        // Deliberately not written blind. A render loop is a D3D11
        // device, a texture, a swapchain and a frame callback; shipping
        // several hundred lines of unsafe code that has never been
        // compiled would be worse than shipping none.
        eprintln!("--render is not implemented in this commit: see README.md");
        std::process::exit(3);
    }

    let dll = env::var("MIVO_LIBMPV").unwrap_or_else(|_| "libmpv-2.dll".to_string());
    let started = Instant::now();
    unsafe {
        let mpv = load_mpv(&dll);
        mpv.opt("terminal", "yes");
        mpv.opt("msg-level", "all=info");
        mpv.opt("config", "no");

        if mode == "--decode-only" {
            mpv.opt("vo", "null");
            mpv.opt("audio", "no");
            mpv.opt("ao", "null");
            if let Err((rc, text)) = mpv.load_file(&file) {
                eprintln!("libmpv loadfile command was refused path={} rc={} text={}", file, rc, text);
                (mpv.terminate_destroy)(mpv.handle);
                std::process::exit(1);
            }
            let mut ended = false;
            let mut error_code = 0;
            let deadline = Instant::now() + Duration::from_secs(180);
            while Instant::now() < deadline {
                let ev = mpv.wait(0.2);
                if ev.is_null() {
                    continue;
                }
                let id = (*ev).event_id;
                if id == MPV_EVENT_NONE {
                    continue;
                }
                if id == MPV_EVENT_END_FILE {
                    ended = true;
                    error_code = (*ev).error;
                    break;
                }
                if id == MPV_EVENT_SHUTDOWN {
                    break;
                }
            }
            let codec = mpv.prop("video-codec").unwrap_or_default();
            let width = mpv.prop("width").unwrap_or_default();
            let height = mpv.prop("height").unwrap_or_default();
            let duration = mpv.prop("duration").unwrap_or_default();
            let version = mpv.prop("mpv-version").unwrap_or_default();
            let elapsed = started.elapsed().as_millis();
            let body = format!(
                "{{\n  \"mode\": \"decode-only\",\n  \"file\": \"{}\",\n  \"ended\": {},\n  \"end_file_error\": {},\n  \"mpv_version\": \"{}\",\n  \"video_codec\": \"{}\",\n  \"width\": \"{}\",\n  \"height\": \"{}\",\n  \"duration\": \"{}\",\n  \"elapsed_ms\": {}\n}}\n",
                json_escape(&file),
                ended,
                error_code,
                json_escape(&version),
                json_escape(&codec),
                width,
                height,
                duration,
                elapsed
            );
            let path = out_dir().join("decode-only.json");
            let _ = fs::write(&path, body.clone());
            print!("{}", body);
            (mpv.terminate_destroy)(mpv.handle);
            if !ended || error_code != 0 {
                eprintln!("decode did not reach a clean EOF");
                std::process::exit(1);
            }
            return;
        }

        if mode == "--embed" {
            let seconds: u64 = {
                let mut n = 20u64;
                for (i, a) in args.iter().enumerate() {
                    if a == "--seconds" {
                        if let Some(v) = args.get(i + 1).and_then(|v| v.parse().ok()) {
                            n = v;
                        }
                    }
                }
                n
            };
            let hwnd = make_window("MIVO libmpv pilot", 960, 540);
            // wid must be set before the file loads; mpv creates its own
            // child window inside ours and owns presentation from there.
            let mut wid: i64 = hwnd as i64;
            let rc = (mpv.set_property)(
                mpv.handle,
                cs("wid").as_ptr(),
                MPV_FORMAT_INT64,
                &mut wid as *mut i64 as *mut c_void,
            );
            if rc < 0 {
                eprintln!("wid was rejected rc={}", rc);
            }
            mpv.opt("vo", "gpu-next");
            mpv.opt("ao", "null"); // decode audio, play none: the runner has no device
            mpv.opt("gpu-api", "d3d11"); // no GPU driver on the runner: WARP
            mpv.opt("hwdec", "no"); // no hardware decode there either
            mpv.opt("input-vo-keyboard", "no"); // the host keeps the keyboard
            if let Err((rc, text)) = mpv.load_file(&file) {
                eprintln!("libmpv loadfile command was refused path={} rc={} text={}", file, rc, text);
                DestroyWindow(hwnd);
                (mpv.terminate_destroy)(mpv.handle);
                std::process::exit(1);
            }
            let mut reconfigs = 0;
            let mut loaded = false;
            let deadline = Instant::now() + Duration::from_secs(seconds);
            while Instant::now() < deadline {
                pump(hwnd, 16);
                let ev = mpv.wait(0.05);
                if ev.is_null() {
                    continue;
                }
                match (*ev).event_id {
                    MPV_EVENT_FILE_LOADED => loaded = true,
                    MPV_EVENT_VIDEO_RECONFIG => reconfigs += 1,
                    MPV_EVENT_SHUTDOWN => break,
                    _ => {}
                }
            }
            let version = mpv.prop("mpv-version").unwrap_or_default();
            let codec = mpv.prop("video-codec").unwrap_or_default();
            let vo = mpv.prop("current-vo").unwrap_or_default();
            let elapsed = started.elapsed().as_millis();
            let body = format!(
                "{{\n  \"mode\": \"embed\",\n  \"file\": \"{}\",\n  \"hwnd\": {},\n  \"file_loaded\": {},\n  \"video_reconfig_events\": {},\n  \"mpv_version\": \"{}\",\n  \"video_codec\": \"{}\",\n  \"current_vo\": \"{}\",\n  \"seconds\": {},\n  \"elapsed_ms\": {}\n}}\n",
                json_escape(&file),
                hwnd,
                loaded,
                reconfigs,
                json_escape(&version),
                json_escape(&codec),
                json_escape(&vo),
                seconds,
                elapsed
            );
            let path = out_dir().join("embed.json");
            let _ = fs::write(&path, body.clone());
            print!("{}", body);
            DestroyWindow(hwnd);
            (mpv.terminate_destroy)(mpv.handle);
            if !loaded || reconfigs == 0 {
                eprintln!("no video reconfig: libmpv did not present a video output");
                std::process::exit(1);
            }
            return;
        }

        eprintln!("unknown mode {}", mode);
        std::process::exit(64);
    }
}
