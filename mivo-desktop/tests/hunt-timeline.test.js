// The one-second target is discovery PLUS first frame, so discovery has to
// be measured from the moment he pressed Play. Before this, the only numbers
// were fixture TTFF stages: they start at the click but the hunt's own time
// was invisible, and the largest gap in a fixture run says nothing about a
// real hunt walking the network.
//
// The question these numbers answer: once a clean stream is in hand, how long
// does the pick wait on families that have not answered yet.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

require("../src/hunt-timeline.js");
const HUNT = globalThis.MivoHuntTimeline;
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");
const index = fs.readFileSync(path.join(__dirname, "..", "src", "index.html"), "utf8")
  .replace(/\r\n/g, "\n");

// A clock the test drives, so every number below is arithmetic and not a
// race.
function clock() {
  let t = 0;
  const now = () => t;
  now.set = (v) => { t = v; };
  now.advance = (v) => { t += v; };
  return now;
}

test("a cold hunt: every stage of his second, measured from the press", () => {
  const now = clock();
  const tl = HUNT.createHuntTimeline(now);
  tl.mark("play");                 // 0    he pressed Play
  now.set(180);
  tl.mark("huntStart");            // 180  discovery actually began
  now.set(640);
  tl.mark("firstCandidate");       // 640  a stream exists (may be dirty)
  now.set(900);
  tl.mark("firstClean");           // 900  one that is not dirty exists
  now.set(1500);
  tl.mark("pick");                 // 1500 the hunt commits
  const r = tl.report();
  assert.equal(r.clickToHuntMs, 180);
  assert.equal(r.huntToFirstCandidateMs, 460);
  assert.equal(r.firstToCleanMs, 260);
  assert.equal(r.cleanToPickMs, 600, "the cost of waiting past a clean stream");
  assert.equal(r.clickToPickMs, 1500);
  assert.equal(r.clickToFirstCleanMs, 900);
});

test("a warm hunt is negative, not clamped to zero", () => {
  // A prefetch had this title hunting for 4 seconds before he pressed Play.
  const now = clock();
  const tl = HUNT.createHuntTimeline(now);
  now.set(4000);
  tl.mark("play");
  now.set(0);
  tl.mark("huntStart");           // recorded as the earlier start
  now.set(4010);
  tl.mark("firstCandidate");
  const r = tl.report();
  assert.equal(r.clickToHuntMs, -4000,
    "a hunt that predates the press must read as warm, not as zero");
  assert.equal(r.clickToPickMs, null);
});

test("first clean arrives only once, and a dirty first does not count", () => {
  const now = clock();
  const tl = HUNT.createHuntTimeline(now);
  tl.mark("play");
  now.set(300);
  tl.mark("firstCandidate");
  assert.equal(tl.get("firstClean"), null);
  now.set(500);
  assert.equal(tl.mark("firstClean"), true);
  now.set(700);
  assert.equal(tl.mark("firstClean"), false, "a later clean must not move it");
  assert.equal(tl.get("firstClean"), 500);
});

test("families: one start and one end each, and the wait named", () => {
  const now = clock();
  const tl = HUNT.createHuntTimeline(now);
  tl.mark("play");
  tl.familyStart("cur:alpha");          // 0
  now.set(120);
  tl.familyStart("cur:beta");
  now.set(200);
  tl.familyEnd("cur:alpha", { streams: 2, state: "found" });
  tl.mark("firstCandidate");
  now.set(300);
  tl.mark("firstClean");
  now.set(450);
  tl.familyEnd("cur:beta", { streams: 0, state: "failed" });
  now.set(900);
  tl.familyStart("ext:gamma");          // still running at the pick
  now.set(1000);
  tl.mark("pick");
  const r = tl.report();
  const byName = Object.fromEntries(r.families.map((f) => [f.name, f]));
  assert.equal(byName["cur:alpha"].ms, 200);
  assert.equal(byName["cur:beta"].ms, 330);
  assert.equal(byName["cur:beta"].streams, 0);
  assert.equal(byName["cur:beta"].state, "failed");
  assert.equal(byName["ext:gamma"].ms, null, "a running family has no duration yet");
  assert.equal(r.familiesSeen, 3);
  assert.equal(r.familiesDone, 2);
  assert.equal(r.stillRunning, 1);
  assert.equal(r.slowest.name, "cur:beta");
  assert.equal(r.slowest.ms, 330);
  // What a clean-in-hand pick was waiting on: beta was still running when
  // the first clean stream arrived, gamma started after it.
  assert.deepEqual(r.runningAtFirstClean, ["cur:beta"]);
  assert.deepEqual(r.settledWhileWaiting, ["cur:beta"]);
  assert.equal(r.cleanToPickMs, 700);
});

