// A mirror is never a second rule.
//
// Two equal-specificity rules are decided by source order, and a top-level
// [dir=rtl] rule outranks every media query that restates the base selector.
// That is how the Arabic details page broke for a night: the RTL mirror of a
// scrim beat the narrow-window floor rule, and the stacked title sat on raw
// art at 1.17:1. The rule here is that a direction mirror is a substitution
// (a custom property or a logical property), never a duplicate rule - so
// there is nothing for a media query to lose to.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const css = fs.readFileSync(path.join(__dirname, "..", "src/styles.css"), "utf8")
  .replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");

// Which properties a selector sets inside a media query, and which a
// top-level [dir=rtl] rule sets for the same selector. The harm is not the
// restatement itself, it is a restatement of the SAME property: the mirror
// then wins on source order and the media query never applies.
// A shorthand and its longhands are the same property for this purpose:
// the trailer pill's mirror set `padding` while the media query set
// `padding-inline-end`, and that is the pair that broke the layout.
const SHORTHANDS = ["padding", "margin", "inset", "border", "background",
  "font", "gap", "overflow", "flex", "grid", "place", "mask", "transform",
  "transition", "animation"];
const family = (p) => SHORTHANDS.find((f) => p === f || p.startsWith(f + "-")) || p;
const propsOf = (body) => new Set((body.match(/[a-z-]+(?=\s*:)/g) || [])
  .filter((p) => !p.startsWith("--")).map(family));

const mediaProps = new Map(); // selector -> Set(property)
const mediaRe = /@media[^{]*\{((?:[^{}]*\{[^}]*\})*)\}/g;
let m;
while ((m = mediaRe.exec(css))) {
  const ruleRe = /([^{}]+)\{([^}]*)\}/g;
  let r;
  while ((r = ruleRe.exec(m[1]))) {
    const props = propsOf(r[2]);
    for (const one of r[1].split(",")) {
      const sel = one.trim();
      if (!sel) continue;
      if (!mediaProps.has(sel)) mediaProps.set(sel, new Set());
      for (const p of props) mediaProps.get(sel).add(p);
    }
  }
}

const clashes = [];
const topRe = /(^|\n)\s*(\[dir=rtl\][^{]+)\{([^}]*)\}/g;
while ((m = topRe.exec(css))) {
  const props = propsOf(m[3]);
  for (const one of m[2].split(",")) {
    const sel = one.trim();
    if (!sel.startsWith("[dir=rtl]")) continue;
    const base = sel.replace(/^\[dir=rtl\]\s*/, "").trim();
    const declared = mediaProps.get(base);
    if (!declared) continue;
    for (const p of props) if (declared.has(p)) clashes.push(`${base} {${p}}`);
  }
}

test("no top-level RTL rule restates a property a media query sets on the same selector", () => {
  assert.deepEqual(clashes, [],
    `these RTL mirrors outrank a media-query rule on the same property: ${clashes.join(", ")}`);
});

test("the detector catches the defect it was written for", () => {
  // The Arabic trailer pill: an RTL mirror of `padding` beat the narrow
  // layout's `padding-inline-end` because the mirror sat at top level.
  const sample = `
    .dbanner-trailer{padding-block:0;padding-inline:8px 20px}
    [dir=rtl] .dbanner-trailer{padding:0 8px 0 20px}
    @media(max-width:720px){.dbanner-trailer{padding-inline-end:16px}}
  `;
  const found = [];
  const topRe2 = /(^|\n)\s*(\[dir=rtl\][^{]+)\{([^}]*)\}/g;
  const mp = new Map([[".dbanner-trailer", new Set([family("padding-inline-end")])]]);
  let x;
  while ((x = topRe2.exec(sample))) {
    for (const one of x[2].split(",")) {
      const base = one.replace(/^\[dir=rtl\]\s*/, "").trim();
      if (!mp.has(base)) continue;
      for (const p of propsOf(x[3])) if (mp.get(base).has(p)) found.push(p);
    }
  }
  assert.ok(found.length > 0, "the detector must report the trailer pill");
});

test("the banner's floor is one rule with no direction variant", () => {
  // The band that ties art into field is vertical: only its horizontal stop
  // mirrors, through --inl. Eleven declarations of it once shipped, five of
  // them RTL copies that outranked the intent.
  const base = css.match(/\.dback::after\{[^}]*\}/g) || [];
  assert.equal(base.length, 1, "exactly one .dback::after rule");
  assert.ok(!/\[dir=rtl\]\s*\.dback::after/.test(css), "no RTL variant of it");
  assert.match(base[0], /--inl|linear-gradient\(0deg/, "it is vertical, not mirrored");
});

test("the direction token exists in both directions", () => {
  assert.match(css, /:root\{[^}]*--inl:\s*to right/);
  assert.match(css, /\[dir=rtl\]\{[^}]*--inl:\s*to left/);
});
