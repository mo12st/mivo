// Performance items 9, 10, 13 (local batch on the v1.8.146 tree).
// Behavioral tests: the real functions are extracted from
// src/main.js and executed with stubbed dependencies — no DOM,
// no network. Timing assertions use loose margins (race vs the
// serial sum it replaces), not absolute machine speed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");
const extract = (start, end) => {
  const a = main.indexOf(start);
  assert.ok(a >= 0, "missing marker: " + start);
  const b = main.indexOf(end, a);
  assert.ok(b > a, "missing end marker: " + end);
  return main.slice(a, b);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- item 9: search variants race, serial scoring kept ----------
const raceSearchVariants = new Function(
  extract("// Item 9:", "async function catalogSearch")
  + "; return raceSearchVariants;")();

const fakeVariants = (delays, strong, signals = []) =>
  async (v, vi, signal) => {
    signals[vi] = signal;
    await sleep(delays[vi]);
    return { entries: [{ score: strong[vi] ? 25 : 5, item: { id: "v" + vi } }],
      strong: !!strong[vi] };
  };

test("9: fast later variant cannot commit before earlier ones land", async (t) => {
  // Serial: v0 weak, v1 weak, v2 strong -> all three entries.
  // A naive Promise.any would return v2 alone at ~5ms and lose
  // the earlier variants' entries/scores.
  const signals = [];
  const t0 = Date.now();
  const out = await raceSearchVariants(["a", "b", "c"],
    fakeVariants([80, 30, 5], [false, false, true], signals));
  const ms = Date.now() - t0;
  t.diagnostic(`race prefix-commit ${ms}ms (serial sum 115ms)`);
  assert.deepEqual(out.map((r) => r.entries[0].item.id), ["v0", "v1", "v2"]);
  assert.ok(ms < 115, `race ${ms}ms should beat serial sum 115ms`);
  assert.ok(signals.every((s) => !s.aborted), "nothing past commit to abort");
});

test("9: commit aborts losing variants instead of waiting out timeouts", async (t) => {
  const signals = [];
  const t0 = Date.now();
  const out = await raceSearchVariants(["a", "b", "c", "d"],
    fakeVariants([80, 80, 600, 600], [false, true, true, true], signals));
  const ms = Date.now() - t0;
  t.diagnostic(`race commit+abort ${ms}ms (serial prefix sum 160ms, losers 600ms)`);
  assert.deepEqual(out.map((r) => r.entries[0].item.id), ["v0", "v1"]);
  assert.ok(ms < 150, `race ${ms}ms should be ~slowest prefix, not sum`);
  assert.equal(signals[0].aborted, false);
  assert.equal(signals[1].aborted, false);
  assert.equal(signals[2].aborted, true, "loser aborted");
  assert.equal(signals[3].aborted, true, "loser aborted");
});

test("9: no strong variant waits for all; failed variant is empty", async () => {
  const out = await raceSearchVariants(["a", "b", "c"], async (v, vi) => {
    await sleep([30, 5, 15][vi]);
    if (vi === 0) throw new Error("fetch failed");
    return { entries: [{ score: 5, item: { id: "v" + vi } }], strong: false };
  });
  assert.deepEqual(out.map((r) => r.entries[0]?.item.id), [undefined, "v1", "v2"]);
});

test("9: wiring preserves abort timeout and scoring formula", () => {
  assert.ok(main.includes("await Promise.any([...pending.values()])"));
  assert.ok(main.includes("catalogPage({ mediaType, search: v, skip: 0 }, true, signal)"));
  // Per-fetch abort timeouts unchanged: 6s catalog, 8s AniList.
  assert.ok(main.includes("async function fetchJsonLogged(url, label, ms = 6000, signal = null)"));
  assert.ok(main.includes("setTimeout(() => ctl.abort(), 8000)"));
  // Scoring unchanged: variant penalty, exact/Arabic bonuses, >=20 break.
  assert.ok(main.includes("- vi * 2"));
  assert.ok(main.includes("score += 12"));
  assert.ok(main.includes("score += 20"));
  assert.ok(main.includes("strong: entries.some((x) => x.score >= 20)"));
  // The serial variant loop is gone.
  assert.ok(!main.includes("for (const [vi, v] of variants.entries())"));
});

// ---------- item 10: poster prefetch, visible-first small idle batch ----------
function loadPrefetch({ lite = false, hidden = false, inDom = [], known = [] } = {}) {
  const idle = [], images = [], remembered = [];
  const document = { hidden,
    querySelectorAll: () => inDom.map((src) => ({ getAttribute: () => src })) };
  class Image {
    constructor() { images.push(this); }
    set src(u) { this._src = u; }
    get src() { return this._src; }
  }
  const api = new Function("liteMode", "filterContent", "artCandidates",
    "artKnown", "rememberArt", "idleMain", "Image", "document",
    extract("// Prefetch: warm", "// Kept for existing callers")
    + "; return { prefetchPosters, artPrefetchQueue, artPrefetching,"
    + " ART_PREFETCH_MAX, ART_PREFETCH_BATCH };")(
    () => lite, (x) => x, (i) => [i.poster], new Set(known),
    (u) => remembered.push(u),
    (fn, ms) => idle.push({ fn, ms }), Image, document);
  return { ...api, idle, images, remembered, document,
    runIdle: () => { const c = idle.shift(); assert.ok(c, "idle scheduled"); c.fn(); } };
}
const posters = (n) => Array.from({ length: n }, (_, i) => ({ poster: "p" + i }));

test("10: 60 posters cap to one deduped queue of 12, nothing before idle", () => {
  const h = loadPrefetch({ inDom: ["p0"], known: ["p1"] });
  h.prefetchPosters(posters(60));
  h.prefetchPosters(posters(60)); // repeated merge must not re-queue
  assert.equal(h.ART_PREFETCH_MAX, 12);
  assert.equal(h.artPrefetchQueue.length, 12);
  assert.equal(new Set(h.artPrefetchQueue).size, 12, "deduped at enqueue");
  assert.ok(!h.artPrefetchQueue.includes("p0"), "in-DOM poster skipped");
  assert.ok(!h.artPrefetchQueue.includes("p1"), "known poster skipped");
  assert.equal(h.artPrefetchQueue[0], "p2", "incoming order kept");
  assert.equal(h.images.length, 0, "visible art first: nothing until idle");
  assert.equal(h.idle.length, 1, "one shared idle schedule");
  assert.equal(h.idle[0].ms, 3000, "idle timeout no longer forces at 800ms");
});

test("10: warms 4 at a time on idle, settles before next batch", () => {
  const h = loadPrefetch();
  h.prefetchPosters(posters(60));
  h.runIdle();
  assert.equal(h.images.length, 4);
  assert.ok(h.images.every((im) => im.fetchPriority === "low"));
  assert.deepEqual(h.images.map((im) => im.src), ["p0", "p1", "p2", "p3"]);
  // Queue full (8 pending + 4 in flight): more merges add nothing.
  h.prefetchPosters(posters(60).slice(30));
  assert.equal(h.artPrefetchQueue.length, 8);
  for (const im of h.images.slice()) im.onload();
  assert.deepEqual(h.remembered, ["p0", "p1", "p2", "p3"]);
  h.runIdle();
  assert.equal(h.images.length, 8, "next small batch only after settle+idle");
  for (const im of h.images.slice(4)) im.onerror();
  h.runIdle();
  assert.equal(h.images.length, 12, "cap is the whole warm-ahead budget");
});

test("10: lite mode and hidden document warm nothing", () => {
  const lite = loadPrefetch({ lite: true });
  lite.prefetchPosters(posters(60));
  assert.equal(lite.artPrefetchQueue.length, 0);
  assert.equal(lite.idle.length, 0);

  const h = loadPrefetch({ hidden: true });
  h.prefetchPosters(posters(10));
  h.runIdle();
  assert.equal(h.images.length, 0, "hidden: deferred, not dropped");
  h.document.hidden = false;
  h.runIdle();
  assert.equal(h.images.length, 4);
});

test("10: old 60/12-at-800ms behaviour is gone", () => {
  assert.ok(!main.includes("function prefetchPosters(items, limit = 60)"));
  assert.ok(!main.includes("urls.splice(0, 12)"));
});

// ---------- item 13: home repaint coalesce + identical skip ----------
function loadSeasonLearn({ scrollTop = 0, batches = 8 } = {}) {
  const tried = new Set();
  const calls = { learn: 0, repaint: 0, render: 0 };
  let left = batches;
  const ctx = {
    view: "home", seasonLearnTried: tried, allItems: [],
    filterContent: (x) => x, myList: () => [], favs: () => [],
    liteMode: () => false, yieldMain: () => Promise.resolve(),
    $: () => ({ scrollTop }),
    queueBackgroundHomeRepaint: () => { calls.repaint++; },
    render: () => { calls.render++; },
    learnSeasonsFor: async () => {
      calls.learn++;
      if (left-- <= 0) return false; // nothing new attempted
      for (let i = 0; i < 16; i++) tried.add(calls.learn + ":" + i);
      return true;
    },
  };
  vm.createContext(ctx);
  vm.runInContext(extract("// Item 13:", "async function render()")
    + "; globalThis.__api = { queueSeasonLearn, isIdenticalHomePaint };", ctx);
  return { ...ctx.__api, calls, ctx };
}

test("13: 8 learned batches repaint at most twice, not 8 times", async () => {
  const h = loadSeasonLearn({ batches: 8 });
  const a = h.queueSeasonLearn();
  const b = h.queueSeasonLearn(); // render() during session: no second session
  assert.equal(a, b);
  await a;
  assert.equal(h.calls.learn, 9, "8 learned batches + 1 empty probe");
  assert.equal(h.calls.repaint, 2, "first batch + final, coalesced");
  assert.equal(h.calls.render, 0, "home repaint stays background-debounced");
});

test("13: scrolled-down learning completes silently; other views no-op", async () => {
  const h = loadSeasonLearn({ scrollTop: 400, batches: 3 });
  await h.queueSeasonLearn();
  assert.equal(h.calls.learn, 4);
  assert.equal(h.calls.repaint, 0, "never yanks scroll");

  const d = loadSeasonLearn();
  d.ctx.view = "details";
  assert.equal(d.queueSeasonLearn(), null);
  assert.equal(d.calls.learn, 0);
});

test("13: identical home paint decision", () => {
  const { isIdenticalHomePaint } = loadSeasonLearn();
  assert.equal(isIdenticalHomePaint("home", "<h>", "<h>", true), true);
  assert.equal(isIdenticalHomePaint("home", "<h2>", "<h>", true), false);
  assert.equal(isIdenticalHomePaint("home", "<h>", "<h>", false), false,
    "returning to home always paints");
  assert.equal(isIdenticalHomePaint("library", "<h>", "<h>", true), false);
  assert.equal(isIdenticalHomePaint("home", "", "", true), false);
});

test("13: render wiring skips identical innerHTML and box refills", () => {
  assert.ok(main.includes("render home identical html, innerHTML skipped"));
  assert.ok(main.includes("if (!homeIdentical) { setupLazyRails(); queueHomePersonal();"));
  assert.ok(main.includes('if (["home", "library", "profile"].includes(view)) queueSeasonLearn();'));
  // Old per-render batch launch (repaint -> next batch -> repaint) gone.
  assert.ok(!main.includes("learnSeasonsFor(filterContent([...myList(), ...favs(), ...allItems]), liteMode() ? 6 : 16)\n      .then"));
});

test("batch stays local: version still 1.8.149", () => {
  const pkg = JSON.parse(fs.readFileSync(
    path.join(__dirname, "..", "package.json"), "utf8"));
  assert.ok(Number(pkg.version.split(".")[2]) >= 149, pkg.version);
});
