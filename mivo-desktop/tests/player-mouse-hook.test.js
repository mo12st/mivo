const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8")
  .replace(/\r\n/g, "\n");
const rust = fs.readFileSync(path.join(__dirname,
  "../src-tauri/src/mpv_window.rs"), "utf8").replace(/\r\n/g, "\n");

// Root cause (run 51694500853): SetWindowSubclass on mpv's presentation
// child never installs because the mpv VO thread owns that window, so
// pointer movement over the picture never woke the HTML control row.
// The replacement is a WH_MOUSE_LL hook, filtered to the picture rect,
// feeding the same mivo://mpv-pointer event the row already consumes.

test("mouse hook replaces the futile subclass, one pointer source only", () => {
  assert.ok(!/SetWindowSubclass|RemoveWindowSubclass|DefSubclassProc/.test(rust),
    "no subclass FFI left");
  assert.ok(!/EnumChildWindows|subclass_children|last_subclass_try/.test(rust),
    "no child-enumeration retry loop left");
  assert.match(rust, /SetWindowsHookExW\(14, hook_proc_for\(generation\)/,
    "WH_MOUSE_LL installed");
  assert.match(rust, /win::CallNextHookEx\(0, code, w, l\)/,
    "hook never swallows an event");
  // The container proc must not also forward mouse activity, or one
  // click would arrive twice and read as a double-click.
  const fwd = rust.slice(rust.indexOf("unsafe fn forward_pointer"),
    rust.indexOf("static HOOK_RECT"));
  assert.match(fwd, /0x0020/, "container keeps only the idle-cursor answer");
  assert.ok(!/emit_pointer|mpv-pointer/.test(fwd),
    "container proc emits no pointer events");
});

test("hook lives on a message-pumping thread and dies with the play", () => {
  const start = rust.slice(rust.indexOf("fn start_mouse_hook"),
    rust.indexOf("fn stop_mouse_hook"));
  assert.match(start, /std::thread::spawn/, "dedicated hook thread");
  assert.match(start, /GetMessageW\(&mut msg, 0, 0, 0\) > 0/,
    "thread pumps messages, or Windows removes the hook");
  assert.match(start, /UnhookWindowsHookEx\(hook\)/, "unhooks on loop exit");
  const stop = rust.slice(rust.indexOf("fn stop_mouse_hook"),
    rust.indexOf("unsafe fn make_container"));
  assert.match(stop, /HOOK_ACTIVE\.store\(false/, "proc gated off first");
  assert.match(stop, /PostThreadMessageW\(tid, 0x0012/, "WM_QUIT posted");
  assert.match(stop, /t\.join\(\)/, "stop joins the hook thread");
  assert.match(rust,
    /stop_mouse_hook\(session\.hook_thread\.take\(\), session\.hook_tid\)/,
    "mpv_stop unhooks");
  assert.match(rust, /let \(hook_thread, hook_tid\) = if native_controls \{\s*\(None, 0\)/,
    "native-bar mode installs no hook");
  assert.match(start, /rx\.recv\(\)[\s\S]*PostThreadMessageW\(tid, 0x0012/,
    "a late-installing hook is reaped, never left to double events");
});

test("hook proc is cheap: throttle and rect filter before any emit", () => {
  const proc = rust.slice(rust.indexOf("unsafe fn mouse_hook_proc_slot"),
    rust.indexOf('unsafe extern "system" fn mouse_hook_proc_0'));
  assert.match(proc, /HOOK_ACTIVE\.load\(Ordering::Relaxed\)/);
  assert.match(proc, /0x0200 => Some\("move"\)/);
  assert.match(proc, /0x0202 => Some\("up"\)/);
  assert.match(proc, /0x020A => Some\("wheel"\)/);
  assert.ok(proc.indexOf("wrapping_sub((last - 1) as u32) < 50")
      < proc.indexOf("queue_pointer(kind"),
    "move throttle runs before the queue send");
  assert.match(proc, /info\.pt\.x >= left && info\.pt\.x < right/,
    "only the picture rect forwards");
  assert.ok(!/log_line/.test(proc), "hook proc never logs coordinates");
  assert.ok(!/LLMHF_INJECTED|flags &/.test(proc),
    "injected clicks (proof harness, accessibility) still forward");
  // Rect follows the picture; a hidden picture is an empty rect.
  assert.match(rust, /set_hook_rect\(sx, sy, w, h\);\s*\n\s*win::SetWindowPos/,
    "mpv_place keeps the hook rect current");
  assert.match(rust, /set_hook_rect\(0, 0, 0, 0\);\s*\n\s*win::ShowWindow\(session\.container, 0\)/,
    "dialog-up hides the picture from the hook too");
  // Emit must not block inside the hook: the proc only try_sends
  // into the bounded queue; counting/logging/emitting happen on
  // the emitter thread, off the LowLevelHooksTimeout deadline.
  assert.match(rust, /pointer_queue\(\)\.try_send\(event\)/,
    "try_send, never a blocking emit in the hook path");
  assert.ok(!/log_line|window\.emit/.test(proc),
    "no logging or Tauri emit inside the proc");
});

test("hook failure fails open in Rust and JS, never hidden controls", () => {
  assert.match(rust, /mouse hook FAILED to install \(GetLastError=\{err\}\)/);
  assert.match(rust, /emit_pointer\("hook-failed", 0\.5, 0\.5, 0\)/);
  assert.match(rust, /idle && !HOOK_FAILED\.load/,
    "mpv_cursor refuses idle-hide while the hook is failed");
  assert.match(main, /p\?\.kind === "hook-failed"/);
  assert.match(main, /nativePointerHookFailed = true;\s*\n\s*wake\(\);/);
  assert.match(main, /if \(!panelOpen && !nativePointerHookFailed/,
    "idle timer cannot hide the row after a hook failure");
  assert.match(main, /diag-native-pointer hook=failed controls=fail-open/);
});

test("forwarded meanings downstream are unchanged", () => {
  assert.match(main, /ev\.listen\("mivo:\/\/mpv-pointer"/);
  // Raw hook input has no dblclick message; JS synthesis from two ups
  // (the existing mechanism) is what turns it into seek/fullscreen.
  assert.match(main, /now - \(nativePointerHandler\.lastUp \|\| 0\) < 350/);
  assert.match(main, /kind: "dblclick"/);
  assert.match(rust, /window\.emit\("mivo:\/\/mpv-pointer", MpvPointer \{/);
});
