// v1.8.38: anime hub audit fixes — selected-season label, filters on
// every rail, hub/browse state in Back, See-all lands in browse.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const main = read("src/main.js");

test("version is 1.8.64 everywhere", () => {
  assert.equal(JSON.parse(read("package.json")).version, "1.8.133");
  assert.ok(read("src-tauri/Cargo.toml").includes('version = "1.8.133"'));
  assert.equal(JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.133");
});

test("hub bar and hero label follow the selected season", () => {
  const bar = main.slice(main.indexOf("const animeHubBar"), main.indexOf("function animeHubInner"));
  assert.ok(bar.includes("const sel = animeSeasonSel"));
  assert.ok(bar.includes("x === sel.season"));
  assert.ok(bar.includes("<b>${sel.year}</b>"));
  assert.ok(bar.includes('data-a="anime-season-now"'));
  const hero = main.slice(main.indexOf("const animeHubHero"), main.indexOf("const animeHubBar"));
  assert.ok(hero.includes("const cur = animeSeasonSel"));
});

test("airing and fresh-episode rails respect filters", () => {
  assert.ok(main.includes("const airing = (rows?.airing || []).filter((r) => allowedContent(r.item) && isAnime(r.item) && !inNotInt(r.item.id))"));
  assert.ok(main.includes("animeEpisodeRail((rows?.fresh || []).filter((r) => allowedContent(r.item) && isAnime(r.item) && !inNotInt(r.item.id)))"));
});

test("hub/browse state survives Back and nav lands on hub", () => {
  assert.ok(main.includes("animeSeasonSel: { ...animeSeasonSel }, animeBrowse,"));
  assert.ok(main.includes("animeBrowse = !!entry.animeBrowse;"));
  assert.ok(main.includes('if (el.dataset.to === "anime") animeBrowse = false;'));
  assert.ok(main.includes('"home-season-all": () => { animeSeasonSel = currentAnimeSeason(); animeBrowse = true;'));
});
