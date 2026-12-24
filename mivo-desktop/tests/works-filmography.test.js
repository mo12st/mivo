// The "Works by X" page (v1.8.64). Three defects it used to have:
// the query spent its row limit on works multiplied by their
// release-date and instance-of statements, so a director with 40
// credits came back as a handful of titles; rows that came back as
// bare Q-ids were dropped instead of being labelled; and a throttled
// or timed-out public source was swallowed by `.catch(() => [])` and
// rendered as "no other works". These tests pin the fixed behaviour
// and the page's honesty about a failed fetch.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");

const MAIN = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const NOLAN = "Q25191";

const bind = (imdb, qid, title, year, types, image) => {
  const b = { work: { value: `http://www.wikidata.org/entity/${qid}` },
    imdb: { value: imdb } };
  if (title) b.title = { value: title };
  if (year) b.year = { value: String(year) };
  if (types) b.types = { value: types };
  if (image) b.image = { value: image };
  return b;
};

test("the works query budgets works, not rows", () => {
  const q = O.personWorksQuery(NOLAN);
  assert.match(q, /GROUP BY \?work/);
  assert.match(q, /LIMIT 200/);
  // every per-work value is folded, so no statement can multiply the work
  assert.match(q, /\(MIN\(\?dateRaw\) AS \?firstDate\)/);
  assert.match(q, /GROUP_CONCAT\(DISTINCT \?typeRaw/);
  assert.match(q, /\(SAMPLE\(\?imdbRaw\) AS \?imdb\)/);
  // the date and type joins must stay optional and aggregated
  assert.match(q, /OPTIONAL \{ \?work wdt:P577 \?dateRaw\. \}/);
  assert.match(q, /OPTIONAL \{ \?work wdt:P31 \?typeRaw\. \}/);
  // the label service stays in the query, scoped to ?work's own group
  assert.match(q, /SERVICE wikibase:label \{ bd:serviceParam wikibase:language "en,en"\. \}/);
  assert.match(q, /wd:Q25191/);
  assert.ok(!/LIMIT 120/.test(q), "the old row budget must be gone");
});

test("the budget has a ceiling and a bad id is refused", () => {
  assert.equal(O.WORKS_LIMIT, 200);
  assert.match(O.personWorksQuery(NOLAN, 9999), /LIMIT 200/);
  assert.match(O.personWorksQuery(NOLAN, 40), /LIMIT 40/);
  assert.throws(() => O.personWorksQuery("Nolan"), /wikidata item id/);
  assert.throws(() => O.personWorksQuery(""), /wikidata item id/);
});

test("a director with 40 credits comes back whole", () => {
  const bindings = [];
  for (let i = 0; i < 40; i++)
    bindings.push(bind(`tt${1000000 + i}`, `Q${900000 + i}`, `Film ${i}`,
      1990 + i, "http://www.wikidata.org/entity/Q11424"));
  const parsed = O.worksRowsFromBindings(bindings);
  assert.equal(parsed.rows.length, 40);
  assert.equal(parsed.pending.length, 0);
  const items = O.applyWorkLabels(parsed.rows, {}, "Test Director");
  assert.equal(items.length, 40, "no hidden 48/120 slice may cut the filmography");
  // ordering stays year-descending
  assert.equal(items[0].year, "2029");
  assert.equal(items[39].year, "1990");
});

test("one work with several dates and types is one row", () => {
  // Memento: 7 release dates, 2 instance-of values. The query groups
  // these away; if a grouped binding ever carries a concatenated date
  // list the parser must still emit one row per IMDb id.
  const parsed = O.worksRowsFromBindings([
    bind("tt0209144", "Q190525", "Memento", 2000, "Q11424 Q24862"),
    bind("tt0209144", "Q190525", "Memento", 2001, "Q11424"),
  ]);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].imdb, "tt0209144");
});

test("bare Q-id titles are pending, not dropped", () => {
  const parsed = O.worksRowsFromBindings([
    bind("tt1375666", "Q25188", "Q25188", 2010, "Q11424"),
    bind("tt0816692", "Q13417189", "Interstellar", 2014, "Q11424"),
    bind("tt6723592", "Q63985561", null, 2020, "Q11424"),
  ]);
  assert.equal(parsed.rows.length, 3);
  assert.deepEqual(parsed.pending.sort(), ["Q25188", "Q63985561"]);
  assert.equal(parsed.rows[1].title, "Interstellar");
  const items = O.applyWorkLabels(parsed.rows,
    { Q25188: "Inception", Q63985561: "Tenet" }, "Christopher Nolan");
  assert.deepEqual(items.map((i) => i.title).sort(),
    ["Inception", "Interstellar", "Tenet"]);
});

test("a work nobody can name is left out rather than shown as a Q-id", () => {
  const parsed = O.worksRowsFromBindings([
    bind("tt0000001", "Q999999", "Q999999", 2026, "Q11424"),
  ]);
  assert.equal(O.applyWorkLabels(parsed.rows, {}, "X").length, 0);
});

test("series are recognised from the folded type list", () => {
  const parsed = O.worksRowsFromBindings([
    bind("tt1", "Q1", "A Film", 2019, "Q11424 Q24862"),
    bind("tt2", "Q2", "A Show", 2019, "Q11424 http://www.wikidata.org/entity/Q5398426"),
    bind("tt3", "Q3", "Another Film", 2019, null),
  ]);
  assert.equal(parsed.rows[0].media_type, "movie");
  assert.equal(parsed.rows[1].media_type, "series");
  assert.equal(parsed.rows[2].media_type, "movie");
  const items = O.applyWorkLabels(parsed.rows, {}, "X");
  assert.equal(items.find((i) => i.id === "tt2").kind, "Series");
  assert.equal(items.find((i) => i.id === "tt1").kind, "Movie");
});

