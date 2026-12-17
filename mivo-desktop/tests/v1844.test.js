// v1.8.44: Arabic providers first, foreign providers after.
//
// His words: always give the Arabic providers priority, not the foreign
// ones without translation. The group order is the first key in both
// places that order sources - the hunt's provider lanes and the
// candidate ranking - and the per-machine measured speed and the
// remembered winner order sources *inside* a group, never across it.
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
  assert.equal(R.groupRank("Faselhd"), 0);
  for (const name of ["HiAnime", "AnimeGG", "GogoAnime", "Reanime", "SuperStream",
      "SomeAddon", "", null, undefined])
    assert.equal(R.providerGroup(name), "foreign", String(name));
  for (const name of foreignInTable)
    assert.equal(R.groupRank(name), 1, `${name} should be foreign`);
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

test("an Arabic source outranks a foreign one at equal quality", () => {
  const rank = ranker();
  const out = rank([cand("HiAnime"), cand("Faselhd"), cand("GogoAnime"), cand("Wecima")], "", null, "");
  assert.deepEqual(out.map((c) => c.source), ["Faselhd", "Wecima", "HiAnime", "GogoAnime"]);
});

test("a chosen dub still wins over the group order (audio ordering untouched)", () => {
  const rank = ranker();
  const out = rank([cand("Faselhd"), cand("HiAnime", { audioLang: "ar" })], "", null, "ar");
  assert.equal(out[0].source, "HiAnime", "his chosen dub must still play first");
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

test("hunt lanes put the Arabic group first, whatever is remembered", () => {
  const list = [prov("HiAnime"), prov("GogoAnime"), prov("Faselhd"), prov("Wecima")];
  const out = O.planProviderOrder(list, {
    remembered: { provider: "HiAnime" },           // a foreign winner
    groupOf: (n) => R.groupRank(n) });
  assert.deepEqual(out.map((p) => p.internalName), ["Faselhd", "Wecima", "HiAnime", "GogoAnime"]);
  assert.equal(out.length, list.length, "the lane count must not change");
});

test("inside the Arabic group the remembered winner goes first", () => {
  const list = [prov("Faselhd"), prov("Wecima"), prov("MyCimaProvider"), prov("HiAnime")];
  const out = O.planProviderOrder(list, {
    remembered: { provider: "mycimaprovider" },
    groupOf: (n) => R.groupRank(n) });
  assert.deepEqual(out.map((p) => p.internalName),
    ["MyCimaProvider", "Faselhd", "Wecima", "HiAnime"]);
});

test("measured speed orders within the group, never across it", () => {
  const list = [prov("Faselhd"), prov("Wecima"), prov("HiAnime")];
  const memory = { servers: {
    [`${O.canonicalServerLabel("Wecima")}|h`]: { msTotal: 800 * 4, msSamples: 4 },
    [`${O.canonicalServerLabel("HiAnime")}|h`]: { msTotal: 300 * 4, msSamples: 4 } } };
  const out = O.planProviderOrder(list, { memory, groupOf: (n) => R.groupRank(n) });
  // Wecima is measured fastest inside Arabic; HiAnime is faster still
  // but foreign, so it stays last.
  assert.deepEqual(out.map((p) => p.internalName), ["Wecima", "Faselhd", "HiAnime"]);
});

test("no group function means the caller's order survives", () => {
  const list = [prov("HiAnime"), prov("Faselhd")];
  assert.deepEqual(O.planProviderOrder(list, {}).map((p) => p.internalName),
    ["HiAnime", "Faselhd"]);
});

// ---------- wiring ----------
test("the app passes the one group policy to both ordering paths", () => {
  assert.ok(main.includes("groupOf: (name) => (window.MivoRanking?.groupRank"));
  assert.ok(main.includes("groupRank: (name) => (window.MivoRanking?.groupRank"));
  // One list, in ranking.js, not a name test buried in main.js.
  assert.ok(!/ARABIC_PROVIDERS|groupRank\s*=\s*\(/.test(main),
    "a second provider-group list appeared in main.js");
});
