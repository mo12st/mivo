// v1.8.31: prep-ready took 90421ms, discovered=1. Causes found
// in code (no stage log existed to prove which dominated):
// 1-2 candidates never stopped the race (held the single hunt
// slot to the 12s cap, queueing the next prep), validation ran
// only on an 800ms poll that stops at 90s, and warm persisted
// candidates were never probed at all.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const main = read("src/main.js");
const ORCH = require(path.join(root, "src/orchestrator.js"));

test("version is 1.8.64 everywhere", () => {
  assert.equal(JSON.parse(read("package.json")).version, "1.8.101");
  assert.ok(read("src-tauri/Cargo.toml").includes('version = "1.8.101"'));
  assert.equal(JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.101");
});

test("one candidate stops the race at once, tail enriches", () => {
  // v1.8.41 supersedes the v1.8.31 two-second grace: a single ready
  // source no longer waits for a second one that may never come.
  assert.equal(ORCH.huntShouldStop({ count: 1, dubReady: true, elapsedMs: 40 }), true);
  assert.equal(ORCH.huntShouldStop({ count: 1, dubReady: true, elapsedMs: 39 }), false);
  assert.equal(ORCH.huntShouldStop({ count: 3, dubReady: true, elapsedMs: 40 }), true);
  assert.equal(ORCH.huntShouldStop({ count: 0, dubReady: true, elapsedMs: 99999 }), false);
});

test("stuck stage is named for the next slow log", () => {
  assert.equal(ORCH.prepStuckStage({ queued: true }), "queued-behind-hunt");
  assert.equal(ORCH.prepStuckStage({ checking: true }), "discovery");
  assert.equal(ORCH.prepStuckStage({ discovered: 1 }), "awaiting-probe");
  assert.equal(ORCH.prepStuckStage({ discovered: 1, validating: true }), "probe");
  assert.equal(ORCH.prepStuckStage({ validated: 1 }), "validated");
});

test("validation is event-driven and probes warm persisted cache", () => {
  assert.ok(main.includes("if (readinessCtx?.key === run.key) validatePrepared(item, episode);"));
  assert.ok(main.includes("loadPersistedCandidates(item, episode)?.candidates"));
  assert.ok(main.includes("prep-first-candidate ms="));
  assert.ok(main.includes("prep-probe provider="));
  assert.ok(main.includes("prep-timeout ms="));
  assert.ok(main.includes("prep-hunt state="));
  assert.ok(main.includes("drainPrefetchQueue(); // a queued prep"));
});
