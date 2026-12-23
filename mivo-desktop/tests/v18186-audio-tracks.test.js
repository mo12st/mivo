const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const R = require("../src/playback-rules.js");

// v1.8.186: a stream that declares fifteen audio tracks must not show
// the panel a list it cannot use, and must not hide the one track the
// user opens the panel for.

const MANIFEST_ORDER = [
  { lang: "ja", name: "Japanese", default: true },
  { lang: "en", name: "English", default: false },
  { lang: "ar", name: "Arabic", default: false },
  { lang: "fil", name: "Filipino", default: false },
  { lang: "fr", name: "French", default: false },
  { lang: "de", name: "German", default: false },
  { lang: "hi", name: "Hindi", default: false },
  { lang: "id", name: "Indonesian", default: false },
  { lang: "it", name: "Italian", default: false },
  { lang: "ko", name: "Korean", default: false },
  { lang: "pt", name: "Portuguese", default: false },
  { lang: "es", name: "Spanish", default: false },
  { lang: "ta", name: "Tamil", default: false },
  { lang: "te", name: "Telugu", default: false },
  { lang: "th", name: "Thai", default: false },
];

test("arabic audio comes first, then the playlist default, then the rest", () => {
  const rows = R.audioTrackOrder(MANIFEST_ORDER);
  assert.equal(rows.length, MANIFEST_ORDER.length, "nothing is dropped");
  assert.equal(rows[0].tr.lang, "ar", "Arabic leads");
  assert.equal(rows[0].i, 2, "and keeps its manifest index for the switch");
  assert.equal(rows[1].tr.lang, "ja", "the default track follows");
  assert.equal(rows[1].tr.default, true);
  assert.deepEqual(rows.slice(2).map((x) => x.tr.lang),
    ["en", "fil", "fr", "de", "hi", "id", "it", "ko", "pt", "es", "ta", "te", "th"],
    "the rest keeps declaration order");
  // Every index appears once: the switch needs a 1:1 row/index map.
  assert.equal(new Set(rows.map((x) => x.i)).size, MANIFEST_ORDER.length);
});

test("no arabic track: the default still leads, nothing invented", () => {
  const rows = R.audioTrackOrder([
    { lang: "en", name: "English", default: false },
    { lang: "ja", name: "Japanese", default: true },
  ]);
  assert.deepEqual(rows.map((x) => x.tr.lang), ["ja", "en"]);
  assert.deepEqual(R.audioTrackOrder([]), []);
  assert.deepEqual(R.audioTrackOrder(null), []);
  assert.deepEqual(R.audioTrackOrder(undefined), []);
});

test("an arabic track named without a language code still sorts first", () => {
  const rows = R.audioTrackOrder([
    { name: "Japanese", default: true },
    { name: "Arabic", default: false },
  ]);
  assert.equal(rows[0].tr.name, "Arabic");
});

test("the panel reads the stream's own declaration when the player has none", () => {
  const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
  assert.ok(/const hlsTracks = \(typeof hls !== "undefined" && hls\?\.audioTracks\?\.length\)\s*\n\s*\? hls\.audioTracks\s*\n\s*: \(currentCandidate\(\)\?\.audioTracks \|\| \[\]\);/.test(main),
    "hls tracks first, the candidate's manifest declaration as the fallback");
  assert.ok(/const hlsMulti = hlsTracks\.length > 1;/.test(main),
    "the dedupe follows whichever list is in use");
  assert.ok(/function applyManifestTracks\(cand, probe\)/.test(main),
    "the probe's declaration lands on the candidate");
  assert.ok(/cand\.audioTracks = probe\.audio/.test(main)
    && /cand\.subtitleTracks = probe\.subs/.test(main),
    "both audio and subtitle renditions are kept");
  assert.ok(/applyManifestTracks\(cand, probe\);/.test(main),
    "and the pre-play probe calls it");
  // The decision changed: the panel lists every track, so this asserts
  // the rows themselves, not the fold that used to hide them. Fifteen
  // declared tracks are fifteen rows, and the row count is the rule's
  // output rather than a number written in the panel.
  const fifteen = Array.from({ length: 15 },
    (_, i) => ({ name: `Track ${i + 1}`, lang: i === 3 ? "ar-EG" : "en" }));
  const built = R.audioRows({ hlsTracks: fifteen, audioLangs: [],
    candidates: [], dubKindOf: () => "original" });
  assert.equal(built.length, fifteen.length,
    "fifteen declared tracks are fifteen rows - no slice, no count limit");
  assert.equal(built.filter((r) => r.form === "eg").length, 1,
    "an Arabic row says which Arabic it is where the stream says so");
  assert.ok(/const rows = ORCH\?\.audioRows[\s\S]{0,40}ORCH\.audioRows\(\{/.test(main),
    "the panel's rows are the rule's output, not an inline copy");
  assert.ok(!/AUDIO_ROWS/.test(main),
    "and nothing in the panel caps how many rows it draws");
});

test("the probe returns what the manifest declares", () => {
  const rs = fs.readFileSync(path.join(__dirname, "../src-tauri/src/lib.rs"), "utf8");
  assert.ok(/fn media_renditions\(body: &str\) -> \(Vec<MediaRendition>, Vec<MediaRendition>\)/.test(rs),
    "EXT-X-MEDIA is parsed");
  assert.ok(/audio: Vec<MediaRendition>,\s*\n\s*subs: Vec<MediaRendition>/.test(rs),
    "and carried on the probe result");
  assert.ok(/let \(audio, subs\) = media_renditions\(&body\);/.test(rs),
    "from the playlist the probe already fetched");
});
