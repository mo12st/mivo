// v1.8.130 full sweep: click-swallowing panel repaints, Pulse
// wiring into ranking, clipping fixes, design skills depth.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("../src/main.js");
const css = read("../src/styles.css");

test("audio/quality panels repaint only on signature change", () => {
  assert.match(main, /box\.__sig !== html/);
  assert.match(main, /qMenu\.__sig !== html/);
  assert.match(main, /box\.__sig !== audioHtml/);
  // the 2s timer itself stays: late candidates still appear live
  assert.match(main, /asTimer = setInterval/);
});

test("pulse profiles feed serverScore, bounded, never a ban", () => {
  assert.match(main, /PULSE\.profileScore\(prof\) - 0\.5\) \* 120/);
  assert.match(main, /prof\.ok \+ prof\.fail\) >= 2/);
});

test("card caption clamp clips and rail headings can shrink", () => {
  assert.match(css, /\.mc \.cap b\{overflow:hidden/);
  assert.match(css, /\.rail \.rh h2\{min-width:0/);
  assert.match(css, /\.mc \.poster,\.tc \.poster\{transition:transform var\(--motion-med\)/);
});

test("ten design skills carry mivo names and real principles", () => {
  const root = path.join(__dirname, "../../.agents/skills");
  const names = ["visual-art-direction", "design-system-mastery",
    "premium-interaction-design", "entertainment-art-direction",
    "motion-design-director", "ux-architecture",
    "senior-design-critic", "desktop-responsive-design",
    "accessibility-design", "entertainment-product-specialist"];
  for (const n of names) {
    const body = fs.readFileSync(path.join(root, n, "SKILL.md"), "utf8");
    assert.match(body, new RegExp(`name: mivo-${n}`), n);
    assert.match(body, /## Principles/, n);
    assert.match(body, /MIVO_DESIGN_BIBLE/, n);
    assert.ok(body.split("\n").length > 25, n + " not a stub");
  }
});

const ORCH = require("../src/orchestrator.js");
const RANK = require("../src/ranking.js");

test("dirty first stream waits bounded, clean commits at once", () => {
  assert.equal(ORCH.huntShouldStop({ count: 1, elapsedMs: 41,
    bestCleanliness: "clean" }), true);
  assert.equal(ORCH.huntShouldStop({ count: 1, elapsedMs: 41,
    bestCleanliness: "dirty", huntElapsedMs: 500 }), false);
  assert.equal(ORCH.huntShouldStop({ count: 1, elapsedMs: 2600,
    bestCleanliness: "dirty", huntElapsedMs: 3000 }), true);
  // v1.8.130: cap runs from first stream, not hunt start
  assert.equal(ORCH.huntShouldStop({ count: 1, elapsedMs: 100,
    bestCleanliness: "dirty", huntElapsedMs: 6500 }), false);
  assert.equal(ORCH.huntShouldStop({ count: 1, elapsedMs: 100,
    bestCleanliness: "unknown", huntElapsedMs: 500 }), false);
  assert.equal(ORCH.huntShouldStop({ count: 1, elapsedMs: 950,
    bestCleanliness: "unknown", huntElapsedMs: 1500 }), true);
});

test("verified-clean is host equality, arabic cannot self-certify", () => {
  assert.equal(RANK.cleanlinessOf({ source: "SFlix",
    url: "https://evil.example/vidrift/x.m3u8" }), "unknown");
  assert.equal(RANK.cleanlinessOf({ source: "x",
    url: "https://cdn.vidrift.net/x.m3u8" }), "clean");
  assert.equal(RANK.cleanlinessOf({ source: "akwam",
    label: "1080p clean" }), "dirty");
});

test("subtitle cap and short-title gate keep real tracks", () => {
  const lib = read("../src-tauri/src/lib.rs");
  assert.ok(!lib.includes("out.truncate(20)"));
  assert.match(main, /subHitsFiltered/);
  assert.match(read("../src/orchestrator.js"), /"tmdb_id", "nativeTitle"/);
});
