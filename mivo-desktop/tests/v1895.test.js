// v1.8.107: foreign clean sources (SFlix/AniWatch) + log-defect
// batch from his 2026-12-19 21:16 playback log.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const lib = read("src-tauri/src/lib.rs");
const P = require("../src/playback-rules.js");
const O = require("../src/orchestrator.js");

test("version is 1.8.142 everywhere it lives", () => {
  assert.equal(JSON.parse(read("package.json")).version, "1.8.142");
  assert.match(read("src-tauri/tauri.conf.json"), /"version": "1\.8\.142"/);
  assert.match(read("src-tauri/Cargo.toml"), /version = "1\.8\.142"/);
});

test("foreign clean sources present in JS and Rust, unverified", () => {
  assert.ok(main.includes('internalName: "SFlix"'));
  assert.ok(main.includes('internalName: "AniWatch"'));
  assert.ok(lib.includes('internal: "SFlix"'));
  assert.ok(lib.includes('base: "https://sflix2.me"'));
  assert.ok(lib.includes('internal: "AniWatch"'));
  assert.ok(lib.includes('base: "https://aniwatch.cx"'));
  // embed families SFlix pages carry
  assert.ok(lib.includes('"embed.vidrift.net"'));
  assert.ok(lib.includes('"player.cinezo.live"'));
  // Anime3rb stays excluded
  assert.ok(!lib.includes('internal: "Anime3rb"'));
});

test("probe gate keeps a recovery budget past the ceiling", () => {
  assert.equal(P.probeBudgetMs(0), 1100);
  assert.equal(P.probeBudgetMs(5000), 800);
  assert.equal(P.probeBudgetMs(37543), 0); // v1.8.132 bounded recovery probe
});

test("partial duration: extreme short condemns, half stays inconclusive", () => {
  const cand = { url: "https://h/x.m3u8", hls: true };
  const identity = { expectedMin: 133 }; // Spider-Man: Homecoming
  const extreme = O.probeVerdict(
    { duration: 1663, durationPartial: true, variants: [{ height: 1080 }] },
    cand, identity);
  assert.equal(extreme.state, "invalid");
  assert.equal(extreme.category, "wrong-work");
  const half = O.probeVerdict(
    { duration: 3990, durationPartial: true, variants: [{ height: 1080 }] },
    cand, identity);
  assert.equal(half.state, "inconclusive");
});

test("repeated stall window scales with a weak line", () => {
  assert.equal(O.stallTimeoutMs({ phase: "startup", alternatives: true,
    repeated: true, downlinkMbps: 0.8 }), 7000);
  assert.equal(O.stallTimeoutMs({ phase: "startup", alternatives: true,
    repeated: true, downlinkMbps: 20 }), 2500);
  assert.ok(main.includes("rememberedBandwidth() / 1e6"));
});

test("header-only text/html classifies html-response", () => {
  const cls = O.classifyStreamResponse(
    { status: 200, contentType: "text/html; charset=utf-8", url: "https://h/x" });
  assert.equal(cls.category, "html-response");
  assert.ok(main.includes("markProviderRejected(playCtx.item, playCtx.episode, cand, real)"));
});

test("prep drain: 60s age cap ends starvation, recent rebuffer blocks", () => {
  assert.equal(O.prepDrainDecision({ queuedAgeMs: 61000, maxWaitMs: 4000,
    inflight: 0, cushion: false, playing: true,
    msSinceRebuffer: 20000 }), "aged");
  assert.equal(O.prepDrainDecision({ queuedAgeMs: 61000, maxWaitMs: 4000,
    inflight: 0, cushion: false, playing: true,
    msSinceRebuffer: 5000 }), "blocked-cushion");
  assert.equal(O.prepDrainDecision({ queuedAgeMs: 10000, maxWaitMs: 4000,
    inflight: 0, cushion: false, playing: true,
    msSinceRebuffer: 99999 }), "blocked-cushion");
});

test("branded fresh-hunt exhaustion + weak-line ABR wiring", () => {
  assert.ok(main.includes("fresh-hunt branded-exhausted"));
  assert.ok(main.includes("abrBandWidthUpFactor: bufPlan?.abrBandWidthUpFactor ?? (startSeed < 1000000 ? 0.55 : 0.7)"));
  assert.ok(lib.includes("variant_urls.sort_by"));
  assert.ok(lib.includes("fn watch_anchor_targets"));
});

test("v1.8.107 foreign round 2: Miruro, Anikoto, HydraHD", () => {
  for (const n of ["Miruro", "Anikoto", "HydraHD"]) {
    assert.ok(main.includes(`internalName: "${n}"`), n);
    assert.ok(lib.includes(`internal: "${n}"`), n);
  }
  assert.ok(lib.includes("async fn anikoto_embeds"));
  assert.ok(lib.includes("async fn hydra_embeds"));
  assert.ok(lib.includes('page_url.replacen("/info/", "/watch/", 1)'));
  assert.ok(lib.includes("X-Requested-With"));
});
