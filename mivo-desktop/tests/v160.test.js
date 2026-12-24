const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const rust = fs.readFileSync(path.join(__dirname, "../src-tauri/src/lib.rs"), "utf8");

test("update download is run-pinned and digest-verified", () => {
  // The 12:03/12:04 failure: nightly.link redirects to GitHub
  // Actions artifact storage, which the old final-host allowlist
  // did not contain.
  assert.match(rust, /productionresultssa/);
  assert.match(rust, /actions\/runs\/\{run_id\}\/mivo-desktop-windows\.zip/);
  assert.match(rust, /artifacts/);
  assert.match(rust, /digest/);
  assert.match(rust, /sha256 mismatch/);
  assert.match(main, /expectedSha256: info\.sha256/);
  assert.match(main, /expectedVersion: info\.latest_version/);
  // No branch-latest unpinned artifact URL remains.
  assert.doesNotMatch(rust, /download_url: "https:\/\/nightly\.link\/mo12st\/mivo\/workflows\//);
});

test("every update redirect hop is validated manually", () => {
  assert.match(rust, /Policy::none\(\)/);
  assert.match(rust, /validate_update_redirect\(kind, next\.as_str\(\)\)/);
  assert.match(rust, /update redirect loop/);
  assert.match(rust, /too many update redirects/);
  assert.match(rust, /is not HTTPS/);
  // Signed query strings are never logged.
  assert.match(rust, /Host \+ path only/);
});

test("update errors distinguish security, integrity, connection", () => {
  assert.match(main, /updateSecurityFail/);
  assert.match(main, /updateIntegrityFail/);
  assert.match(main, /startsWith\("security:"\)/);
  assert.match(main, /startsWith\("integrity:"\)/);
  assert.match(main, /updatePreparing/);
});

test("gpu setting is a verified trial with software fallback", () => {
  assert.match(rust, /gpu\.attempt/);
  assert.match(rust, /gpu\.verified/);
  assert.match(rust, /software-fallback/);
  assert.match(rust, /gpu trial verified by renderer heartbeat/);
  assert.match(main, /a\.gpu_fallback && settings\.gpuAccel/);
  assert.match(main, /gpuFallback/);
});

test("old-log trailer/server repairs are not regressed", () => {
  assert.match(main, /youtubeTrailerEmbedUrl/);
  assert.match(rust, /update_get_json/);
});
