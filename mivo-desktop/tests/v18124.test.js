// v1.8.124: identity dedupe across feeds, PS5 dynamic focus
// backdrop, Control Center with real toggles.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");

test("tt and AniList copies of one work dedupe to one, ids preserved", () => {
  const d = ORCH.dedupeMedia([
    { id: "tt14167680", title: "Ranma 1/2", year: 2024, media_type: "series" },
    { id: "anilist:123", title: "Ranma ½", year: 2024, media_type: "series", mal_id: 99 },
  ]);
  assert.equal(d.length, 1);
  assert.equal(d[0].id, "tt14167680");
  assert.equal(d[0].mal_id, 99);
});

test("Ranma 1989 and 2024 stay separate works", () => {
  const d = ORCH.dedupeMedia([
    { id: "tt0094525", title: "Ranma 1/2", year: 1989, media_type: "series" },
    { id: "tt14167680", title: "Ranma 1/2", year: 2024, media_type: "series" },
  ]);
  assert.equal(d.length, 2);
});

test("derived Season 3 never canonicalises to its parent", () => {
  const parent = { id: "tt23703432", title: "The Apothecary Diaries", year: 2023, media_type: "series" };
  const s3 = { id: "anilist:456", title: "The Apothecary Diaries Season 3", year: 2026, media_type: "series", imdb_id: "tt23703432" };
  assert.notEqual(ORCH.canonicalMediaId(parent), ORCH.canonicalMediaId(s3));
  assert.equal(ORCH.dedupeMedia([parent, s3]).length, 2);
});

test("AniList copy with resolved imdb_id merges into the tt copy", () => {
  const d = ORCH.dedupeMedia([
    { id: "tt23703432", title: "The Apothecary Diaries", year: 2023, media_type: "series" },
    { id: "anilist:789", title: "The Apothecary Diaries", year: 2023, media_type: "series", imdb_id: "tt23703432", mal_id: 7 },
  ]);
  assert.equal(d.length, 1);
  assert.equal(d[0].mal_id, 7);
});

test("embed season comes from the hunt target, not raw S1 numbering", () => {
  const main = read("src/main.js");
  assert.match(main, /const target = huntTargetOf\(item, episode\);\s*\n\s*return srv\.tv\(id, target\.season \?\? episode\.season/);
  assert.match(main, /srv\.tv\(tmdb, target\.season \?\? episode\.season/);
});

test("year mismatch is a hard gate in title scoring", () => {
  const main = read("src/main.js");
  assert.match(main, /Math\.abs\(y - year\) > 3 && !seasonMarked\) return -Infinity/);
});

test("PS5 dynamic focus backdrop is wired, debounced, browsing only", () => {
  const main = read("src/main.js");
  const css = read("src/styles.css");
  const html = read("src/index.html");
  assert.match(html, /id="fbg-a"/);
  assert.match(main, /setFocusBackdropSoon\(cardItem\)/);
  assert.match(main, /NAV\.some\(\(\[k\]\) => k === view\)/);
  assert.match(css, /#fbg-a\.on,#fbg-b\.on\{opacity:\.20\}/);
  assert.match(css, /body\.reduce #fbg-a/);
});

test("Control Center toggles are real settings, not placeholders", () => {
  const main = read("src/main.js");
  assert.match(main, /data-a="cc"/);
  assert.match(main, /id="cc-menu"/);
  for (const k of ["uiSounds", "spotlightRotate", "autoplayNext", "skipIntro"])
    assert.ok(main.includes(`["${k}","${k}"]`), k);
  assert.match(main, /data-a="set-toggle" data-k="\$\{k\}"/);
});
