// Integration: playback sessions + discovery + source failure +
// HLS loader wired the way main.js wires them (token guard before
// applying hunt results, PlaybackSession bounded failover).
// Run: npm test
const { test } = require("node:test");
const assert = require("node:assert/strict");
const O = require("../src/orchestrator.js");

const item = { id: "tt0903747", title: "Breaking Bad", media_type: "series" };
const ep = (s, e) => ({ season: s, episode: e });

// A hunt whose adapter resolves only when released, ignoring abort
// (worst case: late results must still never apply).
function gatedRegistry() {
  const gates = new Map();
  const reg = O.createRegistry().register({
    id: "slow",
    discover: (ctx) => new Promise((resolve) => {
      gates.set(ctx.identity, () =>
        resolve([{ url: `https://cdn.example/${ctx.identity}.mp4` }]));
    }),
  });
  return { reg, release: (id) => gates.get(id)?.() };
}

// Mirrors main.js: begin session, hunt, apply only if still current.
async function playFlow(sessions, reg, episode, applied) {
  const token = sessions.begin(item, episode);
  const { sources } = await reg.discoverAll(
    { identity: token.identity }, { timeoutMs: 5000 });
  if (sessions.isCurrent(token)) applied.push(...sources.map((s) => s.url));
  return token;
}

test("integration: episode switch + close + replay, late hunts never apply", async () => {
  const sessions = O.createPlaybackSessions();
  const { reg, release } = gatedRegistry();
  const applied = [];
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const p1 = playFlow(sessions, reg, ep(1, 1), applied);
  const p2 = playFlow(sessions, reg, ep(1, 2), applied); // switch mid-hunt
  await tick();
  release("imdb:tt0903747:S01E01"); // E1 lands late
  await p1;
  assert.deepEqual(applied, []); // stale E1 discarded
  release("imdb:tt0903747:S01E02");
  await p2;
  assert.deepEqual(applied, ["https://cdn.example/imdb:tt0903747:S01E02.mp4"]);

  // Close during discovery, then replay same episode: the closed
  // session's hunt must not overwrite the replay.
  const p3 = playFlow(sessions, reg, ep(1, 2), applied);
  sessions.invalidate(); // closePlayer
  const p4 = playFlow(sessions, reg, ep(1, 2), applied); // replay
  await tick();
  release("imdb:tt0903747:S01E02");
  await Promise.all([p3, p4]);
  assert.equal(applied.length, 2); // only the replay applied
});

test("integration: source failures fail over bounded, position preserved", () => {
  const sources = [1, 2, 3].map((n) => O.normalizeSource(
    { url: `https://cdn${n}.example/v.m3u8`, qualityNum: 1080 - n * 360 }, "a"));
  const session = new O.PlaybackSession(
    O.canonicalEpisodeId(item, ep(2, 3)), { maxAttempts: 2 });
  let pick = session.next(sources);
  assert.ok(pick.source.url.includes("cdn1")); // best quality first
  session.fail(754); // died at 12:34
  assert.equal(session.positionSec, 754);
  pick = session.next(sources);
  assert.ok(pick && !pick.source.url.includes("cdn1")); // next server
  session.fail(800);
  // Attempt bound reached: no third try, no infinite loop.
  assert.equal(session.next(sources), null);
  assert.equal(session.positionSec, 800);
});

test("integration: next-episode transition gets a fresh identity", async () => {
  const sessions = O.createPlaybackSessions();
  const { reg, release } = gatedRegistry();
  const applied = [];
  const cur = playFlow(sessions, reg, ep(1, 7), applied);
  // Autoplay-next fires while E7's late hunt is still pending.
  const nxt = playFlow(sessions, reg, ep(2, 1), applied);
  await new Promise((r) => setTimeout(r, 5));
  release("imdb:tt0903747:S01E07");
  release("imdb:tt0903747:S02E01");
  await Promise.all([cur, nxt]);
  assert.deepEqual(applied,
    ["https://cdn.example/imdb:tt0903747:S02E01.mp4"]);
});

test("integration: HLS engine failure then retry inside one play flow", async () => {
  let ready = false;
  const scripts = [];
  const loader = O.createLazyScriptLoader({
    isReady: () => ready,
    inject: (onload, onerror) => {
      const sc = { onload, onerror, remove() {} };
      scripts.push(sc);
      return sc;
    },
  });
  const sessions = O.createPlaybackSessions();
  const token = sessions.begin(item, ep(1, 1));
  // First engine load hangs -> timeout -> play flow must retry,
  // not wedge (the old permanent-pending bug).
  assert.equal(await loader.ensure(20), false);
  const retry = loader.ensure(1000);
  ready = true; scripts.at(-1).onload();
  assert.equal(await retry, true);
  assert.equal(sessions.isCurrent(token), true); // session survived
  assert.equal(scripts.length, 2);
});
