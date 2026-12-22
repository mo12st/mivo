// Behavioral harness: run real logic and measure outcomes.
//
// This is deliberately not a source-text checker. Cases execute functions,
// classify wrong-work outcomes as immediate failures, and require same-session
// frame/log evidence before a Windows result can be called proven.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoBehavioralHarness = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function createHarness(options = {}) {
    const now = typeof options.now === "function" ? options.now : () => Date.now();
    const cases = [];

    function add(name, run, meta = {}) {
      if (!name || typeof run !== "function") throw new TypeError("harness case needs name and function");
      cases.push({ name: String(name), run, meta });
      return api;
    }

    async function runOne(testCase) {
      const startedAt = now();
      try {
        const value = await testCase.run();
        const failed = value === false || value?.ok === false || value?.decision === "reject"
          || value?.wrongWork === true;
        return {
          name: testCase.name,
          status: failed ? "FAIL" : "PASS",
          durationMs: Math.max(0, now() - startedAt),
          value,
          error: null,
          meta: testCase.meta,
        };
      } catch (error) {
        return {
          name: testCase.name,
          status: "FAIL",
          durationMs: Math.max(0, now() - startedAt),
          value: null,
          error: String(error?.message || error),
          meta: testCase.meta,
        };
      }
    }

    async function runAll() {
      const startedAt = now();
      const results = [];
      for (const testCase of cases) results.push(await runOne(testCase));
      const passed = results.filter((r) => r.status === "PASS").length;
      return {
        ok: passed === results.length,
        total: results.length,
        passed,
        failed: results.length - passed,
        durationMs: Math.max(0, now() - startedAt),
        results,
      };
    }

    const api = { add, runAll, cases: () => cases.map((c) => c.name) };
    return api;
  }

  function evaluateIdentityCases(cases, compareIdentity) {
    if (typeof compareIdentity !== "function") throw new TypeError("compareIdentity is required");
    const results = (cases || []).map((testCase) => {
      const comparison = compareIdentity(testCase.requested, testCase.candidate);
      const expected = testCase.expected;
      const wrongWork = expected !== "match" && comparison.decision === "match";
      return {
        name: testCase.name,
        expected,
        actual: comparison.decision,
        status: comparison.decision === expected && !wrongWork ? "PASS" : "FAIL",
        wrongWork,
        conflicts: comparison.conflicts || [],
        missing: comparison.missing || [],
        confidence: comparison.confidence,
      };
    });
    const passed = results.filter((r) => r.status === "PASS").length;
    return {
      ok: passed === results.length,
      total: results.length,
      passed,
      failed: results.length - passed,
      wrongWorkFailures: results.filter((r) => r.wrongWork).length,
      results,
    };
  }

  function validateWindowsEvidence(evidence = {}) {
    const missing = [];
    for (const key of ["version", "commit", "sessionId", "framePath", "logPath", "frameSessionId", "logSessionId"]) {
      if (!String(evidence[key] || "").trim()) missing.push(key);
    }
    const sessionId = String(evidence.sessionId || "").trim();
    if (String(evidence.frameSessionId || "").trim() !== sessionId || !sessionId) {
      missing.push("frame-same-session");
    }
    if (String(evidence.logSessionId || "").trim() !== sessionId || !sessionId) {
      missing.push("log-same-session");
    }
    if (!Number.isFinite(evidence.durationMs) || evidence.durationMs < 0) missing.push("durationMs");
    return {
      status: missing.length ? "UNVERIFIED" : "PASS",
      ok: missing.length === 0,
      missing,
      note: missing.length
        ? "CI or local tests alone do not prove the Windows/device result."
        : "Same-session frame and log evidence supplied.",
    };
  }

  return { createHarness, evaluateIdentityCases, validateWindowsEvidence };
});
