// v1.8.46: the player searches the internet for a subtitle with the
// user's own key, and says plainly when there is nothing.
//
// His report: the subtitle menu showed nothing and never said why. The
// only keyless source the app had was the legacy OpenSubtitles REST,
// which now answers Cloudflare 403, so every language came back empty
// and the panel said "no subtitles found" whether the service had been
// asked at all.
//
// The key is his: entered in Settings, stored like any other setting,
// never in the repo, never logged. Wyzie goes first (one request in
// front of ~15 sources), the legacy keyless REST stays behind it, and
// OpenSubtitles v1 stays for anyone who pasted that key too.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const rust = read("src-tauri/src/lib.rs");
const i18n = require("../src/i18n.js");

// ---------- the key lives with the user, not in the app ----------
test("the key is a normal setting with an empty default", () => {
  assert.match(main, /streamUrl: "", osApiKey: "", wyzieKey: "",\n  providerOrder: "reliability",/);
  assert.match(main, /"streamUrl", "osApiKey",\n    "wyzieKey", "providerOrder"\]/);
});

test("the key is stripped from export and refused on import", () => {
  assert.match(main, /googleClientSecret: "", osApiKey: "", wyzieKey: "" \}/);
  assert.match(main,
    /if \(k === "googleClientSecret" \|\| k === "osApiKey" \|\| k === "wyzieKey"\) continue;/);
});

test("nothing in the repo carries a key", () => {
  for (const f of ["src/main.js", "src/i18n.js", "src-tauri/src/lib.rs"]) {
    const text = read(f);
    assert.ok(!/wyzie-[a-z0-9]{8,}/i.test(text), `${f} must not embed a key`);
  }
});

// ---------- the search order ----------
test("Wyzie is asked first, then the keyless REST, then OpenSubtitles v1", () => {
  const at = (needle) => main.indexOf(needle, main.indexOf("function discoverSubtitles"));
  const wyzie = at('invoke("search_subtitles_wyzie"');
  const free = at('invoke("search_subtitles_free"');
  const v1 = at('invoke("search_subtitles", {');
  assert.ok(wyzie > 0 && free > wyzie && v1 > free,
    "order must be wyzie -> free -> opensubtitles v1");
  // v1.8.87: all services answer in parallel and every track
  // merges - the fallback chain hid tracks on later services.
  assert.ok(main.includes("const lists = await Promise.all(jobs);"));
  assert.ok(main.includes("RULES.mergeSubHits(lists)"));
});

