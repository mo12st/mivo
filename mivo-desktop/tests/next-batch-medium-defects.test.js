// Next batch after v1.8.104 — the three medium defects the
// self-audit left open, pinned behaviorally:
//  1. candidate-cache race: a hunt tail republishing its local
//     list resurrected judged-invalid candidates, dropped dub
//     finds, wiped the cache with empty/partial lists, and let an
//     older hunt overwrite a newer hunt's entry.
//  2. timers outside cleanup: the loading-note timer was never
//     cleared (cleanup named a dead variable), and the subtitle
//     probe / dub auto-pass / HLS recovery timers were
//     fire-and-forget into the next title's player.
//  3. duplicate subtitles: an HLS DEFAULT=YES rendition auto-showed
//     and loading an external track never deselected it, so both
//     cue sets rendered stacked; picking the HLS track disabled
//     everything after selecting it, switching the pick back off.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const R = require("../src/playback-rules.js");

const cand = (url, extra = {}) => ({ url, audioLang: "original", ...extra });

// ---- 1. candidate-cache merge publish ----

test("a failure verdict on the cached copy survives a tail republish", () => {
  const bad = "https://cdn.example.com/movie/index.m3u8";
  const cached = [cand(bad, { failureCategory: "wrong-work",
    validationState: "failed" })];
  // The hunt's own copy was never stamped; it republishes clean.
  const merged = O.mergeCandidatePublish(cached, [cand(bad)]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].failureCategory, "wrong-work");
  assert.equal(merged[0].validationState, "failed");
});

test("a dub find merged meanwhile survives the original hunt's tail", () => {
  const cached = [cand("https://a.example.com/v.m3u8"),
    cand("https://b.example.com/dub.m3u8", { audioLang: "ar" })];
  const merged = O.mergeCandidatePublish(cached,
    [cand("https://a.example.com/v.m3u8"),
     cand("https://c.example.com/v2.m3u8")]);
  assert.deepEqual(merged.map((c) => c.url), [
    "https://a.example.com/v.m3u8",
    "https://c.example.com/v2.m3u8",
    "https://b.example.com/dub.m3u8",
  ]);
});

test("an empty publish never wipes a usable cache", () => {
  const cached = [cand("https://a.example.com/v.m3u8")];
  assert.deepEqual(O.mergeCandidatePublish(cached, []), cached);
  assert.deepEqual(O.mergeCandidatePublish(cached, null), cached);
});

test("a superseded run adds new streams but never overwrites fresher copies", () => {
  const fresh = cand("https://a.example.com/v.m3u8?token=new",
    { quality: 1080 });
  const staleCopy = cand("https://a.example.com/v.m3u8?token=old",
    { quality: 480 });
  const merged = O.mergeCandidatePublish([fresh],
    [staleCopy, cand("https://d.example.com/new.m3u8")],
    { superseded: true });
  assert.equal(merged[0].url, fresh.url);
  assert.equal(merged[0].quality, 1080);
  assert.equal(merged.length, 2);
});

test("the current run's fresher copy wins, prepared validation is kept", () => {
  const cached = [cand("https://a.example.com/v.m3u8?token=old",
    { validationState: "prepared" })];
  const merged = O.mergeCandidatePublish(cached,
    [cand("https://a.example.com/v.m3u8?token=new",
      { validationState: "discovered" })]);
  assert.equal(merged.length, 1);
  assert.match(merged[0].url, /token=new/);
  assert.equal(merged[0].validationState, "prepared");
});

// ---- 2. timer bag dispose contract ----

function fakeTimers() {
  let next = 1;
  const pending = new Map();
  return {
    setTimer: (fn, ms) => { const id = next++; pending.set(id, { fn, ms }); return id; },
    clearTimer: (id) => pending.delete(id),
    fireAll: () => {
      const due = [...pending.values()];
      pending.clear();
      for (const { fn } of due) fn();
    },
    get size() { return pending.size; },
  };
}

