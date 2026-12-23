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
  assert.match(mpv, /opt\("osc", "no"\)/);
  assert.match(mpv, /pub fn mpv_dll_path\(\) -> Option<String>/);
  assert.match(mpv, /dll_candidates\(\)\.into_iter\(\)/);
  assert.match(mpv, /std::path::Path::new\(path\)\.is_file\(\)/);
  assert.match(mpv, /pub fn mpv_dll_path\(\) -> Option<String> \{\n    None\n\}/);
});

test("the bar can talk to the app, and the app can talk back", () => {
  // mpv hands script-message to the host as a client message; the event
  // thread the player already runs forwards it to the webview.
  assert.match(mpv, /const MPV_EVENT_CLIENT_MESSAGE: c_int = 16;/);
  assert.match(mpv, /struct MpvEventClientMessage/);
  assert.match(mpv, /event_id == MPV_EVENT_CLIENT_MESSAGE/);
  assert.match(mpv, /emit\("mivo:\/\/mpv-message", payload\)/);
  // The shutdown handling the player already had stays exactly as it was.
  assert.match(mpv, /if \(\*ev\)\.event_id == MPV_EVENT_SHUTDOWN \{\s*break;\s*\}/);
  // One command sends a line to the bar's script by name.
  assert.match(mpv, /pub fn mpv_send\(name: String, arg: String\)/);
  assert.match(mpv, /cs\("script-message-to"\)/);
  assert.match(mpv, /cs\("mivo_bar"\)/);
  assert.match(main, /invoke\("mpv_send", \{ name, arg: String\(arg \?\? ""\) \}\)/);
  // The webview listens and dispatches: quality switches source, next
  // episode runs the same action the button does.
  assert.match(main, /ev\.listen\("mivo:\/\/mpv-message"/);
  assert.match(main, /name === "mivo-quality"/);
  assert.match(main, /name === "mivo-next"/);
  assert.match(main, /barNextEpisode = \(\) => \{ if \(nav\.next\) onGo\(nav\.next\); \}/);
  // The quality list goes down with the play, because the bar cannot see it.
  assert.match(main, /nativeTellBar\("qualities", JSON\.stringify\(\{/);
  assert.match(main, /invoke\("mpv_stop"\)\.then\(go\)/);
});

test("a title resumes where it was left", () => {
  // mpv's own `start` option, set before the file loads.
  assert.match(mpv, /start: Option<f64>/);
  assert.match(mpv, /const MPV_FORMAT_DOUBLE: c_int = 5;/);
  assert.match(mpv, /let key = cs\("start"\);/);
  assert.match(mpv, /\(api\.set_property\)\(handle, key\.as_ptr\(\), MPV_FORMAT_DOUBLE,/);
  assert.match(main, /start: Number\(opts\?\.start\) \|\| 0,/);
});
