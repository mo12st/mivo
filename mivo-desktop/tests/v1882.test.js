// The hunt was the largest gap and one number hid three costs; the prep
// queue refused silently for 76 seconds; a rebuilt ctx re-offered a
// last-resort provider whose turn had already failed (v1.8.82).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");

test("the hunt interval is split into search, links and the push", () => {
  const t = O.createPlaybackTiming(() => 1000);
  for (const [stage, at] of [["click", 0], ["discoveryStart", 20],
      ["firstProvider", 700], ["firstSearch", 2400], ["firstLinks", 9100],
      ["firstStream", 9635], ["candidateSelected", 9700]])
    assert.equal(t.mark(stage, at), true);
  const r = t.report();
  // his 9635ms interval, now attributable
  assert.equal(r.gaps["firstProvider->firstSearch"], 1700);
  assert.equal(r.gaps["firstSearch->firstLinks"], 6700);
  assert.equal(r.gaps["firstLinks->firstStream"], 535);
  assert.equal(r.largest.stage, "firstSearch->firstLinks");
});

test("a missing stage does not invent a gap", () => {
  const t = O.createPlaybackTiming(() => 1000);
  t.mark("click", 0); t.mark("firstProvider", 500);
  t.mark("firstLinks", 4000); t.mark("firstStream", 4200);
  const r = t.report();
  assert.equal(r.gaps["firstProvider->firstLinks"], 3500);
  assert.equal(r.gaps["firstProvider->firstSearch"], undefined);
});

test("each provider's time is split into search and page", () => {
  const i = main.indexOf("searchMs=${searchMs}"); // settle line; the queued line comes first now
  assert.ok(i > 0, "no per-provider hunt line");
  const fn = main.slice(i - 200, i + 1200);
  assert.ok(fn.includes("searchMs=${searchMs}"), fn);
  assert.ok(fn.includes("linksMs=${linksMs}"), fn);
  assert.ok(fn.includes("pages=${pagesFetched}"), fn);
  // the marks that feed the ttff line are set in the hunt
  assert.ok(main.includes('run.timing?.mark("firstSearch")'));
  assert.ok(main.includes('run.timing?.mark("firstLinks")'));
});

test("the prep queue names what it is waiting on", () => {
  const i = main.indexOf("function drainPrefetchQueue() {");
  const fn = main.slice(i, i + 2800); // v1.8.88 decision wiring
  assert.ok(fn.includes("prep-drain-blocked reason=inflight"), fn);
  assert.ok(fn.includes("prep-drain-blocked reason=cushion"), fn);
  assert.ok(fn.includes("prep-drain work="), fn);
  assert.ok(fn.includes("waitedMs="), fn);
  // a queued prep remembers when it was queued
  assert.ok(main.includes("queuedAt: Date.now()"));
});

test("a last-resort failure survives the ctx that saw it", () => {
  // the ctx adopts the work's memory before the terminal test reads it
  const i = main.indexOf("playCtx.lastResortFailed = offered.failed;");
  assert.ok(i > 0, "the terminal branch still reads only the ctx");
  const terminal = main.indexOf("if (offered.has(provKey) && playCtx.lastResortFailed === provKey) {");
  assert.ok(terminal > i, "the work's memory must be adopted before the test");
  // the spend records it on the work's Set, and both out-of-region failure
  // sites do the same through the same per-work record
  assert.ok(main.includes("offered.failed = provKey;"));
  const sites = main.split(".failed =").length - 1;
  assert.ok(sites >= 3, `only ${sites} places record the failure per work`);
});

test("the first candidate says what actually arrived", () => {
  const i = main.indexOf("prep-first-candidate ms=");
  const fn = main.slice(i, i + 400);
  assert.ok(fn.includes("kind=${c.kind"), fn);
  assert.ok(fn.includes("state=unprobed"), fn);
});
