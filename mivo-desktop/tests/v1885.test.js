// v1.8.87: fixes from Mostafa's 2026-12-18 playback log.
// ttff total=37543ms, first fragment 1778KB at a pinned 1080p on a
// 346kbps-measured line, rebuffer count=4 totalMs=22771, and aged
// prep drains starting provider hunts during playback. These tests
// EXECUTE the policy functions with the log's own numbers.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");

// The four renditions from his log (levelBr 1319kbps at 1080p).
const LEVELS = [
  { height: 360, bitrate: 264000 },
  { height: 480, bitrate: 550000 },
  { height: 720, bitrate: 900000 },
  { height: 1080, bitrate: 1319000 },
];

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

test("seed never exceeds the measurement (346kbps log line)", () => {
  // weak-only pool call site: divisor 2.5, floor 600kbps
  assert.equal(O.startSeedBps(346000, { divisor: 2.5, minBps: 600000 }), 346000);
  assert.equal(O.startSeedBps(519000), 519000);
  // a healthy measurement still seeds with headroom, not at the floor
  assert.equal(O.startSeedBps(1909000), 1272667);
  assert.equal(O.startSeedBps(3000000), 2000000);
});

test("pinned 1080p starts on what the seed pays for, pin is ceiling", () => {
  const seed = O.startSeedBps(346000, { divisor: 2.5, minBps: 600000 });
  const plan = O.pinnedStartLevel(LEVELS, 1080, seed);
  assert.equal(plan.pinned, 3, "1080p remains the ceiling");
  assert.equal(plan.start, 0, "346kbps seed starts at 360p, not 1080p");
  // a fast line starts at the pin itself
  assert.equal(O.pinnedStartLevel(LEVELS, 1080, 4000000).start, 3);
  // a 720p pin never starts above 720p even on a fast line
  const p720 = O.pinnedStartLevel(LEVELS, 720, 4000000);
  assert.equal(p720.pinned, 2);
  assert.equal(p720.start, 2);
  // no seed measurement: lowest under the ceiling, never the top
  assert.equal(O.pinnedStartLevel(LEVELS, 1080, 0).start, 0);
  assert.deepEqual(O.pinnedStartLevel([], 1080, 1000000),
    { pinned: -1, start: -1 });
});

test("aged prep never hunts against live playback or a running hunt", () => {
  const base = { maxWaitMs: 4000, queuedAgeMs: 30000 };
  // his log: aged, no cushion, playing -> held, current stream wins
  assert.equal(O.prepDrainDecision(
    { ...base, inflight: 0, cushion: false, playing: true }),
    "blocked-cushion");
  // aged and nothing playing (browsing / paused / fail shell) -> drains
  assert.equal(O.prepDrainDecision(
    { ...base, inflight: 0, cushion: false, playing: false }), "aged");
  // v1.8.132: aged + not playing drains behind a stale tail
  // (prepHitRate 0); aged + playing still never competes
  assert.equal(O.prepDrainDecision(
    { ...base, inflight: 1, cushion: true, playing: false }), "aged");
  assert.equal(O.prepDrainDecision(
    { ...base, inflight: 1, cushion: true, playing: true,
      msSinceRebuffer: 1000 }), "blocked-inflight");
  // real cushion drains normally, young or aged
  assert.equal(O.prepDrainDecision(
    { maxWaitMs: 4000, queuedAgeMs: 100, inflight: 0,
      cushion: true, playing: true }), "drain");
  assert.equal(O.prepDrainDecision(
    { ...base, inflight: 0, cushion: true, playing: true }), "aged");
  // young, no cushion, playing -> held
  assert.equal(O.prepDrainDecision(
    { maxWaitMs: 4000, queuedAgeMs: 100, inflight: 0,
      cushion: false, playing: true }), "blocked-cushion");
});

test("main wires the ceiling and the drain decision", () => {
  assert.ok(main.includes("ORCH.pinnedStartLevel(levels, want, startSeed)"));
  assert.ok(main.includes("hls.autoLevelCapping = best"));
  assert.ok(main.includes("hls.autoLevelCapping = -1"),
    "choosing Auto must lift the pinned ceiling");
  assert.ok(main.includes("ORCH.prepDrainDecision({"));
  assert.ok(main.includes("playing: playbackActuallyPlaying()"));
  assert.ok(main.includes("prep-drain-blocked reason=cushion"));
});
