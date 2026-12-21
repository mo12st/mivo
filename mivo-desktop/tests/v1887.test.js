// v1.8.87 — strict six-rule compliance batch, behavioural where it counts:
//  rule 3: discovery commits inside the 3s ceiling, not at 8.5s;
//  rule 2: every subtitle service's tracks merge, none hidden;
//  rule 4: the one calm shell is up from the press on cache paths too.
// No PASS is claimed for any rule from these tests: clean frame and
// 3s on Mostafa's PC/network remain his frame + ttff verdict.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../src/orchestrator.js");
const RULES = require("../src/playback-rules.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const main = read("src/main.js");

test("rule 3: a stream in hand commits at target-reserve, inside the ceiling", () => {
  const early = O.startDeadlinePlan({ elapsedMs: 1400, stage: "discoveryStart",
    haveStream: true, remainingCandidates: 1 });
  assert.equal(early.action, "continue");
  const at = O.startDeadlinePlan({ elapsedMs: 1500, stage: "discoveryStart",
    haveStream: true, remainingCandidates: 1 });
  assert.equal(at.action, "commit-now");
  assert.equal(at.why, "first-frame-ceiling");
  assert.equal(at.overTarget, false);
});

test("rule 3: no stream in hand never commits to nothing and never gives up early", () => {
  const p = O.startDeadlinePlan({ elapsedMs: 2000, stage: "discoveryStart",
    haveStream: false, remainingCandidates: 1 });
  assert.equal(p.action, "continue");
});

test("rule 3: the race commits a live stream before the ceiling, hunt still behind it", async () => {
  const timers = []; let clock = 0; const events = [];
  let resolveHunt;
  const hunt = new Promise((res) => { resolveHunt = res; });
  const done = O.raceWithDeadline({ hunt,
    live: () => (clock >= 1000 ? [{ id: "c1" }] : []),
    plan: ({ live }) => O.startDeadlinePlan({ elapsedMs: clock,
      stage: "discoveryStart", haveStream: live.length > 0,
      remainingCandidates: 1 }),
    now: () => clock, setTimer: (fn, ms) => timers.push({ fn, ms }),
    onEvent: (e) => events.push({ ...e, clock }) });
  for (const t of [150, 1000, 1500]) {
    clock = t;
    timers.splice(0, timers.length).forEach((x) => x.fn());
  }
  const out = await done;
  assert.deepEqual(out.map((c) => c.id), ["c1"]);
  assert.ok(events.some((e) => e.action === "commit-now" && e.clock <= 1500),
    "commit must happen inside the ceiling reserve, not at 8.5s");
  resolveHunt([{ id: "late" }]); // hunt was never cancelled
});

test("rule 2: tracks from every service merge; duplicates dedupe, distinct stay", () => {
  const merged = RULES.mergeSubHits([
    [{ file_id: 1, release: "A" }, { file_id: 2, release: "B" }],
    [{ file_id: 2, release: "B" }, { download_url: "https://x/s.srt", release: "C" }],
    [],
    [{ release: "D", source: "free" }, { release: "D", source: "free" },
     { release: "D", source: "wyzie" }],
  ]);
  assert.deepEqual(merged.map((h) => h.release), ["A", "B", "C", "D", "D"]);
});

test("rule 2 wiring: subtitle services run in parallel and merge, no fallback chain", () => {
  assert.ok(main.includes("RULES.mergeSubHits(lists)"));
  assert.ok(main.includes("const lists = await Promise.all(jobs);"));
  assert.ok(!main.includes("if (!subs?.length)"),
    "first-non-empty-service chain must be gone");
});

test("rule 4 wiring: shell is up before the cache branches, switches keep their video", () => {
  const auto = main.slice(main.indexOf("async function autoPlay"));
  const shellAt = auto.indexOf("warmShell(item, episode, mode);");
  const cacheAt = auto.indexOf("const cachedUsable");
  assert.ok(shellAt > 0 && shellAt < cacheAt,
    "one calm shell from the press, cache paths included");
  assert.ok(auto.slice(0, cacheAt).includes('if (!$("#p-video"))'),
    "a seamless switch/next episode must not lose its live video");
});

test("rule 4: no bare black frame when a title has no still", () => {
  const css = read("src/styles.css");
  const rule = css.match(/\.pl-start\{[^}]+\}/)[0];
  assert.ok(rule.includes("radial-gradient"), "designed gradient fallback");
  assert.ok(rule.includes("var(--bg"), "theme tokens, not hardcoded black");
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
