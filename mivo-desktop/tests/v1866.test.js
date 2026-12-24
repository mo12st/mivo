// The rendition auto mode starts on (v1.8.66).
//
// His screenshot: Chainsaw Man playing at 1080p on a machine whose log had
// measured 519kbps, and "بيتاخر". A 1080p segment at that bitrate is about
// 6.7Mbps, so the first fragment could not be carried. Auto used to hand
// the level choice to hls.js alone; it now starts on the highest rendition
// the seed can pay for, and on the lowest when it can pay for none.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "..", "src/main.js"), "utf8")
  .replace(/\r\n/g, "\n");

// a plausible 1080p ladder: 360p / 480p / 720p / 1080p
const LEVELS = [
  { height: 360, bitrate: 400000 },
  { height: 480, bitrate: 900000 },
  { height: 720, bitrate: 2500000 },
  { height: 1080, bitrate: 6700000 },
];

test("a slow seed starts on the lowest rendition, never the top", () => {
  // 250kbps is what startBudgetEstimate yields from a 519kbps measurement
  assert.equal(ORCH.startLevelPick(LEVELS, 250000), 0);
  assert.equal(ORCH.startLevelPick(LEVELS, 400000), 0);
});

test("a seed that affords only a mid rendition starts there", () => {
  // 3Mbps * 0.8 = 2.4M: the 720p rung (2.5M) is out, the 480p one is in
  assert.equal(ORCH.startLevelPick(LEVELS, 3000000), 1);
  // 4Mbps * 0.8 = 3.2M clears the 720p rung (2.5M)
  assert.equal(ORCH.startLevelPick(LEVELS, 4000000), 2);
  // 3.1Mbps * 0.8 = 2.48M just misses 720p, so it stays on 480p
  assert.equal(ORCH.startLevelPick(LEVELS, 3100000), 1);
  // 5Mbps * 0.8 = 4M -> 720p
  assert.equal(ORCH.startLevelPick(LEVELS, 5000000), 2);
});

test("a fast seed is not made worse", () => {
  assert.equal(ORCH.startLevelPick(LEVELS, 9000000), 3);
  assert.equal(ORCH.startLevelPick(LEVELS, 50000000), 3);
});

test("no levels means no pick", () => {
  assert.equal(ORCH.startLevelPick([], 5000000), -1);
  assert.equal(ORCH.startLevelPick(null, 5000000), -1);
});

test("levels without bitrates fall back to the lowest", () => {
  assert.equal(ORCH.startLevelPick([{ height: 360 }, { height: 1080 }], 5000000), 0);
});

test("the player asks for that decision and honours it", () => {
  assert.match(main, /ORCH\.startLevelPick\(levels, startSeed\)/);
  const i = main.indexOf("ORCH.startLevelPick(levels, startSeed)");
  const after = main.slice(i, i + 400);
  assert.match(after, /hls\.startLevel = pick;/);
  assert.match(after, /hls\.nextLevel = pick;/);
  assert.match(after, /hls\.currentLevel = pick;/);
  assert.match(after, /hls-start-capped level=/);
});

test("an explicit quality pick does not go through the auto cap", () => {
  // the manual branch pins the requested height and never calls the picker
  // v1.8.79 supersedes the literal comparison: the branch asks the shared
  // reading, so "" and null take the auto path exactly as the label shows.
  const i = main.indexOf("if (!autoQ) {");
  assert.ok(i > 0, "the explicit-quality branch moved");
  const branch = main.slice(i, main.indexOf("} else {", i));
  assert.doesNotMatch(branch, /startLevelPick/);
  assert.match(branch, /hls\.currentLevel = best;/);
});

test("fragment prefetch is off when the seed cannot afford one", () => {
  assert.match(main, /startFragPrefetch: bufPlan \? bufPlan\.startFragPrefetch : startSeed >= 1200000,/);
});

