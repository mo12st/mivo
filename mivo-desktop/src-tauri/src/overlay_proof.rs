use std::ffi::c_void;
use std::ptr;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use super::log_line;

type Hwnd = isize;

const WS_CHILD: u32 = 0x4000_0000;
const WS_VISIBLE: u32 = 0x1000_0000;
const WS_CLIPSIBLINGS: u32 = 0x0400_0000;
const SS_WHITERECT: u32 = 0x0000_0006;
const SWP_NOACTIVATE: u32 = 0x0010;
const SWP_SHOWWINDOW: u32 = 0x0040;

#[link(name = "user32")]
extern "system" {
    fn CreateWindowExW(
        ex: u32,
        class: *const u16,
        title: *const u16,
        style: u32,
        x: i32,
        y: i32,
        w: i32,
        h: i32,
        parent: Hwnd,
        menu: Hwnd,
        instance: isize,
        param: *mut c_void,
    ) -> Hwnd;
    fn SetWindowPos(
        h: Hwnd,
        after: Hwnd,
        x: i32,
        y: i32,
        cx: i32,
        cy: i32,
        flags: u32,
    ) -> i32;
}

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Test the same sibling/owned-window geometry used by the native player,
/// without loading libmpv. The white STATIC child stands in for native video
/// pixels; the owned transparent WebView must show both the pixels and its
/// red marker in the runner's physical screen capture.
pub fn start(app: &tauri::AppHandle) -> Result<(), String> {
    log_line("overlay-proof", "begin");
    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "main window is missing".to_string())?;
    let main_hwnd = main
        .hwnd()
        .map_err(|e| format!("main HWND unavailable: {e}"))?
        .0 as isize;

    log_line("overlay-proof", &format!("main HWND={main_hwnd}"));
    let class = wide("STATIC");
    let title = wide("Native video HWND proof surface");
    let surface = unsafe {
        CreateWindowExW(
            0,
            class.as_ptr(),
            title.as_ptr(),
            WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS | SS_WHITERECT,
            80,
            80,
            700,
            420,
            main_hwnd,
            0,
            0,
            ptr::null_mut(),
        )
    };
    if surface == 0 {
        return Err("could not create the native white proof surface".to_string());
    }
    log_line("overlay-proof", &format!("native surface HWND={surface}"));
    let shown = unsafe {
        SetWindowPos(
            surface,
            0,
            80,
            80,
            700,
            420,
            SWP_NOACTIVATE | SWP_SHOWWINDOW,
        )
    };
    if shown == 0 {
        return Err("could not raise the native proof surface".to_string());
    }

    let position = main
        .inner_position()
        .map_err(|e| format!("main client position unavailable: {e}"))?;
    let size = main
        .inner_size()
        .map_err(|e| format!("main client size unavailable: {e}"))?;
    log_line("overlay-proof", &format!("main client pos={},{} size={}x{}", position.x, position.y, size.width, size.height));
    log_line("overlay-proof", "building owned transparent WebView");
    let builder = WebviewWindowBuilder::new(
        app,
        "native-overlay-proof",
        WebviewUrl::App("native-overlay-proof.html".into()),
    )
    .parent(&main)
    .map_err(|e| format!("could not own the proof overlay: {e}"))?
    .title("Mivo Native Overlay Proof")
    .inner_size(1.0, 1.0)
    .transparent(true)
    .decorations(false)
    .resizable(false)
    .shadow(false)
    .skip_taskbar(true)
    .focused(false)
    .focusable(false)
    .visible(false);
    let overlay = builder
        .build()
        .map_err(|e| format!("could not build the transparent proof overlay: {e}"))?;
    overlay
        .set_position(position)
        .map_err(|e| format!("could not align proof overlay position: {e}"))?;
    overlay
        .set_size(size)
        .map_err(|e| format!("could not align proof overlay size: {e}"))?;
    log_line("overlay-proof", "owned transparent WebView built and positioned");
    overlay
        .show()
        .map_err(|e| format!("could not show proof overlay: {e}"))?;

    eprintln!(
        "NATIVE_OVERLAY_PROOF native_hwnd={surface} overlay=owned-transparent position={},{} size={}x{}",
        position.x, position.y, size.width, size.height
    );
    Ok(())
}
