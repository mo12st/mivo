// v1.8.40: "the film takes forever to load" — the play path stops
// paying for answers it throws away, and enrichment stops competing
// with the stream that is trying to start.
//
// Two measured facts behind it (2026-12-17, clean line):
//  * Akwam answers a provider search in 7-10s and Aflaam in 3.5s
//    while the frontend budget for a search was a flat 2.6s. The
//    Tauri invoke keeps running in Rust after that deadline, so the
//    answer arrived anyway — and was dropped. The Arabic sources
//    that DO return results could never contribute, and the hunt
//    ran to its 20s cap with nothing found.
//  * Discovery was released the instant the `playing` event fired,
//    with one segment buffered, so the plugin pool, the addons and
//    the extractors flooded the line while the stream was trying to
//    fill the player.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- keepLateAnswer: a slow answer is not a wrong answer ----------
test("an answer inside the deadline is returned immediately, nothing late", async () => {
  const { early, late } = O.keepLateAnswer(Promise.resolve(["hit"]), 50);
  const e = await early;
  assert.deepEqual(e.value, ["hit"]);
  assert.equal(e.late, false);
  assert.deepEqual(await late, ["hit"]);
});

test("an answer after the deadline is handed back, not discarded", async () => {
  let release;
  const slow = new Promise((r) => { release = r; });
  const { early, late } = O.keepLateAnswer(slow, 10);
  const e = await early;
  assert.equal(e.value, null);   // lane may move on
  assert.equal(e.late, true);    // but the answer is still coming
  release(["late-hit"]);
  assert.deepEqual(await late, ["late-hit"]);
});

test("a rejected call resolves to null on both paths (no unhandled rejection)", async () => {
  const bad = Promise.reject(new Error("HTTP 403"));
  const { early, late } = O.keepLateAnswer(bad, 5);
  const e = await early;
  assert.equal(e.value, null);
  assert.equal(await late, null);
});

test("the deadline timer is cleared, so a fast answer leaves no timer behind", async () => {
  // A leaked 60s timer would keep the process alive after the test.
  const { early } = O.keepLateAnswer(Promise.resolve(1), 60000);
  assert.equal((await early).value, 1);
});

test("keepLateAnswer never resolves early on a hung promise", async () => {
  const hung = new Promise(() => {});
  const started = Date.now();
  const e = await O.keepLateAnswer(hung, 30).early;
  assert.equal(e.value, null);
  assert.equal(e.late, true);
  assert.ok(Date.now() - started < 1000);
});

// ---------- searchBudgetMs: cheap first wave, honest when empty ----------
test("search budget stays tight while a candidate already exists", () => {
  const base = 2600;
  for (const elapsedMs of [0, 1000, 4000, 9000, 20000]) {
    assert.equal(O.searchBudgetMs({ baseMs: base, ceilingMs: 7000, elapsedMs, found: 2 }),
      base, `found a source at ${elapsedMs}ms: tail must stay cheap`);
  }
});

test("search budget grows once the hunt has found nothing", () => {
  const base = 2600, ceilingMs = 7000;
  const at = (elapsedMs) => O.searchBudgetMs({ baseMs: base, ceilingMs, elapsedMs, found: 0 });
  assert.equal(at(0), base);
  assert.equal(at(2500), base);
  const mid = at(4250);
  assert.ok(mid > base && mid < ceilingMs, `mid budget ${mid}`);
  assert.equal(at(6000), ceilingMs);
  assert.equal(at(30000), ceilingMs, "never above the ceiling");
  // Monotonic: a later start never gets a shorter budget.
  let prev = 0;
  for (let t = 0; t <= 9000; t += 250) {
    const v = at(t);
    assert.ok(v >= prev, `budget went backwards at ${t}ms`);
    prev = v;
  }
});

test("search budget honours the caller's own base and a low ceiling", () => {
  assert.equal(O.searchBudgetMs({ baseMs: 1800, ceilingMs: 9000, elapsedMs: 9000 }), 9000);
  // A ceiling below the base can never shorten the caller's base.
  assert.equal(O.searchBudgetMs({ baseMs: 3500, ceilingMs: 1000, elapsedMs: 9000 }), 3500);
  // Garbage in, sane out.
  assert.equal(O.searchBudgetMs({ baseMs: NaN, ceilingMs: NaN, elapsedMs: NaN }), 2600);
});

// ---------- enrichmentGateActive: the first frame is not a buffer ----------
const gate = (o) => O.enrichmentGateActive(o);

test("enrichment is never held before a stream exists", () => {
  assert.equal(gate({ hasStream: false, gateUntil: Date.now() + 5000, now: Date.now() }), false);
});

