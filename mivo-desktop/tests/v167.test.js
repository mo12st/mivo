// v1.6.7: no red season badge, honest Match %, derived parts need
// their own trailer and never borrow the parent's identity.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../src/styles.css"), "utf8");

test("red season badge is gone from cards and styles", () => {
  assert.ok(!main.includes("season-bdg"));
  assert.ok(!css.includes(".season-bdg"));
});

test("match percentage is honest, not inflated", () => {
  assert.equal(O.honestMatch(0.18), null); // was shown as 60%
  assert.equal(O.honestMatch(0.44), null);
  assert.equal(O.honestMatch(0.45), 45);
  assert.equal(O.honestMatch(0.8), 80);
  assert.equal(O.honestMatch(1), 99);
  assert.equal(O.honestMatch(NaN), null);
  // No genre metadata / already-signalled title / derived clone:
  // no match claim at all.
  assert.ok(main.includes("if (!i.genres?.length) return null;"));
  assert.ok(main.includes("aff.sig?.has(normHistId(item.id))"));
  assert.ok(main.includes("if (se) matchPct = 0;"));
});

test("derived entry never borrows parent trailer/overview/banner", () => {
  const show = { id: "tt1", title: "JoJo", media_type: "series",
    poster_url: "parent.jpg", backdrop_url: "parent-bg.jpg",
    trailer_youtube_id: "seriesTr", overview: "parent story" };
  const index = { tt1: [
    { season: 1, count: 10, poster: "p1.jpg", name: "Phantom Blood", trailer: "tr1" },
    { season: 2, count: 10, poster: "p2.jpg", name: "Battle Tendency", trailer: "tr2", thumb: "still2.jpg" },
    { season: 3, count: 10, poster: "p3.jpg", name: "Stardust Crusaders" },
  ] };
  const out = O.expandSeasonEntries([show], index);
  // v1.7.1: name+poster is identity (Golden Wind had no proven
  // trailer and stayed unseparated); trailer is learned, not gate.
  assert.deepEqual(out.map((i) => i._seasonEntry?.season || 0), [0, 2, 3]);
  assert.equal(out[2].trailer_youtube_id, null); // never parent's
  const part = out[1];
  assert.equal(part.trailer_youtube_id, "tr2");
  assert.equal(part.overview, null);
  assert.equal(part.backdrop_url, "still2.jpg");
});

test("season page shows own trailer only, index learns it", () => {
  assert.ok(!main.includes("cachedTrailer || item.trailer_youtube_id"));
  assert.ok(main.includes("seasonTrailerBudget"));
  assert.ok(main.includes('trailers[id + "|S" + s.season]'));
});

test("same related work under two ids appears once", () => {
  const groups = O.groupRelatedWorks([
    { id: "anilist:5", title: "Stone Ocean", year: "2021", _relationKind: "SEQUEL" },
    { id: "tt999", title: "Stone Ocean", year: "2021", _relationKind: "SEQUEL" },
    { id: "anilist:6", title: "Steel Ball Run", year: "2026", _relationKind: "SEQUEL" },
  ]);
  const items = groups.flatMap((g) => g.items);
  assert.equal(items.length, 2);
});
