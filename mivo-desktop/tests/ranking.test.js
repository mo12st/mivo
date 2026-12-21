// Source ranking: the order the player attempts streams in. Moved out of
// main.js, so these call the policy with real candidate shapes instead of
// checking that the code exists.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const R = require("../src/ranking.js");

const make = (over = {}) => R.createRanking({
  visible: (l) => l,
  isNonTransientFailure: (c) => c === "non-media",
  qScore: (c) => c.q || 0,
  serverScore: () => 0,
  dubMatch: (c, lang) => !!lang && c.audio === lang,
  formatPenalty: () => 0,
  interleaveByHost: null,
  hostOf: (c) => c.host || "",
  ...over,
});

const ids = (list) => list.map((c) => c.id);

test("an empty list ranks to nothing", () => {
  assert.deepEqual(make().rankCandidates([], "", null, ""), []);
});

test("higher quality comes first when no dub is chosen", () => {
  const out = make().rankCandidates(
    [{ id: "a", q: 480 }, { id: "b", q: 1080 }], "", null, "");
  assert.deepEqual(ids(out), ["b", "a"]);
});

test("a dub in settings never outranks a better stream in the original audio", () => {
  // v1.8.44 supersedes the v1.8.41/v1.8.42 dub tier: his rule is that a
  // dub is only ever chosen in the player, so settings must not promote
  // one. Quality and reliability decide again.
  const out = make().rankCandidates([
    { id: "clean", q: 1080 },
    { id: "dub", q: 480, audio: "ar" },
  ], "", null, "ar");
  assert.deepEqual(ids(out), ["clean", "dub"]);
});

test("no dub chosen means audio does not reorder anything", () => {
  const out = make().rankCandidates([
    { id: "a", q: 480, audio: "ar" },
    { id: "b", q: 1080 },
  ], "", null, "");
  assert.deepEqual(ids(out), ["b", "a"]);
});

test("the remembered source wins over a slightly better one", () => {
  const out = make().rankCandidates(
    [{ id: "other", q: 900 }, { id: "last", q: 800, url: "u-last" }], "u-last", null, "");
  assert.deepEqual(ids(out), ["last", "other"]);
});

test("a native source beats an embed at the same quality", () => {
  const out = make().rankCandidates(
    [{ id: "embed", q: 720 }, { id: "native", q: 720, native: true }], "", null, "");
  assert.deepEqual(ids(out), ["native", "embed"]);
});

test("a seekable stream beats one that cannot scrub", () => {
  const out = make().rankCandidates([
    { id: "plain", q: 720, url: "https://x/video" },
    { id: "hls", q: 720, url: "https://x/video.m3u8" },
    { id: "mp4", q: 720, url: "https://x/video.mp4" },
  ], "", null, "");
  assert.deepEqual(ids(out), ["hls", "mp4", "plain"]);
});

test("a container the player cannot decode sinks below a playable one", () => {
  const rank = make({ formatPenalty: (url) => (/\.mkv/.test(url) ? 400 : 0) });
  // Same quality: the penalty alone decides, and the mkv is still there as a
  // last resort rather than being dropped.
  const out = rank.rankCandidates([
    { id: "mkv", q: 720, url: "https://x/a.mkv" },
    { id: "mp4", q: 720, url: "https://x/a.mp4" },
  ], "", null, "");
  assert.deepEqual(ids(out), ["mp4", "mkv"]);
  // Without the penalty the mkv would rank ahead on seekability alone.
  const plain = make().rankCandidates([
    { id: "mkv", q: 720, url: "https://x/a.mkv" },
    { id: "mp4", q: 720, url: "https://x/a.mp4" },
  ], "", null, "");
  assert.equal(plain.length, 2);
});

test("a candidate already proven to be an error page is dropped", () => {
  const out = make().rankCandidates([
    { id: "json", q: 1080, failureCategory: "non-media" },
    { id: "ok", q: 480 },
  ], "", null, "");
  assert.deepEqual(ids(out), ["ok"]);
});

test("a failure category the orchestrator does not know is kept", () => {
  const out = make().rankCandidates([
    { id: "timeout", q: 1080, failureCategory: "timeout" },
    { id: "ok", q: 480 },
  ], "", null, "");
  assert.deepEqual(ids(out), ["timeout", "ok"]);
});

test("a probe-validated candidate starts ahead of an unvalidated one", () => {
  const out = make().rankCandidates([
    { id: "plain", q: 720 },
    { id: "probed", q: 720, validationState: "prepared" },
  ], "", null, "");
  assert.deepEqual(ids(out), ["probed", "plain"]);
});

test("discovery order breaks a tie, earlier first", () => {
  const out = make().rankCandidates([
    { id: "third", q: 720, order: 3 },
    { id: "first", q: 720, order: 1 },
  ], "", null, "");
  assert.deepEqual(ids(out), ["first", "third"]);
});

test("host interleaving runs inside each audio tier, never across it", () => {
  // Stub that reverses, so any reordering it does is visible.
  const rank = make({ interleaveByHost: (list) => [...list].reverse() });
  const out = rank.rankCandidates([
    { id: "dub1", q: 720, audio: "ar" },
    { id: "dub2", q: 720, audio: "ar" },
    { id: "plain1", q: 1080 },
    { id: "plain2", q: 1080 },
  ], "", null, "ar");
  assert.deepEqual(ids(out), ["dub2", "dub1", "plain2", "plain1"]);
  // The chosen-dub tier is still ahead of everything else.
  assert.equal(out[0].audio, "ar");
});

