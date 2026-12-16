// Adaptive server memory (v1.5.0): persistent context-aware
// reputation, decay, tiers, network-aware recording, migration.
const test = require("node:test");
const assert = require("node:assert/strict");
const O = require("../src/orchestrator.js");
const NOW = Date.UTC(2026, 11, 16);
const cand = (host, extra = {}) => ({ source: "EgyBest",
  url: `https://${host}/v/master.m3u8?token=SECRET`, hls: true,
  qualityNum: 1080, ...extra });
const ctx = { contentId: "tt1", episodeKey: "1x1", type: "anime" };
const feed = (mem, c, event, n, opts = {}) => {
  for (let i = 0; i < n; i++)
    mem = O.recordServerMemory(mem, c, event,
      { now: NOW, context: ctx, ms: 900, ...opts }).memory;
  return mem;
};

test("repeated success becomes reliable; identity holds no signed URL", () => {
  let mem = feed(null, cand("cdn-a.example"), "play-ok", 5);
  mem = feed(mem, cand("cdn-a.example"), "stable", 4, { ms: 300 });
  const rel = O.serverReliability(mem, cand("cdn-a.example"), ctx, NOW);
  assert.equal(rel.tier, "reliable");
  assert.ok(rel.score > 60 && rel.confidence > 0.5);
  assert.ok(!JSON.stringify(mem).includes("SECRET"));
  assert.ok(!JSON.stringify(mem).includes("master.m3u8"));
});

test("context: anime success does not fully transfer to movies", () => {
  const mem = feed(null, cand("cdn-a.example"), "play-ok", 6);
  const anime = O.serverReliability(mem, cand("cdn-a.example"), ctx, NOW);
  const movie = O.serverReliability(mem, cand("cdn-a.example"),
    { contentId: "tt9", type: "movie" }, NOW);
  const exactEp = O.serverReliability(mem, cand("cdn-a.example"), ctx, NOW);
  const otherEp = O.serverReliability(mem, cand("cdn-a.example"),
    { ...ctx, episodeKey: "1x2" }, NOW);
  assert.ok(anime.score > movie.score);
  assert.ok(exactEp.score >= otherEp.score);
});

test("previously good, now failing: demoted, not blacklisted forever", () => {
  let mem = feed(null, cand("cdn-a.example"), "play-ok", 5);
  mem = feed(mem, cand("cdn-a.example"), "play-fail", 3);
  const now = O.serverReliability(mem, cand("cdn-a.example"), ctx, NOW);
  assert.equal(now.tier, "temporarily-unavailable");
  const later = O.serverReliability(mem, cand("cdn-a.example"), ctx,
    NOW + 2 * 864e5);
  assert.notEqual(later.tier, "temporarily-unavailable");
  // One failure alone never blacklists.
  const once = feed(feed(null, cand("cdn-b.example"), "play-ok", 4),
    cand("cdn-b.example"), "play-fail", 1);
  assert.notEqual(O.serverReliability(once, cand("cdn-b.example"), ctx, NOW).tier,
    "temporarily-unavailable");
});

test("fast but unstable ranks below slow but stable", () => {
  let fast = feed(null, cand("fast.example"), "play-ok", 5, { ms: 400 });
  fast = feed(fast, cand("fast.example"), "stall", 12);
  let slow = feed(null, cand("slow.example"), "play-ok", 5, { ms: 9000 });
  slow = feed(slow, cand("slow.example"), "stable", 6, { ms: 600 });
  const mem = { v: 2, scopes: { ...fast.scopes, ...slow.scopes },
    servers: { ...fast.servers, ...slow.servers } };
  assert.ok(O.serverReliability(mem, cand("slow.example"), ctx, NOW).score
    > O.serverReliability(mem, cand("fast.example"), ctx, NOW).score);
});

test("offline / outage / codec / user-cancel never punish", () => {
  let mem = feed(null, cand("cdn-a.example"), "play-ok", 3);
  for (const opts of [{ online: false }, { globalFailure: true },
      { errorCode: 4 }, { userCancel: true }]) {
    const out = O.recordServerMemory(mem, cand("cdn-a.example"),
      "play-fail", { now: NOW, context: ctx, ...opts });
    assert.equal(out.recorded, false);
    mem = out.memory;
  }
  assert.ok(O.serverReliability(mem, cand("cdn-a.example"), ctx, NOW).score > 0);
  assert.equal(O.classifyPlaybackFailure({ online: true }).punish, true);
});

test("old successes decay; stale records are pruned", () => {
  const mem = feed(null, cand("cdn-a.example"), "play-ok", 6);
  const fresh = O.serverReliability(mem, cand("cdn-a.example"), ctx, NOW);
  const old = O.serverReliability(mem, cand("cdn-a.example"), ctx,
    NOW + 60 * 864e5);
  assert.ok(old.confidence < fresh.confidence);
  const pruned = O.migrateServerMemory(mem, NOW + 200 * 864e5);
  assert.equal(Object.keys(pruned.servers).length, 0);
});

test("legacy flat stats migrate; garbage is safe; new content unverified", () => {
  const legacy = { "Egibest|www.cdn-a.example": { ok: 4, fail: 0,
    extractOk: 4, extractFail: 0, msTotal: 4000, msSamples: 4,
    quality: 1080, last: NOW, lastOk: NOW } };
  const mem = O.migrateServerMemory(legacy, NOW);
  assert.equal(mem.v, 2);
  assert.ok(O.serverReliability(mem, cand("cdn-a.example"), ctx, NOW).score > 0);
  assert.equal(O.migrateServerMemory("junk", NOW).v, 2);
  assert.equal(O.serverReliability(mem, cand("new.example"),
    { contentId: "tt-new", type: "movie" }, NOW).tier, "unverified");
});

test("discovery plan: promising capped at six, nobody dropped", () => {
  let mem = null;
  const providers = [];
  for (let i = 0; i < 9; i++) {
    providers.push({ name: "Prov" + i });
    mem = feed(mem, { source: "Prov" + i, url: `https://h${i}.example/v.m3u8` },
      "play-ok", 5);
  }
  providers.push({ name: "Unknown" });
  const plan = O.planServerTiers(mem, providers, ctx, NOW);
  assert.equal(plan.ordered.length, 10);
  assert.ok(plan.promising.length <= 6 && plan.promising.length >= 1);
  assert.equal(plan.diagnostics.providers, 10);
  const diag = O.serverMemoryDiagnostics(mem, ctx, NOW);
  assert.ok(diag.servers >= 9 && diag.historicalSuccessRate > 0.9);
});
