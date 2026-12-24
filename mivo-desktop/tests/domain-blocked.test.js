// A 403 or a Cloudflare challenge is a WALL, not a death. Before this,
// every non-200 answer took the 404 path: twelve hours rested (seven days
// when the domain was guessed), and a failure counted toward the dead
// tiers. A provider that works perfectly on his line could be benched for
// a week by one challenge, and from his side that is exactly "the sources
// are dead, the film finds nothing".
//
// The third outcome: `blocked` (403 / 429 / 451 / challenge). Short
// cool-down, no failure counted, and the outcome is stored so a bench can
// be told apart from a death after the fact. The 404 path is untouched.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const ORCH = require(path.join(root, "src", "orchestrator.js"));
const main = fs.readFileSync(path.join(root, "src", "main.js"), "utf8")
  .replace(/\r\n/g, "\n");
const i18n = fs.readFileSync(path.join(root, "src", "i18n.js"), "utf8")
  .replace(/\r\n/g, "\n");

const MIN = 60e3, H = 3600e3, D = 24 * H;

test("a wall is classified blocked, a 404 is still useless, silence is fail", () => {
  assert.equal(ORCH.domainOutcomeFor(403), "blocked");
  assert.equal(ORCH.domainOutcomeFor(429), "blocked");
  assert.equal(ORCH.domainOutcomeFor(451), "blocked");
  assert.equal(ORCH.domainOutcomeFor(0, "Server responded with 403"), "blocked");
  assert.equal(ORCH.domainOutcomeFor(0, "Server responded with 429"), "blocked");
  assert.equal(ORCH.domainOutcomeFor(0, "Just a moment..."), "blocked");
  assert.equal(ORCH.domainOutcomeFor(0, "cf-mitigated: challenge"), "blocked");
  assert.equal(ORCH.domainOutcomeFor(0, "Too Many Requests"), "blocked");
  // The death path is unchanged.
  assert.equal(ORCH.domainOutcomeFor(404), "useless");
  assert.equal(ORCH.domainOutcomeFor(0, "Server responded with 404"), "useless");
  assert.equal(ORCH.domainOutcomeFor(0, "No results"), "useless");
  assert.equal(ORCH.domainOutcomeFor(0, "HTTP 500"), "useless");
  // Never answered at all.
  assert.equal(ORCH.domainOutcomeFor(0, "dns error: failed to lookup"), "fail");
  assert.equal(ORCH.domainOutcomeFor(0, "operation timed out"), "fail");
});

test("blocked rests 15 minutes, not twelve hours, and counts no failure", () => {
  const now = 1_000_000_000_000;
  const s = ORCH.recordDomainHealth({}, "example.com", "blocked", { now });
  const e = s["example.com"];
  assert.equal(e.outcome, "blocked");
  assert.equal(e.fails, 0);
  assert.equal(e.until - now, 15 * MIN);
  // Same domain, a real death afterwards: the failure count starts at 1,
  // it was not carried over from the wall.
  const s2 = ORCH.recordDomainHealth(s, "example.com", "useless", { now: now + MIN });
  assert.equal(s2["example.com"].fails, 1);
  assert.equal(s2["example.com"].outcome, "useless");
  assert.equal(s2["example.com"].until - (now + MIN), 12 * H);
});

test("a guessed domain behind a wall rests an hour, not seven days", () => {
  const now = 2_000_000_000_000;
  const s = ORCH.recordDomainHealth({}, "guess.example", "blocked",
    { now, guessed: true });
  assert.equal(s["guess.example"].until - now, H);
  const dead = ORCH.recordDomainHealth({}, "guess.example", "useless",
    { now, guessed: true });
  assert.equal(dead["guess.example"].until - now, 7 * D);
});

test("repeated walls never climb the dead tiers", () => {
  const now = 3_000_000_000_000;
  let s = {};
  for (let i = 0; i < 6; i++)
    s = ORCH.recordDomainHealth(s, "walled.example", "blocked",
      { now: now + i * H });
  assert.equal(s["walled.example"].fails, 0);
  assert.equal(s["walled.example"].until - (now + 5 * H), 15 * MIN);
});

test("the stored outcome tells a bench from a death", () => {
  const now = 4_000_000_000_000;
  let s = ORCH.recordDomainHealth({}, "a.example", "blocked", { now });
  s = ORCH.recordDomainHealth(s, "b.example", "useless", { now });
  s = ORCH.recordDomainHealth(s, "c.example", "fail", { now });
  s = ORCH.recordDomainHealth(s, "d.example", "ok", { now });
  assert.equal(s["a.example"].outcome, "blocked");
  assert.equal(s["b.example"].outcome, "useless");
  assert.equal(s["c.example"].outcome, "fail");
  assert.equal(s["d.example"].outcome, "ok");
});

test("main.js asks ORCH what the answer was, and never benches a wall as failed", () => {
  assert.match(main, /ORCH\.domainOutcomeFor/);
  // The old two-way split must be gone from the extension hunt.
  assert.doesNotMatch(main,
    /errorKind = \/HTTP \\d\|No results\/i\s*\n\s*\.test\(String\(err\?\.message/);
  // The row says blocked, not "did not respond".
  assert.match(main, /errorKind === "blocked" \? "blocked" : "failed"/);
  assert.match(main, /e\.state === "blocked" \? t\("stBlocked"\)/);
  assert.match(i18n, /stBlocked:"Site refused the request/);
  assert.match(i18n, /stBlocked:"الموقع رفض الطلب/);
});

test("every non-ok answer leaves one domain-outcome line", () => {
  assert.match(main, /domain-outcome host=\$\{ext\.domain\}/);
  assert.match(main, /outcome=\$\{rec\.outcome \|\| outcome\}/);
  assert.match(main, /rest=\$\{Math\.round\(\(\(rec\.until \|\| 0\) - Date\.now\(\)\) \/ 60000\)\}m/);
  assert.equal(typeof ORCH.domainKey, "function");
});
