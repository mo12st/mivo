// v1.8.132: unified audio-aware commit, clean-only pin,
// Rust grace by cleanliness, catalog-normalize extraction.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");
const CATN = require("../src/catalog-normalize.js");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");

test("clean sub + dirty dub is not a clean dub", () => {
  const cleanOf = (c) => c.clean;
  const dub = (c, l) => c.audio === l;
  const st = ORCH.huntCommitState(
    [{ clean: "clean", audio: "ja" }, { clean: "dirty", audio: "en" }],
    "en", cleanOf, dub);
  assert.equal(st.bestCleanliness, "clean");
  assert.equal(st.dubCleanliness, "dirty");
  // clean original in hand: commit after dub grace, not 40ms,
  // and not held 2.5s for a clean dub that may never come.
  assert.equal(ORCH.huntShouldStop({ ...st, elapsedMs: 41 }), false);
  assert.equal(ORCH.huntShouldStop({ ...st, elapsedMs: 451 }), true);
});

test("clean dub commits fast, unknown dub waits, no dub waits grace", () => {
  const base = { count: 2, dubReady: true, bestCleanliness: "clean" };
  assert.equal(ORCH.huntShouldStop(
    { ...base, dubCleanliness: "clean", elapsedMs: 41 }), true);
  assert.equal(ORCH.huntShouldStop(
    { ...base, dubCleanliness: "unknown", elapsedMs: 451 }), false);
  assert.equal(ORCH.huntShouldStop(
    { ...base, dubCleanliness: "unknown", elapsedMs: 901 }), true);
  assert.equal(ORCH.huntShouldStop(
    { ...base, dubReady: false, dubCleanliness: null,
      elapsedMs: 41 }), false);
  assert.equal(ORCH.huntShouldStop(
    { ...base, dubReady: false, dubCleanliness: null,
      elapsedMs: 451 }), true);
  // dirty-only, no dub: full clean wait
  assert.equal(ORCH.huntShouldStop({ count: 1, dubReady: false,
    bestCleanliness: "dirty", dubCleanliness: null,
    elapsedMs: 1000 }), false);
  assert.equal(ORCH.huntShouldStop({ count: 1, dubReady: false,
    bestCleanliness: "dirty", dubCleanliness: null,
    elapsedMs: 2600 }), true);
});

test("no audio preference keeps legacy policy", () => {
  assert.equal(ORCH.huntShouldStop({ count: 1, elapsedMs: 41,
    bestCleanliness: "clean" }), true);
  assert.equal(ORCH.huntShouldStop({ count: 1, elapsedMs: 41,
    bestCleanliness: "dirty" }), false);
});

test("pin is never dirty on save and read (unknown pins, v1.8.136)", () => {
  const main = read("src/main.js");
  assert.match(main, /pinCleanliness === "dirty"\) return/);
  assert.match(main, /pin\.cleanliness === "dirty"\) return null/);
  assert.match(main, /sessionSeriesPin/);
});

test("rust grace is by cleanliness, not flat", () => {
  const rs = read("src-tauri/src/lib.rs");
  assert.match(rs, /fn grace_ms_for/);
  assert.match(rs, /fn stream_cleanliness_hint/);
  assert.match(rs, /grace_ms_for\(best_cleanliness\(&sub\), false\)/);
  assert.match(rs, /grace_ms_for\(\s*best_cleanliness\(&found\), dub_pending > 0\)/);
  assert.doesNotMatch(rs, /from_millis\(150\)/);
});

test("catalog-normalize module is pure and wired before main", () => {
  const item = CATN.cinemetaItem({ id: "tt0468569",
    name: "The Dark Knight", type: "movie", moviedb_id: "155",
    videos: [{ season: 1, episode: 2 }, { season: 1, episode: 1 }] },
    (eps) => eps.slice().sort((a, b) => a.episode - b.episode));
  assert.equal(item.tmdb_id, "155");
  assert.match(item.poster_url, /metahub\.space\/poster\/medium\/tt0468569/);
  assert.equal(item.episodes[0].episode, 1);
  assert.equal(CATN.cinemetaItem({ name: "no id" }), null);
  assert.equal(CATN.catalogUrl("https://x",
    { mediaType: "series", genre: "Action" }),
    "https://x/catalog/series/top/genre=Action.json");
  const html = read("src/index.html");
  assert.ok(html.indexOf('src="catalog-normalize.js"')
    < html.indexOf('src="main.js"'));
  assert.doesNotMatch(read("src/main.js"), /function cinemetaItem/);
});
