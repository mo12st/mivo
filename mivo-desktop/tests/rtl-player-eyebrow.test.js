// engine/ui: the Arabic eyebrow in the player's next-up card.
//
// The designer's player plate caught the Arabic eyebrow touching the title
// under it, and at the Latin size it is not legible. Arabic has no uppercase,
// the .08em tracking breaks the joins, and 2px of flex gap leaves Cairo's
// ink against the title. The fix is a [dir=rtl] rule only: the Latin eyebrow
// keeps its 11px/800/.08em/2px.
//
// Verified in a render of the real next-up card at 900x260, 2x: before, the
// eyebrow computed 11px/800, letter-spacing 0.88px, 2px to the title; after,
// 11px/700 Cairo, line-height 15.4px (1.4), letter-spacing normal, 9px to the
// title.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const css = fs.readFileSync(path.join(__dirname, "..", "src", "styles.css"), "utf8")
  .replace(/\r\n/g, "\n");

test("the Arabic eyebrow is Cairo 700 at 11px with 1.4 line and no tracking", () => {
  assert.ok(css.includes("[dir=rtl] .nextup .nu-tx small{font-size:11px;font-weight:700;line-height:1.4;letter-spacing:0;margin-bottom:7px}"));
});

test("the eyebrow keeps 9px of air above the title (2px flex gap + 7px)", () => {
  assert.ok(css.includes(".nextup .nu-tx{display:flex;flex-direction:column;gap:2px;min-width:0}"));
  const rule = css.slice(css.indexOf("[dir=rtl] .nextup .nu-tx small{"));
  assert.ok(rule.includes("margin-bottom:7px"), "the 7px that makes up 9px is gone");
});

test("the Latin eyebrow is untouched", () => {
  assert.ok(css.includes(".nextup .nu-tx small{color:var(--red);font-weight:800;letter-spacing:.08em;text-transform:uppercase;font-size:11px}"));
});
