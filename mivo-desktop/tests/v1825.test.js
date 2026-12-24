// v1.8.26: instant playback / prepared source experience.
// Discovery alone no longer claims "Ready": a candidate earns
// "prepared" only after a bounded probe reaches its media, the
// preparation carries exact title+episode identity with a
// generation guard, and Play ranks the validated candidate first
// while remaining usable from the unverified pool.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const ORCH = require("../src/orchestrator.js");

test("preparation identity is exact per episode, never shared", () => {
  const item = { id: "tt1234567", title: "Show", media_type: "series" };
  const a = ORCH.preparationIdentity(item,
    { season: 1, episode: 2, name: "Second" });
  const b = ORCH.preparationIdentity(item, { season: 1, episode: 3 });
  const c = ORCH.preparationIdentity(item, { season: 2, episode: 2 });
  assert.notEqual(a.key, b.key);
  assert.notEqual(a.key, c.key);
  assert.equal(a.season, 1); assert.equal(a.episode, 2);
  assert.equal(a.episodeTitle, "Second");
  assert.equal(a.contentId, "tt1234567");
  const movie = ORCH.preparationIdentity(
    { id: "tt7654321", title: "Film", media_type: "movie" }, null);
  assert.equal(movie.season, null);
  assert.notEqual(movie.key, a.key);
});

test("probe verdict: only real media evidence validates", () => {
  const hls = { url: "https://h/x.m3u8", hls: true };
  const v = ORCH.probeVerdict({ variants: [{ height: 720 },
    { height: 1080 }], duration: 1400 }, hls);
  assert.equal(v.state, "validated");
  assert.equal(v.verifiedQuality, 1080);
  assert.equal(ORCH.probeVerdict({ duration: 1400 }, hls).state,
    "validated");
  // Empty evidence (html page, refused range, dead host) is
  // inconclusive, never a failure verdict against the candidate.
  assert.equal(ORCH.probeVerdict({}, hls).state, "inconclusive");
  assert.equal(ORCH.probeVerdict(null, hls).state, "inconclusive");
  const mp4 = { url: "https://h/x.mp4" };
  assert.equal(ORCH.probeVerdict({ bytes: 900_000_000 }, mp4).state,
    "validated");
  assert.equal(ORCH.probeVerdict({ bytes: 40_000 }, mp4).state,
    "inconclusive");
});

test("preparation phase never claims ready without validation", () => {
  assert.equal(ORCH.preparationPhase({ checking: true }), "preparing");
  assert.equal(ORCH.preparationPhase(
    { discovered: 5, checking: true }), "preparing");
  assert.equal(ORCH.preparationPhase(
    { discovered: 5, validating: true }), "preparing");
  // Hunt done, streams found, none probe-confirmed: honest middle.
  assert.equal(ORCH.preparationPhase({ discovered: 5 }), "unverified");
  assert.equal(ORCH.preparationPhase(
    { discovered: 5, validated: 1 }), "ready");
  assert.equal(ORCH.preparationPhase({}), "unavailable");
  assert.equal(ORCH.preparationPhase(
    { discovered: 3, validated: 1, started: true }), "starting");
  assert.equal(ORCH.preparationPhase(
    { discovered: 3, started: true, failed: true }), "recovery");
  assert.equal(ORCH.preparationPhase(
    { started: true, firstFrame: true }), "playing");
});

test("validation pick is bounded and skips dead/unplayable", () => {
  const now = Date.now();
  const cands = [
    { url: "https://h/a.mpd", container: "dash" },
    { url: "https://h/b.m3u8", expiresAt: now - 1000 },
    { url: "https://h/c.m3u8", validationState: "prepared" },
    { url: "https://h/d.m3u8" },
    { url: "https://h/e.m3u8" },
  ];
  const idOf = (c) => c.url;
  assert.equal(ORCH.pickValidationCandidate(cands,
    { attemptedIds: new Set(), idOf, now }).url, "https://h/d.m3u8");
  assert.equal(ORCH.pickValidationCandidate(cands,
    { attemptedIds: new Set(["https://h/d.m3u8"]), idOf, now }).url,
    "https://h/e.m3u8");
  // Attempt budget exhausted: no more probes, however many remain.
  assert.equal(ORCH.pickValidationCandidate(cands,
    { attemptedIds: new Set(["1", "2", "3"]), idOf, now,
      maxAttempts: 3 }), null);
});

test("stale preparation results cannot land", () => {
  const cur = { key: "k1", generation: 4, cancelled: false };
  assert.equal(ORCH.preparationAccepts(cur, "k1", 4), true);
  assert.equal(ORCH.preparationAccepts(cur, "k2", 4), false);
  assert.equal(ORCH.preparationAccepts(cur, "k1", 3), false);
  assert.equal(ORCH.preparationAccepts(
    { ...cur, cancelled: true }, "k1", 4), false);
  assert.equal(ORCH.preparationAccepts(null, "k1", 4), false);
});

test("wiring: validation loop, honest readiness, prepared-first Play", () => {
  assert.ok(main.includes("async function validatePrepared"));
  assert.ok(main.includes('invoke("probe_stream_size"'));
  assert.ok(main.includes("maxAttempts: 3"));
  assert.ok(main.includes("preparationAccepts(preparations.get(key)"));
  assert.ok(main.includes('cand.validationState = "prepared"'));
  assert.ok(main.includes("prep-ready ms="));
  // Readiness phase comes from validation state, not mere discovery.
  assert.ok(main.includes("ORCH.preparationPhase({"));
  assert.ok(main.includes('phase === "unverified"'));
  // Expired signed URLs never count toward readiness.
  assert.ok(main.includes(".filter((c) => !candidateExpired(c))"));
  // Prepared candidate ranks first within its dub tier.
  // prepared-first scoring now lives in ranking.js; tests/ranking.test.js proves it.
  // Live and persisted Play paths rank instead of stored order.
  assert.ok(main.includes("candidates: rankCandidates(live,"));
  assert.ok(main.includes("candidates: rankCandidates(persisted.candidates,"));
  // Play button shows phase but is never disabled by preparation.
  assert.ok(main.includes('data-prep="1"'));
  assert.ok(main.includes("function paintPlayPrep()"));
  assert.ok(!main.includes('data-prep="1" disabled'));
  // Leaving cancels preparations with the background hunts.
  assert.ok(main.includes("prep.cancelled = true"));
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
