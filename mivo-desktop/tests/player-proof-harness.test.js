const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const os = require("node:os");
const { pathToFileURL } = require("node:url");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const rust = read("src-tauri/src/mpv_window.rs");
const ps1 = read("scripts/native-live-proof.ps1");
const geometry = read("scripts/native-geometry.mjs");

// The harness verdict arithmetic lives in a module the runner executes
// through its CLI, so these tests exercise the shipped logic itself,
// not a copy of it.
const assertions = () => import(pathToFileURL(
  path.join(root, "scripts", "native-proof-assertions.mjs")).href);

// A 960x640 window at client origin 100,50, dpr 1: header to y=80,
// picture 0,80..960,540, timeline top 540, buttons below it.
const baseInput = () => ({
  container: { left: 100, top: 130, right: 1060, bottom: 590 },
  picture: { x: 0, y: 80, w: 960, h: 460 },
  timeline: { x: 16, y: 540, w: 928, h: 20 },
  play: { x: 16, y: 580, w: 40, h: 40 },
  audiosubs: { x: 850, y: 580, w: 40, h: 40 },
  origin: { x: 100, y: 50 },
  dpr: 1,
  tolerance: 2,
});

test("geometry verdict passes when container is the picture rect", async () => {
  const { geometryVerdict } = await assertions();
  const verdict = geometryVerdict(baseInput());
  assert.equal(verdict.ok, true, verdict.failures.join("; "));
  assert.deepEqual(verdict.detail.deltas,
    { left: 0, top: 0, right: 0, bottom: 0 });
  assert.equal(verdict.detail.bottomOverTimelinePx, 0);
});

test("geometry verdict names a container drifting off the picture", async () => {
  const { geometryVerdict } = await assertions();
  const input = baseInput();
  input.container = { ...input.container, left: 112, bottom: 602 };
  const verdict = geometryVerdict(input);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.failures.some((f) => /container left=112px/.test(f)
    && /delta 12px > 2px/.test(f)), verdict.failures.join("; "));
  assert.ok(verdict.failures.some((f) => /crosses timeline top/.test(f)),
    verdict.failures.join("; "));
});

test("geometry verdict tolerates DPR rounding but not a covered button", async () => {
  const { geometryVerdict } = await assertions();
  const input = baseInput();
  input.dpr = 1.5;
  input.container = { left: 101, top: 171, right: 1539, bottom: 859 };
  // picture screen rect: 100,170 .. 1540,860; timeline top 860.
  assert.equal(geometryVerdict(input).ok, true);
  // The 1.8.189 shape: container runs to the window bottom, over the
  // control row, so both button centres are inside it.
  input.dpr = 1;
  input.container = { left: 100, top: 130, right: 1060, bottom: 690 };
  const verdict = geometryVerdict(input);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.failures.some((f) => /play button centre .* inside the container/.test(f)));
  assert.ok(verdict.failures.some((f) => /audiosubs button centre .* inside the container/.test(f)));
});

test("geometry verdict fails closed on missing rects", async () => {
  const { geometryVerdict } = await assertions();
  assert.equal(geometryVerdict({}).ok, false);
  const input = baseInput();
  input.picture = null;
  assert.equal(geometryVerdict(input).ok, false);
  const noTimeline = baseInput();
  noTimeline.timeline = null;
  const verdict = geometryVerdict(noTimeline);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.failures.some((f) => /timeline rect missing/.test(f)));
});

test("pid verdict accepts the app and its WebView2 descendants only", async () => {
  const { pidVerdict } = await assertions();
  assert.equal(pidVerdict({ pid: 42, appPid: 42, chain: [] }).ok, true);
  // Renderer -> browser -> app: the panel point's real shape.
  const descendant = pidVerdict({ pid: 99, appPid: 42, chain: [77, 42, 4] });
  assert.equal(descendant.ok, true);
  assert.equal(descendant.detail.relation, "descendant");
  const foreign = pidVerdict({ pid: 99, appPid: 42, chain: [77, 4] });
  assert.equal(foreign.ok, false);
  assert.match(foreign.failures[0], /neither the app pid=42 nor its descendant/);
  assert.equal(pidVerdict({ pid: 0, appPid: 42, chain: [] }).ok, false);
});

