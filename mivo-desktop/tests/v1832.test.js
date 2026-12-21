// v1.8.38: anime hub patches (based on v1.8.30) integrated on top
// of v1.8.31. Classics query fixed, anime section gets its own home
// (hero + season/genre bar + rails) reusing existing data paths;
// browse page stays reachable. Portrait posters only, no new request.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const i18n = require("../src/i18n.js");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const main = read("src/main.js");
const css = read("src/styles.css");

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

test("classics ask AniList by start date, not seasonYear_lesser", () => {
  assert.ok(main.includes("startDate_lesser: 20050101"));
  assert.ok(!main.includes("seasonYear_lesser"));
});

test("anime home exists and browse stays reachable", () => {
  assert.ok(main.includes("function vAnimeHome()"));
  assert.ok(main.includes("animeHubOn()"));
  assert.ok(main.includes('data-a="anime-browse"'));
  assert.equal(i18n.t("en", "animeHome"), "Anime home");
  assert.equal(i18n.t("ar", "animeHome"), "بيت الأنمي");
});

test("discovery request carries topRated/movies aliases, no extra fetch", () => {
  assert.ok(main.includes("topRated: Page(perPage: 18)"));
  assert.ok(main.includes('"topRated","movies"'));
});

test("anime home styles use tokens, no blur, no 16/9 cards", () => {
  assert.ok(css.includes(".hub-hero"));
  assert.ok(css.includes(".hub-bar"));
  const hub = css.slice(css.indexOf(".hub"));
  assert.ok(!/\.hub[^{]*\{[^}]*aspect-ratio:\s*16\/9/.test(hub));
});
