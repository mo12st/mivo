// Next-version play fixes from his device log (anilist:191656):
// Miruro-only attempts burning expired siblings, 1080 pin opening
// on a 276kbps line, film embed servers racing an anime hunt.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8").replace(/\r\n/g, "\n");

test("expired-url: player failure stamps host family, stamped skips", () => {
  assert.ok(main.includes(
    'if (category === "expired-url") markCandidateFailed(dead, category);'));
  assert.ok(main.includes(
    'stamped.failureCategory === "expired-url"'));
  // Provider itself is not rejected: re-signed copy may play.
  assert.equal(O.isNonTransientFailure("expired-url"), false);
});

test("expired identity returns re-signed; other verdicts stay known", () => {
  const dead = { url: "https://cdn.example.com/a.m3u8?token=old",
    rawUrl: "https://cdn.example.com/a.m3u8?token=old",
    failureCategory: "expired-url" };
  const resigned = { url: "https://cdn.example.com/a.m3u8?token=new",
    rawUrl: "https://cdn.example.com/a.m3u8?token=new" };
  // known-set rule mirrored from playCandidate fresh hunt
  const known = new Set([dead].flatMap((c) =>
    [c.url, c.failureCategory === "expired-url" ? null
      : O.sourceIdentity(c)].filter(Boolean)));
  assert.deepEqual(O.freshHuntNew([resigned], known), [resigned]);
  assert.deepEqual(O.freshHuntNew([dead], known), []); // exact dead URL
  assert.ok(main.includes(
    'c.failureCategory === "expired-url" ? null'));
});

test("pinned 1080 is ceiling: start where 500kbps seed pays", () => {
  const levels = [
    { height: 360, bitrate: 400000 },
    { height: 720, bitrate: 1500000 },
    { height: 1080, bitrate: 4000000 }];
  const plan = O.pinnedStartLevel(levels, 1080, 500000);
  assert.equal(plan.pinned, 2);
  assert.equal(plan.start, 0); // never the 1080 rung on this seed
  // Wiring: no no-measurement exception forcing the pin open.
  assert.ok(main.includes("hls.startLevel = plan.start;"));
  assert.ok(!main.includes("knownBw > 0 ? plan.start : best"));
  assert.ok(main.includes("hls.autoLevelCapping = best"));
});

test("anime episode defers film embed lane, movie/TV unchanged", () => {
  assert.ok(main.includes("const animeEp = animeTitle && !!episode;"));
  assert.ok(main.includes(
    "await laneGate(i, animeEp ? 1 : 4, animeEp ? 6000 : 1800)"));
  // Lane math: head races, second server waits the full tail.
  const t0 = 100000;
  assert.equal(O.huntLaneTargetMs(
    { index: 0, fastLane: 1, tailAfterMs: 6000, startedAt: t0 }), t0);
  assert.ok(O.huntLaneTargetMs(
    { index: 1, fastLane: 1, tailAfterMs: 6000, startedAt: t0 }) >= t0 + 6000);
  assert.equal(O.huntLaneTargetMs(
    { index: 3, fastLane: 4, tailAfterMs: 1800, startedAt: t0 }), t0);
});
