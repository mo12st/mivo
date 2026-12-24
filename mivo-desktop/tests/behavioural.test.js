// Behavioural tests for logic that used to live inside main.js and was
// only ever checked by grepping that file for source text: history
// cleanup, resume points, and audio (dub) detection. The functions are
// called with real inputs here and the outputs are compared, so a
// rename or a moved line cannot make them pass or fail.
// Run: npm test
const { test } = require("node:test");
const assert = require("node:assert/strict");
const O = require("../src/orchestrator.js");

// The same language table main.js passes in: [code, name, native, keywords].
const LANGS = [
  ["ar", "Arabic", "العربية", "arabic|مدبلج|دبلجة"],
  ["en", "English", "English", "english"],
  ["fr", "French", "Français", "french|français|francais|vf"],
  ["es", "Spanish", "Español", "spanish|español|espanol|castellano|latino"],
  ["pt", "Portuguese", "Português", "portuguese|português|portugues|dublado"],
  ["ru", "Russian", "Русский", "russian|русский|дубляж"],
  ["tr", "Turkish", "Türkçe", "turkish|türkçe|turkce|dublaj"],
  ["ja", "Japanese", "日本語", "japanese|日本語|吹替"],
];

const entry = (id, label, at, extra = {}) =>
  ({ item: { id, episode_label: label, title: `T ${id}`, ...extra }, at });

// ---------- history identity ----------

test("history ids collapse to the IMDb id when one is present", () => {
  assert.equal(O.normalizeHistoryId("tt0903747"), "tt0903747");
  assert.equal(O.normalizeHistoryId("TT0903747"), "tt0903747");
  assert.equal(O.normalizeHistoryId("mivo:tt0903747:S1E2"), "tt0903747");
  assert.equal(O.normalizeHistoryId("  anilist:21 "), "anilist:21");
  assert.equal(O.normalizeHistoryId(null), "");
});

test("episode labels normalize across the formats providers send", () => {
  assert.equal(O.normalizeEpisodeLabel("S1 E1"), "S1 E1");
  assert.equal(O.normalizeEpisodeLabel("s1e1"), "S1 E1");
  assert.equal(O.normalizeEpisodeLabel("1x01"), "S1 E1");
  assert.equal(O.normalizeEpisodeLabel("Season 2 Episode 13"), "S2 E13");
  assert.equal(O.normalizeEpisodeLabel("  "), "");
  assert.equal(O.normalizeEpisodeLabel("Pilot"), "pilot");
});

test("history key joins normalized id and episode", () => {
  assert.equal(O.historyKeyOf("tt1", "1x02"), "tt1|S1 E2");
});

// ---------- history cleanup ----------

test("history keeps one entry per episode, newest wins", () => {
  const out = O.dedupeHistory([
    entry("tt1", "S1 E1", 100),
    entry("tt1", "S1E1", 300), // same episode, different label, later
    entry("tt1", "S1 E2", 200),
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].at, 300); // newest first
  assert.equal(out[1].at, 200);
});

test("history keeps distinct titles and distinct episodes", () => {
  const out = O.dedupeHistory([
    entry("tt1", "S1 E1", 100),
    entry("tt2", "S1 E1", 90),
    entry("tt1", "S1 E2", 80),
  ]);
  assert.equal(out.length, 3);
  assert.deepEqual(out.map((h) => h.item.id), ["tt1", "tt2", "tt1"]);
});

test("an unlabeled series entry is dropped once episodes exist for it", () => {
  const out = O.dedupeHistory([
    entry("tt1", "", 500),        // server attempt, no episode
    entry("tt1", "S1 E1", 400),
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].item.episode_label, "S1 E1");
});

test("an unlabeled entry survives when it is the only one for that title", () => {
  const out = O.dedupeHistory([entry("tt9", "", 500), entry("tt8", "S1 E1", 400)]);
  assert.equal(out.length, 2);
});

test("history ignores entries with no item id and non-arrays", () => {
  const out = O.dedupeHistory([
    { item: {}, at: 10 },
    { at: 20 },
    entry("tt1", "S1 E1", 5),
  ]);
  assert.equal(out.length, 1);
  assert.deepEqual(O.dedupeHistory(null), []);
  assert.deepEqual(O.dedupeHistory(undefined), []);
});

