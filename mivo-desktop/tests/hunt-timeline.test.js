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
