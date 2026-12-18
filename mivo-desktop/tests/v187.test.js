// v1.8.8 quality picker always available.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const ORCH = require("../src/orchestrator.js");

test("HLS renditions are choices even with one candidate quality", () => {
  const opts = ORCH.qualityOptions({
    candidates: [{ qualityNum: 1080 }],
    levels: [{ height: 360, bitrate: 800000 },
      { height: 720, bitrate: 2500000 },
      { height: 1080, bitrate: 5000000 }],
    currentHeight: 720,
  });
  assert.deepStrictEqual(opts.map((o) => o.quality), [1080, 720, 360]);
  assert.strictEqual(opts[0].levelIndex, 2);
  assert.deepStrictEqual(opts[0].candidateIndexes, [0]);
  assert.strictEqual(opts[1].current, true);
  assert.ok(opts.every((o) => o.inStream));
});

test("duplicate heights keep best bitrate; unknown never invented", () => {
  const opts = ORCH.qualityOptions({
    candidates: [{}, { quality: "480p" }, { verifiedQuality: 720 }],
    levels: [{ height: 720, bitrate: 1000000 },
      { height: 720, bitrate: 3000000 }, { height: 0, bitrate: 9 }],
  });
  assert.deepStrictEqual(opts.map((o) => o.quality), [720, 480]);
  assert.strictEqual(opts[0].levelIndex, 1);
  assert.deepStrictEqual(ORCH.qualityOptions({ candidates: [{}] }), []);
});

test("picker is visible in bar, More menu and audio panel", () => {
  assert.match(main, /id="p-qualitybar"/);
  assert.match(main, /id="p-quality">/);
  assert.doesNotMatch(main, /id="p-quality" hidden/);
  assert.match(main, /id="p-qsec" open/);
  assert.doesNotMatch(main, /sec\.hidden = qs\.length < 2/);
  assert.match(main, /qualityOptions\(\{ candidates: cands/);
  assert.match(main, /qualitySearching/);
  assert.match(main, /qualityOnly/);
});

test("auto resets ABR and in-stream pick sets the level", () => {
  assert.match(main, /hls\.autoLevelCapping = -1/); // v1.8.88 lifts the pin ceiling
  assert.match(main, /hls\.currentLevel = -1;/);
  assert.match(main, /hls\.currentLevel = option\.levelIndex/);
  assert.match(main, /switchTo\(best, \{ manual: true \}\)/);
});

test("version is 1.8.64 everywhere", () => {
  assert.strictEqual(JSON.parse(read("package.json")).version, "1.8.89");
  assert.strictEqual(
    JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.89");
  assert.match(read("src-tauri/Cargo.toml"), /^version = "1\.8.89"$/m);
});
