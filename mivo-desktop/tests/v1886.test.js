// v1.8.87: strict six-rule enforcement batch. Behavioral where the
// policy is pure; wiring checks only for main.js integration points.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const P = require("../src/playback-rules.js");
const R = require("../src/ranking.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8")
  .replace(/\r\n/g, "\n");
const pkg = require("../package.json");

// Behaviour, not a literal: the manifests agree and the version never
// goes backwards. A pinned version string killed two builds today.
test("version is at least 1.8.149 and every manifest agrees", () => {
  assert.ok(Number(pkg.version.split(".")[2]) >= 149, pkg.version);
  const conf = JSON.parse(fs.readFileSync(
    path.join(__dirname, "..", "src-tauri", "tauri.conf.json"), "utf8"));
  assert.equal(conf.version, pkg.version);
});

test("probe budget has no floor past the 3s ceiling", () => {
  assert.equal(P.probeBudgetMs(0), 1100);
  assert.equal(P.probeBudgetMs(2100), 800);
  assert.equal(P.probeBudgetMs(37543), 0); // v1.8.132 bounded recovery probe
});

test("soft subtitle tracks alone do not prove a clean picture", () => {
  assert.equal(R.cleanlinessOf({ source: "X",
    subtitles: [{ lang: "ar" }] }), "unknown");
  // v1.8.132: bare "clean" label is marketing, not evidence
  assert.equal(R.cleanlinessOf({ source: "X", label: "1080p clean" }),
    "unknown");
  assert.equal(R.cleanlinessOf({ source: "AnimeGG", label: "sub" }),
    "dirty");
});

test("loading note only after eight seconds", () => {
  assert.equal(P.loadingPlan(3000).showNote, false);
  assert.equal(P.loadingPlan(8001).showNote, true);
  assert.ok(main.includes("RULES.loadingPlan(ms).showNote"));
  assert.ok(!main.includes("}, 3000);\n  let loadNoteTimer"));
});

test("ttff log carries the ceiling verdict", () => {
  assert.ok(main.includes("ceiling=${verdict.ceilingMs}"));
  assert.deepEqual(P.firstFrameVerdict(0, 37543).ok, false);
  assert.deepEqual(P.firstFrameVerdict(0, 2900).ok, true);
});

test("pixel evidence merges into cleanliness; switches guard audio", () => {
  assert.ok(main.includes("brandSignalOf(c).branded) return \"dirty\""));
  assert.ok(main.includes("hardsub-audit switching-to-clean"));
  assert.ok(main.includes("if (cleanIdx >= 0)"));
  assert.ok(main.includes("Never trade cleanliness or audio for pixels"));
  assert.ok(main.includes("availableAudio(cands)\n    .filter((a) => a.kind !== \"original\")"));
});
