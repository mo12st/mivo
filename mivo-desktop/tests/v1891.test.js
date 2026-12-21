// v1.8.107 — CC0 UI sound pack (40 tracks), PS5-style processing,
// synthesized cues removed.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");

test("version is 1.8.143 everywhere", () => {
  assert.strictEqual(JSON.parse(read("package.json")).version, "1.8.143");
  assert.ok(read("src-tauri/Cargo.toml").includes('version = "1.8.143"'));
  assert.strictEqual(
    JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.143");
});

test("40 CC0 tracks embedded, rich event map with variants", () => {
  const src = read("src/ui-sounds.js");
  const tracks = [...src.matchAll(/^    (ui_[a-z_0-9]+):$/gm)].map((m) => m[1]);
  assert.strictEqual(tracks.length, 40);
  for (const ev of ["move", "select", "click", "tap", "tick", "toggle",
    "toggleOff", "open", "close", "back", "confirm", "play", "success",
    "place", "ping", "downloadDone", "warning", "error"])
    assert.ok(src.includes(ev + ":"), ev);
  assert.ok(src.includes("decodeAudioData"));
  assert.ok(src.includes("createStereoPanner"));
  assert.ok(!src.includes("createOscillator"), "no synthesis");
});

test("main delegates to pack, no synthesized UI cues", () => {
  const main = read("src/main.js");
  assert.ok(main.includes("window.MIVO_UI_SOUNDS?.play(kind)"));
  assert.ok(!main.includes("UI_CUES"));
  // v1.8.137: 328K pack loads lazily on first cue, not at boot.
  assert.ok(main.includes('sc.src = "ui-sounds.js"'));
  assert.ok(!read("src/index.html").includes('<script src="ui-sounds.js">'));
  assert.ok(read("src/ui-sounds-LICENSE.txt").includes("CC0"));
});

test("smooth animations + staged welcome", () => {
  const css = read("src/styles.css");
  const main = read("src/main.js");
  for (const needle of [".car{scroll-behavior:smooth}",
    "@keyframes toast-in", "@keyframes gem-in",
    "prefers-reduced-motion:reduce", ".welcome-gem"])
    assert.ok(css.includes(needle), needle);
  assert.ok(main.includes('class="welcome-gem wst"'));
  assert.ok(main.includes('uiCue("confirm")'));
  assert.ok(main.includes('data-a="welcome-guest"'));
});
