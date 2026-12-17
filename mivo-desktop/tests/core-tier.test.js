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

test("the tier is Akwam for film/series and HiAnime + GogoAnime for anime", () => {
  assert.deepEqual(R.CORE_TIER.film, ["Akwam"]);
  assert.deepEqual(R.CORE_TIER.anime, ["HiAnime", "GogoAnime"]);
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
  assert.equal(R.coreTierOf("Akwam"), "film");
  assert.equal(R.coreTierOf("akwam"), "film");
  assert.equal(R.coreTierOf("HiAnime", { anime: true }), "anime");
  assert.equal(R.coreTierOf("gogoanime", { anime: true }), "anime");
  assert.equal(R.coreTierOf("HiAnime", { anime: false }), null);
  assert.equal(R.coreTierOf("Akwam", { anime: true }), null);
  assert.equal(R.coreTierOf("Faselhd", { anime: false }), null);
  assert.equal(R.coreTierOf("", {}), null);
});

test("planCoreOrder heads the hunt and keeps everyone else in order", () => {
  const list = [P("Wecima"), P("Faselhd"), P("Akwam"), P("EgyBest"), P("MyCimaProvider")];
  const plan = R.planCoreOrder(list, {}, { anime: false });
  assert.deepEqual(plan.order.map((p) => p.internalName),
    ["Akwam", "Wecima", "Faselhd", "EgyBest", "MyCimaProvider"]);
  assert.deepEqual(plan.cores, ["Akwam"]);
  assert.deepEqual(plan.demoted, []);
  assert.equal(plan.order.length, list.length, "nobody is dropped");
});

test("an anime hunt heads with the anime cores in declared order", () => {
  const list = [P("GogoAnime"), P("Akwam"), P("HiAnime"), P("Anime4up")];
  const plan = R.planCoreOrder(list, {}, { anime: true });
  assert.deepEqual(plan.order.map((p) => p.internalName),
    ["HiAnime", "GogoAnime", "Akwam", "Anime4up"]);
});

test("a missing core is simply absent, never invented", () => {
  const plan = R.planCoreOrder([P("Wecima"), P("Faselhd")], {}, { anime: false });
  assert.deepEqual(plan.cores, []);
  assert.deepEqual(plan.order.map((p) => p.internalName), ["Wecima", "Faselhd"]);
});

test("one hard fail does not demote; the second does, and the next source takes the slot", () => {
  let st = {};
  st = R.recordCoreOutcome(st, "Akwam", "hard");
  assert.equal(R.coreBreakerOpen(st, "Akwam"), false);
  const still = R.planCoreOrder([P("Wecima"), P("Akwam")], st, { anime: false });
  assert.deepEqual(still.order.map((p) => p.internalName), ["Akwam", "Wecima"]);

  st = R.recordCoreOutcome(st, "Akwam", "hard");
  assert.equal(R.coreBreakerOpen(st, "Akwam"), true);
  const after = R.planCoreOrder([P("Wecima"), P("Akwam")], st, { anime: false });
  assert.deepEqual(after.order.map((p) => p.internalName), ["Wecima", "Akwam"]);
  assert.deepEqual(after.demoted, ["Akwam"]);
});

test("an answer of any kind clears the breaker", () => {
  let st = R.recordCoreOutcome({}, "Akwam", "hard");
  st = R.recordCoreOutcome(st, "Akwam", "soft");
  assert.equal(R.coreBreakerOpen(st, "Akwam"), false);
  assert.equal(st.akwam.fails, 0);
  st = R.recordCoreOutcome(R.recordCoreOutcome({}, "Akwam", "hard"), "Akwam", "ok");
  assert.equal(R.coreBreakerOpen(st, "Akwam"), false);
});

test("recordCoreOutcome never mutates the state it was given", () => {
  const before = R.recordCoreOutcome({}, "Akwam", "hard");
  const snapshot = JSON.stringify(before);
  R.recordCoreOutcome(before, "Akwam", "hard");
  assert.equal(JSON.stringify(before), snapshot);
});

test("the breaker is per core, not shared", () => {
  let st = R.recordCoreOutcome(R.recordCoreOutcome({}, "HiAnime", "hard"), "HiAnime", "hard");
  assert.equal(R.coreBreakerOpen(st, "HiAnime"), true);
  assert.equal(R.coreBreakerOpen(st, "GogoAnime"), false);
  const plan = R.planCoreOrder([P("GogoAnime"), P("HiAnime"), P("Anime4up")], st, { anime: true });
  assert.deepEqual(plan.order.map((p) => p.internalName), ["GogoAnime", "HiAnime", "Anime4up"]);
  assert.deepEqual(plan.demoted, ["HiAnime"]);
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
  assert.ok(/internal: "GogoAnime"[\s\S]{0,200}search: &\["\/\?keyword=\{q\}", "\/\?s=\{q\}"\]/.test(rs),
    "GogoAnime searches by keyword first");
  assert.ok(/internal: "MyCimaProvider"[\s\S]{0,240}base: "https:\/\/mycima\.fly"/.test(rs),
    "MyCima's live host leads");
});
