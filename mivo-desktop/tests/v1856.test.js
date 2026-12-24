// v1.8.56: original audio inside a provider, and tell him when it is a dub.
//
// He landed on an Arabic source and got a dub. The fallback itself was
// right - the foreign candidates had nothing playable - but inside one
// provider that offers both an original-audio and a dubbed variant of
// the same title, the dub must lose. And when the only variant is a dub,
// he should know before he settles into it, not by ear.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const R = require("../src/ranking.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const i18n = require("../src/i18n.js");

const LANGS = [["ar", "Arabic", "العربية", "arabic|مدبلج|دبلجة"],
  ["en", "English", "English", "english"], ["tr", "Turkish", "Türkçe", "turkish|türkçe|turkce|dublaj"]];
const kindOf = (c) => O.audioKindOf(c, LANGS);

// ---------- the labels a provider actually uses ----------
test("the original-audio variant reads as original, the dubbed one as a dub", () => {
  // Akwam labels its rows this way: مترجم is original audio with Arabic
  // subtitles, مدبلج is a dub.
  assert.equal(kindOf({ name: "Up 2009 مترجم 1080p" }), "original");
  assert.equal(kindOf({ name: "Up 2009 مدبلج 1080p" }), "ar");
  assert.equal(kindOf({ title: "Up", label: "مدبلج" }), "ar");
});

test("a variant that says nothing is treated as original, not as a dub", () => {
  assert.equal(kindOf({ name: "Up 2009 1080p" }), "original");
});

// ---------- the order inside one provider ----------
const rank = R.createRanking({
  visible: (l) => l,
  isNonTransientFailure: () => false,
  qScore: (c) => c.q || 0,
  qNum: (c) => c.qualityNum || 0,
  bwBps: () => 0,
  serverScore: () => 0,
  dubMatch: () => false,
  formatPenalty: () => 0,
  interleaveByHost: null,
  hostOf: () => "",
  audioKind: (c) => kindOf(c),
  groupRank: () => 0,
}).rankCandidates;

test("the original-audio variant outranks the dub of the same title", () => {
  // Same provider, same title, the dub is even better quality - the
  // original still goes first.
  const list = [
    { id: "dub", q: 1080, name: "Up 2009 مدبلج 1080p", source: "Akwam" },
    { id: "orig", q: 720, name: "Up 2009 مترجم 720p", source: "Akwam" },
  ];
  assert.deepEqual(rank(list, "", null, "").map((c) => c.id), ["orig", "dub"]);
});

test("a dub-only title still keeps its candidate: preference is not a filter", () => {
  const list = [
    { id: "dub", q: 1080, name: "Up 2009 مدبلج", source: "Akwam" },
    { id: "dub2", q: 480, name: "Up 2009 مدبلج", source: "Lodynet" },
  ];
  const out = rank(list, "", null, "");
  assert.equal(out.length, 2);
});

// ---------- memory must not replay a dub ----------
test("the remembered shortcut refuses a dub and lets the hunt rank", () => {
  assert.match(main, /if \(audioKind\(cand\) !== "original"\) \{\n\s+logEvent\(`remembered-skip reason=dub lang=\$\{audioKind\(cand\)\}`\);\n\s+return null;/);
  assert.match(main, /audioLang: cand \? audioKind\(cand\) : \(prev\?\.audioLang \|\| ""\),/);
});

// ---------- it says so, before and during ----------
test("the player names the dub it is playing, and says why", () => {
  assert.match(main, /audioKind\(currentCandidate\(\) \|\| \{\}\) !== "original"/);
  assert.match(main, /t\("playingDub"\)\(/);
  assert.match(main, /t\("playingDubNotice"\)\(langName\(kind\)\)/);
  for (const k of ["playingDub", "playingDubNotice"]) {
    assert.ok(i18n.STR.en[k], `en.${k}`);
    assert.ok(i18n.STR.ar[k], `ar.${k}`);
  }
  // Said once per attempt, not on every playing event.
  assert.match(main, /if \(kind !== "original" && !opts\.dubNoticeShown\) \{/);
});
