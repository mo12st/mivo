// Deep playback & server reliability (v1.4.6): the policies the
// real player path (playCandidate/failNext/renderVideoPlayer)
// executes, tested as wired — HLS recovery, stall windows,
// canonical server/source identity, session claim authority,
// seek clamping, in-stream audio selection, health scoring.
const test = require("node:test");
const assert = require("node:assert/strict");
const O = require("../src/orchestrator.js");
const src = (url, extra = {}) => O.normalizeSource(
  { url, kind: "direct", ...extra }, extra.adapterId || "a");

test("slow server startup: slow lines get a fair stall window", () => {
  const fast = O.stallTimeoutMs({ phase: "startup", alternatives: true, downlinkMbps: 20 });
  const slow = O.stallTimeoutMs({ phase: "startup", alternatives: true, downlinkMbps: 1.5 });
  const verySlow = O.stallTimeoutMs({ phase: "startup", alternatives: true, downlinkMbps: 0.5 });
  assert.ok(slow > fast && verySlow > slow);
  // Mid-playback (server already proved itself) waits longer than startup.
  assert.ok(O.stallTimeoutMs({ phase: "playback", alternatives: true, downlinkMbps: 20 }) > fast);
  // No alternatives: never abandon the only server quickly.
  assert.ok(O.stallTimeoutMs({ phase: "startup", alternatives: false }) >= 15000);
});

test("network interruption + manifest/segment failure: bounded HLS recovery then failover", () => {
  const manifest = { fatal: true, type: "networkError", details: "manifestLoadError" };
  const segment = { fatal: true, type: "networkError", details: "fragLoadError" };
  assert.equal(O.decideHlsRecovery(manifest, {}).action, "startLoad");
  assert.equal(O.decideHlsRecovery(segment, { network: 1 }).action, "startLoad");
  assert.equal(O.decideHlsRecovery(segment, { network: 2 }).action, "failover");
  assert.equal(O.decideHlsRecovery(
    { fatal: true, type: "mediaError", details: "bufferStalledError" }, {}).action,
    "recoverMedia");
  assert.equal(O.decideHlsRecovery(
    { fatal: true, type: "mediaError", details: "bufferStalledError" },
    { media: 2 }).action, "failover");
  // Unsupported codec can never be retried into working.
  assert.equal(O.decideHlsRecovery(
    { fatal: true, type: "mediaError", details: "manifestIncompatibleCodecsError" },
    {}).action, "failover");
  assert.equal(O.decideHlsRecovery({ fatal: false, type: "networkError" }, {}).action,
    "ignore");
});

test("duplicate sources across providers collapse to one stream identity", () => {
  const a = src("http://mivo-stream.localhost/?u="
    + encodeURIComponent("https://cdn.example/movie/master.m3u8?token=aaa")
    + "&r=" + encodeURIComponent("https://prov-a.example/"),
    { adapterId: "provA", rawUrl: "https://cdn.example/movie/master.m3u8?token=aaa" });
  const b = src("https://www.cdn.example/movie/master.m3u8?token=bbb",
    { adapterId: "provB", native: true, verifiedQuality: 1080 });
  const dub = src("https://cdn.example/movie/master.m3u8?token=ccc",
    { adapterId: "provC", audioLang: "ar" });
  const out = O.dedupeSources([a, b, dub]);
  assert.equal(out.length, 2); // same file once + the Arabic rendition
  assert.equal(out[0].verifiedQuality, 1080); // richer copy kept
  assert.ok(out[0].alsoFrom.includes("provA"));
  assert.equal(O.sourceIdentity(a), O.sourceIdentity(b));
  assert.notEqual(O.sourceIdentity(a), O.sourceIdentity(dub));
});

test("expired cached source: fresh hunt re-claims identity once, budget kept", () => {
  const s = new O.PlaybackSession("imdb:tt1:S01E01", { maxAttempts: 3 });
  const stale = src("https://cdn.example/ep1.m3u8?token=old");
  assert.equal(s.claim(stale).ok, true);
  s.fail(42, { paused: true, volume: 0.4, muted: false, rate: 1.25,
    audioLang: "ar", subLang: "ar" });
  // Same stream under another label is a duplicate, not a retry.
  assert.equal(s.claim(src("https://www.cdn.example/ep1.m3u8?token=other",
    { adapterId: "b" })).reason, "duplicate");
  s.freshHunt();
  const fresh = src("https://cdn.example/ep1.m3u8?token=new");
  assert.equal(s.claim(fresh).ok, true); // new signed URL allowed once
  assert.equal(s.claim(fresh).reason, "duplicate");
  assert.equal(s.attempts, 2); // budget was not reset by the fresh hunt
  // Switching while paused/seeking preserves the full state.
  assert.equal(s.positionSec, 42);
  assert.deepEqual(s.state, { paused: true, volume: 0.4, muted: false,
    rate: 1.25, audioLang: "ar", subLang: "ar" });
});

