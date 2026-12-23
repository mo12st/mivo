// Production companies: the parser, the Wikidata shape, the rail rule.
//
// The catalogue feed carries no company field (live Cinemeta meta has cast,
// director, writer, genres and country, and nothing else), so companies come
// from Wikidata P272 by IMDb id with the English Wikipedia infobox as the
// fallback. The fixtures below are the real shapes those two sources return:
// a film infobox uses `studio`, a television infobox uses `company`, both wrap
// the value in {{Plainlist}}/{{ubl}}, and a per-season note can ride inside.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const C = require("../src/companies.js");
const CATN = require("../src/catalog-normalize.js");
const i18n = require("../src/i18n.js");

const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");

// ---------- infobox parsing ----------

test("a film infobox carries its companies in `studio`", () => {
  const wikitext = [
    "{{Short description|2021 film by Denis Villeneuve}}",
    "{{Infobox film",
    "| name               = Dune",
    "| studio             = [[Legendary Pictures]]",
    "| distributor        = [[Warner Bros. Pictures]]",
    "}}",
    "'''''Dune''''' is a 2021 film.",
  ].join("\n");
  const hit = C.companiesFromInfobox(wikitext);
  assert.equal(hit.field, "studio");
  assert.deepEqual(hit.names, ["Legendary Pictures"]);
});

test("a television infobox carries its companies in `company`, list template and all", () => {
  const wikitext = [
    "{{Use mdy dates|date=June 2026}}",
    "{{Infobox television",
    "| genre                = {{Plainlist|",
    "* [[Horror fiction|Horror]]",
    "}}",
    "| company              = {{plainlist|",
    "* [[AMC Networks|AMC Studios]]",
    "* [[Apple Studios]] (season 2)",
    "}}",
    "| network              = [[Apple TV]]",
    "}}",
  ].join("\n");
  const hit = C.companiesFromInfobox(wikitext);
  assert.equal(hit.field, "company");
  // The per-season annotation is not part of the name.
  assert.deepEqual(hit.names, ["AMC Studios", "Apple Studios"]);
});

test("comments, refs and footnote templates never become company names", () => {
  const wikitext = [
    "{{Infobox television",
    "| company              = {{ubl|",
    "* [[Lionsgate Television]]<ref name=var>{{cite web|url=x}}</ref>",
    "* <!-- Production companies only -->",
    "* [[Lockjaw]]{{efn|Credited as Entertainment One for seasons 1–2}}",
    "* Warner Bros. Television",
    "}}",
    "}}",
  ].join("\n");
  const hit = C.companiesFromInfobox(wikitext);
  assert.deepEqual(hit.names, ["Lionsgate Television", "Lockjaw",
    "Warner Bros. Television"]);
});

test("a list template's own name is not a studio", () => {
  // South Park's infobox lists {{Unbulleted list|...}} and the template name
  // survived markup stripping in the first version of this parser.
  const wikitext = [
    "{{Infobox television",
    "| company              = {{Unbulleted list|Comedy Partners|South Park Studios}}",
    "}}",
  ].join("\n");
  assert.deepEqual(C.companiesFromInfobox(wikitext).names,
    ["Comedy Partners", "South Park Studios"]);
});

test("an annotated studio list keeps both studios and drops the annotation", () => {
  // Attack on Titan: {{ubl|[[Wit Studio]] ({{Abbr|S1–3|Seasons 1–3}})|[[MAPPA]] ({{Abbr|S4|Season 4}})}}
  const wikitext = [
    "{{Infobox animanga/Video",
    "| studio               = {{ubl|[[Wit Studio]] ({{Abbr|S1–3|Seasons 1–3}})|[[MAPPA]] ({{Abbr|S4|Season 4}})}}",
    "}}",
  ].join("\n");
  assert.deepEqual(C.companiesFromInfobox(wikitext).names,
    ["Wit Studio", "MAPPA"]);
});

