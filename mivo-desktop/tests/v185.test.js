// v1.8.5 discovery overhaul: hero ranking, current-season catalog.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const ORCH = require("../src/orchestrator.js");

test("current season is dynamic and Arabic title is natural", () => {
  assert.deepStrictEqual(ORCH.currentAnimeSeason(new Date(2026, 11, 16)),
    { season: "FALL", year: 2026 });
  assert.deepStrictEqual(ORCH.currentAnimeSeason(new Date(2027, 0, 5)),
    { season: "WINTER", year: 2027 });
  assert.strictEqual(ORCH.seasonAnimeTitle("FALL", 2026, "ar"),
    "أنميات خريف 2026");
  assert.strictEqual(ORCH.seasonAnimeTitle("WINTER", 2027, "en"),
    "Winter 2027 Anime");
});

test("hero selection ranks quality and diversifies, deterministically", () => {
  const items = [
    { id: "tt00001", title: "Weak", overview: "x", rating: 5, year: 2001,
      genres: ["Drama"], media_type: "movie" },
    { id: "tt00002", title: "Strong", overview: "x".repeat(220), rating: 9,
      popularity: 900000, year: 2026, backdrop_url: "b", logo_url: "l",
      genres: ["Drama"], media_type: "movie" },
    { id: "tt00003", title: "Other", overview: "x".repeat(200), rating: 8.7,
      popularity: 700000, year: 2025, backdrop_url: "b",
      genres: ["Comedy"], media_type: "series" },
    { id: "tt00002", title: "Strong duplicate", overview: "x".repeat(220),
      rating: 9, backdrop_url: "b", genres: ["Drama"] },
  ];
  const a = ORCH.selectHeroes(items, { limit: 3, nowYear: 2026 });
  const b = ORCH.selectHeroes([...items].reverse(), { limit: 3, nowYear: 2026 });
  assert.strictEqual(a[0].id, "tt00002");
  assert.strictEqual(a[1].id, "tt00003");
  assert.deepStrictEqual(a.map((i) => i.id), b.map((i) => i.id));
  assert.strictEqual(new Set(a.map((i) => i.id)).size, a.length);
});

test("season catalog filters, sorts and dedupes pages", () => {
  const now = Date.parse("2026-12-16T00:00:00Z");
  const items = [
    { id: "anilist:1", title: "Alpha", status: "RELEASING", format: "TV",
      genres: ["Action"], rating: 8, popularity: 10,
      startDate: "2026-12-01", nextAiring: { episode: 3, at: now + 86400000 } },
    { id: "anilist:2", title: "Beta", status: "NOT_YET_RELEASED",
      format: "MOVIE", genres: ["Romance"], rating: 9, popularity: 99,
      startDate: "2027-01-01" },
    { id: "anilist:1", title: "Alpha duplicate", status: "RELEASING" },
  ];
  assert.strictEqual(ORCH.mergePagedItems(items, items).length, 2);
  assert.deepStrictEqual(ORCH.filterSeasonCatalog(items,
    { status: "airing", genre: "Action", format: "TV", query: "alp" }, now)
    .map((i) => i.id), ["anilist:1"]);
  assert.deepStrictEqual(ORCH.filterSeasonCatalog(items,
    { status: "new", sort: "next" }, now).map((i) => i.id), ["anilist:1"]);
  assert.strictEqual(ORCH.filterSeasonCatalog(items,
    { sort: "rating" }, now)[0].id, "anilist:2");
});

test("overview collapses only long text", () => {
  assert.strictEqual(ORCH.overviewPlan("Short.").needsToggle, false);
  const long = ORCH.overviewPlan("Sentence one. ".repeat(60));
  assert.strictEqual(long.needsToggle, true);
  assert.ok(long.collapsed.length < long.text.length);
});

test("home preview and full paginated season catalog are wired", () => {
  assert.match(main, /id="home-season"/);
  assert.match(main, /loadHomeSeason\(\)/);
  assert.match(main, /pageInfo \{ total hasNextPage currentPage \}/);
  assert.match(main, /Page\(page: \$page, perPage: 50\)/);
  assert.match(main, /anime-season-more/);
  assert.match(main, /anime-season-query/);
  assert.match(main, /selectHeroes\(heroPool/);
  assert.match(main, /overview-toggle/);
  // Normal portrait posters stay: no landscape card revival.
  assert.doesNotMatch(main, /landscape:\s*true/);
});
