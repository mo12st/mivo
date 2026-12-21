// v1.8.38: anime hub audit fixes — selected-season label, filters on
// every rail, hub/browse state in Back, See-all lands in browse.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const main = read("src/main.js");

test("the version is one number in package.json, tauri.conf.json and Cargo.toml", () => {
  // Pinning the literal here meant every version bump turned the prebuild
  // gate red and blocked the release (1.8.145 and 1.8.146 both died on
  // this). The invariant is that the three files agree, not that they say
  // any particular number.
  const fs = require("node:fs"), path = require("node:path");
  const at = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
  const pkg = JSON.parse(at("package.json")).version;
  const conf = JSON.parse(at("src-tauri/tauri.conf.json")).version;
  const cargo = /\[package\][\s\S]*?\nversion = "([^"]+)"/.exec(at("src-tauri/Cargo.toml"))[1];
  assert.match(pkg, /^\d+\.\d+\.\d+$/);
  assert.equal(conf, pkg);
  assert.equal(cargo, pkg);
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
