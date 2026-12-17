// "More Like This" policy: which titles count as similar and in what
// order. Moved out of main.js, so these call the scorer with real
// catalogue shapes instead of looking for the code in main.js.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const S = require("../src/similar.js");

const sim = S.createSimilarity({
  normId: (id) => String(id || "").trim().toLowerCase(),
  isAnime: (i) => (i?.genres || []).includes("Anime"),
  isAnimation: (i) => (i?.genres || []).includes("Animation"),
  yearNum: (i) => parseInt(String(i.year || "").slice(0, 4), 10) || 0,
  ratingNum: (i) => parseFloat(i.rating) || 0,
  filterContent: (l) => l,
  isAdultItem: () => false,
});

const movie = (extra = {}) => ({ id: "tt1", media_type: "movie", genres: ["Drama"], year: "2010", ...extra });

test("a title is never similar to itself", () => {
  assert.equal(sim.simScore(movie(), movie()), -1);
});

test("a movie is never similar to a series", () => {
  assert.equal(sim.simScore(movie(), movie({ id: "tt2", media_type: "series" })), -1);
});

test("anime stays anime and cartoons stay cartoons", () => {
  const anime = movie({ genres: ["Animation", "Anime"] });
  const cartoon = movie({ id: "tt2", genres: ["Animation"] });
  const live = movie({ id: "tt3", genres: ["Drama"] });
  assert.equal(sim.simScore(anime, cartoon), -1);
  assert.equal(sim.simScore(anime, live), -1);
  assert.equal(sim.simScore(cartoon, live), -1);
});

test("sharing only the Animation genre is not enough when a real genre exists", () => {
  const a = movie({ genres: ["Animation", "Comedy"] });
  const b = movie({ id: "tt2", genres: ["Animation", "Horror"] });
  assert.equal(sim.simScore(a, b), -1);
});

test("more shared genres score higher than fewer", () => {
  const base = movie({ genres: ["Drama", "Crime", "Thriller"] });
  const two = sim.simScore(base, movie({ id: "tt2", genres: ["Drama", "Crime"] }));
  const one = sim.simScore(base, movie({ id: "tt3", genres: ["Drama"] }));
  assert.ok(two > one);
  assert.ok(one > 0);
});

test("the same director outweighs the same rating", () => {
  const base = movie({ directors: ["Denis Villeneuve"], rating: "8" });
  const sameDirector = sim.simScore(base, movie({ id: "tt2", directors: ["Denis Villeneuve"], rating: "5" }));
  const sameRating = sim.simScore(base, movie({ id: "tt3", directors: ["Someone Else"], rating: "8" }));
  assert.ok(sameDirector > sameRating);
});

test("a nearby year beats a distant one", () => {
  const base = movie({ year: "2010" });
  const near = sim.simScore(base, movie({ id: "tt2", year: "2011" }));
  const far = sim.simScore(base, movie({ id: "tt3", year: "1995" }));
  assert.ok(near > far);
});

test("shared overview words add to the score", () => {
  const base = movie({ overview: "A detective investigates a murder in a small town" });
  const withWords = sim.simScore(base, movie({ id: "tt2", overview: "A detective investigates a disappearance" }));
  const without = sim.simScore(base, movie({ id: "tt3", overview: "A comedy about a wedding" }));
  assert.ok(withWords > without);
});

test("ranking drops the impossible, sorts by score and honours the limit", () => {
  const base = movie({ genres: ["Drama", "Crime"] });
  const pool = [
    movie({ id: "tt2", genres: ["Drama", "Crime"], rating: "8" }),
    movie({ id: "tt3", genres: ["Drama"], rating: "6" }),
    movie({ id: "tt4", media_type: "series", genres: ["Drama"] }), // wrong type
    movie({ id: "tt5", genres: ["Comedy"] }),                      // no shared genre
  ];
  const out = sim.rankSimilar(base, pool);
  assert.deepEqual(out.map((i) => i.id), ["tt2", "tt3"]);
  assert.equal(sim.rankSimilar(base, pool, 1).length, 1);
});

test("duplicate copies merge their genres so a thin copy still matches", () => {
  const base = movie({ genres: ["Drama", "Crime"] });
  const pool = [
    movie({ id: "tt2", genres: [] }),          // catalogue copy without genres
    movie({ id: "tt2", genres: ["Crime"] }),   // same title, richer copy
  ];
  const out = sim.rankSimilar(base, pool);
  assert.equal(out.length, 1);
  assert.ok(out[0].genres.includes("Crime"));
});

test("genre names are normalized before comparing", () => {
  assert.equal(sim.normGenre("Science Fiction"), "sci-fi");
  assert.equal(sim.normGenre("  SCI FI "), "sci-fi");
  const a = movie({ genres: ["Science Fiction"] });
  const b = movie({ id: "tt2", genres: ["Sci-Fi"] });
  assert.ok(sim.simScore(a, b) > 0);
});
