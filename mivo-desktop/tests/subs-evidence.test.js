// Rule 2 (every subtitle that exists is listed and playable) needs the
// log to distinguish "no subtitles exist" from "subtitles exist and were
// not listed". Before this, the only track line was
// `audio-panel hlsTracks=N`, which counted hls.audioTracks: a stream with
// muxed audio logged hlsTracks=0 and read as "no tracks at all", and no
// line ever said how many subtitle tracks the panel exposed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");

test("the audio panel names audio tracks as audio tracks", () => {
  assert.ok(main.includes("audio-panel audioTracks="),
    "the panel line must say audioTracks, not hlsTracks");
  assert.ok(!main.includes("audio-panel hlsTracks="),
    "a line named hlsTracks while counting audio renditions is misleading evidence");
  assert.ok(main.includes("hlsSubTracks="),
    "the same line must carry the in-stream subtitle rendition count");
});

test("subtitle tracks are logged as declared and as exposed", () => {
  assert.ok(main.includes("subs-declared stream="),
    "declared: what the candidate streams carry");
  assert.ok(main.includes("hls=${declaredHls}"),
    "declared: what the HLS manifest carries");
  assert.ok(main.includes("online=${declaredOnline}"),
    "declared: what the online probe found");
  assert.ok(main.includes("subs-exposed rows="),
    "exposed: what the panel actually renders");
  assert.ok(main.includes("duplicates=${dupes}"),
    "rule 2 counts duplicate rows, so the log must too");
});

test("both lines are written where the panel is built, not once at boot", () => {
  const paint = main.slice(main.indexOf("function paintSubs()"),
    main.indexOf("// Native cues sit above the control bar"));
  assert.ok(paint.includes("subs-declared"),
    "subs-declared belongs inside paintSubs: the list changes as the probe lands");
  assert.ok(paint.includes("subs-exposed"),
    "subs-exposed belongs after the panel is rendered");
});
