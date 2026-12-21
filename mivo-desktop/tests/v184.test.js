// v1.8.4: playback failure root-cause & failover repair. His logs
// showed repeated unsupported-format (TopCinema/Aniworld/Anikage
// direct), an HLS stall-timeout, repeated same-provider attempts,
// and repeated drive-consent-needed sync retries.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const rust = read("src-tauri/src/lib.rs");
const ORCH = require("../src/orchestrator.js");

test("stream response taxonomy: html/json/dash/hls/media", () => {
  const c = ORCH.classifyStreamResponse;
  // HTML masquerading as a video URL.
  assert.strictEqual(c({ status: 200, contentType: "text/html",
    head: "<!DOCTYPE html><html>blocked", url: "https://x/v.mp4" })
    .category, "html-response");
  assert.strictEqual(c({ status: 200, contentType: "application/json",
    head: '{"error":"expired"}', url: "https://x/v.mp4" }).category,
    "invalid-response");
  // Valid HLS master/media playlists.
  assert.strictEqual(c({ status: 200,
    contentType: "application/vnd.apple.mpegurl",
    head: "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8",
    url: "https://x/master.m3u8" }).playable, true);
  assert.strictEqual(c({ status: 200, head: "#EXTM3U\n#EXTINF:6,\nseg.ts",
    url: "https://x/media.m3u8" }).kind, "hls");
  // Playlist URL returning a non-playlist body is invalid.
  assert.strictEqual(c({ status: 200, head: "not a playlist",
    url: "https://x/v.m3u8",
    contentType: "application/vnd.apple.mpegurl" }).category,
    "unsupported-manifest");
  assert.strictEqual(c({ status: 200, head: "<MPD></MPD>",
    url: "https://x/v.mpd" }).category, "unsupported-manifest");
  // Incorrect Content-Type: real MP4 magic wins.
  const mp4 = "\0\0\0\x18ftypisom\0\0\0\0";
  assert.strictEqual(c({ status: 200, contentType: "text/html",
    head: mp4, url: "https://x/v" }).playable, true);
  // Unsupported container / codec distinguished.
  assert.strictEqual(c({ status: 200, contentType: "video/x-matroska",
    head: "\x1aE\xdf\xa3", url: "https://x/v.mkv" }).category,
    "unsupported-container");
  assert.strictEqual(c({ status: 200, head: mp4,
    url: "https://x/movie.x265.mp4" }).category, "unsupported-codec");
  // Expired vs missing session vs plain HTTP error.
  assert.strictEqual(c({ status: 410, url: "https://x/v.mp4" }).category,
    "expired-url");
  assert.strictEqual(c({ status: 401, url: "https://x/v.mp4" }).category,
    "missing-session");
  assert.strictEqual(c({ status: 403, url: "https://x/v.mp4" }).category,
    "missing-session");
  assert.strictEqual(c({ status: 500, url: "https://x/v.mp4" }).category,
    "http-error");
});

test("failureReasonCategory uses response evidence over code 4", () => {
  assert.strictEqual(ORCH.failureReasonCategory({ errorCode: 4,
    contentType: "text/html", head: "<html>x",
    url: "https://x/v.mp4" }), "html-response");
  assert.strictEqual(ORCH.failureReasonCategory({ errorCode: 4,
    url: "https://x/v.mkv" }), "unsupported-container");
  assert.strictEqual(ORCH.failureReasonCategory({ errorCode: 4,
    url: "https://x/v.hevc.mp4" }), "unsupported-codec");
  // No evidence: honest legacy category, never invented detail.
  assert.strictEqual(ORCH.failureReasonCategory({ errorCode: 4 }),
    "unsupported-format");
});

test("session ids, attempt ids, duplicate provider combo skipped", () => {
  const s = new ORCH.PlaybackSession("tt1");
  const a = { url: "https://cdn1.example/v1.mp4", source: "TopCinema" };
  const claim = s.claim(a);
  assert.strictEqual(claim.ok, true);
  assert.ok(claim.sessionId && claim.attemptId.includes("-a1"));
  s.noteFailure(a, "html-response");
  // Different URL, same provider+host+container: skipped.
  assert.strictEqual(s.claim({ url: "https://cdn1.example/v2.mp4",
    source: "TopCinema" }).reason, "duplicate-provider-failure");
  // Meaningful change (different host) still tries; manual force too.
  assert.strictEqual(s.claim({ url: "https://cdn2.example/v2.mp4",
    source: "TopCinema" }).ok, true);
  assert.strictEqual(s.claim({ url: "https://cdn1.example/v3.mp4",
    source: "TopCinema" }, { force: true }).ok, true);
  // Transient failure does not exclude the combo.
  const s2 = new ORCH.PlaybackSession("tt2");
  s2.noteFailure(a, "stall-timeout");
  assert.strictEqual(s2.claim({ url: "https://cdn1.example/v9.mp4",
    source: "TopCinema" }).ok, true);
});

test("source-attempt line carries ids, never the signed URL", () => {
  const line = ORCH.sourceAttemptLine({ attempt: 2, maxAttempts: 20,
    provider: "TopCinema", url: "https://cdn.example/v.mp4?sig=SECRET",
    type: "direct", stage: "playback", result: "fail",
    reason: "html-response", sessionId: "sabc", attemptId: "sabc-a2",
    firstFrame: false, position: 0 });
  assert.match(line, /session=sabc attemptId=sabc-a2/);
  assert.match(line, /firstFrame=0/);
  assert.doesNotMatch(line, /SECRET|sig=/);
});

test("google consent gate stops auto retries, not manual/account", () => {
  const st = { consentNeeded: true, consentAccount: "a@example.com" };
  assert.strictEqual(ORCH.syncConsentGate(st, "a@example.com", false)
    .allowed, false);
  assert.strictEqual(ORCH.syncConsentGate(st, "a@example.com", true)
    .allowed, true);
  // Account switch: previous account's consent never gates the new one.
  assert.strictEqual(ORCH.syncConsentGate(st, "b@example.com", false)
    .allowed, true);
  assert.strictEqual(ORCH.syncConsentGate({}, "a@example.com", false)
    .allowed, true);
});

test("wiring: failover, consent state, rust proxy classification", () => {
  assert.match(main, /duplicate-provider-failure/);
  assert.match(main, /noteFailure\?\.\(failedCand, category\)/);
  assert.match(main, /syncConsentGate\(syncState\(\)/);
  assert.match(main, /consentNeeded: true/);
  assert.match(rust, /fn classify_proxy_body/);
  assert.match(rust, /X-Mivo-Failure/);
  assert.match(rust, /reason=non-media-body stage=proxy/);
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
