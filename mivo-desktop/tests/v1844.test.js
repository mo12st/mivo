// v1.8.44: FOREIGN providers first, Arabic providers LAST.
//
// His words: "Arabic goes last, because most Arabic providers are not
// reliable" - which replaces the Arabic-first instruction he gave
// earlier the same evening. The classification stays factual (the
// provider table's own language column); only the ORDER is policy. The
// group order is the first key in both places that order sources - the
// hunt's provider lanes and the candidate ranking - and the per-machine
// measured speed and the remembered winner order sources *inside* a
// group, never across it.
//
// Basis, so the list can be corrected: every provider in
// src-tauri/src/lib.rs declares its own language ("ar" | "en"). The
// Arabic list in ranking.js is exactly the providers that table marks
// as "ar"; the first test fails if the two ever disagree, so a new
// provider cannot silently land in the wrong group. Anything not
// listed is foreign (HiAnime, AnimeGG, GogoAnime, Reanime,
// SuperStream).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const R = require("../src/ranking.js");
const O = require("../src/orchestrator.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const lib = read("src-tauri/src/lib.rs");
const main = read("src/main.js");

const arabicInTable = [...lib.matchAll(
  /internal: "([^"]+)", name: "[^"]*", language: "([a-z]{2})"/g)]
  .filter((m) => m[2] === "ar").map((m) => m[1].toLowerCase());
const foreignInTable = [...lib.matchAll(
  /internal: "([^"]+)", name: "[^"]*", language: "([a-z]{2})"/g)]
  .filter((m) => m[2] !== "ar").map((m) => m[1].toLowerCase());

test("the Arabic list is the provider table's own language field", () => {
  assert.ok(arabicInTable.length >= 15, `only ${arabicInTable.length} Arabic providers parsed`);
  const listed = new Set(R.ARABIC_PROVIDERS);
  for (const name of arabicInTable)
    assert.ok(listed.has(name), `${name} is language "ar" in the table but not in the Arabic list`);
  for (const name of listed)
    assert.ok(arabicInTable.includes(name), `${name} is listed Arabic but the table does not say "ar"`);
});

test("group lookup: Arabic in, everything else foreign, case-insensitive", () => {
  assert.equal(R.providerGroup("Faselhd"), "ar");
  assert.equal(R.providerGroup("  WECIMA "), "ar");
  assert.equal(R.providerGroup("TopCinema"), "ar");
  // The policy rank is the opposite of the classification: Arabic last.
  assert.equal(R.groupRank("Faselhd"), 1);
  assert.equal(R.groupRank("HiAnime"), 0);
  for (const name of ["HiAnime", "AnimeGG", "GogoAnime", "Reanime", "SuperStream",
      "SomeAddon", "", null, undefined])
    assert.equal(R.providerGroup(name), "foreign", String(name));
  for (const name of foreignInTable)
    assert.equal(R.groupRank(name), 0, `${name} should be foreign, and go first`);
});

// ---------- candidate ranking ----------
const cand = (source, extra = {}) => ({
  url: `https://${source.toLowerCase()}.example/v.mp4`, rawUrl: `https://${source.toLowerCase()}.example/v.mp4`,
  kind: "direct", source, label: source, native: true, qualityNum: 1080,
  order: 1, audioLang: "original", ...extra });

const ranker = (deps = {}) => R.createRanking({
  visible: (l) => l,
  isNonTransientFailure: () => false,
  qScore: () => 0,
  serverScore: () => 0,
  dubMatch: () => false,
  audioKind: (c) => c.audioLang || "original",
  formatPenalty: () => 0,
  interleaveByHost: null,
  hostOf: (c) => (c.source || "").toLowerCase(),
  ...deps,
}).rankCandidates;

test("a foreign source outranks an Arabic one at equal quality", () => {
  const rank = ranker();
  const out = rank([cand("Faselhd"), cand("HiAnime"), cand("Wecima"), cand("GogoAnime")], "", null, "");
  assert.deepEqual(out.map((c) => c.source), ["HiAnime", "GogoAnime", "Faselhd", "Wecima"]);
});

