// v1.8.11 radical source rebuild, phase on top of v1.8.9's
// unified pipeline: per-stream headers were dropped between
// provider/add-on and player (only Referer survived), DASH
// manifests were classified by extension alone, and the Sources
// sheet showed no real engine state.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const rust = read("src-tauri/src/lib.rs");
const ORCH = require("../src/orchestrator.js");

test("header contract is allowlisted in JS and Rust alike", () => {
  const clean = ORCH.sanitizeStreamHeaders({
    Origin: "https://site.example/watch/1", Cookie: "s=secret",
    Authorization: "Bearer x", Host: "evil.example",
    "User-Agent": "UA\r\nInjected: 1", "X-Custom": "no" });
  assert.deepStrictEqual(clean, { Origin: "https://site.example",
    "User-Agent": "UAInjected: 1" });
  assert.ok(rust.includes("fn sanitize_stream_headers"));
  assert.ok(rust.includes("pub headers: std::collections::BTreeMap"));
  // Credentials never ride the proxy URL.
  assert.ok(!main.includes("proxyHeaders?.request?.Cookie"));
});

test("headers survive provider -> candidate -> proxy -> segments", () => {
  assert.ok(main.includes("proxyStreamUrl(l.url, l.referer, l.headers, l.sessionId)"));
  assert.ok(main.includes("behaviorHints?.proxyHeaders?.request"));
  assert.ok(main.includes("&h=${encodeURIComponent(JSON.stringify(clean))}"));
  assert.ok(rust.includes("proxy_fetch_h(&stream, &referer, range,"));
  // The rewrite is handed the front door the request arrived on, so a
  // playlist's variants, keys and segments come back to that same door. It
  // used to be a hardcoded custom-scheme URL, which is why mpv played the
  // master and stopped on the first variant.
  assert.ok(rust.includes("rewrite_playlist_b(&text, stream, referer,"));
  assert.ok(rust.includes("stream_headers, session_id, base)"));
  const c = ORCH.normalizeSource({ url: "https://cdn.example/v.m3u8",
    kind: "direct", headers: { Origin: "https://a.example" } }, "p");
  assert.strictEqual(c.headers.Origin, "https://a.example");
  assert.strictEqual(c.validationState, "discovered");
});

test("header context is part of source identity, values are not", () => {
  const base = { url: "https://cdn.example/v.mp4?token=abc",
    audioLang: "original" };
  const a = ORCH.sourceIdentity({ ...base,
    headers: { Origin: "https://a.example" } });
  const b = ORCH.sourceIdentity({ ...base,
    headers: { Origin: "https://b.example" } });
  const a2 = ORCH.sourceIdentity({ ...base,
    url: "https://cdn.example/v.mp4?token=xyz",
    headers: { Origin: "https://a.example" } });
  assert.notStrictEqual(a, b);
  assert.strictEqual(a, a2);
  assert.ok(!a.includes("abc"));
});

test("DASH validation is evidence-based, honestly unsupported", () => {
  const mpd = `<?xml version="1.0"?><MPD><AdaptationSet>` +
    `<Representation id="1"/></AdaptationSet></MPD>`;
  assert.strictEqual(ORCH.validateDashManifest(mpd).valid, true);
  assert.strictEqual(ORCH.validateDashManifest("").valid, false);
  assert.strictEqual(ORCH.validateDashManifest("<html>x</html>").valid, false);
  assert.strictEqual(ORCH.validateDashManifest("<MPD></MPD>").valid, false);
  const cls = ORCH.classifyStreamResponse({ status: 200,
    contentType: "application/dash+xml", head: mpd,
    url: "https://cdn.example/manifest.mpd" });
  assert.strictEqual(cls.kind, "dash");
  assert.strictEqual(cls.manifestValid, true);
  assert.strictEqual(cls.playable, false);
  assert.ok(rust.includes('t.contains("<mpd")'));
});

test("sources UI reflects real state, never fake success", () => {
  assert.strictEqual(ORCH.candidateState({}, {}), "discovered");
  assert.strictEqual(ORCH.candidateState({}, { recommended: true }),
    "recommended");
  assert.strictEqual(ORCH.candidateState({}, { playing: true }), "playing");
  assert.strictEqual(ORCH.candidateState({ expiresAt: 1 }, { now: 2 }),
    "expired");
  assert.ok(main.includes('id="src-overview"'));
  assert.ok(main.includes("paintSrcOverview"));
  assert.ok(main.includes("candidateState(c, { playing:"));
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
