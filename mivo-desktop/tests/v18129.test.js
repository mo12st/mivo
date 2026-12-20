// v1.8.129 compressed commit waits (rule 3) without weakening
// clean-beats-dirty: clean still commits at 40ms, unknown grace
// 900->550, dirty-only 2500->1800, probe cap 1500->1100.
const test = require("node:test");
const assert = require("node:assert/strict");
const ORCH = require("../src/orchestrator.js");
const RULES = require("../src/playback-rules.js");

test("clean commits immediately, unknown grace compressed", () => {
  assert.equal(ORCH.huntShouldStop({ count: 1, elapsedMs: 40,
    bestCleanliness: "clean" }), true);
  assert.equal(ORCH.huntShouldStop({ count: 1, elapsedMs: 549,
    bestCleanliness: "unknown" }), false);
  assert.equal(ORCH.huntShouldStop({ count: 1, elapsedMs: 550,
    bestCleanliness: "unknown" }), true);
});

test("dirty-only still waits for clean, bounded at 1800", () => {
  assert.equal(ORCH.huntShouldStop({ count: 1, elapsedMs: 1799,
    huntElapsedMs: 9000, bestCleanliness: "dirty" }), false);
  assert.equal(ORCH.huntShouldStop({ count: 1, elapsedMs: 1800,
    huntElapsedMs: 9000, bestCleanliness: "dirty" }), true);
});

test("audio-aware path uses compressed graces", () => {
  assert.equal(ORCH.huntShouldStop({ count: 2, elapsedMs: 550,
    bestCleanliness: "clean", dubCleanliness: "unknown" }), true);
  assert.equal(ORCH.huntShouldStop({ count: 2, elapsedMs: 300,
    bestCleanliness: "clean", dubCleanliness: "dirty" }), true);
  assert.equal(ORCH.huntShouldStop({ count: 2, elapsedMs: 299,
    bestCleanliness: "clean", dubCleanliness: "dirty" }), false);
});

test("probe budget cap compressed, recovery probe bounded", () => {
  assert.equal(RULES.probeBudgetMs(0), 1100);
  assert.equal(RULES.probeBudgetMs(5000), 800);
  assert.equal(RULES.probeBudgetMs(20000), 0);
});
