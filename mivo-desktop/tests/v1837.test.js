// v1.8.38: his screenshot -- Attack on Titan S4E11 (25 min)
// playing a 2:00:42 compilation movie. The wrong-work duration
// guard only judged the short side, so a movie several times
// the episode length passed as the episode.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const ORCH = require("../src/orchestrator.js");
const EP = { episode: true };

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

test("a compilation movie is not an episode", () => {
  // His exact case: 25-minute episode, 2:00:42 stream.
  assert.strictEqual(ORCH.durationMismatch(25, 7242, EP), true);
  assert.strictEqual(ORCH.durationMismatch(25, 7242,
    { episode: true, exactRuntime: true }), true);
  // A movie-length stream for a 45-minute episode.
  assert.strictEqual(ORCH.durationMismatch(45, 120 * 60, EP), true);
  assert.strictEqual(ORCH.durationMismatch(45, 100 * 60,
    { episode: true, exactRuntime: true }), true);
  // Short-form episode, feature-length stream.
  assert.strictEqual(ORCH.durationMismatch(12, 90 * 60, EP), true);
});

test("real episodes still pass the long side", () => {
  assert.strictEqual(ORCH.durationMismatch(25, 24 * 60, EP), false);
  // v1.8.132: 2x a catalogued episode is a compilation (Solo
  // Leveling 38:40 for ~24min); a real double episode carries
  // its own ~48min catalog runtime and passes as 48 vs 48.
  assert.strictEqual(ORCH.durationMismatch(24, 48 * 60, EP), true);
  assert.strictEqual(ORCH.durationMismatch(48, 48 * 60,
    { episode: true, exactRuntime: true }), false);
  assert.strictEqual(ORCH.durationMismatch(45, 90 * 60, EP), true);
  assert.strictEqual(ORCH.durationMismatch(24, 40 * 60, EP), true);
  assert.strictEqual(ORCH.durationMismatch(24, 28 * 60, EP), false);
  // Unknown duration never judges; unknown runtime still rejects
  // a movie-length stream for an episode (Konosuba 1:29:55).
  assert.strictEqual(ORCH.durationMismatch(0, 7242, EP), true);
  assert.strictEqual(ORCH.durationMismatch(0, 0, EP), false);
  assert.strictEqual(ORCH.durationMismatch(25, NaN, EP), false);
  // v1.8.66: films are judged long now too. This used to assert false
  // ("an extended cut is itself"). A 90-minute film playing four hours
  // is a different work, and his 2:25:00 stream for a 2h 1m film is
  // why the rule changed.
  assert.strictEqual(ORCH.durationMismatch(90, 240 * 60), true);
  assert.strictEqual(ORCH.durationMismatch(90, 240 * 60,
    { episode: false }), true);
  // Short side unchanged.
  assert.strictEqual(ORCH.durationMismatch(24, 653, EP), true);
});

test("probe duration proves wrong work before preparation", () => {
  const hls = { hls: true, url: "https://x.test/a.m3u8" };
  const identity = { expectedMin: 25, episode: true };
  const bad = ORCH.probeVerdict(
    { category: "ok", duration: 7242, variants: [{ height: 1080 }] },
    hls, identity);
  assert.equal(bad.state, "invalid");
  assert.equal(bad.category, "wrong-work");
  const good = ORCH.probeVerdict(
    { category: "ok", duration: 1440, variants: [{ height: 1080 }] },
    hls, identity);
  assert.equal(good.state, "validated");
  // No duration evidence: still validated/inconclusive as before,
  // never a wrong-work verdict invented from nothing.
  const none = ORCH.probeVerdict(
    { category: "ok", variants: [{ height: 720 }] }, hls, identity);
  assert.equal(none.state, "validated");
  // Without identity the old behaviour is unchanged.
  assert.equal(ORCH.probeVerdict(
    { category: "ok", duration: 7242, variants: [{ height: 1080 }] },
    hls).state, "validated");
});

test("movie/compilation results sink for an episode hunt", () => {
  const opts = { season: 4, episode: 11, year: 2013 };
  const epPage = ORCH.titleMatchScore("Attack on Titan",
    "Attack on Titan Season 4 Episode 11", opts);
  const moviePage = ORCH.titleMatchScore("Attack on Titan",
    "Attack on Titan Season 4 Movie", opts);
  assert.ok(epPage >= 4);
  assert.ok(moviePage < epPage - 5, `${moviePage} vs ${epPage}`);
  // Compilation/recap evidence in any of title/slug rejects.
  assert.strictEqual(ORCH.resultMatchScore(["Attack on Titan"],
    ["Attack on Titan Season 4", "attack on titan compilation"],
    opts), -Infinity);
  // A wanted title that itself is the movie is exempt.
  assert.ok(ORCH.titleMatchScore("Attack on Titan Movie",
    "Attack on Titan Movie", opts) >= 4);
});

test("wiring: guard, probe identity, cache purge, non-transient", () => {
  assert.ok(main.includes("function expectedRuntimeFor(item, episode)"));
  assert.ok(main.includes("expectedRuntimeFor(item, episode)"));
  assert.ok(main.includes(
    "expectedRuntimeFor(ctx.item, ctx.episode)"));
  assert.ok(main.includes(
    'markCandidateFailed(opts.candidates[opts.candIdx], "wrong-work")'));
  assert.match(main, /mivo\.candidateCache\.v7/);
  assert.doesNotMatch(main, /mivo\.candidateCache\.v6/);
  assert.strictEqual(ORCH.isNonTransientFailure("wrong-work"), true);
});
