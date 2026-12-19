// v1.8.88 (play path, batch 1): the deadline plan can actually end the
// wait, firstProvider means a real answer, every terminal failure is the
// work's, the long side of the guard tests and prints one integer, a
// prefetch hit reports the discovery it really did, three preparations may
// probe at once, and the probe-reject line prints the same integer the
// guard tests.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");

test("give-up ends the wait, and the hunt is left running", async () => {
  const plan = O.startDeadlinePlan({ elapsedMs: 12000, haveStream: false,
    remainingCandidates: 0 });
  assert.equal(plan.action, "give-up");
  let huntSettled = false;
  const hunt = new Promise((r) => setTimeout(() => {
    huntSettled = true; r([{ url: "late" }]);
  }, 60));
  const got = await O.raceWithDeadline({ hunt, live: () => [],
    plan: () => plan, tickMs: 5 });
  assert.deepEqual(got, [], "give-up must resolve with nothing, not wait for the hunt");
  await new Promise((r) => setTimeout(r, 90));
  assert.equal(huntSettled, true, "the hunt must keep running behind the fail state");
});

test("a hunt that has gone quiet does not hold the shell past the ceiling", () => {
  const stalled = O.startDeadlinePlan({ elapsedMs: 12000, haveStream: false,
    remainingCandidates: 2, stalledMs: 6000 });
  assert.equal(stalled.action, "give-up");
  const alive = O.startDeadlinePlan({ elapsedMs: 12000, haveStream: false,
    remainingCandidates: 2, stalledMs: 500 });
  assert.equal(alive.action, "continue");
});

test("a stream in hand still commits at the ceiling", () => {
  const plan = O.startDeadlinePlan({ elapsedMs: 12000, haveStream: true,
    remainingCandidates: 2, stalledMs: 0 });
  assert.equal(plan.action, "commit-now");
});

test("firstProvider is a real answer, not a provider that failed", () => {
  const i = main.indexOf("const setStatus = (key, name, state, extra = {}) => {");
  assert.ok(i > 0, "setStatus is not where it was");
  const fn = main.slice(i, i + 900);
  assert.ok(fn.includes('state === "found" || state === "no-links" || state === "no-results"'), fn);
  assert.ok(!fn.includes('state !== "queued" && state !== "searching"'), fn);
});

test("every terminal failure is gated by the work key", () => {
  const i = main.indexOf("function recordTerminalFailure(ctx) {");
  assert.ok(i > 0, "recordTerminalFailure is not where it was");
  const fn = main.slice(i, i + 1400);
  assert.ok(fn.includes("const workK = workKey(ctx.item, ctx.episode);"), fn);
  assert.ok(fn.includes("if (terminalWorks.has(workK)) return false;"), fn);
  assert.ok(fn.includes("terminalWorks.add(workK);"), fn);
  // and the one record is only spent by a session with nothing left
  assert.ok(fn.indexOf("ctx.session?.exhaust") < fn.indexOf("terminalWorks.add(workK);"), fn);
});

test("the long side tests and prints one integer", () => {
  const d = O.durationMismatchDetail(100, 100 * 60 + 901);
  assert.equal(d.side, "long");
  assert.equal(d.allowedSec, 900);
  // exactly at the printed allowance is not rejected
  assert.equal(O.durationMismatchDetail(100, 100 * 60 + 900), null);
  // an episode: the printed number is the smaller excess that decides it
  const e = O.durationMismatchDetail(45, Math.round(45 * 60 * 1.6) + 1,
    { episode: true });
  assert.equal(e.side, "long");
  assert.equal(e.allowedSec, Math.round(45 * 60 * 1.6));
  assert.equal(O.durationMismatchDetail(45, Math.round(45 * 60 * 1.6),
    { episode: true }), null);
});

test("a prefetch hit reports the discovery it actually did", () => {
  const i = main.indexOf("function stampPrefetchHit(timing, run) {");
  assert.ok(i > 0, "no prefetch stamp helper");
  const fn = main.slice(i, i + 700);
  assert.ok(fn.includes('timing.mark("discoveryStart", run.startedPerf);'), fn);
  assert.ok(fn.includes('timing.mark("firstProvider", run.firstProviderPerf);'), fn);
  assert.ok(fn.includes('timing.mark("firstStream", run.firstStreamPerf);'), fn);
  assert.ok(fn.includes("timing.prefetchLeadMs = Math.round(click - run.startedPerf);"), fn);
  // the timing engine honours an explicit stamp
  const t = O.createPlaybackTiming(() => 10000);
  t.mark("click", 10000);
  assert.equal(t.mark("firstStream", 9000), true);
  assert.equal(t.report().marks.firstStream, 9000);
});

