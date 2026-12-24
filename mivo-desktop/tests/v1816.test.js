// v1.8.16 session cookies: extraction could succeed and playback
// still die 401/403 on the playlist/segments because the proxy
// header allowlist deliberately excluded Cookie/Authorization and
// no per-provider jar existed. Now cookies live only in a Rust
// per-provider jar; JS candidates carry an opaque session id, and
// credential-shaped fields are stripped from candidates/cache.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const lib = read("src-tauri/src/lib.rs");
const downloads = read("src-tauri/src/downloads.rs");
const ORCH = require("../src/orchestrator.js");
const SID = "0123456789abcdef0123456789abcdef";

test("normalize strips secrets, keeps only a valid opaque session id", () => {
  const c = ORCH.normalizeSource({
    url: "https://cdn.example/v.m3u8", sessionId: SID,
    cookie: "sess=secret", authorization: "Bearer hidden",
    sessionSecrets: { cookie: "sess=secret" },
    behaviorHints: { proxyHeaders: { request: {
      Cookie: "sess=secret", Authorization: "Bearer hidden",
      Origin: "https://site.example" } } },
  }, "addon");
  assert.strictEqual(c.sessionId, SID);
  const json = JSON.stringify(c);
  assert.ok(!json.includes("secret") && !json.includes("hidden"), json);
  assert.strictEqual(c.headers.Origin, "https://site.example");
  assert.strictEqual(
    ORCH.normalizeSource({ url: "https://x/v.mp4",
      sessionId: "not-an-id" }, "a").sessionId, null);
});

test("identity marks session context without leaking the id", () => {
  const base = { rawUrl: "https://cdn.example/v.m3u8",
    url: "https://cdn.example/v.m3u8" };
  const anon = ORCH.sourceIdentity(base);
  const sess = ORCH.sourceIdentity({ ...base, sessionId: SID });
  assert.notStrictEqual(anon, sess);
  assert.ok(sess.includes("session") && !sess.includes(SID));
});

test("cache form drops session id and every secret field", () => {
  const kept = ORCH.sanitizeCandidateForCache({
    url: "https://cdn.example/v.m3u8", sessionId: SID,
    cookie: "sess=secret",
    headers: { Cookie: "sess=secret", Origin: "https://s.example" },
    behaviorHints: { proxyHeaders: { request: { Cookie: "x" } } },
  });
  assert.ok(!("sessionId" in kept));
  assert.ok(!JSON.stringify(kept).includes("secret"));
  assert.strictEqual(kept.headers.Origin, "https://s.example");
  assert.ok(main.includes("sanitizeCandidateForCache"));
});

test("proxy URL carries opaque sid, addon secrets register in Rust", () => {
  assert.ok(main.includes("`&sid=${encodeURIComponent(sid)}`"));
  assert.ok(main.includes('invoke("register_stream_session"'));
  assert.ok(main.includes("prepareAddonCandidate(st, x.name)"));
  assert.ok(main.includes("streamRow(st, x.name)"));
  assert.ok(main.includes("sessionId: l.sessionId || null"));
  // Extraction knows which provider jar to use.
  assert.ok(main.includes("provider: cand.source || cand.label"));
  assert.ok(main.includes("provider: srv.id"));
  // Downloads/probe replay the same session context.
  assert.ok(main.includes("headers, sessionId: sessionId || null"));
  assert.ok(main.includes("sessionId: sessionId || null,\n        headers"));
});

test("rust jar scopes, captures redirects and never logs values", () => {
  for (const needle of [
    "struct ProviderSession", "fn capture_set_cookies",
    "fn cookie_header_for", "fn register_explicit_session",
    "fn fetch_page_ctx", "FetchPageError::CookieGate",
    "provider_client_manual", "capture_set_cookies_for_session_id",
    "session_id: session_id_for_provider(internal)",
    "register_stream_session, probe_stream_size",
    "&sid={}", "provider_session_cookies_are_scoped_and_isolated",
  ]) assert.ok(lib.includes(needle), needle);
  // Cookie values must not reach diagnostics.
  assert.ok(!/crash_log\([^)]*cookie/i.test(lib));
  assert.ok(!/log_line\([^)]*cookie/i.test(lib));
  // Downloads: session id is memory-only, never in the index.
  assert.ok(downloads.includes("#[serde(default, skip_serializing)]\n    pub session_id"));
  assert.ok(downloads.includes("request_ctx"));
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
