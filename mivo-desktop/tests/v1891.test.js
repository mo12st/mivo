// v1.8.107 — CC0 UI sound pack (40 tracks), PS5-style processing,
// synthesized cues removed.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");

test("the version is one number in package.json, tauri.conf.json and Cargo.toml", () => {
  // Pinning the literal here meant every version bump turned the prebuild
  // gate red and blocked the release (1.8.145 and 1.8.146 both died on
  // this). The invariant is that the three files agree, not that they say
  // any particular number.
  const fs = require("node:fs"), path = require("node:path");
  const at = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
  const pkg = JSON.parse(at("package.json")).version;
  const conf = JSON.parse(at("src-tauri/tauri.conf.json")).version;
  const cargo = /\[package\][\s\S]*?\nversion = "([^"]+)"/.exec(at("src-tauri/Cargo.toml"))[1];
  assert.match(pkg, /^\d+\.\d+\.\d+$/);
  assert.equal(conf, pkg);
  assert.equal(cargo, pkg);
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
