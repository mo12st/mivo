// The banner's foot defocuses into the page: a soft copy of the same
// backdrop, drawn from the 480px file, masked in at the bottom. It buys
// its softness from resolution, so it needs no filter and no
// backdrop-filter, and the app-wide reset stays as it is.
//
// Two things would rot here: the layer sliding back inside the parallax
// wrapper (where a transform sits between it and the compositor, which is
// where the mask got dropped once), and a second layer picking up a filter.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8").replace(/\r\n/g, "\n");
const main = read("src/main.js");
const css = read("src/styles.css");

test("the defocus layer is a sibling of the parallax wrapper, not a child", () => {
  assert.match(main, /<div class="dback-in">\$\{bannerArt\(item\)\}<\/div>\$\{softFootHtml\(item\)\}/,
    "the soft layer sits beside .dback-in inside the banner");
});

test("the defocus layer is one named selector and it uses no filter", () => {
  const rule = css.match(/\.dback-soft\{[^}]*\}/);
  assert.ok(rule, ".dback-soft exists");
  assert.match(rule[0], /pointer-events:none/, "it cannot swallow clicks");
  assert.ok(!/filter:/.test(rule[0]), "no filter on the defocus layer");
  assert.ok(!/backdrop-filter/.test(rule[0]), "no backdrop-filter on the defocus layer");
  assert.match(rule[0], /mask-image:linear-gradient/, "the ramp is a mask");
  // exactly one rule defines it
  assert.equal((css.match(/\.dback-soft\{/g) || []).length, 1);
});

test("the soft copy comes from the small backdrop, not a new request", () => {
  assert.match(main, /const softFootHtml = \(i\) => \{[\s\S]{0,400}?background\\\/small\\\//);
});
