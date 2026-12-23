// v1.8.137 emergency: owner on v1.8.135 "disaster: hangs, ugly
// shape, clicks ignored". Lite CSS from 134/135 must not return:
// content-visibility on rails/cards (layout pop, moving click
// targets), universal transition-duration, blank hovered cards
// (cap hidden + hcap none), flattened poster clip, shrunken hero.
// Sound pack must not parse on the click path.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js"), css = read("src/styles.css");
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
test("lite has no layout containment or universal transitions", () => {
  assert.ok(!css.includes("body.lite .rail,body.lite .mc,body.lite .tc{content-visibility"));
  assert.ok(!css.includes("body.lite *{transition-duration"));
  assert.ok(!css.includes("body.lite .spot-hero{height:clamp(300px"));
  assert.ok(!css.includes("body.lite .poster,body.lite .dposter{clip-path:none}"));
});
test("hovered lite rail card grows and keeps its caption band", () => {
  // engine/ui: the blank hovered card this test was written against
  // (cap hidden + no hcap) must never return. Lite now shows the same
  // caption band the non-lite card shows, under the 1.6 enlargement.
  assert.ok(css.includes("body.lite .mc.hv:not(.ranked):hover,body.lite .mc.hv:not(.ranked):focus-visible{transform:scale(var(--hv))}"));
  assert.ok(!css.includes("body.lite .mc.hv:not(.ranked):hover > .cap,body.lite .mc.hv:not(.ranked):focus-visible > .cap{visibility:visible}"));
  assert.ok(!css.includes("body.lite .mc.hv:not(.ranked):hover > .hcap"));
});
test("sound pack idle-loads, never on click path", () => {
  assert.ok(main.includes("function scheduleUiSounds()"));
  assert.ok(main.includes("requestIdleCallback"));
  assert.ok(!main.includes("function uiCue(kind, force) {\n  ensureUiSounds();"));
});
test("invisible lite wins stay: ambient and art gates", () => {
  // engine/ui: the trailer gate left this set on purpose - the in-card
  // trailer is his own request and lite now bounds its cost with a
  // slower dwell instead of refusing it. The invisible wins stay.
  assert.ok(!main.includes("if (liteMode()) return; // no YouTube embed decode"));
  assert.ok(main.includes("if (liteMode()) return; // full-viewport crossfade"));
  assert.ok(main.includes("if (liteMode()) return; // hover downloads"));
});
test("GOT: no fake star 0, honest now-playing, TV server pinned first", () => {
  const norm = require("../src/catalog-normalize.js");
  const item = norm.cinemetaItem({ id: "tt0944947", name: "Game of Thrones",
    type: "series", imdbRating: "0",
    videos: [{ season: 1, episode: 1, name: "Winter Is Coming", rating: "0" }] },
    (eps) => eps);
  assert.equal(item.rating, null);
  assert.equal(item.episodes[0].rating, null);
  assert.ok(main.includes("const isPlaying = isCur && !!playCtx?.session?.confirmed"));
  assert.ok(main.includes("&& !playerFailState;"));
  assert.ok(main.includes("+ ((b.tmdbKeyed ? 1000 : 0) - (a.tmdbKeyed ? 1000 : 0)))"));
  assert.ok(main.includes("srv.tv(tmdb, target.season ?? episode.season, episode.episode)"));
});
