// The six player rules as one block. Two properties are the point:
// it reads as six numbered lines with numbers, and it cannot quietly
// leave a rule out: anything the run could not measure prints MISSING
// with the reason, never a blank.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const P = require("../src/player-proof.js");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");

const full = {
  title: "Solo Leveling", year: 2024, id: "tt21209804",
  provider: "HiAnime", host: "hianime.fm", episode: "S1E2",
  when: "2026-12-21T12:00:00.000Z", cold: true,
  ttffMs: 1500, manifestMs: 600, segmentMs: 900, rebuffers30s: 0,
  hardsub20: { present: false }, hardsub60: { present: false },
  aspect: { actual: 1.7778, meta: 1.7778 }, cropPct: 0,
  loading: { maxVisible: 1, afterFirstFrame: 0, shiftPx: 2 },
  backdrop: { minOpacity: 0.42, samples: 130, onFailScreen: null },
  subs: { declaredStream: 0, declaredHls: 2, declaredOnline: 0, exposed: 2, duplicates: 0, cueMs: 900 },
  dub: { entries: 0, verifiedAudio: 0, phantom: 0, duplicates: 0 },
};

test("the block names the title, the provider and the host at the top", () => {
  const b = P.buildBlock(full);
  assert.match(b.text, /^MIVO PLAYER PROOF/);
  assert.match(b.text, /title: Solo Leveling \(2024\) id=tt21209804/);
  assert.match(b.text, /provider: HiAnime host: hianime\.fm/);
  assert.match(b.text, /episode: S1E2/);
});

test("six numbered rules, each with a verdict and its numbers", () => {
  const b = P.buildBlock(full);
  const lines = b.text.split("\n").filter((l) => /^\d /.test(l));
  assert.equal(lines.length, 6);
  for (const l of lines) assert.match(l, /(عدّى|فشل|مش مقيس)/);
  assert.equal(b.passed + b.failed + b.missing, 6);
});

test("a passing run passes all six", () => {
  const b = P.buildBlock(full);
  assert.equal(b.passed, 6, b.text);
  assert.equal(b.failed, 0);
});

test("a number the run could not measure says MISSING, not nothing", () => {
  const b = P.buildBlock({ ...full, hardsub20: null, hardsub60: null,
    subs: { ...full.subs, cueMs: null } });
  assert.match(b.text, /text20=مش مقيس/);
  assert.match(b.text, /firstCue=مش مقيس/);
  assert.ok(b.missing >= 1, "a rule with an unmeasured half is MISSING, not PASS");
  assert.doesNotMatch(b.text, /\bundefined\b/);
  assert.match(b.text, /عدّى|فشل|مش مقيس/);
});

test("speed fails on a slow first frame and on any rebuffer in the first 30s", () => {
  assert.equal(P.buildBlock({ ...full, ttffMs: 5200 }).failed >= 1, true);
  assert.equal(P.buildBlock({ ...full, rebuffers30s: 2 }).failed >= 1, true);
  assert.equal(P.buildBlock({ ...full, cold: false, ttffMs: 1100 }).passed, 6);
});

test("a single run never claims the p50/p95/p99 distribution", () => {
  const b = P.buildBlock(full);
  assert.match(b.text, /p50\/p90\/p95\/p99=مش مقيس/);
});

test("subtitles fail when the panel lists fewer tracks than were declared", () => {
  const b = P.buildBlock({ ...full, subs: { ...full.subs, declaredHls: 4, exposed: 2 } });
  const line = b.text.split("\n").find((l) => l.startsWith("2 "));
  assert.match(line, /فشل/);
});

test("the dub rule fails on a row the stream does not carry", () => {
  const b = P.buildBlock({ ...full, dub: { entries: 1, verifiedAudio: 0, phantom: 1, duplicates: 0 } });
  const line = b.text.split("\n").find((l) => l.startsWith("6 "));
  assert.match(line, /فشل/);
});

test("the proof is wired into the app, not only available as a module", () => {
  assert.ok(main.includes("function proofStart("), "the run starts from the app");
  assert.ok(main.includes("data-a=\"player-proof\""), "there is a control to start it");
  assert.ok(main.includes("data-a=\"proof-copy\""), "the block is copied, never retyped");
  assert.ok(main.includes("MivoPlayerProof"), "main.js uses the block builder");
  const idx = fs.readFileSync(path.join(__dirname, "..", "src", "index.html"), "utf8");
  assert.ok(idx.includes("player-proof.js"), "the module must be loaded by the page");
});

test("only the rules that read pixels need a first frame", () => {
  const b = P.buildBlock({ ...full, ttffMs: null, manifestMs: null, segmentMs: null });
  const lines = b.text.split("\n");
  // 1 and 3 judge pixels and speed of a picture that never arrived.
  for (const id of ["1", "3"]) {
    const line = lines.find((l) => l.startsWith(id + " "));
    assert.match(line, /مش مقيس/, `rule ${id} must not pass without a picture`);
    assert.match(line, /مفيش أول فريم/, `rule ${id} must say why`);
  }
  // 4 reads the loading state and 5 the backdrop: both exist on a play
  // that never paints, so both must produce a real verdict, never a
  // missing one. Rules 2 and 6 read the panel and already do.
  for (const id of ["2", "4", "5", "6"]) {
    const line = lines.find((l) => l.startsWith(id + " "));
    assert.doesNotMatch(line, /مفيش أول فريم/, `rule ${id} reads the frame, not the picture`);
    assert.match(line, /(عدّى|فشل)/, `rule ${id} must reach a verdict`);
  }
});
