// v1.8.31: visual-broken report pass (measured on 1.8.26).
// Aspect-ratio strips and the empty hero were fixed in 1.8.28;
// this guards what remained: banner resolution, card titles,
// one Play action, dangling meta separators, Egyptian poster
// 404s, settings centring, Wrapped nav state, heading font.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const main = read("src/main.js");
const css = read("src/styles.css");
const html = read("src/index.html");

test("the version is one number in package.json, tauri.conf.json and Cargo.toml", () => {
  // Pinning the literal here meant every version bump turned the prebuild
  // gate red and blocked the release (1.8.145 and 1.8.146 both died on
  // this). The invariant is that the three files agree, not that they say
  // any particular number.
  const fs = require("node:fs"), path = require("node:path");
  const at = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
  const pkg = JSON.parse(at("package.json")).version;
  const conf = JSON.parse(at("src-tauri/tauri.conf.json")).version;
  const cargo = /\[package\][\s\S]*?\nversion = "([^"]+)"/.exec(at("src-tauri/Cargo.toml"))[1];
  assert.match(pkg, /^\d+\.\d+\.\d+$/);
  assert.equal(conf, pkg);
  assert.equal(cargo, pkg);
});

test("heading font is actually loaded, not just named in CSS", () => {
  assert.ok(css.includes("'Bricolage Grotesque'"));
  assert.ok(html.includes("family=Bricolage+Grotesque"));
});

test("the details banner asks for the good resolution first", () => {
  // v1.8.155, his order: the banner is the image he looks at while he
  // reads the page, so the medium/large backdrop is requested eagerly
  // at high priority, in parallel with the small one. It is no longer
  // deferred to idle - that path stays for grids.
  assert.ok(!main.includes('data-src="${esc(big)}"'),
    "the big backdrop is not deferred behind data-src");
  assert.ok(/fetchpriority="\$\{cls === "banner-big" \? "low"/.test(main) === false,
    "the big backdrop is not requested at low priority");
  assert.ok(main.includes('img(big, "banner-big", rest)'),
    "the big backdrop is rendered eagerly beside the small one");
});

test("card meta has no dangling separator without a year", () => {
  assert.ok(main.includes("[i.year, kindLabel(i)].filter(Boolean)"));
  assert.ok(!main.includes('`${esc(i.year || "")} · ${kindLabel(i)}`'));
});

test("empty search shows no 0 titles counter", () => {
  assert.ok(main.includes('entries.length ? t("titles")(entries.length) : ""'));
});

test("Wrapped is in the profile menu so nav state exists", () => {
  assert.ok(main.includes('["wrapped","spark"]'));
});

test("card titles clamp to two lines with reserved height", () => {
  assert.ok(css.includes("-webkit-line-clamp:2"));
  assert.ok(css.includes("min-height:2.7em"));
});

test("one Play action: hero matches details ivory + radius", () => {
  assert.ok(css.includes(".spot-hero .acts .btn.p{background:var(--text)"));
  assert.ok(css.includes(".spot-hero .acts .btn.lg{border-radius:14px}"));
  assert.ok(css.includes(".dinfo .acts .btn.lg{border-radius:14px}"));
});

test("prep dot is a ringed corner badge; trailers gap closed", () => {
  assert.ok(css.includes("border:2px solid var(--bg)"));
  assert.ok(css.includes("#sec-tr .car{padding-top:2px"));
});

test("settings column centred; spoiler blur softened", () => {
  assert.ok(css.includes(".set{max-width:1140px;margin-inline:auto}"));
  assert.ok(css.includes(".er .tx p.spo{filter:blur(3px)!important"));
});

test("aspect-ratio strips stay fixed (1.8.28 regression guard)", () => {
  assert.ok(css.includes(".spot-thumb-art{position:relative;display:block;aspect-ratio:16/9"));
  assert.ok(css.includes(".er .th{position:relative;width:196px;aspect-ratio:16/9"));
  assert.ok(!/\.spot-thumb-art\{[^}]*height:37\.5%/.test(css));
});
