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

// Rewritten deliberately (2026-12-24). This guard used to require the foot
// to be painted from the provider's 480px backdrop, on the assumption that
// the small and medium files are the same picture at two sizes. For some
// titles they are not: on Blue Box the small file is a different scene, so
// the mask's first stop drew a hard line across the hero at y=458 where one
// picture became another. The rule now is that the banner paints exactly one
// picture, and the foot is carried by the banner's own gradient.
test("the banner paints one picture: no second backdrop under the foot", () => {
  assert.match(main, /const softFootHtml = \(\) => \{/,
    "the soft foot paints nothing, so it takes no item");
  assert.ok(!/softFootHtml = [\s\S]{0,900}?background-image/.test(main),
    "no second picture is painted inside the banner");
});
