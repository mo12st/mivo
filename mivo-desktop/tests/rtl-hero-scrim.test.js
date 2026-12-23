// engine/ui: the RTL mirror of the hero scrim.
//
// The designer's RTL plate reported the hero scrim darkening the wrong side
// in Arabic. At desktop widths the mirror was already right. The real break
// was the unscoped `[dir=rtl] .spot-hero .shade` rule: at (0,3,0) it beat the
// stacked-hero rule at max-width:900px (0,2,0), so on a narrow window Arabic
// kept a right-edge gradient where the layout wants a floor, and the stacked
// title and overview sat on bright artwork. Verified in a real render at
// 820px before and after: background-image went from linear-gradient(270deg…)
// to linear-gradient(0deg…), matching English at the same width.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const css = fs.readFileSync(path.join(__dirname, "..", "src", "styles.css"), "utf8")
  .replace(/\r\n/g, "\n");

test("the hero's RTL mirror is scoped to the widths that use the horizontal scrim", () => {
  assert.ok(css.includes("@media(min-width:901px){[dir=rtl] .spot-hero .shade{background:linear-gradient(270deg,var(--bg2),transparent 16%)}}"));
  assert.ok(!css.includes("[dir=rtl] .spot-hero .shade{background:linear-gradient(270deg,var(--bg2),transparent 16%)}\n"));
});

test("the stacked hero keeps its floor gradient in both directions", () => {
  // The max-width:900px rule must stay unscoped by direction: it is a
  // vertical floor, and a direction-specific override must never outrank it.
  assert.ok(css.includes(".spot-hero .shade{inset-inline-start:0;background:linear-gradient(0deg,"));
  const stacked = css.slice(css.indexOf("@media(max-width:900px)"));
  assert.ok(stacked.includes(".spot-hero .shade{inset-inline-start:0;background:linear-gradient(0deg,"));
});

test("the base carousel scrim still mirrors for Arabic", () => {
  assert.ok(css.includes("[dir=rtl] .shade{background:linear-gradient(270deg,rgba(16,16,18,.94) 0%"));
});
