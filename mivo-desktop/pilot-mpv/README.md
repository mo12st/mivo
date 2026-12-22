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
    mivo-mpv-pilot --embed <file> [--seconds N]
    mivo-mpv-pilot --render <file>      # exits 3, not implemented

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

`--render` exits 3 with a message. A render-API path is a D3D11 device,
a texture, a swapchain and a frame callback; several hundred lines of
unsafe code written blind and never compiled would be worse than no
code at all. It is the next increment, not a forgotten branch.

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