test("work that outlives the decision is counted, not hidden", () => {
  const now = clock();
  const tl = HUNT.createHuntTimeline(now);
  tl.mark("play");
  tl.familyStart("cur:slow");
  now.set(500);
  tl.mark("pick");
  now.set(2500);
  tl.familyEnd("cur:slow", { streams: 1, state: "found" });
  const r = tl.report();
  assert.deepEqual(r.afterPickFamilies, ["cur:slow"]);
  assert.equal(r.afterPickMs, 2500);
  assert.equal(r.families[0].afterPick, true);
});

test("repeated starts and ends cannot inflate a family", () => {
  const now = clock();
  const tl = HUNT.createHuntTimeline(now);
  tl.familyStart("cur:a");
  now.set(100);
  tl.familyStart("cur:a");              // a status repaint
  now.set(200);
  tl.familyEnd("cur:a", { streams: 1 });
  now.set(400);
  tl.familyEnd("cur:a", { streams: 9 }); // a late duplicate
  const r = tl.report();
  assert.equal(r.families.length, 1);
  assert.equal(r.families[0].ms, 200);
  assert.equal(r.families[0].streams, 1);
});

test("a play with no hunt still reports, with ? instead of invented zeroes", () => {
  const now = clock();
  const tl = HUNT.createHuntTimeline(now);
  tl.mark("play");
  now.set(40);
  tl.mark("pick");
  const r = tl.report();
  assert.equal(r.clickToPickMs, 40);
  assert.equal(r.cleanToPickMs, null);
  assert.equal(r.firstToCleanMs, null);
  const line = tl.line();
  assert.ok(!/NaN|undefined/.test(line), line);
  assert.ok(line.includes("first->clean=?ms"), line);
});

test("the log line carries the numbers a real hunt needs", () => {
  const now = clock();
  const tl = HUNT.createHuntTimeline(now);
  tl.mark("play");
  now.set(120);
  tl.mark("huntStart");
  tl.familyStart("cur:alpha");
  now.set(700);
  tl.familyEnd("cur:alpha", { streams: 3, state: "found" });
  tl.mark("firstCandidate");
  tl.mark("firstClean");
  now.set(1900);
  tl.mark("pick");
  const line = tl.line();
  assert.match(line, /^hunt-timeline click->hunt=120ms/);
  assert.match(line, /hunt->first=580ms/);
  assert.match(line, /clean->pick=1200ms/);
  assert.match(line, /families=1\/1/);
  assert.match(line, /slowest=cur:alpha:580ms/);
});

// ---- wiring: the module is useless if the hunt never feeds it ----

test("main.js creates the timeline at the press and reports at the frame", () => {
  assert.ok(main.includes("const HUNT = window.MivoHuntTimeline || null;"));
  assert.ok(main.includes(
    "if (timing) timing.huntTimeline = beginHuntTimeline(item, episode);"),
    "a cold play must start its own timeline at the press");
  assert.ok(main.includes('huntTimeline?.mark("play");'));
  assert.ok(main.includes('phaseLog(timing.huntTimeline.line());'),
    "the timeline must reach the play-log ring he sends");
  assert.ok(main.includes("lastTtff.hunt = hunt;"));
});

