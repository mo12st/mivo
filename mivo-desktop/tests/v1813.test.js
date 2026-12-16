// v1.8.13 wrong work played under the wanted label: asking for
// "The Cold Sato-san is Only Sweet to Me" S1E1 played 10:53 of
// an unrelated show (his screenshot). The episode bonus alone
// (+4) cleared the hunt's >=4 match gate, so any "… Episode 1"
// search result counted as this work.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const ORCH = require("../src/orchestrator.js");
const WANT = "The Cold Sato-san is Only Sweet to Me";
const EP = { season: 1, episode: 1, year: 2026 };

test("episode number alone is not identity", () => {
  for (const got of [
    "Some Other Show Episode 1",
    "The Episode 1",
    "Cold Episode 1",
    "Sweet Episode 1",
    "The Cold Episode 1",
  ]) assert.strictEqual(ORCH.titleMatchScore(WANT, got, EP),
    -Infinity, got);
});

test("the real work still matches, short and full", () => {
  assert.ok(ORCH.titleMatchScore(WANT, `${WANT} Episode 1`, EP) >= 4);
  assert.ok(ORCH.titleMatchScore(WANT, "Sato-san Episode 1", EP) >= 4);
  assert.ok(ORCH.titleMatchScore(WANT,
    "the cold sato san is only sweet to me episode 1", EP) >= 4);
  // Short-name core with two distinctive words keeps its boost.
  assert.ok(ORCH.titleMatchScore(
    "Re: Zero - Starting Life in Another World", "Re Zero",
    { season: 1, episode: 2 }) >= 4);
  // One long distinctive word may stand for a two-word title;
  // one generic word may not.
  assert.ok(ORCH.titleMatchScore("Chainsmoker Cat", "Chainsmoker",
    { season: 1, episode: 1 }) >= 4);
  assert.strictEqual(ORCH.titleMatchScore("Tokyo Revengers",
    "Tokyo Episode 1", { season: 1, episode: 1 }), -Infinity);
});

test("duration far under catalogue runtime is wrong-work evidence", () => {
  assert.strictEqual(ORCH.durationMismatch(24, 653), true); // 10:53
  assert.strictEqual(ORCH.durationMismatch(24, 23 * 60), false);
  assert.strictEqual(ORCH.durationMismatch(24, 40 * 60), false);
  assert.strictEqual(ORCH.durationMismatch(0, 653), false);
  assert.strictEqual(ORCH.durationMismatch(12, 300), false);
  assert.strictEqual(ORCH.durationMismatch(24, NaN), false);
  assert.strictEqual(ORCH.failureReasonCategory(
    { message: "wrong-work" }), "wrong-work");
});

test("wiring: player guard, cache purge", () => {
  assert.match(main, /ORCH\.durationMismatch\(expected, video\.duration\)/);
  assert.match(main, /failOnce\("wrong-work"\)/);
  // Wrong-work streams persisted under the wanted key never replay.
  assert.match(main, /mivo\.candidateCache\.v5/);
  assert.doesNotMatch(main, /mivo\.candidateCache\.v4/);
});

test("version is 1.8.18 everywhere", () => {
  assert.strictEqual(JSON.parse(read("package.json")).version, "1.8.18");
  assert.strictEqual(
    JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.18");
  assert.match(read("src-tauri/Cargo.toml"), /^version = "1\.8\.18"$/m);
});
