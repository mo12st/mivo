// A recovered attempt must not be marked stale again (v1.8.69), and a
// last-resort turn must stay spent across a rebuilt session.
//
// His log: play-late-recovery provider=TopCinema attempt=...a1 at
// 01:30:51.867, selected playing firstFrame=1 at .887, then the SAME
// attempt logged result=stale reason=playing at 01:30:54.509, and
// 01:30:59 play-terminal last-resort-exhausted.
//
// Cause: attemptIsLive() asks the session as well as the player, and the
// recovery only restored the player's copy - so the session still called
// that attempt replaced and the next playing event was thrown away.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "..", "src/main.js"), "utf8")
  .replace(/\r\n/g, "\n");

test("recovery restores the session's attempt, not just the player's", () => {
  const i = main.indexOf("function recoverLateAttempt(opts) {");
  assert.ok(i > 0);
  const fn = main.slice(i, main.indexOf("function logStaleEvent", i));
  assert.match(fn, /playCtx\.session\.currentAttemptId = opts\.attemptId;/,
    "the session copy is not restored, so the next event reads as stale");
  assert.match(fn, /playCtx\.recoveredAttempts\.add\(opts\.attemptId\);/);
});

test("a recovered attempt owns playback until someone else takes it", () => {
  const i = main.indexOf("function attemptIsLive(opts) {");
  const fn = main.slice(i, i + 1200);
  assert.match(fn, /playCtx\.recoveredAttempts\?\.has\(opts\.attemptId\)/);
  assert.match(fn, /&& !playCtx\.session\?\.currentAttemptId/);
  assert.match(fn, /&& !playCtx\.currentAttemptId\)/);
  // and the re-take is written back to both copies
  assert.match(fn, /playCtx\.currentAttemptId = opts\.attemptId;/);
  assert.match(fn, /playCtx\.session\.currentAttemptId = opts\.attemptId;/);
});

test("a superseded recovered attempt is still stale", () => {
  // the guard only fires while nobody else holds the slot; a new attempt
  // id in either copy must win, which is what the condition checks
  const i = main.indexOf("function attemptIsLive(opts) {");
  const fn = main.slice(i, i + 1200);
  assert.match(fn, /return opts\.attemptId === playCtx\.currentAttemptId/);
});

test("the spent last-resort turn survives a rebuilt session", () => {
  assert.match(main, /if \(playCtx\.lastResortSpent\?\.has\?\.\(provKey\)\) offered\.add\(provKey\);/);
  assert.match(main, /playCtx\.lastResortSpent\.add\(provKey\);/);
});

test("the hls no-bits throw is counted, not uncaught", () => {
  // hls.js can throw this outside its own error path; it reached him as
  // an Uncaught Error at 01:30:26.109. The guard is deliberately narrow.
  const i = main.indexOf('msg.includes("no bits available")');
  assert.ok(i > 0, "no guard for the hls.js throw");
  const fn = main.slice(i - 500, i + 900);
  assert.match(fn, /if \(typeof playCtx === "undefined" \|\| !playCtx\) return;/);
  assert.match(fn, /document\.querySelector\("#p-video"\)/);
  assert.match(fn, /if \(!video\) return;/);
  assert.match(fn, /hls-fragment-nobits provider=/);
  assert.match(fn, /attempt=/);
  // a stream that already has a frame is not killed over one fragment
  assert.match(fn, /if \(!playCtx\.session\?\.confirmed\) failOnce\(\{ fragment: true \}\);/);
});
