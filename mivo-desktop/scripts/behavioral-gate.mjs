// The behavioural gate: real functions, real outcomes, exit code.
//
// src/behavioral-harness.js existed and was unit-tested, and nothing ran
// it. A unit test proves the harness can count; it does not prove the
// application's logic still decides correctly. This script runs the
// harness against the real modules and fails the build when a decision
// is wrong, so a play or identity defect stops a release instead of
// shipping green.
//
// Two classes of case, both executing code rather than reading text:
//   1. identity - the wrong-work class: a candidate that must NOT be
//      accepted as the requested work, evaluated through
//      evaluateIdentityCases, where a false match is a hard failure.
//   2. behaviour - real orchestrator functions called with real inputs.
//
// Run: node scripts/behavioral-gate.mjs   (exit 0 pass, 1 fail)

import { createRequire } from "node:module";
import { writeFileSync, mkdirSync } from "node:fs";

const require = createRequire(import.meta.url);
const H = require("../src/behavioral-harness.js");
const W = require("../src/work-identity.js");
const O = require("../src/orchestrator.js");

const outDir = process.argv[2] || "";
const problems = [];

// ---------------------------------------------------------------- identity
const identityCases = [
  {
    name: "same film, two providers, same tmdb id",
    requested: W.canonicalizeWork({ title: "Your Name", type: "movie", year: 2016,
      externalIds: { tmdb: 372058 } }),
    candidate: W.canonicalizeWork({ title: "Kimi no Na wa",
      alternativeTitles: ["Your Name"], type: "film", releaseDate: "2016-08-26",
      tmdbId: 372058 }),
    expected: "match",
  },
  {
    name: "same title, different year (remake)",
    requested: W.canonicalizeWork({ title: "Dune", type: "movie", year: 2021 }),
    candidate: W.canonicalizeWork({ title: "Dune", type: "movie", year: 1984 }),
    expected: "reject",
  },
  {
    name: "right show, wrong season",
    requested: W.canonicalizeWork({ title: "Show", type: "series", year: 2024,
      season: 3, episode: 4 }),
    candidate: W.canonicalizeWork({ title: "Show", type: "series", year: 2024,
      season: 1, episode: 4 }),
    expected: "reject",
  },
  {
    name: "right show, wrong episode",
    requested: W.canonicalizeWork({ title: "Show", type: "series", year: 2024,
      season: 3, episode: 4 }),
    candidate: W.canonicalizeWork({ title: "Show", type: "series", year: 2024,
      season: 3, episode: 5 }),
    expected: "reject",
  },
  {
    name: "missing season evidence is uncertain, never accepted",
    requested: W.canonicalizeWork({ title: "Show", type: "series", year: 2024,
      season: 2, episode: 7 }),
    candidate: W.canonicalizeWork({ title: "Show", type: "series", year: 2024 }),
    expected: "uncertain",
  },
  {
    name: "sequel is not its parent",
    requested: W.canonicalizeWork({ title: "Saga", type: "movie", year: 2020,
      externalIds: { tmdb: 10 } }),
    candidate: W.canonicalizeWork({ title: "Saga Part 2", type: "movie", year: 2022,
      externalIds: { tmdb: 10 } }),
    expected: "reject",
  },
  {
    // Today a differing title rejects even when both sides carry the same
    // external id, so an Arabic-titled entry never matches its English
    // sibling. That is the module's conservative rule, not a settled one:
    // it is an open question for the owner (named in the gate report), and
    // this case pins today's answer so changing it is deliberate.
    name: "same film, same tmdb id, Arabic title vs English title",
    requested: W.canonicalizeWork({ title: "الكثيب: الجزء الثاني", type: "movie",
      year: 2024, externalIds: { tmdb: 693134 } }),
    candidate: W.canonicalizeWork({ title: "Dune: Part Two", type: "movie",
      year: 2024, tmdbId: 693134 }),
    expected: "reject",
  },
];

