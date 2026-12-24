// v1.8.8 wrong season played under the wanted label: asking for
// Grand Blue Dreaming S1E10 played season 3's episode 10 (his
// screenshot). Plain title search returns the newest season's
// entry first, and the old -3 wrong-season nudge left it above
// the match gate and ahead of the plain S1 series page.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const ORCH = require("../src/orchestrator.js");
const S1E10 = { season: 1, episode: 10, year: 2018 };

test("explicit wrong season is rejected, not nudged", () => {
  for (const got of [
    "Grand Blue Dreaming Season 3 Episode 10",
    "Grand Blue Dreaming 3rd Season",
    "Grand Blue S3E10",
    "Grand Blue Dreaming الموسم الثالث الحلقة 10",
  ]) assert.strictEqual(
    ORCH.titleMatchScore("Grand Blue Dreaming", got, S1E10), -Infinity, got);
  // Right season and plain series page still pass the gate, and
  // the right-season episode page outranks the plain page.
  const plain = ORCH.titleMatchScore("Grand Blue Dreaming",
    "Grand Blue Dreaming", S1E10);
  const right = ORCH.titleMatchScore("Grand Blue Dreaming",
    "Grand Blue Dreaming Season 1 Episode 10", S1E10);
  assert.ok(plain >= 4 && right > plain);
  // Complete pack naming a range containing the wanted season.
  assert.ok(ORCH.titleMatchScore("Grand Blue Dreaming",
    "Grand Blue Dreaming Season 1-3", { season: 3, episode: 10 }) >= 4);
});

test("season hiding in the parent slug segment is seen", () => {
  const slug = ORCH.resultSlugTitle(
    "https://anime.example/anime/grand-blue-season-3/episode-10");
  assert.match(slug, /season 3/);
  assert.strictEqual(
    ORCH.titleMatchScore("Grand Blue Dreaming", slug, S1E10), -Infinity);
});

test("derived part naming its season is not rejected", () => {
  // Opened as its own work, episodes renumber from S1 while the
  // title (and sites) name season 3.
  assert.ok(ORCH.titleMatchScore("Grand Blue Dreaming 3rd Season",
    "Grand Blue Dreaming Season 3 Episode 10", S1E10) >= 4);
  assert.strictEqual(ORCH.explicitSeasonOf("Grand Blue Dreaming"), null);
  assert.strictEqual(ORCH.explicitSeasonOf("Grand Blue S3"), 3);
});

test("hunt asks for the season by name", () => {
  const q = ORCH.huntTitleQueries("Grand Blue Dreaming",
    { season: 1, episode: 10 });
  assert.strictEqual(q[1], "grand blue dreaming season 1");
});

test("wiring: effective hunt season, legacy sheet, cache purge", () => {
  assert.match(main, /const huntSeasonOf = \(item, episode\)/);
  assert.match(main, /season: huntTargetOf\(item, episode\)\.season/);
  // Legacy sources sheet uses the same match model now.
  assert.doesNotMatch(main, /got\.includes\(String\(episode\.episode\)\)/);
  // Wrong-season streams persisted under S1 keys never replay.
  assert.match(main, /mivo\.candidateCache\.v7/);
  assert.doesNotMatch(main, /mivo\.candidateCache\.v6/);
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
