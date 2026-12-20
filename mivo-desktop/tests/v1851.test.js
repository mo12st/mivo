// v1.8.51: three defects from his two sessions of logs.
//
// 1. It played the wrong work and only noticed afterwards:
//    "prep-invalid provider=TopCinema category=wrong-work attempt=3/3"
//    followed by a source attempt that failed reason=wrong-work after
//    5121ms - a 494-second video played for a 96-minute film. The
//    duration evidence existed and the verdict was already reached; the
//    play path simply did not honour it, because the pre-play probe gate
//    deliberately skips candidates that already carry a failureCategory.
// 2. "rejection: TypeError: Cannot set properties of null (setting
//    'innerHTML')" twice: element lookups captured at player build
//    written from a tick that lands after the shell was replaced, and a
//    paint inside a .finally, which turns a DOM error into an unhandled
//    rejection.
// 3. A decode failure at position 5 after 24 seconds on an HLS
//    candidate: broken bytes were retried twice through media recovery
//    before another server was tried.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");

// ---------- 1. a rejected candidate never plays ----------
test("a candidate already stamped with a fatal failure is skipped, not played", () => {
  assert.match(main, /const fatal = stamped\?\.failureCategory\n\s+&& \(stamped\.failureCategory === "expired-url"\n\s+\|\| \(ORCH\?\.isNonTransientFailure/);
  assert.match(main, /logEvent\(`play-skip provider=/);
  // It moves on to the next candidate instead of showing a stranger.
  assert.match(main, /reason=probe-rejected index=\$/);
  assert.match(main, /return playCandidate\(next >= 0 \? next : idx \+ 1, extra\);/);
});

test("the categories that count as fatal are the non-transient ones", () => {
  for (const c of ["wrong-work", "invalid-response", "html-response",
    "unsupported-manifest"])
    assert.equal(O.isNonTransientFailure(c), true, c);
  // Transient ones still get their attempt: an expired URL is fixed by
  // the next hunt, and a stall is a network fact, not a verdict.
  assert.equal(O.isNonTransientFailure("expired-url"), false);
  assert.equal(O.isNonTransientFailure("stall-timeout"), false);
});

test("the duration evidence that produced the verdict still exists", () => {
  // The verdict is only possible because the probe reads a real
  // duration (moov for MP4, summed EXTINF for HLS).
  assert.match(read("src-tauri/src/lib.rs"), /#EXTINF:/);
  assert.match(read("src/orchestrator.js"), /category: "wrong-work"/);
});

// ---------- 2. no paint may run on a closed player ----------
test("the two unguarded element writes are guarded", () => {
  assert.match(main, /if \(!nextUpEl \|\| !nextInfo \|\| nextShown \|\| nextCancelled \|\| advancing\) return;/);
  assert.match(main, /if \(!sMenu \|\| !speedLabel\) return; \/\/ player closed under us/);
});

test("no paint inside a promise can become an unhandled rejection", () => {
  assert.match(main, /\.finally\(\(\) => \{ try \{ paintAudio\(\); \} catch \{ \/\* panel gone \*\/ \} \}\);/);
  assert.match(main, /try \{ probeSubs\(\)\.catch\(\(\) => \{ \/\* probe is best-effort \*\/ \}\); \}/);
  // The global handler still exists, so anything else is reported.
  assert.match(main, /window\.addEventListener\("unhandledrejection"/);
});

// ---------- 3. broken bytes fail over instead of recovering ----------
test("a fragment that will not parse or append fails over", () => {
  for (const details of ["bufferAppendError", "fragParsingError",
    "bufferAddCodecError", "decodeError"])
    assert.equal(O.decideHlsRecovery({ fatal: true, type: "mediaError", details }, {})
      .action, "failover", details);
  // A stalled buffer is still worth one media recovery.
  assert.equal(O.decideHlsRecovery({ fatal: true, type: "mediaError",
    details: "bufferStalledError" }, {}).action, "recoverMedia");
  // And a network hiccup still reloads first.
  assert.equal(O.decideHlsRecovery({ fatal: true, type: "networkError",
    details: "fragLoadError" }, {}).action, "startLoad");
});
