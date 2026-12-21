// v1.8.137: Fool Night identity queries + visible lite mode.
// His frame/log 2026-12-20 16:57 EET: Fool Night S1E3 could not
// play, every anime provider no-results/no-links. The Cinemeta
// item carries only the English name; romaji/native spellings
// were dropped (normTitle strips Japanese). And his verdict:
// UI very heavy on Core 2 Duo, nothing visibly changed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const css = read("src/styles.css");
const pkg = JSON.parse(read("package.json"));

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

test("Fool Night alt titles survive as hunt queries", () => {
  const q = O.huntTitleQueries("Fool Night", {
    season: 1, episode: 3, year: 2026, anime: true,
    altTitles: ["Fūru Naito", "フールナイト"] });
  assert.ok(q.includes("fool night"), q.join(" | "));
  assert.ok(q.some((x) => x.startsWith("furu naito")), q.join(" | "));
  assert.ok(q.some((x) => x.startsWith("fuuru naito")),
    "long-vowel romaji spelling sites index: " + q.join(" | "));
  assert.ok(q.some((x) => x.includes("フールナイト")),
    "native title searched verbatim: " + q.join(" | "));
});

test("hunt enriches anime identity when alt titles are missing", () => {
  assert.ok(main.includes("anime-identity romaji="));
  assert.ok(main.includes("withTimeout(malViaAniList(item), 900)"));
  assert.ok(main.includes("romajiTitle: best.m.title?.romaji"));
  assert.ok(main.includes("...(item.synonyms || [])"));
});

test("lite mode is visible weight cut on weak hardware", () => {
  assert.ok(main.includes("const liteMode = () => {"));
  assert.ok(main.includes('document.body.classList.toggle("lite", liteMode())'));
  assert.ok(main.includes("liteMode() || !settings.spotlightRotate"),
    "no hero rotation in lite");
  assert.ok(main.includes("!el.dataset.upgraded && !liteMode()"),
    "no artwork quality upgrade in lite");
  assert.ok(!css.includes("body.lite .spot-hero{height:clamp(300px,40vh,380px)}")); // superseded v1.8.139 disaster
  assert.ok(css.includes("body.lite .er .tx p.spo{filter:none!important;opacity:.35}"),
    "no spoiler blur filter in lite");
  assert.ok(!css.includes("body.lite .rail,body.lite .mc,body.lite .tc{content-visibility:auto")); // superseded v1.8.139
});
