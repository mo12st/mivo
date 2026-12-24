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
  assert.equal(p.why, "first-frame-ceiling"); // v1.8.88: commit inside 3s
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
  assert.ok(main.includes("const huntWithDeadline = () => ORCH?.raceWithDeadline"));
  assert.ok(main.includes("candidates = await huntWithDeadline();"));
  assert.ok(main.includes('stage: "discoveryStart",'));
  assert.ok(main.includes("haveStream: live.length > 0,"));
});

test("committing early keeps the hunt filling in behind it", () => {
  // The commit path resolves with what is in hand; it does not cancel
  // the hunt, so a late stream still lands through the normal path.
  const orch = fs.readFileSync(path.join(__dirname, "../src/orchestrator.js"), "utf8");
  assert.ok(orch.includes("finish(liveNow);"));
  assert.ok(!main.includes("run.abandoned = true;\n        finish(live)"));
});

test("the policy can say give-up, but the cold hunt must not act on it", () => {
  // v1.8.76: acting on give-up cut the hunt at 8.5s, and a title whose
  // first source arrives at 9-15s then reported "all sources failed"
  // while it did have sources (JoJo S4E6, 2026-12-18). The policy
  // still describes the state; the wiring no longer shortens the hunt
  // with it - discovery runs on its own 20s budget, and the ceiling
  // governs only when the app stops waiting on a stream it HAS.
  const p = O.startDeadlinePlan({ elapsedMs: 8600, stage: "discoveryStart",
    haveStream: false, remainingCandidates: 0 });
  assert.equal(p.action, "give-up");
  assert.ok(!main.includes('if (plan.action === "give-up")'),
    "the cold hunt must not end early on a give-up");
  assert.ok(!main.includes("remainingCandidates: 0,"),
    "remainingCandidates must never be a hardcoded zero");
});

test("with a stream in hand at the same moment it commits instead", () => {
  const p = O.startDeadlinePlan({ elapsedMs: 8600, stage: "discoveryStart",
    haveStream: true, remainingCandidates: 0 });
  assert.equal(p.action, "commit-now");
});

test("the discoveryStart anchor other tests slice on stays intact", () => {
  // v1.8.75's shell tests slice main.js from the onProgress handler to
  // `discoveryStart` followed by `const hunt = invoke`. Inserting a
  // line between those two once turned that slice into the whole file
  // and produced a false failure. The deadline work must not move it.
  assert.ok(main.includes('timing?.mark("discoveryStart");\n  const hunt = invoke'),
    "the discoveryStart anchor moved: the one-loading shell's tests slice on it");
});

test("the deadline reads THIS title's hunt, not a stale run", () => {
  // playCtx.sourceRun is captured before the hunt registers itself, so
  // it can be an earlier title's run. Reading it made the deadline see
  // "no stream" while this title's hunt was producing candidates.
  assert.ok(main.includes("const run = activeCandidateRuns.get(key)"));
  assert.ok(main.includes("|| inflightCandidates.get(key)?.run"));
});

// ---------- the exact shape from his 1.8.76 log ----------
// prep-hunt queued, hunt still in flight, nothing in hand at 8599ms,
// "start-deadline give-up why=no-stream-and-no-budget", player shows
// "Could not play this title right now" - on a title that has sources.
function driveRace({ huntSettleAt, liveAt = null, times }) {
  const timers = [];
  let clock = 0;
  const events = [];
  let resolveHunt;
  const hunt = new Promise((res) => { resolveHunt = res; });
  const live = () => (liveAt != null && clock >= liveAt ? [{ id: "c1" }] : []);
  const plan = ({ live: now }) => O.startDeadlinePlan({
    elapsedMs: clock, stage: "discoveryStart", haveStream: now.length > 0,
    remainingCandidates: 1, // the hunt is still in flight
  });
  const done = O.raceWithDeadline({ hunt, live, plan,
    now: () => clock,
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    onEvent: (e) => events.push({ ...e, clock }) });
  const step = (ms) => {
    clock = ms;
    const due = timers.splice(0, timers.length);
    for (const t of due) t.fn();
  };
  for (const t of times) step(t);
  if (huntSettleAt != null && clock >= huntSettleAt) resolveHunt([{ id: "late" }]);
  return { done, events, step, resolveHunt, clock: () => clock, timers };
}

test("a hunt still in flight past the ceiling is not abandoned", async () => {
  const r = driveRace({ times: [150, 3000, 8599, 12000, 30000] });
  // The policy may still report "give-up" as a state, but the race must
  // not act on it: the wait continues and the hunt decides.
  assert.ok(!r.events.some((e) => e.action === "give-up"),
    "a pending hunt must not even reach give-up");
  assert.equal(r.timers.length > 0, true, "the race is still waiting, not settled");
  r.resolveHunt([{ id: "late" }]);
  const out = await r.done;
  assert.deepEqual(out.map((c) => c.id), ["late"],
    "a hunt that resolves after the ceiling must still play");
});

test("a stream in hand at the line is committed instead of waited on", async () => {
  const r = driveRace({ times: [150, 3000, 8700], liveAt: 1000 });
  const out = await r.done;
  assert.deepEqual(out.map((c) => c.id), ["c1"]);
  assert.ok(r.events.some((e) => e.action === "commit-now"));
});

test("the race reads the pending hunt, never a hardcoded zero", () => {
  // v1.8.85 (D2) supersedes the boolean: the plan gets the number of
  // providers that have not answered and the age of the last progress, so
  // a give-up can end the wait at the ceiling instead of at the hunt cap.
  assert.ok(main.includes("remainingCandidates: huntRemaining(),"));
  assert.ok(main.includes("stalledMs: Date.now() - (lastHuntProgressAt || huntStartAt),"));
  assert.ok(main.includes("const huntRemaining = () => {"));
  assert.ok(main.includes("const huntPending = () =>"));
  assert.ok(main.includes("ORCH.raceWithDeadline"));
});
