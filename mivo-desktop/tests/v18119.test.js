const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
const main = read("src/main.js");
const block = main.slice(main.indexOf("async function tmdbIdFor"),
  main.indexOf("const proxyStreamUrl"));

test("cinemetaItem carries moviedb_id as tmdb_id", () => {
  assert.ok(read("src/catalog-normalize.js")
    .includes("tmdb_id: /^\\d+$/.test(_str(v.moviedb_id)")); // moved v1.8.131
});

test("carried TMDB id wins before any network lookup", () => {
  assert.ok(block.indexOf("item?.tmdb_id") < block.indexOf("query.wikidata.org"));
  assert.ok(block.includes("if (/^\\d+$/.test(carried)) return carried;"));
});

test("Wikidata query asks both TMDB properties", () => {
  assert.ok(block.includes("wdt:P4947 ?tmdb } UNION { ?w wdt:P4983 ?tmdb"));
});

test("Cinemeta moviedb_id is the fallback resolver", () => {
  assert.ok(block.includes("/meta/${kind}/${imdb}.json"));
  assert.ok(block.includes("d?.meta?.moviedb_id"));
});

test("negative TMDB answers expire in 6h, positives keep 30d", () => {
  assert.ok(block.includes("6 * 3600000"));
  assert.ok(block.includes("30 * 86400000"));
});
