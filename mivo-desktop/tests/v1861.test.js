// v1.8.59: the Home card hover preview, and the trailer that played as
// the last candidate standing.
//
// His reference measurement: neighbours ~167px wide, the hovered card
// ~265px — 1.6x, not the 1.07 poster nudge the row had. Below the
// bigger artwork: the title, one meta line (year, episode count,
// quality tag, score) and one short ellipsised line of the catalogue's
// overview.
//
// And the playback bug behind the same patch: a 494-second file against
// a 103-minute film was rejected by the probe only when the probe
// measured a length. A trailer's server answers without one, the
// comparison became a no-op, and the candidate reached playback as the
// last one standing. Identity is now settled from evidence that does
// not depend on the server reporting a length.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const css = read("src/styles.css");

// ---------- trailer evidence ----------

test("a trailer platform is never a source for the title", () => {
  for (const url of ["https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://youtu.be/dQw4w9WgXcQ",
    "https://rr4---sn-a5mekn6k.googlevideo.com/videoplayback?itag=22"])
    assert.equal(O.trailerEvidence({ rawUrl: url }), true, url);
});

test("a marker token in the stream's own path or query is a trailer", () => {
  for (const url of ["https://cdn.example.com/movie/inception/trailer/1080.mp4",
    "https://cdn.example.com/v/inception-2010-trailer.mp4",
    "https://cdn.example.com/v/abc.mp4?type=trailer",
    "https://cdn.example.com/v/abc.mp4?preview=1",
    "https://cdn.example.com/v/%D8%A7%D8%B9%D9%84%D8%A7%D9%86.mp4"])
    assert.equal(O.trailerEvidence({ rawUrl: url }), true, url);
});

test("an ordinary stream is left alone", () => {
  for (const url of ["https://cdn.example.com/v/abc123.mp4",
    "https://dood.example/e/9k2l1.mp4",
    // "preview" inside the host is not the file's own name
    "https://preview.cdn.example.com/v/abc.mp4",
    "https://cdn.example.com/v/a1b2c3.m3u8"])
    assert.equal(O.trailerEvidence({ rawUrl: url }), false, url);
});

test("a page or label that is nothing but the phrase is a trailer", () => {
  assert.equal(O.trailerEvidence({ rawUrl: "https://cdn.example.com/v/a.mp4",
    referer: "https://site.example/movie/inception/trailer/" }), true);
  assert.equal(O.trailerEvidence({ rawUrl: "https://cdn.example.com/v/a.mp4",
    label: "Official Trailer" }), true);
  // A work whose name merely starts with the word is not evidence.
  assert.equal(O.trailerEvidence({ rawUrl: "https://cdn.example.com/v/a.mp4",
    referer: "https://site.example/movie/trailer-park-boys/" }), false);
  assert.equal(O.trailerEvidence({ rawUrl: "https://cdn.example.com/v/a.mp4",
    label: "Trailer Park Boys" }), false);
  assert.equal(O.trailerEvidence(null), false);
});

test("the probe rejects a trailer even when it measured no length", () => {
  const v = O.probeVerdict({ bytes: 900000 }, { rawUrl: "https://youtu.be/x" },
    { expectedMin: 103 });
  assert.equal(v.state, "invalid");
  assert.equal(v.category, "trailer");
  // and it is terminal: retrying it can only play the wrong video again
  assert.equal(O.isNonTransientFailure("trailer"), true);
});

test("the measured length still decides wrong work", () => {
  const v = O.probeVerdict({ duration: 494, bytes: 900000 },
    { rawUrl: "https://cdn.example.com/v/a.mp4" }, { expectedMin: 103 });
  assert.equal(v.state, "invalid");
  assert.equal(v.category, "wrong-work");
  // no length measured is still inconclusive, never an invented verdict
  const none = O.probeVerdict({ bytes: 900000 },
    { rawUrl: "https://cdn.example.com/v/a.mp4" }, { expectedMin: 103 });
  assert.equal(none.state, "validated");
  assert.equal(O.durationMismatch(103, 494, {}), true);
});

// ---------- the missing-duration path ----------

