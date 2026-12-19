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

// ---- v1.8.106 hunt measurement counters ----
const hunt = (mem, name, outcome, opts = {}) =>
  O.recordHuntMemory(mem, name,
    { queried: true, responded: false, matched: false,
      anyLinks: false, found: false, ...outcome },
    { now: NOW, ...opts });

test("hunt counters count each stage under the canonical label bucket", () => {
  let mem = null;
  mem = hunt(mem, "MyCima", { responded: true, matched: true,
    anyLinks: true, found: true }).memory;
  mem = hunt(mem, "MyCima", { responded: true, matched: true }).memory;
  mem = hunt(mem, "MyCima", {}).memory; // queried, never responded
  const bucket = mem.servers["mycima|"];
  assert.ok(bucket, "MyCima hunts land in the mycima| bucket");
  assert.equal(bucket.hunts, 3);
  assert.equal(bucket.huntResponded, 2);
  assert.equal(bucket.huntMatched, 2);
  assert.equal(bucket.huntLinks, 1);
  assert.equal(bucket.huntStreams, 1);
  assert.equal(bucket.lastHuntAt, NOW);
  // Servers only: no scoped buckets are created by a hunt.
  assert.equal(Object.keys(mem.scopes).length, 0);
  const diag = O.serverMemoryDiagnostics(mem, ctx, NOW);
  assert.deepEqual(diag.hunts.mycima, { hunts: 3, responded: 2,
    matched: 2, links: 1, streams: 1, lastHuntAt: NOW });
});

test("hunt guards: not queried, abandoned, offline no-response never count", () => {
  let mem = hunt(null, "FaselHD", { responded: true }).memory;
  for (const [outcome, opts, reason] of [
    [{ queried: false, responded: true }, {}, "not-queried"],
    [{ abandoned: true, responded: true }, {}, "abandoned"],
    [{}, { online: false }, "offline"],
  ]) {
    const out = O.recordHuntMemory(mem, "FaselHD",
      { queried: true, ...outcome }, { now: NOW, ...opts });
    assert.equal(out.recorded, false);
    assert.equal(out.reason, reason);
    mem = out.memory;
  }
  assert.equal(mem.servers["faselhd|"].hunts, 1);
  // Offline but the provider DID respond: that is real evidence.
  const ok = hunt(mem, "FaselHD", { responded: true }, { online: false });
  assert.equal(ok.recorded, true);
  assert.equal(ok.memory.servers["faselhd|"].hunts, 2);
});

test("hunt counters decay with the 14-day half-life, lastHuntAt does not", () => {
  let mem = null;
  for (let i = 0; i < 4; i++)
    mem = hunt(mem, "EgyBest", { responded: true, found: true }).memory;
  const later = O.decayServerStats(mem.servers["egybest|"],
    NOW + 14 * 864e5);
  assert.ok(Math.abs(later.hunts - 2) < 1e-9);
  assert.ok(Math.abs(later.huntStreams - 2) < 1e-9);
  assert.equal(later.lastHuntAt, NOW);
});

test("prune keeps a hunt-only bucket alive on lastHuntAt", () => {
  const mem = hunt(null, "Wecima", { responded: true }).memory;
  assert.equal(mem.servers["wecima|"].last, 0);
  const kept = O.migrateServerMemory(mem, NOW + 100 * 864e5);
  assert.ok(kept.servers["wecima|"], "hunt-only bucket survives prune");
  const gone = O.migrateServerMemory(mem, NOW + 200 * 864e5);
  assert.equal(Object.keys(gone.servers).length, 0);
});

test("hunt counters never move reliability, tiers or provider order", () => {
  let mem = feed(null, cand("cdn-a.example"), "play-ok", 5);
  const before = O.providerReliability(mem, "EgyBest", ctx, NOW);
  const planBefore = O.planServerTiers(mem,
    [{ name: "EgyBest" }, { name: "Unknown" }], ctx, NOW);
  for (let i = 0; i < 20; i++)
    mem = hunt(mem, "EgyBest", {}).memory; // total hunt failure
  const after = O.providerReliability(mem, "EgyBest", ctx, NOW);
  assert.deepEqual(after, before);
  const planAfter = O.planServerTiers(mem,
    [{ name: "EgyBest" }, { name: "Unknown" }], ctx, NOW);
  assert.deepEqual(planAfter.annotated, planBefore.annotated);
  // Playback reputation fields untouched by hunts.
  const bucket = mem.servers["egybest|"];
  assert.equal(bucket.ok, 0);
  assert.equal(bucket.fail, 0);
  assert.equal(bucket.recent, "");
  assert.equal(bucket.streak, 0);
  assert.equal(bucket.last, 0);
});

test("old buckets without hunt fields stay compatible", () => {
  const legacy = { v: 2, scopes: {}, servers: {
    "topcinema|cdn.example": { ok: 3, fail: 1, last: NOW,
      lastOk: NOW, decayedAt: NOW, recent: "1110" } } };
  const mem = hunt(legacy, "TopCinema",
    { responded: true, matched: true, anyLinks: true }).memory;
  assert.equal(mem.servers["topcinema|"].hunts, 1);
  assert.equal(mem.servers["topcinema|cdn.example"].ok, 3);
  const diag = O.serverMemoryDiagnostics(mem, ctx, NOW);
  assert.equal(diag.hunts.topcinema.hunts, 1);
  assert.equal(diag.hunts.topcinema.links, 1);
});