test("emit log parser reads the throttled counter, not line counts", async () => {
  const { parseEmitLog } = await assertions();
  const log = [
    "[1 pid=1 mpv-pointer] emit kind=move count=1 kindCount=1 xFrac=0.500 yFrac=0.500",
    "[2 pid=1 mpv-pointer] emit kind=down count=57 kindCount=1 xFrac=0.500 yFrac=0.500",
    "[3 pid=1 mpv-pointer] emit kind=up count=58 kindCount=1 xFrac=0.500 yFrac=0.500",
    "[4 pid=1 mpv-pointer] emit kind=move count=100 kindCount=97 xFrac=0.100 yFrac=0.200",
    "[5 pid=1 native-pause] state=paused at=3.0 source=picture-click",
  ].join("\n");
  assert.deepEqual(parseEmitLog(log),
    { total: 100, move: 97, down: 1, up: 1, rightdown: 0, wheel: 0 });
  assert.deepEqual(parseEmitLog(""),
    { total: 0, move: 0, down: 0, up: 0, rightdown: 0, wheel: 0 });
});

test("assertions CLI is the harness entry point and exits on verdict", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mivo-proof-"));
  const payload = path.join(dir, "geometry.json");
  fs.writeFileSync(payload, JSON.stringify(baseInput()));
  const cli = path.join(root, "scripts", "native-proof-assertions.mjs");
  const okOut = execFileSync(process.execPath, [cli, "geometry", payload],
    { encoding: "utf8" });
  assert.match(okOut, /geometry-assert ok=true/);
  const bad = baseInput();
  bad.container.bottom += 40;
  fs.writeFileSync(payload, JSON.stringify(bad));
  assert.throws(
    () => execFileSync(process.execPath, [cli, "geometry", payload],
      { encoding: "utf8" }),
    (e) => e.status === 1 && /geometry-assert ok=false/.test(e.stdout));
  const logFile = path.join(dir, "crash.log");
  fs.writeFileSync(logFile,
    "[1 mpv-pointer] emit kind=up count=3 kindCount=1 xFrac=0.5 yFrac=0.5\n");
  const emitOut = execFileSync(process.execPath, [cli, "emit", logFile],
    { encoding: "utf8" });
  assert.deepEqual(JSON.parse(emitOut),
    { total: 3, move: 0, down: 0, up: 1, rightdown: 0, wheel: 0 });
});

// Extract a top-level helper from main.js and run it: the attribution
// rules are behaviour, and a regex over them would pass broken code.
function extractHelper(name, params = [], args = []) {
  const start = main.indexOf(`const ${name} =`);
  assert.ok(start >= 0, `${name} exists in main.js`);
  // Block-bodied helpers close with "};" at column zero; the one
  // parenthesised expression (pauseSourceFor) closes with ");".
  const blockEnd = main.indexOf("\n};", start);
  const exprEnd = main.indexOf('");', start);
  const end = name === "pauseSourceFor" ? exprEnd + 3 : blockEnd + 3;
  assert.ok(end > start + 3, `${name} body found`);
  const src = main.slice(start, end);
  return new Function(...params, `${src}\nreturn ${name};`)(...args);
}

test("pause source attributes a fresh intent and nothing stale", () => {
  const pauseSourceFor = extractHelper("pauseSourceFor");
  assert.equal(pauseSourceFor({ source: "play-button", at: 1000 }, 1500),
    "play-button");
  assert.equal(pauseSourceFor({ source: "picture-click", at: 1000 }, 6000),
    "picture-click");
  assert.equal(pauseSourceFor({ source: "picture-click", at: 1000 }, 6001),
    "external", "a stale intent is not attributed");
  assert.equal(pauseSourceFor({ source: "unknown", at: 1000 }, 1000),
    "external");
  assert.equal(pauseSourceFor(null, 1000), "external");
  assert.equal(pauseSourceFor({ source: "keyboard", at: 2000 }, 1000),
    "external", "an intent from the future is not attributed");
});

