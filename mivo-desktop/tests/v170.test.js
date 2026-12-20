// v1.7.0: his screenshots — Gladiator 30s/48 sources/no stream,
// anime cast as three initials, and Bittersweet's "Edward" (the
// Egyptian actor, a mononym credit) wearing Edward I's painting
// while the modal hung on "Loading characters…".
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const rust = fs.readFileSync(
  path.join(__dirname, "../src-tauri/src/lib.rs"), "utf8");

test("mononym cast credits never resolve against Wikipedia", () => {
  assert.equal(ORCH.castLookupEligible("Edward"), false);
  assert.equal(ORCH.castLookupEligible("Ahmed Helmy"), true);
  assert.equal(ORCH.castLookupEligible("Mamoru Miyano"), true);
  assert.equal(ORCH.castLookupEligible(""), false);
  // Both layers enforce it, and the photo page must be an actor.
  assert.match(main, /castLookupEligible\(n\)/);
  assert.match(rust, /fn cast_lookup_eligible/);
  assert.match(rust, /is_actor/);
});

test("MAL bios are anime-only; live action never hangs loading", () => {
  assert.equal(ORCH.charBioPlan({ anime: true, name: "Okabe" }), "mal");
  assert.equal(ORCH.charBioPlan({ anime: false, name: "Edward" }), "none");
  assert.equal(ORCH.charBioPlan(
    { anime: false, name: "Ahmed Helmy" }), "wikipedia");
  assert.equal(ORCH.charBioPlan(
    { anime: false, hasBio: true, name: "Edward" }), "keep");
  assert.match(main, /charBioPlan\(\{/);
  // The old unconditional Jikan search for any actor is gone.
  assert.ok(!main.includes("wantsMalBio"));
});

test("cast enrichment falls back and renders richer lists", () => {
  assert.match(main, /charactersViaTvMaze, charactersViaWikidata/);
  assert.match(main, /const richer = list\?\.some/);
  assert.match(main, /"v5\|" \+ normHistId\(item\.id\)/);
  // Photos fetch in parallel, not 24 sequential 5s waits.
  assert.match(rust, /join_all\(jobs\)/);
});

test("Gladiator hunt: onclick servers mined, extraction not abandoned", () => {
  assert.match(rust, /Click-to-load server buttons/);
  assert.match(rust, /onclick_server_buttons_are_extracted/);
  // JS waits 9s for extract_stream instead of discarding chains
  // that finish after the old 5s abandonment.
  const extracts = [...main.matchAll(
    /invoke\("extract_stream"[^)]*\)[^)]*Math\.min\((\d+)/g)];
  // Budget may be hoisted into budgetMs for the extract-fail log
  // line; the 9s cap itself must still be the extract budget.
  const budgets = [...main.matchAll(
    /const budgetMs = Math\.min\((\d+), Math\.max\(5000/g)];
  assert.ok(extracts.length + budgets.length >= 2);
  for (const m of [...extracts, ...budgets]) assert.equal(m[1], "9000");
});
