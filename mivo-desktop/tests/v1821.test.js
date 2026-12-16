// v1.8.21 build-failure repair: v1.8.16 added headers/session_id
// to DownloadSource and cross-module session helpers, but one
// DownloadSource construction (run_with_fallback's record-derived
// fallback) never got the new fields and two helpers stayed
// private while downloads.rs called them via crate:: -- so the
// Windows prebuild cargo gate failed to compile from v1.8.16
// through v1.8.20 while every JS test stayed green. These guards
// keep struct constructions and helper visibility in sync.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const lib = read("src-tauri/src/lib.rs");
const downloads = read("src-tauri/src/downloads.rs");

test("every DownloadSource construction sets headers and session_id", () => {
  const blocks = downloads.split("DownloadSource {").slice(1)
    .filter((b) => !b.startsWith("\n    pub url"));
  assert.ok(blocks.length >= 3, "expected the known constructions");
  for (const block of blocks) {
    const body = block.slice(0, block.indexOf("})"));
    assert.ok(body.includes("headers:"), body);
    assert.ok(body.includes("session_id:"), body);
  }
});

test("cross-module session helpers are pub(crate)", () => {
  for (const fn of ["sanitize_stream_headers",
                    "apply_session_id_to_request",
                    "capture_set_cookies_for_session_id",
                    "valid_session_id"]) {
    assert.ok(lib.includes(`pub(crate) fn ${fn}(`), fn);
    assert.ok(downloads.includes(`crate::${fn}`), fn);
  }
});

test("version is 1.8.21 everywhere", () => {
  assert.strictEqual(JSON.parse(read("package.json")).version, "1.8.21");
  assert.ok(read("src-tauri/Cargo.toml").includes('version = "1.8.21"'));
  assert.strictEqual(
    JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.21");
});
