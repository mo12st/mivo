// v1.8.21 hardening phase: explicit wrong episode rejected (not
// merely penalized), SSRF guard covers CGNAT/reserved/mapped and
// numeric-host bypass forms, provider pages and subtitles are
// byte-bounded, update digest is mandatory for every asset, and
// the downloads index is written atomically with a .bak fallback
// and throttled progress saves. Signed-manifest/Authenticode
// publisher enforcement still needs a signing identity (money /
// big decision) and DNS-rebinding resolution pinning is not
// claimed here.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const lib = read("src-tauri/src/lib.rs");
const downloads = read("src-tauri/src/downloads.rs");
const ORCH = require("../src/orchestrator.js");
const opts = { season: 1, episode: 1, year: 2024 };

test("explicit wrong episode is rejected, not ranked low", () => {
  assert.strictEqual(ORCH.titleMatchScore(
    "Grand Blue Dreaming", "Grand Blue Dreaming Episode 11", opts),
    -Infinity);
  assert.strictEqual(ORCH.titleMatchScore(
    "Grand Blue Dreaming", "Grand Blue Dreaming S1E2", opts),
    -Infinity);
  assert.strictEqual(ORCH.titleMatchScore(
    "Grand Blue Dreaming", "Grand Blue Dreaming 1x10", opts),
    -Infinity);
  assert.ok(ORCH.titleMatchScore(
    "Grand Blue Dreaming", "Grand Blue Dreaming Episode 1", opts) >= 4);
  assert.ok(ORCH.titleMatchScore(
    "Grand Blue Dreaming", "Grand Blue Dreaming", opts) >= 4);
  assert.ok(ORCH.titleMatchScore(
    "Grand Blue Dreaming", "Grand Blue Dreaming Episodes 1-12", opts) >= 4);
});

test("network guard covers extra ranges and numeric hosts", () => {
  assert.ok(lib.includes("fn ip_is_public"));
  assert.ok(lib.includes("to_ipv4_mapped"));
  assert.ok(lib.includes("2130706433"));
  assert.ok(lib.includes("MAX_PAGE_BYTES"));
  assert.ok(lib.includes("MAX_SUB_TEXT"));
});

test("update digest mandatory for every asset type", () => {
  assert.ok(!lib.includes("if is_zip && !is_sha256_hex"));
  assert.ok(lib.includes("Digest is mandatory for EVERY asset type"));
});

test("downloads index atomic, backed up, throttled", () => {
  assert.ok(downloads.includes("json.bak"));
  assert.ok(downloads.includes("sync_all"));
  assert.ok(downloads.includes("save_index_throttled"));
  assert.ok(!downloads.includes('with_extension("json.tmp")'));
});

test("the version is one number in package.json, tauri.conf.json and Cargo.toml", () => {
  // Pinning the literal here meant every version bump turned the prebuild
  // gate red and blocked the release (1.8.145 and 1.8.146 both died on
  // this). The invariant is that the three files agree, not that they say
  // any particular number.
  const fs = require("node:fs"), path = require("node:path");
  const at = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
  const pkg = JSON.parse(at("package.json")).version;
  const conf = JSON.parse(at("src-tauri/tauri.conf.json")).version;
  const cargo = /\[package\][\s\S]*?\nversion = "([^"]+)"/.exec(at("src-tauri/Cargo.toml"))[1];
  assert.match(pkg, /^\d+\.\d+\.\d+$/);
  assert.equal(conf, pkg);
  assert.equal(cargo, pkg);
});
