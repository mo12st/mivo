// v1.6.5 unified playback engine: state machine, aggregate
// metrics, deduped extraction pool, normalized source model,
// full-stack error diagnostics. Simulated providers only — no
// live server is claimed working by these tests.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const boot = fs.readFileSync(path.join(__dirname, "../src/boot-guard.js"), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("normalizeSource carries the unified fields and real tracks only", () => {
  const s = O.normalizeSource({
    url: "https://cdn.example/v.mpd?sig=secret", kind: "direct",
    contentId: "imdb:tt1:S01E02", providerName: "Prov",
    audioTracks: [{ lang: "AR" }, { language: "en" }, "ar"],
    subtitles: [{ code: "ara" }, { name: "English" }],
    expiresAt: 123, foundAt: 100, qualityNum: 720,
  }, "prov-1");
  assert.equal(s.providerId, "prov-1");
  assert.equal(s.providerName, "Prov");
  assert.equal(s.contentId, "imdb:tt1:S01E02");
  assert.equal(s.protocol, "dash");
  assert.deepEqual(s.audioLanguages, ["ar", "en"]);
  assert.deepEqual(s.subtitleLanguages, ["ara", "english"]);
  assert.equal(s.expiresAt, 123);
  assert.equal(s.extractedAt, 100);
  assert.equal(s.reliability, null); // never invented
  assert.equal(O.normalizeSource(
    { url: "https://x.example/embed", kind: "embed" }, "p"), null);
  const meta = O.candidateMetadata([s])[0];
  assert.equal(meta.providerId, "prov-1");
  assert.deepEqual(meta.subtitleLanguages, ["ara", "english"]);
  assert.ok(!JSON.stringify(meta).includes("secret"));
});

test("session state machine: confirmed only on playing, bounded, sticky terminal", () => {
  const s = new O.PlaybackSession("imdb:tt1:S01E01", { maxAttempts: 3 });
  assert.equal(s.phase, "discovering");
  assert.equal(s.confirmed, false);
  const a = O.normalizeSource({ url: "https://a.example/v.m3u8" }, "a");
  const b = O.normalizeSource({ url: "https://b.example/v.m3u8" }, "b");
  assert.equal(s.claim(a).ok, true);
  assert.equal(s.phase, "starting");
  assert.equal(s.confirmed, false); // URL in hand is not playback
  assert.equal(s.claim(a).reason, "duplicate");
  s.fail(42, { paused: false }, "manifest");
  assert.equal(s.phase, "recovering");
  assert.equal(s.positionSec, 42); // preserved across failover
  assert.equal(s.failureCategories.manifest, 1);
  assert.equal(s.claim(b).ok, true);
  s.confirmPlaying(42, 1800);
  assert.equal(s.phase, "playing");
  assert.equal(s.confirmed, true);
  assert.equal(s.firstFrameMs, 1800);
  s.complete("ended");
  assert.equal(s.phase, "completed");
  s.transition("playing"); // late event cannot resurrect
  assert.equal(s.phase, "completed");
  const d = s.diagnostics();
  assert.equal(d.failovers, 1);
  assert.equal(d.confirmed, true);

  const dead = new O.PlaybackSession("imdb:tt2", { maxAttempts: 1 });
  dead.claim(a);
  dead.fail(0, {}, "network");
  assert.equal(dead.phase, "failed"); // budget exhausted
});

test("aggregate metrics: rates, median TTFF, corrupt input sanitizes", () => {
  let m = O.sanitizePlaybackMetrics({ sessions: "junk", ttffSamples: [1, "x"] });
  assert.equal(m.sessions, 0);
  assert.deepEqual(m.ttffSamples, [1]);
  m = O.recordPlaybackMetric(m, "session");
  m = O.recordPlaybackMetric(m, "cache-miss");
  m = O.recordPlaybackMetric(m, "extract-ok");
  m = O.recordPlaybackMetric(m, "extract-fail");
  m = O.recordPlaybackMetric(m, "failover");
  m = O.recordPlaybackMetric(m, "confirmed", { recovered: true, ttffMs: 2000 });
  m = O.recordPlaybackMetric(m, "session");
  m = O.recordPlaybackMetric(m, "cache-hit");
  m = O.recordPlaybackMetric(m, "confirmed", { ttffMs: 1000 });
  m = O.recordPlaybackMetric(m, "session");
  m = O.recordPlaybackMetric(m, "no-source");
  const sum = O.summarizePlaybackMetrics(m);
  assert.equal(sum.sessions, 3);
  assert.equal(sum.playbackSuccessRate, 0.667);
  assert.equal(sum.noSourceRate, 0.333);
  assert.equal(sum.cacheHitRate, 0.5);
  assert.equal(sum.extractionSuccessRate, 0.5);
  assert.equal(sum.failoverRecoveryRate, 1);
  assert.equal(sum.medianTtffMs, 1000); // samples [1,1000,2000]
  // Samples stay bounded.
  for (let i = 0; i < 150; i++)
    m = O.recordPlaybackMetric(m, "confirmed", { ttffMs: i });
  assert.equal(m.ttffSamples.length, 100);
});

