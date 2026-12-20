// v1.8.129: storage-full recovery + SFlix/HydraHD TMDB fallback
// (his log: settings write failed repeatedly; foreign pages
// fetched but no-links on his PC while check env extracted).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const S = require("../src/storage.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");

test("quota: disposable cache pruned, user write retried and saved", () => {
  const data = new Map([["mivo-home-cache", "x".repeat(5000)],
    ["mivo-list", "[1]"]]);
  let quota = 100;
  const io = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      const total = [...data.entries()]
        .filter(([x]) => x !== k).reduce((a, [, y]) => a + y.length, 0);
      if (total + v.length > quota) throw new Error("quota");
      data.set(k, v);
    },
    removeItem: (k) => data.delete(k),
    now: () => 0, log: () => {}, onWriteFailed: () => { throw new Error("toast"); },
  };
  const { safeSet } = S.createStore(io);
  assert.equal(safeSet("mivo-settings", { lang: "ar" }), true);
  assert.equal(data.has("mivo-home-cache"), false);
  assert.equal(data.get("mivo-list"), "[1]", "user data never pruned");
});

test("oversized disposable cache write is skipped, not stored", () => {
  const data = new Map();
  const { safeSet } = S.createStore({
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
    now: () => 0, log: () => {}, onWriteFailed: () => {},
  });
  assert.equal(safeSet("mivo-home-cache", "x".repeat(700000)), false);
  assert.equal(data.has("mivo-home-cache"), false);
});

test("sflix/hydra TMDB fallback constructs Vidrift on page variants", () => {
  const lib = read("src-tauri/src/lib.rs");
  assert.ok(lib.includes("tmdb_found"));
  assert.ok(lib.includes('"tmdb_id"'));
  assert.ok(read("src/main.js").includes("storage prune recovered"));
});

test("version is 1.8.129 everywhere", () => {
  assert.strictEqual(JSON.parse(read("package.json")).version, "1.8.129");
  assert.ok(read("src-tauri/Cargo.toml").includes('version = "1.8.129"'));
});

test("Steel Ball Run S1E1: Diamond is Unbreakable rejected, SBR wins", () => {
  const O = require("../src/orchestrator.js");
  const want = ["STEEL BALL RUN JoJo's Bizarre Adventure 2nd-3rd STAGE"];
  const opts = { season: 1, episode: 1, anime: true };
  assert.equal(O.resultMatchScore(want,
    ["JoJo's Bizarre Adventure: Diamond is Unbreakable"], opts), -Infinity);
  assert.ok(O.resultMatchScore(want,
    ["JoJo's Bizarre Adventure: Steel Ball Run"], opts) >= 4);
  // Stone Ocean regression stays green alongside.
  assert.equal(O.resultMatchScore(["JoJo's Bizarre Adventure"],
    ["JoJo's Bizarre Adventure"],
    { season: 5, episode: 1, anime: true, episodeName: "Stone Ocean" }),
    -Infinity);
});

test("season selector navigates to each season own page", () => {
  const main = read("src/main.js");
  assert.ok(main.includes('"season-page"}" data-k="${x}"'));
  assert.ok(!main.includes('derived ? "season-page" : "season"'));
  assert.ok(main.includes("seasonSelectorHtml(item, seasons, season)"));
  assert.ok(main.includes("Own trailer only"));
});
