// v1.8.77 — item 7: subtitles burned into the picture.
//
// He meant both when he said clean: no site mark and no burned-in
// subtitles. This pins the rule, and pins the one thing that must
// never happen - convicting OUR OWN subtitle track, which is an HTML
// overlay and never part of the video's pixels.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");

// A band of luma: smooth background (a real picture is not noise), plus
// optional "text" - a row of small hard blobs, moved by `variant` so two
// samples of dialogue differ.
function band({ w = 360, h = 65, text = false, variant = 0, bright = 90 } = {}) {
  const luma = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      luma[y * w + x] = bright + 20 * Math.sin((x + y) / 30);
  if (text) {
    // Different lines of dialogue: different length, and glyphs of
    // different widths - not the same picture nudged three pixels.
    const glyphs = 5 + (variant % 7);
    // Centred like real subtitles: the line's length changes, its place
    // does not.
    const startX = Math.round(w / 2 - (glyphs * 10) / 2);
    const startY = Math.round(h * 0.55);
    for (let g = 0; g < glyphs; g++) {
      const gx = startX + g * (10 + (variant % 3));
      const gw = 4 + ((variant + g) % 4);
      const gh = 7 + ((variant + g) % 4);
      for (let y = 0; y < gh; y++)
        for (let x = 0; x < gw; x++) {
          const px = gx + x, py = startY + y;
          if (px < w && py < h) luma[py * w + px] = 235;
        }
    }
  }
  return { luma, w, h };
}

const sampleOf = (b) => O.hardsubSample(b.luma, b.w, b.h);
const at = (ms, b) => ({ at: ms, ...sampleOf(b) });

// Dialogue: text, text, gone, text, text, gone ... changing content.
function dialogueRun(count = 20, step = 3000) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const talking = i % 5 !== 4;           // one quiet sample in five
    out.push(at(i * step, band({ text: talking, variant: i })));
  }
  return out;
}

test("dialogue cadence is convicted as hardsubbed", () => {
  const v = O.hardsubVerdict(dialogueRun());
  assert.equal(v.verdict, "hardsubbed");
  assert.equal(v.reason, "dialogue-cadence");
  assert.ok(v.offTransitions >= 2, JSON.stringify(v));
});

test("a picture with no text over a full watch is clean", () => {
  const out = [];
  for (let i = 0; i < 20; i++) out.push(at(i * 3000, band({ variant: i })));
  const v = O.hardsubVerdict(out);
  assert.equal(v.verdict, "clean");
  assert.equal(v.presentRatio, 0);
});

test("text that never changes is NOT called clean and NOT called hardsubbed", () => {
  // A channel bug, a score graphic, a shop sign: text is on screen, so
  // calling the picture clean would be a lie, and calling it dialogue
  // would be a different lie.
  const out = [];
  for (let i = 0; i < 20; i++) out.push(at(i * 3000, band({ text: true, variant: 3 })));
  const v = O.hardsubVerdict(out);
  assert.equal(v.verdict, "unknown");
  assert.equal(v.reason, "static-or-continuous-text");
});

test("a short look is unknown, never clean", () => {
  const few = dialogueRun(4);
  assert.equal(O.hardsubVerdict(few).verdict, "unknown");
  const short = [];
  for (let i = 0; i < 20; i++) short.push(at(i * 500, band({ variant: i })));
  const v = O.hardsubVerdict(short);
  assert.equal(v.verdict, "unknown");
  assert.equal(v.reason, "too-short");
});

test("a bright scene produces no text and no conviction", () => {
  const out = [];
  for (let i = 0; i < 20; i++) out.push(at(i * 3000, band({ bright: 210, variant: i })));
  const v = O.hardsubVerdict(out);
  assert.notEqual(v.verdict, "hardsubbed");
});

test("the band is the lower third of the picture, not the whole frame", () => {
  const box = O.hardsubBandBox(1920, 1080);
  assert.equal(box.y, 670);
  assert.ok(box.h < 1080 * 0.4 && box.h > 1080 * 0.25);
});

test("the sampler reads the video element, never the screen", () => {
  // Our subtitle track is an HTML text layer above the element and our
  // controls are DOM: neither is in the video texture, so a canvas draw
  // of the element cannot see them. This pins that the only source is
  // the element.
  const start = main.indexOf("function sampleHardsubBand");
  const end = main.indexOf("function startHardsubAudit");
  const body = start >= 0 && end > start ? main.slice(start, end) : "";
  assert.ok(body.length > 0, "the hardsub sampler is missing");
  assert.ok(body.includes("drawImage(video,"), "the sampler must draw the video element");
  assert.ok(!/captureStream|getDisplayMedia|html2canvas/.test(body),
    "the sampler must never composite the page");
});

test("the sampler never draws text into its own canvas", () => {
  // fillText exists in the app for the Cinema Wrapped share card; what
  // matters is that the hardsub canvas is never drawn on.
  const start = main.indexOf("function sampleHardsubBand");
  const end = main.indexOf("function startHardsubAudit");
  const body = start >= 0 && end > start ? main.slice(start, end) : "";
  assert.ok(body.length > 0);
  assert.ok(!/fillText\(|strokeText\(|fillRect\(/.test(body),
    "the sampler must only read pixels, never paint them");
});

test("demotion is gated off until real files validate the thresholds", () => {
  // Detection may record; it may not reorder. hardsubOf returns null
  // unless the flag is on, and the flag is off by default.
  assert.ok(main.includes("if (!settings.hardsubDemote || !ORCH?.streamIdentity"));
  assert.ok(!/settings\.hardsubDemote\s*=\s*true/.test(main),
    "the demotion must not be switched on in code");
  const R = require("../src/ranking.js");
  const cand = (id, hard) => ({ id, q: 720, hard });
  const rankWith = (dep) => R.createRanking({
    visible: (l) => l, isNonTransientFailure: () => false, qScore: (c) => c.q,
    serverScore: () => 0, formatPenalty: () => 0, hostOf: () => "",
    hardsubOf: dep,
  }).rankCandidates([cand("h", true), cand("c", false)], "", null, "");
  // off: order untouched by the hardsub fact
  assert.deepEqual(rankWith(() => null).map((c) => c.id).sort(), ["c", "h"]);
  // on: the hardsubbed stream goes behind the clean one
  assert.deepEqual(rankWith((c) => (c.hard ? { verdict: "hardsubbed" } : null))
    .map((c) => c.id), ["c", "h"]);
});