test("a dub in settings never beats the original audio", () => {
  // v1.8.44: a dub is only ever chosen in the player. The dub candidate
  // here is Arabic, so this also proves a dub cannot ride the provider
  // group order past an original track.
  const rank = ranker();
  const out = rank([cand("HiAnime"), cand("Faselhd", { audioLang: "ar" })], "", null, "ar");
  assert.equal(out[0].source, "HiAnime", "the original track must rank first");
  assert.equal(out[1].source, "Faselhd");
});

test("inside the Arabic group quality and validation still decide", () => {
  const rank = ranker({ qScore: (c) => (c.source === "Wecima" ? 100 : 0) });
  const out = rank([cand("Faselhd"), cand("Wecima")], "", null, "");
  assert.equal(out[0].source, "Wecima");
  const prepared = rank([cand("Faselhd"), cand("Wecima", { validationState: "prepared" })], "", null, "");
  assert.equal(prepared[0].source, "Wecima");
});

// ---------- hunt lane order ----------
const prov = (internalName) => ({ internalName, name: internalName });

test("hunt lanes put the foreign group first, whatever is remembered", () => {
  const list = [prov("Faselhd"), prov("Wecima"), prov("HiAnime"), prov("GogoAnime")];
  const out = O.planProviderOrder(list, {
    remembered: { provider: "Faselhd" },           // an Arabic winner
    groupOf: (n) => R.groupRank(n) });
  // The remembered Arabic provider cannot jump ahead of the foreign
  // group; inside the Arabic group it is still first.
  assert.deepEqual(out.map((p) => p.internalName), ["HiAnime", "GogoAnime", "Faselhd", "Wecima"]);
  assert.equal(out.length, list.length, "the lane count must not change");
});

test("inside the Arabic group the remembered winner goes first", () => {
  const list = [prov("Faselhd"), prov("Wecima"), prov("MyCimaProvider"), prov("HiAnime")];
  const out = O.planProviderOrder(list, {
    remembered: { provider: "mycimaprovider" },
    groupOf: (n) => R.groupRank(n) });
  assert.deepEqual(out.map((p) => p.internalName),
    ["HiAnime", "MyCimaProvider", "Faselhd", "Wecima"]);
});

test("measured speed orders within the group, never across it", () => {
  const list = [prov("Faselhd"), prov("Wecima"), prov("HiAnime")];
  const memory = { servers: {
    [`${O.canonicalServerLabel("Wecima")}|h`]: { msTotal: 800 * 4, msSamples: 4 },
    [`${O.canonicalServerLabel("HiAnime")}|h`]: { msTotal: 300 * 4, msSamples: 4 } } };
  const out = O.planProviderOrder(list, { memory, groupOf: (n) => R.groupRank(n) });
  // The foreign provider goes first whatever it measured, and inside
  // the Arabic group the measured-fast one leads.
  assert.deepEqual(out.map((p) => p.internalName), ["HiAnime", "Wecima", "Faselhd"]);
});

test("no group function means the caller's order survives", () => {
  const list = [prov("HiAnime"), prov("Faselhd")];
  assert.deepEqual(O.planProviderOrder(list, {}).map((p) => p.internalName),
    ["HiAnime", "Faselhd"]);
});

// ---------- wiring ----------
test("the app passes the one group policy to both ordering paths", () => {
  // v1.8.53 supersedes the forced default: the group policy is only
  // applied when the user chose "foreign-first", so both paths gate on
  // the setting and still read the one list in ranking.js.
  assert.ok(main.includes('groupOf: (name) => (settings.providerOrder === "foreign-first"'));
  assert.ok(main.includes('groupRank: (name) => (settings.providerOrder === "foreign-first"'));
  // One list, in ranking.js, not a name test buried in main.js.
  assert.ok(!/ARABIC_PROVIDERS|groupRank\s*=\s*\(/.test(main),
    "a second provider-group list appeared in main.js");
});
