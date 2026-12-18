// v1.8.74 — clean video (requirement 1) and clean dub (requirement 6).
//
// These pin the two rules the whole approach rests on:
//   * the verdict belongs to the STREAM, never to the provider, so a
//     clean original and a branded dub of one provider stay apart;
//   * a confirmed branded stream never leads a clean one, a label hint
//     only breaks near-ties, and a branded list is never emptied.
// The evidence behind the tokens: Akwam's own CDN files are named
// "Gladiator.2000.720p.BluRay.AKWAM.mp4" and carry a burned اكوام mark
// (sampled 2026-12-18, 480p and 720p, still present 15 minutes in).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const O = require("../src/orchestrator.js");
const R = require("../src/ranking.js");

const AKWAM_720 = {
  id: "a720", q: 720, qualityNum: 720,
  source: "Akwam", label: "Akwam",
  rawUrl: "https://s301d3.dl365s.com/download/1797648696/6b249fb8c589f/"
    + "Gladiator.2000.720p.BluRay.AKWAM.mp4",
  audioLang: "original",
};
const CLEAN_1080 = {
  id: "c1080", q: 1080, qualityNum: 1080, source: "GogoAnime",
  rawUrl: "https://cdn.gogocdn.example/anime/ep1/1080/index.m3u8",
  audioLang: "original",
};
const CLEAN_480 = {
  id: "c480", q: 480, qualityNum: 480, source: "HiAnime",
  rawUrl: "https://cdn.hianime.example/ep1/480/master.m3u8",
  audioLang: "original",
};

// ---------- the signal ----------

test("a branded filename is recognised, from the real Akwam URL", () => {
  const sig = O.brandSignal(AKWAM_720, null);
  assert.equal(sig.branded, true);
  assert.equal(sig.strength, "label");
  assert.ok(sig.why.some((w) => w.includes("akwam")), JSON.stringify(sig.why));
});

test("a branded CDN host is recognised even when the filename says nothing", () => {
  const sig = O.brandSignal({
    rawUrl: "https://s301d3.dl365s.com/download/x/9f8e7d/Gladiator.2000.1080p.mp4",
  }, null);
  assert.equal(sig.branded, true);
  assert.ok(sig.why.includes("host:akwam"));
});

test("an ordinary CDN stream is not branded", () => {
  assert.equal(O.brandSignal(CLEAN_1080, null).branded, false);
  assert.equal(O.brandSignal(CLEAN_480, null).branded, false);
});

test("a re-signed URL keeps its verdict; the query is not identity", () => {
  const a = { ...AKWAM_720, rawUrl: AKWAM_720.rawUrl + "?token=aaa&exp=1" };
  const b = { ...AKWAM_720, rawUrl: AKWAM_720.rawUrl + "?token=bbb&exp=2" };
  assert.equal(O.streamIdentity(a), O.streamIdentity(b));
});

test("a clean original never whitelists the dub of the same provider", () => {
  const original = { ...AKWAM_720, audioLang: "original" };
  // A dub is a different FILE, not the same URL with another label.
  const dub = { ...AKWAM_720, audioLang: "ar", id: "adub",
    rawUrl: "https://s301d3.dl365s.com/download/1797648696/6b249fb8c589f/"
      + "Gladiator.2000.720p.BluRay.AKWAM.dubbed.mp4" };
  assert.notEqual(O.streamIdentity(original), O.streamIdentity(dub));
  // The sampler saw the ORIGINAL clean. That says nothing about the dub.
  const mem = O.recordBrandVerdict(null, original, "clean", { strength: "pixels" });
  assert.ok(O.brandSignal(original, mem).why.includes("clean-seen"));
  assert.ok(!O.brandSignal(dub, mem).why.includes("clean-seen"),
    "the dub inherited the original's clean verdict");
  // And a branded dub never whitelists the original either.
  const mem2 = O.recordBrandVerdict(null, dub, "branded",
    { strength: "pixels", token: "akwam" });
  assert.equal(O.brandSignal(dub, mem2).strength, "pixels");
  assert.notEqual(O.brandSignal(original, mem2).strength, "pixels");
});

test("the same file at another height is another stream", () => {
  const p720 = { ...AKWAM_720 };
  const p480 = { ...AKWAM_720, qualityNum: 480, q: 480 };
  assert.notEqual(O.streamIdentity(p720), O.streamIdentity(p480));
});

