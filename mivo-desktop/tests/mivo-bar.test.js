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
  // #F04452 accent and #F2EEEE ivory as ASS &HAABBGGRR tokens.
  assert.match(bar, /local RED = "&H005244F0"/);
  assert.match(bar, /local IVORY = "&H00EEEEF2"/);
  // The spec keeps red off the transport: the play disc is dark frosted with
  // a white glyph, and red is state (progress fill, active track).
  assert.match(bar, /local DISCBG = "&H6B0F0C0C"/);
  assert.match(bar, /local DISCBD = "&HC2FFFFFF"/);
  assert.match(bar, /fill\(DISCBG, OPAQUE, circle_path\(pcx, pcy, pb\.w \/ 2\)\)/);
  assert.doesNotMatch(bar, /fill\(RED, OPAQUE, circle_path\(pcx/);
  // A token carries its own alpha; the tags get the two apart.
  assert.match(bar, /local function split_color/);
});

test("the four Mivo faces ship with the bar and libass is pointed at them", () => {
  // libass picks a face by family and cannot read woff2 or a weight axis, so
  // each weight is its own static TTF beside the script.
  assert.match(bar, /local F_DISPLAY = "Mivo Display"/);
  assert.match(bar, /local F_TEXT = "Mivo Text"/);
  assert.match(bar, /local F_TEXT_BOLD = "Mivo Text Bold"/);
  assert.match(bar, /local F_TEXT_BLACK = "Mivo Text Black"/);
  assert.match(mpv, /include_bytes!\("fonts\/MivoDisplay-Regular\.ttf"\)/);
  assert.match(mpv, /include_bytes!\("fonts\/MivoTextBold-Regular\.ttf"\)/);
  assert.match(mpv, /opt\("fonts-dir", fonts\)/);
  for (const f of ["MivoDisplay-Regular.ttf", "MivoText-Regular.ttf", "MivoTextBold-Regular.ttf",
    "MivoTextBlack-Regular.ttf", "MivoArabic-Regular.ttf"]) {
    const bytes = fs.readFileSync(path.join(__dirname, "..", "src-tauri", "src", "fonts", f));
    // A real TrueType file, and the licence travels with it.
    assert.equal(bytes.subarray(0, 4).toString("hex"), "00010000", f);
    // Name ID 13 is stored UTF-16BE inside the font.
    assert.ok(bytes.includes(Buffer.from("SIL Open Font License", "utf16le").swap16()),
      f + " carries its licence");
  }
  const ofl = fs.readFileSync(path.join(__dirname, "..", "src-tauri", "src", "fonts", "OFL.txt"), "utf8");
  assert.equal((ofl.match(/SIL OPEN FONT LICENSE/g) || []).length, 3);
});

