const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const rust = fs.readFileSync(path.join(__dirname, "../src-tauri/src/lib.rs"), "utf8");

test("failure reasons are categorized, not generic", () => {
  assert.equal(ORCH.failureReasonCategory({ httpStatus: 403 }), "expired-url");
  assert.equal(ORCH.failureReasonCategory({ httpStatus: 500 }), "http-500");
  assert.equal(ORCH.failureReasonCategory({ errorCode: 4 }), "unsupported-format");
  assert.equal(ORCH.failureReasonCategory({ errorCode: 3 }), "decode");
  assert.equal(ORCH.failureReasonCategory({ message: "manifestLoadError" }), "manifest");
  assert.equal(ORCH.failureReasonCategory({ stall: true }), "stall-timeout");
  assert.equal(ORCH.failureReasonCategory({ online: false }), "offline");
  assert.equal(ORCH.failureReasonCategory({}), "unknown");
});

test("attempt log line never leaks signed URL or query", () => {
  const line = ORCH.sourceAttemptLine({ attempt: 2, maxAttempts: 20,
    provider: "Server 1", url: "https://cdn.example.com/v.m3u8?token=SECRET&sig=abc",
    type: "hls", stage: "playback", result: "fail", reason: "manifest",
    ms: 1200, position: 34 });
  assert.match(line, /host=cdn\.example\.com/);
  assert.match(line, /attempt=2\/20/);
  assert.doesNotMatch(line, /SECRET|sig=|token|\.m3u8/);
});

test("failover paths pass a real reason into the log", () => {
  assert.match(main, /failOnce\(\{ stall: true \}\)/);
  assert.match(main, /errorCode: video\.error\?\.code/);
  assert.match(main, /httpStatus: data\.response\?\.code/);
  assert.match(main, /result: "selected"/);
});

test("update check retries with endpoint fallback, own client", () => {
  assert.match(rust, /update_get_json/);
  assert.match(rust, /raw\.githubusercontent\.com/);
  assert.match(rust, /api\.github\.com\/repos\/mo12st\/mivo\/contents/);
  assert.match(rust, /cdn\.jsdelivr\.net/);
  assert.match(rust, /MivoDesktop-Updater/);
  assert.match(rust, /update_error_category/);
  // log line carries host/status/ms/retries, not the full URL
  assert.match(rust, /endpoint=\{host\} status=/);
});

test("trailer stays YouTube per his explicit correction", () => {
  assert.match(main, /youtubeTrailerEmbedUrl/);
  assert.doesNotMatch(main, /Could not extract the trailer[^\n]*toast|toast\(t\("trailerFail"\)/);
});
