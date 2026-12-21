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
