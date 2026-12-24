const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8")
  .replace(/\r\n/g, "\n");

test("repository identity normalizes cloudstreamrepo and trailing slash", () => {
  assert.equal(ORCH.normalizeRepoUrl("cloudstreamrepo://Example.com/repo.json/"),
    "https://example.com/repo.json");
  assert.equal(ORCH.normalizeRepoUrl("javascript:alert(1)"), "");
  assert.equal(ORCH.normalizeRepoUrl("not a url"), "");
});

test("malformed index rejected; duplicates keep highest version, unsafe icons dropped", () => {
  assert.equal(ORCH.normalizeRepositoryIndex({ url: "https://x.test/r.json" }).ok, false);
  const r = ORCH.normalizeRepositoryIndex({ name: "R", url: "https://x.test/r.json",
    plugins: [
      { internalName: "A", name: "A", version: 1, iconUrl: "javascript:x" },
      { internalName: "A", name: "A2", version: 3 },
      { name: "no-id" },
    ] }, { now: 1000 });
  assert.equal(r.ok, true);
  assert.equal(r.repo.plugins.length, 1);
  assert.equal(r.repo.plugins[0].version, 3);
  assert.equal(r.rejected, 1);
  assert.equal(r.repo.enabled, true);
});

test("failed or empty refresh keeps last good index with backoff", () => {
  const old = ORCH.normalizeRepositoryIndex({ name: "R",
    url: "https://x.test/r.json",
    plugins: [{ internalName: "A", version: 1 }] }, { now: 1000 }).repo;
  const failed = ORCH.mergeRepositoryRefresh(old, null,
    { now: 2000, error: "offline" });
  assert.equal(failed.plugins.length, 1);
  assert.equal(failed.status, "error");
  assert.equal(failed.lastError, "offline");
  assert.ok(failed.nextRetryAt > 2000);
  const empty = ORCH.mergeRepositoryRefresh(old,
    { name: "R", url: old.url, plugins: [] }, { now: 3000 });
  assert.equal(empty.plugins.length, 1);
  assert.equal(empty.lastError, "empty-index");
  assert.equal(empty.failures, 1);
});

test("good refresh preserves enabled/addedAt and clears health", () => {
  const old = { name: "R", url: "https://x.test/r.json", enabled: false,
    addedAt: 10, updatedAt: 20, failures: 2, lastError: "x",
    plugins: [{ internalName: "A", version: 1 }] };
  const merged = ORCH.mergeRepositoryRefresh(old,
    { name: "R2", url: old.url,
      plugins: [{ internalName: "B", version: 1 }] }, { now: 5000 });
  assert.equal(merged.enabled, false);
  assert.equal(merged.addedAt, 10);
  assert.equal(merged.updatedAt, 5000);
  assert.equal(merged.failures, 0);
  assert.equal(merged.plugins[0].internalName, "B");
});

test("aggregation dedupes across enabled repos and keeps provenance", () => {
  const agg = ORCH.aggregateExtensions([
    { name: "One", url: "https://a.test/r.json", enabled: true,
      plugins: [{ internalName: "A", version: 1 }, { internalName: "B", version: 1 }] },
    { name: "Two", url: "https://b.test/r.json", enabled: true,
      plugins: [{ internalName: "A", version: 5 }] },
    { name: "Off", url: "https://c.test/r.json", enabled: false,
      plugins: [{ internalName: "C", version: 1 }] },
  ]);
  assert.equal(agg.length, 2);
  const a = agg.find((x) => x.internalName === "A");
  assert.equal(a.version, 5);
  assert.equal(a.provenance.length, 2);
  assert.equal(ORCH.repositoryHealth({ enabled: false, plugins: [{}] }), "disabled");
  assert.equal(ORCH.repositoryHealth({ plugins: [], updatedAt: 1 }, 10), "empty");
});

test("main wires registry: disabled excluded from hunt, toggle + bounded refresh", () => {
  assert.match(main, /enabledRepos\(\)\.forEach\(\(repo, repoIdx\)/);
  assert.match(main, /"repo-toggle"/);
  assert.match(main, /ORCH\.mapBounded\(items, 4, fn\)/);
  assert.match(main, /mergeRepositoryRefresh\(old, fetched/);
  assert.match(main, /repositoryHealth\(repo\)/);
});
