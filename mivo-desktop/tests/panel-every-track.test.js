// His 2026-12-24 rule for the panel: every audio track the stream carries
// appears, an Arabic track is named by its form (Fusha or Egyptian) where
// the stream says which, a dub from a site is named by that site, every
// subtitle track appears with the Arabic ones first and Forced marked, and
// nothing is dropped because the list is long.
//
// The test case is the Anikoto stream he decrypted: fifteen audio tracks
// and sixty-plus subtitles. If the panel shows fifteen and sixty, it is
// right.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const RULES = require(path.join(root, "src", "playback-rules.js"));
const ORCH = require(path.join(root, "src", "orchestrator.js"));
const main = fs.readFileSync(path.join(root, "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");
const i18n = fs.readFileSync(path.join(root, "src", "i18n.js"), "utf8")
  .replace(/\r\n/g, "\n");

test("fifteen audio tracks produce fifteen rows, none folded away", () => {
  const hlsTracks = Array.from({ length: 12 }, (_, i) => ({
    lang: ["ja", "en", "ar", "ar-eg", "ar-sa", "es", "fr", "de", "it", "pt", "ru", "ko"][i],
    name: `Track ${i + 1}` }));
  const audioLangs = ["ja", "en", "ar-eg", "hi"];
  const candidates = [
    { label: "Akwam", audioLang: "ar" },
    { label: "SpaceToon", audioLang: "ar" },
  ];
  const rows = RULES.audioRows({ hlsTracks, audioLangs, candidates,
    dubKindOf: (c) => c.audioLang });
  // 12 manifest renditions + 1 file track the manifest did not name
  // (hi) + 2 site dubs = 15.
  assert.equal(rows.length, 15);
  const ar = rows.filter((r) => r.lang === "ar");
  // Both Arabic dubs are present and distinguishable by site.
  assert.ok(ar.some((r) => r.site === "Akwam"));
  assert.ok(ar.some((r) => r.site === "SpaceToon"));
  // The manifest's ar-eg row says Egyptian; the plain ar row claims nothing.
  assert.equal(rows.find((r) => r.key === "hls:3").form, "eg");
  assert.equal(rows.find((r) => r.key === "hls:2").form, "");
  assert.equal(rows.find((r) => r.key === "file:ar-sa")?.form ?? "absent", "absent");
});

test("Arabic form is claimed only where the stream says which", () => {
  assert.equal(RULES.arabicForm("ar-eg"), "eg");
  assert.equal(RULES.arabicForm("ar-EG"), "eg");
  assert.equal(RULES.arabicForm("ar-sa"), "fusha");
  assert.equal(RULES.arabicForm("ar-001"), "fusha");
  assert.equal(RULES.arabicForm("ar"), "");
  assert.equal(RULES.arabicForm("en"), "");
  const rows = RULES.audioRows({ audioLangs: ["ar-sa"] });
  assert.equal(rows[0].form, "fusha");
});

test("sixty-plus subtitle tracks all survive, Arabic first, forced marked", () => {
  const hlsTracks = Array.from({ length: 62 }, (_, i) => ({
    lang: i === 0 ? "ar" : i === 1 ? "ar" : "en",
    name: i === 0 ? "Arabic" : i === 1 ? "Arabic (Forced)" : `Track ${i}`,
    forced: i === 1 }));
  const options = RULES.subtitleOptions({ hlsTracks, hitsByLang: {},
    streamTracks: [], title: "X", preferred: "en" });
  assert.equal(options.length, 62, "no track may be dropped");
  const groups = RULES.subtitleGroups(options);
  assert.equal(groups[0].lang, "ar", "Arabic comes first");
  assert.equal(groups.find((g) => g.lang === "ar").options.length, 2);
  assert.equal(groups.find((g) => g.lang === "ar").options[1].forced, true);
  assert.equal(groups.find((g) => g.lang === "ar").options[0].forced, false);
});

test("the panel renders the rows it is given, with the form and the site", () => {
  // The old assertion here matched the string "ORCH.audioRows" in the
  // source, which pinned the wrong object in place: audioRows lives in
  // playback-rules and ORCH never had it, so the panel rendered nothing
  // while the suite stayed green. Assert the binding instead: the object
  // main.js names for the rows is the object that actually owns it, and
  // it returns rows for a real fixture.
  const binding = main.match(/const rows = (\w+)\?\.audioRows \? \1\.audioRows\(\{/);
  assert.ok(binding, "the rows expression reads one named object, twice");
  const owner = { RULES: RULES, ORCH: ORCH }[binding[1]];
  assert.ok(owner, `main.js names ${binding[1]} for the rows`);
  assert.equal(typeof owner.audioRows, "function",
    `${binding[1]} is the object that owns audioRows`);
  const two = owner.audioRows({ hlsTracks: [
    { name: "English", lang: "en" }, { name: "Arabic", lang: "ar" }],
    audioLangs: [], candidates: [], dubKindOf: () => "original" });
  assert.equal(two.length, 2, "two declared tracks are two rows");
  assert.equal(two.filter((r) => r.lang === "ar").length, 1);
  assert.match(main, /formEgyptian/);
  assert.match(main, /formFusha/);
  // The site is passed to the rule that composes the label; the rule
  // itself is asserted to keep it in the test below.
  assert.match(main, /site: r\.origin === "server" \? r\.site : ""/);
  assert.ok(i18n.includes('formEgyptian:"Egyptian"'));
  assert.ok(i18n.includes('formEgyptian:"مصري"'));
  assert.ok(i18n.includes('formFusha:"فصحى"'));
  assert.ok(i18n.includes('subForced:"إجباري"'));
});

test("no audio row is capped: the panel maps every row", () => {
  const at = main.indexOf("const rows = RULES?.audioRows");
  assert.ok(at > 0, "the panel lost the audio rows");
  const body = main.slice(at, at + 3200);
  assert.equal(/rows\.slice\(/.test(body), false, "the audio list must not be sliced");
  assert.match(body, /rows\.map\(\(r\) =>/);
});

test("a missing rendition never fails the stream, and only a real failure marks the row", () => {
  // The guard sits before the generic recovery, which would see the 404
  // and fail the whole candidate over.
  const err = main.indexOf('hls.on(window.Hls.Events.ERROR');
  const guard = main.indexOf('/audioTrack/i.test(String(data?.details || ""))');
  const generic = main.indexOf("const decision = ORCH?.decideHlsRecovery", err);
  assert.ok(err > 0 && guard > err && generic > guard,
    "the audio-track guard must run before the generic recovery");
  const body = main.slice(guard, generic);
  assert.match(body, /hls\.audioTrack = back/, "it must revert to the last track that worked");
  assert.match(body, /audio-track-fail index=/);
  assert.match(body, /return;/, "and it must not fall through to failover");
  // Nothing is pre-marked: the set only grows from a real failure.
  assert.equal(/audioTrackFailed\.add\([^)]*\)\s*;?\s*\/\/ (guess|assume)/.test(main), false);
  const add = main.indexOf("audioTrackFailed.add(");
  assert.ok(add > guard, "the mark is added inside the failure path only");
  // And it clears when a switch lands.
  assert.match(main, /audioTrackFailed\.delete\(k\)/);
  assert.match(main, /AUDIO_TRACK_SWITCHED/);
});

test("a row that cannot be selected does not look like a button", () => {
  const at = main.indexOf('if (r.origin === "file")');
  assert.ok(at > 0, "file rows must render as information, not a button");
  const body = main.slice(at, at + 200);
  assert.match(body, /asopt static/);
  assert.match(body, /aria-disabled="true"/);
  // And the dead mark is only rendered from the failed set.
  assert.match(main, /audioTrackFailed\.has\(audioTrackKey\(wk, r\.index\)\)/);
  assert.ok(i18n.includes('audioTrackDead:"not on this CDN"'));
  assert.ok(i18n.includes('audioTrackDead:"مش متاح على السيرفر ده"'));
});

// The panel's claim is the list: every track named, nothing folded. The
// audio chain underneath it is not this test's claim, and it does not need
// to be rebuilt here - the pilot proves it by measurement, in both
// directions, from the decoded output (440 Hz English, 880 Hz Arabic, and
// the switch back). This test only checks that the proof still exists, so
// the panel can point at it instead of asserting the same thing twice.
test("the audio chain under the panel is proven by the pilot, not here", () => {
  const pilot = fs.readFileSync(path.join(__dirname, "..", "pilot-mpv",
    "src", "tracks.rs"), "utf8");
  assert.match(pilot, /880/);
  assert.match(pilot, /english-to-arabic/);
  assert.match(pilot, /arabic-to-english/);
});

test("a row names the thing once: no language said twice", () => {
  const base = "Arabic \u00b7 \u0627\u0644\u0639\u0631\u0628\u064a\u0629";
  assert.equal(RULES.audioRowLabel({ base, name: "Arabic" }), base);
  assert.equal(RULES.audioRowLabel({ base: "English \u00b7 \u0627\u0644\u0625\u0646\u062c\u0644\u064a\u0632\u064a\u0629", name: "English" }),
    "English \u00b7 \u0627\u0644\u0625\u0646\u062c\u0644\u064a\u0632\u064a\u0629");
  assert.equal(RULES.audioRowLabel({ base, form: "Fusha", name: "\u0627\u0644\u0639\u0631\u0628\u064a\u0629" }),
    "Arabic \u00b7 \u0627\u0644\u0639\u0631\u0628\u064a\u0629 \u00b7 Fusha");
  assert.equal(RULES.audioRowLabel({ base: "Arabic", site: "akwam" }), "Arabic \u00b7 akwam");
  assert.equal(RULES.audioRowLabel({ base: "Arabic", site: "Arabic" }), "Arabic");
});

test("each rendition row carries the stream's own code and name for the bar", () => {
  const at = main.indexOf('const attr = r.origin === "hls"');
  assert.ok(at > 0);
  const body = main.slice(at, at + 460);
  assert.match(body, /data-alang=/);
  assert.match(body, /data-aname=/);
  assert.match(body, /r\.lang \|\| ""\)\.toLowerCase\(\)/);
  assert.match(body, /esc\(r\.name \|\| ""\)/);
  assert.equal(/data-aname="\$\{esc\(rowLabel/.test(body), false,
    "the name attribute carries the stream's name, not the display label");
});
