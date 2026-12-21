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

// v1.8.21 report fixes (user-experience audit 2026-12-16).
const ORCH = require("../src/orchestrator.js");
const main = read("src/main.js");

test("account namespace: subject wins, email is legacy alias", () => {
  assert.strictEqual(ORCH.accountNamespaceId(
    { subject: "123", email: "a@example.com" }), "google:123");
  assert.strictEqual(ORCH.accountNamespaceId(
    { email: " A@Example.com " }), "google-email:a@example.com");
  assert.strictEqual(ORCH.accountNamespaceId(null), "anonymous");
  assert.deepStrictEqual(ORCH.scrubGoogleAccount(
    { subject: "123", email: "a@example.com", refreshToken: "x" }),
    { subject: "123", email: "a@example.com" });
});

test("library namespace plan claims once, then swaps", () => {
  const plan = ORCH.libraryNamespacePlan;
  assert.strictEqual(plan({ active: "anonymous",
    target: "google:a" }).action, "claim");
  assert.strictEqual(plan({ active: "google:a", target: "google:b",
    claimedAnonymousBy: "google:a" }).action, "swap");
  assert.strictEqual(plan({ active: "google:a",
    target: "anonymous",
    claimedAnonymousBy: "google:a" }).action, "swap");
  assert.strictEqual(plan({ active: "anonymous", target: "google:b",
    claimedAnonymousBy: "google:a" }).action, "swap");
  assert.strictEqual(plan({ active: "google-email:a@example.com",
    target: "google:a", sameAccount: true }).action, "rename");
  assert.strictEqual(plan({ active: "google:a",
    target: "google:a" }).action, "none");
  // Wiring: sign-in activates before sync; sign-out swaps the
  // namespace BEFORE deleting the token (a failed swap must not
  // leave the Google library active under a signed-out profile);
  // boot reconciles owner.
  assert.ok(main.includes("activateGoogleLibrary(account)"));
  const signOut = main.slice(main.indexOf('"google-signout": async'));
  assert.ok(signOut.indexOf('activateLibraryNamespace("anonymous")')
    < signOut.indexOf('invoke?.("google_token_delete")'));
  assert.ok(main.includes('bootStep("library-owner"'));
});

test("sync never pushes unreadable remote and CAS-retries once", () => {
  assert.ok(main.includes('throw new Error("drive-payload-unreadable")'));
  assert.ok(main.includes("expectedRevision: remote?.revision || null"));
  assert.ok(main.includes('"drive-conflict"'));
  assert.ok(lib.includes('return Err("drive-conflict".to_string())'));
  assert.ok(lib.includes("headRevisionId"));
  assert.ok(!main.includes("remote payload unreadable\"); }"));
});

test("episode evidence conflict rejects title/slug disagreement", () => {
  const score = ORCH.resultMatchScore;
  const opts = { season: 1, episode: 1 };
  assert.strictEqual(score(["Grand Blue"],
    ["Grand Blue Episode 1", "grand blue episode 11"], opts),
    -Infinity);
  assert.strictEqual(score(["Grand Blue"],
    ["Grand Blue Episode 11", "grand blue episode 1"], opts),
    -Infinity);
  assert.strictEqual(score(["Grand Blue"],
    ["Grand Blue Season 3 Episode 1", "grand blue"], opts),
    -Infinity);
  assert.ok(score(["Grand Blue"],
    ["Grand Blue Episode 1", "grand blue"], opts) >= 4);
  assert.ok(score(["Grand Blue"], ["Grand Blue"], opts) >= 4);
  assert.ok(main.includes("ORCH.resultMatchScore"));
  assert.ok(lib.includes("wrong_episode_page"));
});

test("bounded cache evicts LRU and expires by TTL", () => {
  let now = 1000;
  const cache = ORCH.createBoundedCache(
    { max: 2, ttlMs: 100, now: () => now });
  cache.set("a", 1); cache.set("b", 2);
  assert.strictEqual(cache.get("a"), 1); // refresh a
  cache.set("c", 3); // evicts b, not a
  assert.strictEqual(cache.has("b"), false);
  assert.strictEqual(cache.get("a"), 1);
  now += 101;
  assert.strictEqual(cache.get("a"), undefined);
  assert.ok(main.includes("createBoundedCache({ max: 80"));
});

test("proxy/offline/subtitle bounds are wired", () => {
  assert.ok(lib.includes("range-unsupported"));
  assert.ok(lib.includes("stream segment timed out"));
  assert.ok(lib.includes("ISO_8859_6"));
  const downloads = read("src-tauri/src/downloads.rs");
  assert.ok(downloads.includes("MAX_LOCAL_WINDOW"));
  assert.ok(downloads.includes("INDEX_SAVE_LOCK"));
  assert.ok(downloads.includes("const MAX_PARALLEL: usize = 2"));
});
