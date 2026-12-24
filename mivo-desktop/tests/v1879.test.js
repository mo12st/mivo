// The start-level cap must actually run in auto mode (v1.8.79).
//
// His 1.8.77 log: `hls-start seed=500kbps estimate=500kbps level=-1
// levelBr=0kbps levels=4` with NO `hls-start-capped` line, and his quality
// setting is Auto. So the cap never ran. In this code the cap can only be
// skipped two ways: the branch decides the quality is not auto, or
// hls.levels is empty at parse time. The branch logs nothing on the pinned
// path, which is why the log could not say which.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");

test("an empty or missing quality setting is Auto, not a pinned height", () => {
  assert.equal(ORCH.isAutoQualityValue("auto"), true);
  assert.equal(ORCH.isAutoQualityValue(""), true);
  assert.equal(ORCH.isAutoQualityValue(null), true);
  assert.equal(ORCH.isAutoQualityValue(undefined), true);
  assert.equal(ORCH.isAutoQualityValue(" auto "), true);
  assert.equal(ORCH.isAutoQualityValue(1080), false);
  assert.equal(ORCH.isAutoQualityValue("1080"), false);
});

test("the cap and the label read the setting the same way", () => {
  // the label normalised with `|| "auto"` while the cap compared the raw
  // value - that is how the UI could say Auto while the cap took the
  // pinned path and chose nothing
  assert.match(main, /const isAutoQuality = \(\) => ORCH\?\.isAutoQualityValue/);
  const cap = main.indexOf("const autoQ = isAutoQuality();");
  assert.ok(cap > 0, "the cap does not use the shared reading");
  assert.match(main, /if \(!autoQ\) \{/);
  // outside the accessor itself, no place compares the raw value
  const fromPrefQ = main.slice(main.indexOf("const prefQ = () =>"));
  assert.doesNotMatch(fromPrefQ, /settings\.quality (===|!==) "auto"/);
});

test("the decision is logged whichever way it goes", () => {
  const i = main.indexOf("hls-level raw=");
  assert.ok(i > 0, "no line recording the quality decision");
  const fn = main.slice(i, i + 400);
  assert.match(fn, /raw=\$\{JSON\.stringify\(settings\.quality\)\}/);
  assert.match(fn, /auto=\$\{autoQ \? 1 : 0\}/);
  assert.match(fn, /levels=\$\{levels\.length\}/);
  assert.match(main, /hls-pinned want=\$\{want\} level=\$\{best\}/);
});

test("auto mode still caps to the level the seed pays for", () => {
  const i = main.indexOf("const pick = ORCH?.startLevelPick");
  assert.ok(i > 0);
  const fn = main.slice(i - 200, i + 700);
  assert.match(fn, /hls\.startLevel = pick;/);
  assert.match(fn, /hls\.nextLevel = pick;/);
  assert.match(fn, /hls\.currentLevel = pick;/);
  assert.match(fn, /hls-start-capped level=\$\{pick\}/);
});
