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
  // Tier A right cluster: the episode pair takes a slot of its own, so prev
  // sits one 48 px step left of next and everything left of it moves with it:
  // 1270, 1318, 1366, 1414, 1462, 1510 at 1600 wide.
  assert.match(bar, /right = \{ sub = -330, audio = -282, chip = -234, prev = -186, next = -138, fs = -90 \}/);
  assert.match(bar, /right = \{ sub = -294, audio = -250, chip = -206, prev = -162, next = -120, fs = -76 \}/);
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
  assert.match(bar, /id == "next" then\s*go_episode\("next"\)/);
  assert.match(bar, /id == "prev" then\s*go_episode\("prev"\)/);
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

test("the bar is off on the native path and no dead toggle names it in settings", () => {
  // 1.8.189 on his machine: picture played, no click landed - the video
  // window covered the HTML row and the bar was the only row, inside
  // the picture. Now the window stops above the app row, the row is
  // the controls, and the bar stays off so there is one row, not two.
  assert.match(main, /url, headers, nativeControls: false/);
  assert.doesNotMatch(main, /sToggle\("nativeControls"/);
});

test("the panels carry the panels-spec numbers, and every row acts", () => {
  // Section 1 and 2: 308 wide (More 356), radius 16, padding 8, 40 header,
  // 38 rows, 16 divider, chips 30, and fixed pixels at every width (7.4).
  assert.match(bar, /pad = 8, radius = 16, header = 40, close = 26, close_inset = 10,/);
  assert.match(bar, /row = 38, row_radius = 10, row_pad = 10,/);
  assert.match(bar, /slider = 16, ticks = 12, chips = 30, chip_min = 34, chip_gap = 6,/);
  assert.match(bar, /subs = 308, audio = 308, quality = 308, more = 356,/);
  // Measured fill .96, and the panel-only text tokens raised so small text
  // clears AA over a bright frame; the bar's own tokens are untouched.
  assert.match(bar, /local PANEL_LABEL = "&H80EEEEF2"/);
  assert.match(bar, /local PANEL_DIM = "&H70EEEEF2"/);
  assert.match(bar, /local PANEL_VALUE = "&H66EEEEF2"/);
  // Opaque: at .96 the frame behind put a seam down the stats panel (see the
  // comment at the constant), and a panel floats above the scrim.
  assert.match(bar, /local PANEL_BG = "&H00141414"/);
  assert.match(bar, /local PANEL_BD = "&HDEFFFFFF"/);
  // Chrome in the sheet's event order: six shadows, fill, 1 px border.
  assert.match(bar, /local sh = \{ \{ 2, 0xE6 \}, \{ 4, 0xEE \}, \{ 6, 0xF2 \}, \{ 8, 0xF5 \}, \{ 10, 0xF7 \}, \{ 12, 0xFA \} \}/);
  assert.match(bar, /local radius = \(CH and CH\.radius\) or PANEL\.radius/);
  assert.match(bar, /out\[#out \+ 1\] = stroke\(PANEL_BD, OPAQUE, math\.max\(1, round\(s\)\), rr_path\(P\.x, P\.y, P\.w, P\.h, radius \* s\)\)/);
  // Anchored right 46 and bottom on the band, mirrored to the left in RTL.
  assert.match(bar, /local bottom = Y\(M, M\.band\)/);
  assert.match(bar, /x = M\.left \+ M\.fw - M\.side - w/);
  assert.match(bar, /x = M\.left \+ M\.side/);
  // Subtitles: Off, the real tracks, the Size slider, the Background chips.
  assert.match(bar, /row\("Off", nil, not state\.subs, function\(\) mp\.set_property\("sid", "no"\) end\)/);
  assert.match(bar, /group_slider\("Size", size_value\(\)/);
  assert.match(bar, /mp\.set_property_number\("sub-scale", 0\.7 \+ p \* 0\.8\)/);
  assert.match(bar, /mp\.set_property\("sub-back-color"/);
  // Audio: channel layout, the delay slider, the boost row.
  assert.match(bar, /if n == 6 then return "5\.1" end/);
  assert.match(bar, /mp\.set_property_number\("audio-delay"/);
  assert.match(bar, /label = "Boost dialogue"/);
  assert.match(bar, /"audio-normalize-downmix"/);
  // Quality: the app's list and the decoder chips.
  assert.match(bar, /mp\.register_script_message\("qualities"/);
  assert.match(bar, /mp\.commandv\("script-message", "mivo-quality", tostring\(q\.id\)\)/);
  assert.match(bar, /label = "No qualities from the app"/);
  assert.match(bar, /set_hw\("d3d11va"\)/);
  // More: eight cells, two columns, and Sleep is a timer the bar owns.
  assert.match(bar, /kind = "cells", h = 4 \* cell_h \+ 3 \* PANEL\.cell_gap/);
  assert.match(bar, /state\.sleep_timer = mp\.add_timeout\(minutes \* 60/);
  // No row can be painted without an action behind it.
  assert.match(bar, /hits\[#hits \+ 1\] = \{ x = P\.body_x, y = y, w = P\.body_w, h = ih, key = key, act = it\.act \}/);
  // Chip widths come from the shipped font's metrics: libass cannot measure.
  assert.match(bar, /local ADV_PACKED = "/);
  assert.match(bar, /PANEL\.chip_w = function\(label, s\)\n    return math\.max\(PANEL\.chip_min \* s, text_width\(label, 12 \* s\) \+ 18 \* s\)/);
});

test("the More button sits at the left end of the right cluster", () => {
  // More rides the cluster at tiers A and B now that the episode pair sits
  // beside it: -378 at tier A, -342 at tier B, both from the frame edge.
  assert.match(bar, /more = \{ x = -378, size = 44, dot = 4\.2, dot_gap = 4\.8 \}/);
  assert.match(bar, /more = \{ x = -342, size = 40, dot = 3\.8, dot_gap = 4\.4 \}/);
  assert.match(bar, /more = \{ x = -173, size = 34, dot = 3\.2, dot_gap = 3\.8 \}/);
  assert.match(bar, /if inside\(M\.more_box\) then return "more", M end/);
  assert.match(bar, /id == "more" then\s*open_panel\("more"\)/);
  // Its open state, and the modified dot that stands in for the speed chip
  // at tier C.
  assert.match(bar, /if state\.panel == "more" then/);
  assert.match(bar, /local function modified\(\)/);
  assert.match(bar, /if modified\(\) then/);
});

test("a signed run is pinned left to right, so Arabic keeps the minus first", () => {
  assert.match(bar, /local function ltr\(text\)/);
  assert.match(bar, /return "\\226\\128\\142" \.\. text \.\. "\\226\\128\\142"/);
  assert.match(bar, /esc\(ltr\("-" \.\. fmt_time\(remain, hours\)\)\)/);
  assert.match(bar, /group_slider\("Delay", ltr\(string\.format\("%\+\.1f s"/);
});

test("the four above-text things are images, and every asset is whole", () => {
  // The sheet keeps the check, the X, the slider knob and the More icons as
  // images because they sit above all text; mpv composites overlay-add above
  // the ASS layer, which is exactly why the panel frame cannot be one.
  assert.match(bar, /local ASSETS = \{/);
  const sizes = { check: 15, x_dim: 14, x_ivory: 14, knob: 14,
    i_speed: 17, i_list: 17, i_speaker: 17, i_caption: 17,
    i_screen: 17, i_bars: 17, i_loop: 17, i_moon: 17 };
  for (const [name, px] of Object.entries(sizes)) {
    const m = bar.match(new RegExp('    ' + name + ' = "([A-Za-z0-9+/=]+)"'));
    assert.ok(m, name + " has an asset");
    // Raw RGBA, so a decoded asset is exactly w*h*4 bytes. A truncated
    // string would decode short and blit as a torn image.
    const bytes = Buffer.from(m[1], "base64").length;
    assert.equal(bytes, px * px * 4, name + " decodes to " + px + "x" + px + " RGBA");
  }
  // Written beside the script, then blitted as raw rgba with its own stride.
  assert.match(bar, /local function b64decode\(s\)/);
  assert.match(bar, /local function script_dir\(\)/);
  assert.match(bar, /mp\.get_property\("fonts-dir"\)/);
  assert.match(bar, /"overlay-add", tostring\(id\), tostring\(round\(x\)\), tostring\(round\(y\)\)/);
  // mpv's overlay-add accepts exactly one format: premultiplied BGRA. "rgba"
  // is rejected at runtime with "unsupported OSD format", which is how every
  // icon blit had been failing silently while the ASS fallbacks covered it.
  assert.match(bar, /"0", "bgra",/);
  assert.doesNotMatch(bar, /"0", "rgba",/);
  assert.match(bar, /tostring\(size \* 4\),/);
  // A missing or unwritable directory falls back to the drawn glyphs rather
  // than painting nothing.
  assert.match(bar, /if not ensure_assets\(\) then/);
  assert.match(bar, /if not blit\("check"/);
  assert.match(bar, /if not blit\(xname/);
  assert.match(bar, /if not blit\("knob"/);
  // And they are taken down when the panel closes.
  assert.match(bar, /mp\.commandv\("overlay-remove", tostring\(b\.id\)\)/);
  assert.match(bar, /if state\.blits and next\(state\.blits\) then\s*clear_blits\(\)/);
});

test("stats and sleep read mpv and need nothing from the app", () => {
  // Stats: three sections of 24 px rows, values right aligned and
  // LTR-isolated so a mixed run cannot scramble, red only where a number is
  // a fault. The section counts its own rows, so VIDEO can carry the output
  // size as a fifth row without overflowing.
  assert.match(bar, /stats = 420,/);
  assert.match(bar, /section\("VIDEO"/);
  assert.match(bar, /section\("AUDIO"/);
  assert.match(bar, /section\("PLAYBACK"/);
  assert.match(bar, /kind = "section", h = 24 \+ #rows_ \* 24/);
  assert.match(bar, /r\.warn and RED or PANEL_VALUE/);
  assert.match(bar, /mp\.observe_property\("frame-drop-count"/);
  assert.match(bar, /mp\.observe_property\("hwdec-current"/);
  // "no" is not an answer: the row says software or hardware, or unknown.
  assert.match(bar, /elseif name == "no" then\n        stat_set\("decoder", "software"\)/);
  assert.match(bar, /stat_set\("decoder", "hardware"\)/);
  assert.match(bar, /stat_set\("decoder", "unknown"\)/);
  // Sleep: six rows, a bar-owned timer, and the footer that counts down.
  assert.match(bar, /\{ "45 minutes", 45 \}, \{ "1 hour", 60 \}, \{ "End of episode", -1 \}/);
  assert.match(bar, /kind = "footer", h = PANEL\.row, label = "STOPS IN"/);
  assert.match(bar, /warn = state\.sleep_at ~= nil/);
  assert.match(bar, /state\.sleep_timer = mp\.add_timeout\(minutes \* 60/);
  assert.match(bar, /mp\.add_periodic_timer\(1, function\(\)/);
  assert.match(bar, /state\.sleep_eof = true/);
  assert.match(bar, /return sleep_rows\(\), "SLEEP"/);
});

test("chapters are a capped list with a door, never a scroll", () => {
  assert.match(bar, /chapters = 380, chapters_all = 380,/);
  assert.match(bar, /kind = "row", h = 34, label = ch\.title or/);
  // The current chapter keeps the red time and the .10 fill, and carries no
  // check: the sheet says the time is the marker there.
  assert.match(bar, /selected = \(i == cur\), no_check = true,/);
  assert.match(bar, /meta_warn = \(i == cur\),/);
  assert.match(bar, /it\.meta_warn and RED or PANEL_DIM/);
  assert.match(bar, /if it\.selected and not it\.no_check then/);
  // The count row is a door to the full list, not a scrollbar.
  assert.match(bar, /kind = "countrow", h = 32,/);
  assert.match(bar, /act = function\(\) state\.panel = "chapters_all" end/);
  assert.match(bar, /local items = chapter_rows\(6\)/);
  assert.match(bar, /local items = chapter_rows\(12\)/);
  // The full list has a back chevron, and no scroll state exists anywhere.
  assert.match(bar, /state\.panel == "chapters_all"/);
  assert.match(bar, /act = function\(\) state\.panel = "chapters" end/);
  assert.ok(!/state\.scroll|scroll_offset|scrollTop/.test(bar), "no scroll state in the bar");
});

test("the up-next card draws what the app sends and owns the countdown", () => {
  assert.match(bar, /upnext = 340,/);
  assert.match(bar, /mp\.register_script_message\("upnext"/);
  assert.match(bar, /state\.panel = "upnext"/);
  // The card: a full-bleed plate, then eyebrow, title, meta, the red button
  // and the countdown, with the progress line at the foot.
  // The plate and the body are the card's own sizes, and the card has its own
  // numbers at tier C (spec 12): 153 tall, not 191, and 272 wide, not 340.
  assert.match(bar, /kind = "thumb", h = \(CH and CH\.thumb_h\) or 191/);
  assert.match(bar, /kind = "cardbody", h = \(CH and CH\.body_h\) or 120,/);
  // No header row, but a close: the X moves into the still rather than leaving
  // the card undismissable.
  assert.match(bar, /PANEL\.tier_c_card = \{\n    w = 272, radius = 14, header = 0, close = 24,\n    pad_top = 0, pad_v = 0, pad_side = 12, thumb_h = 153, body_h = 112,/);
  // Both tiers: a card has no header row at all (spec 3 gives 331 = 191 + 140,
  // which is 36 less than a card carrying one), and tier C has its own numbers.
  assert.match(bar, /if panel == "upnext" or panel == "preview" then\n        if tier == "C" then\n            return PANEL\.tier_c_card\n        end\n        return PANEL\.card_a/);
  assert.match(bar, /PANEL\.card_a = \{\n    w = 340, radius = 16, header = 0, close = 24,\n    pad_top = 0, pad_v = 10, pad_side = 10, thumb_h = 191, body_h = 120,/);
  // The chrome is read before the height uses it, or a card inherits the
  // sheet's padding and its header and comes out 56 px too tall.
  assert.match(bar, /local CH = PANEL\.chrome_for\(M\.tier, state\.panel\)\n    -- Panels are fixed pixels/);
  assert.match(bar, /local btn_w = it\.button and \(text_width\(it\.button, 11\.5 \* s\)/);
  assert.match(bar, /go_episode\("next"\)\n            state\.panel = nil/);
  assert.match(bar, /local py = P\.y \+ P\.h - 2 \* s/);
  assert.match(bar, /local px = state\.rtl and \(P\.x \+ P\.w - pw\) or P\.x/);
  // A still needs raw RGBA from the app, so the plate stands in rather than
  // a torn image.
  assert.match(bar, /the plate stands in rather than a torn image/);
});

test("the up-next plate is a placeholder ramp, not a black hole", () => {
  // One pixel row per step from the panel fill down to near black: a flat fill
  // reads as a missing image.
  assert.match(bar, /local rows = math\.max\(1, math\.floor\(ih\)\)/);
  assert.match(bar, /local a = math\.floor\(0\.5 \+ 255 - \(255 - 18\) \* \(t \^ 1\.1\)\)/);
  assert.match(bar, /rect_path\(P\.x, P\.y \+ i, P\.w, 1\)/);
  assert.doesNotMatch(bar, /fill\("&H30000000", OPAQUE, rect_path\(P\.x, P\.y, P\.w, ih\)\)/);
});

test("the countdown cannot move the Play next button", () => {
  // The button is sized by its own label only, so 12s and 9s land identically.
  const line = bar.split("\n").find((l) => l.includes("local btn_w = it.button and"));
  assert.ok(line, "the button width line is missing");
  assert.doesNotMatch(line, /countdown/);
  // A countdown that will not fit beside the button is dropped, never allowed
  // to overlap it.
  assert.match(bar, /local cd_w = text_width\(it\.countdown, 10 \* s\)/);
  assert.match(bar, /if btn_w \+ 8 \* s \+ cd_w <= bw then/);
});

test("the decoder sits above every use of it", () => {
  // A Lua local is only visible after its own line. take_proof_shot's
  // self-test called json_decode from above its definition and the proof died
  // on "attempt to call global 'json_decode'".
  assert.ok(bar.indexOf("local function json_decode") < bar.indexOf("local function take_proof_shot"));
});

test("the bar reads app messages with its own decoder, not mp.utils", () => {
  // The libmpv build the app ships has no mp.utils; gating a handler on it
  // turns the whole app-to-bar channel into a silent no-op, which is exactly
  // how the up-next card drew empty in CI while every test passed.
  assert.doesNotMatch(bar, /mp\.utils\.parse_json/);
  assert.match(bar, /local function json_decode\(text\)/);
  assert.match(bar, /elseif e == "u" then/);
  assert.match(bar, /local function decode\(text\)/);
  assert.match(bar, /mp\.register_script_message\("upnext", function\(json\)\n    local v = decode\(json\)/);
  assert.match(bar, /mp\.register_script_message\("qualities", function\(json\)\n    local v = decode\(json\)/);
});

test("the proof fails when the card or the decoder is empty", () => {
  const mjs = fs.readFileSync(path.join(__dirname, "..", "scripts", "native-bar-proof.mjs"), "utf8");
  assert.match(mjs, /report\.json_selftest !== "ok"/);
  assert.match(mjs, /report\.upnext_title/);
});

test("the buffering pill exists and follows the frame, not the sheet's pixel", () => {
  // A bare ring disappears into a bright shot, so the pill is not optional.
  assert.match(bar, /local BUFFER = \{/);
  assert.match(bar, /top = 0\.44/);
  // The sheet's 374 is 44% of an 850-tall frame; the rule is the percentage.
  assert.match(bar, /local y = state\.oy \+ math\.floor\(M\.fh \* BUFFER\.top\)/);
  assert.match(bar, /BUFFER_BG = "&H610C0C0E"/);
  assert.match(bar, /BUFFER_TRACK = "&HC7FFFFFF"/);
  // The ring is a real arc with thickness: ASS has no stroked path.
  assert.match(bar, /local function arc_path\(cx, cy, r_out, r_in, a0, a1\)/);
  assert.match(bar, /local lead = math\.rad\(BUFFER\.lead \+ \(state\.buffer_phase or 0\) \* 360\)/);
});

test("the pill shows while mpv fills its cache, and it spins", () => {
  assert.match(bar, /mp\.observe_property\("paused-for-cache", "bool"/);
  assert.match(bar, /mp\.register_script_message\("buffering"/);
  assert.match(bar, /buffer_timer = mp\.add_timeout\(BUFFER_SPIN, buffer_spin\)/);
  assert.match(bar, /buffer_timer:kill\(\)/);
  assert.match(bar, /if state\.buffering then/);
});

test("the pill's label is measured in characters, not bytes", () => {
  // An Arabic label is multi-byte; counting bytes made the pill three times
  // too wide and pushed it off centre.
  assert.match(bar, /local function utf8_chars\(text\)/);
  assert.match(bar, /for _, ch in ipairs\(utf8_chars\(text\)\) do/);
  assert.match(bar, /fsp is in pixels/);
});

test("the episode buttons, the keys and the card share one path", () => {
  // Two ways in that do different things is how a shortcut and a button
  // drift apart, so both land in go_episode.
  assert.match(bar, /local function go_episode\(dir\)/);
  assert.match(bar, /mp\.commandv\("playlist-prev"\)/);
  assert.match(bar, /mp\.commandv\("playlist-next"\)/);
  assert.match(bar, /\{ "n", function\(\) go_episode\("next"\) end \}/);
  assert.match(bar, /\{ "N", function\(\) go_episode\("prev"\) end \}/);
  assert.match(bar, /elseif id == "next" then\n            go_episode\("next"\)\n        elseif id == "prev" then\n            go_episode\("prev"\)/);
  // The up-next card goes through the same door.
  assert.match(bar, /go_episode\("next"\)\n            state\.panel = nil/);
  // Nothing else may call playlist-next behind its back.
  const calls = bar.split("\n").filter((l) => /commandv\("playlist-next"\)/.test(l));
  assert.equal(calls.length, 1, `playlist-next is called in ${calls.length} places`);
});

test("a button with no episode behind it is not a control", () => {
  assert.match(bar, /local can_prev = \(state\.playlist_pos or 0\) > 0/);
  assert.match(bar, /local can_next = state\.playlist_count > state\.playlist_pos \+ 1/);
  assert.match(bar, /if M\.prev_box and \(state\.playlist_pos or 0\) > 0 and inside\(M\.prev_box\) then return "prev", M end/);
  assert.match(bar, /if M\.next_box and state\.playlist_count > state\.playlist_pos \+ 1 and inside\(M\.next_box\) then return "next", M end/);
});

test("the stats panel says what the output size is, and whether it is upscaled", () => {
  // mpv draws into a surface of its own; that surface is what reaches the
  // screen, so the readout carries it beside the source resolution.
  assert.match(bar, /mp\.observe_property\("osd-width", "number"/);
  assert.match(bar, /mp\.observe_property\("osd-height", "number"/);
  assert.match(bar, /\{ "Output", v\("output"\) \}/);
  // The multiplier is the point: a bigger output has to be visible without
  // the viewer doing the division.
  assert.match(bar, /ratio = math\.min\(ow \/ w, oh \/ h\)/);
  assert.match(bar, /if ratio >= 1\.01 then/);
  assert.match(bar, /%\.1f\\195\\151/);
  // One row, and a section that counts its own rows so the fifth cannot
  // overflow the block it is drawn in.
  assert.match(bar, /h = 24 \+ #rows_ \* 24/);
  assert.ok(!/scaler|scaling essay|upscaler/i.test(bar), "the panel stays a readout");
});

test("the hover preview is the up-next card, not a second card", () => {
  assert.match(bar, /local function preview_items\(\)/);
  assert.match(bar, /upnext = 340, preview = 340/);
  assert.match(bar, /if p == "preview" then return preview_items\(\) end/);
  // No close button on a card the mouse is holding open. A card with no header
  // row still gets its X, in the still's top corner.
  assert.match(bar, /if state\.panel ~= "preview" and close_sz > 0 then/);
  assert.match(bar, /or \(P\.y \+ PANEL\.close_inset \* s\)/);
});

test("the pair mirrors in Arabic and the copy is isolated", () => {
  assert.match(bar, /local a, b = T\.right\.prev, T\.right\.next\n        if state\.rtl then a, b = b, a end/);
  assert.match(bar, /local function isolate\(text\)/);
  assert.match(bar, /meta = state\.rtl and isolate\(u\.meta\) or u\.meta/);
  assert.match(bar, /meta = state\.rtl and isolate\(e\.meta\) or e\.meta/);
  // The card's own lines follow the reading direction.
  assert.match(bar, /local function line_left\(text_x, ty, size, font, weight, color, track, text\)/);
});

test("the filled primary action is red2, not the signal red", () => {
  assert.match(bar, /local RED2 = "&H00402DB9"/);
  assert.match(bar, /out\[#out \+ 1\] = fill\(RED2, OPAQUE, rr_path\(btn_x, cy, btn_w, bh, 8 \* s\)\)/);
});

test("the Arabic face follows the string, not the bar's language", () => {
  // Mivo Text, Text Bold and Text Black carry no Arabic codepoint at all, so
  // an Arabic string in those faces is a row of tofu boxes.
  const fonts = path.join(__dirname, "..", "src-tauri", "src", "fonts");
  for (const f of ["MivoText-Regular.ttf", "MivoTextBold-Regular.ttf", "MivoTextBlack-Regular.ttf"]) {
    const bytes = fs.readFileSync(path.join(fonts, f));
    assert.ok(!bytes.includes(Buffer.from("uni062C")), f + " unexpectedly carries Arabic glyphs");
  }
  assert.match(bar, /local function has_arabic\(text\)/);
  assert.match(bar, /local function font_for\(text, latin\)/);
  assert.match(bar, /font = font_for\(text, font\)/);
  assert.match(bar, /local header_font = font_for\(P\.header, F_TEXT_BLACK\)/);
  // Bidi controls are not letters: an isolated Latin run stays Latin.
  assert.match(bar, /cp == 0x200E or cp == 0x200F or \(cp >= 0x202A and cp <= 0x202E\)/);
});

test("Arabic widths come from the Arabic font, not a guess", () => {
  // Per-byte widths made the Arabic label three times too wide, which pushed
  // it out of its own pill.
  assert.match(bar, /local ARABIC_PACKED = "/);
  assert.match(bar, /local function arabic_adv\(cp\)/);
  assert.match(bar, /adv = ADV\[ch\] or TXT\.extra\[cp\] or arabic_adv\(cp\) or 560/);
  assert.match(bar, /local function utf8_cp\(ch\)/);
});

test("the card can carry a real still, in raw RGBA", () => {
  // overlay-add takes pixels, so the app hands over RGBA and its size.
  assert.match(bar, /local function blit_rgba\(key, path, sw, sh, x, y, w, h\)/);
  // The plate's blit belongs at the item's own top, not the card's.
  assert.match(bar, /blit_rgba\("thumb", it\.path, it\.path_w, it\.path_h, P\.x, y, P\.w, ih\)/);

  assert.match(bar, /path_w = u\.thumb_w, path_h = u\.thumb_h/);
  assert.match(bar, /path_w = e\.thumb_w, path_h = e\.thumb_h/);
  const mjs = fs.readFileSync(path.join(__dirname, "..", "scripts", "native-bar-proof.mjs"), "utf8");
  assert.match(mjs, /MIVO_BAR_PROOF_STILL/);
  assert.match(mjs, /Buffer\.alloc\(w \* h \* 4\)/);
});

test("the null-audio proof knob cannot reach a shipped build", () => {
  // The picture proof must not depend on the runner's sound card, but a
  // proof-only knob is exactly what becomes a product knob later. It is
  // compiled in only with devtools-port, which the installer build does not
  // enable, and the audio gate keeps its own run with real audio.
  assert.match(mpv, /#\[cfg\(feature = "devtools-port"\)\]\n        if std::env::var\("MIVO_PROOF_NULL_AUDIO"\)\.is_ok\(\) \{\n            opt\("ao", "null"\);/);
  const ps1 = fs.readFileSync(path.join(__dirname, "..", "scripts", "native-bar-proof.ps1"), "utf8");
  assert.match(ps1, /\$env:MIVO_PROOF_NULL_AUDIO = "1"/);
  const wf = fs.readFileSync(path.join(__dirname, "..", "..", ".github", "workflows", "mivo-desktop-windows.yml"), "utf8");
  // The installer is built without the feature, the proof exe with it.
  assert.match(wf, /run: npm run build/);
  assert.match(wf, /cargo build --release --features devtools-port/);
});

test("overlay ids stay inside the range mpv accepts", () => {
  // mpv rejects any overlay id outside its own small table with
  // "overlay-add: invalid id", which is how the still and every icon stayed
  // invisible even after the format was fixed.
  assert.match(bar, /local blit_seq = 0/);
  assert.match(bar, /id = blit_seq/);
  assert.doesNotMatch(bar, /id = 640 \+ blit_seq/);
});

test("the proof holds the last frame so its last shot has a picture", () => {
  // The fixture is 20 s and the panel sweep runs past the end of it, which is
  // how the final shot came back as an empty video output.
  assert.match(bar, /mp\.set_property\("keep-open", "yes"\)/);
});

test("the error card carries the sheet's numbers", () => {
  assert.match(bar, /local ERR = \{/);
  assert.match(bar, /w = 400, h = 236, top = 269, radius = 18, pad = 24/);
  assert.match(bar, /local VEIL = 0x75/);
  assert.match(bar, /local ERR_BG = "&H1A101012"/);
  // The bar stays live under the veil, so the card draws above it.
  assert.match(bar, /if state\.error then\n        for _, line in ipairs\(draw_error_veil\(metrics\(\)\)\) do/);
  assert.match(bar, /if state\.error then\n        for _, line in ipairs\(draw_error_card\(metrics\(\)\)\) do/);
});

test("the error card's buttons are the only things it can press", () => {
  // A card over a live bar must not let a click fall through to the track.
  assert.match(bar, /if state\.error and state\.error_hits then\n        for _, h in ipairs\(state\.error_hits\) do/);
  assert.match(bar, /id == "error_retry" then\n            mp\.commandv\("script-message", "mivo-retry"\)/);
  assert.match(bar, /id == "error_ghost" then\n            mp\.commandv\("script-message", "mivo-back"\)/);
  // The app owns why it stopped and the two actions.
  assert.match(bar, /mp\.register_script_message\("error"/);
});

test("every Arabic string in the bar says what it is meant to say", () => {
  // Shaping being right says nothing about the words. Decode each escaped run
  // back to text and read it, so a bad translation fails here instead of
  // shipping as a correct-looking row of joined glyphs.
  // A run may sit inside a string with spaces around it, so pull the escapes
  // out of every quoted literal rather than requiring a bare run.
  const runs = [];
  for (const m of bar.matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
    if (/\\\d{1,3}/.test(m[1])) runs.push(m[1]);
  }
  assert.ok(runs.length >= 6, `expected the bar's Arabic strings, found ${runs.length}`);
  const decode = (run) => {
    const bytes = [];
    for (const m of run.matchAll(/\\(\d{1,3})/g)) bytes.push(Number(m[1]));
    return Buffer.from(bytes).toString("utf8");
  };
  const decoded = runs.map(decode);
  for (const text of decoded) {
    assert.ok(text.length > 0, "an escaped run decoded to nothing");
    assert.ok(!text.includes("\uFFFD"), `an escaped run is not valid UTF-8: ${text}`);
  }
  const wanted = [
    "\u0627\u0644\u062d\u0644\u0642\u0629 \u0627\u0644\u062a\u0627\u0644\u064a\u0629",
    "\u0627\u0644\u062d\u0644\u0642\u0629 \u0627\u0644\u0633\u0627\u0628\u0642\u0629",
    "\u062a\u0648\u0642\u0641 \u0627\u0644\u062a\u0634\u063a\u064a\u0644",
    "\u0644\u0645 \u064a\u0636\u064a\u0639 \u0634\u064a\u0621. \u062a\u0648\u0642\u0641 \u0627\u0644\u0628\u062b",
    "\u0639\u0646\u062f",
    "\u0625\u0639\u0627\u062f\u0629 \u0627\u0644\u0645\u062d\u0627\u0648\u0644\u0629",
    "\u0627\u0644\u0631\u062c\u0648\u0639 \u0644\u0644\u062a\u0641\u0627\u0635\u064a\u0644",
    "\u062c\u0627\u0631\u064d \u0627\u0644\u062a\u062d\u0645\u064a\u0644",
  ];
  for (const text of wanted) {
    assert.ok(decoded.includes(text), `the bar is missing the string: ${text}`);
  }
  // The two facts the error card has to carry, in both languages.
  assert.match(bar, /Nothing was lost\. The stream stopped/);
  assert.ok(decoded.includes("\u0639\u0646\u062f"), "the Arabic body has no timestamp word");
});

test("Arabic is the Arabic blocks, not every codepoint above U+0600", () => {
  // An en dash sits above 0x600 and is not Arabic: treating it as Arabic sent
  // "S\u2013XL" to the Arabic face and dropped the tracking it needs.
  const fn = bar.slice(bar.indexOf("local function has_arabic"), bar.indexOf("local function font_for"));
  assert.doesNotMatch(fn, /cp >= 0x600\b(?!\s*and)/);
  assert.match(fn, /cp >= 0x0600 and cp <= 0x06FF/);
  assert.match(fn, /cp >= 0xFB50 and cp <= 0xFDFF/);
});

test("a Latin value in an Arabic panel is isolated, and a bidi control has no width", () => {
  // Without an isolate a resolution comes back reversed; with a guessed width
  // the isolate would also widen the cell it sits in.
  assert.match(bar, /local function value_text\(text\)/);
  assert.match(bar, /return isolate\(text\)/);
  assert.match(bar, /value_text\(it\.meta\)/);
  assert.match(bar, /value_text\(it\.value\)/);
  assert.match(bar, /value_text\(ltr\(r\[2\]\)\)/);
  assert.match(bar, /cp == 0x200E or cp == 0x200F or \(cp >= 0x202A and cp <= 0x202E\)/);
  assert.match(bar, /adv = 0/);
});

test("Arabic mirrors the panel: chips from the right, label right and value left", () => {
  // The chip order and its line breaks stay logical; only the row mirrors.
  assert.match(bar, /local function chip_x\(logical_x, w\)/);
  assert.match(bar, /return x0 \+ PANEL\.chip_w_total \* s - \(logical_x - x0\) - w/);
  assert.match(bar, /PANEL\.draw_chip\(out, hits, p\.c, chip_x\(p\.x, p\.w\)/);
  assert.match(bar, /mx = chip_x\(mx, more_w\)/);
  // The slider group's label sits at the right in Arabic and its value at the
  // left, the mirror of the English pair.
  const group = bar.slice(bar.indexOf('elseif it.kind == "slidergroup"'), bar.indexOf('elseif it.kind == "chipgroup"'));
  assert.match(group, /if state.rtl then/);
  assert.match(group, /label_right\(P\.body_x \+ P\.body_w - 10 \* s/);
  assert.match(group, /value_text\(it\.value\)/);
});

test("the rail fills from the right in Arabic, and the pointer agrees with it", () => {
  // One place decides which end zero is at, so the fill, the buffer, the
  // chapter ticks, the knob and the seek all land on the same pixel.
  assert.match(bar, /local function rail_x\(frac\)/);
  assert.match(bar, /return state\.rtl and \(t\.x \+ t\.w \* \(1 - frac\)\) or \(t\.x \+ t\.w \* frac\)/);
  assert.match(bar, /rr_path\(rail_x\(bp\)/);
  assert.match(bar, /circle_path\(rail_x\(p\)/);
  assert.match(bar, /local cx = rail_x\(math\.min\(1, ch\.time \/ state\.duration\)\)/);
  // A click near the right edge is the start of the file in Arabic, not the end.
  assert.match(bar, /if state\.rtl then\n\s*p = 1 - p\n\s*end/);
});

test("the caption inset uses the app's script resolution, and stays off without one", () => {
  // sub-ass-style-overrides margins are in the script's units, so 600 window px
  // is only 600 there when the script is authored at the window's width. The
  // app sends the pair; the bar converts.
  assert.match(bar, /local CAPTION = { inset = 600 }/);
  // The divisor is the displayed width, not the coded one: libass maps the
  // script onto the video as the window shows it. 600 * 640/640 would have
  // been 600 units, 1500 px, and pushed the caption off a 1600 px frame.
  assert.match(bar, /local units = round\(CAPTION\.inset \* sw \/ shown_w\)/);
  // The divisor is the displayed video rectangle, not the window: a
  // pillarboxed picture is narrower than the window, and dividing by the
  // window would over-inset by exactly the pillar width.
  assert.match(bar, /local shown_w = CAPTION\.video_w\(\)/);
  assert.match(bar, /return math\.min\(fw, fh \* \(vw \/ vh\)\)/);
  assert.match(bar, /mp\.register_script_message\("caption-space"/);
  // Absence is not zero: no message, an empty payload or a zero width leaves
  // the inset off rather than guessing a PlayRes.
  assert.match(bar, /if not sw or sw <= 0 or not shown_w or shown_w <= 0 then\n\s*return ""/);
  assert.match(bar, /state\.caption_space = nil/);
  // A late message applies with a panel already open, and a track change drops
  // the old number so an active inset cannot outlive the track it described.
  const handler = bar.slice(bar.indexOf('mp.register_script_message("caption-space"'), bar.indexOf('mp.register_script_message("lang"'));
  assert.match(handler, /CAPTION\.sync\(\)/);
  assert.match(handler, /if state\.panel then\n\s*render\(\)/);
  const sid = bar.slice(bar.indexOf('mp.observe_property("sid"'), bar.indexOf('mp.observe_property("sid"') + 600);
  assert.match(sid, /state\.caption_space = nil/);
});

test("an image left behind cannot cover a panel", () => {
  // mpv composites overlay-add images above the ASS layer, so a blit that is
  // not redrawn must be removed: a still left over from the card sat across
  // the middle of the English text-fitting panel while the Arabic one, drawn
  // later in the same run, was clean.
  assert.match(bar, /state\.blits_used\[key\] = true/);
  assert.match(bar, /state\.blits_used\[name\] = true/);
  assert.match(bar, /state\.blits_used = \{\}/);
  assert.match(bar, /clear_blits\(state\.blits_used\)/);
  const fn = bar.slice(bar.indexOf("local function clear_blits"), bar.indexOf("local function clear_blits") + 700);
  assert.match(fn, /if not \(keep and keep\[key\]\) then/);
  assert.match(fn, /mp\.commandv\("overlay-remove", tostring\(b\.id\)\)/);
});

test("the More sheet is a smaller thing at tier C, and tier C draws at all", () => {
  // Player-states spec 9: 300 x 207, radius 14, cell 36, icon 15.
  assert.match(bar, /PANEL\.tier_c_more = \{/);
  assert.match(bar, /w = 300, radius = 14, pad = 7, header = 36, close = 24,/);
  assert.match(bar, /cell = 36, cell_pad = 10, cell_radius = 9, icon = 15,/);
  assert.match(bar, /if tier == "C" and panel == "more" then\n\s*return PANEL\.tier_c_more/);
  // Tier C drops the speed chip, so the chip box is nil there: drawing it
  // unguarded crashed the whole bar at any width under 960.
  assert.match(bar, /local chip = M\.chip_box\n    if chip then/);
});
