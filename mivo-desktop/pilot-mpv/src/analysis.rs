// Measurement code for the track gate, with no Windows calls and no
// libmpv: it parses the WAV that `ao=pcm` writes and compares rendered
// frames. Everything in this file compiles and runs on any host, so the
// instrument can be tested before it is pointed at the player.
//
// Why a WAV at all: reading back `aid=2` says what mpv was asked for.
// The dominant frequency of the samples that actually came out says what
// played. The fixture's two audio tracks are titled 440 Hz and 880 Hz for
// exactly this reason.

#[derive(Debug)]
pub struct Wav {
    pub sample_rate: u32,
    pub channels: u16,
    pub bits: u16,
    pub format: u16,
    pub samples: Vec<f64>,
    pub seconds: f64,
}

fn le16(b: &[u8], at: usize) -> Option<u16> {
    if at + 2 > b.len() {
        return None;
    }
    Some(u16::from_le_bytes([b[at], b[at + 1]]))
}

fn le32(b: &[u8], at: usize) -> Option<u32> {
    if at + 4 > b.len() {
        return None;
    }
    Some(u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]))
}

/// Parse a RIFF/WAVE file. Handles PCM 8/16/24/32 and IEEE float 32/64,
/// mono or multi-channel, and a data chunk whose declared size is a
/// placeholder (some writers leave 0xFFFFFFFF in a streamed file).
pub fn parse_wav(bytes: &[u8]) -> Result<Wav, String> {
    if bytes.len() < 44 {
        return Err(format!("wav is only {} bytes", bytes.len()));
    }
    if &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("not a RIFF/WAVE file".to_string());
    }
    let mut format = 0u16;
    let mut channels = 0u16;
    let mut sample_rate = 0u32;
    let mut bits = 0u16;
    let mut data: Option<(usize, usize)> = None;
    let mut at = 12usize;
    while at + 8 <= bytes.len() {
        let id = &bytes[at..at + 4];
        let size = le32(bytes, at + 4).ok_or("truncated chunk header")? as usize;
        let body = at + 8;
        if id == b"fmt " {
            format = le16(bytes, body).ok_or("truncated fmt")?;
            channels = le16(bytes, body + 2).ok_or("truncated fmt")?;
            sample_rate = le32(bytes, body + 4).ok_or("truncated fmt")?;
            bits = le16(bytes, body + 14).ok_or("truncated fmt")?;
            // WAVE_FORMAT_EXTENSIBLE: the real format is the first two
            // bytes of the sub-format GUID at offset 24.
            if format == 0xFFFE {
                if let Some(sub) = le16(bytes, body + 24) {
                    format = sub;
                }
            }
        } else if id == b"data" {
            let avail = bytes.len() - body;
            let take = if size == 0 || size > avail || size == u32::MAX as usize {
                avail
            } else {
                size
            };
            data = Some((body, take));
            break;
        }
        // Chunks are word aligned.
        at = body + size + (size & 1);
    }
    let (start, len) = data.ok_or("no data chunk")?;
    if channels == 0 {
        return Err("fmt says zero channels".to_string());
    }
    if sample_rate == 0 {
        return Err("fmt says zero sample rate".to_string());
    }
    let raw = &bytes[start..start + len];
    let bytes_per = (bits as usize + 7) / 8;
    if bytes_per == 0 {
        return Err("fmt says zero bits per sample".to_string());
    }
    let frames = raw.len() / (bytes_per * channels as usize);
    let mut samples = Vec::with_capacity(frames);
    for f in 0..frames {
        let mut sum = 0.0f64;
        for c in 0..channels as usize {
            let p = (f * channels as usize + c) * bytes_per;
            let s = match (format, bits) {
                (1, 8) => (raw[p] as f64 - 128.0) / 128.0,
                (1, 16) => i16::from_le_bytes([raw[p], raw[p + 1]]) as f64 / 32768.0,
                (1, 24) => {
                    let v = (raw[p] as i32)
                        | ((raw[p + 1] as i32) << 8)
                        | ((raw[p + 2] as i32) << 16);
                    let v = (v << 8) >> 8; // sign extend 24 -> 32
                    v as f64 / 8_388_608.0
                }
                (1, 32) => i32::from_le_bytes([raw[p], raw[p + 1], raw[p + 2], raw[p + 3]]) as f64
                    / 2_147_483_648.0,
                (3, 32) => f32::from_le_bytes([raw[p], raw[p + 1], raw[p + 2], raw[p + 3]]) as f64,
                (3, 64) => f64::from_le_bytes([
                    raw[p],
                    raw[p + 1],
                    raw[p + 2],
                    raw[p + 3],
                    raw[p + 4],
                    raw[p + 5],
                    raw[p + 6],
                    raw[p + 7],
                ]),
                _ => return Err(format!("unsupported format={} bits={}", format, bits)),
            };
            sum += s;
        }
        samples.push(sum / channels as f64);
    }
    let seconds = if sample_rate == 0 {
        0.0
    } else {
        frames as f64 / sample_rate as f64
    };
    Ok(Wav { sample_rate, channels, bits, format, samples, seconds })
}

