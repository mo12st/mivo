const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
const css = read("src/home-details.css");
const html = read("src/index.html");
test("home-details sheet loads last", () => {
  assert.ok(html.indexOf("home-details.css") > html.indexOf("details-pass2.css"));
});
test("full-bleed hero, no dots, glass without backdrop-filter", () => {
  assert.match(css, /\.spot\.spot-hero\{height:82vh/);
  assert.match(css, /\.spot-dots\{display:none\}/);
  assert.ok(!/backdrop-filter\s*:/.test(css));
});
test("avatar chrome and 4K badge preserved", () => {
  assert.match(css, /#top \.prof-top\{flex:none\}/);
  assert.match(css, /\.q4k\{/);
});
test("build 931: hero not pulled into nav, logo capped, meta one line", () => {
  assert.match(css, /\.spot\.spot-hero\{[^}]*margin:0!important/);
  assert.match(css, /\.spot-hero \.spot-logo\{[^}]*max-height:120px/);
  assert.match(css, /\.spot-hero \.sc\{position:absolute;[^}]*bottom:0;top:auto/);
  assert.match(css, /\.spot-hero \.meta\{[^}]*flex-wrap:nowrap;white-space:nowrap/);
});
test("build 931: top bar fits 1024, avatar inside; details meta unclipped", () => {
  assert.match(css, /#top\{padding-inline:16px!important;gap:8px!important\}/);
  assert.match(css, /\.dmain\{[^}]*margin-top:-96px!important/);
  assert.match(css, /\.dinfo \.facts-line\{position:relative;z-index:5/);
});
