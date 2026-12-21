// v1.8.132: his Apothecary Diaries Season 3 S1E3 frame playing
// Reborn as a Vending Machine. Root cause: episode/watch anchor
// following in Rust accepted any same-episode anchor on the picked
// page (recommended other works included) and the candidate
// inherited the picked page's title, so JS identity never saw it.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");

test("Apothecary S3E3: a different anime is never a match", () => {
  const want = ["The Apothecary Diaries Season 3",
    "Kusuriya no Hitorigoto Season 3"];
  const opts = { anime: true, season: 3, episode: 3, year: 2026,
    episodeName: "Let Them Eat Cake" };
  assert.equal(ORCH.resultMatchScore(want,
    ["Reborn as a Vending Machine, I Now Wander the Dungeon Episode 3",
     "reborn as a vending machine episode 3"], opts), -Infinity);
  assert.ok(ORCH.resultMatchScore(want,
    ["The Apothecary Diaries Season 3 Episode 3"], opts) >= 4);
  // Season 1 entry must not serve the Season 3 derived work.
  assert.equal(ORCH.resultMatchScore(want,
    ["The Apothecary Diaries Season 1 Episode 3"], opts), -Infinity);
});

test("Konosuba S1E1: film-length stream rejected for an episode", () => {
  assert.equal(ORCH.durationMismatch(23, 5395,
    { episode: true, exactRuntime: true }), true);
  assert.equal(ORCH.durationMismatch(0, 5395, { episode: true }), true);
  assert.equal(ORCH.durationMismatch(23, 1410,
    { episode: true, exactRuntime: true }), false);
});

test("JoJo parts: sibling part rejected, own part accepted", () => {
  const opts = { anime: true, season: 6, episode: 1,
    episodeName: "Steel Ball Run" };
  assert.equal(ORCH.resultMatchScore(
    ["JoJo's Bizarre Adventure: Steel Ball Run"],
    ["JoJo's Bizarre Adventure: Diamond is Unbreakable Episode 1"],
    opts), -Infinity);
  assert.ok(ORCH.resultMatchScore(
    ["JoJo's Bizarre Adventure: Steel Ball Run"],
    ["JoJo's Bizarre Adventure: Steel Ball Run Episode 1"],
    opts) >= 4);
});

test("Made in Abyss film: series and sibling film rejected", () => {
  const want = ["Made in Abyss: Mezameru Shinpi"];
  const opts = { anime: true, year: 2026 };
  assert.equal(ORCH.resultMatchScore(want, ["Made in Abyss"], opts),
    -Infinity);
  assert.equal(ORCH.resultMatchScore(want,
    ["Made in Abyss: Dawn of the Deep Soul"], opts), -Infinity);
});

test("Spider-Verse: sibling film rejected, own film accepted", () => {
  const want = ["Spider-Man: Across the Spider-Verse"];
  const opts = { movie: true, year: 2023 };
  assert.equal(ORCH.resultMatchScore(want,
    ["Spider-Man: Into the Spider-Verse"], opts), -Infinity);
  assert.ok(ORCH.resultMatchScore(want,
    ["Spider-Man: Across the Spider-Verse"], opts) >= 4);
  // Regional variant still passes (one token swapped).
  assert.ok(ORCH.resultMatchScore(
    ["Harry Potter and the Sorcerer's Stone"],
    ["Harry Potter and the Philosopher's Stone"],
    { movie: true, year: 2001 }) >= 4);
  const main = read("src/main.js");
  assert.ok(main.includes("movie: !episode"));
  assert.ok(main.includes("!episode && !animeTitle && x.movieOnly"));
});

test("anchor following is identity-scoped in Rust", () => {
  const lib = read("src-tauri/src/lib.rs");
  assert.ok(lib.includes("fn slug_identity_tokens"));
  assert.ok(lib.includes("max_overlap"));
});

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
