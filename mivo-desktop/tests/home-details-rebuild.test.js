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
