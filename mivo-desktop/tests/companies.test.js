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
  assert.deepEqual(C.parseWikidata(null), { companies: {}, companyIds: {}, articles: {} });
  assert.deepEqual(C.parseWikidata({}), { companies: {}, companyIds: {}, articles: {} });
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

// ---------- identity and logo ----------

test("the infobox's wikilink is the company's article, and that is what resolves it", () => {
  // A label lookup for "Netflix" answers four different entities; the
  // article a person linked answers exactly one.
  const wikitext = [
    "{{Infobox television",
    "| company = {{plainlist|",
    "* [[Netflix]]",
    "* [[Warner Bros. Television|Warner Bros. TV]]",
    "* Some Unlinked Studio",
    "}}",
    "}}",
  ].join("\n");
  const hit = C.companiesFromInfobox(wikitext);
  assert.deepEqual(hit.names, ["Netflix", "Warner Bros. TV", "Some Unlinked Studio"]);
  assert.equal(hit.articles["Netflix"], "Netflix");
  assert.equal(hit.articles["Warner Bros. TV"], "Warner Bros. Television");
  assert.equal(hit.articles["Some Unlinked Studio"], undefined);
});

test("article titles become Q-ids, following a redirect to the page that answered", () => {
  const url = C.wikipediaIdsUrl(["Netflix", "Warner Bros. Television"]);
  assert.match(url, /action=query/);
  assert.match(url, /ppprop=wikibase_item/);
  assert.match(url, /redirects=1/);
  assert.match(url, /titles=Netflix%7CWarner%20Bros.%20Television/);
  assert.equal(C.wikipediaIdsUrl([]), null);
  const ids = C.parseWikipediaIds({ query: {
    normalized: [{ from: "mgm television", to: "Mgm television" }],
    redirects: [{ from: "Mgm television", to: "Metro-Goldwyn-Mayer Television" }],
    pages: { "1": { title: "Netflix", pageprops: { wikibase_item: "Q907311" } },
      "2": { title: "Metro-Goldwyn-Mayer Television", pageprops: { wikibase_item: "Q1753712" } },
      "3": { title: "No Item", pageprops: {} } },
  } });
  assert.equal(ids.Netflix, "Q907311");
  assert.equal(ids["Metro-Goldwyn-Mayer Television"], "Q1753712");
  assert.equal(ids["mgm television"], "Q1753712");
  assert.equal(ids["No Item"], undefined);
});

test("a slug is stable, readable and derived from the name alone", () => {
  assert.equal(C.companySlug("Warner Bros. Entertainment"), "warner-bros-entertainment");
  assert.equal(C.companySlug("  Marvel Studios  "), "marvel-studios");
  assert.equal(C.companySlug("Lionsgate Television"), C.companySlug("Lionsgate Television"));
  assert.equal(C.companySlug("A&E Networks"), "a-and-e-networks");
  assert.equal(C.companySlug("شركات الإنتاج"), "شركات-الإنتاج");
});

test("a company with no logo still has something to draw", () => {
  assert.equal(C.companyInitials("Warner Bros. Entertainment"), "WB");
  assert.equal(C.companyInitials("MAPPA"), "MA");
  assert.equal(C.companyInitials("101 Studios"), "1S");
  assert.equal(C.companyInitials(""), "?");
});

test("the logo query asks P154 and the URL is a Commons thumbnail", () => {
  const q = C.logoQuery(["Q367466", "bad", "Q907311"]);
  assert.match(q, /VALUES \?item \{ wd:Q367466 wd:Q907311 \}/);
  assert.match(q, /wdt:P154/);
  assert.equal(C.logoQuery(["bad"]), null);
  const files = C.parseLogoBindings({ results: { bindings: [
    { item: { value: "http://www.wikidata.org/entity/Q367466" },
      logo: { value: "http://commons.wikimedia.org/wiki/Special:FilePath/Marvel%20Studios%202016%20logo.svg" } },
  ] } });
  assert.equal(files.Q367466, "Marvel Studios 2016 logo.svg");
  assert.equal(C.logoUrl(files.Q367466),
    "https://commons.wikimedia.org/wiki/Special:FilePath/Marvel_Studios_2016_logo.svg?width=240");
  assert.equal(C.logoUrl(null), null);
});

test("a rail groups by identity, so one company under two spellings is one tile", () => {
  const items = [
    { id: "a", companyRefs: [{ name: "Marvel Studios", id: "Q367466", slug: "marvel-studios", logo: "x" }] },
    { id: "b", companyRefs: [{ name: "Marvel Studios", id: "Q367466", slug: "marvel-studios", logo: "x" }] },
    { id: "c", companyRefs: [{ name: "Marvel Studios", id: "Q367466", slug: "marvel-studios", logo: "x" }] },
  ];
  const rails = C.companyRails(items);
  assert.equal(rails.length, 1);
  assert.equal(rails[0].id, "Q367466");
  assert.equal(rails[0].slug, "marvel-studios");
  assert.equal(rails[0].logo, "x");
  assert.equal(rails[0].initials, "MS");
});

test("a tile without a logo carries initials rather than a blank", () => {
  const items = [1, 2, 3].map((n) => ({ id: "t" + n,
    companies: ["Great Oaks Productions"] }));
  const rails = C.companyRails(items);
  assert.equal(rails[0].logo, null);
  assert.equal(rails[0].initials, "GO");
  assert.equal(rails[0].slug, "great-oaks-productions");
});
