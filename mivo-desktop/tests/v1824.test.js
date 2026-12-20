// v1.8.24: his Dec 16 21:25 log -- TopCinema stall-timeout at
// position 0, Aniworld unsupported-format, "all servers failed"
// after only two attempts, and drive-consent-needed repeating on
// auto sync despite the consent gate.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const lib = read("src-tauri/src/lib.rs");
const ORCH = require("../src/orchestrator.js");

test("consent gate matches any alias of the same account", () => {
  const st = { consentNeeded: true,
    consentAccount: "google-email:mostafa@example.com" };
  // Live account now names itself by subject; email alias still gates.
  assert.strictEqual(ORCH.syncConsentGate(st,
    ["google:12345", "mostafa@example.com"], false).allowed, false);
  assert.strictEqual(ORCH.syncConsentGate(
    { consentNeeded: true, consentEmail: "mostafa@example.com" },
    ["google:12345", "Mostafa@Example.com"], false).allowed, false);
  // A different account is never gated; manual always retries.
  assert.strictEqual(ORCH.syncConsentGate(st,
    ["google:999", "other@example.com"], false).allowed, true);
  assert.strictEqual(ORCH.syncConsentGate(st,
    ["google:12345", "mostafa@example.com"], true).allowed, true);
  // Sync state is not stashed per library namespace anymore.
  assert.ok(!main.includes('"mivo-tombstones", "mivo-google-sync"]'));
  assert.ok(main.includes("consentEmail: String(googleAccount()?.email"));
});

test("buffered progress extends stall deadline, bounded", () => {
  const base = { now: 10000, attemptStartedAt: 0, timeoutMs: 4000 };
  assert.strictEqual(ORCH.stallProgressDeadline(
    { ...base, bufferedEnd: 0, lastBufferedEnd: 0 }), null);
  assert.strictEqual(ORCH.stallProgressDeadline(
    { ...base, bufferedEnd: 3, lastBufferedEnd: 0 }), 14000);
  // Hard cap: a trickling server past 25s still fails over.
  assert.strictEqual(ORCH.stallProgressDeadline(
    { ...base, now: 26000, bufferedEnd: 9, lastBufferedEnd: 3 }), null);
  assert.ok(main.includes("stallProgressDeadline"));
  assert.ok(main.includes("stallBufferedAt = bufferedEnd()"));
});

test("deep fresh hunt after candidates fail; tail waited on", () => {
  const health = { "dead.example": { until: Date.now() + 999999 } };
  const exts = [{ domain: "dead.example" },
    ...Array.from({ length: 40 }, (_, i) =>
      ({ domain: `g${i}.example`, guessed: true }))];
  const normal = ORCH.planExtensionHunt(exts, health);
  assert.strictEqual(normal.resting.length, 1);
  assert.strictEqual(normal.deferred.length, 16);
  const deep = ORCH.planExtensionHunt(exts, health, { deep: true });
  assert.strictEqual(deep.resting.length, 0);
  assert.strictEqual(deep.run.length, 41);
  assert.ok(main.includes("{ playToken: token, deep: true }"));
  assert.ok(main.includes("tail.waitForCandidates(known, 8000)"));
  assert.ok(main.includes("fresh-hunt candidates="));
});

test("attempt log carries real ms; unsupported probe classifies", () => {
  assert.ok(main.includes("playCtx.attemptStartedAt = Date.now()"));
  assert.ok(main.includes("Date.now() - playCtx.attemptStartedAt"));
  assert.ok(main.includes("stream-probe provider="));
  assert.strictEqual(ORCH.failureReasonCategory(
    { failureHeader: "html-response", errorCode: 4 }), "html-response");
  assert.strictEqual(ORCH.failureReasonCategory(
    { failureHeader: "range-unsupported", errorCode: 4 }),
    "range-unsupported");
});

test("proxy first window is bounded, later windows bounded", () => {
  assert.ok(lib.includes("MAX_FIRST_WINDOW: usize = 512 * 1024"));
  assert.ok(lib.includes("range_start.map(|s| s == 0)"));
  // v1.8.45 supersedes the 1 MB mid-file window: a seek read that
  // came back per megabyte could not build a buffer.
  assert.ok(lib.includes("MAX_FILE_WINDOW: usize = 4 * 1024 * 1024"));
});

test("version is 1.8.64 everywhere", () => {
  assert.strictEqual(JSON.parse(read("package.json")).version, "1.8.137");
  assert.ok(read("src-tauri/Cargo.toml").includes('version = "1.8.137"'));
  assert.strictEqual(
    JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.137");
});
