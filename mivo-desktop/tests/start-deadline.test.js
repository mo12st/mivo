// v1.8.74 — requirement 3: 3s target, 10s line that must never be crossed.
//
// The policy spends the remaining budget instead of discovering until
// the line is crossed. Every action either keeps what is already in
// hand or drops something; none of them invents a wait.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const O = require("../src/orchestrator.js");

test("inside the target, discovery carries on", () => {
  const p = O.startDeadlinePlan({ elapsedMs: 900, stage: "discoveryStart" });
  assert.equal(p.action, "continue");
  assert.equal(p.why, "within-target");
  assert.equal(p.overTarget, false);
});

test("discovery may not eat the time a committed candidate needs for its frame", () => {
  const p = O.startDeadlinePlan({ elapsedMs: 8700, stage: "discoveryStart", haveStream: true });
  assert.equal(p.action, "commit-now");
  assert.equal(p.why, "discovery-would-eat-the-frame");
});

test("no stream and no budget left is a give-up, not an endless hunt", () => {
  const p = O.startDeadlinePlan({ elapsedMs: 8700, stage: "firstProvider",
    haveStream: false, remainingCandidates: 0 });
  assert.equal(p.action, "give-up");
  assert.equal(p.why, "no-stream-and-no-budget");
});

test("at the ceiling a committed attempt switches instead of hanging", () => {
  const p = O.startDeadlinePlan({ elapsedMs: 10000, stage: "manifestParsed" });
  assert.equal(p.action, "switch");
  assert.equal(p.why, "ceiling-reached");
});

test("over the target but inside the ceiling keeps going and says it is over target", () => {
  const p = O.startDeadlinePlan({ elapsedMs: 4200, stage: "playerInit" });
  assert.equal(p.action, "continue");
  assert.equal(p.why, "over-target");
  assert.equal(p.overTarget, true);
});

test("the agreed numbers are the agreed numbers", () => {
  assert.equal(O.START_DEADLINE.targetMs, 3000);
  assert.equal(O.START_DEADLINE.ceilingMs, 10000);
});

test("the report turns recorded plays into the numbers a release note can quote", () => {
  const r = O.ttffBudgetReport([1200, 2400, 3100, 9800, 12000]);
  assert.equal(r.count, 5);
  assert.equal(r.p50, 3100);
  assert.equal(r.worst, 12000);
  assert.equal(r.underTarget, 2);
  assert.equal(r.overCeiling, 1);
});

test("an empty or malformed sample set reports nothing rather than zero", () => {
  assert.equal(O.ttffBudgetReport([]).count, 0);
  assert.equal(O.ttffBudgetReport(null).p50, null);
  assert.equal(O.ttffBudgetReport([null, "x", -5]).count, 0);
  assert.equal(O.ttffBudgetReport([{ total: 2500 }]).p50, 2500);
});

// ---------- wiring: the hunt actually stops at the line ----------
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");

test("the cold hunt runs under the deadline, not to the end", () => {
  assert.ok(main.includes("const huntWithDeadline = () => new Promise((resolve) => {"));
  assert.ok(main.includes("candidates = await huntWithDeadline();"));
  assert.ok(main.includes('stage: "discoveryStart", haveStream: live.length > 0,'));
});

test("committing early keeps the hunt filling in behind it", () => {
  // The commit path resolves with what is in hand; it does not cancel
  // the hunt, so a late stream still lands through the normal path.
  assert.ok(main.includes("finish(live);"));
  assert.ok(!main.includes("run.abandoned = true;\n        finish(live)"));
});

test("a hunt with nothing in hand ends at the line instead of running on", () => {
  const p = O.startDeadlinePlan({ elapsedMs: 8600, stage: "discoveryStart",
    haveStream: false, remainingCandidates: 0 });
  assert.equal(p.action, "give-up");
  assert.ok(p.budgetMs <= O.START_DEADLINE.reserveMs);
});

test("with a stream in hand at the same moment it commits instead", () => {
  const p = O.startDeadlinePlan({ elapsedMs: 8600, stage: "discoveryStart",
    haveStream: true, remainingCandidates: 0 });
  assert.equal(p.action, "commit-now");
});
