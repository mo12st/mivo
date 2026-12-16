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

test("version is 1.8.32 everywhere", () => {
  assert.equal(JSON.parse(read("package.json")).version, "1.8.32");
  assert.ok(read("src-tauri/Cargo.toml").includes('version = "1.8.32"'));
  assert.equal(JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.32");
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

test("metahub poster is the last real image; derived never constructs", () => {
  assert.ok(main.includes("poster/small/${ttKnown}/img"));
  assert.ok(main.includes("poster/medium/${ttKnown}/img"));
  const fields = main.indexOf("for (const f of fields)");
  const poster = main.indexOf("poster/small/${ttKnown}");
  assert.ok(poster > fields, "poster fallback comes after real fields");
});