test("panel toggle diag and pointer-received throttle behave", () => {
  const lines = [];
  const diagPanelToggle = extractHelper("diagPanelToggle", ["phaseLog"],
    [(line) => lines.push(line)]);
  diagPanelToggle("aspanel", true);
  diagPanelToggle("aspanel", false);
  assert.deepEqual(lines, [
    "diag-panel-toggle panel=aspanel open=true",
    "diag-panel-toggle panel=aspanel open=false",
  ]);
  const shouldLog = extractHelper("shouldLogPointerReceived");
  assert.equal(shouldLog("down", 1, 0, 0), true);
  assert.equal(shouldLog("up", 5, 0, 0), true);
  assert.equal(shouldLog("move", 1, 5000, 0), true);
  assert.equal(shouldLog("move", 2, 6000, 5000), false,
    "moves log at most once per two seconds");
  assert.equal(shouldLog("move", 3, 7000, 5000), true);
  assert.equal(shouldLog("wheel", 1, 0, 0), true);
  assert.equal(shouldLog("wheel", 2, 0, 0), false);
  assert.equal(shouldLog("wheel", 21, 0, 0), true);
  assert.equal(shouldLog("dblclick", 1, 0, 0), false);
});

test("pause intents are wired from every toggle source", () => {
  assert.match(main, /playBtn\.onclick = \(\) => togglePlay\("play-button"\)/);
  assert.match(main, /setTimeout\(\(\) => togglePlay\("picture-click"\), 360\)/);
  assert.match(main, /setTimeout\(\(\) => togglePlay\("video-click"\), 360\)/);
  assert.match(main, /togglePlay\("keyboard"\)/);
  assert.match(main, /edge\(0, \(\) => togglePlay\("gamepad"\)\)/);
  assert.match(main, /diag-native-pause-intent source=\$\{source\}/);
  // The state line reaches crash.log (phaseLog) with its source.
  assert.match(main,
    /phaseLog\(`native-pause state=\$\{state\.paused \? "paused" : "playing"\} at=[^`]*source=\$\{pauseSourceFor\(nativePauseIntent, Date\.now\(\)\)\}`\)/);
  assert.match(main, /diagPanelToggle\("aspanel", !asPanel\.hidden\)/);
  assert.match(main, /diagPanelToggle\("qmenu", !qMenu\.hidden\)/);
  assert.match(main, /diagPanelToggle\("smenu", !sMenu\.hidden\)/);
  assert.match(main, /diagPanelToggle\("moremenu", !moreMenu\.hidden\)/);
  assert.match(main, /diag-native-pointer received kind=\$\{p\.kind\} count=\$\{count\}/);
});

test("rust emit counter is diagnostic, throttled, and summarised", () => {
  assert.match(rust, /static POINTER_EMITS: \[std::sync::atomic::AtomicU64; 5\]/);
  assert.match(rust, /emit kind=\{kind\} count=\{total\} kindCount=\{kind_count\}/);
  assert.match(rust,
    /if kind == "down" \|\| kind == "up" \|\| total == 1 \|\| total % 100 == 0/,
    "clicks log each time, moves/wheel on a hundredth throttle");
  assert.match(rust, /emit-summary total=\{\} move=\{\} down=\{\} up=\{\}/);
  assert.match(rust, /reset_pointer_emits\(\);[\s\S]{0,120}HOOK_FAILED\.store\(false/,
    "counters reset per play");
  // The hook proc itself still never logs: counting happens in
  // deliver_pointer on the emitter thread, and the proc's
  // cheap filter order is unchanged.
  const proc = rust.slice(rust.indexOf("unsafe fn mouse_hook_proc_slot"),
    rust.indexOf('unsafe extern "system" fn mouse_hook_proc_0'));
  assert.ok(!/log_line/.test(proc), "hook proc never logs");
  assert.ok(proc.indexOf("wrapping_sub((last - 1) as u32) < 50")
    < proc.indexOf("queue_pointer(kind"), "move throttle before queue send");
});

test("harness asserts inside and outside the picture rect", () => {
  // Outside: no forwarded down/up, no pause change.
  assert.match(ps1, /a click outside the picture rect was forwarded as a picture click/);
  assert.match(ps1, /a click outside the picture changed the pause state/);
  // Play button (below the picture): pause attributed to the button,
  // and the hook must not also forward it.
  assert.match(ps1, /source=play-button' line, so the pause cannot be attributed/);
  assert.match(ps1, /the play-button click was also forwarded by the picture hook/);
  // Inside: emit down/up rise and the pause names picture-click.
  assert.match(ps1, /the hook emitted no down\/up for a click inside the picture rect/);
  assert.match(ps1, /source=picture-click' line, so the pause cannot be attributed/);
  assert.match(ps1, /no forwarded move reached the page during the picture sweep/);
});

test("harness verdicts, panel pid, and panel-toggle diag are asserted", () => {
  for (const verdict of ["geometry-rects-initial", "click-outside-picture",
    "click-wake", "click-play-button", "click-resume", "click-picture",
    "click-picture-resume", "hover", "dblclick-fullscreen", "panel",
    "geometry-move-resize"]) {
    assert.match(ps1, new RegExp(`Verdict "${verdict}"`),
      `verdict ${verdict} is emitted`);
  }
  assert.match(ps1, /Assert-PointPid "panel" \$panelPid/);
  assert.match(ps1, /Get-CimInstance Win32_Process/,
    "the parent chain is walked, not assumed");
  assert.match(ps1, /diag-panel-toggle panel=aspanel open=true' line/);
  assert.match(ps1, /diag-panel-toggle panel=aspanel open=false' line/);
  assert.match(ps1, /diag-native-fullscreen on=true' line/);
  assert.match(ps1, /diag-native-fullscreen on=false' line/);
  assert.match(ps1, /stage verdicts:/, "verdicts are summarised at the end");
});

test("harness judges rects after move, resize, and restore", () => {
  assert.match(ps1, /Assert-GeometryRects "initial"/);
  assert.match(ps1, /Assert-GeometryRects "after-move"/);
  assert.match(ps1, /Assert-GeometryRects "after-resize"/);
  assert.match(ps1, /Assert-GeometryRects "after-restore"/);
  assert.match(ps1, /Assert-GeometryRects "pre-panel"/);
  assert.match(ps1, /SetWindowPos\(\$geo\.MainWindowHandle/,
    "the app window is really moved/resized, not simulated");
  assert.match(geometry, /picture: \(\(\) => \{/,
    "geometry snapshot carries the picture rect");
  assert.match(geometry, /timeline: \(\(\) => \{/);
  assert.match(ps1, /native-proof-assertions\.mjs geometry \$payloadFile/,
    "the tested arithmetic judges the measured rects");
});

test("container follows its owner from the event thread", () => {
  assert.match(rust, /fn follow_owner\(container: Hwnd, owner: Hwnd/);
  assert.match(rust, /follow_owner\(follow_container, follow_owner_hwnd\);/);
  assert.match(rust, /pub fn follow_owner_now\(\)/);
  assert.match(ps1, /geometry-drag step=/,
    "mid-drag container delta is sampled, not only the settled rect");
  assert.match(rust, /set_placed_rect\(x, y, w, h\)/);
  assert.match(rust, /container-follow x=/);
  assert.match(rust, /IsIconic\(owner\)/,
    "minimised owner does not re-place into the void");
});

test("each pass snapshots its own crash.log after stopping", () => {
  const geoStop = ps1.indexOf('Stop-App $geo "geometry"');
  const geoCopy = ps1.indexOf('"crash.log.geometry"');
  assert.ok(geoStop >= 0 && geoCopy > geoStop,
    "geometry log is copied after the stop, tail included");
  const failStop = ps1.indexOf('Stop-App $failApp "failure-card"');
  const failCopy = ps1.indexOf('"crash.log.failure-card"');
  assert.ok(failStop >= 0 && failCopy > failStop,
    "failure-card log is copied after the stop");
  assert.match(ps1, /"geometry-pass\.json"/,
    "geometry.json is snapshotted before the next pass overwrites it");
  assert.match(ps1, /"failure-card-geometry\.json"/);
});
