// engine/ui: the designer's system v1 (Dec 2026), type and space.
//
// The token layer already existed from v1.8.6, but three later layers
// re-stated the same surfaces with off-system values (page title 32, card
// title 13.5/650 then 14/650, card meta 11px UPPERCASE with .06em tracking,
// an 8px card gap). This pins the system's numbers and the surfaces that now
// read them, so a later layer cannot quietly re-state them again.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const css = read("src/styles.css"), main = read("src/main.js");
const layer = css.slice(css.lastIndexOf("MIVO DESIGN SYSTEM v1"));

test("the type scale is the system's", () => {
  assert.ok(layer.includes("--fs-page:28px"));
  assert.ok(layer.includes("--fs-section:20px"));
  assert.ok(layer.includes("--fs-body:14px"));
  assert.ok(layer.includes("--fs-card:14.5px"));
  assert.ok(layer.includes("--fs-meta:12px"));
  assert.ok(layer.includes("--track-page:-.02em"));
  assert.ok(layer.includes("--track-section:-.01em"));
  assert.ok(layer.includes("--fs-display:clamp(44px,4.4vw,56px)"));
});

test("the space scale is the system's", () => {
  assert.ok(layer.includes("--pad-page:32px"));
  assert.ok(layer.includes("--section-top:38px"));
  assert.ok(layer.includes("--heading-gap:14px"));
  assert.ok(layer.includes("--gap-card:16px"));
  assert.ok(layer.includes("@media(max-width:1499px){:root{--pad-page:24px}}"));
  assert.ok(layer.includes("@media(max-width:860px){:root{--pad-page:16px}}"));
});

test("page title, section heading, card title and meta read the tokens", () => {
  assert.ok(layer.includes(".ph h1{font-size:var(--fs-page)"));
  assert.ok(layer.includes(".rh h2,.rail .rh h2{font-size:var(--fs-section)"));
  assert.ok(layer.includes(".mc .cap b{font-size:var(--fs-card)"));
  assert.ok(layer.includes(".mc .cap span{font-size:var(--fs-meta)"));
  assert.ok(layer.includes(".car{gap:var(--gap-card)}"));
  const meta = layer.slice(layer.indexOf(".mc .cap span{"));
  assert.ok(meta.slice(0, 200).includes("text-transform:none"));
  assert.ok(meta.slice(0, 200).includes("letter-spacing:0"));
});

test("Arabic keeps Cairo, no tracking, and Latin numerals", () => {
  assert.ok(layer.includes("[dir=rtl] body{font-family:Cairo"));
  assert.ok(layer.includes("[dir=rtl] .mc .cap b"));
  assert.ok(main.includes('ar:"ar-EG-u-nu-latn",eg:"ar-EG-u-nu-latn"'));
  assert.ok(!main.includes('{ar:"ar-EG",eg:"ar-EG"'));
});
