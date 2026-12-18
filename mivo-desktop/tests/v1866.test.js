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
  const i = main.indexOf('if (settings.quality !== "auto") {');
  assert.ok(i > 0, "the explicit-quality branch moved");
  const branch = main.slice(i, main.indexOf("} else {", i));
  assert.doesNotMatch(branch, /startLevelPick/);
  assert.match(branch, /hls\.currentLevel = best;/);
});

test("fragment prefetch is off when the seed cannot afford one", () => {
  assert.match(main, /startFragPrefetch: startSeed >= 1200000,/);
});
