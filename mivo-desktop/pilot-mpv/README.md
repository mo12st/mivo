# mivo-mpv-pilot

**This crate has never been compiled.** It was written without a Rust
toolchain and without a Windows host, so the first `cargo build` on the
Windows runner is also its first compile. Expect to fix compile errors
here; do not read a green run as evidence until the job has actually
produced a frame.

It exists to answer three questions with evidence rather than opinion:

1. Does a hash-verified official libmpv build load and decode a real
   file inside a process of ours?
2. Can libmpv present a frame inside a window we own?
3. What does the same file cost in first-frame time, CPU and memory?

## What it is not

- Not a dependency of the app. Nothing in `src/` or `src-tauri/`
  references this crate, and the shipped installer does not carry
  libmpv.
- Not an external player. It never runs `mpv.exe`; it loads
  `libmpv-2.dll` at runtime with `LoadLibraryW`/`GetProcAddress` and
  calls the client API in its own process.
- Not the render API. `--render` is deliberately unimplemented (see
  below).

## Modes

    mivo-mpv-pilot --decode-only <file>
    mivo-mpv-pilot --render-sw <file> [--seconds N] [--size 640x360]
    mivo-mpv-pilot --embed <file> [--seconds N]
    mivo-mpv-pilot --tracks <file>
    mivo-mpv-pilot --tracks-absent <file>    # exits 3, expected
    mivo-mpv-pilot --tracks-nodecoder <file> # exits 3, expected
    mivo-mpv-pilot --render <file>      # exits 3, see below

`--decode-only` sets `vo=null ao=null`, loads the file, waits for
`MPV_EVENT_END_FILE`, and writes `decode-only.json` with the mpv
version, video codec, width, height, duration, whether the file ended
cleanly and the elapsed time. This is the step that proves libmpv
decodes; it involves no presentation at all.

`--embed` creates a Win32 window, passes its handle to mpv as `wid`,
forces `vo=gpu-next` with `gpu-api=d3d11` (a hosted runner has no GPU
driver, so Vulkan cannot present there and WARP is what d3d11 uses),
sets `hwdec=no` and `input-vo-keyboard=no`, loads the file, pumps the
window message loop, and writes `embed.json` with the file-loaded flag,
the number of video reconfig events, the mpv version, the codec and the
active video output. It exits non-zero if the file never loads or no
video output is ever configured.

`--render-sw` uses mpv's software render API: mpv draws into a buffer
we allocate, so there is no device, no swapchain and no desktop in the
way. It renders for `--seconds`, then writes `render-sw.json` and
`frame-sw.bmp`, and exits non-zero if no frame arrived or the frame is a
single colour. The JSON carries the number of frames rendered, the
number of distinct colours and the mean luminance, so a black frame is
a stated fact in the log rather than something a person has to notice.

`--tracks` is the track gate. It answers the question a person asks when a
film comes up in the wrong language: not which track is selected, but which
track came out. Each audio track is played into a WAV through `ao=pcm`, and
the dominant frequency of every half-second slice is measured (Goertzel).
The fixture's two AAC tracks are titled 440 Hz and 880 Hz, so a slice that
measures 880 Hz when track 2 was asked for is evidence that the Arabic
track is what played. It then switches track mid-playback, in one
continuous WAV, in both directions (English to Arabic and Arabic to
English), and judges it by where the drained sound actually changes track:
the audio must start on the first track, end on the second, change exactly
once, and never change before the switch was requested. The lag between the
request and the change is measured and printed, not assumed away.

The switch runs go through a named pipe drained at one second of audio per
second, because ao=pcm on a file is an untimed output: it takes the whole
stream before wall time exists, so a switch "at three seconds" would have no
moment to happen at. The pipe blocks the ao the way a speaker does, which
gives the player a clock that runs in real time. The drain is exactly 1x, in
one tenth of a second chunks. For subtitles it renders the same frame
twice, once with the ASS track and once without, and counts changed pixels:
`sub-text` non-empty only proves a string exists, a pixel diff in the
bottom band proves the line was drawn. Two independent no-subtitle captures
are the control and must be identical. The gate writes `tracks.json`,
`track-eng.wav`, `track-ara.wav`, `track-switch.wav` and three BMPs.

`--tracks-absent` asks for audio track 99, which the fixture does not have.
It prints one line naming the requested track and saying nothing was
played, then proves nothing was played by asserting the WAV has zero
samples: a silent fallback to the default track is the failure this exists
to catch. It exits 3 because the run is expected to fail, and the workflow
asserts both the exit code and the line.

`--tracks-nodecoder` forces a track that cannot produce sound. It tries two
ways, because libmpv accepts `ad=no` and then ignores it: first no audio
decoder at all, then an audio output path that cannot be opened. Whichever
one actually produces zero samples is reported, and the line has to name the
track and the cause, then exit 3. What is not exercised: a codec this
libmpv build genuinely cannot decode. The fixture is AAC, this build decodes
AAC, and every way of asking for a missing decoder was accepted and ignored.

`--render` (the D3D11 render API) exits 3 with a message, and the reason
is worth keeping: a hosted runner has no GPU driver, so D3D11 there is
WARP, which is a software rasteriser - it would prove what `--render-sw`
already proves while needing a swapchain and a per-frame readback. The
D3D11 comparison belongs on hardware that has a GPU, against the HWND
mode, which is what his Task 3 actually asks for.

## Environment

- `MIVO_LIBMPV` — path to `libmpv-2.dll`. Defaults to `libmpv-2.dll`
  next to the executable.
- `PILOT_OUT` — directory for the JSON result files. Defaults to `.`.

## The DLL it expects

`mpv-dev-x86_64-20261210-git-afd386480c.7z`, from
`https://github.com/shinchiro/mpv-winbuild-cmake/releases/download/20261210/mpv-dev-x86_64-20261210-git-afd386480c.7z`

    archive   32,156,873 bytes
              sha256 9f7cb0c52e4e1297aa5ab2e33fe59273b81646a8d93b9361042d8d4c875d3af5
    libmpv-2.dll  123,267,584 bytes
              sha256 0cdea144d82472c0fa7b74e6184d30cbea123d2bcad9f4f8dec9bded4fccb62a

The workflow verifies both hashes and fails on either mismatch. No DLL
from anywhere else is accepted.

## What a green run would and would not prove

Green `--decode-only`: libmpv loads and decodes this file in our
process.

Green `--embed`: libmpv configured a video output inside a window we
own, on a machine with no GPU driver, through WARP.

It would not prove: that the arrangement composes correctly on real
hardware (overlay planes do not exist on WARP), that hardware decode
works (there is no GPU), that the build runs on a CPU without AVX2, or
anything about a real network source. Those are listed in the report
that accompanies the job.