test("a pixels verdict replaces a label hint and a label hint never overwrites pixels", () => {
  let mem = O.recordBrandVerdict(null, CLEAN_1080, "branded",
    { strength: "label", token: "akwam", now: 1 });
  assert.equal(O.brandSignal(CLEAN_1080, mem).strength, "label");
  mem = O.recordBrandVerdict(mem, CLEAN_1080, "branded",
    { strength: "pixels", token: "akwam", now: 2 });
  assert.equal(O.brandSignal(CLEAN_1080, mem).strength, "pixels");
  const after = O.recordBrandVerdict(mem, CLEAN_1080, "branded",
    { strength: "label", now: 3 });
  assert.equal(O.brandSignal(CLEAN_1080, after).strength, "pixels");
  assert.equal(after.streams[O.streamIdentity(CLEAN_1080)].seen, 2);
});

// ---------- the order ----------

const rank = (list, mem = null) => R.createRanking({
  visible: (l) => l,
  isNonTransientFailure: () => false,
  qScore: (c) => c.q || 0,
  serverScore: () => 0,
  formatPenalty: () => 0,
  hostOf: (c) => { try { return new URL(c.rawUrl).hostname; } catch { return ""; } },
  audioKind: (c) => c.audioLang || "original",
  brandOf: (c) => O.brandSignal(c, mem),
}).rankCandidates(list, "", null, "");

test("at equal quality a clean stream leads a branded one", () => {
  const branded = { ...AKWAM_720, q: 1080, qualityNum: 1080,
    source: "SomeHost", label: "SomeHost" };
  const out = rank([branded, CLEAN_1080]);
  assert.deepEqual(out.map((c) => c.id), ["c1080", "a720"]);
});

test("a brand HINT never costs a quality step", () => {
  // The filename is a hint, not evidence: 1080p still beats 720p.
  // Same provider group on purpose, so the brand hint is what is
  // being measured and not the Arabic-last rule.
  const branded1080 = { ...AKWAM_720, id: "a1080", q: 1080, qualityNum: 1080,
    source: "SomeHost", label: "SomeHost" };
  const clean720 = { ...CLEAN_480, id: "c720", q: 720, qualityNum: 720 };
  assert.deepEqual(rank([branded1080, clean720]).map((c) => c.id),
    ["a1080", "c720"]);
});

test("a SEEN brand loses to a clean stream whatever the quality", () => {
  // Requirement 1 outranks quality: the sampler saw the mark on this
  // stream, so a clean 480p is preferred to a branded 1080p.
  const branded1080 = { ...AKWAM_720, id: "a1080", q: 1080, qualityNum: 1080,
    source: "SomeHost", label: "SomeHost" };
  const mem = O.recordBrandVerdict(null, branded1080, "branded",
    { strength: "pixels", token: "akwam" });
  assert.deepEqual(rank([branded1080, CLEAN_480], mem).map((c) => c.id),
    ["c480", "a1080"]);
});

test("a branded list is never emptied: the mark is a demotion, not a filter", () => {
  const second = { ...AKWAM_720, id: "a2",
    rawUrl: AKWAM_720.rawUrl.replace("720p", "480p"), q: 480, qualityNum: 480 };
  const out = rank([AKWAM_720, second]);
  assert.equal(out.length, 2);
});

test("the audio tier still wins: a branded original leads a clean dub", () => {
  const cleanDub = { ...CLEAN_1080, id: "dub", audioLang: "ar" };
  const mem = O.recordBrandVerdict(null, AKWAM_720, "branded",
    { strength: "pixels", token: "akwam" });
  assert.deepEqual(rank([cleanDub, AKWAM_720], mem).map((c) => c.id),
    ["a720", "dub"]);
});

test("clean candidates keep their own quality order among themselves", () => {
  assert.deepEqual(rank([CLEAN_480, CLEAN_1080]).map((c) => c.id),
    ["c1080", "c480"]);
});

test("a brand signal can never exclude a candidate, only reorder", () => {
  // The list that goes in is the list that comes out, whatever the
  // signal says - and a signal that throws reads as no signal rather
  // than taking the whole ranking down with it.
  const list = [AKWAM_720, CLEAN_480, CLEAN_1080];
  const out = rank(list, null);
  assert.equal(out.length, list.length);
  const throwing = R.createRanking({
    visible: (l) => l, isNonTransientFailure: () => false, qScore: (c) => c.q || 0,
    serverScore: () => 0, formatPenalty: () => 0, hostOf: () => "",
    brandOf: () => { throw new Error("boom"); },
  }).rankCandidates(list, "", null, "");
  assert.equal(throwing.length, list.length);
});
