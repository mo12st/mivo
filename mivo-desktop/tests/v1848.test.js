// v1.8.48: a direct MP4 starts ahead of HLS, because it can render from
// a partial buffer.
//
// Evidence (Akwam, Up 2009, read in the cloud browser on 2026-12-18):
// their watch page HTML already carries three direct MP4 URLs on a
// third-party host, the first request is a Range request (206,
// Accept-Ranges: bytes) and the moov atom sits at byte 28 - faststart.
// The browser renders from the first few hundred KB. Our HLS path
// cannot: hls.js appends complete fragments only, and a 1080p 10s
// segment is 5.07MB. So when both kinds are equally good, the MP4 goes
// first - but only when the measured line can carry its quality, since
// one 1.8GB file cannot climb down the way an HLS ladder can.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const R = require("../src/ranking.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");

const make = (bw) => R.createRanking({
  visible: (l) => l,
  isNonTransientFailure: () => false,
  qScore: (c) => c.q || 0,
  qNum: (c) => c.qualityNum || 0,
  bwBps: () => bw,
  serverScore: () => 0,
  dubMatch: () => false,
  formatPenalty: () => 0,
  interleaveByHost: null,
  hostOf: (c) => c.host || "",
});
const ids = (l) => l.map((c) => c.id);

// ---------- the quality the line can carry ----------
test("the sustainable quality follows the measured line", () => {
  assert.equal(R.sustainableQuality(0), 0);        // unmeasured: no guess
  assert.equal(R.sustainableQuality(1e6), 360);
  assert.equal(R.sustainableQuality(1.5e6), 480);
  assert.equal(R.sustainableQuality(3e6), 720);
  assert.equal(R.sustainableQuality(8e6), 1080);
});

test("the bonus only applies to an MP4 the line can carry", () => {
  const mp4 = (q) => ({ url: "https://cdn/x.mp4", qualityNum: q });
  assert.equal(R.firstFrameBonus(mp4(720), 3e6), 40);
  assert.equal(R.firstFrameBonus(mp4(1080), 3e6), 0);  // too big: HLS wins
  assert.equal(R.firstFrameBonus(mp4(720), 0), 0);     // nothing measured
  assert.equal(R.firstFrameBonus({ url: "https://cdn/x.m3u8" }, 3e6), 0);
  assert.equal(R.firstFrameBonus({ url: "https://cdn/x.mp4?v=1", qualityNum: 480 }, 1.5e6), 40);
});

// ---------- the order ----------
test("an MP4 the line can carry outranks an HLS of the same quality", () => {
  const list = [
    { id: "hls", q: 720, qualityNum: 720, url: "https://a/x.m3u8" },
    { id: "mp4", q: 720, qualityNum: 720, url: "https://b/y.mp4" },
  ];
  assert.deepEqual(ids(make(3e6).rankCandidates(list, "", null, "")), ["mp4", "hls"]);
});

test("an MP4 too big for the line does not outrank HLS", () => {
  const list = [
    { id: "hls", q: 1080, qualityNum: 1080, url: "https://a/x.m3u8" },
    { id: "mp4", q: 1080, qualityNum: 1080, url: "https://b/y.mp4" },
  ];
  // 3 Mbps cannot carry a 1080p file: the HLS ladder can start low.
  assert.deepEqual(ids(make(3e6).rankCandidates(list, "", null, "")), ["hls", "mp4"]);
});

test("with nothing measured, quality still decides", () => {
  const list = [
    { id: "mp4", q: 480, qualityNum: 480, url: "https://b/y.mp4" },
    { id: "hls", q: 1080, qualityNum: 1080, url: "https://a/x.m3u8" },
  ];
  assert.deepEqual(ids(make(0).rankCandidates(list, "", null, "")), ["hls", "mp4"]);
});

test("quality is not buried: a much better HLS still wins", () => {
  const list = [
    { id: "mp4", q: 480, qualityNum: 480, url: "https://b/y.mp4" },
    { id: "hls", q: 1080, qualityNum: 1080, url: "https://a/x.m3u8" },
  ];
  assert.deepEqual(ids(make(8e6).rankCandidates(list, "", null, "")), ["hls", "mp4"]);
});

// ---------- the fallback stays warm ----------
test("the HLS fallback warms at 3s of buffer while an MP4 plays", () => {
  assert.match(main, /const cushion = mp4Playing && nextHls \? 3 : 12;/);
  assert.match(main, /const mp4Playing = \/\\\.mp4\/i\.test\(cur\?\.rawUrl \|\| cur\?\.url \|\| ""\);/);
  assert.match(main, /const nextHls = !!nextC && \(nextC\.hls/);
});

test("the ranking is fed the measured bandwidth and the quality number", () => {
  assert.match(main, /bwBps: \(\) => rememberedBandwidth\(\),/);
  assert.match(main, /qNum: \(c\) => qNum\(c\),/);
});
