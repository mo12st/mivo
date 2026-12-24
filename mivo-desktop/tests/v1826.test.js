// v1.8.26: 13-fixes prompt, items 1-12 (item 13 studio rows
// pending his decision, not implemented).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const css = read("src/styles.css");
const ORCH = require("../src/orchestrator.js");

test("item1: Reconnect Google re-runs sign-in handler in both rows", () => {
  assert.ok((main.match(/data-a="google-signin">\$\{t\("reconnectGoogle"\)\}/g) || []).length >= 2);
  assert.ok(main.includes('invoke("google_sign_in", googleCreds())'));
  assert.ok(main.includes("activateGoogleLibrary(account)"));
  assert.ok(main.includes("google-reconnect scope=drive.appdata"));
  // Same account keeps namespace: plan is none for same target.
  const plan = ORCH.libraryNamespacePlan({ active: "google:abc",
    target: "google:abc", claimedAnonymousBy: "", sameAccount: true });
  assert.equal(plan.action, "none");
});

test("item2: the first valid candidate is not held back for ranking", () => {
  // v1.8.41 supersedes the v1.8.26 "wait for three" rule: the first
  // valid candidate plays at once, the tail enriches behind it.
  assert.equal(ORCH.huntShouldStop({ count: 2, dubReady: true, elapsedMs: 40 }), true);
  assert.equal(ORCH.huntShouldStop({ count: 1, dubReady: true, elapsedMs: 40 }), true);
  assert.equal(ORCH.huntShouldStop({ count: 1, dubReady: true, elapsedMs: 39 }), false);
  assert.equal(ORCH.huntShouldStop({ count: 1, dubReady: false, elapsedMs: 450 }), true);
  assert.equal(ORCH.huntShouldStop({ count: 0, dubReady: true, elapsedMs: 9999 }), false);
});

test("item2: re-hunt of only known URLs yields no new chain", () => {
  const known = new Set(["https://a/1", "https://a/2"]);
  assert.deepEqual(ORCH.freshHuntNew(
    [{ url: "https://a/1" }, { url: "https://a/2" }], known), []);
  assert.equal(ORCH.freshHuntNew(
    [{ url: "https://a/1" }, { url: "https://a/3" }], known).length, 1);
  assert.ok(main.includes("fresh-hunt candidates=${freshTotal} new=${fresh.length}"));
});

test("item3: attempt never exceeds budget, candidates/idx present", () => {
  const line = ORCH.sourceAttemptLine({ attempt: 21, maxAttempts: 20,
    candidates: 7, idx: 3, provider: "X", url: "https://h/x?tok=1" });
  assert.ok(line.includes("attempt=20/20"), line);
  assert.ok(line.includes("candidates=7 idx=3"), line);
  assert.ok(!line.includes("tok=1"));
  assert.ok(!main.includes("attempt: (playCtx?.session?.attempts || 0) + 1"));
});

test("item4: Anime-only plugin excluded for movie, kept for anime", () => {
  assert.equal(ORCH.tvTypesMatchTitle(["Anime"], "movie"), false);
  assert.equal(ORCH.tvTypesMatchTitle(["Anime"], "anime"), true);
  assert.equal(ORCH.tvTypesMatchTitle(["Movie"], "movie"), true);
  assert.equal(ORCH.tvTypesMatchTitle(["TV"], "series"), true);
  assert.equal(ORCH.tvTypesMatchTitle(["Series"], "series"), true);
  assert.equal(ORCH.tvTypesMatchTitle([], "movie"), true);
  assert.equal(ORCH.tvTypesMatchTitle(undefined, "anime"), true);
  assert.ok(main.includes("tvTypesMatchTitle(x.tvTypes, huntKind)"));
});

test("item5: player controls fade, never slide", () => {
  assert.ok(!/\.pl\.idle[^{]*\{[^}]*translateY/.test(css));
  assert.ok(css.includes(".pl.idle.on .top{opacity:0;pointer-events:none}"));
});

test("item6: watch rect re-pins after layout settles", () => {
  assert.ok(main.includes("function syncWatchRectSoon()"));
  assert.ok(main.includes("document.fonts?.ready"));
  assert.ok((main.match(/syncWatchRectSoon\(\)/g) || []).length >= 3);
});

test("item7: poster-only banner is a soft hero, backdrop untouched", () => {
  assert.ok(main.includes('class="art soft-hero"'));
  assert.ok(css.includes(".art.soft-hero img{filter:blur(18px)"));
});

test("item8: episode tile shows E-number without still", () => {
  // Item 2 (local batch): the E-number tile repeated the row
  // title on the same red gradient; neutral varied placeholder
  // with no number replaces it.
  // Changed deliberately (2026-12-24): the empty tile is a plate carrying
  // the episode number and title, not a bare glyph; it still is not a red
  // gradient and still does not repeat the title as "Show · E5".
  assert.ok(main.includes('class="art-ph ep-ph"'), "the plate is the empty state");
  assert.ok(main.includes("<b>E${e.episode}</b>"), "the plate names the number");
  assert.ok(!main.includes(": `E${e.episode}`,"));
  assert.ok(!main.includes("generic ? `${item.title} · E${e.episode}`"));
});

test("item9: colon title retries, season maps by year/count", () => {
  assert.deepEqual(ORCH.tvmazeSearchTitles("Show: The Sequel"),
    ["Show: The Sequel", "Show"]);
  const rows = [
    ...Array.from({ length: 12 }, (_, i) => ({ season: 1, number: i + 1, airdate: "2020-01-01" })),
    ...Array.from({ length: 13 }, (_, i) => ({ season: 2, number: i + 1, airdate: "2023-04-01" })),
  ];
  assert.equal(ORCH.pickTvmazeSeason(rows,
    { year: "2023", episodes: Array(13) }), 2);
  assert.equal(ORCH.pickTvmazeSeason(rows,
    { year: "1999", episodes: Array(5) }), null);
});

test("item10: muted trailer embed + hover preview wiring", () => {
  assert.ok(ORCH.youtubeTrailerEmbedUrl("dQw4w9WgXcQ", { mute: true })
    .includes("mute=1"));
  assert.ok(!ORCH.youtubeTrailerEmbedUrl("dQw4w9WgXcQ").includes("mute=1"));
  // v1.8.60 superseded the .trailer-preview overlay band: the muted
  // embed still exists, but it now takes the card's own media box.
  assert.ok(main.includes('trailerSlotEl.className = "media-video"'));
  assert.ok(main.includes('e.pointerType === "touch"'));
  assert.ok(css.includes(".media-video{position:absolute"));
  assert.ok(css.includes("overflow:hidden;background:#000"));
});

test("item11: trending anime home row reuses discovery cache", () => {
  assert.ok(main.includes('id="home-trending-anime"'));
  assert.ok(main.includes("loadHomeTrendingAnime()"));
  assert.ok(main.includes('Carousel(t("animeTrending"), shown'));
});

test("item12: side stories only, empty renders nothing", () => {
  const rels = [
    { id: "a", _relationKind: "sideStory" },
    { id: "b", _relationKind: "spinOff" },
    { id: "c", _relationKind: "sequel" },
    { id: "a", _relationKind: "sideStory" },
  ];
  assert.deepEqual(ORCH.sideStoryItems(rels).map((i) => i.id), ["a", "b"]);
  assert.deepEqual(ORCH.sideStoryItems([]), []);
  assert.ok(main.includes("mivo-side-stories"));
  assert.ok(main.includes("sideStories.length"));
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
