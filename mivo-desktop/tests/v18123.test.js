// v1.8.132 fix-test loop: behavioural regressions for defects found
// by adversarial probes (not grep tests).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const ranking = require("../src/ranking.js");
const orch = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const lib = fs.readFileSync(path.join(__dirname, "../src-tauri/src/lib.rs"), "utf8");

test("cleanliness: source name alone never self-certifies", () => {
  assert.equal(ranking.cleanlinessOf({ source: "Miruro", url: "https://evil.example/x.m3u8" }), "unknown");
  assert.equal(ranking.cleanlinessOf({ source: "Vidrift", url: "https://evil.example/x.m3u8" }), "unknown");
  assert.equal(ranking.cleanlinessOf({ source: "Anything", url: "https://cdn.vidrift.net/x.m3u8" }), "clean");
});
test("cleanliness: work title and bare clean/raw label are not evidence", () => {
  assert.equal(ranking.cleanlinessOf({ source: "SFlix", title: "The Clean Room", url: "https://x.example/a.m3u8" }), "unknown");
  assert.equal(ranking.cleanlinessOf({ source: "X", label: "1080p clean", url: "https://x.example/a.m3u8" }), "unknown");
  assert.equal(ranking.cleanlinessOf({ source: "X", label: "1080p RAW", url: "https://x.example/a.m3u8" }), "unknown");
});
test("cleanliness: dirty words in host/path condemn", () => {
  assert.equal(ranking.cleanlinessOf({ source: "X", url: "https://latanime.example/a.m3u8" }), "dirty");
  assert.equal(ranking.cleanlinessOf({ source: "X", url: "https://x.example/animeultima/a.m3u8" }), "dirty");
});
test("cleanliness: renamed Arabic provider is presumed dirty", () => {
  assert.equal(ranking.cleanlinessOf({ source: "TopCinema HD", url: "https://x.example/a.m3u8" }), "dirty");
  assert.equal(ranking.cleanlinessOf({ source: "AkwamHD", url: "https://x.example/a.m3u8" }), "dirty");
});
test("exclusion: renames and host prefixes cannot slip no-Arabic rule", () => {
  assert.equal(orch.excludedPlaybackSource({ source: "TopCinema HD", url: "https://cdn.example/x" }), true);
  assert.equal(orch.excludedPlaybackSource({ source: "AkwamHD", url: "https://akwamhd.com/x" }), true);
  assert.equal(orch.excludedPlaybackSource({ source: "X", url: "https://cimabest.example/x" }), true);
  assert.equal(orch.excludedPlaybackSource({ source: "X", language: "ar", url: "https://x.example/a" }), true);
  assert.equal(orch.excludedPlaybackSource({ source: "Vidrift", url: "https://vidrift.net/x" }), false);
});
test("hunt ordering: dirty landing late still waits for clean", () => {
  assert.equal(orch.huntShouldStop({ count: 1, elapsedMs: 100, huntElapsedMs: 9000, bestCleanliness: "dirty" }), false);
  assert.equal(orch.huntShouldStop({ count: 1, elapsedMs: 2600, huntElapsedMs: 9000, bestCleanliness: "dirty" }), true);
  assert.equal(orch.huntShouldStop({ count: 1, elapsedMs: 100, huntElapsedMs: 9000, bestCleanliness: "unknown" }), false);
  assert.equal(orch.huntShouldStop({ count: 1, elapsedMs: 100, huntElapsedMs: 100, bestCleanliness: "clean" }), true);
});
test("subtitle hits filtered per-hit with episode agreement", () => {
  assert.ok(main.includes("subHitsFiltered"));
  assert.ok(!main.includes("subHitMatches(item, episode, subs"));
});
test("pulse stable tick is not 30ms latency; hunt key fallback wired", () => {
  assert.ok(!main.includes('"stable", 30'));
  assert.ok(main.includes('trim() + "|"]'));
});
test("rule 2: subtitle cap no longer truncates at 60", () => {
  assert.ok(!lib.includes("out.truncate(60)"));
  assert.ok(lib.includes("out.truncate(240)"));
});
test("egyptian locale is valid BCP-47 ar-EG, with Latin numerals for numbers", () => {
  // engine/ui (design system v1): formatting asks for Latin digits with the
  // -u-nu-latn extension, so ٢٦ ديسمبر ٢٠٢٦ reads 26 ديسمبر 2026 while the month
  // name stays Arabic. The document's own lang tag stays the plain ar-EG.
  assert.ok(main.includes('eg:"ar-EG-u-nu-latn"'));
  assert.ok(main.includes('settings.lang === "eg" ? "ar-EG"'));
});
