// The track gate: does the track that was asked for actually play?
//
// The question this answers is the one a person asks when a film comes up
// in the wrong language: not "which track is selected" but "which track
// came out". Selecting track 2 is a request; a WAV whose dominant
// frequency is 880 Hz is the answer. Same idea for subtitles: `sub-text`
// non-empty proves a string exists, a pixel diff between a frame with the
// ASS track on and the same frame with it off proves it was drawn.
//
// The fixture (tests/media/odyssey-pilot.mkv) carries h264 video, two AAC
// mono tracks titled "English (440Hz)" and "Arabic (880Hz)", and one ASS
// Arabic subtitle. The tones are why the frequency check can exist at all.
//
// Modes:
//   --tracks <file>           the gate: both tracks, a live switch, the subs
//   --tracks-absent <file>    a requested track that is not in the file
//   --tracks-nodecoder <file> a track whose decoder cannot be opened
//
// The two failure modes exit 3 on purpose: the run is expected to fail, and
// the workflow asserts both the exit code and the single line that says why.

use crate::analysis;
use crate::pipe;
use crate::render_sw;
use crate::{
    cs, json_escape, load_mpv, out_dir, Mpv, MPV_EVENT_END_FILE, MPV_EVENT_FILE_LOADED,
    MPV_EVENT_SHUTDOWN,
};
use std::ffi::c_void;
use std::fs;
use std::path::{Path, PathBuf};
use std::ptr;
use std::time::{Duration, Instant};

const EXIT_OK: i32 = 0;
const EXIT_FAILED: i32 = 1;
const EXIT_EXPECTED_FAILURE: i32 = 3;

const WINDOW: f64 = 0.5; // slice length for the frequency check
const TOL_PCT: f64 = 4.0; // how far a slice may sit from the expected tone
const SWITCH_AT: f64 = 3.0; // when the switch is asked for, in decoded seconds
const SWITCH_GUARD: f64 = 0.75; // slices this close to the switch are not judged
const SUBS_AT: f64 = 4.0; // a timestamp where the ASS track has dialogue
const MIN_SLICES: usize = 2; // slices required on each side of the switch
const MIN_SUB_PIXELS: usize = 300; // changed pixels a drawn subtitle must produce
const SUB_BAND_PCT: usize = 70; // share of them that must be in the bottom band

#[derive(Clone)]
pub struct Track {
    pub id: String,
    pub lang: String,
    pub title: String,
}

fn set_opt(mpv: &Mpv, name: &str, value: &str) -> Result<(), String> {
    unsafe {
        let rc = (mpv.set_option_string)(mpv.handle, cs(name).as_ptr(), cs(value).as_ptr());
        if rc < 0 {
            return Err(format!("option {}={} rejected rc={}", name, value, rc));
        }
    }
    Ok(())
}

fn set_prop_string(mpv: &Mpv, name: &str, value: &str) -> Result<(), String> {
    unsafe {
        let rc = (mpv.set_property_string)(mpv.handle, cs(name).as_ptr(), cs(value).as_ptr());
        if rc < 0 {
            return Err(format!("property {}={} rejected rc={}", name, value, rc));
        }
    }
    Ok(())
}

fn prop(mpv: &Mpv, name: &str) -> Option<String> {
    unsafe { mpv.prop(name) }
}

fn prop_f64(mpv: &Mpv, name: &str) -> Option<f64> {
    prop(mpv, name).and_then(|s| s.trim().parse::<f64>().ok())
}

fn track_list(mpv: &Mpv) -> Vec<Track> {
    let mut out = Vec::new();
    let count: usize = prop(mpv, "track-list/count")
        .and_then(|s| s.trim().parse::<usize>().ok())
        .unwrap_or(0);
    for i in 0..count {
        let ty = prop(mpv, &format!("track-list/{}/type", i)).unwrap_or_default();
        if ty != "audio" {
            continue;
        }
        out.push(Track {
            id: prop(mpv, &format!("track-list/{}/id", i)).unwrap_or_default(),
            lang: prop(mpv, &format!("track-list/{}/lang", i)).unwrap_or_default(),
            title: prop(mpv, &format!("track-list/{}/title", i)).unwrap_or_default(),
        });
    }
    out
}

fn describe(tracks: &[Track]) -> String {
    let parts: Vec<String> = tracks
        .iter()
        .map(|t| format!("{} {}", t.id, if t.lang.is_empty() { "?" } else { &t.lang }))
        .collect();
    if parts.is_empty() {
        "none".to_string()
    } else {
        parts.join(", ")
    }
}

