// Review defects on the native player (2026-12-25): the system-wide
// mouse hook was rectangle-only, its emit ran synchronously inside
// the low-level proc, a timed-out install could double-hook, the
// fullscreen mechanisms fought, a panel hid the whole picture and
// a click paused instead of dismissing, the rect cache was written
// before mpv_place confirmed, early EOF read as completion, and
// track rows double-checked. Pure decisions are tested
// behaviourally through orchestrator.js; Rust/JS wiring that only
// Windows can execute is asserted at the source, in the same style
// as player-mouse-hook.test.js. Windows behaviour stays UNVERIFIED
// until the CI proof / owner PC run.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8")
  .replace(/\r\n/g, "\n");
const rust = fs.readFileSync(path.join(__dirname,
  "../src-tauri/src/mpv_window.rs"), "utf8").replace(/\r\n/g, "\n");
const slice = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to));

test("early EOF is a death, finished EOF is completion", () => {
  // Truncated stream: EOF at half of a known duration.
  assert.equal(O.nativeEofVerdict({ pos: 1800, dur: 3600, hasPlayed: true }),
    "early");
  assert.equal(O.nativeEofVerdict({ pos: 3239, dur: 3600, hasPlayed: true }),
    "early", "just under 90% is still early");
  assert.equal(O.nativeEofVerdict({ pos: 3240, dur: 3600, hasPlayed: true }),
    "complete", "90% is completion");
  assert.equal(O.nativeEofVerdict({ pos: 3599, dur: 3600, hasPlayed: true }),
    "complete");
  // Nothing ever played: a death whatever the metadata says.
  assert.equal(O.nativeEofVerdict({ pos: 0, dur: 3600, hasPlayed: false }),
    "early");
  assert.equal(O.nativeEofVerdict({ pos: 0, dur: 0, hasPlayed: false }),
    "early");
  // Unknown duration after real playback keeps the old reading.
  assert.equal(O.nativeEofVerdict({ pos: 600, dur: 0, hasPlayed: true }),
    "complete");
  // Wiring: early fails over, never completes/advances.
  const eof = slice(main, "if (state?.eof) {", "let lastPlayPos");
  assert.match(eof, /nativeEofVerdict/);
  assert.match(eof, /verdict === "early"[\s\S]*failOnce/);
  assert.ok(eof.indexOf('verdict === "early"')
    < eof.indexOf('complete("ended")'),
    "the early branch runs before completion");
});

test("aid/sid is authoritative for the track check, selected is fallback", () => {
  const old = { id: 1, selected: true };
  const now = { id: 2, selected: false };
  // After a switch the snapshot still names track 1; aid names 2.
  assert.equal(O.nativeTrackSelected(old, "2"), false);
  assert.equal(O.nativeTrackSelected(now, "2"), true);
  // "no" means none, even if the snapshot says otherwise.
  assert.equal(O.nativeTrackSelected(old, "no"), false);
  // Not yet reported: the snapshot is all there is.
  assert.equal(O.nativeTrackSelected(old, ""), true);
  assert.equal(O.nativeTrackSelected(now, ""), false);
  assert.equal(O.nativeTrackSelected(old, null), true);
  assert.equal(O.nativeTrackSelected(old, "auto"), true);
  // Wiring: neither row ORs the two sources any more, and Rust
  // keeps the snapshot coherent when aid/sid changes.
  assert.ok(!/String\(nativeState\?\.(aid|sid)\) === String\(tr\.id\) \|\| tr\.selected/
    .test(main), "no double-mark OR in the panel");
  assert.match(main, /nativeTrackSelected\(tr, nativeState\?\.aid\)/);
  assert.match(main, /nativeTrackSelected\(tr, nativeState\?\.sid\)/);
  assert.match(rust, /track\.selected =\s*\n?\s*track\.id\.to_string\(\) == value/);
});

test("a side panel shrinks the picture instead of hiding it", () => {
  const rect = { x: 0, y: 60, w: 1280, h: 600 };
  // Audio/subs panel anchored inline-end (right in LTR).
  assert.deepEqual(
    O.panelShrunkRect(rect, [{ x: 940, y: 160, w: 320, h: 480 }]),
    { x: 0, y: 60, w: 940, h: 600 });
  // RTL: panel on the left, picture keeps the right side.
  assert.deepEqual(
    O.panelShrunkRect(rect, [{ x: 20, y: 160, w: 320, h: 480 }]),
    { x: 340, y: 60, w: 940, h: 600 });
  // No overlap (panel below the picture): unchanged.
  assert.deepEqual(
    O.panelShrunkRect(rect, [{ x: 940, y: 700, w: 320, h: 200 }]), rect);
  assert.deepEqual(O.panelShrunkRect(rect, []), rect);
  // Watch-mode slot: the panel nearly fills it, hide instead.
  assert.equal(O.panelShrunkRect({ x: 0, y: 0, w: 400, h: 225 },
    [{ x: 16, y: 20, w: 368, h: 190 }]), null);
  assert.equal(O.panelShrunkRect(null, []), null);
  // Wiring: modal still hides whole; panels shrink.
  const sync = slice(main, "function nativeSyncRect", "let nativeScale");
  assert.match(sync, /if \(\$\("#modal"\)\) \{ hide\(\); return; \}/);
  assert.match(sync, /panelShrunkRect\(rect, panels\)/);
  assert.ok(!/panelOpen\) \{/.test(sync),
    "panel-open no longer hides the whole picture");
});

