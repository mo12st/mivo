// The player section of Settings: every row must reach something real.
//
// He asked for the player to have a real settings section rather than the
// handful of rows it had. The failure mode that would embarrass the app is a
// row that looks like a control and changes nothing, so these tests hold two
// lines: each control in the section is bound to a key that exists and is
// persisted, and each of those keys is either applied by the app's own code
// or handed to mpv with the native play.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (name) => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const main = read("src/main.js");
const i18n = read("src/i18n.js");
const mpv = read("src-tauri/src/mpv_window.rs");

const playerSection = main.slice(
  main.indexOf('} else if (sec === "player")'),
  main.indexOf('} else if (sec === "downloads")'),
);
const defaults = main.slice(
  main.indexOf("const SETTINGS_DEFAULTS = {"),
  main.indexOf("// Captured before any save:"),
);
const sectionKeys = main.slice(
  main.indexOf("const SECTION_KEYS = {"),
  main.indexOf("const setMatch ="),
);

const boundKeys = () => {
  const keys = new Set();
  for (const m of playerSection.matchAll(/s(?:Toggle|Slider|Select)\("([A-Za-z0-9_]+)"/g)) keys.add(m[1]);
  for (const m of playerSection.matchAll(/data-k="([A-Za-z0-9_]+)"/g)) keys.add(m[1]);
  return [...keys];
};

test("every control in the player section is bound to a real, persisted setting", () => {
  const keys = boundKeys();
  // 17 controls bind a setting directly; the five subtitle sliders write
  // into settings.subStyle and are checked by the test below.
  assert.ok(keys.length >= 17, `only ${keys.length} controls found: ${keys.join(",")}`);
  for (const key of keys) {
    // The subtitle sliders write into settings.subStyle through their own
    // handler, so those fields are checked against the subStyle defaults.
    if (["size", "color", "bg", "line", "delay"].includes(key)) {
      assert.match(defaults, new RegExp(`subStyle: \\{[^}]*${key}:`), `subStyle.${key} has no default`);
      continue;
    }
    assert.match(defaults, new RegExp(`\\b${key}:`), `${key} is not in SETTINGS_DEFAULTS`);
  }
});

test("the five things he was told the section covers are in it", () => {
  assert.match(playerSection, /sSelect\("playbackRate"/);
  assert.match(playerSection, /t\("playbackSpeed"\)/);
  assert.match(playerSection, /subSlider\(t\("subSize"\), "size"/);
  assert.match(playerSection, /subSlider\(t\("subBg"\), "bg"/);
  assert.match(playerSection, /sSelect\("dubLang"/);
  assert.match(playerSection, /sToggle\("autoplayNext"/);
  assert.match(playerSection, /sToggle\("resumeEnabled"/);
});

test("search finds the rows wherever they live now", () => {
  const player = sectionKeys.slice(
    sectionKeys.indexOf("player:"),
    sectionKeys.indexOf("downloads:"),
  );
  for (const key of ["playbackRate", "autoplayNext", "resumeEnabled", "dubLang", "subLang",
    "nativeHwdec", "nativeNormalize", "subStyle", "defaultVolume"]) {
    assert.ok(player.includes(`"${key}"`), `${key} is not listed under the player section`);
  }
});

test("a native-only row is drawn only where it can act, and says so", () => {
  // Hardware decoding and volume levelling are mpv's, not the browser's. They
  // are gated on the native engine being on, and both descriptions say the
  // row applies to the native player only - a row that silently applied to
  // one path would be worse than no row.
  assert.match(playerSection, /const nativeOn = windows && settings\.nativeEngine;/);
  assert.match(playerSection, /nativeOn \? sRow\(t\("nativeHwdec"\)/);
  assert.match(playerSection, /nativeOn \? sRow\(t\("nativeNormalize"\)/);
  // hardware decoding, volume levelling and upscaling are the three that
  // cannot act on the HTML5 path, and each says so in both languages.
  assert.equal((i18n.match(/Native player only\./g) || []).length, 4);
  assert.equal((i18n.match(/المشغل الأصلي بس\./g) || []).length, 4);
  assert.match(playerSection, /nativeOn \? sRow\(t\("shaderStage"\)/);
  assert.match(playerSection, /nativeOn \? sRow\(t\("upscaleQuality"\)/);
});

test("the native play carries every one of those settings to mpv", () => {
  assert.match(main, /function nativePlayOptions\(opts\)/);
  for (const field of ["speed:", "alang:", "slang:", "subSize:", "subColor:", "subBg:",
    "subPos:", "subDelay:", "hwdec:", "normalize:", "upscale,"]) {
    assert.ok(main.includes(field), `nativePlayOptions is missing ${field}`);
  }
  assert.match(main, /options: nativePlayOptions\(opts\),/);
  // And mpv acts on them rather than receiving them and doing nothing.
  assert.match(mpv, /pub struct NativeOptions/);
  assert.match(mpv, /#\[serde\(rename_all = "camelCase", default\)\]/);
  assert.match(mpv, /options: Option<NativeOptions>/);
  for (const opt of ['opt("speed"', 'opt("alang"', 'opt("slang"', 'opt("sub-font-size"',
    'opt("sub-color"', 'opt("sub-back-color"', 'opt("sub-pos"', 'opt("sub-delay"', 'opt("af", "dynaudnorm"']) {
    assert.ok(mpv.includes(opt), `mpv_window does not apply ${opt}`);
  }
  // A value the app sends that is not a language must not reach mpv as one.
  assert.match(mpv, /if code\.len\(\) == 2 && code\.chars\(\)\.all\(\|c\| c\.is_ascii_alphabetic\(\)\)/);
  assert.match(mpv, /if nopt\.hwdec == "off" \{ "no" \} else \{ "auto-safe" \}/);
});

test("the defaults he has today are the defaults after this", () => {
  // He installs an update and the app must behave as it did: nothing here
  // changes what plays unless he changes it.
  assert.match(defaults, /playbackRate: 1,/);
  assert.match(defaults, /autoplayNext: true,/);
  assert.match(defaults, /resumeEnabled: true,/);
  assert.match(defaults, /skipIntro: true,/);
  assert.match(defaults, /fullscreenOnPlay: true,/);
  assert.match(defaults, /defaultVolume: 100,/);
  assert.match(defaults, /nativeHwdec: "auto", nativeNormalize: false,/);
  assert.match(mpv, /speed: 1\.0,/);
  assert.match(mpv, /hwdec: "auto"\.to_string\(\),/);
  assert.match(mpv, /normalize: false,/);
});

test("every new label exists in both languages", () => {
  for (const key of ["playbackSpeedBody", "defVolumeBody", "audioDefaultBody", "subDefaultBody",
    "nativeHwdec", "nativeHwdecBody", "nativeHwdecAuto", "nativeHwdecOff",
    "nativeNormalize", "nativeNormalizeBody"]) {
    assert.equal((i18n.match(new RegExp(`\\b${key}:`, "g")) || []).length, 2,
      `${key} must exist once in English and once in Arabic`);
  }
});
