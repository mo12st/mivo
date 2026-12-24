// v1.8.74 — the corner auditor (requirement 1 and 6, pixel half).
//
// The rules these pin, in his terms:
//   * a mark that stays put while the picture moves is "branded";
//   * "clean" is only ever said after a LONG baseline, never from a
//     short look, because a short look cannot tell a small
//     semi-transparent mark from detailed footage (measured);
//   * a still picture, a failed sample or a tainted canvas is
//     "unknown", and unknown demotes nothing.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const O = require("../src/orchestrator.js");

// One corner of one frame, as luma. `mark` paints a hard-edged block
// that is identical in every frame (a burned logo: edges that do not
// move). The rest is SMOOTH content that shifts between frames - a
// moving picture, not per-pixel noise, because real video is spatially
// correlated and noise would give every cell a spurious "edge".
function corner({ w = 60, h = 42, mark = null, noise = true, seed = 1 } = {}) {
  const luma = new Float32Array(w * h);
  const shift = noise ? (seed % 7) * 3 : 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Soft diagonal gradient: gradient magnitude ~8, well under the
      // edge threshold, and it moves with `shift`.
      luma[y * w + x] = 90 + 40 * Math.sin((x + y + shift) / 12);
    }
  }
  if (mark) {
    for (let y = mark.y; y < mark.y + mark.h; y++)
      for (let x = mark.x; x < mark.x + mark.w; x++)
        luma[y * w + x] = ((x + y) % 2 ? 240 : 20);
  }
  return { w, h, luma };
}
// Four frames of one corner, each with its own noise.
const frames = (opts, times = [0, 1500, 3000, 90000]) =>
  times.map((t, i) => sampleAt(t, opts.motion ?? 0.4,
    { TR: corner({ ...opts, seed: 7 + i * 13 }) }));

const sampleAt = (at, motion, corners) => ({ at, motion, corners });

test("a mark that stays put while the picture moves is branded", () => {
  const out = O.auditBrand(frames({ mark: { x: 6, y: 6, w: 18, h: 18 } }));
  assert.equal(out.verdict, "branded");
  assert.equal(out.corner, "TR");
  assert.ok(out.cluster >= O.BRAND_AUDIT.minCluster, JSON.stringify(out));
});

test("moving picture with no mark is clean, but only over a long baseline", () => {
  const short = O.auditBrand(frames({}, [0, 1500, 3000]));
  assert.equal(short.verdict, "unknown");
  assert.equal(short.reason, "short-baseline-clean");
  const long = O.auditBrand(frames({}, [0, 1500, 3000, 120000]));
  assert.equal(long.verdict, "clean");
});

test("a still picture proves nothing: unknown, never branded and never clean", () => {
  const out = O.auditBrand(frames({
    noise: false, motion: 0, mark: { x: 6, y: 6, w: 18, h: 18 } }));
  assert.equal(out.verdict, "unknown");
  assert.equal(out.reason, "still-picture");
});

test("too few samples is unknown, not clean", () => {
  assert.equal(O.auditBrand(frames({}, [0])).verdict, "unknown");
  assert.equal(O.auditBrand([]).verdict, "unknown");
  assert.equal(O.auditBrand(null).verdict, "unknown");
});

test("a flat dark corner (letterbox) is not a mark", () => {
  const out = O.auditBrand(frames({ noise: false }, [0, 1500, 3000]));
  assert.equal(out.verdict, "unknown");
});

test("letterbox bars are found, and the corners sit inside the picture", () => {
  const rows = new Array(180).fill(4);
  for (let i = 30; i <= 150; i++) rows[i] = 120;
  const band = O.pictureBand(rows);
  assert.deepEqual(band, { top: 30, bot: 150 });
  const boxes = O.cornerBoxes(320, 180, band);
  assert.equal(boxes.TL.y, 30);
  assert.equal(boxes.BL.y + boxes.BL.h - 1, 150);
  assert.ok(boxes.TR.x + boxes.TR.w === 320);
  assert.ok(boxes.TL.h <= 121);
});