test("manual pick may revisit; automatic failover stays bounded", () => {
  const s = new O.PlaybackSession("imdb:tt2", { maxAttempts: 1 });
  const a = src("https://cdn.example/a.mp4");
  assert.equal(s.claim(a).ok, true);
  assert.equal(s.claim(src("https://cdn.example/b.mp4")).reason, "max-attempts");
  assert.equal(s.claim(a, { force: true }).ok, true); // explicit user pick
});

test("stale events from a previous episode/session never apply", () => {
  const sessions = O.createPlaybackSessions();
  const item = { id: "tt9", title: "Show", media_type: "series" };
  const ep1 = sessions.begin(item, { season: 1, episode: 1 });
  const ep2 = sessions.begin(item, { season: 1, episode: 2 });
  assert.equal(sessions.isCurrent(ep1), false);
  assert.equal(sessions.isCurrent(ep2), true);
  sessions.invalidate(); // player closed during discovery
  assert.equal(sessions.isCurrent(ep2), false);
});

test("seek clamping: live duration and seekable ranges", () => {
  assert.equal(O.clampSeekTarget(120, Infinity, []), 120);
  assert.equal(O.clampSeekTarget(9999, 600, []), 599.5);
  assert.equal(O.clampSeekTarget(-5, 600, []), 0);
  const ranges = [{ start: 0, end: 300 }, { start: 400, end: 600 }];
  assert.equal(O.clampSeekTarget(350, 600, ranges), 400);
  assert.equal(O.clampSeekTarget(500, 600, ranges), 500);
});

test("in-stream HLS audio track matches preferred dub without server switch", () => {
  const tracks = [
    { lang: "en", name: "English" },
    { lang: "ara", name: "Arabic" },
    { lang: "", name: "Français" },
  ];
  assert.equal(O.audioTrackIndexForLang(tracks, "ar", ["Arabic", "العربية"]), 1);
  assert.equal(O.audioTrackIndexForLang(tracks, "fr", ["French", "Français"]), 2);
  assert.equal(O.audioTrackIndexForLang(tracks, "de", ["German"]), -1);
  assert.equal(O.audioTrackIndexForLang(tracks, "original"), -1);
});

test("server stats: label aliases merge instead of fragmenting", () => {
  assert.equal(
    O.canonicalServerKey({ source: "EgyBest", url: "https://www.egy.example/v.mp4" }),
    O.canonicalServerKey({ source: "egibest", url: "https://egy.example/v.mp4" }));
  assert.equal(O.canonicalServerLabel("سيرفر 2"), "server2");
  const merged = O.mergeServerStats({
    "egybest|www.egy.example": { ok: 3, fail: 1, quality: 720, last: 10 },
    "egibest|egy.example": { ok: 2, fail: 0, quality: 1080, last: 20, stalls: 1 },
    "faselhdx|f.example": { ok: 1 },
  });
  assert.equal(merged["egybest|egy.example"].ok, 5);
  assert.equal(merged["egybest|egy.example"].quality, 1080);
  assert.equal(merged["egybest|egy.example"].stalls, 1);
  assert.ok(merged["faselhd|f.example"]);
});

test("health: startup latency, stalls and stable time move the score", () => {
  const now = Date.now();
  const base = { ok: 10, fail: 1, extractOk: 10, extractFail: 1,
    msTotal: 20000, msSamples: 10, quality: 1080, last: now };
  const stable = { ...base, stableSec: 3600, stalls: 0 };
  const buffering = { ...base, stableSec: 60, stalls: 12 };
  const slowStart = { ...base, msTotal: 140000 };
  assert.ok(O.serverHealthScore(stable, now) > O.serverHealthScore(buffering, now));
  assert.ok(O.serverHealthScore(base, now) > O.serverHealthScore(slowStart, now));
});

