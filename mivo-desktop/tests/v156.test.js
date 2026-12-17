// v1.5.6 — sources panel "No match" everywhere (his Re:Zero S1E2
// screenshot: tried 195 of 205, 0 found streams). Sites index the
// short name; the hunt searched the full catalogue title and then
// rejected short-name results below its match gate.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const i18n = require("../src/i18n.js");
const O = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");

const WANT = "Re: Zero - Starting Life in Another World";
const EP = { season: 1, episode: 2, year: 2016 };

test("core title is the short site name, never a generic word", () => {
  assert.equal(O.coreTitle(WANT), "re zero");
  assert.equal(O.coreTitle("Spider-Man: No Way Home"), "spider man");
  assert.equal(O.coreTitle("Mission: Impossible"), "");
  assert.equal(O.coreTitle("Grand Blue Dreaming"), "");
});

test("hunt queries lead with the short name, not title+numbers", () => {
  const q = O.huntTitleQueries(WANT, EP);
  assert.equal(q[0], "re zero");
  assert.ok(q.includes("re zero starting life in another world"));
  assert.ok(q.indexOf("re zero 2") < q.length);
  assert.ok(!q[0].includes("starting"));
});

test("short-name result passes the hunt's >=4 match gate", () => {
  assert.ok(O.titleMatchScore(WANT, "Re:Zero", EP) >= 4);
  assert.ok(O.titleMatchScore(WANT, "Re Zero الحلقة 2", EP) >= 4);
  // Exact full title still wins; wrong season sinks below the gate.
  assert.ok(O.titleMatchScore(WANT, `${WANT} Episode 2`, EP)
    > O.titleMatchScore(WANT, "Re:Zero", EP));
  assert.ok(O.titleMatchScore(WANT, "Re:Zero Season 2", EP) < 4);
  assert.ok(O.titleMatchScore(WANT, "Re:Zero Episode 3", EP)
    < O.titleMatchScore(WANT, "Re:Zero Episode 2", EP));
});

test("Arabic card matches through its URL slug", () => {
  const slug = O.resultSlugTitle("https://anime.example/anime/re-zero-episode-2/");
  // v1.8.8: parent segment included — the season often lives
  // there (/grand-blue-season-3/episode-10).
  assert.equal(slug, "anime re zero episode 2");
  assert.ok(O.titleMatchScore(WANT, slug, EP) >= 4);
  assert.equal(O.resultSlugTitle("not a url"), "");
});

test("hunt wiring: core queries, slug scoring, honest matched state", () => {
  assert.match(main, /huntTitleQueries\(item\.title/);
  assert.match(main, /resultSlugTitle\(r\.url\)/);
  assert.match(main, /const baseQs = plainQueries\.slice\(0, 2\)/);
  assert.match(main, /matched \? "no-links"/);
  assert.match(i18n.t("en", "stNoLinks"), /^Matched/);
  assert.doesNotMatch(main, /const baseQ = episode \? `\$\{clean\}/);
});
