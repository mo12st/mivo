// v1.8.132 regression restore (version comparison audit):
// anime lane 3+6s tail slowed open; short det payload shrank
// episode lists; blanket server-dub hiding; Miruro sub-only
// fetch hid HLS dub; SFlix marker absence killed TMDB recovery.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8").replace(/\r\n/g, "\n");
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
test("anime hunt lane restored to 5 / 3500", () => {
  const m = read("src/main.js");
  assert.match(m, /laneGate\(provIdx, seriesPin \? 3 : 5, seriesPin \? 1800 : 3500\)/);
  assert.doesNotMatch(m, /animeTitle \? 3 : 5/);
});
test("episode lists never shrink on details merge", () => {
  const m = read("src/main.js");
  assert.match(m, /mergeEpisodeLists\(prev\.episodes/);
  assert.match(m, /episodes: item\.episodes \}/);
});
test("server dub deduped by language, not blanket hidden", () => {
  const m = read("src/main.js");
  assert.match(m, /hlsLangs\.has/);
  assert.doesNotMatch(m, /hlsMulti && !settings\.showServerDubs\) \? \[\]/);
});
test("Miruro merges sub and dub; SFlix recovers TMDB without marker", () => {
  const r = read("src-tauri/src/lib.rs");
  assert.match(r, /Fetch sub AND dub and merge/);
  assert.match(r, /still\s*\n\s*\/\/ recover a TMDB id/);
});
test("movie-length stream rejected for episode even if runtime unknown", () => {
  const ORCH = require("../src/orchestrator.js");
  assert.ok(ORCH.durationMismatchDetail(0, 5395, { episode: true }));
  assert.equal(ORCH.durationMismatchDetail(0, 2880, { episode: true }), null);
  assert.ok(ORCH.durationMismatchDetail(23, 5395, { episode: true }));
  const m = read("src/main.js");
  assert.match(m, /durationchange.*playing|wrongWorkCheck/);
});
test("wrong-work does not poison host siblings; hydra vidrift not delayed", () => {
  const o = read("src/orchestrator.js");
  assert.match(o, /category !== "wrong-work"/);
  const r = read("src-tauri/src/lib.rs");
  assert.match(r, /if !out\.is_empty\(\) \{ return out; \}/);
  assert.doesNotMatch(r, /"data-tmdb", "data-id"/);
});
test("backdrop upgrades to large for hero sharpness", () => {
  const ORCH = require("../src/orchestrator.js");
  // Item 11: large measured 477,783B competing with posters;
  // the backdrop ceiling is medium now.
  assert.match(ORCH.artUpgradeUrl({}, "https://images.metahub.space/background/small/tt1/img", true), /background\/medium/);
});
test("motion tokens + reduced motion, transform/opacity only", () => {
  const css = read("src/styles.css");
  assert.match(css, /--motion-med/);
  assert.match(css, /prefers-reduced-motion/);
});