const box = (type, payload) => {
  const b = Buffer.alloc(8 + payload.length);
  b.writeUInt32BE(8 + payload.length, 0);
  b.write(type, 4, "latin1");
  payload.copy(b, 8);
  return b;
};
const mvhd0 = (timescale, duration) => {
  const p = Buffer.alloc(20);
  p.writeUInt32BE(timescale, 12);
  p.writeUInt32BE(duration, 16);
  return box("mvhd", p);
};
const mvhd1 = (timescale, duration) => {
  const p = Buffer.alloc(32);
  p[0] = 1;
  p.writeUInt32BE(timescale, 20);
  p.writeBigUInt64BE(BigInt(duration), 24);
  return box("mvhd", p);
};
const ftyp = box("ftyp", Buffer.from("isomiso2mp41", "latin1"));

test("the file's own moov header gives the length a direct stream hides", () => {
  const v0 = Buffer.concat([ftyp, box("moov", mvhd0(1000, 494000))]);
  assert.equal(O.mp4DurationSeconds(new Uint8Array(v0)), 494);
  const v1 = Buffer.concat([ftyp, box("moov", mvhd1(90000, 103 * 60 * 90000))]);
  assert.equal(O.mp4DurationSeconds(new Uint8Array(v1)), 6180);
});

test("no header, a fragmented file or a bad read is unknown, not guessed", () => {
  assert.equal(O.mp4DurationSeconds(new Uint8Array(ftyp)), 0);
  assert.equal(O.mp4DurationSeconds(new Uint8Array(Buffer.concat([
    ftyp, box("moov", mvhd0(1000, 0))]))), 0);
  assert.equal(O.mp4DurationSeconds(new Uint8Array(Buffer.concat([
    ftyp, box("moov", mvhd0(1000, 0xffffffff))]))), 0);
  assert.equal(O.mp4DurationSeconds(new Uint8Array(0)), 0);
  assert.equal(O.mp4DurationSeconds(null), 0);
});

test("a measured 494 seconds is rejected against a 103-minute film", () => {
  const sec = O.mp4DurationSeconds(new Uint8Array(Buffer.concat([
    ftyp, box("moov", mvhd0(1000, 494000))])));
  const v = O.probeVerdict({ bytes: 900000, duration: sec },
    { rawUrl: "https://cdn.example.com/v/a.mp4" }, { expectedMin: 103 });
  assert.equal(v.category, "wrong-work");
});

