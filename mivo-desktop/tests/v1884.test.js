// v1.8.87 integration: detailed Concept C + the six playback rules
// rebased above the 1.8.81 player stack on main. 1.8.82/1.8.83 are
// labels already used by stack tests (v1882/v1883), so the release
// number sits above them. This file pins that BOTH workstreams and
// the stack survive together; behaviour lives in six-rules,
// clean-fast, subtitles-all and v1877.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const css = read("src/styles.css");
const ranking = read("src/ranking.js");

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

test("Concept C layer is present and after the subtitle-group rules", () => {
  const cAt = css.indexOf("v1.8.77 Concept C detailed");
  assert.ok(cAt > css.indexOf(".as-subgroup{"),
    "C layer must remain the last word in the stylesheet");
  assert.match(css, /\.poster\{position:relative;aspect-ratio:2\/3/);
});

test("clean tier and stack brand tier both rank, clean first", () => {
  assert.ok(ranking.includes("(cleanRank(b) - cleanRank(a)) ||"));
  assert.ok(ranking.includes("(brandStrength(a) - brandStrength(b)) ||"));
  assert.ok(ranking.includes("BRAND_HINT_PENALTY"));
  assert.ok(ranking.includes("cleanlinessOf, cleanRank, applyCleanlinessMemory"));
});

test("every subtitle origin is wired, stream tracks downloadable", () => {
  assert.ok(main.includes("RULES.subtitleOptions({ hitsByLang: subProbe.hits,"));
  assert.ok(main.includes('invoke("download_subtitle_url", { url: o.url })'));
  assert.ok(read("src-tauri/src/lib.rs").includes("download_subtitle_url"));
  assert.ok(read("src-tauri/src/lib.rs").includes("save_brand_evidence"),
    "stack brand-evidence handler must survive the integration");
});

test("one calm shell: stack warming frame, poster_url backdrop, no overlay", () => {
  assert.ok(main.includes("item?.backdrop_url || item?.poster_url"));
  assert.ok(main.includes('el.className = "pl show warming on " + modeClass();'));
  assert.ok(!main.includes('class="ov l"'),
    "the old second loading overlay must not return");
  assert.ok(!main.includes('id="p-load-note"'),
    "one note element (find-note), never a second loading message");
});

test("backdrop tied to player: in-slot player plus every-frame guard", () => {
  assert.ok(main.includes("if (el.parentElement !== slot) slot.appendChild(el);"));
  assert.ok(main.includes("function ensureWatchPinLoop()"));
  assert.ok(main.includes("ensureWatchPinLoop();"));
});

test("dirty-picture verdict and clean-dub picking survive", () => {
  assert.ok(main.includes('$("#p-dirty")'));
  assert.ok(main.includes("RULES?.pickDubCandidate"));
  assert.ok(main.includes("RULES?.cleanUpgradeTarget"));
});