test("the three tiers carry the spec's numbers, and tier C drops two controls", () => {
  // Tier A section 5, tiers B and C from the companion sheet.
  assert.match(bar, /A = \{\s*side = 46, ctrl = 52, icon = 44, gap = 4, bottom = 26, rail_row = 18/);
  assert.match(bar, /B = \{\s*side = 36, ctrl = 48, icon = 40, gap = 4, bottom = 22, rail_row = 18/);
  assert.match(bar, /C = \{\s*side = 28, ctrl = 40, icon = 34, gap = 3, bottom = 18, rail_row = 16/);
  // The band is the rail row's top edge: 100 / 92 / 78.
  assert.match(bar, /M\.band = M\.rail_top/);
  // Tier C: no speed chip, no next button, and nothing invented in their place.
  assert.match(bar, /C = \{[\s\S]*has_chip = false,\s*has_next = false/);
  assert.match(bar, /if M\.has_chip then[\s\S]*M\.chip_box = right_box/);
  assert.match(bar, /if M\.has_next then[\s\S]*M\.next_box = right_box/);
  // Tier A right cluster: 1313, 1361, 1409, 1462, 1510 at 1600 wide.
  assert.match(bar, /right = \{ sub = -287, audio = -239, chip = -191, next = -138, fs = -90 \}/);
  assert.match(bar, /right = \{ sub = -254, audio = -210, chip = -166, next = -120, fs = -76 \}/);
  assert.match(bar, /right = \{ sub = -136, audio = -99, fs = -62 \}/);
  // Tier C left cluster: 3 px inside the cluster, including after the disc.
  assert.match(bar, /left = \{ play = 28, back = 71, fwd = 108, vol = 145, vol_rail = 181 \}/);
  // The scrim is the designer's opacity curve drawn one pixel row at a time,
  // bottom-anchored over the tier's full 400 / 320 / 260 px height.
  assert.match(bar, /local SCRIM_STOPS = \{/);
  assert.match(bar, /\{ 0\.00, 0\.96 \}, \{ 0\.10, 0\.86 \}, \{ 0\.26, 0\.60 \}/);
  assert.match(bar, /local function scrim_rows\(height, peak\)/);
  assert.match(bar, /local bottom = scrim_rows\(M\.scrim, SCRIM_STOPS\[1\]\[2\]\)/);
  assert.match(bar, /state\.oy \+ M\.fh - \(i \+ 1\), M\.fw, 1\)/);
  assert.match(bar, /local top = scrim_rows\(M\.top_h, TOPSCRIM_PEAK\)/);
});

test("every control the bar paints also does something", () => {
  // The hit map and the drawing read one layout, and each hit id has a real
  // mpv command. A painted control that does nothing would be a dead
  // control, which the owner's rules forbid.
  assert.match(bar, /local function hit_test/);
  assert.match(bar, /if id == "play" then\s*mp\.commandv\("cycle", "pause"\)/);
  assert.match(bar, /id == "back" then\s*mp\.commandv\("seek", "-10", "relative"\)/);
  assert.match(bar, /id == "fwd" then\s*mp\.commandv\("seek", "10", "relative"\)/);
  assert.match(bar, /id == "vol" then\s*mp\.commandv\("cycle", "mute"\)/);
  // The subtitle and audio buttons open their panels, which is where a track
  // is chosen (panels spec), instead of cycling blind; More opens its sheet.
  assert.match(bar, /id == "sub" then\s*open_panel\("subs"\)/);
  assert.match(bar, /id == "audio" then\s*open_panel\("audio"\)/);
  assert.match(bar, /id == "more" then\s*open_panel\("more"\)/);
  assert.match(bar, /if inside\(M\.more_box\) then return "more", M end/);
  assert.match(bar, /id == "speed" then\s*cycle_speed\(\)/);
  assert.match(bar, /id == "next" then\s*mp\.commandv\("playlist-next"\)/);
  assert.match(bar, /id == "fs" then\s*mp\.commandv\("cycle", "fullscreen"\)/);
  assert.match(bar, /id == "volrail" then\s*set_volume_from_mouse\(px, M\)/);
  assert.match(bar, /seek_to_mouse\(px, M\)/);
  assert.match(bar, /absolute-percent/);
  // The speed chip shows the real rate mpv is playing at.
  assert.match(bar, /string\.format\("%\.1fx", state\.speed or 1\.0\)/);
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
  assert.match(bar, /local function shot_to\(path\)/);
  assert.match(bar, /local mode = "window"/);
  // The window shot is checked on disk and only then trusted; a fallback
  // that overwrote it would silently drop the OSD.
  assert.match(bar, /local size = file_size\(path\)/);
  assert.match(bar, /if size <= 0 then/);
  // A normal play never writes a file: the proof path is behind the guard.
  assert.match(bar, /if not proof_shot or proof_armed then\s*return\s*end/);
});

test("the settings row still names the bar the user sees", () => {
  assert.match(main, /nativeControls: true/);
  assert.match(main, /sToggle\("nativeControls"/);
});
