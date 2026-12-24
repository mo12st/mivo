// A stream that starts just after its attempt was declared dead is not a
// stale event - it is the only working stream we have.
//
// His log, second play of 1x1, gen=2:
//   attempt 2/20 idx=1 direct stage=playback result=fail
//     reason=stall-timeout ms=2517
//   attempt 2/20 idx=1 direct result=stale reason=playing ms=4389
//     position=- stale=1 rejected=1
//   ... the same line again at ms=8940, then fresh-hunt, last-resort and
//   "All servers failed for this title."
// The media came alive 1.9s after the watchdog gave up on it, and the
// working stream was discarded as stale.
//
// v1.8.61: a `playing` for an attempt that died of stall-timeout is
// taken back while nothing has confirmed a first frame, and only then.
// A stale event still records nothing: it never reaches recordServer or
// failOnce, so it cannot count toward the breaker or toward exhausting
// the list.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "..", "src/main.js"), "utf8")
  .replace(/\r\n/g, "\n");

test("a late playing recovers a stall-failed attempt", () => {
  const i = main.indexOf("function recoverLateAttempt(opts) {");
  assert.ok(i > 0, "no late-recovery helper");
  const fn = main.slice(i, main.indexOf("function logStaleEvent", i));
  assert.match(fn, /if \(playCtx\.session\?\.confirmed\) return false;/,
    "recovery must stop once a first frame is confirmed");
  assert.match(fn, /died\.category && died\.category !== "stall-timeout"/,
    "only a stall failure may be taken back");
  assert.match(fn, /playCtx\.currentAttemptId = opts\.attemptId;/);
  assert.match(fn, /play-late-recovery provider=/);
});

test("the playing handler asks for recovery before calling it stale", () => {
  const i = main.indexOf("if (!attemptIsLive(opts) && !recoverLateAttempt(opts)) {");
  assert.ok(i > 0, "the playing handler does not try recovery");
  const after = main.slice(i, i + 300);
  assert.match(after, /logStaleEvent\(opts, "playing"\)/,
    "the stale branch must still be there after recovery is refused");
});

test("a failed attempt leaves its cause behind for the check", () => {
  assert.match(main, /playCtx\.lastFailedAttempt = \{ id: deadAttemptId, category \};/);
});

test("a stale event records no failure", () => {
  const i = main.indexOf("function logStaleEvent(opts, event) {");
  const fn = main.slice(i, i + 1400);
  assert.doesNotMatch(fn, /recordServer\(/);
  assert.doesNotMatch(fn, /failOnce\(/);
});