test("quality/audio dimensions: health cannot bury 1080p, dub wins, verified wins", () => {
  const low = src("https://a.example/v.mp4", { qualityNum: 360 });
  const high = src("https://b.example/v.mp4", { qualityNum: 1080 });
  const pick = O.selectSource([low, high], {},
    (s) => s === low ? 10000 : -10000);
  assert.equal(pick.source, high);
  const dubLow = src("https://c.example/v.mp4",
    { qualityNum: 480, audioLang: "ar" });
  assert.equal(O.selectSource([high, dubLow],
    { preferredAudio: "ar" }).source, dubLow);
  // Provider claimed 1080, manifest proved 480: verified wins.
  const claimed = O.normalizeSource({ url: "https://d.example/v.m3u8",
    qualityNum: 1080, verifiedQuality: 480 }, "x");
  assert.equal(claimed.quality, 480);
  assert.equal(claimed.qualityVerified, true);
  assert.equal(claimed.seekable, null);
});

test("TTFF timing: nine stages, first mark wins, largest gap named", () => {
  let now = 1000;
  const t = O.createPlaybackTiming(() => now);
  for (const [stage, at] of [["click", 1000], ["discoveryStart", 1010],
      ["firstProvider", 1400], ["firstStream", 1650],
      ["candidateSelected", 1690], ["playerInit", 1720],
      ["manifestParsed", 2100], ["firstSegment", 2600],
      ["firstFrame", 2750]])
    assert.equal(t.mark(stage, at), true);
  // Late duplicate / stale event cannot move a stage; unknown ignored.
  assert.equal(t.mark("firstFrame", 9999), false);
  assert.equal(t.mark("bogus", 1000), false);
  const r = t.report();
  assert.equal(r.total, 1750);
  assert.equal(r.gaps["manifestParsed->firstSegment"], 500);
  assert.deepEqual(r.largest,
    { stage: "manifestParsed->firstSegment", ms: 500 });
});

test("TTFF timing: cached play reports near-zero discovery gaps", () => {
  const t = O.createPlaybackTiming(() => 5000);
  t.mark("click"); t.mark("discoveryStart");
  t.mark("firstProvider"); t.mark("firstStream");
  t.mark("candidateSelected", 5010); t.mark("playerInit", 5030);
  t.mark("firstSegment", 5400); t.mark("firstFrame", 5520);
  const r = t.report();
  assert.equal(r.total, 520);
  assert.equal(r.gaps["click->discoveryStart"], 0);
  assert.equal(r.largest.stage, "playerInit->firstSegment");
});

test("official OP/ED: AnimeThemes payload normalizes to real sequences only", () => {
  const payload = { anime: [{ name: "Frieren", animethemes: [
    { type: "ED", sequence: 1, song: { title: "Anytime Anywhere",
        artists: [{ name: "milet" }] },
      animethemeentries: [{ version: null, episodes: "1-16", videos: [
        { link: "https://animethemes.moe/video/Frieren-ED1.webm",
          resolution: 720, source: "WEB", nc: false },
        { link: "https://animethemes.moe/video/Frieren-ED1-NCBD1080.webm",
          resolution: 1080, source: "BD", nc: true } ] }] },
    { type: "OP", sequence: 1, song: { title: "Yuusha", artists: [] },
      animethemeentries: [
        { version: 1, episodes: "1-16", videos: [
          { link: "https://animethemes.moe/video/Frieren-OP1.webm",
            resolution: 1080, source: "BD", nc: true } ] },
        { version: 2, episodes: "17-28", spoiler: true, videos: [
          { link: "https://evil.example/Frieren-OP1v2.webm",
            resolution: 1080, nc: true },
          { link: "https://animethemes.moe/video/Frieren-OP1v2.webm",
            resolution: 720, source: "WEB", nc: false } ] } ] },
    { type: "OP", sequence: 1, song: { title: "dup" },
      animethemeentries: [{ version: 1, videos: [
        { link: "https://animethemes.moe/video/Frieren-OP1.webm",
          resolution: 1080, nc: true } ] }] },
  ] }] };
  const themes = O.normalizeAnimeThemes(payload);
  // OP before ED, versions kept, duplicate link dropped, foreign
  // host rejected, creditless 1080p BD wins inside an entry.
  assert.deepEqual(themes.map((x) => x.type + x.sequence + "v" + x.version),
    ["OP1v1", "OP1v2", "ED1vnull"]);
  assert.equal(themes[0].song, "Yuusha");
  assert.equal(themes[2].nc, true);
  assert.equal(themes[2].resolution, 1080);
  assert.equal(themes[2].artists, "milet");
  assert.deepEqual(O.normalizeAnimeThemes(null), []);
  assert.deepEqual(O.normalizeAnimeThemes({ anime: [] }), []);
});