test("enrichment waits out the first-frame window", () => {
  const now = 1_000_000;
  assert.equal(gate({ hasStream: true, gateUntil: now + 1, now }), true);
  assert.equal(gate({ hasStream: true, gateUntil: now - 1, now }), false);
});

test("after `playing`, an under-buffered stream keeps enrichment out", () => {
  const now = 1_000_000;
  const base = { hasStream: true, gateUntil: 0, now, playing: true };
  assert.equal(gate({ ...base, cushionOk: false, cushionSince: now - 1000 }), true);
  assert.equal(gate({ ...base, cushionOk: true }), false);
  // Paused (or the player closed) frees the line at once.
  assert.equal(gate({ ...base, playing: false, cushionOk: false }), false);
});

test("enrichment is never starved: the cushion hold has a hard cap", () => {
  const now = 2_000_000;
  assert.equal(gate({ hasStream: true, gateUntil: 0, now, playing: true,
    cushionOk: false, cushionSince: now - 44_000, maxWaitMs: 45000 }), true);
  assert.equal(gate({ hasStream: true, gateUntil: 0, now, playing: true,
    cushionOk: false, cushionSince: now - 46_000, maxWaitMs: 45000 }), false);
  // A caller that does not say when the hold started is not a hold.
  assert.equal(gate({ hasStream: true, gateUntil: 0, now, playing: true,
    cushionOk: false, cushionSince: 0 }), true);
});

// ---------- the play path actually uses all of it ----------
test("the hunt lanes keep the answer that lands after their deadline", () => {
  assert.ok(main.includes("const withLateAnswer = async (p, ms, onLate)"),
    "withLateAnswer helper missing");
  assert.ok(main.includes("ORCH.keepLateAnswer(p, ms)"));
  // Scope to the hunt itself: the Sources sheet's own listing check
  // keeps its plain timeout, it is not the play path.
  const hunt = main.slice(main.indexOf("async function collectCandidatesInner"),
    main.indexOf("// ---------- episode opening behaviour"));
  assert.ok(hunt.length > 1000, "hunt source slice failed");
  // Both the curated providers and the repository plugins go through it.
  const nativeLane = hunt.slice(hunt.indexOf("const useResults = async (results)"),
    hunt.indexOf("// Foreground wave: only the top two providers"));
  assert.ok(/withLateAnswer\(/.test(nativeLane), "curated lane does not keep late answers");
  const extLane = hunt.slice(hunt.indexOf("const useExtResults = async (results)"),
    hunt.indexOf("// Domain health: answered-and-usable clears the rest"));
  assert.ok(/withLateAnswer\(/.test(extLane), "plugin lane does not keep late answers");
  // Neither lane may hand a flat budget to a provider search again.
  assert.ok(!/withTimeout\(invoke\("provider_search"/.test(hunt),
    "provider_search is back on a hard deadline in the hunt");
  assert.ok(!/withTimeout\(invoke\("provider_search_ext"/.test(hunt),
    "provider_search_ext is back on a hard deadline in the hunt");
});

test("the hunt's search budget is the growing one, not a constant", () => {
  assert.ok(main.includes("ORCH.searchBudgetMs({ baseMs: searchBase()"));
  assert.ok(main.includes("ORCH.searchBudgetMs({ baseMs: Math.min(3500,"));
});

test("enrichment gate is wired to the real player buffer", () => {
  const gateSrc = main.slice(main.indexOf("const enrichmentGateOpen = () =>"),
    main.indexOf("const waitFirstFrameGate = async () =>"));
  assert.ok(gateSrc.includes("ORCH.enrichmentGateActive("), "gate policy not used");
  assert.ok(gateSrc.includes("playbackBufferCushion()"), "gate ignores the real cushion");
  assert.ok(/while \(!run\.abandoned && !enrichmentGateOpen\(\)\)/.test(main),
    "waitFirstFrameGate no longer loops on the gate");
});

test("orchestrator exports the three v1.8.55 policies", () => {
  for (const name of ["keepLateAnswer", "searchBudgetMs", "enrichmentGateActive"])
    assert.equal(typeof O[name], "function", `${name} not exported`);
});

test("late answers are bounded: no lane keeps listening past 30s", async () => {
  const guards = [...main.matchAll(/if \(Date\.now\(\) - run\.startedAt < (\d+)\)/g)]
    .map((m) => Number(m[1]));
  assert.ok(guards.length >= 2, "late-answer guard missing");
  for (const g of guards) assert.ok(g <= 30000, `late window ${g}ms is too long`);
  await sleep(0);
});