// v1.8.68: the seed comes from a measurement, at a quarter of it.
// His line measured 11Mbps (impliedKbps=10998 on a 11921KB fragment in
// 8879ms) while we were seeding 250kbps - the floor - because we
// persisted hls.js's own EWMA, which starts at our seed and moves
// slowly. Seeding the full 11Mbps is not the answer either: it picks the
// 9-13Mbps rendition whose 17MB fragments take 15s to arrive.
test("the seed keeps a third of headroom over the measured line", () => {
  // v1.8.83 (audit D8) supersedes the quarter/400kbps rule this test
  // pinned: a measured 1909kbps line seeded at 477kbps and Auto opened at
  // 176p. The divisor is 1.5 and the floor 700kbps.
  assert.equal(ORCH.startSeedBps(11000000), 4000000); // still capped
  assert.equal(ORCH.startSeedBps(3000000), 2000000);
  assert.equal(ORCH.startSeedBps(1909000), 1272667);
  // v1.8.87: the floor no longer seeds above the measurement itself
  // (346kbps measured seeded 600kbps in his 2026-12-18 log).
  assert.equal(ORCH.startSeedBps(519000), 519000);
  assert.equal(ORCH.startSeedBps(50000000), 4000000);
  assert.equal(ORCH.startSeedBps(0), 0, "no measurement must fall back, not guess");
  // a weak-only pool is divided wider at the call site
  assert.equal(ORCH.startSeedBps(1909000, { divisor: 2.5, minBps: 600000 }), 763600);
});

test("nothing measured seeds at a stated floor, never from a downlink hint", () => {
  // v1.8.83 (D8) supersedes the bare call: a weak-only pool now passes a
  // wider divisor and its own floor
  assert.match(main, /ORCH\.startSeedBps\(knownBw,/);
  assert.match(main, /bwWeakOnly\(\) \? \{ divisor: 2\.5, minBps: 600000 \} : \{\}/);
  // v1.8.148: his 1.8.145 block seeded 800kbps from navigator-downlink
  // while its own measurement read 0kbps, and the line named neither
  // source. With nothing measured the seed is a floor and says so.
  assert.match(main, /const startSeed = seeded > 0 \? Math\.min\(seeded, knownBw \|\| seeded\) : SEED_FLOOR_BPS;/);
  assert.match(main, /seed_source=\$\{seedSource\}/);
  assert.ok(!main.includes(": 800000"));
});

test("the remembered value is a measurement, never a seed", () => {
  // the fragment's own throughput is what gets persisted
  assert.match(main, /const measured = Math\.round\(\(bytes \* 8\) \/ ms\) \* 1000;/);
  // v1.8.72 supersedes the exact call shape: the write is tagged as a
  // measurement, and the estimate fallback that stored the seed itself is
  // gone - that fallback is why every 1.8.70 play seeded at the floor.
  assert.match(main, /rememberBandwidth\(measured, "measured"\);/);
  assert.doesNotMatch(main, /rememberBandwidth\(opts\.timing\.bwEstimate\)/);
  // and a measurement ages out in hours, not a month
  assert.match(main, /const BW_WINDOW_MS = 6 \* 3600 \* 1000;/);
  assert.doesNotMatch(main, /> 30 \* 24 \* 3600 \* 1000\) return 0;/);
});

test("an explicit quality choice is a ceiling, start follows the seed", () => {
  // v1.8.87 supersedes the old rule: pinned 1080p on a 346kbps line
  // fetched a 1778KB first fragment (ttff 37543ms in his log). The
  // pin caps ABR; the start level is what the seed pays for.
  const i = main.indexOf("if (!autoQ) {"); // v1.8.81: shared reading
  const branch = main.slice(i, main.indexOf("} else {", i));
  assert.match(branch, /pinnedStartLevel\(levels, want, startSeed\)/);
  assert.match(branch, /hls\.autoLevelCapping = best/);
  assert.doesNotMatch(branch, /hls\.startLevel = best/);
});
