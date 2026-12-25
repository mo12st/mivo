// Owner plate direction (2026-12-24): layout from the screenshots,
// numbers and rows only from real loaded/source data.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const C = require("../src/companies.js");
const CATN = require("../src/catalog-normalize.js");

const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");

test("company reverse query requires the exact Q-id and P272", () => {
  assert.equal(C.companyWorksQuery("Marvel Studios", "en"), null);
  const q = C.companyWorksQuery("Q229390", "ar");
  assert.match(q, /\?work wdt:P272 wd:Q229390/);
  assert.match(q, /bd:serviceParam wikibase:language "ar,en"/);
});

test("company works parse dedupes, classifies, and drops unusable rows", () => {
  const rows = C.parseCompanyWorks({ results: { bindings: [
    { work: { value: "http://www.wikidata.org/entity/Q1" },
      workLabel: { value: "Film A" }, imdb: { value: "tt0000001" },
      type: { value: "http://www.wikidata.org/entity/Q11424" },
      date: { value: "2020-01-01T00:00:00Z" } },
    { work: { value: "http://www.wikidata.org/entity/Q1" },
      workLabel: { value: "Film A" }, imdb: { value: "tt0000001" },
      type: { value: "http://www.wikidata.org/entity/Q11424" } },
    { work: { value: "http://www.wikidata.org/entity/Q2" },
      workLabel: { value: "Series B" }, imdb: { value: "tt0000002" },
      type: { value: "http://www.wikidata.org/entity/Q5398426" },
      date: { value: "2024-01-01T00:00:00Z" } },
    { work: { value: "http://www.wikidata.org/entity/Q3" },
      workLabel: { value: "Q3" }, imdb: { value: "tt0000003" },
      type: { value: "http://www.wikidata.org/entity/Q11424" } },
    { work: { value: "http://www.wikidata.org/entity/Q4" },
      workLabel: { value: "No IMDb" },
      type: { value: "http://www.wikidata.org/entity/Q11424" } },
  ] } });
  assert.deepEqual(rows.map((x) => [x.title, x.media_type, x.year]), [
    ["Series B", "series", "2024"],
    ["Film A", "movie", "2020"],
  ]);
});

test("episode runtime survives catalogue normalization", () => {
  const item = CATN.cinemetaItem({
    id: "tt0000002", name: "Series B", type: "series",
    videos: [{ id: "tt0000002:1:1", season: 1, episode: 1,
      name: "One", runtime: 48 }],
  });
  assert.equal(item.episodes[0].runtime, "48");
});

test("saved-list removal touches My List only, never Want/Watching", () => {
  const main = read("src/main.js");
  // LIB-A01: clearing mivo-mylist/mivo-watching here was data loss.
  // Behavioral proof: tests/runtime/library-membership.test.mjs.
  assert.doesNotMatch(main, /for \(const key of \["mivo-list", "mivo-mylist", "mivo-watching"\]\)/);
  assert.match(main, /function removeFromSaved\(id\)/);
  assert.match(main, /const added = toggleSavedList\(item\)/);
  assert.match(main, /"mivo-list", "mivo-mylist", "mivo-watching", "mivo-favs"/);
});

test("discover landing uses loaded counts and real representative art", () => {
  const main = read("src/main.js");
  assert.match(main, /function discoverLandingHtml\(genres, visibleAll\)/);
  assert.match(main, /t\("loadedTitles"\)\(loaded\)/);
  assert.match(main, /"genre-tile":/);
  assert.match(main, /"decade-tile":/);
  assert.doesNotMatch(main, /1,208 titles/);
});

test("details and company plates are wired to real sections", () => {
  const main = read("src/main.js");
  const css = read("src/styles.css");
  assert.match(main, /id="characters-slot"/);
  assert.match(main, /characterCardsHtml\(item, list\)/);
  assert.match(main, /item\.age_rating/);
  assert.match(main, /companyWorksViaWikidata\(ctx\.qid\)/);
  assert.match(main, /data-a="works-show-all"/);
  assert.match(main, /data-a="trailers-all"/);
  assert.match(css, /\.genre-hero\{/);
  assert.match(css, /\.vin-settings\{/);
  assert.match(css, /\.works-hero\{/);
  assert.match(css, /\.character-cards\{/);
});
