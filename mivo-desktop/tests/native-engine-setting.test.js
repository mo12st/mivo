// The native player is the default player, not an opt-in behind a flag.
//
// This file used to assert the opposite: nativeEngine defaulted off and the
// DLL had to be placed beside Mivo.exe by hand. That contract is gone on
// purpose. The installer carries libmpv-2.dll now, the flag turns on once
// for a profile that never chose, and a failed native start says why before
// it falls back - so the tests below guard the new contract instead.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (name) => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const main = read("src/main.js");
const i18n = read("src/i18n.js");
const mpv = read("src-tauri/src/mpv_window.rs");
const conf = JSON.parse(read("src-tauri/tauri.conf.json"));

const playerSection = main.slice(
  main.indexOf('} else if (sec === "player")'),
  main.indexOf('} else if (sec === "downloads")'),
);
const toggleHandler = main.slice(
  main.indexOf('"set-toggle": () => {'),
  main.indexOf('"theme-apply": () =>'),
);

test("the native engine is on by default and keeps the existing persistent toggle", () => {
  assert.match(main, /nativeEngine: true/);
  assert.match(main, /player: \["fullscreenOnPlay", "nativeEngine", "nativeHwdec"/);
  assert.match(playerSection, /sToggle\("nativeEngine", t\("nativeEngine"\)\)/);
  // The bar is forced on the native path, so its toggle is gone from
  // the UI: a switch that changes nothing is a dead control.
  assert.doesNotMatch(playerSection, /sToggle\("nativeControls"/);
  assert.match(toggleHandler, /settings\[k\] = !settings\[k\]/);
  assert.match(toggleHandler, /saveSettings\(\)/);
  assert.match(toggleHandler, /if \(k === "nativeEngine"\) render\(\)/);
  assert.match(main, /url, headers, nativeControls: false/);
  assert.match(main, /if \(settings\.nativeEngine && nativePlayAttempt\(url, opts, attachHtml5AfterNative\)\)/);
  // The fallback must not leave a black rectangle: if the HTML5 path cannot
  // play either, the error card says so.
  assert.match(main, /native-fallback-no-frame/);
  assert.match(main, /if \(!failOnce\("native-fallback"\)\) setState\("error"\)/);
  assert.match(main, /\} else attachHtml5\(\);/);
});

test("a profile that never chose the flag is turned on once, and an explicit off sticks", () => {
  // The whole settings object is written to disk, so every stored profile
  // carries the old default (false). Without this migration a changed
  // default would reach nobody who already has settings.
  assert.match(main, /nativeMigrated: false/);
  assert.match(main, /if \(!settings\.nativeMigrated\) \{ settings\.nativeEngine = true; settings\.nativeMigrated = true; \}/);
  // The marker is part of the persisted object, so the next launch leaves
  // whatever the toggle set alone.
  assert.match(main, /const settingsForDisk = \(\) => \{/);
});

test("a failed native start says what failed before it falls back", () => {
  // Silent fallback would leave him watching a different player with no
  // idea why. Both failure classes and mpv's own first line are named.
  assert.match(main, /function nativeFailureLine\(reason\)/);
  assert.match(main, /raw\.includes\("missing-dll"\)/);
  assert.match(main, /raw\.includes\("load-failed"\)/);
  assert.match(main, /toast\(nativeFailureLine\(reason\), "alert"\)/);
  assert.match(i18n, /nativeFailedMissing:/);
  assert.match(i18n, /nativeFailedLoad:/);
  assert.match(i18n, /nativeFailedOther:/);
  // Both languages, because he reads the Arabic one.
  assert.equal(i18n.match(/nativeFailedMissing:/g).length, 2);
  assert.equal(i18n.match(/nativeFailedOther:/g).length, 2);
});

test("the installer carries the DLL where the loader looks for it", () => {
  // bundle.resources -> the resource directory, which on Windows is the
  // install directory. The map form pins the name so it cannot land in a
  // subfolder the loader does not know about.
  assert.deepEqual(conf.bundle.resources, {
    "resources/libmpv-2.dll": "libmpv-2.dll",
    "resources/vulkan-1.dll": "vulkan-1.dll",
    "resources/VulkanRT-License.txt": "VulkanRT-License.txt",
    "resources/shaders/": "shaders/",
  });
  // libmpv-2.dll imports vulkan-1.dll directly, and a clean Windows has no
  // Vulkan loader: that missing import is why Windows refused the DLL on his
  // machine. The bundle carries it, with its licence.
  assert.match(read("scripts/fetch-libmpv.ps1"), /vulkan-1\.dll/);
  assert.match(read("scripts/fetch-libmpv.ps1"), /9498883131ff5cf0519700bdcda52713c917b2355cc277af8fade5fd2fe45969/);
  assert.match(read("scripts/check-libmpv-imports.py"), /SHIPPED = \{"vulkan-1\.dll"\}/);
  assert.match(mpv, /static RESOURCE_DIR: OnceLock<String> = OnceLock::new\(\)/);
  assert.match(mpv, /pub fn set_resource_dir\(dir: String\)/);
  assert.match(mpv, /dir\.join\("resources"\)\.join\("libmpv-2\.dll"\)/);
  assert.match(read("src-tauri/src/lib.rs"), /mpv_window::set_resource_dir\(dir\)/);
  // The exe directory stays first: a DLL placed by hand keeps working.
  const candidates = mpv.slice(
    mpv.indexOf("fn dll_candidates()"),
    mpv.indexOf("/// Mivo's own player bar"),
  );
  assert.ok(
    candidates.indexOf('dir.join("libmpv-2.dll")') < candidates.indexOf('dir.join("resources")'),
    "the exe directory must be tried before the nested resources folder",
  );
});

test("a DLL that is there but will not load is not reported as missing", () => {
  assert.match(mpv, /load-failed: \{path\} is there but Windows would not load it/);
  assert.match(mpv, /missing-dll: libmpv-2\.dll was not found/);
});

test("mpv reports its own clock back, so resume and watched marks survive", () => {
  assert.match(mpv, /const MPV_EVENT_PROPERTY_CHANGE: c_int = 22;/);
  assert.match(mpv, /struct MpvEventProperty/);
  assert.match(mpv, /observe_property: unsafe extern "C" fn\(Handle, u64, \*const c_char, c_int\) -> c_int/);
  for (const prop of ["time-pos", "duration", "pause", "eof-reached"]) {
    assert.ok(mpv.includes(`("${prop}", MPV_FORMAT`), `missing observation: ${prop}`);
  }
  assert.match(mpv, /emit\("mivo:\/\/mpv-state", state\.clone\(\)\)/);
  assert.match(mpv, /const MPV_EVENT_END_FILE: c_int = 7;/);
  assert.match(mpv, /mpv stopped on error/);
  // The webview side turns that clock into the same writes HTML5 makes.
  assert.match(main, /ev\.listen\("mivo:\/\/mpv-state"/);
  assert.match(main, /function nativeOnState\(state\)/);
  assert.match(main, /nativeSink = \(state\) => \{/);
  assert.match(main, /saveProgress\(item, ep, time, nativeDur\)/);
  assert.match(main, /noteEpPlayed\(item, ep, delta\)/);
  assert.match(main, /onPlaybackEnded\(item, opts\)/);
  assert.match(main, /nativeSink = null;/);
});

test("the native picture follows the player rectangle on resize and fullscreen", () => {
  assert.match(main, /function nativeSyncRect\(force = false\)/);
  // A window move changes no client rect, so it must force the sync:
  // the picture is a top-level owned window, not a child that follows.
  assert.match(main, /win\?\.onMoved\?\.\(\(\) => nativeSyncRect\(true\)\)/);
  assert.match(main, /win\?\.onResized\?\.\(\(\) => nativeSyncRect\(true\)\)/);
  // And the hosting itself: WS_POPUP owned, never WS_CHILD, which
  // WebView2 composites over (run 51631898844).
  assert.match(mpv, /0x8000_0000 \| 0x1000_0000 \| 0x0200_0000/);
  assert.doesNotMatch(mpv, /0x4000_0000 \| 0x1000_0000/);
  assert.match(mpv, /ClientToScreen/);
  assert.match(main, /invoke\("mpv_place", \{ x, y, w, h \}\)/);
  assert.match(main, /nativeRect = null;\n    nativeScale = null;\n    nativeScaleLogged = false;\n    nativeSession = \{/);
  assert.match(main, /function closePlayer\(keepFs = false, opts = \{\}\) \{\n  nativeSink = null;\n  nativeRect = null;/);
});

test("nativeSyncRect sends finite integers below the header, executed not grepped", () => {
  // nativeVideoRect returns {x,y,w,h}; reading .left/.top/.width/.height
  // off it sent NaN to mpv_place, Tauri serialised that as null, Rust
  // rejected it and the catch swallowed it, so every sync silently did
  // nothing while the text tests above stayed green. Run the real
  // functions against a stubbed player rect and read what invoke got.
  const slice = main.slice(
    main.indexOf("let nativeRect = null;"),
    main.indexOf("// What mpv is really drawing"),
  );
  const calls = [];
  const el = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 974, height: 778 }),
    querySelector: (sel) => sel === ".top"
      ? { getBoundingClientRect: () => ({ top: 0, bottom: 82 }) }
      : { getBoundingClientRect: () => ({ top: 700, bottom: 778 }) },
  };
  const $ = (sel) => (sel === "#player" ? el : null);
  const window = { __TAURI__: { core: { invoke: (cmd, args) => { calls.push([cmd, args]); return Promise.resolve(); } } } };
  const nativeSyncRect = new Function("$", "window", "currentPlayback",
    `${slice}\nreturn nativeSyncRect;`)($, window, { native: true });
  nativeSyncRect(true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "mpv_place");
  assert.deepEqual(calls[0][1], { x: 0, y: 82, w: 974, h: 618 }); // below header, above the control strip
  for (const value of Object.values(calls[0][1])) {
    assert.ok(Number.isInteger(value), `mpv_place argument is not a finite integer: ${value}`);
  }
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

test("the HTML5 proof pass cannot be silently re-migrated to native", () => {
  // Run 51615771358: the harness wrote nativeEngine=false without the
  // migration marker, boot turned it back on, and the HTML5 pass measured
  // mpv again - ready=0, no attach line, no explanation in the log.
  const harness = read("scripts/native-live-proof.mjs");
  assert.match(harness, /s\.nativeEngine = false;\n(?:.*\n)*?\s*s\.nativeMigrated = true;/);
  // The cdp audio gates write the same explicit off and had the same
  // missing marker; every harness that turns the engine off must say
  // the choice was made, or boot migration undoes it at reload.
  const cdp = read("scripts/cdp-probe.mjs");
  assert.match(cdp, /s\.nativeEngine = false;\n(?:.*\n)*?\s*s\.nativeMigrated = true;/);
  // And the audio cases must clear playback memory between cases:
  // it lives under mivo.* dot keys, not mivo-*, so clearing only the
  // dash family left the remembered source of the previous case alive
  // and the third case replayed hls-ar-two instead of its fixture.
  assert.match(cdp, /k\.startsWith\('mivo-'\) \|\| k\.startsWith\('mivo\.'\)/);
  assert.match(main, /"mivo\.workingSource\.v2"/);
  // And the app now names both doors when they are taken, so a silent
  // no-attach cannot hide again.
  assert.match(main, /native-play-issued host=/);
  assert.match(main, /player-attach fail reason=video-not-in-document/);
});

test("native sync sends finite numbers from the video rect shape", () => {
  // nativeVideoRect returns {x,y,w,h}; reading left/top/width/height
  // out of it would send NaN to mpv_place and every sync would vanish.
  const sync = main.slice(main.indexOf("function nativeSyncRect"),
    main.indexOf("function nativeOnState"));
  assert.match(sync, /Math\.round\(r\.x\)/);
  assert.match(sync, /Math\.round\(r\.y\)/);
  assert.match(sync, /Math\.round\(r\.w\)/);
  assert.match(sync, /Math\.round\(r\.h\)/);
  assert.doesNotMatch(sync, /r\.(left|top|width|height)/);
  assert.match(sync, /every\(Number\.isFinite\)/);
  assert.match(main, /classList\.add\("native-on"\)/);
});

test("native-on is removed on close and on every fallback, not only the play catch", () => {
  // The class hides the HTML control row. Removing it only where
  // mpv_play rejects leaves it on after a native film closes or mpv
  // stops mid-play, and the next HTML5 film has no control row.
  const removal = /classList\.remove\("native-on"\)/;
  const stop = main.slice(main.indexOf("function stopNativePlayback"),
    main.indexOf("function closePlayer"));
  assert.match(stop, removal, "stopNativePlayback must remove native-on");
  const close = main.slice(main.indexOf("function closePlayer"),
    main.indexOf("async function openPlayer"));
  assert.match(close, removal, "closePlayer must remove native-on explicitly");
  const fallback = main.slice(main.indexOf("const attachHtml5AfterNative"),
    main.indexOf("if (settings.nativeEngine && nativePlayAttempt"));
  assert.match(fallback, removal, "attachHtml5AfterNative must remove native-on");
  const sink = main.slice(main.indexOf("nativeSink = (state) => {"),
    main.indexOf("let lastPlayPos"));
  assert.equal((sink.match(/classList\.remove\("native-on"\)/g) || []).length, 2,
    "nativeSink error and eof branches must both remove native-on");
});

test("the app row drives mpv and stays clickable below the picture", () => {
  // His 1.8.189 verdict: picture works, nothing responds to a click.
  // The window must stop above the timeline, the row must not be
  // hidden, and its buttons must reach mpv, not the idle <video>.
  assert.match(main, /querySelector\("#p-tl"\)/);
  const css = read("src/styles.css");
  assert.doesNotMatch(css, /\.pl\.native-on \.ctl\{display:none\}/);
  assert.match(main, /if \(currentPlayback\?\.native\) \{ nativeCommand\("pause"\); return; \}/);
  assert.match(main, /nativeCommand\("seek", seekTarget\.toFixed\(3\)\)/);
  assert.match(main, /nativeCommand\("volume", vol\.value\)/);
  assert.match(main, /nativeCommand\("mute"\)/);
  assert.match(main, /nativeCommand\("speed", r\)/);
  assert.match(main, /invoke\("mpv_command", \{ name, arg: String\(arg \?\? ""\) \}\)/);
  // Panels hide the picture so their rows can be clicked.
  assert.match(main, /"#p-aspanel", "#p-qmenu", "#p-moremenu", "#p-smenu"/);
  // Rust allowlist, registered, with the non-Windows stub.
  assert.match(mpv, /pub fn mpv_command\(name: String, arg: String\)/);
  assert.match(mpv, /"pause" => vec!\["cycle", "pause"\]/);
  assert.match(mpv, /unknown native command/);
});

test("the OS click assertion lives in the mechanism pass, before the provider", () => {
  // Seq213: after the provider half the runner is always on the failure
  // screen (ctl=none, play rect 0,0,0,0), so a click assertion there can
  // never click anything. It belongs where the local fixture is known to
  // be playing and moving, with its control case, and the geometry pass
  // (paused by the bar-proof hook) must not carry it any more.
  const proof = read("scripts/native-live-proof.ps1");
  const mechanism = proof.indexOf("# ---- 2b. the mechanism pass");
  const click = proof.indexOf("# ---- 2c. the mechanism click pass");
  const failCard = proof.indexOf("# ---- 2d. the failure card");
  const provider = proof.indexOf("# ---- 3. the native pass, real provider");
  const geometry = proof.indexOf("# ---- 3b. where the picture is");
  const mechHtml = proof.indexOf('"mechanism-html5"');
  assert.ok(mechanism > 0 && click > mechanism,
    "click pass must sit in the mechanism section");
  assert.ok(click < provider,
    "click assertion must run before the provider half");
  assert.ok(failCard > click && failCard < provider,
    "failure-card pass follows the click pass, still before the provider");
  const clickBlock = proof.slice(click, failCard);
  // Local fixture, motion proven before any click is trusted.
  assert.match(clickBlock, /--proof-stream=\$proofStream/);
  assert.ok(clickBlock.indexOf("Grab-NativePicture") <
    clickBlock.indexOf("click-control: OS click"),
    "motion is proven before the control click");
  assert.match(clickBlock, /mechanism-click: the local fixture is not moving/);
  // Control case first, then the play click, both real OS clicks.
  assert.ok(clickBlock.indexOf("click-control: OS click outside picture") <
    clickBlock.indexOf("click: OS click on play"),
    "control case runs before the play click");
  assert.match(clickBlock, /mouse_event\(0x0002/);
  assert.match(clickBlock, /click: the clock kept moving after an OS click on play/);
  assert.match(clickBlock, /native-pause state=paused/);
  // Seq222: the row had faded out (ctl=block, opacity=0,
  // .pl.idle.on .ctl{opacity:0;pointer-events:none}) and the OS click
  // landed on a row not accepting pointers. The gate must move the
  // real cursor, wait for opacity/pointer-events accepting, and only
  // then click; the control case is unproven until play pauses.
  assert.match(clickBlock, /function Move-RealCursor/);
  assert.match(clickBlock, /mouse_event\(0x0001/);
  assert.match(clickBlock, /click-wake: ctl=/);
  assert.match(clickBlock, /\[double\]\$wakeGeo\.ctlOpacity -ge 0\.99/);
  assert.match(clickBlock, /\$wakeGeo\.ctlPointerEvents -ne "none"/);
  assert.ok(clickBlock.indexOf("click-wake: ctl=") <
    clickBlock.indexOf("click: OS click on play"),
    "the row is woken and proven accepting before the play click");
  assert.match(clickBlock, /unproven until the play click pauses/);
  assert.match(clickBlock, /the control row never became visible and pointer-accepting/);
  const geoScript = read("scripts/native-geometry.mjs");
  assert.match(geoScript, /ctlOpacity:/);
  assert.match(geoScript, /ctlPointerEvents:/);
  assert.match(geoScript, /playerClass:/);
  // A failure screen here is named as one, not as a hidden control row.
  assert.match(clickBlock, /mechanism-click: the fixture landed on the failure screen/);
  // The geometry pass keeps measuring; it no longer asserts clicks.
  const geometryBlock = proof.slice(geometry, mechHtml);
  assert.doesNotMatch(geometryBlock, /click-control: OS click/);
  assert.doesNotMatch(geometryBlock, /click: OS click on play/);
});

test("first native frame reveals the player, so the row is not warming-hidden", () => {
  // Seq222 classes: "pl show warming ... native-on on note-on idle".
  // reveal() only ran on HTML5 canplay/playing, so a native film kept
  // .warming and .pl.warming .ctl{opacity:0;pointer-events:none} hid
  // the app row under a moving picture - waking idle alone could
  // never make it accept a click.
  const sink = main.slice(main.indexOf("nativeSink = (state) => {"),
    main.indexOf("let lastPlayPos"));
  assert.match(sink, /if \(!revealed && !state\?\.error && \(Number\(state\?\.time\) \|\| 0\) > 0\)\s*setState\("ready"\);/);
  const reveal = main.slice(main.indexOf("const reveal = () => {"),
    main.indexOf("let noteTimer"));
  assert.match(reveal, /el\.classList\.remove\("warming"\)/);
  assert.match(reveal, /el\.classList\.remove\("note-on"\)/);
});
