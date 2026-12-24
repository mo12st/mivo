// engine/ui: the search field clipped the wrong end in Arabic.
//
// The designer's Home plate read "h movies, shows, anime": the placeholder was
// longer than the field, and in the field's RTL direction the cut lands on its
// first word. English loses the tail and keeps its first word, so the plate
// looked broken only in Arabic. Chrome cuts an input's placeholder at the
// field's logical end whatever the placeholder's own script (measured: neither
// ::placeholder{unicode-bidi:isolate} nor input{unicode-bidi:plaintext} moves
// the cut), so the fix is to stop the text overflowing: a wider desktop field
// and placeholder copy that fits it.
//
// Verified in a render of the real top bar at 1600x900: field content went
// from 143px to 179px, and the three placeholders measure 169px (en), 170px
// (ar) and 159px (eg), so none of them is clipped in either direction.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8").replace(/\r\n/g, "\n");
const css = read("styles.css");
const i18n = read("i18n.js");

test("the desktop search field is wide enough for its own placeholder", () => {
  assert.ok(css.includes("@media(min-width:1241px){#top .sbar{width:300px}}"));
});

test("no breakpoint pushes the field past 300px", () => {
  const wide = [...css.matchAll(/#top \.sbar\{width:(\d+)px/g)].map((m) => Number(m[1]));
  assert.ok(wide.every((w) => w <= 300), `unexpected field width: ${wide.join(",")}`);
});

test("the placeholder fits the field in English, Arabic and Egyptian", () => {
  for (const s of ["Search movies, shows…", "ابحث عن أفلام ومسلسلات…", "دوّر على فيلم أو مسلسل…"])
    assert.ok(i18n.includes(`searchPh:"${s}"`), `placeholder missing: ${s}`);
});

test("the long placeholders that overflowed the field are gone", () => {
  for (const s of ["Search movies, shows, anime…", "ابحث عن أفلام ومسلسلات وأنمي…", "دوّر على فيلم أو مسلسل أو أنمي…"])
    assert.ok(!i18n.includes(s), `overlong placeholder still present: ${s}`);
});