test("the same episode from two different servers is one history entry", () => {
  const out = O.dedupeHistory([
    entry("tt5", "S1 E3", 100, { source: "serverA" }),
    entry("tt5", "1x03", 150, { source: "serverB" }),
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].item.source, "serverB"); // the later play wins
});

// ---------- resume points ----------

test("a position under five seconds is not worth resuming", () => {
  assert.equal(O.shouldStoreResume(0, 1800), false);
  assert.equal(O.shouldStoreResume(4.9, 1800), false);
  assert.equal(O.shouldStoreResume(5, 1800), true);
});

test("a position in the middle of the runtime is stored", () => {
  assert.equal(O.shouldStoreResume(600, 1800), true);
  assert.equal(O.shouldStoreResume(1, 0), false); // under the floor
  assert.equal(O.shouldStoreResume(600, 0), true); // unknown runtime
});

test("the last twenty seconds and the last three percent count as finished", () => {
  assert.equal(O.isFinishedProgress(1790, 1800), true); // within 20s of the end
  assert.equal(O.isFinishedProgress(1750, 1800), true); // 97.2%
  assert.equal(O.isFinishedProgress(1700, 1800), false);
  assert.equal(O.shouldStoreResume(1790, 1800), false);
  assert.equal(O.shouldStoreResume(1750, 1800), false);
  assert.equal(O.shouldStoreResume(1700, 1800), true);
});

test("finished detection never fires without a runtime", () => {
  assert.equal(O.isFinishedProgress(5000, 0), false);
  assert.equal(O.isFinishedProgress(5000, NaN), false);
  assert.equal(O.shouldStoreResume(5000, NaN), true);
  assert.equal(O.shouldStoreResume(NaN, 1800), false);
});

// ---------- audio / dub detection ----------

test("an explicit audio language on the candidate wins", () => {
  assert.equal(O.audioKindOf({ audioLang: "fr", name: "مدبلج" }, LANGS), "fr");
  assert.equal(O.audioKindOf({ audioLang: "original", name: "English dub" }, LANGS), "en");
});

test("a subtitled Arabic stream is original audio, never a dub", () => {
  // Arabic sites label most streams مترجم (translated = subtitles); reading
  // that as a dub is what put the wrong audio on screen before.
  assert.equal(O.audioKindOf({ name: "Breaking Bad S01E01 مترجم" }, LANGS), "original");
  assert.equal(O.audioKindOf({ name: "Breaking Bad مدبلج" }, LANGS), "ar");
});

test("native dub words are recognized per language", () => {
  assert.equal(O.audioKindOf({ name: "Film دبلجة" }, LANGS), "ar");
  assert.equal(O.audioKindOf({ name: "Naruto 吹替" }, LANGS), "ja");
  assert.equal(O.audioKindOf({ name: "Film Dublado" }, LANGS), "pt");
  assert.equal(O.audioKindOf({ name: "Film Dublaj" }, LANGS), "tr");
});

test("dub words with a language name resolve to that language", () => {
  assert.equal(O.audioKindOf({ name: "Movie English dub" }, LANGS), "en");
  assert.equal(O.audioKindOf({ name: "Film French dub" }, LANGS), "fr");
});

test("dub markers inside the URL count, quality text does not fake one", () => {
  assert.equal(O.audioKindOf({ url: "https://cdn.example/dublado/film.mp4" }, LANGS), "pt");
  assert.equal(O.audioKindOf({ name: "1080p", quality: "1080p" }, LANGS), "original");
});

test("dubMatches compares against the chosen language only", () => {
  const dub = { name: "Movie English dub" };
  assert.equal(O.dubMatches(dub, "en", LANGS), true);
  assert.equal(O.dubMatches(dub, "ar", LANGS), false);
  assert.equal(O.dubMatches(dub, "", LANGS), false);
  assert.equal(O.dubMatches(dub, null, LANGS), false);
});

test("available audio lists original first, then the most common dub", () => {
  const out = O.availableAudioKinds([
    { name: "Movie English dub" },
    { name: "Movie Arabic مدبلج" },
    { name: "Movie Arabic مدبلج" },
    { name: "Movie" },
  ], LANGS);
  assert.deepEqual(out.map((a) => a.kind), ["original", "ar", "en"]);
  assert.equal(out[1].count, 2);
  assert.equal(out[2].count, 1);
});

test("available audio of nothing is empty", () => {
  assert.deepEqual(O.availableAudioKinds(null, LANGS), []);
});
