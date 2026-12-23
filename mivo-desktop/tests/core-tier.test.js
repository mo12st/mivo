// The core tier (v1.8.53): a small fixed head of sources that is almost
// certain to carry the title, ahead of a wide pool, with a per-core
// circuit breaker so a walled core loses its slot instead of making the
// user wait on it.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const R = require("../src/ranking.js");

const P = (n) => ({ internalName: n, name: n });

test("the tier is foreign clean for film/series and Miruro-led for anime", () => {
  assert.deepEqual(R.CORE_TIER.film, ["SFlix", "HydraHD"]);
  assert.deepEqual(R.CORE_TIER.anime, ["Miruro", "AniWatch", "Anikoto"]);
});

test("MyCima is deliberately not a core while its search shape is unsettled", () => {
  const all = [...R.CORE_TIER.film, ...R.CORE_TIER.anime].map((n) => n.toLowerCase());
  assert.ok(!all.includes("mycimaprovider"));
  assert.ok(!all.includes("mycima"));
});

test("every core name exists in the engine's provider table", () => {
  const rs = fs.readFileSync(path.join(__dirname, "../src-tauri/src/lib.rs"), "utf8");
  const internals = [...rs.matchAll(/internal: "([^"]+)"/g)].map((m) => m[1].toLowerCase());
  for (const n of [...R.CORE_TIER.film, ...R.CORE_TIER.anime])
    assert.ok(internals.includes(n.toLowerCase()), `${n} is not in PROVIDERS`);
});

test("coreTierOf is case-insensitive and kind-aware", () => {
  assert.equal(R.coreTierOf("SFlix"), "film");
  assert.equal(R.coreTierOf("sflix"), "film");
  assert.equal(R.coreTierOf("Akwam"), null);
  assert.equal(R.coreTierOf("AniWatch", { anime: true }), "anime");
  assert.equal(R.coreTierOf("anikoto", { anime: true }), "anime");
  assert.equal(R.coreTierOf("AniWatch", { anime: false }), null);
  assert.equal(R.coreTierOf("SFlix", { anime: true }), null);
  assert.equal(R.coreTierOf("Faselhd", { anime: false }), null);
  assert.equal(R.coreTierOf("", {}), null);
});

test("planCoreOrder heads the hunt and keeps everyone else in order", () => {
  const list = [P("Wecima"), P("Faselhd"), P("SFlix"), P("EgyBest"), P("HydraHD")];
  const plan = R.planCoreOrder(list, {}, { anime: false });
  assert.deepEqual(plan.order.map((p) => p.internalName),
    ["SFlix", "HydraHD", "Wecima", "Faselhd", "EgyBest"]);
  assert.deepEqual(plan.cores, ["SFlix", "HydraHD"]);
  assert.deepEqual(plan.demoted, []);
  assert.equal(plan.order.length, list.length, "nobody is dropped");
});

test("an anime hunt heads with the anime cores in declared order", () => {
  const list = [P("Anikoto"), P("Akwam"), P("AniWatch"), P("Miruro")];
  const plan = R.planCoreOrder(list, {}, { anime: true });
  assert.deepEqual(plan.order.map((p) => p.internalName),
    ["Miruro", "AniWatch", "Anikoto", "Akwam"]);
});

test("a missing core is simply absent, never invented", () => {
  const plan = R.planCoreOrder([P("Wecima"), P("Faselhd")], {}, { anime: false });
  assert.deepEqual(plan.cores, []);
  assert.deepEqual(plan.order.map((p) => p.internalName), ["Wecima", "Faselhd"]);
});

test("one hard fail does not demote; the second does, and the next source takes the slot", () => {
  let st = {};
  st = R.recordCoreOutcome(st, "SFlix", "hard");
  assert.equal(R.coreBreakerOpen(st, "SFlix"), false);
  const still = R.planCoreOrder([P("Wecima"), P("SFlix")], st, { anime: false });
  assert.deepEqual(still.order.map((p) => p.internalName), ["SFlix", "Wecima"]);

  st = R.recordCoreOutcome(st, "SFlix", "hard");
  assert.equal(R.coreBreakerOpen(st, "SFlix"), true);
  const after = R.planCoreOrder([P("Wecima"), P("SFlix")], st, { anime: false });
  assert.deepEqual(after.order.map((p) => p.internalName), ["Wecima", "SFlix"]);
  assert.deepEqual(after.demoted, ["SFlix"]);
});

test("an answer of any kind clears the breaker", () => {
  let st = R.recordCoreOutcome({}, "SFlix", "hard");
  st = R.recordCoreOutcome(st, "SFlix", "soft");
  assert.equal(R.coreBreakerOpen(st, "SFlix"), false);
  assert.equal(st.sflix.fails, 0);
  st = R.recordCoreOutcome(R.recordCoreOutcome({}, "SFlix", "hard"), "SFlix", "ok");
  assert.equal(R.coreBreakerOpen(st, "SFlix"), false);
});

test("recordCoreOutcome never mutates the state it was given", () => {
  const before = R.recordCoreOutcome({}, "SFlix", "hard");
  const snapshot = JSON.stringify(before);
  R.recordCoreOutcome(before, "SFlix", "hard");
  assert.equal(JSON.stringify(before), snapshot);
});

test("the breaker is per core, not shared", () => {
  let st = R.recordCoreOutcome(R.recordCoreOutcome({}, "AniWatch", "hard"), "AniWatch", "hard");
  assert.equal(R.coreBreakerOpen(st, "AniWatch"), true);
  assert.equal(R.coreBreakerOpen(st, "Anikoto"), false);
  const plan = R.planCoreOrder([P("Anikoto"), P("AniWatch"), P("Anime4up")], st, { anime: true });
  assert.deepEqual(plan.order.map((p) => p.internalName), ["Anikoto", "AniWatch", "Anime4up"]);
  assert.deepEqual(plan.demoted, ["AniWatch"]);
});

test("the hunt wires the tier, the breaker and the outcome recording", () => {
  const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
  assert.ok(/let coreBreaker = \{\};/.test(main), "session breaker state exists");
  assert.ok(/MivoRanking\.planCoreOrder\(providers, coreBreaker/.test(main), "the hunt heads with the cores");
  assert.ok(/MivoRanking\.recordCoreOutcome\(coreBreaker,\s*\n?\s*prov\.internalName/.test(main), "core outcomes are recorded");
  assert.ok(/\{ anime: animeTitle \}/.test(main), "the tier is chosen by what is being hunted");
});

test("the two source fixes that the tier depends on are in the table", () => {
  const rs = fs.readFileSync(path.join(__dirname, "../src-tauri/src/lib.rs"), "utf8");
  // v1.8.185: the order reversed on 2026-12-24, measured. /?keyword={q}
  // now answers with the site's own front page and /?s={q} with the real
  // results, so the shape that answers today goes first. Both shapes stay
  // listed, and a page that declares itself canonical to the site root is
  // rejected as a search result rather than parsed.
  assert.ok(/internal: "GogoAnime"[\s\S]{0,200}search: &\["\/\?s=\{q\}", "\/\?keyword=\{q\}"\]/.test(rs),
    "GogoAnime searches by the shape that answers today first");
  assert.ok(/fn search_page_is_home\(html: &str\) -> bool/.test(rs),
    "a template that answers with the home page is a failure, not rows");
  assert.ok(!rs.includes('internal: "MyCimaProvider"'),
    "v1.8.107: Arabic sources removed entirely, not last resort");
});
