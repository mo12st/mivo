// The pool grows itself (v1.8.53): a plugin that has actually played is
// promoted out of the wide pool, the host a search lands on is learned
// when a site moves, and a source measured to hand a direct MP4 gets an
// earlier lane. Every one of these is evidence from outcomes, never a
// guess about quality.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");

const P = (n) => ({ internalName: n, name: n });

test("three playable wins promote a plugin, and it stays promoted", () => {
  let st = {};
  st = O.recordPluginWin(st, "Akwam", { domain: "akwam.ss" });
  assert.equal(st.akwam.wins, 1);
  assert.equal(st.akwam.promoted, false);
  st = O.recordPluginWin(st, "Akwam", {});
  st = O.recordPluginWin(st, "Akwam", {});
  assert.equal(st.akwam.wins, 3);
  assert.equal(st.akwam.promoted, true);
  st = O.recordPluginWin(st, "Akwam", {});
  assert.equal(st.akwam.promoted, true, "promotion never decays on a win");
  assert.equal(st.akwam.domain, "akwam.ss", "the learned domain is kept");
});

test("the store key is case-insensitive, so a caller cannot miss its own record", () => {
  const st = O.recordPluginWin({}, "Akwam", {});
  assert.equal(O.isPromotedSpec(st, "akwam"), false);
  assert.ok(st.akwam, "stored under the normalised key");
  assert.equal(O.recordPluginWin({}, "", {}).constructor, Object);
});

test("recordPluginWin never mutates the store it was given", () => {
  const before = O.recordPluginWin({}, "Akwam", {});
  const snapshot = JSON.stringify(before);
  O.recordPluginWin(before, "Akwam", {});
  assert.equal(JSON.stringify(before), snapshot);
});

test("promoted plugins head the extension pool, order kept inside each group", () => {
  let st = {};
  for (let i = 0; i < 3; i++) st = O.recordPluginWin(st, "B", {});
  const out = O.orderExtensionsByPromotion(
    [P("A"), P("B"), P("C"), P("D")], st);
  assert.deepEqual(out.map((x) => x.internalName), ["B", "A", "C", "D"]);
  assert.equal(out[0].promoted, true);
  assert.equal(out[1].promoted, false);
});

test("a moved site is learned from the host its results actually land on", () => {
  const r = (host) => [{ url: `https://${host}/watch/1` }];
  assert.equal(O.learnedHostFromResults(r("carateen.tv"), "carateen.com"), "carateen.tv");
  assert.equal(O.learnedHostFromResults(r("cimacub.com"), "cimaclub.com"), "cimacub.com");
  assert.equal(O.learnedHostFromResults(r("5tv.rest"), "5tv.com"), "5tv.rest");
});

test("a different site or a file host is not a move of the site", () => {
  const r = (host) => [{ url: `https://${host}/x` }];
  assert.equal(O.learnedHostFromResults(r("other.example"), "carateen.com"), null);
  assert.equal(O.learnedHostFromResults(r("gofile.io"), "carateen.com"), null);
  assert.equal(O.learnedHostFromResults(r("carateen.com"), "carateen.com"), null);
  assert.equal(O.learnedHostFromResults([], "carateen.com"), null);
  assert.equal(O.learnedHostFromResults([{ url: "not a url" }], "carateen.com"), null);
});

test("direct-MP4 counts are per source and case-insensitive", () => {
  let st = O.recordDirectMp4({}, "Akwam");
  st = O.recordDirectMp4(st, "akwam");
  assert.equal(O.directMp4Count(st, "AKWAM"), 2);
  assert.equal(O.directMp4Count(st, "Wecima"), 0);
  assert.equal(O.directMp4Count({}, "Akwam"), 0);
});

test("a measured MP4 source gets an earlier lane, but never ahead of the group", () => {
  const list = [P("Arabic"), P("Foreign")];
  const directOf = (n) => (n === "Arabic" ? 9 : 0);
  const grouped = O.planProviderOrder(list,
    { groupOf: (n) => (n === "Arabic" ? 1 : 0), directOf });
  assert.deepEqual(grouped.map((p) => p.internalName), ["Foreign", "Arabic"],
    "the group still wins over the MP4 signal");
  const sameGroup = O.planProviderOrder([P("A"), P("B")],
    { groupOf: () => 0, directOf: (n) => (n === "B" ? 3 : 0) });
  assert.deepEqual(sameGroup.map((p) => p.internalName), ["B", "A"]);
});

test("the app wires all four: promotion, redirect learning, silent refresh, MP4 lanes", () => {
  const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
  assert.ok(/let pluginSpecStore = store\("mivo-plugin-specs"/.test(main), "spec store exists");
  assert.ok(/recordPluginWin\(pluginSpecStore, ext\.internalName/.test(main), "wins are recorded per plugin");
  assert.ok(/learnedHostFromResults\(results, ext\.domain\)/.test(main), "a moved site is learned from results");
  assert.ok(/refreshRepositories\(\{ silent: true \}\)/.test(main), "the daily refresh is silent");
  assert.ok(/mivo-repos-refreshed-at/.test(main), "the refresh is rate-limited to a day");
  assert.ok(/directOf: \(name\) =>/.test(main), "the MP4 signal reaches the lane order");
  assert.ok(/recordDirectMp4Source\(c\.source \|\| c\.label\)/.test(main), "every family is counted at one funnel");
  assert.ok(/mivo-direct-mp4/.test(main), "the MP4 counts are persisted");
});

test("a win is a stream that played, not a search that answered", () => {
  const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
  // discovery no longer counts anything: a "found" can be a candidate
  // that was filtered out before it ever reached the pool
  assert.ok(!/found > 0 && ORCH\?\.recordPluginWin/.test(main),
    "a search result is not a win");
  assert.ok(/recordExtensionWin\(win\.source \|\| win\.label\)/.test(main),
    "the playing candidate is what counts");
  assert.ok(/const win = opts\.candidates\?\.\[opts\.candIdx\];/.test(main),
    "the win comes from the confirmed attempt, not from discovery");
});

test("playing clears the rejection that last-resort can override", () => {
  const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
  assert.ok(/clearSourceRejection\(win\.source \|\| win\.label\)/.test(main),
    "a source that played is not a rejected source");
  assert.ok(/delete c\.failureCategory/.test(main), "the stamp is removed, not shadowed");
  assert.ok(/c\.validationState = ""/.test(main), "the failed validation state is cleared with it");
  assert.ok(/NATIVE_PROVIDERS\.some\(\(x\) => String\(x\.name/.test(main),
    "curated providers are never promoted as pool entries");
});
