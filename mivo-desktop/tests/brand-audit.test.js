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

// One corner of one frame, as luma. `mark` paints a high-contrast
// block that is identical in every frame (a burned logo); the rest is
// re-randomised per frame (moving picture). Same seed per frame would
// be a still picture, which is what the still test wants.
function corner({ w = 60, h = 42, mark = null, noise = true, seed = 1 } = {}) {
  let s = seed;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const luma = new Float32Array(w * h);
  for (let i = 0; i < luma.length; i++) luma[i] = noise ? 40 + rnd() * 160 : 90;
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
  assert.ok(main.includes("if (!look) return stop(); // tainted / failed: unknown"));
  assert.ok(!/catch\s*\{[^}]*recordBrand\(/.test(main));
});