const identity = H.evaluateIdentityCases(identityCases, W.compareIdentity);
if (!identity.ok) {
  for (const r of identity.results) {
    if (r.status !== "PASS") {
      problems.push(`identity: ${r.name} expected ${r.expected}, got ${r.actual}`
        + (r.wrongWork ? " (WRONG WORK ACCEPTED)" : ""));
    }
  }
}
if (identity.wrongWorkFailures) {
  problems.push(`identity: ${identity.wrongWorkFailures} wrong-work acceptance(s)`);
}

// --------------------------------------------------------------- behaviour
const harness = H.createHarness();

harness.add("fragmentSample: a real fragment is a usable measurement", () => {
  const s = O.fragmentSample({ frag: { stats: { loading: { start: 1000, end: 1500 } } } }, 500000);
  return { ok: s.usable === true && s.ms === 500 && s.impliedKbps === 8000 };
});

harness.add("fragmentSample: missing stats are not a measurement", () => {
  const s = O.fragmentSample({}, 1234);
  return { ok: s.usable === false && s.impliedKbps === 0 };
});

harness.add("clampSeekTarget: never past the end of a real range", () => {
  const t = O.clampSeekTarget(999, 100, [{ start: 0, end: 90 }]);
  return { ok: t <= 90 && t >= 0 };
});

harness.add("audioTrackIndexForLang: picks the Arabic rendition by code", () => {
  const tracks = [{ lang: "en", name: "English" }, { lang: "ar", name: "Arabic" }];
  return { ok: O.audioTrackIndexForLang(tracks, "ar", ["Arabic", "ar"]) === 1 };
});

harness.add("audioTrackIndexForLang: no Arabic rendition means no selection", () => {
  const tracks = [{ lang: "en", name: "English" }, { lang: "fr", name: "French" }];
  return { ok: O.audioTrackIndexForLang(tracks, "ar", ["Arabic", "ar"]) < 0 };
});

harness.add("hlsFailureStage: a segment detail is a segment failure", () => {
  return { ok: O.hlsFailureStage("fragParsingError") === "segment" };
});

const behaviour = await harness.runAll();
for (const r of behaviour.results) {
  if (r.status !== "PASS") problems.push(`behaviour: ${r.name} ${r.error || "returned a failure"}`);
}

// ------------------------------------------------- what "proven" requires
// A Windows result without same-session frame and log evidence must come
// back UNVERIFIED. If this ever returns PASS, the rule that keeps us from
// claiming a device result we do not have has broken.
const evidence = H.validateWindowsEvidence({ version: "1.8.184", commit: "abc123" });
if (evidence.status !== "UNVERIFIED") {
  problems.push(`evidence: missing-evidence result was ${evidence.status}, not UNVERIFIED`);
}

const report = {
  at: new Date().toISOString(),
  identity: { total: identity.total, passed: identity.passed, failed: identity.failed,
    wrongWorkFailures: identity.wrongWorkFailures },
  behaviour: { total: behaviour.total, passed: behaviour.passed, failed: behaviour.failed },
  evidence: { status: evidence.status, missing: evidence.missing },
  ok: problems.length === 0,
  problems,
  // Not gate failures: decisions the gate pins but the owner has not
  // settled. They travel with the report so nobody reads a green run as
  // "every identity rule here is approved".
  openQuestions: [
    "compareIdentity rejects a title difference even when both sides share an"
      + " external id, so an Arabic-titled entry does not match its English"
      + " sibling. Conservative by design or wrong for a bilingual library?",
  ],
};

console.log(`behavioural-gate identity ${identity.passed}/${identity.total}`
  + ` behaviour ${behaviour.passed}/${behaviour.total}`
  + ` evidence=${evidence.status}`);
for (const p of problems) console.log(`  FAIL ${p}`);

if (outDir) {
  try {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(`${outDir}/behavioural-gate.json`, JSON.stringify(report, null, 2));
  } catch { /* the report is a convenience; the exit code is the gate */ }
}

if (problems.length) {
  console.log("BEHAVIOURAL GATE FAILED");
  process.exit(1);
}
console.log("BEHAVIOURAL GATE PASSED");
