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

// Rewritten deliberately (2026-12-24): the layer this guarded is gone. It
// painted the provider's 480px backdrop under the medium one, which on some
// titles is a different photograph, so its mask drew a hard line across the
// hero. The rule now is that the layer does not exist at all - no dead CSS
// for the next agent to reason about.
test("the defocus layer is gone, and no filter took its place", () => {
  assert.equal((css.match(/\.dback-soft\{/g) || []).length, 0,
    "no .dback-soft rule is left behind");
  assert.ok(!/\.dback-soft/.test(main), "nothing renders it");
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
