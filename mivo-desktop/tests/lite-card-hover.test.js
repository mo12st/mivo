// engine/ui: the home card's two behaviours he asked for - it grows on
// hover, and the trailer plays inside it - were both switched off on
// any lite machine, and his is one: liteMode() is true at two cores, or
// at four with GPU acceleration off, which is the shipped default.
// So the feature existed in the source and could never run for him.
// These pin the contract that replaced it: lite keeps both behaviours
// and pays for them with a slower intent dwell, one embed at a time,
// muted, stopped the moment the pointer leaves.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js"), css = read("src/styles.css");

test("lite no longer refuses the in-card trailer", () => {
  assert.ok(!main.includes("if (liteMode()) return; // no YouTube embed decode"));
  assert.ok(main.includes("const trailerIntentDelay = () => (liteMode() ? 1100 : 700);"));
  assert.ok(main.includes("}, trailerIntentDelay());"));
});

test("the trailer is still one embed, muted, and dies with the pointer", () => {
  // The cost bound is what makes lite safe, so it may not be dropped
  // while the feature is on: muted autoplay, one slot element, and the
  // leave/click/scroll paths still stop it.
  assert.ok(main.includes("{ mute: true, api: true, origin: location.origin }"));
  assert.ok(main.includes("if (trailerSlotEl) { trailerSlotEl.innerHTML = \"\"; trailerSlotEl.remove(); }"));
  assert.ok(main.includes("document.addEventListener(\"pointerout\""));
  assert.ok(main.includes("document.addEventListener(\"scroll\", stopTrailerPreview,"));
  assert.ok(main.includes("document.addEventListener(\"click\", stopTrailerPreview, true);"));
});

test("lite keeps the enlargement, and only the rail card has it", () => {
  assert.ok(css.includes("body.lite .mc.hv:not(.ranked):hover,body.lite .mc.hv:not(.ranked):focus-visible{transform:scale(var(--hv))}"));
  assert.ok(css.includes(".mc.hv{--hv:1.6}"));
  // The flat lift on grid cards stays off in lite: it is the rule the
  // lite block was written for and it is not part of his request.
  assert.ok(css.includes("body.lite .mc:hover,body.lite .char-card:hover,"));
});
