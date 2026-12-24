// A real-time sink for the track gate.
//
// ao=pcm is an untimed output: it accepts samples as fast as the decoder
// produces them, so a twenty second file lands on disk in about five
// milliseconds. There is then no "three second" moment in wall time to
// change a track at, and every polling or pausing scheme built on the file
// is measuring something that already finished.
//
// A named pipe drained at one second of audio per second blocks the ao the
// way a speaker does. The player gets a clock that runs in real time, the
// switch at three seconds is a switch that happens during playback, and the
// bytes that come out are the bytes that were played.

use std::ffi::c_void;
use std::fs::File;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

type Handle = *mut c_void;

const PIPE_ACCESS_INBOUND: u32 = 0x0000_0001;
const PIPE_TYPE_BYTE: u32 = 0x0000_0000;
const PIPE_READMODE_BYTE: u32 = 0x0000_0000;
const PIPE_WAIT: u32 = 0x0000_0000;
const ERROR_PIPE_CONNECTED: u32 = 535;

// s16 mono 44.1 kHz is forced in tracks.rs, so one second of audio is a
// fixed number of bytes and the drain rate can be exact.
pub const BYTES_PER_SECOND: u64 = 44100 * 2;

static COUNTER: AtomicU64 = AtomicU64::new(0);

#[link(name = "kernel32")]
extern "system" {
    fn CreateNamedPipeW(
        name: *const u16,
        open_mode: u32,
        pipe_mode: u32,
        max_instances: u32,
        out_buffer: u32,
        in_buffer: u32,
        default_timeout: u32,
        security: *mut c_void,
    ) -> Handle;
    fn ConnectNamedPipe(pipe: Handle, overlapped: *mut c_void) -> i32;
    fn ReadFile(
        pipe: Handle,
        buf: *mut u8,
        to_read: u32,
        read: *mut u32,
        overlapped: *mut c_void,
    ) -> i32;
    fn CloseHandle(h: Handle) -> i32;
    fn GetLastError() -> u32;
}

/// The pipe handle is moved to the reader thread and used nowhere else.
struct PipeHandle(Handle);
unsafe impl Send for PipeHandle {}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

pub struct Sink {
    pub pipe_path: String,
    pub wav_path: PathBuf,
    pub bytes: Arc<AtomicU64>,
    pub connected: Arc<AtomicU64>,
}

/// A pipe the ao can open as a file, drained into `wav` at real time.
/// The reader thread is not joined: the process exits when the gate is done,
/// and a blocked ReadFile must not be able to hang the run.
pub fn open(wav: PathBuf) -> Result<Sink, String> {
    // One pipe per run: the gate opens two sinks in one process, and a name
    // reused while the first is still closing makes the second ao fail to
    // open and play nothing at all.
    let n = COUNTER.fetch_add(1, Ordering::SeqCst);
    let pipe_path = format!("\\\\.\\pipe\\mivo-track-{}-{}", std::process::id(), n);
    let name = wide(&pipe_path);
    // A small buffer on purpose: it is the lead the ao is allowed to get
    // ahead of the sound, and the switch guard is sized around it.
    let handle = unsafe {
        CreateNamedPipeW(
            name.as_ptr(),
            PIPE_ACCESS_INBOUND,
            PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
            1,
            16 * 1024,
            16 * 1024,
            0,
            std::ptr::null_mut(),
        )
    };
    if handle.is_null() {
        return Err(format!("CreateNamedPipeW failed: {}", unsafe { GetLastError() }));
    }
    let bytes = Arc::new(AtomicU64::new(0));
    let connected = Arc::new(AtomicU64::new(0));
    let out = match File::create(&wav) {
        Ok(f) => f,
        Err(e) => {
            unsafe { CloseHandle(handle) };
            return Err(format!("could not create {}: {}", wav.to_string_lossy(), e));
        }
    };
    // Carried as an address: a raw handle is not Send, and the reader thread
    // is the only user of it from here on.
    let worker = handle as usize;
    let worker_bytes = Arc::clone(&bytes);
    let worker_connected = Arc::clone(&connected);
    std::thread::spawn(move || unsafe {
        let handle = worker as Handle;
        // Wait for ao_pcm to open the other end. A client that connected
        // between CreateNamedPipeW and here reports ERROR_PIPE_CONNECTED,
        // which is a success, not a failure.
        if ConnectNamedPipe(handle, std::ptr::null_mut()) == 0
            && GetLastError() != ERROR_PIPE_CONNECTED
        {
            CloseHandle(handle);
            return;
        }
        worker_connected.store(1, Ordering::SeqCst);
        let mut out = out;
        // A real RIFF header with placeholder sizes: the parser reads to the
        // end of the file rather than trusting a size only known at close,
        // but it still wants a WAV in front of the samples.
        let mut header = Vec::with_capacity(44);
        header.extend_from_slice(b"RIFF");
        header.extend_from_slice(&u32::MAX.to_le_bytes());
        header.extend_from_slice(b"WAVEfmt ");
        header.extend_from_slice(&16u32.to_le_bytes());
        header.extend_from_slice(&1u16.to_le_bytes()); // PCM
        header.extend_from_slice(&1u16.to_le_bytes()); // mono
        header.extend_from_slice(&44100u32.to_le_bytes());
        header.extend_from_slice(&(BYTES_PER_SECOND as u32).to_le_bytes());
        header.extend_from_slice(&2u16.to_le_bytes()); // block align
        header.extend_from_slice(&16u16.to_le_bytes()); // bits per sample
        header.extend_from_slice(b"data");
        header.extend_from_slice(&u32::MAX.to_le_bytes());
        let _ = out.write_all(&header);
        let chunk = (BYTES_PER_SECOND / 10) as u32; // one tenth of a second
        let mut buf = vec![0u8; chunk as usize];
        loop {
            let mut read: u32 = 0;
            let ok = ReadFile(handle, buf.as_mut_ptr(), chunk, &mut read, std::ptr::null_mut());
            if ok == 0 || read == 0 {
                break;
            }
            if out.write_all(&buf[..read as usize]).is_err() {
                break;
            }
            worker_bytes.fetch_add(read as u64, Ordering::SeqCst);
            // Consume at one second per second, so the ao blocks when it runs
            // ahead and the player clock stays in real time.
            let wait = Duration::from_secs_f64(read as f64 / BYTES_PER_SECOND as f64);
            std::thread::sleep(wait);
        }
        CloseHandle(handle);
    });
    // Give the pipe a moment to exist before the ao tries to open it.
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        if connected.load(Ordering::SeqCst) == 1 || bytes.load(Ordering::SeqCst) > 0 {
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    Ok(Sink { pipe_path, wav_path: wav, bytes, connected })
}