test("the rect cache records only confirmed places and retries failures", () => {
  const sync = slice(main, "function nativeSyncRect", "let nativeScale");
  // Cache written in the resolve handler, cleared on rejection.
  assert.match(sync, /Promise\.resolve\(invoke\("mpv_place", rect\)\)\.then/);
  assert.match(sync, /\.catch\(\(\) => \{[\s\S]*nativeRect = null; \/\/ unconfirmed/);
  assert.ok(!/nativeRect = \{ x, y, w, h \};\s*\n\s*invoke\("mpv_place"/
    .test(sync), "no cache-before-confirm left");
  // A superseded place cannot overwrite a newer cache.
  assert.match(sync, /const seq = \+\+nativeRectSeq;/);
  assert.match(sync, /if \(seq !== nativeRectSeq\) return;/);
  // An identical in-flight place is not re-issued every state tick.
  assert.match(sync, /same\(nativeRectPending\?\.rect\)/);
});

test("picture click dismisses an open panel without pausing", () => {
  const handler = slice(main, "nativePointerHandler = (p) => {",
    "const isHls");
  const dismiss = handler.indexOf('p.kind === "up" && closePlayerPanels()');
  assert.ok(dismiss >= 0, "native picture up dismisses panels");
  assert.ok(dismiss < handler.indexOf('togglePlay("picture-click")'),
    "dismiss runs before the pause click is armed");
  assert.match(handler, /closePlayerPanels\(\)\) \{[\s\S]*suppressUpUntil/,
    "the double-click second up is suppressed after dismiss");
  // HTML5 surface, same rule.
  assert.match(main, /video\.onclick = \(\) => \{[\s\S]*?if \(closePlayerPanels\(\)\) return;/);
});

test("native fullscreen is one mechanism, serialized", () => {
  // Button (and F / gamepad Y, which click it) branches to the
  // window toggle when native; HTML5 keeps element fullscreen.
  assert.match(main, /if \(currentPlayback\?\.native \|\| nativeWindowFs\)\s*\n\s*toggleNativeWindowFullscreen\(\);\s*\n\s*else setPlayerFullscreen\(!document\.fullscreenElement\)/);
  // The sequencer applies both mechanisms; the toggle reads the
  // desired state so fast double toggles enter then exit.
  assert.match(main, /createFullscreenSequencer\(applyPlayerFullscreen\)/);
  assert.match(main, /fsSequencer\.desired\(\)/);
  const apply = slice(main, "async function applyPlayerFullscreen",
    "const fsSequencer");
  assert.match(apply, /currentPlayback\?\.native \|\| nativeWindowFs/);
  assert.match(apply, /win\.setFullscreen\(on\)/);
  assert.match(apply, /diag-native-fullscreen on=\$\{on\}/,
    "harness diag line kept");
  // Close and Escape exit through the same sequencer, not a
  // parallel toggle that can race an in-flight enter.
  assert.match(main, /if \(!keepFs && \(nativeWindowFs \|\| fsByPlayer/);
  assert.ok(!/else if \(nativeWindowFs\) toggleNativeWindowFullscreen/.test(main));
});

test("hook gate is topmost-window, not rectangle-only", () => {
  const proc = slice(rust, "unsafe fn mouse_hook_proc_slot",
    'unsafe extern "system" fn mouse_hook_proc_0');
  assert.match(rust, /pub fn WindowFromPoint\(point: Point\) -> Hwnd;/);
  assert.match(rust, /pub fn GetParent\(h: Hwnd\) -> Hwnd;/);
  const topmost = slice(rust, "unsafe fn picture_is_topmost",
    "/// WH_MOUSE_LL proc body");
  assert.match(topmost, /WindowFromPoint/);
  assert.match(topmost, /hit == container/);
  assert.match(topmost, /GetParent\(hit\)/,
    "mpv's child reaches the container by parent/owner chain");
  // Every forwarded kind passes the gate, after the rect test.
  assert.ok(proc.indexOf("info.pt.x >= left")
    < proc.indexOf("picture_is_topmost(info.pt.x, info.pt.y)"),
    "rect first, topmost second");
  assert.ok(proc.indexOf("picture_is_topmost")
    < proc.indexOf("queue_pointer(kind"), "gate before send");
  // The container is armed at start and cleared at stop/timeout.
  assert.match(rust, /start_mouse_hook\(container, sx, sy, w, h\)/);
  assert.match(rust, /HOOK_CONTAINER\.store\(container as i64/);
  assert.ok((rust.match(/HOOK_CONTAINER\.store\(0/g) || []).length >= 3,
    "container cleared on stop and every failure path");
});

test("emit is queued off the hook thread; death fails open", () => {
  const proc = slice(rust, "unsafe fn mouse_hook_proc_slot",
    'unsafe extern "system" fn mouse_hook_proc_0');
  assert.ok(!/log_line|window\.emit|deliver_pointer/.test(proc),
    "nothing unbounded inside the proc");
  assert.match(rust, /sync_channel::<PointerEvent>\(256\)/);
  assert.match(rust, /name\("mivo-pointer-emit"\.to_string\(\)\)/);
  assert.match(rust, /catch_unwind/,
    "one bad emit cannot kill the emitter thread");
  const queue = slice(rust, "fn queue_pointer", "/// Send from outside");
  assert.match(queue, /TrySendError::Full/);
  assert.match(queue, /POINTER_DROPPED\.fetch_add/);
  assert.match(queue, /TrySendError::Disconnected[\s\S]*HOOK_FAILED\.swap\(true/,
    "emitter death fails open");
  // Hook thread death mid-play: armed loop exit sets FAILED and
  // emits hook-failed; stop/timeout clear ACTIVE first, so they
  // stay silent.
  const start = slice(rust, "fn start_mouse_hook", "fn stop_mouse_hook");
  assert.match(start, /mouse hook thread exited unexpectedly; controls fail open/);
  assert.match(start, /HOOK_GENERATION\.load\(Ordering::SeqCst\) == generation\s*\n\s*&& HOOK_ACTIVE\.load/);
});

test("install timeout cannot double-hook the next play", () => {
  const start = slice(rust, "fn start_mouse_hook", "fn stop_mouse_hook");
  assert.match(start, /HOOK_GENERATION\.fetch_add\(1, Ordering::SeqCst\) \+ 1/);
  assert.match(rust, /HOOK_GENERATION\.load\(Ordering::Relaxed\) % 4 == SLOT/,
    "a late hook is gated by its generation slot");
  // Timeout gates everything off before failing open.
  const timeout = start.slice(start.indexOf("Err(_) => {"));
  assert.match(timeout, /HOOK_ACTIVE\.store\(false/);
  assert.match(timeout, /set_hook_rect\(0, 0, 0, 0\)/);
  assert.match(timeout, /HOOK_CONTAINER\.store\(0/);
  // A late install unhooks itself instead of pumping.
  assert.match(start, /Installed after its start already timed out/);
  assert.match(start, /if pumping \{\s*\n\s*unsafe \{ win::PostThreadMessageW/);
});

test("move throttle is rect-first on the message tick", () => {
  const proc = slice(rust, "unsafe fn mouse_hook_proc_slot",
    'unsafe extern "system" fn mouse_hook_proc_0');
  assert.ok(proc.indexOf("info.pt.x >= left")
    < proc.indexOf("LAST_MOVE_TICK"),
    "outside moves never consume the throttle slot");
  assert.match(proc, /info\.time\.wrapping_sub\(\(last - 1\) as u32\) < 50/);
  assert.ok(!/SystemTime/.test(proc), "no wall clock in the proc");
});

test("stale native state and hook-failure do not outlive their play", () => {
  assert.match(main, /let nativePointerHookFailed = false;/);
  const attempt = slice(main, "function nativePlayAttempt",
    "function renderVideoPlayer");
  assert.match(attempt, /nativeState = null;\s*\n\s*nativePointerHookFailed = false;/,
    "a new attempt starts clean");
  assert.match(attempt, /catch\(\(e\) => \{[\s\S]*nativePointerHookFailed = false;/,
    "HTML5 fallback re-arms idle-hide");
  const stop = slice(main, "function stopNativePlayback",
    "function closePlayer");
  assert.match(stop, /nativePointerHookFailed = false;/);
  assert.ok(!/nativeState = null/.test(stop),
    "failover still reads the stopped play's clock");
  const close = slice(main, "function closePlayer", "async function openPlayer");
  assert.match(close, /nativeState = null;/);
});