test("the hunt feeds it from the funnels every family passes through", () => {
  assert.ok(main.includes('huntTl(run)?.mark("huntStart");'));
  assert.ok(main.includes("tl.familyStart(key);"),
    "family starts must hook the status funnel, not a provider list");
  assert.ok(main.includes("tl.familyEnd(key, { streams: extra.count || 0, state });"));
  assert.ok(main.includes('huntTl(run)?.mark("pick");'));
  assert.ok(main.includes('if (cleanlinessOfCand(c) === "clean") tl.mark("firstClean");'),
    "first clean must use the same clean rule the pick uses");
});

test("only the title on screen feeds the timeline", () => {
  assert.ok(main.includes(
    "const huntTl = (run) => (huntTimeline && run && run.key === huntTimelineKey"),
    "a background hunt for another title must not enter his second");
});

test("the module is loaded before main.js", () => {
  const at = index.indexOf('src="hunt-timeline.js"');
  assert.ok(at > 0, "index.html does not load hunt-timeline.js");
  assert.ok(at < index.indexOf('src="main.js"'));
});

// ---- a play that fails must still leave a number ----------------------

function sliceBetween(startMarker, endMarker) {
  const a = main.indexOf(startMarker);
  assert.ok(a > 0, `gone from main.js: ${startMarker}`);
  const b = main.indexOf(endMarker, a);
  assert.ok(b > a, `gone from main.js: ${endMarker}`);
  return main.slice(a, b);
}

const GIVEUP = "function reportHuntGiveUp(";
const giveUpSrc = () => sliceBetween(GIVEUP, "\nfunction finishPlayTiming(");

function giveUp({ timeline, alreadyReported = false }) {
  const logs = [];
  const ctx = {
    huntTimeline: timeline,
    huntTimelineReported: alreadyReported,
    lastTtff: null,
    phaseLog: (line) => logs.push(String(line)),
    String, Math, Object, Number, JSON,
  };
  vm.runInNewContext(giveUpSrc() + "\nreportHuntGiveUp('failReasonNoSource');",
    vm.createContext(ctx), { timeout: 2000 });
  return { logs, ctx };
}

test("a play that finds nothing writes the timeline with its reason", () => {
  const now = clock();
  const tl = HUNT.createHuntTimeline(now);
  tl.mark("play");
  now.set(140);
  tl.mark("huntStart");
  tl.familyStart("cur:alpha");
  now.set(900);
  tl.familyEnd("cur:alpha", { streams: 0, state: "failed" });
  tl.familyStart("cur:beta");            // still running when it gave up
  now.set(1200);
  const { logs, ctx } = giveUp({ timeline: tl });
  // One give-up line plus the slowest families, including the one still
  // running when the play gave up: that is the family it was waiting on.
  assert.equal(logs.length, 3, logs.join(" | "));
  assert.match(logs[0], /^hunt-giveup /);
  assert.match(logs[0], /outcome=no-frame/);
  assert.match(logs[0], /reason=failReasonNoSource/);
  assert.match(logs[0], /reached=play,huntStart/,
    "the stages it actually reached must be named");
  assert.match(logs[0], /familiesRunning=1/);
  assert.match(logs[1], /^hunt-family name=cur:alpha ms=760 streams=0 state=failed/);
  assert.match(logs[2], /^hunt-family name=cur:beta ms=\? streams=0 state=running/);
  assert.equal(ctx.huntTimelineReported, true);
  assert.equal(ctx.lastTtff.huntOutcome, "failReasonNoSource");
  assert.ok(ctx.lastTtff.hunt, "the report must ride on the ttff record too");
});

test("the give-up line is written once, and never after a first frame", () => {
  const now = clock();
  const tl = HUNT.createHuntTimeline(now);
  tl.mark("play");
  const first = giveUp({ timeline: tl });
  assert.equal(first.logs.length, 1);
  const again = giveUp({ timeline: tl, alreadyReported: true });
  assert.equal(again.logs.length, 0, "a reported play must not log twice");
  const none = giveUp({ timeline: null });
  assert.equal(none.logs.length, 0, "no timeline, no line");
});

