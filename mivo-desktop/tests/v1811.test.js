// v1.8.11 poster scroll/pull fixes from his screenshots: grid
// posters and genre chips scrolled under the transparent floating
// top bar and collided with the logo/nav/search; a derived part
// whose own poster failed silently pulled the parent poster via
// inherited poster_alt_url/logo_url (duplicate cards); and the
// season catalog showed AniList's capped total as "50 of 5000".
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const css = read("src/styles.css");
const ORCH = require("../src/orchestrator.js");

test("top bar goes solid once posters scroll under it", () => {
  assert.ok(main.includes('classList.toggle("view-scrolled"'));
  assert.ok(main.includes('e.target?.id === "view") syncTopBar()'));
  assert.ok(css.includes("body.view-scrolled #top{background:var(--bg)"));
  // No blur added for the solid header (Core 2 Duo budget).
  const rule = css.slice(css.indexOf("body.view-scrolled #top"));
  assert.ok(!rule.slice(0, 200).includes("backdrop-filter"));
});

test("derived part never inherits the parent poster/logo", () => {
  const parent = { id: "tt1", media_type: "series", title: "Show",
    poster_url: "parent.jpg", poster_alt_url: "parent-alt.jpg",
    logo_url: "parent-logo.png", backdrop_url: "parent-bg.jpg" };
  const index = { tt1: [
    { season: 1, name: null, poster: "s1.jpg", count: 10 },
    { season: 2, name: "Show: Part Two", poster: "s2.jpg", count: 10 },
  ] };
  const out = ORCH.expandSeasonEntries([parent], index);
  const derived = out.find((i) => i._seasonEntry);
  assert.ok(derived, "derived entry exists");
  assert.strictEqual(derived.poster_url, "s2.jpg");
  assert.strictEqual(derived.poster_alt_url, null);
  assert.strictEqual(derived.logo_url, null);
  assert.notStrictEqual(derived.backdrop_url, "parent-bg.jpg");
});

test("season count never shows AniList's capped 5000 total", () => {
  assert.ok(main.includes("animeSeasonState.total >= 5000 ? 0"));
});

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
