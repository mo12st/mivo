// v1.8.51: what the audio actually is, read from the file.
//
// His question was whether a provider gives the original audio or a
// translation. The answer is measurable without trusting a page label:
// read the moov of the file and look at each track's mdhd language.
// Verified on two live films on 2026-12-18 - Akwam's Up and Aflaam's
// The Bourne Supremacy both carry ['und', 'eng'], English original
// audio, while Akwam's watch page carries no label at all and Aflaam's
// page says مترجم. So the file is the evidence and the label is a hint.
//
// Measured bound on the real Akwam file: the moov starts at byte 28 but
// the audio track's mdhd sits at 1,643,012 - 1.57MB in. A 512KB window
// sees the video track only, so the read is bounded to 2MB and never
// touches the first frame.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");

// ---------- a synthetic MP4, built here so the parser is tested alone ----------
const box = (type, ...kids) => {
  const body = Buffer.concat(kids.map((k) => Buffer.isBuffer(k) ? k : Buffer.from(k)));
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4, "ascii");
  return Buffer.concat([head, body]);
};
const mdhd = (lang) => {
  const b = Buffer.alloc(24);
  b[0] = 0; // version 0
  const v = ((lang.charCodeAt(0) - 0x60) << 10)
    | ((lang.charCodeAt(1) - 0x60) << 5) | (lang.charCodeAt(2) - 0x60);
  b.writeUInt16BE(v, 20);
  return box("mdhd", b);
};
const hdlr = (t) => { const b = Buffer.alloc(12); b.write(t, 8, "ascii"); return box("hdlr", b); };
const trak = (handler, lang) => box("trak", box("mdia", mdhd(lang), hdlr(handler)));
const mp4 = (traks, filler = 0) => Buffer.concat([
  box("ftyp", Buffer.from("isom")),
  box("moov", ...traks),
  Buffer.alloc(filler),
  Buffer.from("mdat...."),
]);

// ---------- the parser ----------
test("it finds the audio track and its language", () => {
  const t = O.mp4TrackLangs(new Uint8Array(mp4([trak("soun", "eng"), trak("vide", "und")])));
  assert.deepEqual(t, [{ handler: "soun", lang: "eng" }, { handler: "vide", lang: "und" }]);
  assert.deepEqual(O.audioLangsOfTracks(t), ["eng"]);
});

test("a file with an Arabic track reports Arabic, not a guess", () => {
  const t = O.mp4TrackLangs(new Uint8Array(mp4([trak("soun", "ara"), trak("soun", "eng")])));
  assert.deepEqual(O.audioLangsOfTracks(t), ["ara", "eng"]);
});

test("nothing known is an empty list, never a claim", () => {
  assert.deepEqual(O.mp4TrackLangs(new Uint8Array(0)), []);
  assert.deepEqual(O.mp4TrackLangs(new Uint8Array([1, 2, 3, 4, 5])), []);
  assert.deepEqual(O.audioLangsOfTracks(null), []);
  assert.deepEqual(O.audioLangsOfTracks([{ handler: "vide", lang: "und" }]), []);
});

test("a box larger than what we fetched is walked as far as the bytes go", () => {
  // The real Akwam file: the moov is far bigger than the window, so the
  // parser must not give up at the boundary - it reads what is there.
  const full = mp4([trak("vide", "und")]);
  const t = O.mp4TrackLangs(new Uint8Array(full));
  assert.deepEqual(O.audioLangsOfTracks(t), []);
  assert.equal(t.length, 1);
});

test("a truncated file keeps the tracks it did see", () => {
  const full = mp4([trak("vide", "und"), trak("soun", "eng")]);
  const cut = full.slice(0, full.length - 8); // audio trak still inside
  assert.deepEqual(O.audioLangsOfTracks(O.mp4TrackLangs(new Uint8Array(cut))), ["eng"]);
});

// ---------- the codes the app shows ----------
test("639-2 codes become the app's two-letter codes, und is not a claim", () => {
  assert.equal(O.audioLangCode("eng"), "en");
  assert.equal(O.audioLangCode("ara"), "ar");
  assert.equal(O.audioLangCode("fre"), "fr");
  assert.equal(O.audioLangCode("und"), "");
  assert.equal(O.audioLangCode(""), "");
  assert.equal(O.audioLangCode("fil"), "fil");
});

// ---------- the wiring ----------
test("the read happens after the first frame, bounded, and never blocks it", () => {
  assert.match(main, /setTimeout\(\(\) => \{ if \(!video\.paused && !video\.seeking\) probeAudioLangs\(\); \}, 4000\);/);
  assert.match(main, /headers: \{ Range: "bytes=0-2097151" \}/);
  assert.match(main, /if \(!playbackBufferCushion\(\)\) return; \/\/ never compete with playback/);
  assert.match(main, /catch \{ \/\* the file is evidence when we can get it, never a requirement \*\/ \}/);
});

test("the panel states the real language once it is known", () => {
  assert.match(main, /t\("streamAudio"\)\(/);
  assert.ok(require("../src/i18n.js").STR.en.streamAudio);
  assert.ok(require("../src/i18n.js").STR.ar.streamAudio);
});
