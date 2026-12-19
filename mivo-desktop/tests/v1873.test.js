// A duplicate offer joins the attempt in flight; only a failed one spends
// the turn (v1.8.73).
//
// v1.8.71 spent the last-resort turn whenever a second offer for the same
// provider arrived inside five seconds. His 1.8.71 log shows what that did
// to playback - four sessions, each terminated within a second of the
// offer, with the second offer arriving 132ms, 1029ms, 526ms and 1507ms
// after the first:
//   02:34:59.474 play-last-resort MyCima index=0
//   02:34:59.606 play-last-resort-loop since=132ms -> play-terminal
// A duplicate offer while the first is still starting is not a repeat.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");
const ORCH = require("../src/orchestrator.js");

const START = "if (!playCtx.lastResortOffers) playCtx.lastResortOffers = new Map();";
const END = "if (offered.has(provKey) && playCtx.lastResortFailed === provKey) {";

// the guard itself, lifted out of playCandidate so it can be driven
// v1.8.82: the guard now records a spent turn on the work's own offer Set
// (`offered.failed`), because the marker on the ctx did not survive a
// rebuilt ctx. The harness passes that Set in, as playCandidate has it.
const guard = () => {
  const a = main.indexOf(START);
  const b = main.indexOf(END);
  assert.ok(a > 0 && b > a, "the re-offer guard is not where it was");
  const src = main.slice(a, b);
  return new Function("playCtx", "provKey", "offered", "logEvent",
    "LAST_RESORT_OFFER_LIVE_MS", "LAST_RESORT_OFFER_WINDOW_MS",
    "ORCH", "stamped",
    `${src}\nreturn "offered";`);
};

const run = (prev, now = Date.now()) => {
  const lines = [];
  const playCtx = { lastResortOffers: new Map([["TopCinema", prev]]) };
  // the per-work record: the Set playCandidate gets from
  // lastResortOfferedFor(workKey(...)) and that survives a rebuilt ctx
  const offered = new Set(["TopCinema"]);
  const fn = guard();
  const out = fn(playCtx, "TopCinema", offered, (l) => lines.push(l), 8000, 5000,
    ORCH, { url: "https://cdn.example/v/a.mp4", source: "TopCinema" });
  return { out, playCtx, offered, lines, now };
};

test("a duplicate offer while the first is starting joins it", () => {
  const r = run({ at: Date.now() - 100, live: true });
  assert.equal(r.out, undefined, "the duplicate was not treated as a join");
  assert.equal(r.playCtx.lastResortFailed, undefined,
    "a duplicate offer spent the turn");
  assert.match(r.lines.join(" "), /play-last-resort-dup .*action=join/);
  assert.doesNotMatch(r.lines.join(" "), /action=spend/);
});

test("the same duplicate at 1.5 seconds is still a join", () => {
  // his TopCinema repeat at 02:35:57.300 -> 02:35:58.329
  const r = run({ at: Date.now() - 1029, live: true });
  assert.equal(r.out, undefined);
  assert.equal(r.playCtx.lastResortFailed, undefined);
});

test("an offer that already failed and comes back inside the window spends it", () => {
  const r = run({ at: Date.now() - 1200, live: false });
  assert.equal(r.out, "offered");
  assert.equal(r.playCtx.lastResortFailed, "TopCinema");
  // v1.8.82: and the work keeps the record, so a rebuilt ctx re-offers
  // nothing - it reads this and terminates instead
  assert.equal(r.offered.failed, "TopCinema");
  assert.match(r.lines.join(" "), /reason=after-failure action=spend/);
});

test("an offer that never reported back is a fresh offer, and it says so", () => {
  // a live offer past the join deadline means the attempt is gone; that is
  // a new offer, not a repeat - but it is logged rather than silent.
  const r = run({ at: Date.now() - 9000, live: true });
  assert.equal(r.out, "offered");
  assert.equal(r.playCtx.lastResortFailed, undefined);
  assert.match(r.lines.join(" "), /play-last-resort-stale .*action=reoffer/);
});

test("an old offer outside the window is not a loop at all", () => {
  const r = run({ at: Date.now() - 6000, live: false });
  assert.equal(r.out, "offered");
  assert.equal(r.playCtx.lastResortFailed, undefined);
});

test("no previous offer at all is a plain offer", () => {
  const lines = [];
  const playCtx = { lastResortOffers: new Map() };
  assert.equal(guard()(playCtx, "MyCima", new Set(), (l) => lines.push(l),
    8000, 5000, ORCH, { url: "https://cdn.example/v/b.mp4" }), "offered");
  assert.equal(playCtx.lastResortFailed, undefined);
  assert.equal(lines.length, 0);
});

test("the duplicate path returns before anything can terminate the work", () => {
  const a = main.indexOf(START);
  const dup = main.indexOf("action=join", a);
  const terminal = main.indexOf(END, a);
  const add = main.indexOf("offered.add(provKey);", a);
  assert.ok(dup > 0 && dup < terminal, "the join is not before the terminal check");
  const between = main.slice(dup, terminal);
  assert.match(between, /return;/, "the join does not return");
  assert.ok(add > terminal, "the offer is recorded before the guard runs");
});

test("an offer is recorded live and settled by every ending", () => {
  assert.match(main, /lastResortOffers\.set\(provKey, \{ at: Date\.now\(\), live: true,/);
  // the probe gate rejection
  const gate = main.slice(main.indexOf("play-last-resort-spent"), main.indexOf("play-last-resort-spent") + 400);
  assert.ok(gate.length > 0);
  // every ending clears live: failure, gate rejection, and a real first frame
  const clears = main.split("if (rec) rec.live = false;").length - 1;
  assert.ok(clears >= 2, `only ${clears} failure paths settle the offer`);
  assert.match(main, /function markLastResortOfferSettled\(cand\)/);
  assert.match(main, /markLastResortOfferSettled\(opts\.candidates\?\.\[opts\.candIdx\]\)/);
});

test("the two windows are named constants, not literals in the condition", () => {
  assert.match(main, /const LAST_RESORT_OFFER_LIVE_MS = 8000;/);
  assert.match(main, /const LAST_RESORT_OFFER_WINDOW_MS = 5000;/);
  assert.match(main, /sinceOffer < LAST_RESORT_OFFER_LIVE_MS/);
  assert.match(main, /sinceOffer < LAST_RESORT_OFFER_WINDOW_MS/);
});
