// A UI QA pass drove the shipped panel against a real HLS manifest and
// found four things. Each one is pinned here, and the panel cases are
// driven from the fixtures in tests/media, not from a hand-made array.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const RULES = require(path.join(root, "src", "playback-rules.js"));
const CARD = require(path.join(root, "src", "fail-card.js"));
const main = fs.readFileSync(path.join(root, "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");

// The manifest's own EXT-X-MEDIA lines, which is what the app's probe
// hands the panel: NAME and LANGUAGE exactly as the stream declares them.
const fixtureTracks = (dir) => {
  const m3u8 = fs.readFileSync(path.join(root, "tests", "media", dir,
    "master.m3u8"), "utf8");
  const out = [];
  for (const line of m3u8.split("\n")) {
    if (!line.startsWith("#EXT-X-MEDIA") || !/TYPE=AUDIO/.test(line)) continue;
    const name = (line.match(/NAME="([^"]*)"/) || [])[1] || "";
    const lang = (line.match(/LANGUAGE="([^"]*)"/) || [])[1] || "";
    out.push({ name, lang: lang.slice(0, 2) });
  }
  return out;
};

const langName = (c) => {
  const LANGS = [["en", "English", "English"], ["ar", "Arabic", "العربية"]];
  const l = LANGS.find((x) => x[0] === c);
  return l ? RULES.langLabel(l[1], l[2], false) : c;
};
const label = (r) => RULES.audioRowLabel({
  base: langName(r.lang), form: r.form === "eg" ? "Egyptian"
    : r.form === "fusha" ? "Fusha" : "",
  name: r.origin === "hls" ? r.name : "",
  site: r.origin === "server" ? r.site : "",
});

test("one check, and the header names the playing track (hls-ar fixture)", () => {
  const tracks = fixtureTracks("hls-ar");
  assert.equal(tracks.length, 2, "the fixture declares two audio renditions");
  const rows = RULES.audioRows({ hlsTracks: tracks, audioLangs: [],
    candidates: [], dubKindOf: () => "original" });
  const html = rows.map((r) => {
    const on = r.origin === "hls" ? r.index === 1 : false;
    return `<button class="asopt ${on ? "on" : ""}">${label(r)}</button>`;
  }).join("");
  assert.equal((html.match(/class="asopt on"/g) || []).length, 1,
    "exactly one row carries the current mark");
  // The section header follows the playing rendition, not the server dub.
  assert.match(main, /const tr = hlsMulti && typeof hls\?\.audioTrack === "number"/);
  assert.match(main, /acur\.textContent = tr/);
});

test("the server Original row cannot appear beside HLS track rows", () => {
  // The duplicate was the block that appends data-dub="original".
  const at = main.indexOf('data-dub="original"');
  assert.ok(at > 0);
  const before = main.slice(Math.max(0, at - 700), at);
  assert.match(before, /\+ \(!hlsMulti && \(cur === "original" \|\| found\.has\("original"\)\)/,
    "the Original row is gated on !hlsMulti");
});

test("a language says its name once, and a machine id never reaches a row", () => {
  assert.equal(RULES.langLabel("English", "English", false), "English");
  assert.equal(RULES.langLabel("Arabic", "العربية", false), "Arabic · العربية");
  assert.equal(RULES.langLabel("Arabic", "العربية", true), "العربية");
  // A manifest whose only rendition is named audio_1.
  assert.equal(RULES.audioRowLabel({ base: "English", name: "audio_1" }), "English");
  assert.equal(RULES.looksMachineName("audio_1"), true);
  assert.equal(RULES.looksMachineName("English (US)"), false);
  assert.equal(RULES.looksMachineName("العربية"), false);
});

test("a failed switch keeps the old rendition and the user's place", () => {
  const plan = RULES.audioRestorePlan({ pos: 412.5, play: true, at: 1000 }, 2000);
  assert.deepEqual(plan, { pos: 412.5, play: true });
  // A stale tap does not resurrect an old position.
  assert.equal(RULES.audioRestorePlan({ pos: 10, play: true, at: 1000 }, 99999), null);
  // The handler restores position and playback, not just the track.
  assert.match(main, /video\.currentTime = restore\.pos/);
  assert.match(main, /if \(restore\.play\) \{ try \{ video\.play\(\)/);
  assert.match(main, /audioSwitchRestore = \{\s*\n\s*pos:/);
});

test("a wall, an empty hunt and a dead hunt say three different things", () => {
  assert.equal(CARD.huntReasonKey({ wall: 12, empty: 0, dead: 0 }), "failReasonBlocked");
  assert.equal(CARD.huntReasonKey({ wall: 0, empty: 8, dead: 0 }), "failReasonNothingFound");
  assert.equal(CARD.huntReasonKey({ wall: 0, empty: 0, dead: 5 }), null,
    "a dead candidate is neither of the two, so the card stays generic");
  assert.equal(CARD.huntReasonKey({ media: 1, wall: 9, empty: 0 }), null);
  assert.ok(CARD.KEYS.includes("failReasonBlocked"));
  assert.ok(CARD.KEYS.includes("failReasonNothingFound"));
  // The card is fed the hunt's counts, and the sheet counts walls as walls.
  // The counts reach the card through diag / this work's source run.
  // A bare `run?.filmStates` here threw ReferenceError and the failure
  // card never painted (seq213-214); fail-card.test.js runs the function.
  assert.match(main, /card\.huntReasonKey\?\.\(filmStates\)/);
  assert.doesNotMatch(main, /huntReasonKey\?\.\(run\?\.filmStates\)/);
  assert.match(main, /countState\("no-results"\), countState\("blocked"\)\)/);
});
