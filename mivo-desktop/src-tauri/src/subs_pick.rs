//! The bar's "Load from file" row, Rust half.
//!
//! The bar draws the row but cannot open a dialog, and mpv has no picker of
//! its own. So the webview opens a hidden `<input type="file">`, hands the
//! text here, and this writes it where mpv can read it; the bar then runs
//! `sub-add` on the path it gets back. Nothing is added to `Cargo.toml`: the
//! picker is the webview's, and all this needs is `std`.
//!
//! This file is self-contained on purpose. It is not declared in `lib.rs`
//! yet: the native-engine work owns that file, so the two lines it needs
//! (`mod subs_pick;` and `subs_pick::subs_load_file` in the handler list)
//! are handed over rather than added here.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

/// A subtitle is text. Past this it is not a subtitle, and it crossed the IPC
/// boundary as a string already.
const MAX_TEXT_BYTES: usize = 4 * 1024 * 1024;

/// The formats mpv's `sub-add` can read as subtitles.
const ALLOWED: [&str; 4] = ["srt", "ass", "ssa", "vtt"];

static SEQ: AtomicU64 = AtomicU64::new(0);

fn extension_of(name: &str) -> Option<String> {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let (stem, ext) = base.rsplit_once('.')?;
    // A dotfile like ".srt" has no name before the dot, so it has no extension.
    if stem.is_empty() || ext.is_empty() {
        return None;
    }
    Some(ext.to_ascii_lowercase())
}

/// A stem safe to put in a file name: ASCII letters, digits, dash and
/// underscore, everything else becomes a dash. The picked name never chooses
/// the directory, and it cannot escape the one this writes into.
fn safe_stem(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("subtitle");
    let stem = base.rsplit_once('.').map(|(s, _)| s).unwrap_or(base);
    let cleaned: String = stem
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect();
    let trimmed = cleaned.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "subtitle".to_string()
    } else {
        trimmed.chars().take(40).collect()
    }
}

fn subs_dir() -> PathBuf {
    std::env::temp_dir().join("mivo-subs")
}

/// Write the picked subtitle where mpv can read it and return that path.
///
/// The caller (the bar) hands the path straight to `sub-add`; the file lives
/// in the app's temp directory and is not the user's copy.
#[tauri::command]
pub fn subs_load_file(name: String, text: String) -> Result<String, String> {
    let ext = extension_of(&name)
        .ok_or_else(|| "the picked file has no extension".to_string())?;
    if !ALLOWED.contains(&ext.as_str()) {
        return Err(format!("{ext} is not a subtitle format the player reads"));
    }
    if text.trim().is_empty() {
        return Err("the picked file is empty".to_string());
    }
    if text.len() > MAX_TEXT_BYTES {
        return Err(format!(
            "the file is {} bytes; the limit is {}",
            text.len(),
            MAX_TEXT_BYTES
        ));
    }
    let dir = subs_dir();
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("cannot make {}: {e}", dir.display()))?;
    // The sequence keeps two picks of the same name apart inside one session;
    // mpv holds the earlier file open while the later one is added.
    let seq = SEQ.fetch_add(1, Ordering::SeqCst);
    let path = dir.join(format!("{}-{}.{}", safe_stem(&name), seq, ext));
    std::fs::write(&path, text.as_bytes())
        .map_err(|e| format!("cannot write {}: {e}", path.display()))?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_extension_is_read_by_the_last_dot_and_case_does_not_matter() {
        assert_eq!(extension_of("Show.S01E02.EN.srt").as_deref(), Some("srt"));
        assert_eq!(extension_of("C:\\Users\\me\\track.ASS").as_deref(), Some("ass"));
        assert_eq!(extension_of("noextension"), None);
        assert_eq!(extension_of(".srt"), None);
        assert_eq!(extension_of(""), None);
    }

    #[test]
    fn a_picked_name_cannot_choose_the_directory_or_escape_it() {
        assert_eq!(safe_stem("Show.EN.srt"), "Show-EN");
        assert_eq!(safe_stem("../../etc/passwd.srt"), "passwd");
        assert_eq!(safe_stem("..\\..\\windows\\system32.srt"), "system32");
        assert_eq!(safe_stem(".srt"), "subtitle");
        assert!(safe_stem("عنوان.srt").chars().all(|c| c.is_ascii()));
    }

    #[test]
    fn anything_that_is_not_a_subtitle_is_refused_before_a_file_exists() {
        assert!(subs_load_file("notes.txt".into(), "hello".into()).is_err());
        assert!(subs_load_file("noextension".into(), "hello".into()).is_err());
        assert!(subs_load_file("blank.srt".into(), "  \n\t ".into()).is_err());
    }

    #[test]
    fn a_good_pick_lands_in_the_temp_dir_with_its_own_extension() {
        let path = subs_load_file(
            "Show.EN.srt".into(),
            "1\n00:00:01,000 --> 00:00:02,000\nhello\n".into(),
        )
        .expect("a valid subtitle is written");
        let p = std::path::Path::new(&path);
        assert_eq!(p.parent(), Some(subs_dir().as_path()));
        assert_eq!(p.extension().and_then(|e| e.to_str()), Some("srt"));
        assert!(p.starts_with(subs_dir()));
        let back = std::fs::read_to_string(p).expect("the file reads back");
        assert!(back.contains("hello"));
        let _ = std::fs::remove_file(p);
    }

    #[test]
    fn two_picks_of_the_same_name_do_not_overwrite_each_other() {
        let a = subs_load_file("same.srt".into(), "one\n".into()).unwrap();
        let b = subs_load_file("same.srt".into(), "two\n".into()).unwrap();
        assert_ne!(a, b);
        let _ = std::fs::remove_file(a);
        let _ = std::fs::remove_file(b);
    }
}
