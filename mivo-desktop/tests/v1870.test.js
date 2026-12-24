// The last-resort turn terminates for every terminal category (v1.8.70).
//
// His log, 1.8.66: from 01:39:04 to 01:42:01 the app re-offered
// Pencurimovie's last-resort turn roughly eighteen times -
//   play-last-resort Pencurimovie index=0
//   probe-reject ... category=invalid-response attempt-spent=0
// and the offer again, with no backoff and no count.
//
// Cause: the probe gate rejected without ever reaching failOnce, and
// failOnce was the only place that set lastResortFailed - so the
// rejection spent no turn, and the guard that stops a second offer for
// the same provider was never armed.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "..", "src/main.js"), "utf8")
  .replace(/\r\n/g, "\n");

test("a last-resort candidate plays at once and its failure spends the turn", () => {
  // Validation no longer gates the start, so there is no probe rejection
  // that can re-offer the same turn without an attempt: the candidate
  // reaches the player, and failNext settles the offer on failure.
  assert.ok(!main.includes("attempt-spent=0"));
  assert.ok(main.includes("void validateBehindPlay(playCtx);"));
  const fail = main.slice(main.indexOf("function failNext("),
    main.indexOf("function failNext(") + 6000);
  assert.match(fail, /playCtx\.lastResortFailed = playCtx\.lastResortOffer\.provKey;/);
  assert.match(fail, /play-last-resort-failed/);
});

test("background invalid verdicts cover every category, not a chosen few", () => {
  const v = main.slice(main.indexOf("async function validateBehindPlay(ctx)"),
    main.indexOf("function playCandidate(idx"));
  assert.match(v, /verdict\.state === "invalid"/);
  assert.doesNotMatch(v, /verdict\.category ===/,
    "a category filter here would let terminal tail candidates loop again");
  assert.match(v, /markProviderRejected\(ctx\.item, ctx\.episode, cand, verdict\.category\);/);
});

test("a second offer inside five seconds is a loop, not a retry", () => {
  // v1.8.72 supersedes the single-slot shape: the offer is tracked per
  // provider, because one slot missed the repeat whenever another
  // provider was offered between the two.
  // v1.8.73 supersedes the record and the condition: the entry is
  // {at, live}, a duplicate while the first offer is live JOINS it, and
  // only an offer that has already ended can be spent as a loop.
  const i = main.indexOf("const prevOffer = playCtx.lastResortOffers.get(provKey)");
  assert.ok(i > 0, "no re-offer guard");
  const fn = main.slice(i - 300, i + 2600);
  assert.match(fn, /play-last-resort-dup/);
  assert.match(fn, /action=join/);
  assert.match(fn, /prevOffer\.live && sinceOffer < LAST_RESORT_OFFER_LIVE_MS/);
  assert.match(fn, /!prevOffer\.live && sinceOffer < LAST_RESORT_OFFER_WINDOW_MS/);
  assert.match(fn, /play-last-resort-loop/);
  assert.match(fn, /reason=after-failure action=spend/);
  assert.match(fn, /playCtx\.lastResortFailed = provKey;/);
});

test("a probe slot held too long is released, not waited on forever", () => {
  // v1.8.88 supersedes the single slot this pinned: the slot is a map with
  // three places and a 4000ms bound, so a held slot is reclaimed by the next
  // preparation that asks instead of blocking every one behind it.
  const i = main.indexOf("prep-probe-slot-stale");
  assert.ok(i > 0, "no bound on a probe slot");
  const fn = main.slice(i - 900, i + 200);
  assert.match(fn, /if \(held >= PREP_PROBE_BOUND_MS\) \{/);
  assert.match(fn, /prepProbeSlots\.delete\(k\);/);
  assert.match(main, /const PREP_PROBE_BOUND_MS = 4000;/);
  assert.match(main, /const PREP_PROBE_MAX = 3;/);
});

test("the probe wait is split into discovery and slot time", () => {
  // one number cannot say what set the wait; his reading was 50111ms
  const i = main.indexOf("prep-probe provider=");
  const fn = main.slice(i, i + 600);
  assert.match(fn, /poolAtMs=/);
  assert.match(fn, /slotWaits=/);
  assert.match(main, /if \(!prep\.poolAt\) prep\.poolAt = Date\.now\(\);/);
});

test("the probe wait past twelve seconds is logged and does not grow", () => {
  const i = main.indexOf("prep-probe-overdue");
  assert.ok(i > 0, "no overdue log for the preparation probe");
  const fn = main.slice(i - 700, i + 500);
  assert.match(fn, /probeT0 - prep\.startedAt > 12000/);
  assert.match(fn, /const overdue = /);
});

test("one fresh hunt per work, shared by every session that needs it", () => {
  assert.match(main, /const freshHuntRuns = new Map\(\);/);
  const i = main.indexOf("const huntFresh = () =>");
  assert.ok(i > 0, "fresh hunt not extracted for sharing");
  const fn = main.slice(i, i + 1400);
  assert.match(fn, /const priorHunt = freshHuntRuns\.get\(huntKey\);/);
  assert.match(fn, /Date\.now\(\) - priorHunt\.at < 10000/);
  assert.match(fn, /fresh-hunt-join/);
  assert.match(fn, /freshHuntRuns\.set\(huntKey, \{ at: Date\.now\(\), promise: sharedHunt \}\);/);
});

test("a joined hunt still filters against its own known set", () => {
  // six sessions share the hunt, but each still drops what it already
  // had, so a shared result cannot replay a URL a session moved past
  const i = main.indexOf("sharedHunt\n      .then(async (fresh) => {");
  assert.ok(i > 0);
  const fn = main.slice(i, i + 900);
  assert.match(fn, /ORCH\.freshHuntNew\(fresh, known\)/);
});
