//! Frame export: the app's artwork, as the pixels mpv can draw.
//!
//! The up-next card carries a still, and `overlay-add` takes raw premultiplied
//! BGRA, not a JPEG path. The webview is where decoding lives (there is no
//! image decoder in this crate), but the artwork's hosts send no CORS header,
//! so the webview cannot fetch those bytes itself. So the split is: this
//! fetches the bytes, the webview decodes and converts them, and this writes
//! the result where the bar can blit it.
//!
//! Self-contained on purpose: `reqwest`, `base64` and `std` are already in the
//! crate. It is not declared in `lib.rs` yet, so the two lines it needs
//! (`mod frame_export;` and its two handler entries) are handed over rather
//! than added here.

use base64::Engine as _;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

/// A still is a picture, not a download. Past this it is not artwork.
const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;
/// A frame the bar draws is small; the card's plate is a few hundred pixels.
const MAX_FRAME_BYTES: usize = 16 * 1024 * 1024;

static SEQ: AtomicU64 = AtomicU64::new(0);

fn frames_dir() -> PathBuf {
    std::env::temp_dir().join("mivo-bar").join("frames")
}

fn safe_stem(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("frame");
    let cleaned: String = base
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect();
    let trimmed = cleaned.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "frame".to_string()
    } else {
        trimmed.chars().take(40).collect()
    }
}

/// Fetch an image's bytes and hand them back base64-encoded.
///
/// Only `http`/`https` are fetched: this is the app's own artwork pipeline, not
/// a way to read local files through the webview.
#[tauri::command]
pub async fn frame_image_bytes(url: String) -> Result<String, String> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return Err("only http and https artwork is fetched".to_string());
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| format!("no http client: {e}"))?;
    let res = client
        .get(&url)
        .header("accept", "image/*")
        .send()
        .await
        .map_err(|e| format!("the artwork did not load: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("the artwork answered {}", res.status().as_u16()));
    }
    let bytes = res
        .bytes()
        .await
        .map_err(|e| format!("the artwork did not finish: {e}"))?;
    if bytes.is_empty() {
        return Err("the artwork was empty".to_string());
    }
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(format!(
            "the artwork is {} bytes; the limit is {}",
            bytes.len(),
            MAX_IMAGE_BYTES
        ));
    }
    Ok(base64::engine::general_purpose::STANDARD.encode(&bytes))
}

/// Write premultiplied BGRA pixels the bar can blit, and return the path.
///
/// `data` is base64 so a megabyte of pixels crosses the IPC boundary as one
/// string; the size is checked here rather than trusted from the caller.
#[tauri::command]
pub fn frame_write(name: String, data: String, width: u32, height: u32) -> Result<String, String> {
    if width == 0 || height == 0 {
        return Err("a frame needs a width and a height".to_string());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.as_bytes())
        .map_err(|e| format!("the frame was not base64: {e}"))?;
    let want = (width as usize) * (height as usize) * 4;
    if bytes.len() != want {
        return Err(format!(
            "the frame is {} bytes; {}x{} is {}",
            bytes.len(),
            width,
            height,
            want
        ));
    }
    if bytes.len() > MAX_FRAME_BYTES {
        return Err(format!("the frame is {} bytes; the limit is {}", bytes.len(), MAX_FRAME_BYTES));
    }
    let dir = frames_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("cannot make {}: {e}", dir.display()))?;
    let seq = SEQ.fetch_add(1, Ordering::SeqCst);
    let path = dir.join(format!("{}-{}-{}x{}.rgba", safe_stem(&name), seq, width, height));
    std::fs::write(&path, &bytes).map_err(|e| format!("cannot write {}: {e}", path.display()))?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn b64(bytes: &[u8]) -> String {
        base64::engine::general_purpose::STANDARD.encode(bytes)
    }

    #[test]
    fn a_frame_is_only_written_when_its_size_matches_its_pixels() {
        // 2x2 BGRA is 16 bytes.
        let ok = frame_write("card".into(), b64(&[7u8; 16]), 2, 2);
        assert!(ok.is_ok(), "a matching frame is written");
        let path = ok.unwrap();
        assert_eq!(std::fs::read(&path).unwrap().len(), 16);
        let _ = std::fs::remove_file(path);
        // 15 bytes is not 2x2.
        assert!(frame_write("card".into(), b64(&[7u8; 15]), 2, 2).is_err());
        assert!(frame_write("card".into(), b64(&[]), 0, 0).is_err());
        assert!(frame_write("card".into(), "not base64!!".into(), 2, 2).is_err());
    }

    #[test]
    fn a_frame_name_cannot_choose_the_directory() {
        assert_eq!(safe_stem("../../etc/passwd"), "passwd");
        assert_eq!(safe_stem("..\\windows\\system32"), "system32");
        assert_eq!(safe_stem(""), "frame");
        let path = frame_write("../../escape".into(), b64(&[1u8; 16]), 2, 2).unwrap();
        let p = std::path::Path::new(&path);
        assert_eq!(p.parent(), Some(frames_dir().as_path()));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn only_http_artwork_is_fetched() {
        for bad in ["file:///c:/secret.png", "C:\\secret.png", "javascript:1", ""] {
            let out = tauri::async_runtime::block_on(frame_image_bytes(bad.to_string()));
            assert!(out.is_err(), "{bad} must not be fetched");
        }
    }
}
