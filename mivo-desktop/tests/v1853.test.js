// v1.8.53: the playback loop advances by provider, not by index.
//
// His live log, two sessions on one title:
//   attempt 1 idx=0 TopCinema hls  stall 7054ms firstFrame=0
//   attempt 2 idx=1 Lodynet  direct unsupported-format 2116ms
//   attempt 3 idx=0 TopCinema again stall 7038ms
//   then probe-reject TopCinema wrong-work, Lodynet invalid-response,
//   "All servers failed" - at attempt 3 of 20, with 5 candidates.
// The loop advanced by index, ignored the probe's own verdicts, came
// back around to a provider it had already burned, and declared failure
// long before its attempt budget was spent.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");

// ---------- one attempt per distinct provider ----------
test("a provider is remembered as tried, and the next one is chosen", () => {
  assert.match(main, /const noteProviderTried = \(cand\) => \{/);
  assert.match(main, /playCtx\.triedProviders\.add\(providerKeyOf\(cand\)\)/);
  assert.match(main, /function firstUntriedIdx\(\) \{/);
  assert.match(main, /if \(!tried \|\| !tried\.has\(providerKeyOf\(c\)\)\) return i;/);
});

test("the failure path advances to an untried provider before the next index", () => {
  const fail = main.slice(main.indexOf("function failNext(opts, reason"),
    main.indexOf("function openCandidateSheet"));
  assert.ok(fail.includes("const untried = firstUntriedIdx();"),
    "failover does not look for an untried provider");
  assert.ok(fail.indexOf("firstUntriedIdx()") < fail.indexOf("opts.candIdx + 1 < opts.candidates.length"),
    "the index walk still comes first");
});

test("a provider already tried is skipped in favour of an untried one", () => {
  // v1.8.88: the skip is guarded so the probe gate's re-entry plays
  assert.match(main, /if \(!extra\.manual && !extra\.probePassed && playCtx\.triedProviders\?\.has\(provKey\)\) \{/);
  assert.match(main, /logEvent\(`play-skip provider=\$\{provKey\} reason=already-tried`/);
});

// ---------- a probe verdict is final for the session ----------
test("a probe-rejected provider is never re-entered", () => {
  assert.match(main, /const rejectedProviders = new Map\(\); \/\/ workKey -> Set\(providerKey\|id:identity\)/);
  assert.match(main, /function markProviderRejected\(item, episode, cand, category\)/);
  assert.match(main, /logEvent\(`play-skip provider=\$\{provKey\} reason=probe-rejected/);
  // Fed from both places that reach a verdict.
  assert.match(main, /markProviderRejected\(ctx\.item, ctx\.episode, gateCand, verdict\.category\);/);
  assert.match(main, /if \(playCtx\) markProviderRejected\(playCtx\.item, playCtx\.episode, cand, verdict\.category\);/);
});

test("a non-media answer never becomes a stream attempt", () => {
  // The probe already classifies JSON/HTML as invalid (v1.8.27), and a
  // candidate it rejected is now skipped before the player sees it.
  for (const cat of ["invalid-response", "html-response"])
    assert.equal(O.probeVerdict({ category: cat }, {}, {}).state, "invalid", cat);
  assert.match(main, /if \(!extra\.manual && !extra\.probePassed && providerRejected\(stamped\)\) \{/);
});

// ---------- a repeat offender gets a short window ----------
test("a provider that already failed does not get the full startup window", () => {
  assert.equal(O.stallTimeoutMs({ phase: "startup", alternatives: true, repeated: true }), 2500);
  assert.equal(O.stallTimeoutMs({ phase: "startup", alternatives: true }), 7000);
  assert.equal(O.stallTimeoutMs({ phase: "playback", alternatives: true, repeated: true }), 5000);
  assert.match(main, /repeated: !!playCtx\?\.triedProviders\?\.has\(providerKeyOf\(/);
});

// ---------- the budget is not abandoned early ----------
test("the attempt budget is untouched by this change", () => {
  // Failure is still gated by the session policy, and the untried walk
  // happens before that gate can end the session.
  assert.match(main, /playCtx\.session\.attempts >= playCtx\.session\.policy\.maxAttempts/);
});

// ---------- a preference may never empty the list ----------
const R = require("../src/ranking.js");
const rankWith = (groupOn) => R.createRanking({
  visible: (l) => l,
  isNonTransientFailure: () => false,
  qScore: (c) => c.q || 0,
  qNum: (c) => c.qualityNum || 0,
  bwBps: () => 0,
  serverScore: () => 0,
  dubMatch: () => false,
  formatPenalty: () => 0,
  interleaveByHost: null,
  hostOf: (c) => c.host || "",
  groupRank: (name) => (groupOn && R.groupRank ? R.groupRank(name) : 0),
}).rankCandidates;

test("a title with only a dub still yields every candidate", () => {
  // His rule: a dub is only ever chosen in the player, so ranking may
  // order a dub below an original but must never drop one.
  const list = [
    { id: "a", q: 1080, audio: "ar" },
    { id: "b", q: 720, audio: "ar" },
  ];
  const out = rankWith(false)(list, "", null, "ar");
  assert.equal(out.length, 2);
  assert.deepEqual(out.map((c) => c.id).sort(), ["a", "b"]);
});

test("foreign-first cannot empty the list of Arabic sources", () => {
  const list = [
    { id: "a", q: 1080, source: "Akwam", audio: "original" },
    { id: "b", q: 720, source: "Aflaam", audio: "original" },
    { id: "c", q: 480, source: "Lodynet", audio: "original" },
  ];
  for (const on of [false, true]) {
    const out = rankWith(on)(list, "", null, "");
    assert.equal(out.length, 3, `grouping=${on} dropped candidates`);
  }
});

test("the ordering is a setting, off by default", () => {
  assert.match(main, /providerOrder: "reliability",/);
  assert.match(main, /groupRank: \(name\) => \(settings\.providerOrder === "foreign-first"/);
  assert.match(main, /sSelect\("providerOrder", \[\["reliability", t\("providerOrderReliability"\)\],/);
});

test("a skip can never leave nothing to play", () => {
  assert.match(main, /const others = \(playCtx\.candidates \|\| \[\]\)\n\s+\.filter\(\(c, i\) => i !== idx && !providerRejected\(c\)\)\.length;/);
  // v1.8.60 superseded the direct offer: last-resort now checks whether
  // this provider already had its one turn before offering it again, so
  // the offer sits behind that check. The escape hatch itself stands.
  assert.match(main, /if \(others === 0 && !extra\.probePassed && !extra\.manual\) \{/);
  // v1.8.65: the offer now records the attempt it is about to make
  // (lastResortOffer) between the add and the log line, so the escape
  // hatch's own line moved two statements down.
  // v1.8.69 added the per-session spend record between the two, so the
  // offer is now three statements; the escape hatch is unchanged.
  assert.match(main, /offered\.add\(provKey\);/);
  assert.match(main, /playCtx\.lastResortOffer = \{ provKey, idx, at: Date\.now\(\) \};/);
  assert.match(main, /logEvent\(`play-last-resort provider=/);
});
