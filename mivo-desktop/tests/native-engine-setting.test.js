const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (name) => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const main = read("src/main.js");
const mpv = read("src-tauri/src/mpv_window.rs");

const playerSection = main.slice(
  main.indexOf('} else if (sec === "player")'),
  main.indexOf('} else if (sec === "downloads")'),
);
const toggleHandler = main.slice(
  main.indexOf('"set-toggle": () => {'),
  main.indexOf('"theme-apply": () =>'),
);

test("native engine setting defaults off and uses the existing persistent toggle", () => {
  assert.match(main, /nativeEngine: false/);
  assert.match(main, /nativeControls: true/);
  assert.match(main, /player: \["fullscreenOnPlay", "nativeEngine", "nativeControls"/);
  assert.match(playerSection, /sToggle\("nativeEngine", t\("nativeEngine"\)\)/);
  assert.match(playerSection, /settings\.nativeEngine[\s\S]*sToggle\("nativeControls"/);
  assert.match(toggleHandler, /settings\[k\] = !settings\[k\]/);
  assert.match(toggleHandler, /saveSettings\(\)/);
  assert.match(toggleHandler, /if \(k === "nativeEngine" \|\| k === "nativeControls"\) render\(\)/);
  assert.match(main, /url, headers, nativeControls: !!settings\.nativeControls/);
  assert.match(main, /if \(settings\.nativeEngine && nativePlayAttempt\(url, opts, attachHtml5\)\)/);
  assert.match(main, /\} else attachHtml5\(\);/);
});

test("enabled native setting reports whether libmpv was found in the loader search paths", () => {
  assert.match(main, /if \(settings\.nativeEngine && platform === "windows"\)/);
  assert.match(main, /await invoke\("mpv_dll_path"\)/);
  assert.match(playerSection, /nativeEngineMissing/);
  assert.match(playerSection, /nativeEngineFound/);
  assert.match(mpv, /pub fn mpv_play\([\s\S]*native_controls: bool/);
  assert.match(mpv, /opt\("input-vo-keyboard", if native_controls \{ "yes" \} else \{ "no" \}\)/);
  assert.match(mpv, /opt\("input-default-bindings", if native_controls \{ "yes" \} else \{ "no" \}\)/);
  assert.match(mpv, /opt\("input-cursor", if native_controls \{ "yes" \} else \{ "no" \}\)/);
  assert.match(mpv, /opt\("osc", if native_controls \{ "yes" \} else \{ "no" \}\)/);
  assert.match(mpv, /pub fn mpv_dll_path\(\) -> Option<String>/);
  assert.match(mpv, /dll_candidates\(\)\.into_iter\(\)/);
  assert.match(mpv, /std::path::Path::new\(path\)\.is_file\(\)/);
  assert.match(mpv, /pub fn mpv_dll_path\(\) -> Option<String> \{\n    None\n\}/);
});