test("dispose cancels every armed timer; nothing fires after close", () => {
  const fake = fakeTimers();
  const bag = O.createTimerBag(fake);
  const fired = [];
  bag.after(8000, () => fired.push("note"));
  bag.after(6000, () => fired.push("probe"));
  bag.after(2500, () => fired.push("dub"));
  assert.equal(bag.size, 3);
  bag.dispose();
  assert.equal(fake.size, 0);
  fake.fireAll();
  assert.deepEqual(fired, []);
});

test("scheduling after dispose is a no-op, fired timers leave the bag", () => {
  const fake = fakeTimers();
  const bag = O.createTimerBag(fake);
  let n = 0;
  bag.after(100, () => n++);
  fake.fireAll();
  assert.equal(n, 1);
  assert.equal(bag.size, 0);
  bag.dispose();
  assert.equal(bag.after(100, () => n++), null);
  assert.equal(fake.size, 0);
  fake.fireAll();
  assert.equal(n, 1);
});

// ---- 3. exactly one subtitle track showing ----

function fakeEnv() {
  const log = [];
  const mkTrack = (name) => {
    let mode = "disabled";
    return { name, get mode() { return mode; },
      set mode(v) { mode = v; log.push(`${name}:${v}`); } };
  };
  const hlsTrack = mkTrack("hls");
  const external = mkTrack("external");
  let subtitleTrack = 0; // manifest default auto-selected
  hlsTrack.mode = "showing";
  log.length = 0;
  const hls = {
    get subtitleTrack() { return subtitleTrack; },
    set subtitleTrack(v) {
      subtitleTrack = v;
      log.push(`hlsTrack=${v}`);
      // Engine behavior: selecting a rendition shows its track,
      // deselecting disables it.
      hlsTrack.mode = v >= 0 ? "showing" : "disabled";
    },
  };
  return { log, hls, hlsTrack, external,
    textTracks: [hlsTrack, external] };
}
const showing = (env) =>
  env.textTracks.filter((t) => t.mode === "showing").map((t) => t.name);

test("loading an external track deselects the HLS rendition first", () => {
  const env = fakeEnv();
  R.applySubtitleSelection(env, { kind: "external", track: env.external });
  assert.deepEqual(showing(env), ["external"]);
  assert.equal(env.hls.subtitleTrack, -1);
  assert.ok(env.log.indexOf("hlsTrack=-1")
    < env.log.indexOf("external:showing"));
});

test("picking an HLS track disables others before selecting, pick stays on", () => {
  const env = fakeEnv();
  env.external.mode = "showing";
  env.log.length = 0;
  R.applySubtitleSelection(env, { kind: "hls", index: 0 });
  assert.deepEqual(showing(env), ["hls"]);
  assert.equal(env.hls.subtitleTrack, 0);
  assert.ok(env.log.indexOf("external:disabled")
    < env.log.indexOf("hlsTrack=0"));
});

test("off deselects the rendition and disables every track", () => {
  const env = fakeEnv();
  env.external.mode = "showing";
  R.applySubtitleSelection(env, { kind: "off" });
  assert.deepEqual(showing(env), []);
  assert.equal(env.hls.subtitleTrack, -1);
});

// ---- wiring: the fixes are on the real paths, not just exported ----

const main = fs.readFileSync(
  path.join(__dirname, "..", "src", "main.js"), "utf8");

test("hunt publishes go through the merge choke-point", () => {
  assert.match(main, /publishRunCandidates\(run, rankedNow\(\),\s*\n?\s*\{ persist: true, at: candidateCache\.get\(run\.key\)\?\.at \}\)/);
  assert.doesNotMatch(main,
    /candidateCache\.set\(run\.key, \{ candidates: (late|ranked),/);
  assert.match(main, /candidateCacheGen\+\+/);
});

test("player cleanup drains the timer bag and clears the note timer", () => {
  assert.match(main, /clearTimeout\(noteTimer\);\s*\n\s*playerTimers\?\.dispose\(\);/);
  assert.doesNotMatch(main, /loadTimer/);
  assert.match(main, /after\(6000, startProbe\)/);
});

test("manifest default subtitles are deselected at attach", () => {
  const attach = main.indexOf("hls.attachMedia(video);");
  const deselect = main.indexOf("hls.subtitleTrack = -1;", attach);
  assert.ok(attach >= 0 && deselect > attach
    && deselect - attach < 800);
});
