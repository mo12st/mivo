// v1.8.28: Dec 16 log pass — JSON/HTML probe answers are invalid
// (not inconclusive), proven-dead candidates never rank again,
// manual Google sync inside the consent cooldown answers locally.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const lib = read("src-tauri/src/lib.rs");
const ORCH = require("../src/orchestrator.js");

test("probe: JSON/HTML error page is invalid, not inconclusive", () => {
  // His log: Aniworld 206 application/json, MyCima 200 text/html.
  assert.equal(ORCH.probeVerdict(
    { category: "invalid-response", status: 206, mime: "application/json" },
    { url: "https://h/v.mp4" }).state, "invalid");
  assert.equal(ORCH.probeVerdict(
    { category: "html-response", status: 200, mime: "text/html" },
    { url: "https://h/v.mp4" }).category, "html-response");
  assert.equal(ORCH.probeVerdict(
    { category: "unsupported-manifest" }, { hls: true }).state, "invalid");
  assert.equal(ORCH.probeVerdict(
    { category: "expired-url", status: 410 }, {}).state, "invalid");
});

test("probe: empty evidence and missing-session stay inconclusive", () => {
  assert.equal(ORCH.probeVerdict(null, { url: "https://h/v.mp4" }).state,
    "inconclusive");
  assert.equal(ORCH.probeVerdict({}, { url: "https://h/v.mp4" }).state,
    "inconclusive");
  assert.equal(ORCH.probeVerdict(
    { category: "missing-session", status: 403 }, {}).state, "inconclusive");
});

test("probe: real media evidence validates", () => {
  assert.equal(ORCH.probeVerdict({ category: "ok" },
    { url: "https://h/v.mp4" }).state, "validated");
  assert.equal(ORCH.probeVerdict({ bytes: 10 * 1024 * 1024 },
    { url: "https://h/v.mp4" }).state, "validated");
  assert.equal(ORCH.probeVerdict(
    { variants: [{ height: 720 }] }, { hls: true }).verifiedQuality, 720);
});

test("rust probe classifies instead of returning empty evidence", () => {
  assert.ok(lib.includes("category: Option<String>"));
  assert.ok(lib.includes('SizeProbe::classified("html-response"'));
  assert.ok(lib.includes('SizeProbe::classified("invalid-response"'));
  assert.ok(lib.includes("classify_proxy_body(&head)"));
  assert.ok(lib.includes('"Range", "bytes=0-2047"'));
});

test("proven-dead candidates never rank or count as ready again", () => {
  assert.ok(main.includes("function markCandidateFailed(cand, category)"));
  assert.ok(main.includes("markCandidateFailed(cand, verdict.category)"));
  assert.ok(main.includes("markCandidateFailed(cand, real)"));
  assert.ok(main.includes("prep-invalid provider="));
  // rankCandidates filters non-transient failureCategory
  // non-transient filtering now lives in ranking.js; tests/ranking.test.js proves it.
  assert.ok(main.includes("!candidateExpired(c) && !c.failureCategory"));
  assert.equal(ORCH.isNonTransientFailure("invalid-response"), true);
  assert.equal(ORCH.isNonTransientFailure("html-response"), true);
});

test("manual sync inside consent cooldown answers locally", () => {
  const now = 1_000_000_000;
  const state = { consentNeeded: true, consentAt: now - 13_000,
    consentAccount: "google:abc", consentEmail: "a@b.c" };
  const gate = ORCH.syncConsentGate(state, ["google:abc", "a@b.c"], true, now);
  assert.equal(gate.allowed, false);
  assert.equal(gate.reason, "manual-cooldown");
  // v1.8.28: no time expiry — blocked until Reconnect/account change.
  assert.equal(ORCH.syncConsentGate(state, ["google:abc"], true,
    now + 6 * 60 * 1000).allowed, false);
  // A different account is never cooled down by the previous one.
  assert.equal(ORCH.syncConsentGate(state, ["google:xyz", "x@y.z"], true, now).allowed, true);
  // No consent failure recorded: manual always allowed.
  assert.equal(ORCH.syncConsentGate({}, ["google:abc"], true, now).allowed, true);
  // Auto sync still gated by account alias, unchanged.
  assert.equal(ORCH.syncConsentGate(state, ["google:abc"], false, now).allowed, false);
  assert.ok(main.includes('gate.reason === "manual-cooldown"'));
  assert.ok(main.includes("consentAt: Date.now()"));
});

test("the version is one number in package.json, tauri.conf.json and Cargo.toml", () => {
  // Pinning the literal here meant every version bump turned the prebuild
  // gate red and blocked the release (1.8.145 and 1.8.146 both died on
  // this). The invariant is that the three files agree, not that they say
  // any particular number.
  const fs = require("node:fs"), path = require("node:path");
  const at = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
  const pkg = JSON.parse(at("package.json")).version;
  const conf = JSON.parse(at("src-tauri/tauri.conf.json")).version;
  const cargo = /\[package\][\s\S]*?\nversion = "([^"]+)"/.exec(at("src-tauri/Cargo.toml"))[1];
  assert.match(pkg, /^\d+\.\d+\.\d+$/);
  assert.equal(conf, pkg);
  assert.equal(cargo, pkg);
});
