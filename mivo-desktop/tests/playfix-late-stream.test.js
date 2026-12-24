// Playfix: late extraction past the 10s ceiling must still play
// (GOT S1E1 / Attack S4E6 black), TMDB id resolves Cinemeta-first
// and warms in parallel, Vidrift extraction sends its own referer,
// and provider failures carry a reason instead of bare no-links.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8").replace(/\r\n/g, "\n");
const lib = fs.readFileSync(path.join(__dirname, "..", "src-tauri", "src", "lib.rs"), "utf8").replace(/\r\n/g, "\n");

test("extraction pending past ceiling keeps waiting, bounded", () => {
  const p = O.startDeadlinePlan({ elapsedMs: 12000, haveStream: false,
    remainingCandidates: 2, stalledMs: 6000 });
  assert.equal(p.action, "continue");
  assert.equal(p.why, "over-ceiling-extraction-pending");
  const dead = O.startDeadlinePlan({ elapsedMs: 31000, haveStream: false,
    remainingCandidates: 2, stalledMs: 6000 });
  assert.equal(dead.action, "give-up");
  const nobody = O.startDeadlinePlan({ elapsedMs: 12000, haveStream: false,
    remainingCandidates: 0, stalledMs: 6000 });
  assert.equal(nobody.action, "give-up");
});

test("hunt resolving empty hands over live late candidates", async () => {
  const got = await O.raceWithDeadline({
    hunt: Promise.resolve([]), live: () => [{ url: "late" }],
    plan: () => ({ action: "continue" }), tickMs: 5 });
  assert.deepEqual(got, [{ url: "late" }]);
});

test("TMDB id: Cinemeta first, warmed at hunt start", () => {
  const fn = main.slice(main.indexOf("async function tmdbIdFor"));
  assert.ok(fn.indexOf("moviedb_id") < fn.indexOf("query.wikidata.org"));
  assert.ok(main.includes("const tmdbWarm = tmdbIdFor(item)"));
  assert.ok(main.includes("const tmdb = await tmdbWarm;"));
});

test("Vidrift-class extractor sends its own referer", () => {
  assert.ok(lib.includes("requires_referer).unwrap_or(false)"));
  assert.ok(lib.includes("own_referer = url.to_string()"));
});

test("provider failure reason is logged, not swallowed", () => {
  assert.ok(main.includes("failReason = failReason ||"));
  assert.ok(main.includes("reason=${JSON.stringify(failReason)}"));
});
