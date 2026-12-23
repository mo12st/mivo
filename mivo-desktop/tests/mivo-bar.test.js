const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (name) => fs.readFileSync(path.join(__dirname, "..", name), "utf8");

const mpv = read("src-tauri/src/mpv_window.rs");
const bar = read("src-tauri/src/mivo_bar.lua");
const main = read("src/main.js");

test("the native player draws Mivo's bar instead of mpv's OSC", () => {
  // mpv's own chrome is off in every case: the bar replaces it.
  assert.match(mpv, /opt\("osc", "no"\)/);
  assert.doesNotMatch(mpv, /opt\("osc", if native_controls/);
  // The bar is compiled in and handed to mpv as a script, so a build can
  // never ship the player without the file it expects.
  assert.match(mpv, /const MIVO_BAR_LUA: &str = include_str!\("mivo_bar\.lua"\)/);
  // Attached with the command, after init: the --script option is accepted
  // by libmpv and loads nothing.
  assert.match(mpv, /let bar_script = if native_controls \{ write_bar_script\(\) \} else \{ None \}/);
  assert.match(mpv, /cs\("load-script"\)/);
  assert.doesNotMatch(mpv, /opt\("script",/);
  // Pointer events are what the bar's hover and clicks read.
  assert.match(mpv, /opt\("input-cursor", if native_controls \{ "yes" \} else \{ "no" \}\)/);
});

test("the bar draws through mpv's own overlay, so it sits over the picture", () => {
  assert.match(bar, /mp\.create_osd_overlay\("ass-events"\)/);
  assert.match(bar, /osd:update\(\)/);
  assert.match(bar, /observe_property\("osd-dimensions"/);
  // No second window, no browser, no new dependency: the script only talks
  // to mpv's own API.
  assert.doesNotMatch(bar, /require\s*\(?\s*["'](?!mp)/);
  assert.doesNotMatch(bar, /io\.popen|os\.execute/);
});

test("the bar is drawn in Mivo's palette, not mpv's", () => {
  // #F04452 accent and #F2EEEE ivory as ASS &HBBGGRR.
  assert.match(bar, /local RED = "&H005244F0"/);
  assert.match(bar, /local IVORY = "&H00EEEEF2"/);
  assert.match(bar, /local GRAPHITE = "&H00202024"/);
  // The spec keeps red off the transport: the play disc is dark frosted with
  // a white glyph, and red is state (progress fill, active track).
  assert.match(bar, /local DISCBG = "&H6B0F0C0C"/);
  assert.match(bar, /fill\(DISCBG, OPAQUE, circle_path\(L\.play\.cx, L\.play\.cy, L\.play\.r\)\)/);
  assert.doesNotMatch(bar, /fill\(RED, OPAQUE, circle_path\(L\.play/);
});

test("every control the bar paints also does something", () => {
  // The hit map and the drawing read one layout, and each hit id has a real
  // mpv command. A painted control that does nothing would be a dead
  // control, which the owner's rules forbid.
  assert.match(bar, /local function hit_test/);
  assert.match(bar, /if id == "play" then\s*mp\.commandv\("cycle", "pause"\)/);
  assert.match(bar, /if id == "back" then\s*mp\.commandv\("seek", "-10", "relative"\)/);
  assert.match(bar, /if id == "fwd" then\s*mp\.commandv\("seek", "10", "relative"\)/);
  assert.match(bar, /if id == "vol" then\s*mp\.commandv\("cycle", "mute"\)/);
  assert.match(bar, /if id == "cc" then\s*mp\.commandv\("cycle", "sub"\)/);
  assert.match(bar, /if id == "fs" then\s*mp\.commandv\("cycle", "fullscreen"\)/);
  assert.match(bar, /seek_to_mouse\(px\)/);
  assert.match(bar, /absolute-percent/);
  // The quality chip is a label of the real decoded height, not a button.
  assert.doesNotMatch(bar, /if id == "qual"/);
  assert.match(bar, /state\.vheight \.\. "p"/);
});

test("clicks are forced so mpv's default binding cannot fire twice", () => {
  assert.match(bar, /\}, "mivo_input", "force"\)/);
  assert.match(bar, /mp\.enable_key_bindings\("mivo_input"\)/);
  assert.match(bar, /\}, "mivo_bar", "force"\)/);
  assert.match(bar, /mp\.enable_key_bindings\("mivo_bar"\)/);
  // Double click is neutralised rather than left to mpv's own handler.
  assert.match(bar, /\{ "mbtn_left_dbl", "ignore" \}/);
});

test("the screenshot proof is opt-in through the environment", () => {
  assert.match(bar, /local proof_shot = os\.getenv\("MIVO_BAR_PROOF_SHOT"\)/);
  assert.match(bar, /local function arm_proof\(\)[\s\S]*if not proof_shot or proof_armed then/);
  assert.match(bar, /mp\.register_event\("file-loaded"[\s\S]*arm_proof\(\)/);
  assert.match(bar, /screenshot-to-file/);
  assert.match(bar, /local mode = "window"/);
  // The window shot is checked on disk and only then trusted; a fallback
  // that overwrote it would silently drop the OSD.
  assert.match(bar, /local size = file_size\(shot\)/);
  assert.match(bar, /if size <= 0 then/);
  // A normal play never writes a file: the proof path is behind the guard.
  assert.match(bar, /if not proof_shot or proof_armed then\s*return\s*end/);
});

test("the settings row still names the bar the user sees", () => {
  assert.match(main, /nativeControls: true/);
  assert.match(main, /sToggle\("nativeControls"/);
});
