const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");

const cand = (n, extra = {}) => ({
  url: `https://cdn${n}.example/v.m3u8`,
  rawUrl: `https://cdn${n}.example/v.m3u8`,
  source: `p${n}`, hls: true, ...extra });

test("validation plan starts after the playing candidate and stops at four", () => {
  const list = Array.from({ length: 9 }, (_, i) => cand(i));
  const plan = ORCH.validationPlan(list, { playingIndex: 0,
    idOf: (c) => c.source });
  assert.deepEqual(plan.map((x) => x.index), [1, 2, 3, 4]);
  assert.ok(!plan.some((x) => x.index === 0),
    "the playing candidate is never probed");
});

test("validation plan skips prepared, failed, expired and dash candidates", () => {
  const list = [cand(0),
    cand(1, { validationState: "prepared" }),
    cand(2, { failureCategory: "http-error" }),
    cand(3, { expiresAt: 1000 }),
    cand(4, { url: "https://cdn4.example/v.mpd", rawUrl: "https://cdn4.example/v.mpd" }),
    cand(5), cand(6)];
  const plan = ORCH.validationPlan(list, { playingIndex: 0, now: 2000,
    idOf: (c) => c.source });
  assert.deepEqual(plan.map((x) => x.index), [5, 6]);
});

test("a verdict reorders only the untried tail, never the live stream", () => {
  const list = [cand(0), cand(1), cand(2),
    cand(3, { validationState: "prepared" }),
    cand(4, { failureCategory: "http-error" })];
  const out = ORCH.reorderUntriedTail(list, {
    currentIndex: 0, triedIndices: new Set([0]) });
  assert.equal(out[0], list[0], "playing candidate keeps its slot");
  assert.equal(out[1], list[3], "validated candidate is first tiebreak");
  assert.equal(out[4], list[4], "failed candidate sinks in the tail");
  const tried = ORCH.reorderUntriedTail(list, {
    currentIndex: 2, triedIndices: new Set([0, 1, 2]) });
  assert.deepEqual(tried.slice(0, 3), list.slice(0, 3),
    "tried prefix is untouched");
});

test("HLS verdict needs manifest plus first segment, not manifest alone", () => {
  const c = cand(1);
  const manifestOnly = ORCH.probeVerdict({
    category: "segment-unavailable", segmentOk: false,
    variants: [{ height: 1080 }], duration: 5400,
    status: 403, mime: "text/html", firstBytes: "html" }, c, {});
  assert.equal(manifestOnly.state, "segment-failed",
    "a refused first segment is a measured failure, not inconclusive");
  assert.equal(manifestOnly.status, 403);
  assert.equal(manifestOnly.mime, "text/html");
  assert.equal(manifestOnly.firstBytes, "html");
  assert.equal(manifestOnly.segmentOk, false);

  const proven = ORCH.probeVerdict({
    category: "ok", segmentOk: true, variants: [{ height: 1080 }],
    duration: 5400, status: 206, mime: "video/mp2t",
    firstBytes: "media" }, c, {});
  assert.equal(proven.state, "validated");
  assert.equal(proven.segmentOk, true);
  assert.equal(proven.firstBytes, "media");
});

test("play starts candidate 0 before the background validator runs", () => {
  const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8")
    .replace(/\r\n/g, "\n");
  const open = main.indexOf("Promise.resolve(openPlayer(playCtx.item");
  const validator = main.indexOf("void validateBehindPlay(playCtx);");
  assert.ok(open > 0 && validator > open,
    "validator is started behind the live attempt, not in front of it");
  assert.ok(main.includes("async function validateBehindPlay(ctx)"));
  assert.ok(main.includes("maxProbes: 4 - (ctx.validatorProbes || 0)"));
  assert.ok(main.includes("first-bytes=") && main.includes("segment="),
    "probe-verdict carries host/status/mime/first-bytes/segment");
  assert.ok(!main.includes("probe-inconclusive-try"),
    "the serial probe gate no longer delays the start");
});

test("segment-failed sinks below unprobed and is not re-probed", () => {
  const list = [cand(0),
    cand(1, { validationState: "segment-failed" }),
    cand(2),
    cand(3, { validationState: "prepared" })];
  const out = ORCH.reorderUntriedTail(list, {
    currentIndex: 0, triedIndices: new Set([0]) });
  assert.deepEqual(out.map((c) => c.source), ["p0", "p3", "p2", "p1"],
    "prepared first, unprobed next, segment-failed last fallback");
  const plan = ORCH.validationPlan(list, { playingIndex: 0,
    idOf: (c) => c.source });
  assert.deepEqual(plan.map((x) => x.index), [2],
    "segment-failed and prepared are not probed again");
});
