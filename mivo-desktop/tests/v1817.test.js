// v1.8.17 playback session race conditions (Dec 16 logs):
// attempt 4 stall-timeout -> "All servers failed" -> five seconds
// later attempt 3 reported first-frame success in the same
// session. Root causes: the `playing` confirm path checked only
// the session token (not the attempt), confirmPlaying set
// confirmed=true even on a failed session, exhaustion was
// declared while an attempt could still succeed, the dead player
// was never torn down on terminal failure, and playerCleanup
// called a logger that never existed (ReferenceError) before
// HLS destroy / video pause could run.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const ORCH = require("../src/orchestrator.js");
const src = (n) => ORCH.normalizeSource(
  { url: `https://${n}.example/v.m3u8`, hls: true }, n);

test("stale playing after failover cannot confirm the dead attempt", () => {
  const s = new ORCH.PlaybackSession("tt1:S01E01", { maxAttempts: 20 });
  const a = s.claim(src("a"));
  s.fail(0, {}, "stall-timeout", a.attemptId);
  const b = s.claim(src("b"));
  // Attempt A emits `playing` late, B is live now.
  s.confirmPlaying(3, 11789, a.attemptId);
  assert.equal(s.confirmed, false);
  assert.notEqual(s.phase, "playing");
  assert.equal(s.firstFrameMs, null);
  // B's own first frame still confirms normally.
  s.confirmPlaying(3, 900, b.attemptId);
  assert.equal(s.confirmed, true);
  assert.equal(s.phase, "playing");
  assert.equal(s.firstFrameMs, 900);
});

test("stale failure cannot punish the live attempt", () => {
  const s = new ORCH.PlaybackSession("tt1:S01E01", {});
  const a = s.claim(src("a"));
  s.fail(0, {}, "stall-timeout", a.attemptId);
  const b = s.claim(src("b"));
  const failovers = s.failovers;
  // A emits `error` after B started.
  assert.equal(s.fail(0, {}, "network", a.attemptId), false);
  assert.equal(s.failovers, failovers);
  assert.equal(s.failureCategories.network, undefined);
  assert.equal(s.currentAttemptId, b.attemptId);
  assert.equal(s.isCurrentAttempt(b.attemptId), true);
});

test("exhaustion is never declared over a live attempt, and only once", () => {
  const s = new ORCH.PlaybackSession("tt1", {});
  const a = s.claim(src("a"));
  assert.equal(s.exhaust(), false); // can still reach first frame
  assert.notEqual(s.phase, "failed");
  s.fail(0, {}, "stall-timeout", a.attemptId);
  assert.equal(s.exhaust(), true);
  assert.equal(s.phase, "failed");
  assert.equal(s.exhaust(), false); // atomic, once
  // The Dec 16 sequence: success five seconds after exhaustion.
  s.confirmPlaying(3, 11789, a.attemptId);
  assert.equal(s.confirmed, false);
  assert.equal(s.phase, "failed");
});

test("first frame vs timeout, both orders, one winner", () => {
  const win = new ORCH.PlaybackSession("tt1", {});
  const wa = win.claim(src("a"));
  win.confirmPlaying(1, 500, wa.attemptId);
  assert.equal(win.exhaust(), false); // playing: no exhaustion
  assert.equal(win.phase, "playing");

  const lose = new ORCH.PlaybackSession("tt1", {});
  const la = lose.claim(src("a"));
  lose.fail(0, {}, "stall-timeout", la.attemptId);
  lose.confirmPlaying(1, 500, la.attemptId); // same tick, too late
  assert.equal(lose.confirmed, false);
});

test("rapid switches: only the last attempt owns events", () => {
  const s = new ORCH.PlaybackSession("tt1", {});
  const ids = [];
  for (const n of ["a", "b", "c"]) {
    const c = s.claim(src(n));
    ids.push(c.attemptId);
    if (n !== "c") s.fail(0, {}, "stall-timeout", c.attemptId);
  }
  s.confirmPlaying(1, 100, ids[0]);
  s.confirmPlaying(1, 100, ids[1]);
  assert.equal(s.confirmed, false);
  s.confirmPlaying(1, 100, ids[2]);
  assert.equal(s.confirmed, true);
});

test("stale diagnostics are explicit and leak no signed URL", () => {
  const line = ORCH.sourceAttemptLine({
    attempt: 3, maxAttempts: 20, provider: "TopCinema",
    url: "https://cdn.example/v.m3u8?token=secret123",
    type: "hls", stage: "segment", result: "stale",
    reason: "playing", sessionId: "sabc", attemptId: "sabc-a3",
    stale: true, firstFrame: false });
  assert.match(line, /stale=1 rejected=1/);
  assert.match(line, /stage=segment/);
  assert.ok(!line.includes("secret123") && !line.includes("token="));
  assert.equal(ORCH.hlsFailureStage("fragLoadError"), "segment");
  assert.equal(ORCH.hlsFailureStage("manifestLoadTimeOut"), "manifest");
  assert.equal(ORCH.hlsFailureStage("levelLoadError"), "level");
});

test("main wiring: attempt identity, stale gate, cleanup logger", () => {
  assert.ok(!/logLine\(/.test(main), "undefined logger is gone");
  assert.match(main, /attemptId: playCtx\.currentAttemptId \|\| null/);
  assert.match(main, /playCtx\.currentAttemptId = claim\.attemptId/);
  assert.match(main, /function attemptIsLive\(opts\)/);
  assert.match(main, /logStaleEvent\(opts, "playing"\)/);
  assert.match(main, /logStaleEvent\(opts, "fail"\)/);
  assert.match(main, /opts\.attemptId\);/); // confirmPlaying attempt
  assert.match(main, /ctx\.session\.exhaust\(\)/);
  assert.match(main, /recordTerminalFailure\(playCtx\);/);
  // Cleanup: logging guarded, teardown steps still present after it.
  const cleanup = main.slice(main.indexOf("playerCleanup = () => {"));
  assert.match(cleanup.slice(0, 900), /try \{\s*\n\s*if \(opts\.timing\?\.rebuffers\)/);
  // Destroyed AND nulled, so a deferred recovery call can never
  // reach into the dead engine after close.
  assert.match(cleanup.slice(0, 2400),
    /if \(hls\) \{ hls\.destroy\(\); hls = null; \}/);
});
