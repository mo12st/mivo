// The title treatment is the work's own wordmark. These tests pin the
// three things that make that safe: the right asset for the right work,
// a reserved box so nothing jumps, and a fallback that is a title in the
// same box rather than a hole.
const test = require("node:test");
const assert = require("node:assert");
const L = require("../src/logo-art.js");

const index = { height: 128, max_width: 384, dark_below: 70, entries: {
  tt39551330: { file: "tt39551330.png", w: 768, h: 181, aspect: 4.24,
    luminance: 253, dark: false, dominant: "#fefefe", contrast: 18.85,
    low_contrast: false, lift: false, bytes: 60000,
    source: "https://images.metahub.space/logo/small/tt39551330/img" },
  tt0877057: { file: "tt0877057.png", w: 768, h: 189, aspect: 4.06,
    luminance: 17, dark: true, dominant: "#010000", contrast: 1.1,
    low_contrast: true, lift: true, bytes: 55000,
    source: "https://images.metahub.space/logo/small/tt0877057/img" },
  // Dark orange, luminance above the cut, contrast below it: the case
  // that proved one measurement was not enough.
  tt18224594: { file: "tt18224594.png", w: 768, h: 177, aspect: 4.34,
    luminance: 88, dark: false, dominant: "#572801", contrast: 1.55,
    low_contrast: true, lift: true, bytes: 58000,
    source: "https://images.metahub.space/logo/small/tt18224594/img" },
}, rejected: { tt46984178: "no-logo-404" } };

test("the work's own wordmark is found by its IMDb id", () => {
  const a = L.wordmarkAsset(index, { id: "tt39551330", title: "Chainsmoker Cat" });
  assert.equal(a.file, "tt39551330.png");
  // An AniList row carries no tt id but does carry the resolved one.
  const b = L.wordmarkAsset(index, { id: "anilist:207141", imdb_id: "tt39551330" });
  assert.equal(b.id, "tt39551330");
  assert.equal(L.wordmarkAsset(index, { id: "tt46984178" }), null,
    "a work with no logo has no asset, not a broken one");
  assert.equal(L.wordmarkAsset(index, { id: "anilist:999" }), null);
});

test("the box is reserved from the stored size, and nothing is fetched", () => {
  const a = L.wordmarkAsset(index, { id: "tt39551330" });
  const html = L.wordmarkMarkup({ id: "tt39551330", title: "Chainsmoker Cat" }, a);
  assert.match(html, /width="768"/);
  assert.match(html, /height="181"/);
  assert.match(html, /alt="Chainsmoker Cat"/);
  assert.match(html, /src="assets\/logos\/tt39551330\.png"/);
  assert.doesNotMatch(html, /https?:\/\//,
    "no URL in the markup: the asset is on disk, nothing is fetched at render");
});

test("a wordmark that would vanish is marked so the page can lift it", () => {
  const dark = L.wordmarkAsset(index, { id: "tt0877057" });
  assert.equal(L.wordmarkDark(dark), true);
  assert.match(L.wordmarkMarkup({ id: "tt0877057", title: "Death Note" }, dark),
    /data-lift="1"/);

  // Dark orange: above the luminance cut, under the contrast one. This is
  // the case that showed a single measurement was the wrong rule.
  const dim = L.wordmarkAsset(index, { id: "tt18224594" });
  assert.equal(L.wordmarkDark(dim), false, "luminance alone would let it through");
  assert.equal(L.wordmarkLowContrast(dim), true);
  assert.equal(L.wordmarkLift(dim), true);
  assert.match(L.wordmarkMarkup({ id: "tt18224594", title: "Blade Runner 2049" }, dim),
    /data-lift="1"/);

  const light = L.wordmarkAsset(index, { id: "tt39551330" });
  assert.equal(L.wordmarkLift(light), false);
  assert.doesNotMatch(L.wordmarkMarkup({ id: "tt39551330", title: "Chainsmoker Cat" }, light),
    /data-lift/);

  // The thresholds are the ones the ingest used, so the two agree.
  assert.equal(L.wordmarkDark({ luminance: 69 }), true);
  assert.equal(L.wordmarkDark({ luminance: 70 }), false);
  assert.equal(L.wordmarkLowContrast({ contrast: 2.99 }), true);
  assert.equal(L.wordmarkLowContrast({ contrast: 3.0 }), false);
  assert.equal(L.wordmarkLift({ luminance: 200, contrast: 2.0 }), true);
  assert.equal(L.wordmarkLift({ luminance: 20, contrast: 12 }), true);
  assert.equal(L.wordmarkLift({ luminance: 200, contrast: 12 }), false);
});

test("a work with no wordmark gets its title in the same box", () => {
  const html = L.wordmarkMarkup({ id: "tt46984178", title: "Yani Neko Mini-Anime" }, null);
  assert.match(html, /class="wmark wmark-type"/);
  assert.match(html, /data-lines="1"/);
  assert.match(html, /<b>Yani Neko Mini-Anime<\/b>/);
  assert.doesNotMatch(html, /<img/, "the fallback is not a placeholder image");
});

test("a long title breaks at a space near the middle, never mid-word", () => {
  assert.deepEqual(L.wordmarkLines("Short Title"), ["Short Title"]);
  const two = L.wordmarkLines("The Lord of the Rings: The Return of the King");
  assert.equal(two.length, 2);
  assert.equal(two.join(" "), "The Lord of the Rings: The Return of the King");
  assert.ok(two.every((l) => !l.startsWith(" ") && !l.endsWith(" ")));
  assert.deepEqual(L.wordmarkLines("Unbreakablelongsinglewordtitle"), ["Unbreakablelongsinglewordtitle"]);
  const html = L.wordmarkMarkup({ title: "The Lord of the Rings: The Return of the King" }, null);
  assert.match(html, /data-lines="2"/);
});

test("a title cannot inject markup", () => {
  const html = L.wordmarkMarkup({ title: '<img src=x onerror=alert(1)>' }, null);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img/);
});