/// Load a file and wait for FILE_LOADED. Returns Err with the libmpv text
/// when the load is refused, so a refusal is never mistaken for a quiet
/// empty file.
fn load_and_wait(mpv: &Mpv, file: &str, seconds: u64) -> Result<(), String> {
    unsafe {
        if let Err((rc, text)) = mpv.load_file(file) {
            return Err(format!("loadfile refused rc={} error={}", rc, text));
        }
        let deadline = Instant::now() + Duration::from_secs(seconds);
        while Instant::now() < deadline {
            let ev = mpv.wait(0.02);
            if ev.is_null() {
                continue;
            }
            match (*ev).event_id {
                MPV_EVENT_FILE_LOADED => return Ok(()),
                MPV_EVENT_SHUTDOWN => return Err("libmpv shut down while loading".to_string()),
                _ => {}
            }
        }
    }
    Err("FILE_LOADED was not received before the timeout".to_string())
}

/// Bytes per second as the WAV header states it, so "how much audio has
/// been written" can be read while the file is still being written.
fn wav_bytes_per_second(path: &Path) -> Option<f64> {
    let head = fs::read(path).ok()?;
    if head.len() < 44 || &head[0..4] != b"RIFF" {
        return None;
    }
    let channels = u16::from_le_bytes([head[22], head[23]]) as f64;
    let rate = u32::from_le_bytes([head[24], head[25], head[26], head[27]]) as f64;
    let bits = u16::from_le_bytes([head[34], head[35]]) as f64;
    if channels <= 0.0 || rate <= 0.0 || bits <= 0.0 {
        return None;
    }
    Some(rate * channels * bits / 8.0)
}

/// The WAV format is forced to s16 mono 44.1 kHz, so how much audio has
/// been written can be read even while the header still carries its
/// placeholder sizes: ao_pcm does not fill the header in until the file is
/// closed, and a switch driven by a placeholder header never fires.
const FORCED_BYTES_PER_SECOND: f64 = 44100.0 * 2.0;

fn written_seconds(path: &Path) -> f64 {
    let len = match fs::metadata(path) {
        Ok(m) => m.len() as f64,
        Err(_) => return 0.0,
    };
    let bps = match wav_bytes_per_second(path) {
        Some(v) if v > 0.0 => v,
        _ => FORCED_BYTES_PER_SECOND,
    };
    ((len - 44.0).max(0.0)) / bps
}

struct Playback {
    seconds: f64,
    switch_pos: Option<f64>,
    switched: bool,
    timed_out: bool,
    tracks: Vec<Track>,
    aid_after: String,
}

