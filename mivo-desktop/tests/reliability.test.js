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

test("fullscreen sequencer: per-request opts reach apply, no leak", async () => {
  const applied = [];
  const seq = O.createFullscreenSequencer(async (on, opts) => {
    applied.push([on, opts?.elementOnly === true]);
  });
  await seq.set(true, { elementOnly: true }); // open-time plan
  await seq.set(true); // native toggle: window mechanism
  await seq.set(false);
  assert.deepEqual(applied, [[true, true], [true, false], [false, false]]);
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

test("fullscreen sequencer: pending and sync reconcile a failed enter", async () => {
  const applied = [];
  const seq = O.createFullscreenSequencer(async (on) => {
    await new Promise((r) => setTimeout(r, 10));
    applied.push(on);
    if (on) seq.sync(false); // request rejected: never landed
  });
  assert.equal(seq.pending(), false);
  const p = seq.set(true);
  assert.equal(seq.pending(), true);
  assert.equal(seq.desired(), true);
  await p;
  assert.equal(seq.pending(), false);
  // Desired reconciled to the landed windowed state, so the next
  // toggle enters instead of inverting into an exit.
  assert.equal(seq.desired(), false);
  await seq.set(!seq.desired());
  assert.deepEqual(applied, [true, true]);
});

test("fullscreen sequencer: each op applies its own request", async () => {
  const applied = [];
  const seq = O.createFullscreenSequencer(async (on) => {
    await new Promise((r) => setTimeout(r, 10));
    applied.push(on);
  });
  const p1 = seq.set(true);
  await new Promise((r) => setTimeout(r, 2)); // first op in flight
  const p2 = seq.set(false);
  await Promise.all([p1, p2]);
  assert.deepEqual(applied, [true, false]);
});

// ---- targeted reliability: playback session generations ----
test("episode switch during fresh hunt invalidates the old session", async () => {
  const sessions = O.createPlaybackSessions();
  const item = { id: "tt0903747", title: "Breaking Bad", media_type: "series" };
  const ep1 = { season: 1, episode: 1 }, ep2 = { season: 1, episode: 2 };
  const tok1 = sessions.begin(item, ep1);
  assert.equal(tok1.identity, "imdb:tt0903747:S01E01");
  // Fresh-source retry hunt for E1 is pending…
  let releaseHunt;
  const hunt = new Promise((r) => { releaseHunt = r; });
  let applied = null;
  const pending = hunt.then((fresh) => {
    if (sessions.isCurrent(tok1)) applied = fresh; // playCandidate guard
  });
  // …viewer switches to E2 of the SAME series before it lands.
  const tok2 = sessions.begin(item, ep2);
  assert.equal(tok2.identity, "imdb:tt0903747:S01E02");
  releaseHunt([{ url: "https://cdn.example/e1.mp4" }]);
  await pending;
  assert.equal(applied, null); // E1 results never overwrite E2
  assert.equal(sessions.isCurrent(tok1), false);
  assert.equal(sessions.isCurrent(tok2), true);
});

test("replay of same episode and close invalidate prior session", () => {
  const sessions = O.createPlaybackSessions();
  const item = { id: "tt0903747", title: "Breaking Bad" };
  const ep = { season: 2, episode: 3 };
  const first = sessions.begin(item, ep);
  const replay = sessions.begin(item, ep); // same identity, new gen
  assert.equal(first.identity, replay.identity);
  assert.equal(sessions.isCurrent(first), false);
  assert.equal(sessions.isCurrent(replay), true);
  sessions.invalidate(); // closePlayer
  assert.equal(sessions.isCurrent(replay), false);
  assert.equal(sessions.isCurrent(null), false);
});

// ---- targeted reliability: HLS lazy loader ----
function fakeLoader() {
  const scripts = [];
  let ready = false;
  const loader = O.createLazyScriptLoader({
    isReady: () => ready,
    inject: (onload, onerror) => {
      const sc = { onload, onerror, removed: false,
        remove() { this.removed = true; } };
      scripts.push(sc);
      return sc;
    },
  });
  return { loader, scripts, setReady: (v) => { ready = v; } };
}

test("hls loader: success settles true, no second injection", async () => {
  const { loader, scripts, setReady } = fakeLoader();
  const p = loader.ensure(1000);
  assert.equal(scripts.length, 1);
  setReady(true); scripts[0].onload();
  assert.equal(await p, true);
  assert.equal(await loader.ensure(1000), true);
  assert.equal(scripts.length, 1);
});

test("hls loader: load error settles false and retry reinjects", async () => {
  const { loader, scripts, setReady } = fakeLoader();
  const p = loader.ensure(1000);
  scripts[0].onerror();
  assert.equal(await p, false);
  assert.equal(loader.pending(), false);
  const p2 = loader.ensure(1000);
  assert.equal(scripts.length, 2); // fresh attempt, not the dead one
  setReady(true); scripts[1].onload();
  assert.equal(await p2, true);
});

test("hls loader: timeout tears down, retry after timeout works", async () => {
  const { loader, scripts, setReady } = fakeLoader();
  // Script hangs: neither load nor error (the old permanent-pending bug).
  assert.equal(await loader.ensure(25), false);
  assert.equal(scripts[0].removed, true);
  assert.equal(loader.pending(), false);
  const p = loader.ensure(1000);
  assert.equal(scripts.length, 2);
  setReady(true); scripts[1].onload();
  assert.equal(await p, true);
});

test("hls loader: stale attempt callbacks cannot kill a newer attempt", async () => {
  const { loader, scripts, setReady } = fakeLoader();
  assert.equal(await loader.ensure(20), false); // attempt 1 times out
  const p = loader.ensure(1000); // attempt 2 in flight
  assert.equal(scripts.length, 2);
  scripts[0].onerror(); // stale error arrives late
  assert.equal(loader.pending(), true); // attempt 2 untouched
  setReady(true); scripts[1].onload();
  assert.equal(await p, true);
});

test("hls loader: concurrent callers share one injection", async () => {
  const { loader, scripts, setReady } = fakeLoader();
  const a = loader.ensure(1000);
  const b = loader.ensure(1000);
  const c = loader.ensure(50); // shorter wait must not kill shared attempt
  assert.equal(scripts.length, 1);
  setReady(true); scripts[0].onload();
  assert.deepEqual(await Promise.all([a, b, c]), [true, true, true]);
});
