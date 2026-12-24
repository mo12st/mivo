// v1.5.7 — neon mockup (his screenshot): no sidebar, floating top
// icon pill with the active section expanded, brand top-start,
// search + profile top-end, edge-to-edge hero.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "..", "src", "styles.css"), "utf8");
const html = fs.readFileSync(path.join(__dirname, "..", "src", "index.html"), "utf8");
const { withoutGlass } = require("./glass-exception");

test("nav pill carries browsing sections, nothing dropped", () => {
  const side = main.slice(main.indexOf("function renderSide()"),
    main.indexOf("function renderTop()"));
  // v1.6.9: History/Taste/Downloads/Extensions/Settings moved to
  // the profile menu; the pill itself is browsing-only.
  // F direction: the sections are words in the top bar, so the item
  // template moved out of renderSide and renderSide now only refreshes
  // the items inside the nav that renderTop builds.
  assert.ok(side.includes("NAV.map(navItem)"));
  assert.ok(main.includes("const navItem = ([k]) =>"));
  assert.ok(!side.includes("prof-side"), "profile left the sidebar");
  assert.ok(!side.includes("brand"), "brand left the sidebar");
  for (const k of ["home","discover","movies","tv","anime","animation",
      "library","history","taste","downloads","extensions","settings",
      "profile"])
    assert.ok(main.includes(`["${k}",`), k);
});

test("top bar: brand + back start, search + profile end", () => {
  const top = main.slice(main.indexOf("function renderTop()"),
    main.indexOf("function applyLang()"));
  assert.ok(top.indexOf('class="brand"') < top.indexOf('data-a="back"'));
  assert.ok(top.indexOf('class="sbar"') < top.indexOf('class="prof-top'));
  assert.ok(top.includes('data-a="prof"'));
  assert.ok(!top.includes('data-a="sidebar"'), "no sidebar toggle left");
});

test("neon shell CSS: centred pill, expanded active, full-bleed hero", () => {
  const block = withoutGlass(css).slice(withoutGlass(css).indexOf("v1.5.7 — neon mockup"));
  assert.ok(block.includes("#side{position:absolute;top:13px;left:50%"));
  assert.ok(block.includes("#side .ni.on .lbl{display:inline}"));
  assert.ok(block.includes(".collapsed #side .ni.on .lbl{display:none}"));
  assert.ok(block.includes(".app{padding:0;gap:0"));
  assert.ok(block.includes(".col{border:0;border-radius:0"));
  assert.ok(!/backdrop-filter/.test(block), "no backdrop blur");
  // v1.8.26 item 7: soft-hero blur is the only filter blur.
  assert.deepEqual(block.match(/[^\n]*filter:blur[^\n]*/g) || [],
    [".art.soft-hero img{filter:blur(18px) brightness(.72)!important;transform:scale(1.12)}",
     ".er .tx p.spo{filter:blur(3px)!important;width:fit-content;max-width:100%}"]);
  assert.ok(html.includes("border-radius:99px"), "critical CSS paints the pill");
  assert.ok(!html.includes("width:248px"), "critical CSS has no sidebar");
});