test("server reputation is bounded so it cannot bury a better quality", () => {
  const rank = make({ serverScore: (c) => (c.trusted ? 100000 : -100000) });
  const out = rank.rankCandidates([
    { id: "trusted", q: 480, trusted: true },
    { id: "untrusted", q: 1080 },
  ], "", null, "");
  assert.deepEqual(ids(out), ["untrusted", "trusted"]);
});

// ---------- audio tier (v1.8.41) ----------
// His rule: sources with no translation first, then English, then dubbed.

const withAudio = (over = {}) => R.createRanking({
  visible: (l) => l,
  isNonTransientFailure: () => false,
  qScore: (c) => c.q || 0,
  serverScore: () => 0,
  dubMatch: (c, lang) => !!lang && c.audio === lang,
  audioKind: (c) => c.audio || "original",
  formatPenalty: () => 0,
  interleaveByHost: null,
  hostOf: (c) => c.host || "",
  ...over,
});

test("the original audio ranks first; a dub is not promoted by settings", () => {
  const out = withAudio().rankCandidates([
    { id: "dub", q: 1080, audio: "ar" },
    { id: "en", q: 1080, audio: "en" },
    { id: "original", q: 720 },
  ], "", null, "original");
  assert.equal(ids(out)[0], "original");
  // English and a dub are the same tier now: quality breaks their tie.
  assert.deepEqual(ids(out), ["original", "dub", "en"]);
  const withDub = withAudio().rankCandidates([
    { id: "dub", q: 1080, audio: "ar" },
    { id: "en", q: 1080, audio: "en" },
    { id: "original", q: 720 },
  ], "", null, "ar");
  assert.deepEqual(ids(withDub), ids(out));
});

test("quality still decides inside a tier", () => {
  const out = withAudio().rankCandidates([
    { id: "orig480", q: 480 },
    { id: "orig1080", q: 1080 },
    { id: "en1080", q: 1080, audio: "en" },
  ], "", null, "original");
  assert.deepEqual(ids(out), ["orig1080", "orig480", "en1080"]);
});

test("the original wins even against a dub he picked in settings", () => {
  const out = withAudio().rankCandidates([
    { id: "original", q: 1080 },
    { id: "en", q: 1080, audio: "en" },
    { id: "ar", q: 480, audio: "ar" },
  ], "", null, "ar");
  assert.deepEqual(ids(out), ["original", "en", "ar"]);
});

test("a candidate with no audio label counts as original", () => {
  const out = withAudio().rankCandidates([
    { id: "unlabelled", q: 720 },
    { id: "en", q: 720, audio: "en" },
  ], "", null, "original");
  assert.deepEqual(ids(out), ["unlabelled", "en"]);
});

test("interleaving stays inside the winning audio tier", () => {
  const rank = withAudio({ interleaveByHost: (list) => [...list].reverse() });
  const out = rank.rankCandidates([
    { id: "orig1", q: 720 },
    { id: "orig2", q: 720 },
    { id: "en1", q: 1080, audio: "en" },
    { id: "en2", q: 1080, audio: "en" },
  ], "", null, "original");
  assert.deepEqual(ids(out).slice(0, 2).sort(), ["orig1", "orig2"]);
  assert.equal(out[2].audio, "en");
});

test("a provider with more streams wins a near-tie, never a quality step", () => {
  // v1.8.148: his 16:28 log had Miruro answering eight streams and
  // AniWatch one, and the play went to AniWatch. Breadth is failover
  // room and breaks ties; it does not beat quality.
  const out = make().rankCandidates([
    { id: "solo", q: 720, source: "AniWatch" },
    { id: "wide1", q: 720, source: "Miruro" },
    { id: "wide2", q: 720, source: "Miruro" },
    { id: "wide3", q: 720, source: "Miruro" },
  ], "", null, "");
  assert.deepEqual(ids(out).slice(0, 1), ["wide1"]);
  // and a real quality step still wins over any breadth
  const out2 = make().rankCandidates([
    { id: "solo", q: 1080, source: "AniWatch" },
    { id: "wide1", q: 480, source: "Miruro" },
    { id: "wide2", q: 480, source: "Miruro" },
    { id: "wide3", q: 480, source: "Miruro" },
    { id: "wide4", q: 480, source: "Miruro" },
    { id: "wide5", q: 480, source: "Miruro" },
    { id: "wide6", q: 480, source: "Miruro" },
  ], "", null, "");
  assert.equal(ids(out2)[0], "solo");
});

test("a demoted core is re-probed on the next play instead of staying out forever", () => {
  // The breaker was a one-way latch: never asked, never answered, never
  // un-demoted. His 16:28 log is that shape - Miruro extracting eight
  // streams all session while never entering the plan.
  let s = {};
  s = R.recordCoreOutcome(s, "Miruro", "hard");
  s = R.recordCoreOutcome(s, "Miruro", "hard");
  assert.equal(R.coreBreakerOpen(s, "Miruro"), true);
  // one user-initiated play revives it, and it is asked again
  s = R.reviveCores(s);
  assert.equal(R.coreBreakerOpen(s, "Miruro"), false);
  const plan = R.planCoreOrder([{ internalName: "Miruro", name: "Miruro" },
    { internalName: "AniWatch", name: "AniWatch" }], s, { anime: true });
  assert.equal(plan.order[0].internalName, "Miruro");
  // and one answer of any kind returns it for good
  s = R.recordCoreOutcome(s, "Miruro", "soft");
  assert.deepEqual(s.miruro, { fails: 0, demoted: false });
});
