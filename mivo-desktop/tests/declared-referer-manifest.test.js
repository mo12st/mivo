"use strict";
// AniWatch/Overgeared S1E1, 2026-12-21 (1.8.146): sources returned
// streams but the player said Could not play. The embed page
// declared referer=https://play.anien.top/ for its .m3u8; the
// generic extractor attached the embed page URL instead, the CDN
// answered 200 text/html, and the proxy dressed that HTML up as an
// HLS playlist (path contains .m3u8) -> hls.js
// manifestParsingError. Two generic rules now hold, no host
// hardcoding: (a) a referer the page itself declares wins over the
// embed page URL; (b) HTML is never handed over as a playlist --
// the proxy fails honestly with a full extract-fail log line.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const rust = fs.readFileSync(
  path.join(__dirname, "../src-tauri/src/lib.rs"), "utf8")
  .replace(/\r\n/g, "\n");

test("declared referer is mined generically, never host-hardcoded", () => {
  assert.match(rust, /fn declared_referers\(html: &str\)/);
  assert.match(rust, /fn pick_declared_referer\(declared: &\[String\]/);
  // Host match wins; a single declaration is used; several
  // unrelated declarations fall back instead of guessing.
  assert.match(rust, /declared\.iter\(\)\s*\n?\s*\.find\(\|v\| host_of\(v\) == host\)/);
  assert.match(rust, /if declared\.len\(\) == 1/);
  const helper = rust.slice(rust.indexOf("fn declared_referers"),
    rust.indexOf("fn extract_streams"));
  assert.ok(!/anien|anisrc|aniwatch/i.test(helper),
    "no AniWatch/host hardcoding in the declared-referer helper");
});

test("extract_streams attaches the declared referer to direct streams", () => {
  assert.match(rust, /let declared = declared_referers\(html\);/);
  assert.match(rust,
    /let referer = if kind == "direct" \{\s*\n?\s*pick_declared_referer\(&declared, &url\)/);
});

test("resolve_embed never overwrites a declared referer with the embed URL", () => {
  const start = rust.indexOf("fn resolve_embed");
  const body = rust.slice(start, rust.indexOf("\nfn ", start + 10));
  // Direct-stream branch fills only when nothing was declared.
  assert.match(body, /if s\.referer\.is_none\(\) \{\s*\n?\s*s\.referer = Some\(url\.to_string\(\)\);/);
  // JSON-gate and apiToken branches consult the page declaration.
  assert.match(body, /pick_declared_referer\(&declared, &v\)/);
  assert.match(body, /pick_declared_referer\(&declared, &st\.url\)/);
  assert.ok(!/st\.referer = Some\(url\.to_string\(\)\);/.test(body),
    "no unconditional embed-URL overwrite left in resolve_embed");
});

test("HTML for a .m3u8 URL is rejected, never rewritten as a playlist", () => {
  assert.match(rust, /fn manifest_reject_category\(bytes: &\[u8\]\)/);
  // Playlist hand-over requires a real #EXTM3U body now, not a
  // .m3u8-looking path.
  assert.match(rust,
    /let is_playlist = manifest_reject_category\(&bytes\)\.is_none\(\);/);
  assert.ok(!/let is_playlist = looks_playlist/.test(rust),
    "path-based playlist classification is gone");
  // Honest failure: 502 + classification header + one full log
  // line (provider/host/status/code/reason), host only.
  assert.match(rust, /code=\{code\} reason=\{cat\} stage=manifest/);
  assert.match(rust, /"wrong-referer-html-manifest"/);
  assert.match(rust, /extract-fail provider=\{\} host=\{\} status=\{status\}/);
  assert.match(rust, /return Ok\(\(502, headers, Vec::new\(\)\)\);/);
});

test("rust unit tests cover both behaviours", () => {
  assert.match(rust, /fn declared_referer_beats_embed_page_url\(\)/);
  assert.match(rust, /fn html_is_never_an_hls_playlist\(\)/);
  assert.match(rust, /Some\("html-response"\)/);
});