test("a person is only followed on an exact label match", () => {
  const hits = [
    { id: "Q1", label: "Christopher Nolan", description: "British-American filmmaker" },
    { id: "Q2", label: "Christopher Nolan (author)", description: "author" },
  ];
  const exact = O.pickPersonEntity(hits, "  christopher NOLAN ");
  assert.equal(exact.qid, "Q1");
  assert.equal(exact.alternatives.length, 0);
});

test("an exact hit wins even when the search ranked another person first", () => {
  const hits = [
    { id: "Q2", label: "Michael B. Jordan", description: "actor" },
    { id: "Q41421", label: "Michael Jordan", description: "basketball player" },
  ];
  assert.equal(O.pickPersonEntity(hits, "Michael Jordan").qid, "Q41421");
});

test("several people with one exact label: the film person wins, the rest stay switchable", () => {
  const hits = [
    { id: "Q351720", label: "Christopher Nolan", description: "Irish poet and author (1965-2009)" },
    { id: "Q25191", label: "Christopher Nolan", description: "British and American filmmaker (born 1970)" },
    { id: "Q999", label: "Christopher Nolan", description: "Wikimedia disambiguation page" },
  ];
  const pick = O.pickPersonEntity(hits, "Christopher Nolan");
  assert.equal(pick.qid, "Q25191");
  assert.deepEqual(pick.alternatives.map((a) => a.id), ["Q351720"],
    "the poet stays on the page, the disambiguation page never does");
});

test("a namesake with no film role is still switchable", () => {
  const hits = [
    { id: "Q5", label: "John Williams", description: "American musician, composer and conductor" },
    { id: "Q6", label: "John Williams", description: "English actor (1903-1983)" },
  ];
  const pick = O.pickPersonEntity(hits, "john williams");
  assert.equal(pick.qid, "Q6");
  assert.equal(pick.alternatives.length, 1);
  assert.match(pick.alternatives[0].description, /composer/);
});

test("no exact match offers the alternatives instead of the first hit", () => {
  const hits = [
    { id: "Q5", label: "John Williams", description: "composer" },
    { id: "Q6", label: "John Williams", description: "guitarist" },
  ];
  const pick = O.pickPersonEntity(hits, "John Willyums");
  assert.equal(pick.qid, null);
  assert.equal(pick.alternatives.length, 2);
  assert.equal(pick.alternatives[0].description, "composer");
  assert.equal(O.pickPersonEntity([], "Nobody").alternatives.length, 0);
  // a non-item id is never followed
  assert.equal(O.pickPersonEntity([{ id: "abc", label: "Nobody" }], "Nobody").qid, null);
});

test("a failed public fetch is distinguishable from an empty one", () => {
  // loadWorks must not swallow failures into an empty list ...
  assert.ok(!/personWorksViaWikidata\(ctx\.name\)\.catch\(\(\) => \[\]\)/.test(MAIN),
    "the silent .catch(() => []) around the works fetch must be gone");
  assert.ok(!/personWorksViaAniList\(ctx\.name\)\.catch\(\(\) => \[\]\)/.test(MAIN),
    "the silent .catch(() => []) around the staff fetch must be gone");
  // ... it must record the failure on the page context ...
  assert.match(MAIN, /ctx\.failed = failed;/);
  // ... and the page must say so and offer a retry.
  assert.match(MAIN, /t\("worksPartial"\)/);
  assert.match(MAIN, /data-a="works-retry"/);
  assert.match(MAIN, /"works-retry":/);
  // the local catalogue entries survive a failed fetch
  assert.match(MAIN, /localWorksFor\(ctx\.kind, ctx\.name\), \.\.\.found/);
});

test("an ambiguous name renders the alternatives on the page", () => {
  assert.match(MAIN, /t\("worksAmbiguous"\)/);
  assert.match(MAIN, /t\("worksOtherPeople"\)/);
  assert.match(MAIN, /data-a="works-person"/);
  assert.match(MAIN, /"works-person":/);
  // a chip carries the person's own item id, so picking a namesake opens
  // that person and not the same ambiguous search again
  assert.match(MAIN, /data-qid="\$\{esc\(p\.id\)\}"/);
  assert.match(MAIN, /openWorks\("person", n, el\.dataset\.qid \|\| null\)/);
  assert.match(MAIN, /async function personWorksViaWikidata\(name, qid\)/);
});

test("the works fetch gets a page-load timeout, not a playback one", () => {
  assert.match(MAIN, /const WORKS_FETCH_TIMEOUT_MS = 20000;/);
  assert.match(MAIN, /async function malFetchJson\(url, opts, timeoutMs = 7000\)/);
  assert.match(MAIN, /setTimeout\(\(\) => ctl\.abort\(\), timeoutMs\)/);
  assert.match(MAIN, /WORKS_FETCH_TIMEOUT_MS\);/);
});

test("labels come from a batched entity call when the label service fails", () => {
  assert.match(MAIN, /action=wbgetentities/);
  assert.match(MAIN, /props=labels&languages=en%7Car%7Cmul&languagefallback=1/);
  assert.match(MAIN, /qids\.slice\(i, i \+ 50\)/);
  assert.match(MAIN, /ORCH\?\.pickPersonEntity\(search\?\.search \|\| \[\], name\)/);
  assert.match(MAIN, /ORCH\.worksRowsFromBindings/);
  assert.match(MAIN, /ORCH\.applyWorkLabels/);
  assert.match(MAIN, /ORCH\.personWorksQuery\(pick\.qid\)/);
});
