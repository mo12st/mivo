// Artwork fallback chain: which image URL is tried first, and in what
// order. Pure policy moved out of main.js, so these call it with real
// catalogue shapes instead of checking that the text exists.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const A = require("../src/artwork.js");

test("the placeholder gradient is stable per title and inside the palette", () => {
  const g = A.phGrad("Breaking Bad");
  assert.deepEqual(A.phGrad("Breaking Bad"), g); // same title, same colour
  assert.equal(g.length, 2);
  assert.ok(A.PH_GRADS.some((p) => p[0] === g[0] && p[1] === g[1]));
  assert.deepEqual(A.phGrad(""), A.phGrad("mivo")); // empty falls back
});

test("a metahub url expands to small, medium, then the live mirror", () => {
  const out = A.metahubVariants("https://images.metahub.space/poster/large/tt0903747/img", false);
  assert.deepEqual(out, [
    "https://images.metahub.space/poster/small/tt0903747/img",
    "https://images.metahub.space/poster/medium/tt0903747/img",
    "https://live.metahub.space/poster/small/tt0903747/img",
  ]);
});

test("a non-metahub url has no variants of its own", () => {
  assert.deepEqual(A.metahubVariants("https://cdn.example/poster.jpg", false), []);
  assert.deepEqual(A.metahubVariants("", false), []);
});

test("a known imdb id puts a real backdrop ahead of a stretched poster", () => {
  const out = A.artCandidates({ id: "tt0903747", poster_url: "https://cdn.example/p.jpg" }, true);
  assert.equal(out[0], "https://images.metahub.space/background/small/tt0903747/img");
  assert.equal(out[1], "https://images.metahub.space/background/medium/tt0903747/img");
  assert.ok(out.includes("https://cdn.example/p.jpg"));
});

test("a derived season entry never borrows the parent's backdrop", () => {
  const out = A.artCandidates({
    id: "tt0903747", imdb_id: "tt0903747", _seasonEntry: true,
    poster_url: "https://cdn.example/s1.jpg",
  }, true);
  assert.ok(!out.some((u) => u.includes("metahub.space/background/small/tt0903747")));
  assert.ok(out.includes("https://cdn.example/s1.jpg"));
});

test("the same url is never offered twice", () => {
  const url = "https://images.metahub.space/poster/small/tt1/img";
  const out = A.artCandidates({ id: "tt1", poster_url: url, poster_alt_url: url }, false);
  assert.equal(out.filter((u) => u === url).length, 1);
});

test("an existing metahub backdrop is not re-added ahead of itself", () => {
  const own = "https://images.metahub.space/background/small/tt5/img";
  const out = A.artCandidates({ id: "tt5", backdrop_url: own }, true);
  assert.equal(out.filter((u) => u === own).length, 1);
});

test("an Egyptian title skips the poster small size that 404s for it", () => {
  const out = A.artCandidates({ id: "tt9", country: "Egypt", poster_url: "https://cdn.example/e.jpg" }, false);
  assert.ok(!out.some((u) => /\/poster\/small\//.test(u)));
});

test("with no catalogue fields at all, urls are built from the imdb id", () => {
  const out = A.artCandidates({ id: "tt1234567" }, false);
  // The poster pair is already added from the known id above, so the
  // background pair is not constructed on top of it.
  assert.deepEqual(out, [
    "https://images.metahub.space/poster/small/tt1234567/img",
    "https://images.metahub.space/poster/medium/tt1234567/img",
  ]);
});
