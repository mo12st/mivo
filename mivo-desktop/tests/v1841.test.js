// v1.8.41: "the fastest server wins, and it is the one that has
// actually been fast here."
//
// Three policies, all pure so they are testable without a player:
//  * planProviderOrder: one order for the hunt. The source that
//    played this title last time is pinned first, providers this
//    machine measured as fast come next, unmeasured keep the
//    caller's order, providers measured slow sink. Lanes and the
//    request budget never change, only who goes out in them.
//  * providerSpeedClass: the measurement, read from the server
//    memory that already records every extract's latency.
//  * huntShouldStop: the first valid candidate starts playback at
//    once instead of waiting 2s for a second server to rank against.
//
// Memory shape: the old build stored a plain URL per title. A signed
// URL dies within hours, so that memory could not be used to start a
// repeat; the provider identity can, and the normalizer reads both.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");

const prov = (internalName, extra = {}) => ({ internalName, name: internalName, ...extra });
// Server memory as the app builds it: key "<label>|<host>", extract
// latency in msTotal/msSamples.
const mem = (rows) => ({ servers: Object.fromEntries(rows.map(([label, ms, samples = 4]) =>
  [`${O.canonicalServerLabel(label)}|host.example`, { msTotal: ms * samples, msSamples: samples }])) });

test("an entry from the old build (plain URL) still reads back", () => {
  const e = O.rememberedSourceEntry("https://cdn.example.net/play?id=1&t=sig");
  assert.equal(e.host, "cdn.example.net");
  assert.equal(e.url, "https://cdn.example.net/play?id=1&t=sig");
  assert.equal(e.provider, "");
});

test("the new entry keeps provider, host and time", () => {
  // v1.8.47 supersedes the exact shape: the entry also carries the raw
  // URL, the kind and the quality, so a repeat play can replay it
  // without running a search first.
  const e = O.rememberedSourceEntry({ url: "https://www.faselhd.tv/x",
    host: "faselhd.tv", provider: "Faselhd", at: 42 });
  assert.deepEqual(e, { url: "https://www.faselhd.tv/x",
    host: "faselhd.tv", provider: "Faselhd", at: 42,
    rawUrl: "", kind: "", quality: 0 });
});

test("junk in storage is not a remembered source", () => {
  for (const v of [null, undefined, "", 0, {}, { url: "" }, [], "not a url"])
    assert.equal(O.rememberedSourceEntry(v), null, JSON.stringify(v));
});

test("rememberHostOf strips www and survives junk", () => {
  assert.equal(O.rememberHostOf("https://www.mycima.io/watch/1"), "mycima.io");
  assert.equal(O.rememberHostOf("nonsense"), "");
  assert.equal(O.rememberHostOf(undefined), "");
});

test("speed class: measured fast, measured slow, or unknown", () => {
  const m = mem([["Fast", 900], ["Slow", 12000]]);
  assert.equal(O.providerSpeedClass(m, "Fast").cls, 0);
  assert.equal(O.providerSpeedClass(m, "Slow").cls, 2);
  assert.equal(O.providerSpeedClass(m, "Never").cls, 1);
  // One sample is not a measurement.
  assert.equal(O.providerSpeedClass(mem([["Once", 200, 1]]), "Once").cls, 1);
  assert.equal(O.providerSpeedClass(null, "Anything").cls, 1);
  // The reported ms is the average this machine actually saw.
  assert.equal(O.providerSpeedClass(m, "Fast").ms, 900);
});

test("the remembered source is pinned first, then fast, then unknown, then slow", () => {
  const list = [prov("SlowOne"), prov("Unknown"), prov("FastOne"), prov("Remembered")];
  const memory = mem([["SlowOne", 12000], ["FastOne", 800]]);
  const out = O.planProviderOrder(list, { remembered: { provider: "remembered" }, memory });
  assert.deepEqual(out.map((p) => p.internalName),
    ["Remembered", "FastOne", "Unknown", "SlowOne"]);
  // The caller's array is never mutated.
  assert.deepEqual(list.map((p) => p.internalName),
    ["SlowOne", "Unknown", "FastOne", "Remembered"]);
});