test("a paragraph in the field is a broken infobox, not a company", () => {
  // The live 2026 Odyssey article has prose in `studio`.
  const wikitext = [
    "{{Infobox film",
    "| studio         = {{Plainlist|",
    "Nolan began writing the script in March 2024 and secured the project with [[Universal Pictures]] by October.",
    "}}",
    "}}",
  ].join("\n");
  assert.equal(C.companiesFromInfobox(wikitext), null);
});

test("an article with no company field answers nothing rather than a guess", () => {
  const wikitext = "{{Infobox film\n| name = Something\n| director = [[Someone]]\n}}";
  assert.equal(C.companiesFromInfobox(wikitext), null);
  assert.equal(C.companiesFromInfobox(""), null);
  assert.equal(C.companiesFromInfobox(null), null);
});

test("names are de-duplicated case-insensitively and capped", () => {
  const raw = "[[A]]|[[A]]|[[a]]|[[B]]|[[C]]|[[D]]|[[E]]|[[F]]|[[G]]";
  assert.deepEqual(C.companyNames(raw), ["A", "B", "C", "D", "E", "F"]);
});

// ---------- Wikidata ----------

test("the query asks for the work's companies and its English article, never a person", () => {
  const q = C.wikidataQuery(["tt1160419", "tt9813792"], "en");
  assert.match(q, /VALUES \?imdb \{ "tt1160419" "tt9813792" \}/);
  assert.match(q, /wdt:P272/);
  assert.match(q, /FILTER NOT EXISTS \{ \?company wdt:P31 wd:Q5 \}/);
  assert.match(q, /schema:isPartOf <https:\/\/en\.wikipedia\.org\/>/);
  assert.match(q, /bd:serviceParam wikibase:language "en,ar"/);
  assert.equal(C.wikidataQuery(["anilist:1"], "en"), null);
});

test("an Arabic interface asks Wikidata for Arabic labels first", () => {
  assert.match(C.wikidataQuery(["tt1160419"], "ar"),
    /bd:serviceParam wikibase:language "ar,en"/);
});

test("bindings become companies plus the article that answers the misses", () => {
  const json = { results: { bindings: [
    { imdb: { value: "tt1160419" }, companyLabel: { value: "Legendary Pictures" },
      article: { value: "https://en.wikipedia.org/wiki/Dune_(2021_film)" } },
    { imdb: { value: "tt1160419" }, companyLabel: { value: "Legendary Pictures" } },
    { imdb: { value: "tt0099785" }, companyLabel: { value: "Q12345" } },
    { imdb: { value: "tt9813792" },
      article: { value: "https://en.wikipedia.org/wiki/From_(TV_series)" } },
  ] } };
  const out = C.parseWikidata(json);
  assert.deepEqual(out.companies["tt1160419"], ["Legendary Pictures"]);
  // An unlabelled entity is a Q-id, which is not a name.
  assert.equal(out.companies["tt0099785"], undefined);
  assert.equal(out.articles["tt9813792"], "From (TV series)");
  assert.equal(out.articles["tt1160419"], "Dune (2021 film)");
});

test("a failed or empty response is empty, not a crash", () => {
  assert.deepEqual(C.parseWikidata(null), { companies: {}, articles: {} });
  assert.deepEqual(C.parseWikidata({}), { companies: {}, articles: {} });
});

test("the article URL is the section-0 wikitext of that article", () => {
  const url = C.wikipediaUrl("From (TV series)");
  assert.match(url, /action=parse/);
  assert.match(url, /prop=wikitext/);
  assert.match(url, /section=0/);
  assert.match(url, /origin=\*/);
  assert.match(url, /page=From_\(TV_series\)/);
  assert.equal(C.wikitextOf({ parse: { wikitext: { "*": "x" } } }), "x");
  assert.equal(C.wikitextOf(null), "");
});

// ---------- the rail rule ----------