/// Magnitude of one frequency in a slice (Goertzel). Cheaper and more
/// precise than a full FFT when the question is "which tone is this".
fn goertzel(samples: &[f64], sample_rate: u32, freq: f64) -> f64 {
    let k = 2.0 * std::f64::consts::PI * freq / sample_rate as f64;
    let coeff = 2.0 * k.cos();
    let mut s1 = 0.0f64;
    let mut s2 = 0.0f64;
    for x in samples {
        let s0 = x + coeff * s1 - s2;
        s2 = s1;
        s1 = s0;
    }
    (s1 * s1 + s2 * s2 - coeff * s1 * s2).max(0.0).sqrt()
}

/// The strongest frequency in a slice, searched between lo and hi.
pub fn dominant_hz(samples: &[f64], sample_rate: u32, lo: u32, hi: u32, step: u32) -> u32 {
    let mut best_hz = 0u32;
    let mut best = -1.0f64;
    let mut f = lo;
    while f <= hi {
        let m = goertzel(samples, sample_rate, f as f64);
        if m > best {
            best = m;
            best_hz = f;
        }
        f += step;
    }
    best_hz
}

#[derive(Clone, Debug)]
pub struct Slice {
    pub start: f64,
    pub hz: u32,
    pub rms: f64,
}

/// Half-second slices across the whole file, so a switch can be seen in
/// both halves instead of only at the endpoint.
pub fn slices(samples: &[f64], sample_rate: u32, window: f64) -> Vec<Slice> {
    let n = ((sample_rate as f64 * window).round() as usize).max(1);
    let mut out = Vec::new();
    let mut at = 0usize;
    while at + n <= samples.len() {
        let s = &samples[at..at + n];
        let rms = (s.iter().map(|x| x * x).sum::<f64>() / s.len() as f64).sqrt();
        out.push(Slice {
            start: at as f64 / sample_rate as f64,
            hz: dominant_hz(s, sample_rate, 100, 1200, 4),
            rms,
        });
        at += n;
    }
    out
}

pub fn near(hz: u32, want: u32, tol_pct: f64) -> bool {
    if want == 0 {
        return false;
    }
    let d = (hz as f64 - want as f64).abs() / want as f64 * 100.0;
    d <= tol_pct
}

