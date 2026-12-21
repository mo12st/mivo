// v1.8.11 unified source engine: manual picks bypassed the
// PlaybackSession/playCandidate pipeline (openPlayer directly),
// Sources discovery launched every provider at once and took
// only scored[0], an empty HLS body with a correct MIME type
// classified playable, and source identity collapsed meaningful
// query variants on one path.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const main = read("src/main.js");
const ORCH = require("../src/orchestrator.js");

test("manual selection enters the unified pipeline, never openPlayer", () => {
  assert.ok(main.includes("function playManualCandidate(item, episode, candidate"));
  assert.ok(main.includes("playManualCandidate(item, episode,"));
  assert.ok(main.includes("playManualCandidate(item, episode,\n          { ...c, source: st.source || st.name, title: st.title })"));
  assert.ok(main.includes("{ url: settings.streamUrl, kind: \"direct\""));
  // The old bypass shapes are gone.
  assert.ok(!main.includes("openPlayer(item, { streamUrl: st.url"));
  assert.ok(!main.includes("openPlayer(sourcesCtx.item, { streamUrl: settings.streamUrl"));
  assert.ok(!main.includes("return openPlayer(item, { streamUrl: c.url, hls: c.hls, episode })"));
  // Same session machinery as auto Play, explicit choice first.
  const body = main.slice(main.indexOf("function playManualCandidate"),
    main.indexOf("function playCandidate"));
  assert.ok(body.includes("newPlaySession(item, episode)"));
  assert.ok(body.includes("normalizeSource"));
  assert.ok(body.includes("playCandidate(0, { ...extra, manual: true"));
});

test("Sources discovery is bounded, multi-result, generation-guarded", () => {
  assert.ok(main.includes("ORCH.mapBounded(items, 4, fn)"));
  assert.ok(main.includes("const gen = ++sourcesGen;"));
  assert.ok(main.includes("pages = scored.filter"));
  assert.ok(main.includes(").slice(0, 3);"));
  assert.ok(!main.includes("url: scored[0].r.url"));
  assert.ok(!main.includes("await Promise.all(providers.map"));
  assert.ok(!main.includes("await Promise.all(enabled.map"));
});

test("mapBounded caps concurrency and isolates failures", async () => {
  let active = 0, peak = 0;
  const out = await ORCH.mapBounded([1, 2, 3, 4, 5, 6], 2, async (n) => {
    active++; peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5));
    active--;
    if (n === 3) throw new Error("boom");
    return n * 10;
  });
  assert.strictEqual(peak, 2);
  assert.deepStrictEqual(out.map((x) => x?.error ? "err" : x),
    [10, 20, "err", 40, 50, 60]);
});

test("empty/malformed HLS is rejected, real playlists pass", () => {
  assert.strictEqual(ORCH.validateHlsPlaylist("").valid, false);
  assert.strictEqual(ORCH.validateHlsPlaylist("#EXTM3U\n").valid, false);
  assert.strictEqual(ORCH.validateHlsPlaylist(
    "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8\n").kind, "master");
  assert.strictEqual(ORCH.validateHlsPlaylist(
    "#EXTM3U\n#EXTINF:6,\nseg.ts\n").kind, "media");
  // Empty body + correct mpegurl MIME was playable before.
  const empty = ORCH.classifyStreamResponse({ status: 200,
    contentType: "application/vnd.apple.mpegurl", head: "",
    url: "https://cdn.example/master.m3u8" });
  assert.strictEqual(empty.playable, false);
  assert.strictEqual(empty.category, "unsupported-manifest");
  const bare = ORCH.classifyStreamResponse({ status: 200,
    contentType: "application/vnd.apple.mpegurl", head: "#EXTM3U",
    url: "https://cdn.example/master.m3u8" });
  assert.strictEqual(bare.playable, false);
  const good = ORCH.classifyStreamResponse({ status: 200,
    contentType: "application/vnd.apple.mpegurl",
    head: "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8",
    bodyComplete: true, url: "https://cdn.example/master.m3u8" });
  assert.strictEqual(good.playable, true);
});

test("source identity keeps variants, collapses re-signing", () => {
  const id = (url, extra = {}) =>
    ORCH.sourceIdentity({ url, audioLang: "original", ...extra });
  // Same media, fresh signature: one source.
  assert.strictEqual(
    id("https://cdn.example/v/master.m3u8?token=aaa&expires=1"),
    id("https://www.cdn.example/v/master.m3u8?token=bbb&expires=2"));
  // Meaningful selector variants on one path stay distinct.
  assert.notStrictEqual(
    id("https://cdn.example/play?id=10&quality=720"),
    id("https://cdn.example/play?id=10&quality=1080"));
  assert.notStrictEqual(
    id("https://cdn.example/play?id=10"),
    id("https://cdn.example/play?id=11"));
  // Dub rendition still distinct; volatile value never in identity.
  assert.notStrictEqual(id("https://cdn.example/v.m3u8"),
    id("https://cdn.example/v.m3u8", { audioLang: "ar" }));
  assert.ok(!id("https://cdn.example/v.m3u8?token=secretvalue")
    .includes("secretvalue"));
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