test("a company rail needs three titles, and one title counts once", () => {
  const items = [
    { id: "a", companies: ["Marvel Studios"] },
    { id: "b", companies: ["Marvel Studios", "Paramount Pictures"] },
    { id: "c", companies: ["marvel studios"] },
    { id: "d", companies: ["Paramount Pictures"] },
    { id: "e", companies: [] },
    { id: "f" },
  ];
  const rails = C.companyRails(items);
  assert.equal(rails.length, 1);
  assert.equal(rails[0].company, "Marvel Studios");
  assert.equal(rails[0].count, 3);
  assert.deepEqual(rails[0].items.map((i) => i.id), ["a", "b", "c"]);
});

test("rails are ordered by how many titles stand behind them, then by name", () => {
  const items = [];
  for (let i = 0; i < 4; i++) items.push({ id: "x" + i, companies: ["Big"] });
  for (let i = 0; i < 3; i++) items.push({ id: "y" + i, companies: ["Zeta"] });
  for (let i = 0; i < 3; i++) items.push({ id: "z" + i, companies: ["Alpha"] });
  assert.deepEqual(C.companyRails(items).map((r) => r.company),
    ["Big", "Alpha", "Zeta"]);
  assert.equal(C.companyRails(items, { max: 2 }).length, 2);
});

test("an item with no companies never invents a rail", () => {
  assert.deepEqual(C.companyRails([]), []);
  assert.deepEqual(C.companyRails([{ id: "a", companies: [] }, { id: "b" }]), []);
  assert.deepEqual(C.companyRails(null), []);
});

// ---------- item shape ----------

test("every normalised catalogue item carries a companies array", () => {
  const item = CATN.cinemetaItem({ id: "tt1160419", name: "Dune", type: "movie" });
  assert.ok(Array.isArray(item.companies));
  assert.deepEqual(item.companies, []);
});

// ---------- wiring ----------

test("the app loads the module before main.js and enriches every catalogue path", () => {
  const html = read("src/index.html");
  assert.ok(html.indexOf('src="companies.js"') > 0);
  assert.ok(html.indexOf('src="companies.js"') < html.indexOf('src="main.js"'));
  const main = read("src/main.js");
  assert.match(main, /const COMPANIES = window\.MivoCompanies \|\| null;/);
  // home, catalogue page and details all ask for companies.
  assert.ok(main.includes("enrichCompanies(rails.flatMap((r) => r.items));"));
  assert.ok(main.includes("    _pageCache.set(url, items);\n    enrichCompanies(items);"));
  assert.ok(main.includes("      _detailsCache.set(key, item);\n      enrichCompanies([item]);"));
});

test("companies are cached as a disposable catalog cache, never as user data", () => {
  const S = require("../src/storage.js");
  const R = require("../src/storage-registry.js");
  assert.equal(S.CACHE_CAPS["mivo-companies-cache"], 262144);
  assert.equal(R.classifyKey("mivo-companies-cache").kind, "cache");
  assert.equal(R.classifyKey("mivo-companies-cache").deletableByCacheCleanup, true);
  assert.ok(!S.USER_DATA_KEYS.includes("mivo-companies-cache"));
});

test("the rail has a name in both first-class languages", () => {
  assert.equal(i18n.railTitle("en", "Production Companies"), "Production Companies");
  assert.equal(i18n.railTitle("ar", "Production Companies"), "شركات الإنتاج");
});

test("a merged duplicate keeps both copies' companies", () => {
  const ORCH = require("../src/orchestrator.js");
  const merged = ORCH.dedupeMedia([
    { id: "tt1", title: "X", year: "2020", media_type: "movie",
      companies: ["Marvel Studios"] },
    { id: "tt1", title: "X", year: "2020", media_type: "movie",
      companies: ["Paramount Pictures"] },
  ]);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].companies.sort(),
    ["Marvel Studios", "Paramount Pictures"]);
});
