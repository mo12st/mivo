// A length read from a partial byte range may only downgrade a
// candidate, never condemn it (v1.8.67).
//
// His log: prep-duration measured=1430s via=bytes=0-2097151 for a
// ~47-minute episode, then probe-reject provider=TopCinema
// category=wrong-work attempt-spent=0 four times in one session. 1430s
// is 23.8 minutes - almost exactly half, which is what a two-part
// release looks like - and the stamp then poisoned that provider for the
// rest of the session. A partial header can be short for reasons that
// have nothing to do with the work.
const test = require("node:test");
const assert = require("node:assert");
const ORCH = require("../src/orchestrator.js");

const identity = { expectedMin: 47, episode: true, season: 1, episode: 7 };

test("a partial-range length that disagrees downgrades, never condemns", () => {
  const v = ORCH.probeVerdict(
    { duration: 1430, durationPartial: true, bytes: 2097152 },
    { url: "https://example.test/ep.mp4", hls: false }, identity);
  assert.equal(v.state, "inconclusive");
  assert.equal(v.category, "duration-partial");
  assert.notEqual(v.state, "invalid");
  // the numbers are still reported: the rule must not silence the signal
  assert.equal(v.duration, 1430);
});

test("a full length that disagrees still condemns", () => {
  // the 494-second trailer for a 103-minute film is still rejected
  const v = ORCH.probeVerdict(
    { duration: 494, bytes: 9000000 },
    { url: "https://example.test/film.mp4", hls: false },
    { expectedMin: 103 });
  assert.equal(v.state, "invalid");
  assert.equal(v.category, "wrong-work");
});

test("a partial length that agrees stays a normal verdict", () => {
  const v = ORCH.probeVerdict(
    { duration: 2820, durationPartial: true, bytes: 2097152 },
    { url: "https://example.test/ep.mp4", hls: false }, identity);
  assert.notEqual(v.state, "invalid");
  assert.notEqual(v.category, "duration-partial");
});

test("the header itself is reportable, so the mechanism can be named", () => {
  const b = Buffer.alloc(64);
  b.writeUInt32BE(16, 0); b.write("ftyp", 4, "latin1");
  b.writeUInt32BE(48, 16); b.write("moov", 20, "latin1");
  b.writeUInt32BE(40, 24); b.write("mvhd", 28, "latin1");
  b.writeUInt8(0, 32); b.writeUInt32BE(1000, 44); b.writeUInt32BE(1430000, 48);
  const info = ORCH.mp4MvhdInfo(new Uint8Array(b));
  assert.equal(Math.round(1430000 / info.timescale), 1430);
  assert.equal(info.duration, 1430000);
  assert.ok(info.at > 0, "the mvhd offset must be reported");
  assert.ok(info.boxes.includes("moov"), "the box order must be reported");
});

test("a partial reading that says the stream is far too long still rejects", () => {
  // #57's rule and this one have to hold together: a partial header that
  // already declares a much longer stream is still the wrong work.
  const v = ORCH.probeVerdict(
    { duration: 7200, durationPartial: true, bytes: 2097152 },
    { url: "https://example.test/film.mp4", hls: false },
    { expectedMin: 103 });
  assert.equal(v.state, "invalid");
  assert.equal(v.category, "wrong-work");
  assert.equal(v.durationDetail.side, "long");
});

test("the downgrade carries the numbers the log line needs", () => {
  const v = ORCH.probeVerdict(
    { duration: 1430, durationPartial: true, bytes: 2097152 },
    { url: "https://example.test/ep.mp4", hls: false }, identity);
  assert.equal(v.durationDetail.side, "short");
  assert.equal(v.durationDetail.actualSec, 1430);
  assert.equal(v.durationDetail.expectedSec, 47 * 60);
});
