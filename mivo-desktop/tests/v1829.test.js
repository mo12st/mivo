// v1.8.29: fixes-dec16 bundle integration. Most bundle items were
// already on main via v1.8.27/v1.8.28 (probe gate, backdrop
// priority, empty hero, sync gate, aspect-ratio); the remaining
// ones land here: specials never win the Play target, AniList
// items resolve an IMDb id for metahub art, metahub poster is the
// last real image behind a failing AniList CDN.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");
const main = read("src/main.js");
const ORCH = require("../src/orchestrator.js");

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

const eps = [
  { season: 0, episode: 1 }, { season: 1, episode: 1 },
  { season: 1, episode: 2 }, { season: 2, episode: 1 },
];

test("play target: specials never win on sort order", () => {
  assert.deepEqual(ORCH.nextEpisodeTarget(eps, new Set(), null),
    { season: 1, episode: 1 });
  // Furthest watched S1E2 -> S2E1, never back into S0.
  assert.deepEqual(
    ORCH.nextEpisodeTarget(eps, new Set(["S1 E1", "S1 E2"]), null),
    { season: 2, episode: 1 });
  // All regular watched -> null, not the special.
  assert.equal(ORCH.nextEpisodeTarget(eps,
    new Set(["S1 E1", "S1 E2", "S2 E1"]), null), null);
  // Exact resume still wins, even a special.
  assert.deepEqual(ORCH.nextEpisodeTarget(eps, new Set(), "S0 E1"),
    { season: 0, episode: 1 });
  // Specials-only work still targets its first special.
  assert.deepEqual(
    ORCH.nextEpisodeTarget([{ season: 0, episode: 1 }], new Set(), null),
    { season: 0, episode: 1 });
  assert.ok(main.includes("ORCH.nextEpisodeTarget(item.episodes"));
});

test("AniList items resolve an IMDb id for metahub art, gated and cached", () => {
  assert.ok(main.includes("function resolveImdbForArt(item)"));
  assert.ok(main.includes('startsWith("anilist:")'));
  assert.ok(main.includes("malTitleScore(item, [c.title], c.year, c.media_type)"));
  assert.ok(main.includes("best.score >= 70"));
  assert.ok(main.includes("mivo-imdb-art-v1"));
  assert.ok(main.includes("resolveImdbForArt(item);"));
  // Repaint only if still on that work's details page.
  assert.ok(main.includes('currentItem?.id === item.id'));
  assert.ok(main.includes('view === "details"'));
});