/// Play a file into a WAV.
///
/// A switch run sends the audio through a named pipe drained at real time
/// (see pipe.rs). ao=pcm on a file is untimed: it takes the whole stream
/// before wall time exists, so a switch "at three seconds" has no moment to
/// happen at. With the sink in place the player's clock runs in real time and
/// the switch happens during playback, which is the thing being measured.
fn play_to_wav(
    mpv: &Mpv,
    file: &str,
    aid: &str,
    wav: &Path,
    switch_to: Option<&str>,
    extra: &[(&str, &str)],
    deadline_secs: u64,
) -> Result<Playback, String> {
    let _ = fs::remove_file(wav);
    set_opt(mpv, "vo", "null")?;
    set_opt(mpv, "vid", "no")?;
    set_opt(mpv, "ao", "pcm")?;
    // Force the dump format so bytes-on-disk can be read as seconds.
    set_opt(mpv, "audio-format", "s16")?;
    set_opt(mpv, "audio-channels", "mono")?;
    set_opt(mpv, "audio-samplerate", "44100")?;
    // No `audio=yes`: libmpv rejects that option name (rc=-7) and audio is
    // on by default. Track selection is `aid`, which is what matters here.
    set_opt(mpv, "aid", aid)?;
    for (k, v) in extra {
        set_opt(mpv, k, v)?;
    }
    let sink = match switch_to {
        Some(_) => {
            let sink = pipe::open(wav.to_path_buf())?;
            set_opt(mpv, "ao-pcm-file", &sink.pipe_path)?;
            // The reader writes the WAV header itself; the ao must not.
            set_opt(mpv, "ao-pcm-waveheader", "no")?;
            Some(sink)
        }
        None => {
            set_opt(mpv, "ao-pcm-file", &wav.to_string_lossy())?;
            set_opt(mpv, "ao-pcm-waveheader", "yes")?;
            None
        }
    };
    load_and_wait(mpv, file, 30)?;
    let tracks = track_list(mpv);

    let mut switched = false;
    let mut switch_pos: Option<f64> = None;
    let mut timed_out = false;
    let mut trace: Vec<(u128, Option<f64>, f64)> = Vec::new();
    let started = Instant::now();
    let deadline = Instant::now() + Duration::from_secs(deadline_secs);
    loop {
        unsafe {
            let ev = mpv.wait(0.005);
            if !ev.is_null() {
                match (*ev).event_id {
                    MPV_EVENT_END_FILE => break,
                    MPV_EVENT_SHUTDOWN => break,
                    _ => {}
                }
            }
        }
        if let Some(target) = switch_to {
            if !switched {
                let pos = prop_f64(mpv, "time-pos");
                let written = written_seconds(wav);
                if trace.len() < 80 {
                    trace.push((started.elapsed().as_millis(), pos, written));
                }
                // Driven by how much audio has actually been captured, not
                // by the player's clock: the sink is the ground truth for
                // what the measurement will see, and a slow load can put the
                // clock well past three seconds before this loop even starts.
                let crossed = written >= SWITCH_AT;
                if crossed {
                    set_prop_string(mpv, "aid", target)?;
                    switched = true;
                    switch_pos = Some(written);
                }
            }
        }
        if Instant::now() > deadline {
            timed_out = true;
            break;
        }
    }
    let aid_after = prop(mpv, "aid").unwrap_or_default();
    if !trace.is_empty() {
        println!(
            "[tracks] switch poll trace: {} samples over {} ms, last pos={:?} written={:.2}s",
            trace.len(),
            trace.last().map(|t| t.0).unwrap_or(0),
            trace.last().map(|t| t.1).unwrap_or(None),
            trace.last().map(|t| t.2).unwrap_or(0.0)
        );
    }
    if let Some(sink) = sink {
        println!(
            "[tracks] real-time sink drained {} bytes ({:.2}s of audio) into {}",
            sink.bytes.load(std::sync::atomic::Ordering::SeqCst),
            sink.bytes.load(std::sync::atomic::Ordering::SeqCst) as f64 / pipe::BYTES_PER_SECOND as f64,
            json_escape(&sink.wav_path.to_string_lossy())
        );
    }
    Ok(Playback {
        seconds: written_seconds(wav),
        switch_pos,
        switched,
        timed_out,
        tracks,
        aid_after,
    })
}