test("the failure screen is where the give-up line is written", () => {
  assert.ok(main.includes("reportHuntGiveUp(reasonKey || \"no-frame\");"),
    "paintPlayerFail must write the give-up line: it is the one funnel");
  assert.ok(main.includes("huntTimelineReported = true;"),
    "the first-frame report must mark the play as reported");
  assert.ok(main.includes("let huntTimelineReported = false;"));
  assert.ok(main.includes("huntTimelineReported = false;"),
    "each play starts unreported");
});

// ---- a verdict the app already made outranks the element's shrug ------

const ORCH = require("../src/orchestrator.js");

test("a category the app already decided beats the element's code 4", () => {
  // The ring showed play-enter, then cand-reject invalid-response for the
  // same candidate, then fail-attrib unsupported-format. The app contradicted
  // itself in two adjacent lines: the element's generic shrug overwrote a
  // verdict the app had already reached.
  assert.equal(ORCH.failureReasonCategory(
    { knownCategory: "invalid-response", errorCode: 4 }), "invalid-response");
  assert.equal(ORCH.failureReasonCategory(
    { knownCategory: "http-error", errorCode: 4 }), "http-error");
  // Without a known category the old behaviour stands: code 4 is the
  // generic fallback, not a finding.
  assert.equal(ORCH.failureReasonCategory({ errorCode: 4 }), "unsupported-format");
});

test("the failure path hands its known verdict to the classifier", () => {
  // The verdict is about a stream, and the object that carries it is not
  // always the object the player holds: the probe gate judges its own
  // candidate while playCtx holds another instance of the same stream. The
  // lookup is keyed by stream identity for exactly that reason, and the
  // first version of this fix (the candidate's own field only) did not take
  // effect on a real run because of it.
  assert.ok(main.includes("knownCategory: knownCategoryOf(failedCand)"),
    "failNext must pass the verdict it already has");
  assert.ok(main.includes("const failureCategoryByIdentity = new Map();"));
  assert.ok(main.includes("return `${workKey(playCtx.item, playCtx.episode)}|${identity}`;"),
    "the lookup must be per work and per stream identity");
  assert.ok(main.includes("if (k) failureCategoryByIdentity.set(k, category);"));
});

test("the proxy-header probe reaches the ring, not only crash.log", () => {
  assert.ok(main.includes("logEvent(probeLine); phaseLog(probeLine);"),
    "stream-probe must be in the ring: it is the line that names a refused candidate");
  // A fetch that never ran and a capture that said "unavailable" must not
  // look the same: the catch reaches the ring too, with its reason.
  assert.ok(main.includes('category=unavailable reason=${why}'),
    "a failed capture must say why it failed");
  assert.ok(main.includes('e?.name === "AbortError" ? "timeout-2500ms"'),
    "a fetch that never settles must not be silent either");
  assert.ok(main.includes("` hdr=${failure || \"-\"}`"));
  assert.ok(main.includes("` host=${hostOfUrl(cand.rawUrl || cand.url)}`"));
});

test("a candidate the app already rejected never reaches the player", () => {
  // The guard already exists in playCandidate: a candidate the app has
  // judged is skipped before the player is asked, keyed by stream identity,
  // which is what a probe verdict writes into the rejected set. What was
  // missing was not this guard but the attribution: the verdict could arrive
  // after play-enter, and then the element's code 4 was reported as
  // unsupported-format while the app's own verdict sat one line above it.
  assert.ok(main.includes(
    "} else if (!extra.manual && !extra.probePassed && providerRejected(stamped)) {"),
    "the play path must skip a candidate it has already rejected");
  assert.ok(main.includes("set.add(`id:${identity}`)"),
    "a probe verdict must be recorded by stream identity or the guard cannot see it");
  assert.ok(main.includes(
    'const identity = ORCH?.sourceIdentity ? ORCH.sourceIdentity(cand) : "";'),
    "the guard and the verdict must agree on identity");
});