test("signed URL expiry: epoch, SigV4, JWT, proxy unwrap, unknown stays null", () => {
  const expSec = 1893456000; // 2030-01-01
  assert.equal(O.streamUrlExpiry(`https://cdn.example/v.m3u8?exp=${expSec}`),
    expSec * 1000);
  assert.equal(O.streamUrlExpiry(
    "https://cdn.example/v.m3u8?X-Amz-Date=20300101T000000Z&X-Amz-Expires=3600"),
    Date.UTC(2030, 0, 1, 1));
  const jwt = "x." + Buffer.from(JSON.stringify({ exp: expSec }))
    .toString("base64url") + ".y";
  assert.equal(O.streamUrlExpiry(`https://cdn.example/v.m3u8?token=${jwt}`),
    expSec * 1000);
  const wrapped = "http://mivo-stream.localhost/?u="
    + encodeURIComponent(`https://cdn.example/v.mp4?expires=${expSec}`);
  assert.equal(O.streamUrlExpiry(wrapped), expSec * 1000);
  assert.equal(O.streamUrlExpiry("https://cdn.example/v.m3u8?quality=1080"), null);
});

test("candidate cache: fresh, stale-with-refresh, expired dropped, metadata has no URLs", () => {
  const now = Date.UTC(2030, 0, 1);
  const cand = { url: "https://cdn.example/ep.m3u8?exp=1893459600",
    rawUrl: "https://cdn.example/ep.m3u8?exp=1893459600", qualityNum: 720 };
  const fresh = O.candidateCacheDecision(
    { at: now - 60_000, cfg: "x", candidates: [cand] }, now);
  assert.equal(fresh.state, "fresh");
  assert.equal(fresh.refresh, false);
  const stale = O.candidateCacheDecision(
    { at: now - 60 * 60_000, cfg: "x", candidates: [cand] }, now);
  assert.equal(stale.state, "stale");
  assert.equal(stale.refresh, true);
  assert.equal(stale.candidates.length, 1); // fallback while refresh runs
  const expired = O.candidateCacheDecision(
    { at: now - 60_000, cfg: "x",
      candidates: [{ url: "https://cdn.example/ep.m3u8?exp=1893450000" }] }, now);
  assert.equal(expired.state, "expired");
  assert.deepEqual(expired.candidates, []);
  const meta = O.candidateMetadata([cand]);
  assert.equal(meta[0].host, "cdn.example");
  assert.equal(meta[0].quality, 720);
  assert.ok(!JSON.stringify(meta).includes("exp="));
});

test("viewport prefetch: at most two, priority first, save-data/slow/dupes excluded", () => {
  const cards = [
    { key: "a", index: 0, priority: 1 },
    { key: "b", index: 1, priority: 3 },
    { key: "b", index: 2, priority: 3 },
    { key: "c", index: 3, priority: 2, cached: true },
    { key: "d", index: 4, priority: 2, inflight: true },
    { key: "e", index: 5, priority: 2 },
  ];
  assert.deepEqual(O.viewportPrefetchPlan(cards, {}).map((c) => c.key),
    ["b", "e"]);
  assert.deepEqual(O.viewportPrefetchPlan(cards, { saveData: true }), []);
  assert.deepEqual(O.viewportPrefetchPlan(cards, { downlinkMbps: 1 }), []);
  assert.deepEqual(O.viewportPrefetchPlan(cards, { enabled: false }), []);
});

test("staged lanes: fast lane now, tail after deadline or first stream, staggered", () => {
  assert.equal(O.laneReleaseMs(0), 0);
  assert.equal(O.laneReleaseMs(7), 0);
  assert.equal(O.laneReleaseMs(8), 3500);
  assert.ok(O.laneReleaseMs(12) > O.laneReleaseMs(8));
  // v1.7.9: a found stream staggers the tail behind playback
  // instead of releasing it all into the first segment.
  assert.ok(O.laneReleaseMs(9, { hasStream: true }) > 0);
  assert.ok(O.laneReleaseMs(40, { hasStream: true })
    > O.laneReleaseMs(9, { hasStream: true }));
});

test("TTFF summary: cold vs warm medians from real samples only", () => {
  const out = O.summarizeTtffSamples([
    { source: "cold", total: 9000, largest: { stage: "discovery" } },
    { source: "cold", total: 7000, largest: { stage: "discovery" },
      rebuffers: 2 },
    { source: "persisted-fresh", total: 900, largest: { stage: "manifest" } },
    { source: "persisted-fresh", total: 1100, largest: { stage: "manifest" } },
    { source: "broken" },
  ]);
  assert.equal(out.cold.count, 2);
  assert.equal(out.cold.largestGap, "discovery");
  assert.equal(out.cold.rebuffers, 2);
  assert.ok(out["persisted-fresh"].medianMs <= 1100);
  assert.equal(out.broken, undefined);
});
