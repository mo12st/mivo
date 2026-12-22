const { test } = require("node:test");
const assert = require("node:assert/strict");
const H = require("../src/behavioral-harness.js");
const W = require("../src/work-identity.js");

test("harness executes real functions and reports counts and durations", async () => {
  let tick = 100;
  const harness = H.createHarness({ now: () => tick++ });
  harness
    .add("sync pass", () => ({ ok: true }))
    .add("async pass", async () => true)
    .add("explicit fail", () => ({ ok: false }));
  const report = await harness.runAll();
  assert.equal(report.total, 3);
  assert.equal(report.passed, 2);
  assert.equal(report.failed, 1);
  assert.equal(report.ok, false);
  assert.ok(report.results.every((r) => Number.isFinite(r.durationMs)));
});

test("harness turns thrown errors into named failures", async () => {
  const harness = H.createHarness();
  harness.add("boom case", () => { throw new Error("boom"); });
  const report = await harness.runAll();
  assert.equal(report.results[0].status, "FAIL");
  assert.equal(report.results[0].error, "boom");
});

test("identity harness makes wrong-work acceptance an immediate failure", () => {
  const report = H.evaluateIdentityCases([
    {
      name: "exact episode",
      expected: "match",
      requested: { title: "Show", type: "series", year: 2024, season: 2, episode: 3 },
      candidate: { title: "Show", type: "series", year: 2024, season: 2, episode: 3 },
    },
    {
      name: "wrong episode",
      expected: "reject",
      requested: { title: "Show", type: "series", year: 2024, season: 2, episode: 3 },
      candidate: { title: "Show", type: "series", year: 2024, season: 2, episode: 4 },
    },
    {
      name: "missing episode evidence",
      expected: "uncertain",
      requested: { title: "Show", type: "series", year: 2024, season: 2, episode: 3 },
      candidate: { title: "Show", type: "series", year: 2024 },
    },
  ], W.compareIdentity);
  assert.deepEqual(
    { ok: report.ok, total: report.total, passed: report.passed, wrong: report.wrongWorkFailures },
    { ok: true, total: 3, passed: 3, wrong: 0 },
  );
});

test("Windows evidence is UNVERIFIED without same-session frame and log", () => {
  assert.equal(H.validateWindowsEvidence({ version: "1.8.182", commit: "64970fe" }).status, "UNVERIFIED");
  const mismatch = H.validateWindowsEvidence({
    version: "1.8.183", commit: "abc", sessionId: "s1",
    framePath: "frame.png", logPath: "run.log",
    frameSessionId: "s2", logSessionId: "s1", durationMs: 1200,
  });
  assert.equal(mismatch.status, "UNVERIFIED");
  assert.ok(mismatch.missing.includes("frame-same-session"));
});

test("Windows evidence requires frame and log session ids equal to the session id", () => {
  const noFrameSession = H.validateWindowsEvidence({
    version: "1.8.183", commit: "abc", sessionId: "s1",
    framePath: "frame.png", logPath: "run.log",
    logSessionId: "s1", durationMs: 1200,
  });
  assert.equal(noFrameSession.status, "UNVERIFIED");
  assert.ok(noFrameSession.missing.includes("frameSessionId"));
  assert.ok(noFrameSession.missing.includes("frame-same-session"));
  const noLogSession = H.validateWindowsEvidence({
    version: "1.8.183", commit: "abc", sessionId: "s1",
    framePath: "frame.png", logPath: "run.log",
    frameSessionId: "s1", durationMs: 1200,
  });
  assert.equal(noLogSession.status, "UNVERIFIED");
  assert.ok(noLogSession.missing.includes("logSessionId"));
  assert.ok(noLogSession.missing.includes("log-same-session"));
  const noSessions = H.validateWindowsEvidence({
    version: "1.8.183", commit: "abc", sessionId: "s1",
    framePath: "frame.png", logPath: "run.log", durationMs: 1200,
  });
  assert.equal(noSessions.status, "UNVERIFIED");
  const complete = H.validateWindowsEvidence({
    version: "1.8.183", commit: "abc", sessionId: "s1",
    framePath: "frame.png", logPath: "run.log",
    frameSessionId: "s1", logSessionId: "s1", durationMs: 1200,
  });
  assert.equal(complete.status, "PASS");
});
