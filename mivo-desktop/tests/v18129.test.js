// v1.8.132 compressed commit waits (rule 3) without weakening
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

test("future work is honest not-yet-released, bare year is not", () => {
  const now = Date.parse("2026-12-20T00:00:00Z");
  assert.equal(ORCH.releaseState({ title: "The Odyssey",
    released: "2027-07-17" }, now).state, "future");
  assert.equal(ORCH.releaseState({ year: "2027" }, now).state, "future");
  assert.equal(ORCH.releaseState({ year: "2026" }, now).state, "unknown");
  assert.equal(ORCH.releaseState({ released: "2026-07-17" }, now).state,
    "released");
});

test("aged details prep drains behind stale inflight tail", () => {
  assert.equal(ORCH.prepDrainDecision({ queuedAgeMs: 5000,
    maxWaitMs: 4000, inflight: 2, cushion: false,
    playing: false }), "aged");
  assert.equal(ORCH.prepDrainDecision({ queuedAgeMs: 1000,
    maxWaitMs: 4000, inflight: 2, cushion: false,
    playing: false }), "blocked-inflight");
  assert.equal(ORCH.prepDrainDecision({ queuedAgeMs: 5000,
    maxWaitMs: 4000, inflight: 2, cushion: false,
    playing: true, msSinceRebuffer: 1000 }), "blocked-inflight");
});