test("CORS is asked for only on the local proxy, and retried without it", () => {
  const proxied = O.brandCorsPlan({
    url: "http://mivo-stream.localhost/?u=https%3A%2F%2Fx%2Fy.mp4", auditing: true });
  assert.equal(proxied.cors, true);
  assert.equal(proxied.retryWithoutCorsOnError, true);
  const raw = O.brandCorsPlan({ url: "https://cdn.example/y.mp4", auditing: true });
  assert.equal(raw.cors, false);
  // 8D audio already needs CORS: the auditor must not own that retry.
  const both = O.brandCorsPlan({
    url: "http://mivo-stream.localhost/?u=x", auditing: true, audio8d: true });
  assert.equal(both.cors, true);
  assert.equal(both.retryWithoutCorsOnError, false);
  assert.equal(O.brandCorsPlan({}).cors, false);
});

// ---------- the clean-first budget (his D2 answer) ----------
// 3s target, 10s hard ceiling. Cleanliness may spend the difference and
// nothing more: if a clean attempt would push the first frame past the
// ceiling, he gets the branded one at once instead.

test("a clean lead plays at once, with no budget spent", () => {
  const out = O.planCleanFirst({ ranked: [{ id: "clean" }], brandOf: () => ({ branded: false }) });
  assert.equal(out.action, "play");
  assert.equal(out.why, "lead-is-clean");
});

test("a branded lead with a clean alternative is tried clean inside the budget", () => {
  const out = O.planCleanFirst({
    ranked: [{ id: "branded" }, { id: "clean" }],
    brandOf: (c) => ({ branded: c.id === "branded" }),
    elapsedMs: 900, cleanEstimateMs: 1500, fallbackEstimateMs: 800,
  });
  assert.equal(out.action, "try-clean");
  assert.equal(out.candidate.id, "clean");
  assert.equal(out.fallback.id, "branded");
  assert.equal(out.why, "within-target");
});

test("a clean attempt that would cross the ceiling is not taken", () => {
  const out = O.planCleanFirst({
    ranked: [{ id: "branded" }, { id: "clean" }],
    brandOf: (c) => ({ branded: c.id === "branded" }),
    elapsedMs: 7000, cleanEstimateMs: 4000, fallbackEstimateMs: 900,
  });
  assert.equal(out.action, "play");
  assert.equal(out.why, "clean-would-cross-ceiling");
  assert.equal(out.candidate.id, "branded");
});

test("with no clean alternative the branded stream plays, and says why", () => {
  const out = O.planCleanFirst({
    ranked: [{ id: "branded" }],
    brandOf: () => ({ branded: true }), elapsedMs: 400,
  });
  assert.equal(out.action, "play");
  assert.equal(out.why, "no-clean-alternative");
});

test("an empty list plans nothing", () => {
  assert.equal(O.planCleanFirst({ ranked: [] }).action, "none");
});

test("the ceiling and target are the agreed numbers", () => {
  assert.equal(O.CLEAN_FIRST.targetMs, 3000);
  assert.equal(O.CLEAN_FIRST.ceilingMs, 10000);
});

// ---------- wiring (the rules that protect the play path) ----------
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");

test("the auditor starts only after the first frame is up", () => {
  const playing = main.indexOf('video.addEventListener("playing"');
  const start = main.indexOf("opts.brandAuditStop = startBrandAudit(video,");
  assert.ok(playing > 0 && start > playing, "audit is not started from the playing handler");
  // It must come after the player is declared ready, never before.
  const ready = main.indexOf('setState("ready")', playing);
  assert.ok(ready > playing && start > ready, "audit starts before the player is ready");
});

test("the auditor is stopped with the player it belongs to", () => {
  assert.ok(main.includes("try { opts.brandAuditStop?.(); }"),
    "player teardown does not stop the auditor");
});

test("CORS mode is not forced on every proxied stream", () => {
  // The repo's own warning: forcing CORS on every proxy stream risks
  // preflight breakage. It stays off unless explicitly switched on.
  assert.ok(!main.includes('if (audio8dCorsClean) video.crossOrigin = "anonymous";'));
  assert.ok(main.includes("auditing: !!settings.brandAuditCors"));
  assert.ok(main.includes("corsPlan.retryWithoutCorsOnError") ||
    main.includes("retryWithoutCorsOnError"));
});