test("a search is only made when the user has a key", () => {
  assert.match(main, /if \(settings\.wyzieKey\)\n\s+jobs\.push\(invoke\("search_subtitles_wyzie"/);
});

// ---------- the row says where it came from ----------
test("every hit carries its source, and the download follows it", () => {
  assert.match(rust, /pub source: Option<String>,/);
  assert.match(rust, /source: Some\("wyzie"\.to_string\(\)\)/);
  assert.match(rust, /source: Some\("free"\.to_string\(\)\)/);
  assert.match(rust, /source: Some\("opensubtitles"\.to_string\(\)\)/);
  assert.match(main, /hit\.source === "wyzie"\n\s+\? invoke\("download_subtitle_wyzie"/);
});

// ---------- the Rust side ----------
test("the key rides the query parameter the service actually reads", () => {
  // Verified live 2026-12-18: X-Wyzie-Key and Authorization: Bearer
  // both answer 401 on /search; only ?key= is read.
  assert.match(rust, /https:\/\/sub\.wyzie\.io\/search\?id=tt\{numeric\}&language=\{iso\}&key=\{\}/);
  assert.match(rust, /url_encode\(key\)/);
});

test("the key never reaches a log or an error message", () => {
  const start = rust.indexOf("async fn search_subtitles_wyzie");
  const body = rust.slice(start, rust.indexOf("async fn download_subtitle_wyzie"));
  assert.ok(!/log|println|eprintln|format!\(".*\{key\}/.test(body),
    "the request URL carries the key and must never be logged");
});

test("a missing key, a rejected key and an empty answer are three answers", () => {
  const start = rust.indexOf("async fn search_subtitles_wyzie");
  const body = rust.slice(start, rust.indexOf("async fn download_subtitle_wyzie"));
  assert.match(body, /if status == 404 \{ return Ok\(Vec::new\(\)\); \}/);
  assert.match(body, /if status == 401 \{ return Err\("No subtitle key"\.to_string\(\)\); \}/);
  assert.match(body, /if status == 403 \{ return Err\("That subtitle key was rejected"\.to_string\(\)\); \}/);
});

test("both new commands are registered and both bound what they download", () => {
  assert.match(rust, /search_subtitles_wyzie, download_subtitle_wyzie/);
  assert.match(rust, /if !url\.starts_with\("https:\/\/sub\.wyzie\.io\/"\)/);
  assert.match(rust, /if !url\.starts_with\("https:\/\/dl\.opensubtitles\.org\/"\)/);
});

test("the download caps are shared, not duplicated", () => {
  assert.match(rust, /async fn fetch_subtitle_text\(url: &str, encoding: Option<&str>\)/);
  const calls = rust.match(/fetch_subtitle_text\(&url, encoding\.as_deref\(\)\)/g) || [];
  assert.equal(calls.length, 2);
  assert.equal(rust.match(/MAX_SUB_BYTES: usize/g).length, 1);
});

// ---------- the panel says which answer it is ----------
test("the panel names the reason, not one vague sentence", () => {
  assert.match(main, /t\("subNoKey"\)/);
  assert.match(main, /subProbe\.note \|\| t\("subNone"\)/);
  assert.match(main, /if \(\/rejected\/i\.test\(err\)\) return t\("subKeyRejected"\);/);
});

test("other languages stay offered when one language has nothing", () => {
  // Integrated: the panel is built by RULES.subtitleOptions, which
  // merges every online track, stream-carried tracks and HLS
  // renditions (tests/six-rules.test.js pins that behaviour
  // directly; ORCH.subtitleMenu remains covered by
  // tests/subtitles-all.test.js). Intent unchanged: a language is
  // never collapsed to one file.
  assert.match(main, /RULES\.subtitleOptions\(\{ hitsByLang: subProbe\.hits,/);
  assert.ok(!main.includes("bestSubHit(subProbe.hits[lang])"),
    "the panel must not collapse a language to one file");
});

// ---------- the settings field ----------
test("the key has its own field, its own save, and a real test", () => {
  assert.match(main, /sTextField\("wyzie-key", settings\.wyzieKey, "wyzie-…", "wyzie-save",/);
  // v1.8.183: the save still takes the field, and now also writes the key
  // to the OS credential store, because settings on disk no longer carry it.
  assert.match(main, /"wyzie-save": \(\) => \{\n\s+settings\.wyzieKey = \$\("#wyzie-key"\)\.value\.trim\(\);/);
  assert.match(main, /invoke\?\.\("subtitle_key_store", \{ key: settings\.wyzieKey \}\)/);
  assert.match(main, /"wyzie-test": \(\) => \{/);
  assert.match(main, /imdbId: "tt0111161", season: null, episode: null, language: "ar" \}/);
  assert.match(main, /type="\$\{type\}"/); // password fields, not plain text
  assert.match(main, /"password", `\$\{t\("subKeyWyzie"\)\}/);
});

// ---------- both first-class languages ----------
test("every new string has its Arabic twin", () => {
  const en = Object.keys(i18n.STR.en).sort();
  const ar = Object.keys(i18n.STR.ar).sort();
  assert.deepEqual(ar, en);
  for (const k of ["subKeyWyzie", "subKeyWyzieHelp", "subKeyTest",
    "subKeyTesting", "subKeyOk", "subKeyEmpty", "subNoKey", "subKeyRejected"]) {
    assert.ok(i18n.STR.en[k], `en.${k}`);
    assert.ok(i18n.STR.ar[k], `ar.${k}`);
  }
  assert.match(i18n.STR.en.subKeyWyzieHelp, /sub\.wyzie\.io\/redeem/);
  assert.match(i18n.STR.ar.subKeyWyzieHelp, /sub\.wyzie\.io\/redeem/);
});