test("three preparations may probe at once, and a slot has a bound", () => {
  assert.ok(!main.includes("let prepValidating = false;"), "the single slot is still there");
  const i = main.indexOf("function prepProbeTake(key) {");
  assert.ok(i > 0, "no probe slot map");
  const fn = main.slice(i, i + 800);
  assert.ok(main.includes("const PREP_PROBE_MAX = 3;"), "cap is not three");
  assert.ok(main.includes("const PREP_PROBE_BOUND_MS = 4000;"), "no 4000ms bound");
  assert.ok(fn.includes("if (prepProbeSlots.size >= PREP_PROBE_MAX) return false;"), fn);
  assert.ok(fn.includes("if (prepProbeSlots.has(key)) return false;"), fn);
  assert.ok(fn.includes("prepProbeSlots.delete(k);"), fn);
  // every early exit releases the slot it took
  assert.ok(main.includes("function prepProbeRelease(key) { prepProbeSlots.delete(key); }"));
  assert.ok(main.includes("if (!cand) { prepProbeRelease(key); return; }"));
});

test("the probe-reject line prints the integer the guard tests", () => {
  const i = main.indexOf("probe-reject provider=");
  assert.ok(i > 0, "no probe-reject line");
  const line = main.slice(i, i + 400);
  assert.ok(line.includes("actual=${Math.round(verdict.durationDetail.actualSec)}s"), line);
  assert.ok(!line.includes("actual=${verdict.durationDetail.actualSec}s"), line);
});

test("a single-candidate play plays or fails, never neither", () => {
  // v1.8.88: the last-resort OFFER belongs to the call that has not probed
  // yet, and the probe gate's re-entry owns playing. Before this, a play
  // with one candidate in hand offered, the gate re-entered with
  // probePassed, the re-entry met its own live offer, joined it and
  // returned - so both calls returned and the shell sat there with no
  // frame, no fail state and no timeout.
  assert.ok(main.includes("if (others === 0 && !extra.probePassed && !extra.manual) {"),
    "the offer block still runs on the gate's re-entry");
  assert.ok(main.includes("} else if (!extra.manual && !extra.probePassed && providerRejected(stamped)) {"),
    "a probe-passed candidate can still be skipped as rejected");
  assert.ok(main.includes("} else if (!extra.manual && !extra.probePassed && playCtx.triedProviders?.has(provKey)) {"),
    "a probe-passed candidate can still be skipped as already tried");
  // the gate re-enters with probePassed, so the player path is reached
  assert.ok(main.includes("playCandidate(idx, { ...extra, probePassed: true });"));
  // the join that swallowed the re-entry is inside the guarded block
  const guard = main.indexOf("if (others === 0 && !extra.probePassed && !extra.manual) {");
  const join = main.indexOf("action=join");
  const player = main.indexOf('const switching = $("#p-video")');
  assert.ok(guard > 0 && join > guard && join < player,
    "the join is not inside the guarded offer block");
});

test("a dead manifest fails over on the answer, not on a timer", () => {
  // v1.8.88: a server that answered is not a network hiccup. Before this a
  // 404 manifest was retried twice, and startLoad() on a failed manifest
  // request does not even re-request it, so the player waited out the stall
  // window with nothing to show.
  const net = { fatal: true, type: "networkError", details: "manifestLoadError",
    response: { code: 404 } };
  assert.equal(O.decideHlsRecovery(net, {}).action, "failover");
  assert.equal(O.decideHlsRecovery(net, {}).reason, "http-404");
  // a dropped connection with no status is still worth one retry
  assert.equal(O.decideHlsRecovery(
    { fatal: true, type: "networkError", details: "manifestLoadError" }, {}).action,
    "startLoad");
});

test("a stream that never started fails over even though the element is paused", () => {
  // the startup guard used to return on `paused` at every phase, so a dead
  // manifest left the element paused at readyState 0 and the only failover
  // timer bailed out on every tick
  const i = main.indexOf("const armStall = (phase, resetBaseline = false) => {");
  assert.ok(i > 0, "armStall is not where it was");
  const fn = main.slice(i, i + 4500);
  assert.ok(fn.includes('if (video.paused && (hasPlayed || phase !== "startup"'), fn);
  assert.ok(fn.includes("|| opts.paused)) return;"), fn);
  assert.ok(!fn.includes("if (stallFired || video.paused || video.ended"), fn);
});

test("a pinned quality is not capped by the player's size", () => {
  assert.ok(main.includes("capLevelToPlayerSize: isAutoQuality(),"),
    "the size cap still overrides a pin");
});
