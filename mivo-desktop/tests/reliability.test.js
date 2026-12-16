// Deep reliability: discovery cancellation, dedupe, fullscreen
// sequencing. Run: npm test
const { test } = require("node:test");
const assert = require("node:assert/strict");
const O = require("../src/orchestrator.js");

test("discovery timeout aborts the adapter's signal", async () => {
  let sawAbort = false;
  const reg = O.createRegistry().register({
    id: "slow",
    discover: (ctx) => new Promise((resolve) => {
      ctx.signal.addEventListener("abort", () => { sawAbort = true; });
      setTimeout(() => resolve([{ url: "https://cdn.example/late.mp4" }]), 200);
    }),
  });
  const { sources, errors } = await reg.discoverAll({}, { timeoutMs: 30 });
  assert.equal(sawAbort, true); // request cancelled, not abandoned
  assert.equal(sources.length, 0); // late result discarded
  assert.deepEqual(errors.map((e) => e.code), ["timeout"]);
});

test("external abort cancels in-flight and queued adapters", async () => {
  const ctrl = new AbortController();
  let started = 0;
  const reg = O.createRegistry();
  for (let i = 0; i < 4; i++)
    reg.register({ id: "p" + i, discover: (ctx) => new Promise((_, reject) => {
      started++;
      ctx.signal.addEventListener("abort",
        () => reject(Object.assign(new Error("aborted"), { code: "aborted" })));
    }) });
  const run = reg.discoverAll({}, { concurrency: 2, signal: ctrl.signal,
    timeoutMs: 5000 });
  setTimeout(() => ctrl.abort(), 20);
  const { sources, errors } = await run;
  assert.equal(sources.length, 0);
  assert.equal(errors.length, 4);
  assert.ok(errors.every((e) => e.code === "aborted"));
  assert.equal(started, 2); // queued adapters never started work
});

test("duplicate discovery for same content shares one run", async () => {
  let calls = 0;
  const reg = O.createRegistry().register({
    id: "a",
    discover: async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return [{ url: "https://cdn.example/v.mp4" }];
    },
  });
  const [r1, r2] = await Promise.all([
    reg.discoverAll({}, { dedupeKey: "imdb:tt1:S01E01" }),
    reg.discoverAll({}, { dedupeKey: "imdb:tt1:S01E01" }),
  ]);
  assert.equal(calls, 1);
  assert.equal(r1, r2);
  // After completion the key frees up for a fresh run.
  await reg.discoverAll({}, { dedupeKey: "imdb:tt1:S01E01" });
  assert.equal(calls, 2);
});

test("fullscreen sequencer: rapid open/close ends windowed", async () => {
  const applied = [];
  const seq = O.createFullscreenSequencer(async (on) => {
    await new Promise((r) => setTimeout(r, on ? 40 : 1));
    applied.push(on);
  });
  const p1 = seq.set(true);
  const p2 = seq.set(false); // close before fullscreen lands
  assert.equal(seq.desired(), false);
  await Promise.all([p1, p2]);
  assert.equal(applied.at(-1), false);
});

test("fullscreen sequencer: superseded op is skipped", async () => {
  const applied = [];
  const seq = O.createFullscreenSequencer(async (on) => { applied.push(on); });
  const runs = [seq.set(true), seq.set(false), seq.set(true)];
  await Promise.all(runs);
  assert.deepEqual(applied, [true]); // only the newest request applied
  assert.equal(seq.desired(), true);
  await seq.set(false);
  assert.deepEqual(applied, [true, false]);
});

test("fullscreen sequencer: apply failure does not wedge the chain", async () => {
  let fail = true;
  const applied = [];
  const seq = O.createFullscreenSequencer(async (on) => {
    if (fail) throw new Error("no window");
    applied.push(on);
  });
  await seq.set(true);
  fail = false;
  await seq.set(false);
  assert.deepEqual(applied, [false]);
});