test("extraction pool dedupes, bounds concurrency, drops cancelled queue", async () => {
  const pool = O.createDedupedTaskPool({ concurrency: 2 });
  let calls = 0, activeNow = 0, maxActive = 0;
  const job = (ms, val) => async () => {
    calls++; activeNow++; maxActive = Math.max(maxActive, activeNow);
    await sleep(ms); activeNow--; return val;
  };
  const [r1, r2, r3] = await Promise.all([
    pool.run("embed-1", job(30, "one")),
    pool.run("embed-1", job(30, "dupe")), // same page, other provider
    pool.run("embed-2", job(10, "two")),
  ]);
  assert.equal(r1, "one");
  assert.equal(r2, "one"); // shared extraction, not a second call
  assert.equal(r3, "two");
  assert.equal(calls, 2);
  assert.ok(maxActive <= 2);
  assert.equal(pool.stats().deduped, 1);

  // Queued work cancelled before it starts never runs.
  const pool2 = O.createDedupedTaskPool({ concurrency: 1 });
  let ran = false;
  const slow = pool2.run("a", async () => { await sleep(30); return "a"; });
  const cancelled = pool2.run("b", async () => { ran = true; return "b"; },
    { isCancelled: () => true });
  assert.equal(await cancelled, null);
  assert.equal(await slow, "a");
  assert.equal(ran, false);
  assert.equal(pool2.stats().cancelled, 1);
});

test("simulated benchmark: first candidate beats wait-for-all, dedupe saves calls", async () => {
  // Deterministic simulation (fast 10ms + slow 200ms provider):
  // the staged race starts on the fast candidate; waiting for
  // every provider pays the slow tail. Numbers are simulated,
  // not a claim about real servers.
  const pool = O.createDedupedTaskPool({ concurrency: 4 });
  let extractCalls = 0;
  const extract = (ms) => async () => { extractCalls++; await sleep(ms); return ["stream"]; };
  const t0 = Date.now();
  const fast = pool.run("fast-embed", extract(10));
  const slow = pool.run("slow-embed", extract(200));
  const dupe = pool.run("fast-embed", extract(10));
  const firstAt = await Promise.race([fast, slow]).then(() => Date.now() - t0);
  await Promise.all([fast, slow, dupe]);
  const allAt = Date.now() - t0;
  assert.ok(firstAt < 100, `first candidate ${firstAt}ms`);
  assert.ok(allAt >= 190, `wait-all ${allAt}ms`);
  assert.equal(extractCalls, 2); // duplicate embed extracted once
});

test("error diagnostic keeps the stack, strips signed query strings", () => {
  const err = new TypeError("Assignment to constant variable.");
  err.stack = "TypeError: Assignment to constant variable.\n"
    + "    at collectCandidatesInner (main.js:8334)\n"
    + "    at fetch https://cdn.example/v.m3u8?token=SECRET123";
  const line = O.formatErrorDiagnostic("rejection", err);
  assert.match(line, /Assignment to constant variable/);
  assert.match(line, /collectCandidatesInner \(main\.js:8334\)/);
  assert.ok(!line.includes("SECRET123"));
  assert.ok(!line.includes("?token"));
});

test("main wiring: state, metrics, pool, intake dedupe, stack handlers", () => {
  assert.match(main, /formatErrorDiagnostic\(kind, err\)/);
  assert.match(main, /createDedupedTaskPool\(\{ concurrency: 4 \}\)/);
  assert.match(main, /const outIndex = new Map\(\)/);
  assert.match(main, /newPlaySession\(item, episode\)/);
  assert.match(main, /confirmPlaying\(video\.currentTime/);
  assert.match(main, /recordPlaybackMetric\("confirmed"/);
  assert.match(main, /recordPlaybackMetric\("no-source"\)/);
  assert.match(main, /mivo\.playbackMetrics\.v1/);
  assert.match(boot, /e\.error\?\.stack/);
  assert.match(boot, /stripQueries/);
});
