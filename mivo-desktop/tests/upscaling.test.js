// The 4K row and the upscaler behind it.
//
// He asked for a way to see 4K where no provider carries it. The row is real
// only if the picture is really drawn at 4K, so these tests hold the three
// things that would make it a lie: a row offered on a display that cannot
// show it, a row that does not play anything better than what is already
// playing, and a readout that stops telling the truth about the source.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (name) => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const main = read("src/main.js");
const mpv = read("src-tauri/src/mpv_window.rs");
const i18n = read("src/i18n.js");

test("the 4K row only appears where 4K is what the player can draw", () => {
  assert.match(main, /function nativeCanOutput4k\(\)/);
  assert.match(main, /h >= 2160 \|\| w >= 3840/);
  // No row on a 1080 display, and no row when the play does not fill the
  // screen, because the render target is the player window.
  assert.match(main, /nativeCanOutput4k\(\) && settings\.fullscreenOnPlay !== false/);
  // No row when a real 4K source is already in the list: then the honest row
  // is the source itself.
  assert.match(main, /const has4k = cands\.some\(\(c\) => nativeQualityOf\(c\) >= 2160\);/);
  assert.match(main, /if \(!has4k && cands\.length/);
});

test("the 4K row plays the best source there is, at the best scaler", () => {
  assert.match(main, /const upscaleRow = id === "4k";/);
  assert.match(main, /const idx = upscaleRow \? nativeBestIndex\(\) : Number\(id\);/);
  assert.match(main, /if \(upscaleRow\) next\.upscale = "best";/);
  assert.match(main, /function nativeBestIndex\(\)/);
  // The label is what he asked for; the source it came from stays in the meta.
  assert.match(main, /label: t\("upscale4kRow"\)/);
});

test("the scaler is chosen, not inherited, and it is a real chain", () => {
  assert.match(mpv, /pub upscale: String/);
  assert.match(mpv, /upscale: "balanced"\.to_string\(\)/);
  assert.match(mpv, /opt\("scale", "spline36"\)/);
  assert.match(mpv, /opt\("scale", "lanczos"\)/);
  assert.match(mpv, /opt\("scale", "ewa_lanczossharp"\)/);
  assert.match(mpv, /opt\("dscale", "mitchell"\)/);
  assert.match(mpv, /opt\("dither-depth", "auto"\)/);
  // Settings row, native only, with a default that is not the most expensive.
  assert.match(main, /upscaleQuality: "balanced"/);
  assert.match(main, /sSelect\("upscaleQuality"/);
});

test("the trace keeps the real source next to the real output", () => {
  // mpv reports both sizes, and the app keeps both rather than only the label.
  assert.match(mpv, /\("width", MPV_FORMAT_INT64\)/);
  assert.match(mpv, /\("osd-width", MPV_FORMAT_INT64\)/);
  assert.match(mpv, /out_w: i64/);
  assert.match(main, /diag-native-scale source=/);
  assert.match(main, /output=\$\{state\.outW\}x\$\{state\.outH\}/);
  assert.match(main, /upscaled=\$\{state\.outW > state\.w \|\| state\.outH > state\.h\}/);
  // And it is one line per play, not one per second.
  assert.match(main, /if \(!nativeScaleLogged\)/);
});

test("every upscaling label exists in both languages", () => {
  for (const key of ["upscaleQuality", "upscaleQualityBody", "upscaleFast",
    "upscaleBalanced", "upscaleBest", "upscale4kRow", "upscale4kFrom"]) {
    assert.equal((i18n.match(new RegExp(`\\b${key}:`, "g")) || []).length, 2, key);
  }
});
