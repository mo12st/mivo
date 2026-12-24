// engine/ui: the hero scrim's dark stop sits on the copy side.
//
// The designer's RTL plate reported the Home hero scrim darkening the side the
// copy is not on, so the synopsis ran over the bright part of the backdrop.
// Two rules used to decide direction separately: a blind `[dir=rtl] .shade`
// mirror, and a `@media(min-width:901px)` override on the split hero. Either
// could end up pointing away from the copy whenever the copy's own side was
// set elsewhere, and the width-scoped one desynced the moment the stacked
// breakpoint moved. Direction is now one token, --scrim-from: 90deg in English
// (dark stop at the left edge, where the copy sits), 270deg in Arabic (dark
// stop at the right edge, where the copy sits). Verified in a render at
// 1600x900: the computed scrim is linear-gradient(90deg…) in English and
// linear-gradient(270deg…) in Arabic, and the paragraph never leaves the copy
// column at 1600, 1180, 1100, 1000, 950 or 901px.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const css = fs.readFileSync(path.join(__dirname, "..", "src", "styles.css"), "utf8")
  .replace(/\r\n/g, "\n");

test("the scrim angle is one token: 90deg in English, 270deg in Arabic", () => {
  assert.ok(css.includes("--scrim-from:90deg"), "root token missing");
  assert.ok(css.includes("[dir=rtl]{--scrim-from:270deg}"), "RTL token missing");
});

test("both hero scrims take their direction from that token", () => {
  assert.ok(css.includes(".shade{position:absolute;inset:0;background:linear-gradient(var(--scrim-from),"));
  assert.ok(css.includes(".spot-hero .shade{inset-inline-start:43%;bottom:64px;background:linear-gradient(var(--scrim-from),var(--bg2),transparent 16%)}"));
});

test("no rule mirrors a hero scrim without moving the copy with it", () => {
  // The blind mirrors are gone: neither the plain one nor the width-scoped one
  // may come back, because neither knows where the copy sits.
  assert.ok(!css.includes("[dir=rtl] .shade{background:linear-gradient(270deg,"));
  assert.ok(!css.includes("[dir=rtl] .spot-hero .shade{background:linear-gradient(270deg,"));
});

test("the stacked hero keeps its direction-free floor gradient", () => {
  // At <=900px the copy sits on the bottom of the plate, so the scrim is a
  // floor in both directions and must not read the horizontal token.
  assert.ok(css.includes(".spot-hero .shade{inset-inline-start:0;background:linear-gradient(0deg,"));
});
