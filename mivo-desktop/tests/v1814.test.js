// v1.8.14 dead sources: his Sources sheet was a wall of
// "Site did not respond" rows (Cinemacity, Coflix guessed domain,
// DailymotionProvider guessed domain, …) re-hunted on every Play.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const ORCH = require("../src/orchestrator.js");
const H = 3600e3, D = 24 * H, T0 = 1_700_000_000_000;

test("dead guessed domain rests 30 days, real domain escalates", () => {
  let s = ORCH.recordDomainHealth({}, "coflix.com", "fail",
    { guessed: true, now: T0 });
  assert.ok(ORCH.domainResting(s, "coflix.com", T0 + 29 * D));
  assert.ok(!ORCH.domainResting(s, "coflix.com", T0 + 31 * D));
  s = ORCH.recordDomainHealth({}, "cinemacity.cc", "fail", { now: T0 });
  assert.ok(ORCH.domainResting(s, "cinemacity.cc", T0 + 5 * H));
  assert.ok(!ORCH.domainResting(s, "cinemacity.cc", T0 + 7 * H));
  s = ORCH.recordDomainHealth(s, "cinemacity.cc", "fail",
    { now: T0 + 7 * H });
  assert.ok(ORCH.domainResting(s, "cinemacity.cc", T0 + 7 * H + 23 * H));
  // Answered but unusable rests less than silence.
  s = ORCH.recordDomainHealth({}, "desicinemas.to", "useless", { now: T0 });
  assert.ok(!ORCH.domainResting(s, "desicinemas.to", T0 + 13 * H));
});

test("success clears rest; offline failure records nothing", () => {
  let s = ORCH.recordDomainHealth({}, "coflix.com", "fail",
    { guessed: true, now: T0 });
  s = ORCH.recordDomainHealth(s, "coflix.com", "ok",
    { guessed: true, now: T0 + H });
  assert.ok(!ORCH.domainResting(s, "coflix.com", T0 + H));
  assert.strictEqual(s["coflix.com"].fails, 0);
  const off = ORCH.recordDomainHealth({}, "coflix.com", "fail",
    { guessed: true, now: T0, online: false });
  assert.deepStrictEqual(off, {});
});

test("plan: resting skipped, guessed capped and rotated, proven exempt", () => {
  const exts = [
    { name: "Real", domain: "real.example", guessed: false },
    { name: "Dead", domain: "dead.example", guessed: false },
    ...Array.from({ length: 30 }, (_, i) => ({
      name: `G${i}`, domain: `g${i}.com`, guessed: true })),
    { name: "Proven", domain: "proven.com", guessed: true },
    { name: "NoDom", domain: null, guessed: false },
  ];
  let health = ORCH.recordDomainHealth({}, "dead.example", "fail",
    { now: T0 });
  health = ORCH.recordDomainHealth(health, "proven.com", "ok",
    { guessed: true, now: T0 });
  health = ORCH.recordDomainHealth(health, "g0.com", "useless",
    { guessed: true, now: T0 - 8 * D }); // rest over, recently tried
  const plan = ORCH.planExtensionHunt(exts, health, { now: T0 });
  assert.deepStrictEqual(plan.resting.map((x) => x.name), ["Dead"]);
  assert.ok(plan.run.some((x) => x.name === "Real"));
  assert.ok(plan.run.some((x) => x.name === "Proven"));
  assert.strictEqual(
    plan.run.filter((x) => x.guessed && x.name !== "Proven").length, 24);
  assert.strictEqual(plan.deferred.length, 30 - 24 + 1); // + NoDom
  // Rotation: g0 was tried most recently, so it defers first.
  assert.ok(plan.deferred.some((x) => x.name === "g0".toUpperCase())
    || plan.deferred.some((x) => x.domain === "g0.com"));
});

test("hunt wiring: plan, health recording, dead summary line", () => {
  assert.ok(main.includes("planExtensionHunt(exts, domainHealth(),"));
  assert.ok(main.includes('recordDomain(ext, found || matched || responded ? "ok"'));
  assert.ok(main.includes("mivo.domainHealth.v1"));
  assert.ok(main.includes('countState("failed")'));
  assert.ok(main.includes('t("srcDead")'));
  // Dead states no longer get individual rows.
  assert.ok(main.includes("entries.filter((e) => e.state in order)"));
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
