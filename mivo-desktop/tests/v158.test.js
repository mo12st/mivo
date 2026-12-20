// v1.5.8 — reliability repair: tier plan actually orders providers,
// home rails not silently hidden, extraction success fixes status,
// embed servers accept any IMDb-carrying id, HLS auto start level.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");
const ORCH = require("../src/orchestrator.js");

test("planServerTiers ranks reliable above degraded, drops nobody", () => {
  const now = Date.now();
  let mem = null;
  for (let i = 0; i < 6; i++)
    mem = ORCH.recordServerMemory(mem, { source: "Good", url: "https://good.example/x.m3u8" },
      "play-ok", { ms: 800, now: now - i * 1000, context: { type: "anime" } }).memory;
  for (let i = 0; i < 6; i++)
    mem = ORCH.recordServerMemory(mem, { source: "Bad", url: "https://bad.example/x.m3u8" },
      "play-fail", { now: now - i * 1000, context: { type: "anime" } }).memory;
  const plan = ORCH.planServerTiers(mem,
    [{ name: "Bad" }, { name: "New" }, { name: "Good" }], { type: "anime" }, now);
  assert.equal(plan.ordered.length, 3);
  assert.equal(plan.ordered[0].name, "Good");
  assert.ok(plan.promising.some((p) => p.name === "Good"));
});

test("tier plan is applied to execution order, not only logged", () => {
  assert.ok(main.includes("providers = [...plan.annotated]"));
  assert.ok(main.includes("tierRank[a.tier]"));
  assert.ok(!main.includes('x.internalName === "Anim3rb" ? 120'));
});

test("home core rails are not cut by hasSignals and dedupe titles", () => {
  assert.ok(!main.includes("const maxRails = hasSignals ? 3 : 5"));
  assert.ok(main.includes("const maxRails = 8"));
  assert.ok(main.includes("railSeen"));
});

test("extraction success updates provider status from no-links", () => {
  assert.ok(main.includes("const extractEmbed = (cand, onFound)"));
  assert.ok(main.includes("onFound?.(direct.length)"));
  assert.ok(main.includes('setStatus(`cur:${prov.internalName}`, prov.name, "found"'));
  assert.ok(main.includes('setStatus(`ext:${ext.internalName}`, ext.name, "found"'));
});

test("embed servers accept prefixed IMDb ids; HLS starts auto", () => {
  assert.ok(main.includes("if (imdbIdOf(item) ||")); // v1.8.137 TMDB-carried too
  assert.ok(main.includes("const id = imdbIdOf(item) || item.id"));
  assert.ok(main.includes("startLevel: -1"));
  assert.ok(!main.includes("startLevel: 0"));
});