test("the preparation probe measures a direct file's length before judging it", () => {
  assert.match(main, /async function measureMissingDuration\(cand, probe, identity\) \{/);
  assert.match(main, /const measured = await measureMissingDuration\(cand, probe, identity\);/);
  assert.match(main, /const verdict = ORCH\.probeVerdict\(measured, cand, identity\);/);
  // the comparison itself is untouched
  assert.match(main, /ORCH\.durationMismatch\(identity\.expectedMin,/);
});

test("a trailer is filtered out of every candidate pool", () => {
  assert.match(main, /excludedPlaybackSource\(c\)[\s\S]{0,120}trailerEvidence/);
  assert.match(main, /if \(!contentFilterOn\(\)\) return sources;/);
});

// ---------- the hover card ----------

test("the row card carries its own hover caption, drawn only in a row", () => {
  assert.match(main, /\$\{o\.inRail \? " hv" : ""\}/);
  assert.match(main, /\$\{o\.inRail \? hoverCaption\(i\) : ""\}/);
  assert.match(main, /class="car rail-car"/);
  assert.match(main, /inRail: true/);
  assert.match(main, /<div class="hcap" aria-hidden="true">/);
});

test("the caption's meta line is real data only", () => {
  assert.match(main, /eps \? t\("episodesCount"\)\(eps\) : ""/);
  assert.match(main, /knownQuality\(i\), \+i\.rating > 0 \? "★ " \+ i\.rating : ""/);
  // overview is the catalogue field the details page reads, never a provider
  assert.match(main, /const overview = String\(i\.overview \|\| ""\)\.trim\(\);/);
  assert.match(main, /return q \? `\$\{q\}p` : "";/);
});

test("the card scales 1.6 on its own slot, not the poster", () => {
  assert.match(css, /\.mc\.hv\{--hv:1\.6\}/);
  assert.match(css, /transform:scale\(var\(--hv\)\)/);
  assert.match(css, /top:calc\(var\(--card-w\) \* 1\.5\)/);
});

test("the row pays for the overhang and keeps its place", () => {
  // the scroller clips at its padding box on both axes
  assert.match(css, /--rail-bleed:120px/);
  assert.match(css, /padding-block:var\(--rail-bleed\)/);
  assert.match(css, /margin-block:calc\(6px - var\(--rail-bleed\)\) calc\(14px - var\(--rail-bleed\)\)/);
  // the inline gutter is at least the horizontal overhang (0.3 x card)
  assert.match(css, /--rail-gutter:max\(var\(--vpx\), calc\(var\(--card-w\) \* \.3 \+ 4px\)\)/);
  assert.match(css, /\.vin-home \.rail \.car,\.vin-library \.rail \.car\{/);
});

test("hover type is sized for the screen, not blown up by the transform", () => {
  assert.match(css, /font-size:calc\(15px \/ var\(--hv\)\)/);
  assert.match(css, /font-size:calc\(12px \/ var\(--hv\)\)/);
  assert.match(css, /font-size:calc\(11\.5px \/ var\(--hv\)\)/);
  assert.match(css, /text-overflow:ellipsis/);
});

// ---------- the media box (main #49) and its embed ----------

test("the card's caption lives inside the card", () => {
  // #49 left one closing div too many after the media box, so every
  // card's caption became a sibling flex item of the card in the row.
  // v1.8.139: the progress bar moved INSIDE .poster (it used to sit
  // under the caption as a stray white dot/line); exactly one
  // closing div — the poster's — stands between it and the caption,
  // which stays a child of the card.
  assert.match(main, /\$\{progressBar\(prog\)\}<\/div>\n    <div class="cap">/);
  assert.doesNotMatch(main, /\$\{progressBar\(prog\)\}<\/div><\/div>\n    <div class="cap">/);
});

test("an embed that loads but cannot play leaves the poster alone", () => {
  const orch = read("src/orchestrator.js");
  // the player must be able to report at all
  assert.match(orch, /enablejsapi=1/);
  assert.match(main, /mute: true, api: true, origin: location\.origin \}/);
  // a video that cannot play is refused before the frame is even built
  assert.match(main, /function trailerAvailable\(videoId, done\) \{/);
  assert.match(main, /img\.youtube\.com\/vi\//);
  assert.match(main, /probe\.naturalWidth > 120/);
  assert.match(main, /if \(!ok\) \{ trailerPreviewCard = null; return; \}/);
  // and a player that reports an error puts the poster back
  assert.match(main, /kind === "onError"/);
  // the reveal is a race, not a gate: the player's playing state or a
  // 2.5s grace window after load, whichever comes first, unless an
  // error already arrived
  assert.match(main, /function revealTrailer\(\) \{/);
  assert.match(main, /trailerGraceTimer = setTimeout\(revealTrailer, 2500\)/);
  // a failed thumbnail request is not a verdict about the video
  assert.match(main, /probe\.onerror = \(\) => finish\(true, false\)/);
  assert.match(main, /trailerFailed\(trailerPreviewCard\?\.dataset\.id\)/);
  assert.match(main, /deadTrailerIds\.has\(String\(item\.trailer_youtube_id\)\)/);
});

test("the row keeps its name while a card in it is enlarged", () => {
  // the title carries its own opaque backing above the card; the row is
  // NOT one full-width band, which would slice the enlarged card
  assert.match(css, /\.rail:hover \.rh h2,\.rail:focus-within \.rh h2\{/);
  assert.match(css, /z-index:8;background:var\(--bg\);border-radius:8px/);
  assert.doesNotMatch(css, /\.rail:hover \.rh,\.rail:focus-within \.rh\{z-index:8;background/);
  // the heading's own control stays clickable above the scroller
  assert.match(css, /\.rail \.rh \.ra\{position:relative;z-index:8\}/);
});
