// The title treatment is the work's own wordmark. These tests pin the
// three things that make that safe: the right asset for the right work,
// a reserved box so nothing jumps, and a fallback that is a title in the
// same box rather than a hole.
const test = require("node:test");
const assert = require("node:assert");
const L = require("../src/logo-art.js");

const index = { height: 128, max_width: 384, dark_below: 70, entries: {
  tt39551330: { file: "tt39551330.png", w: 384, h: 90, aspect: 4.25,
    luminance: 231, dark: false, bytes: 15000, source: "https://images.metahub.space/logo/small/tt39551330/img" },
  tt0877057: { file: "tt0877057.png", w: 384, h: 95, aspect: 4.06,
    luminance: 17, dark: true, bytes: 14000, source: "https://images.metahub.space/logo/small/tt0877057/img" },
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
  assert.match(html, /width="384"/);
  assert.match(html, /height="90"/);
  assert.match(html, /alt="Chainsmoker Cat"/);
  assert.match(html, /src="assets\/logos\/tt39551330\.png"/);
  assert.doesNotMatch(html, /https?:\/\//,
    "no URL in the markup: the asset is on disk, nothing is fetched at render");
});

test("a dark wordmark is marked so the page can lift it", () => {
  const dark = L.wordmarkAsset(index, { id: "tt0877057" });
  assert.equal(L.wordmarkDark(dark), true);
  assert.match(L.wordmarkMarkup({ id: "tt0877057", title: "Death Note" }, dark),
    /data-dark="1"/);
  const light = L.wordmarkAsset(index, { id: "tt39551330" });
  assert.equal(L.wordmarkDark(light), false);
  assert.doesNotMatch(L.wordmarkMarkup({ id: "tt39551330", title: "Chainsmoker Cat" }, light),
    /data-dark/);
  // The threshold is the one the ingest used, so the two agree.
  assert.equal(L.wordmarkDark({ luminance: 69 }), true);
  assert.equal(L.wordmarkDark({ luminance: 70 }), false);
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