test("a failed sample is never recorded as a verdict", () => {
  // Every failure path returns before any recordBrand call.
  assert.ok(main.includes("if (!look) return stop(); // tainted or unreadable: unknown"));
  assert.ok(!/catch\s*\{[^}]*recordBrand\(/.test(main));
});

// ---------- regressions found by running the rule on a real file ----------
test("a corner with no flagged cells is still a judged corner", () => {
  // The rule used to start its best-corner search at cluster 0, so a
  // corner with zero flagged cells never won the comparison, best.corner
  // stayed null, and a genuinely clean stream came back "unknown /
  // no-corners" - it could never be recorded as clean.
  const out = O.auditBrand(frames({}, [0, 1500, 3000, 120000]));
  assert.equal(out.verdict, "clean");
  assert.ok(out.corner, "a clean verdict must name the corner it judged");
  assert.equal(out.cluster, 0);
});

test("the corner band is scaled from the 18-row profile to the frame", () => {
  // The auditor measures letterbox on a 32x18 downscale but cuts the
  // corners from the real frame. Passing the small band straight in made
  // every corner a 4-pixel sliver at the top of the picture, which could
  // never contain a mark - it missed a real Akwam logo entirely.
  assert.ok(main.includes("const sy2 = ch / sh;"));
  assert.ok(main.includes("top: Math.round(bandSmall.top * sy2)"));
  assert.ok(main.includes("bot: Math.round(bandSmall.bot * sy2)"));
});

test("a mark is convicted by edges that persist, not by static pixels", () => {
  // Measured on a real Akwam 720p file: the static-cell rule scored 2
  // cells on the branded file and 2 on the clean control (no
  // discrimination at all); persistent edges scored 126 px / cluster 11
  // against 0 / 0. This pins the mechanism that replaced it.
  assert.equal(O.BRAND_AUDIT.edgeThr, 60);
  assert.equal(O.BRAND_AUDIT.minEdgePx, 3);
  const marked = O.auditBrand(frames({ mark: { x: 6, y: 6, w: 18, h: 18 } },
    [0, 1500, 3000]));
  assert.equal(marked.verdict, "branded");
  assert.equal(marked.reason, "persistent-edge-mark");
  assert.ok(marked.edgePx > 0, "a conviction must report how many edge pixels it found");
});

// ---------- the cost work (his log: 611ms for three samples) ----------
test("one draw and one readback per sample, one canvas for the audit", () => {
  const start = main.indexOf("function sampleBrandFrame");
  const end = main.indexOf("function brandFrameCanvas");
  const body = start >= 0 && end > start ? main.slice(start, end) : "";
  assert.ok(body.length > 0, "the frame sampler is missing");
  assert.equal((body.match(/drawImage\(/g) || []).length, 1,
    "one drawImage per sample, not one per corner");
  assert.equal((body.match(/getImageData\(/g) || []).length, 1,
    "one readback per sample, not one per corner");
  assert.ok(main.includes("let brandFrameCanvasEl = null;"),
    "the canvas must be reused across samples");
});

test("one corner per tick, so no slice blocks the main thread", () => {
  assert.ok(main.includes("const cornerName = BRAND_SAMPLE_ORDER[turn % BRAND_SAMPLE_ORDER.length];"));
  assert.ok(main.includes("const BRAND_SAMPLE_ORDER = [\"TL\", \"TR\", \"BL\", \"BR\"];"));
});

test("sampling yields to playback and never competes with the segment", () => {
  assert.ok(main.includes("if (typeof idleMain === \"function\") idleMain(tick, 250);"));
  assert.ok(main.includes("if (nearBufferEdge(video)) return schedule(1200);"));
  assert.ok(main.includes("function nearBufferEdge(video, marginSec = 2)"));
});

test("the cost is logged in three parts, with the total kept for old logs", () => {
  assert.ok(main.includes("costMs=${Math.round(cost.total)} draw=${cost.draw} read=${cost.read}"));
  assert.ok(main.includes("analyse=${cost.analyse}"));
  assert.ok(main.includes("costBreakdown: { draw: cost.draw, read: cost.read, analyse: cost.analyse }"));
});
