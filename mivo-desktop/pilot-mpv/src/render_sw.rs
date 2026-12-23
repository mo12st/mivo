// The software render API: mpv draws the frame into memory we own.
//
// NEVER COMPILED, like the rest of this crate. The first cargo build on
// the runner is its first compile.
//
// Why the software renderer and not the D3D11 one:
// - A hosted Windows runner has no GPU driver, so the D3D11 render API
//   there would run on WARP, which is a software rasteriser. It would
//   prove exactly what this does, while costing several hundred lines of
//   COM vtable code that cannot be compiled or tested here.
// - The D3D11 render API needs a swapchain to render into, which means
//   an IDXGIFactory, a swapchain description, a staging texture and a
//   readback per frame. That belongs on his GPU, where the comparison
//   against HWND embedding means something, not on WARP.
// - The software API writes into a buffer we allocate. There is no
//   device, no swapchain and no desktop, so "did a frame arrive" is a
//   question about bytes in our own memory.
//
// From mpv's render.h: SW_SIZE = 17, SW_FORMAT = 18 (char*), SW_STRIDE
// = 19 (size_t*), SW_POINTER = 20. Format "rgb0" is 4 bytes per pixel
// with r at address 0. Stride and pointer want 64-byte alignment.

use std::ffi::{c_int, c_void};
use std::fs::File;
use std::io::{BufWriter, Write};
use std::sync::atomic::{AtomicBool, Ordering};

pub const SW_SIZE: c_int = 17;
pub const SW_FORMAT: c_int = 18;
pub const SW_STRIDE: c_int = 19;
pub const SW_POINTER: c_int = 20;
pub const API_TYPE: c_int = 1;

#[repr(C)]
pub struct RenderParam {
    pub kind: c_int,
    pub data: *mut c_void,
}

#[repr(align(64))]
#[derive(Clone, Copy)]
pub struct Aligned64(pub [u8; 64]);

pub static DIRTY: AtomicBool = AtomicBool::new(false);

pub struct RenderContextHandle(pub *mut c_void);

// The pinned pilot libmpv is 0.42; render API calls can run on a dedicated
// render thread. The handle is moved there and not used concurrently.
unsafe impl Send for RenderContextHandle {}

impl RenderContextHandle {
    pub fn into_raw(self) -> *mut c_void {
        self.0
    }
}


pub unsafe extern "C" fn on_update(_ctx: *mut c_void) {
    DIRTY.store(true, Ordering::SeqCst);
}

pub fn make_params(
    w: i32,
    h: i32,
    stride: usize,
    ptr: *mut u8,
    size: &mut [c_int; 2],
    format: &mut [u8; 5],
    stride_value: &mut usize,
) -> Vec<RenderParam> {
    // These caller-owned values stay alive through every render call. The
    // render API consumes them synchronously and does not retain the pointers.
    *size = [w, h];
    *format = *b"rgb0\0";
    *stride_value = stride;
    vec![
        RenderParam { kind: SW_SIZE, data: size.as_mut_ptr() as *mut c_void },
        RenderParam { kind: SW_FORMAT, data: format.as_mut_ptr() as *mut c_void },
        RenderParam { kind: SW_STRIDE, data: stride_value as *mut usize as *mut c_void },
        RenderParam { kind: SW_POINTER, data: ptr as *mut c_void },
        RenderParam { kind: 0, data: std::ptr::null_mut() },
    ]
}

/// A 24-bit bottom-up BMP. Chosen over PNG on purpose: a PNG needs a
/// deflate stream and two checksums, and a hand-written encoder that has
/// never been run is a new failure mode in a step whose whole point is
/// to prove a frame exists. The workflow converts this to PNG with
/// System.Drawing, which the repo already uses elsewhere.
pub fn write_bmp(path: &str, buf: &[u8], w: i32, h: i32, stride: usize) -> std::io::Result<()> {
    let row_bytes = ((w as usize * 3) + 3) & !3usize;
    let data_len = row_bytes * h as usize;
    let file_len = 54 + data_len;
    let mut f = BufWriter::new(File::create(path)?);
    let mut head = Vec::with_capacity(54);
    head.extend_from_slice(b"BM");
    head.extend_from_slice(&(file_len as u32).to_le_bytes());
    head.extend_from_slice(&0u32.to_le_bytes());
    head.extend_from_slice(&54u32.to_le_bytes());
    head.extend_from_slice(&40u32.to_le_bytes());
    head.extend_from_slice(&w.to_le_bytes());
    head.extend_from_slice(&h.to_le_bytes());
    head.extend_from_slice(&1u16.to_le_bytes());
    head.extend_from_slice(&24u16.to_le_bytes());
    head.extend_from_slice(&0u32.to_le_bytes());
    head.extend_from_slice(&(data_len as u32).to_le_bytes());
    head.extend_from_slice(&2835i32.to_le_bytes());
    head.extend_from_slice(&2835i32.to_le_bytes());
    head.extend_from_slice(&0u32.to_le_bytes());
    head.extend_from_slice(&0u32.to_le_bytes());
    f.write_all(&head)?;
    let mut row = vec![0u8; row_bytes];
    for y in (0..h as usize).rev() {
        let src = &buf[y * stride..y * stride + w as usize * 4];
        for x in 0..w as usize {
            let p = x * 4;
            row[x * 3] = src[p + 2]; // B
            row[x * 3 + 1] = src[p + 1]; // G
            row[x * 3 + 2] = src[p]; // R
        }
        f.write_all(&row)?;
    }
    f.flush()?;
    Ok(())
}

/// What the frame actually is, in numbers. A black frame is then a
/// stated fact rather than something a person has to notice in an
/// image, which is how the last run's black capture got through.
pub fn colour_stats(buf: &[u8], w: i32, h: i32, stride: usize) -> (usize, f64) {
    let mut seen: std::collections::HashSet<u32> = std::collections::HashSet::new();
    let mut luma_sum = 0f64;
    let mut n = 0u64;
    let step_x = (w as usize / 64).max(1);
    let step_y = (h as usize / 64).max(1);
    for y in (0..h as usize).step_by(step_y) {
        for x in (0..w as usize).step_by(step_x) {
            let p = y * stride + x * 4;
            if p + 3 >= buf.len() {
                continue;
            }
            let r = buf[p] as u32;
            let g = buf[p + 1] as u32;
            let b = buf[p + 2] as u32;
            seen.insert((r << 16) | (g << 8) | b);
            luma_sum += 0.2126 * r as f64 + 0.7152 * g as f64 + 0.0722 * b as f64;
            n += 1;
        }
    }
    let mean = if n == 0 { 0.0 } else { luma_sum / n as f64 };
    (seen.len(), mean)
}