/// Count pixels that differ between two rgb0 frames, and how many of them
/// are in the bottom 40% of the picture (where the fixture's dialogue
/// sits). A frame compared with itself is the control and must give 0.
pub fn frame_diff(
    a: &[u8],
    b: &[u8],
    w: usize,
    h: usize,
    stride: usize,
    threshold: u8,
) -> (usize, usize) {
    let band_row = (h as f64 * 0.6) as usize;
    let mut total = 0usize;
    let mut in_band = 0usize;
    for y in 0..h {
        let row = y * stride;
        for x in 0..w {
            let p = row + x * 4;
            if p + 2 >= a.len() || p + 2 >= b.len() {
                continue;
            }
            let d = (a[p] as i32 - b[p] as i32)
                .abs()
                .max((a[p + 1] as i32 - b[p + 1] as i32).abs())
                .max((a[p + 2] as i32 - b[p + 2] as i32).abs());
            if d > threshold as i32 {
                total += 1;
                if y >= band_row {
                    in_band += 1;
                }
            }
        }
    }
    (total, in_band)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav_bytes(format: u16, channels: u16, bits: u16, rate: u32, payload: &[u8]) -> Vec<u8> {
        let mut v = Vec::new();
        v.extend_from_slice(b"RIFF");
        v.extend_from_slice(&((36 + payload.len()) as u32).to_le_bytes());
        v.extend_from_slice(b"WAVEfmt ");
        v.extend_from_slice(&16u32.to_le_bytes());
        v.extend_from_slice(&format.to_le_bytes());
        v.extend_from_slice(&channels.to_le_bytes());
        v.extend_from_slice(&rate.to_le_bytes());
        v.extend_from_slice(&(rate * channels as u32 * (bits as u32 / 8)).to_le_bytes());
        v.extend_from_slice(&(channels * (bits / 8)).to_le_bytes());
        v.extend_from_slice(&bits.to_le_bytes());
        v.extend_from_slice(b"data");
        v.extend_from_slice(&(payload.len() as u32).to_le_bytes());
        v.extend_from_slice(payload);
        v
    }

    fn tone(hz: f64, rate: u32, seconds: f64) -> Vec<f64> {
        let n = (rate as f64 * seconds) as usize;
        (0..n)
            .map(|i| (2.0 * std::f64::consts::PI * hz * i as f64 / rate as f64).sin() * 0.5)
            .collect()
    }

    #[test]
    fn reads_16_bit_mono_and_finds_the_tone() {
        let rate = 44100u32;
        let t = tone(440.0, rate, 1.0);
        let mut payload = Vec::new();
        for s in &t {
            payload.extend_from_slice(&((s * 32767.0) as i16).to_le_bytes());
        }
        let bytes = wav_bytes(1, 1, 16, rate, &payload);
        let w = parse_wav(&bytes).expect("parse");
        assert_eq!(w.sample_rate, rate);
        assert_eq!(w.channels, 1);
        assert!((w.seconds - 1.0).abs() < 0.01, "seconds {}", w.seconds);
        assert_eq!(dominant_hz(&w.samples, rate, 100, 1200, 4), 440);
    }

    #[test]
    fn reads_float32_stereo_and_finds_880() {
        let rate = 44100u32;
        let t = tone(880.0, rate, 0.5);
        let mut payload = Vec::new();
        for s in &t {
            let b = (*s as f32).to_le_bytes();
            payload.extend_from_slice(&b);
            payload.extend_from_slice(&b);
        }
        let bytes = wav_bytes(3, 2, 32, rate, &payload);
        let w = parse_wav(&bytes).expect("parse");
        assert_eq!(w.channels, 2);
        assert!((w.seconds - 0.5).abs() < 0.01, "seconds {}", w.seconds);
        assert_eq!(dominant_hz(&w.samples, rate, 100, 1200, 4), 880);
    }

    #[test]
    fn reads_24_bit_mono() {
        let rate = 44100u32;
        let t = tone(440.0, rate, 0.2);
        let mut payload = Vec::new();
        for s in &t {
            let v = (*s * 8_388_607.0) as i32;
            payload.extend_from_slice(&v.to_le_bytes()[0..3]);
        }
        let bytes = wav_bytes(1, 1, 24, rate, &payload);
        let w = parse_wav(&bytes).expect("parse");
        assert_eq!(w.bits, 24);
        assert_eq!(dominant_hz(&w.samples, rate, 100, 1200, 4), 440);
    }

    #[test]
    fn a_streamed_data_size_is_not_trusted() {
        let rate = 44100u32;
        let t = tone(440.0, rate, 0.3);
        let mut payload = Vec::new();
        for s in &t {
            payload.extend_from_slice(&((s * 32767.0) as i16).to_le_bytes());
        }
        let mut bytes = wav_bytes(1, 1, 16, rate, &payload);
        let at = 40usize;
        bytes[at..at + 4].copy_from_slice(&u32::MAX.to_le_bytes());
        let w = parse_wav(&bytes).expect("parse");
        assert!((w.seconds - 0.3).abs() < 0.02, "seconds {}", w.seconds);
    }

    #[test]
    fn slices_see_a_switch_in_both_halves() {
        let rate = 44100u32;
        let mut s = tone(440.0, rate, 3.0);
        s.extend(tone(880.0, rate, 3.0));
        let got = slices(&s, rate, 0.5);
        assert_eq!(got.len(), 12);
        for sl in got.iter().filter(|x| x.start < 2.5) {
            assert!(near(sl.hz, 440, 4.0), "before switch: {} at {}", sl.hz, sl.start);
        }
        for sl in got.iter().filter(|x| x.start > 3.5) {
            assert!(near(sl.hz, 880, 4.0), "after switch: {} at {}", sl.hz, sl.start);
        }
    }

    #[test]
    fn frame_diff_counts_and_locates_pixels() {
        let w = 8usize;
        let h = 10usize;
        let stride = 32usize;
        let a = vec![0u8; stride * h];
        let mut b = a.clone();
        // two pixels in the bottom band, one at the top
        b[stride * 9 + 4] = 200;
        b[stride * 9 + 8] = 200;
        b[4] = 200;
        assert_eq!(frame_diff(&a, &a, w, h, stride, 16), (0, 0));
        assert_eq!(frame_diff(&a, &b, w, h, stride, 16), (3, 2));
    }

    #[test]
    fn a_short_file_is_an_error_not_a_zero() {
        assert!(parse_wav(&[0u8; 10]).is_err());
        assert!(parse_wav(b"RIFF0000WAVE").is_err());
    }
}