test("with no memory the caller's order is kept", () => {
  const list = [prov("A"), prov("B"), prov("C")];
  assert.deepEqual(O.planProviderOrder(list, {}).map((p) => p.internalName), ["A", "B", "C"]);
  assert.deepEqual(O.planProviderOrder(list, { remembered: { provider: "Z" } })
    .map((p) => p.internalName), ["A", "B", "C"]);
  // Stable for equal classes: the original relative order survives.
  const m = mem([["A", 500], ["C", 500]]);
  assert.deepEqual(O.planProviderOrder(list, { memory: m }).map((p) => p.internalName),
    ["A", "C", "B"]);
});

test("ordering never changes the number of lanes", () => {
  const list = [prov("A"), prov("B"), prov("C"), prov("D")];
  for (const opts of [{}, { memory: mem([["D", 100]]) },
      { remembered: { provider: "C" } }])
    assert.equal(O.planProviderOrder(list, opts).length, list.length);
  assert.deepEqual(O.planProviderOrder([], { remembered: { provider: "A" } }), []);
});

test("the first valid candidate plays at once, a dub still gets its grace", () => {
  // One candidate is enough, and 40ms is the whole wait.
  assert.equal(O.huntShouldStop({ count: 1, dubReady: true, elapsedMs: 40 }), true);
  assert.equal(O.huntShouldStop({ count: 1, dubReady: true, elapsedMs: 39 }), false);
  // Nothing found: keep hunting.
  assert.equal(O.huntShouldStop({ count: 0, dubReady: true, elapsedMs: 9000 }), false);
  // A chosen dub that has not appeared yet gets 450ms, then starts anyway.
  assert.equal(O.huntShouldStop({ count: 2, dubReady: false, elapsedMs: 200 }), false);
  assert.equal(O.huntShouldStop({ count: 2, dubReady: false, elapsedMs: 450 }), true);
  // The old two-second wait for a single candidate is gone.
  assert.equal(O.huntShouldStop({ count: 1, dubReady: true, elapsedMs: 2000 }), true);
});

test("the hunt uses the one provider order and remembers the winner", () => {
  assert.ok(main.includes("ORCH.planProviderOrder(providers,"), "hunt does not use the plan");
  assert.ok(main.includes("memory: serverMemory()"), "plan is not fed the measured memory");
  assert.ok(!main.includes("ORCH.orderProvidersForTitle("),
    "two ordering paths in main.js: keep one");
  // v1.8.47: rememberSource also takes the winning candidate, so the
  // entry can be replayed without a search.
  const remember = main.slice(main.indexOf("function rememberSource(item, episode, url, provider, rawUrl, cand)"),
    main.indexOf("// ---------- candidate cache"));
  assert.ok(remember.length > 200 || remember.includes("provider: provider ||"),
    "rememberSource slice failed");
  assert.ok(main.includes("provider: provider || prev?.provider || \"\""),
    "the winning provider is not stored");
  assert.ok(main.includes("rememberSource(item, opts.episode, url,"),
    "the playing event does not remember the winner");
});

test("ranking still receives a URL string, not the new entry object", () => {
  assert.ok(main.includes("const rememberedSource = (item, episode) => rememberedEntry(item, episode)?.url || \"\""));
  assert.ok(main.includes("rememberedSource(item, episode), { item, episode }"));
});

test("the app's own TTFF numbers reach the copyable log", () => {
  assert.ok(/logEvent\(`ttff total=\$\{r\.total\}ms/.test(main),
    "ttff is not logged where the user can copy it");
  const at = main.indexOf("logEvent(`ttff total=");
  const line = main.slice(at, at + 400);
  assert.ok(!/\$\{[^}]*url/i.test(line), "ttff log line may carry a URL");
  assert.ok(line.includes("host="), "ttff log line lost the host field");
});

test("orchestrator exports the v1.8.61 policies", () => {
  for (const name of ["rememberHostOf", "rememberedSourceEntry",
      "providerSpeedClass", "planProviderOrder", "huntShouldStop"])
    assert.equal(typeof O[name], "function", `${name} not exported`);
});