/// Render the frame at `start` into a buffer and write it as a BMP.
/// Returns (rgb0 pixels, stride, sub-text as mpv reports it).
fn capture_frame(
    mpv: &Mpv,
    file: &str,
    start: f64,
    sid: &str,
    w: i32,
    h: i32,
    bmp: &Path,
) -> Result<(Vec<u8>, usize, String), String> {
    unsafe {
        set_opt(mpv, "vo", "libmpv")?;
        set_opt(mpv, "hwdec", "no")?;
        set_opt(mpv, "audio", "no")?;
        set_opt(mpv, "ao", "null")?;
        set_opt(mpv, "sub-auto", "no")?;
        set_opt(mpv, "sid", sid)?;
        set_opt(mpv, "start", &format!("{:.3}", start))?;
        set_opt(mpv, "pause", "yes")?;

        let stride = (((w as usize) * 4) + 63) & !63usize;
        let buffer_len = match stride.checked_mul(h as usize) {
            Some(n) if n > 0 && n <= 64 * 1024 * 1024 => n,
            _ => return Err("invalid render target size".to_string()),
        };
        let mut aligned = vec![render_sw::Aligned64([0u8; 64]); buffer_len / 64];
        let mut api = *b"sw\0";
        let mut create_params = [
            render_sw::RenderParam {
                kind: render_sw::API_TYPE,
                data: api.as_mut_ptr() as *mut c_void,
            },
            render_sw::RenderParam { kind: 0, data: ptr::null_mut() },
        ];
        let mut ctx: *mut c_void = ptr::null_mut();
        let rc = (mpv.render_create)(&mut ctx, mpv.handle, create_params.as_mut_ptr());
        if rc < 0 || ctx.is_null() {
            return Err(format!("mpv_render_context_create(sw) failed rc={}", rc));
        }
        (mpv.render_set_update)(ctx, Some(render_sw::on_update), ptr::null_mut());

        if let Err(e) = load_and_wait(mpv, file, 30) {
            (mpv.render_free)(ctx);
            return Err(e);
        }

        let mut size_param = [w, h];
        let mut format_param = *b"rgb0\0";
        let mut stride_param = stride;
        let dst = aligned.as_mut_ptr().cast::<u8>();
        let mut params = render_sw::make_params(
            w, h, stride, dst, &mut size_param, &mut format_param, &mut stride_param,
        );

        let mut frames = 0usize;
        let mut best: Vec<u8> = Vec::new();
        let mut best_mean = 0.0f64;
        let deadline = Instant::now() + Duration::from_secs(20);
        while Instant::now() < deadline {
            let ev = mpv.wait(0.01);
            if !ev.is_null() && (*ev).event_id == MPV_EVENT_SHUTDOWN {
                break;
            }
            let draw = (mpv.render_draw)(ctx, params.as_mut_ptr());
            if draw >= 0 {
                frames += 1;
                let view = std::slice::from_raw_parts(aligned.as_ptr().cast::<u8>(), buffer_len);
                let (_, mean) = render_sw::colour_stats(view, w, h, stride);
                if mean > best_mean {
                    best_mean = mean;
                    best = view.to_vec();
                }
                if frames > 4 && best_mean > 1.0 {
                    break;
                }
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        let text = prop(mpv, "sub-text").unwrap_or_default();
        (mpv.render_free)(ctx);
        if best.is_empty() {
            return Err(format!("no frame was rendered ({} attempts)", frames));
        }
        let _ = render_sw::write_bmp(&bmp.to_string_lossy(), &best, w, h, stride);
        Ok((best, stride, text))
    }
}

struct SwitchResult {
    switch_pos: f64,
    measured_pos: f64,
    lag: f64,
    before: Vec<analysis::Slice>,
    after: Vec<analysis::Slice>,
    ok: bool,
    failures: Vec<String>,
}

/// Judge a switch run: the slices fully before the recorded switch position
/// must be the first track and the slices fully after it the second. Both
/// halves are asserted; a run whose second half is missing fails, because a
/// switch that only ever proves the first track proves nothing.
fn judge_switch(
    wav: &Path,
    played: Result<Playback, String>,
    before_hz: u32,
    after_hz: u32,
    to_aid: &str,
) -> SwitchResult {
    let mut out = SwitchResult {
        switch_pos: 0.0,
        measured_pos: 0.0,
        lag: 0.0,
        before: Vec::new(),
        after: Vec::new(),
        ok: false,
        failures: Vec::new(),
    };
    let p = match played {
        Ok(p) => p,
        Err(e) => {
            out.failures.push(format!("switch playback failed: {}", e));
            return out;
        }
    };
    if !p.switched {
        out.failures.push(format!(
            "the switch was never issued: playback ended at {:.2}s{}",
            p.seconds,
            if p.timed_out { " (timed out)" } else { "" }
        ));
        return out;
    }
    let pos = match p.switch_pos {
        Some(v) => v,
        None => {
            out.failures.push("the switch was issued but no position was recorded".to_string());
            return out;
        }
    };
    out.switch_pos = pos;
    // The specific track, not merely "the frequency changed": a switch that
    // always lands on the other track would pass a change test and fail here.
    if p.aid_after.trim() != to_aid {
        out.failures.push(format!(
            "after the switch mpv reports aid={} but {} was asked for",
            if p.aid_after.is_empty() { "?" } else { p.aid_after.trim() },
            to_aid
        ));
        return out;
    }
    let bytes = match fs::read(wav) {
        Ok(b) => b,
        Err(e) => {
            out.failures.push(format!("switch wav missing: {}", e));
            return out;
        }
    };
    let parsed = match analysis::parse_wav(&bytes) {
        Ok(w) => w,
        Err(e) => {
            out.failures.push(format!("switch wav parse failed: {}", e));
            return out;
        }
    };
    let all = analysis::slices(&parsed.samples, parsed.sample_rate, WINDOW);
    // Judge by where the audio actually changes track, not by the player's
    // clock: the drain can lag the player, and a lag is a fact to measure
    // rather than a tolerance to invent. The switch is proven by the audio
    // going from the first track to the second exactly once, starting with
    // the first and ending with the second, and never changing before the
    // request.
    let mut transition: Option<usize> = None;
    for (i, sl) in all.iter().enumerate() {
        if analysis::near(sl.hz, after_hz, TOL_PCT) && !analysis::near(sl.hz, before_hz, TOL_PCT) {
            transition = Some(i);
            break;
        }
    }
    let idx = match transition {
        Some(i) => i,
        None => {
            out.failures.push(format!(
                "the drained audio never reached {} Hz, so the switch never landed in the sound",
                after_hz
            ));
            return out;
        }
    };
    out.before = all[..idx].to_vec();
    out.after = all[idx..].to_vec();
    out.measured_pos = all[idx].start;
    out.lag = all[idx].start - pos;
    out.ok = true;
    if out.before.len() < MIN_SLICES {
        out.ok = false;
        out.failures.push(format!(
            "the audio changed track after only {} slices, so the first track was barely played",
            out.before.len()
        ));
    }
    if out.after.len() < MIN_SLICES {
        out.ok = false;
        out.failures.push(format!(
            "the audio changed track with only {} slices left, so the second track was barely played",
            out.after.len()
        ));
    }
    if out.lag < -SWITCH_GUARD {
        out.ok = false;
        out.failures.push(format!(
            "the audio changed track at {:.2}s, before the switch was requested at {:.2}s",
            out.measured_pos, pos
        ));
    }
    for sl in &out.before {
        if !analysis::near(sl.hz, before_hz, TOL_PCT) {
            out.ok = false;
            out.failures.push(format!(
                "before the change, slice at {:.1}s measured {} Hz, expected {} Hz",
                sl.start, sl.hz, before_hz
            ));
            break;
        }
    }
    for sl in &out.after {
        if !analysis::near(sl.hz, after_hz, TOL_PCT) {
            out.ok = false;
            out.failures.push(format!(
                "after the change, slice at {:.1}s measured {} Hz, expected {} Hz",
                sl.start, sl.hz, after_hz
            ));
            break;
        }
    }
    out
}

fn json_slices(slices: &[analysis::Slice]) -> String {
    let mut s = String::from("[");
    for (i, sl) in slices.iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        s.push_str(&format!("{{\"t\":{:.1},\"hz\":{}}}", sl.start, sl.hz));
    }
    s.push(']');
    s
}

pub fn run(mode: &str, file: &str, dll: &str) -> i32 {
    match mode {
        "--tracks" => gate(file, dll),
        "--tracks-absent" => absent(file, dll),
        "--tracks-nodecoder" => nodecoder(file, dll),
        _ => {
            eprintln!("unknown tracks mode {}", mode);
            64
        }
    }
}

fn open(dll: &str) -> Mpv {
    unsafe { load_mpv(dll) }
}

/// The gate itself: both audio tracks, a live switch between them, and the
/// subtitle track drawn rather than merely selected.
fn gate(file: &str, dll: &str) -> i32 {
    let started = Instant::now();
    let out = out_dir();
    let mut failures: Vec<String> = Vec::new();
    let mut audio_json: Vec<String> = Vec::new();
    let mut version = String::new();

    for (aid, want, label) in [("1", 440u32, "eng"), ("2", 880u32, "ara")] {
        let wav = out.join(format!("track-{}.wav", label));
        let mpv = open(dll);
        if version.is_empty() {
            version = prop(&mpv, "mpv-version").unwrap_or_default();
        }
        let played = play_to_wav(&mpv, file, aid, &wav, None, &[], 180);
        unsafe { (mpv.terminate_destroy)(mpv.handle) };

        let mut measured = 0u32;
        let mut slices = Vec::new();
        let mut seconds = 0.0f64;
        let mut note = String::new();
        let mut lang = String::new();
        match played {
            Ok(p) => {
                seconds = p.seconds;
                lang = p
                    .tracks
                    .iter()
                    .find(|t| t.id == aid)
                    .map(|t| t.lang.clone())
                    .unwrap_or_default();
                match fs::read(&wav) {
                    Ok(bytes) => match analysis::parse_wav(&bytes) {
                        Ok(w) => {
                            slices = analysis::slices(&w.samples, w.sample_rate, WINDOW);
                            if let Some(best) = slices.iter().max_by(|a, b| a.rms.partial_cmp(&b.rms).unwrap_or(std::cmp::Ordering::Equal)) {
                                measured = best.hz;
                            }
                        }
                        Err(e) => note = format!("wav parse failed: {}", e),
                    },
                    Err(e) => note = format!("wav missing: {}", e),
                }
            }
            Err(e) => note = e,
        }
        let mut ok = note.is_empty() && slices.len() >= 5;
        if ok {
            for sl in &slices {
                if !analysis::near(sl.hz, want, TOL_PCT) {
                    ok = false;
                    failures.push(format!(
                        "track {} ({}): slice at {:.1}s measured {} Hz, expected {} Hz",
                        aid, label, sl.start, sl.hz, want
                    ));
                    break;
                }
            }
        } else if note.is_empty() {
            failures.push(format!(
                "track {} ({}): {} slices, too few to judge",
                aid,
                label,
                slices.len()
            ));
        } else {
            failures.push(format!("track {} ({}): could not be measured: {}", aid, label, note));
        }
        if ok {
            println!(
                "[tracks] track {} ({}, {}): {:.2}s of audio, {} slices, every slice {} Hz",
                aid,
                label,
                lang,
                seconds,
                slices.len(),
                want
            );
        }
        audio_json.push(format!(
            "{{\"aid\":\"{}\",\"label\":\"{}\",\"lang\":\"{}\",\"expect_hz\":{},\"measured_hz\":{},\"seconds\":{:.2},\"slices\":{},\"wav\":\"{}\",\"ok\":{}{}}}",
            aid,
            label,
            lang,
            want,
            measured,
            seconds,
            slices.len(),
            json_escape(&wav.to_string_lossy()),
            ok,
            if note.is_empty() {
                String::new()
            } else {
                format!(",\"note\":\"{}\"", json_escape(&note))
            }
        ));
    }

    // The switch, in both directions, through a real-time sink. Both
    // directions on purpose: a test that only checks that the frequency
    // changed would pass on a bug that always switches to the other track
    // rather than to the one asked for.
    let mut switch_json: Vec<String> = Vec::new();
    for (label, from_aid, from_hz, to_aid, to_hz) in [
        ("english-to-arabic", "1", 440u32, "2", 880u32),
        ("arabic-to-english", "2", 880u32, "1", 440u32),
    ] {
        let wav = out.join(format!("track-switch-{}.wav", label));
        let mpv = open(dll);
        let played = play_to_wav(&mpv, file, from_aid, &wav, Some(to_aid), &[], 180);
        unsafe { (mpv.terminate_destroy)(mpv.handle) };
        let judged = judge_switch(&wav, played, from_hz, to_hz, to_aid);
        failures.extend(judged.failures.iter().cloned());
        if judged.ok {
            println!(
                "[tracks] switch {} ({} Hz to {} Hz): asked at {:.2}s, the sound changed at {:.2}s (lag {:+.2}s), {} slices before all {} Hz, {} slices after all {} Hz",
                label,
                from_hz,
                to_hz,
                judged.switch_pos,
                judged.measured_pos,
                judged.lag,
                judged.before.len(),
                from_hz,
                judged.after.len(),
                to_hz
            );
        }
        switch_json.push(format!(
            "{{\"name\":\"{}\",\"from_aid\":\"{}\",\"to_aid\":\"{}\",\"before_hz\":{},\"after_hz\":{},\"requested_pos\":{:.2},\"measured_pos\":{:.2},\"lag\":{:.2},\"before\":{},\"after\":{},\"ok\":{}}}",
            label,
            from_aid,
            to_aid,
            from_hz,
            to_hz,
            judged.switch_pos,
            judged.measured_pos,
            judged.lag,
            json_slices(&judged.before),
            json_slices(&judged.after),
            judged.ok
        ));
    }

    // The subtitle: drawn, or merely selected.
    let (w, h) = (640i32, 360i32);
    let off_a = out.join("subs-off-a.bmp");
    let off_b = out.join("subs-off-b.bmp");
    let on = out.join("subs-on.bmp");
    let mut sub_text = String::new();
    let mut diff_pixels = 0usize;
    let mut diff_band = 0usize;
    let mut control_pixels = 0usize;
    let mut subs_ok = false;

    let run_capture = |sid: &str, path: &Path| -> Result<(Vec<u8>, usize, String), String> {
        let mpv = open(dll);
        let res = capture_frame(&mpv, file, SUBS_AT, sid, w, h, path);
        unsafe { (mpv.terminate_destroy)(mpv.handle) };
        res
    };

    let a = run_capture("no", &off_a);
    let b = run_capture("no", &off_b);
    let c = run_capture("1", &on);
    match (&a, &b, &c) {
        (Ok((pa, stride_a, _)), Ok((pb, _, _)), Ok((pc, stride_c, text))) => {
            sub_text = text.clone();
            let (control, _) = analysis::frame_diff(pa, pb, w as usize, h as usize, *stride_a, 16);
            let (total, band) = analysis::frame_diff(pa, pc, w as usize, h as usize, *stride_c, 16);
            control_pixels = control;
            diff_pixels = total;
            diff_band = band;
            subs_ok = control == 0 && total >= MIN_SUB_PIXELS && band * 100 >= total * SUB_BAND_PCT;
            if control != 0 {
                failures.push(format!(
                    "the control is not stable: two identical no-subtitle captures differ in {} pixels",
                    control
                ));
            }
            if total < MIN_SUB_PIXELS {
                failures.push(format!(
                    "subtitle on/off differ in only {} pixels at {:.1}s, expected at least {}",
                    total, SUBS_AT, MIN_SUB_PIXELS
                ));
            }
            if total > 0 && band * 100 < total * SUB_BAND_PCT {
                failures.push(format!(
                    "only {} of {} changed pixels are in the bottom band, expected at least {}%",
                    band, total, SUB_BAND_PCT
                ));
            }
            if subs_ok {
                println!(
                    "[tracks] subs at {:.1}s: {} px differ, {} in the bottom band, control {} px, sub-text=\"{}\"",
                    SUBS_AT, total, band, control, sub_text
                );
            }
        }
        _ => {
            for r in [a.as_ref().err(), b.as_ref().err(), c.as_ref().err()].into_iter().flatten() {
                failures.push(format!("subtitle capture failed: {}", r));
            }
        }
    }

    let elapsed = started.elapsed().as_millis();
    let body = format!(
        "{{\n  \"mode\": \"tracks\",\n  \"file\": \"{}\",\n  \"mpv_version\": \"{}\",\n  \"audio\": [{}],\n  \"switches\": [{}],\n  \"subs\": {{\"at\": {:.1}, \"sub_text\": \"{}\", \"diff_pixels\": {}, \"diff_in_bottom\": {}, \"control_pixels\": {}, \"frames\": [\"{}\", \"{}\", \"{}\"], \"ok\": {}}},\n  \"failures\": [{}],\n  \"ok\": {},\n  \"elapsed_ms\": {}\n}}\n",
        json_escape(file),
        json_escape(&version),
        audio_json.join(","),
        switch_json.join(","),
        SUBS_AT,
        json_escape(&sub_text),
        diff_pixels,
        diff_band,
        control_pixels,
        json_escape(&off_a.to_string_lossy()),
        json_escape(&off_b.to_string_lossy()),
        json_escape(&on.to_string_lossy()),
        subs_ok,
        failures
            .iter()
            .map(|f| format!("\"{}\"", json_escape(f)))
            .collect::<Vec<String>>()
            .join(","),
        failures.is_empty(),
        elapsed
    );
    let _ = fs::write(out.join("tracks.json"), body.clone());
    print!("{}", body);

    if failures.is_empty() {
        println!("[tracks] TRACK GATE PASSED");
        EXIT_OK
    } else {
        for f in &failures {
            eprintln!("[tracks] FAILED: {}", f);
        }
        println!("[tracks] TRACK GATE FAILED: {}", failures.len());
        EXIT_FAILED
    }
}

/// A requested track that the file does not have. The line must name it,
/// and the proof must show nothing was played instead of it: a silent
/// fallback to the default track is the failure this exists to catch.
fn absent(file: &str, dll: &str) -> i32 {
    let out = out_dir();
    let wav = out.join("track-absent.wav");
    let _ = fs::remove_file(&wav);
    let mpv = open(dll);
    let mut code = EXIT_EXPECTED_FAILURE;

    let mut setup = set_opt(&mpv, "vo", "null");
    if setup.is_ok() {
        setup = set_opt(&mpv, "vid", "no");
    }
    if setup.is_ok() {
        setup = set_opt(&mpv, "pause", "yes");
    }
    if setup.is_ok() {
        setup = set_opt(&mpv, "ao", "pcm");
    }
    if setup.is_ok() {
        setup = set_opt(&mpv, "ao-pcm-file", &wav.to_string_lossy());
    }
    let loaded = match &setup {
        Err(e) => Err(e.clone()),
        Ok(()) => load_and_wait(&mpv, file, 30),
    };
    let tracks = if loaded.is_ok() { track_list(&mpv) } else { Vec::new() };

    println!(
        "track gate: requested audio track 99 is not in this file; it has {} audio track(s) ({}) and none is 99, so nothing was played",
        tracks.len(),
        describe(&tracks)
    );

    if loaded.is_err() {
        eprintln!("[tracks] the file did not load, so the absent-track line is not evidence");
        code = EXIT_FAILED;
    } else {
        let accepted = set_prop_string(&mpv, "aid", "99").is_ok();
        if accepted {
            let _ = set_prop_string(&mpv, "pause", "no");
            let deadline = Instant::now() + Duration::from_secs(8);
            loop {
                unsafe {
                    let ev = mpv.wait(0.05);
                    if !ev.is_null() {
                        match (*ev).event_id {
                            MPV_EVENT_END_FILE | MPV_EVENT_SHUTDOWN => break,
                            _ => {}
                        }
                    }
                }
                if Instant::now() > deadline {
                    break;
                }
            }
        } else {
            println!("[tracks] mpv refused the selection of an absent track outright, so playback never started");
        }
    }
    unsafe { (mpv.terminate_destroy)(mpv.handle) };

    if loaded.is_ok() {
        let samples = fs::read(&wav)
            .ok()
            .and_then(|b| analysis::parse_wav(&b).ok())
            .map(|w| w.samples.len())
            .unwrap_or(0);
        println!("[tracks] absent-track run wrote {} samples", samples);
        if samples > 0 {
            eprintln!(
                "[tracks] FAILED: a track that is not in the file still produced {} samples, so another track played silently",
                samples
            );
            code = EXIT_FAILED;
        }
    }
    code
}

/// The audio tracks in the file, read from a load that plays nothing. The
/// track list is gone once playback ends, and the attempt whose audio output
/// cannot open has no list of its own, so the name is fetched on its own.
fn fixture_tracks(file: &str, dll: &str) -> Vec<Track> {
    let mpv = open(dll);
    let _ = set_opt(&mpv, "vo", "null");
    let _ = set_opt(&mpv, "vid", "no");
    let tracks = match load_and_wait(&mpv, file, 30) {
        Ok(()) => track_list(&mpv),
        Err(_) => Vec::new(),
    };
    unsafe { (mpv.terminate_destroy)(mpv.handle) };
    // A list can come back with entries whose fields are all empty when the
    // properties are not readable yet. An entry with no id names nothing, so
    // it is not a usable answer.
    let mut tracks = tracks;
    tracks.retain(|t| !t.id.is_empty());
    tracks
}

/// A track that cannot be made to produce sound. Two attempts, because
/// libmpv accepted `ad=no` and then ignored it: the first asks for no audio
/// decoder at all, the second points the audio output at a path that cannot
/// be opened. Whichever one actually produces zero samples is the one the
/// line reports, and the line has to name the track and the cause.
fn nodecoder(file: &str, dll: &str) -> i32 {
    let out = out_dir();
    let attempts: [(&str, &[(&str, &str)], PathBuf); 2] = [
        ("no audio decoder", &[("ad", "")], out.join("track-nodecoder-a.wav")),
        (
            "the audio output could not be opened",
            &[],
            out.join("missing-dir").join("track-nodecoder-b.wav"),
        ),
    ];
    let mut produced: Vec<String> = Vec::new();
    let mut known: Vec<Track> = fixture_tracks(file, dll);
    for (label, extra, wav) in attempts.iter() {
        let mpv = open(dll);
        let played = play_to_wav(&mpv, file, "1", wav, None, extra, 30);
        unsafe { (mpv.terminate_destroy)(mpv.handle) };
        let samples = fs::read(wav)
            .ok()
            .and_then(|b| analysis::parse_wav(&b).ok())
            .map(|w| w.samples.len())
            .unwrap_or(0);
        match played {
            Ok(p) => {
                let usable: Vec<Track> =
                    p.tracks.iter().filter(|t| !t.id.is_empty()).cloned().collect();
                if !usable.is_empty() {
                    known = usable;
                }
                // The id is always named. If the file's names are not
                // available at that moment, say so rather than print an
                // empty track.
                let (id, lang, title) = match known.first() {
                    Some(t) => (t.id.clone(), t.lang.clone(), t.title.clone()),
                    None => (
                        "1".to_string(),
                        "language unknown".to_string(),
                        "name unavailable".to_string(),
                    ),
                };
                println!("[tracks] attempt '{}': {} samples", label, samples);
                if samples == 0 {
                    println!(
                        "track gate: audio track {} ({}, {}) produced 0 samples: {}",
                        id,
                        if lang.is_empty() { "?" } else { &lang },
                        if title.is_empty() { "no title" } else { &title },
                        label
                    );
                    return EXIT_EXPECTED_FAILURE;
                }
                produced.push(format!("{} ({} samples)", label, samples));
            }
            Err(e) => {
                println!("[tracks] attempt '{}' did not play at all: {}", label, e);
                produced.push(format!("{} (did not play: {})", label, e));
            }
        }
    }
    eprintln!(
        "[tracks] FAILED: no attempt stopped the audio, so the line was never exercised: {}",
        produced.join("; ")
    );
    EXIT_FAILED
}
