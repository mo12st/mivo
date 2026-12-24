// v1.7.9: CloudStream-style progressive hunt. His BoJack S2E3
// screenshot sat at 29.9s / 74 sources checked with no stream:
// every provider burned every query, guessed-domain plugins
// competed with the fast lane, and the tail flooded in at once.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("../src/main.js");
const rust = read("../src-tauri/src/lib.rs");
const O = require("../src/orchestrator.js");

test("query plan: foreground wave is small, rest is background", () => {
  const plain = ["bojack horseman", "bojack horseman 2 3", "bojack"];
  const dub = ["bojack horseman مدبلج", "bojack horseman dubbed"];
  const orig = O.huntQueryPlan(plain, dub, false);
  assert.deepEqual(orig.foreground, plain.slice(0, 2));
  // v1.8.45 supersedes the old shape: dub queries no longer ride at the
  // end of the background list (where a provider that had opened five
  // pages never reached them) - they are their own list, run by the
  // bounded dub pass.
  assert.deepEqual(orig.background, ["bojack"]);
  assert.deepEqual(orig.dub, dub);
  const chosen = O.huntQueryPlan(plain, dub, true);
  assert.deepEqual(chosen.foreground, [...dub, plain[0]]);
  assert.ok(chosen.background.includes(plain[1]));
  // No query is ever dropped or duplicated across the plan.
  const all = [...orig.foreground, ...orig.background, ...orig.dub];
  assert.equal(new Set(all).size, all.length);
});

test("lane targets stagger the tail, also behind playback", () => {
  const base = { fastLane: 5, tailAfterMs: 3500, startedAt: 1000 };
  assert.equal(O.huntLaneTargetMs({ ...base, index: 4 }), 1000);
  assert.equal(O.huntLaneTargetMs({ ...base, index: 5 }), 4500);
  assert.ok(O.huntLaneTargetMs({ ...base, index: 15 })
    > O.huntLaneTargetMs({ ...base, index: 6 }));
  // Stream found at t=2000: tail slot 6 waits behind playback,
  // it does not fire into the first segment.
  const behind = O.huntLaneTargetMs(
    { ...base, index: 6, firstStreamAt: 2000 });
  assert.ok(behind >= 4500);
  assert.ok(O.huntLaneTargetMs({ ...base, index: 20, firstStreamAt: 2000 })
    > behind);
});

test("hunt wiring: budget, guessed deferral, workers, embed race", () => {
  assert.ok(main.includes("huntQueryPlan(plainQueries, dubQueries, dubChosen)"));
  assert.ok(main.includes("queryPlan.background"));
  assert.ok(main.includes("Date.now() - run.startedAt > 7000"));
  assert.ok(main.includes("Array.from({ length: 4 }, (_, i) => extWorker(i))"));
  assert.ok(main.includes("ext.guessed ? 1 : 2"));
  // IMDb-keyed servers need no search: four race at t=0 for
  // movie/TV; anime episodes defer all but the TMDB-keyed head.
  assert.ok(main.includes("await laneGate(i, animeEp ? 1 : 4, animeEp ? 6000 : 1800)"));
  // Foreground cap is 20s, not the 30s spinner in his screenshot.
  assert.ok(main.includes("Math.max(20000, (run.playDeadlineAt || 0) - t0)"));
  assert.ok(!main.includes("Date.now() + 30000"));
  assert.ok(main.includes("hunt-plan providers="));
});

test("rust: connect timeout units, template stagger, retry policy", () => {
  assert.ok(rust.includes("connect_timeout(Duration::from_millis(2500))"));
  assert.ok(!rust.includes("connect_timeout(Duration::from_secs(2500))"));
  assert.ok(rust.includes("400 + (tpl_idx as u64 - 1) * 500"));
  assert.ok(rust.includes("fn fetch_error_retryable"));
  assert.ok(rust.includes("fetch_retry_only_for_dropped_connections"));
});
