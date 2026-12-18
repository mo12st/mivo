// The season count label (v1.8.64). The header printed one number with
// no way to tell whether it counted aired episodes or the whole
// scheduled season: his Steel Ball Run page read "12 episodes" beside a
// source that holds 24, twelve of them scheduled to 2027, and that
// ambiguity is what made the Stone Ocean page read as broken. Where a
// season holds scheduled rows the label now says so, and the watched
// line counts against the aired set.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");

const MAIN = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const I18N = fs.readFileSync(path.join(__dirname, "../src/i18n.js"), "utf8");
const NOW = Date.parse("2026-12-18T00:00:00Z");
const ep = (released) => ({ season: 6, episode: 1, released });

test("a half-aired season counts its aired rows and its total", () => {
  const rows = Array.from({ length: 24 }, (_, i) => ep(
    i < 12 ? `2026-0${i < 9 ? 9 : 10}-0${(i % 9) + 1}` : `2027-0${(i % 8) + 1}-01`));
  const c = O.seasonAiringCounts(rows, NOW);
  assert.equal(c.total, 24);
  assert.equal(c.aired, 12);
  assert.equal(c.scheduled, 12);
});

test("a fully aired season needs no qualifier", () => {
  const rows = Array.from({ length: 38 }, (_, i) => ep(`2023-01-${String((i % 28) + 1).padStart(2, "0")}`));
  const c = O.seasonAiringCounts(rows, NOW);
  assert.equal(c.total, 38);
  assert.equal(c.scheduled, 0);
  assert.equal(c.aired, 38);
});

test("rows with no usable date count as aired, never as scheduled", () => {
  const c = O.seasonAiringCounts([ep(null), ep(""), ep("not a date"),
    { season: 5, episode: 4 }], NOW);
  assert.deepEqual(c, { total: 4, aired: 4, scheduled: 0 });
});

test("tomorrow's episode is not counted as scheduled", () => {
  const c = O.seasonAiringCounts([ep("2026-12-18T08:00:00.000Z")], NOW);
  assert.equal(c.scheduled, 0);
  const later = O.seasonAiringCounts([ep("2026-12-25T08:00:00.000Z")], NOW);
  assert.equal(later.scheduled, 1);
});

test("an empty or missing list is an honest zero", () => {
  assert.deepEqual(O.seasonAiringCounts([], NOW), { total: 0, aired: 0, scheduled: 0 });
  assert.deepEqual(O.seasonAiringCounts(null, NOW), { total: 0, aired: 0, scheduled: 0 });
});

test("the season page says which number it is printing", () => {
  const start = MAIN.indexOf("function vSeasonPage()");
  const body = MAIN.slice(start, MAIN.indexOf("// ---------- profile"));
  assert.match(body, /ORCH\.seasonAiringCounts\(st\.eps\)/);
  assert.match(body, /t\("episodesAiredOf"\)\(airing\.aired, airing\.total\)/);
  assert.match(body, /t\("episodesCount"\)\(st\.total\)/);
  assert.match(body, /<span>\$\{countLabel\}<\/span>/);
  // the watched line counts against aired episodes, not scheduled ones
  assert.match(body, /const watchedTotal = airing\.scheduled \? airing\.aired : st\.total;/);
  assert.match(body, /t\("watchedOf"\)\(st\.watched, watchedTotal\)/);
});

test("the label exists in both languages the app ships by default", () => {
  assert.match(I18N, /episodesAiredOf:\(a,b\)=>`\$\{a\} aired of \$\{b\}`/);
  assert.match(I18N, /episodesAiredOf:\(a,b\)=>`\$\{a\} نزل من \$\{b\}`/);
});
