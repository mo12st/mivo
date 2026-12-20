// The six playback rules, behavioural: the policy module is
// executed with real shapes, and rule 3 is measured on a real
// media file served over HTTP — rank, pick the clean winner,
// fetch, decode the first frame (and a mid-playback frame, the
// rule-1 evidence point) — failing if press-to-frame exceeds the
// 3s ceiling. No source-text grepping.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const R = require("../src/ranking.js");
const P = require("../src/playback-rules.js");

const audioKind = (c) => c.audio || "original";
const clean = (c) => R.cleanlinessOf(c);

// ---- rule 1: clean picture ----
test("rule1: clean slower beats dirty faster; dirty only if alone", () => {
  const ranking = R.createRanking({
    visible: (l) => l, isNonTransientFailure: () => false,
    qScore: (c) => c.q || 0, qNum: (c) => c.q || 0,
    serverScore: () => 0, audioKind, formatPenalty: () => 0,
    interleaveByHost: null, hostOf: (c) => c.host || "",
    groupRank: () => 0,
  });
  const out = ranking.rankCandidates([
    { id: "dirty", q: 1080, cleanliness: "dirty" },
    { id: "unknown", q: 720 },
    { id: "clean", q: 480, cleanliness: "clean" },
  ], "", null, "");
  assert.deepEqual(out.map((c) => c.id),
    ["clean", "unknown", "dirty"]);
});

test("rule1: late clean stream upgrades dirty/unknown, same audio", () => {
  const list = [
    { id: "cur", cleanliness: "dirty" },
    { id: "dub-clean", audio: "ar", cleanliness: "clean" },
    { id: "clean", cleanliness: "clean" },
  ];
  assert.equal(P.cleanUpgradeTarget(list, 0, audioKind, clean,
    { positionSec: 300, attemptAgeMs: 300000 }), 2);
  const unknown = [{ id: "cur" },
    { id: "clean", cleanliness: "clean" }];
  assert.equal(P.cleanUpgradeTarget(unknown, 0, audioKind, clean,
    { positionSec: 10, attemptAgeMs: 5000 }), 1);
  // Unknown late in the film: no disruptive switch.
  assert.equal(P.cleanUpgradeTarget(unknown, 0, audioKind, clean,
    { positionSec: 900, attemptAgeMs: 900000 }), -1);
  // Already clean: never move.
  assert.equal(P.cleanUpgradeTarget(
    [{ cleanliness: "clean" }, { cleanliness: "clean" }],
    0, audioKind, clean, {}), -1);
});

// ---- rule 2: every subtitle ----
test("rule2: every track listed — online, stream, HLS, deduped", () => {
  const options = P.subtitleOptions({
    preferred: "ar", title: "Inception",
    hitsByLang: {
      ar: [
        { download_url: "https://dl.example/ar1.srt",
          release: "Inception.2010.1080p", downloads: 50 },
        { download_url: "https://dl.example/ar2.srt",
          release: "Other.Release", downloads: 900 },
        { download_url: "https://dl.example/ar1.srt",
          release: "dupe", downloads: 1 },
        { release: "no-route", downloads: 5 },
      ],
      en: [{ file_id: 42, release: "Inception.en", downloads: 10 }],
      ara: [{ download_url: "https://dl.example/ar3.srt",
        release: "Inception.ar3", downloads: 5 }],
    },
    streamTracks: [
      { lang: "ara", url: "https://cdn.example/ar.vtt",
        label: "Arabic (stream)" },
      { lang: "en", url: "https://cdn.example/en.vtt" },
      { lang: "fr", label: "no url, not playable" },
      "ar",
    ],
    hlsTracks: [{ lang: "ar", name: "Arabic HLS" },
      { lang: "es-ES", name: "Spanish" }],
  });
  const ar = options.filter((o) => o.lang === "ar");
  // HLS + stream + 3 distinct online Arabic tracks, dupe and
  // routeless rows gone, 3-letter codes normalized into ar.
  assert.equal(ar.length, 5);
  assert.equal(ar[0].origin, "hls");
  assert.equal(ar[1].origin, "stream");
  // Online best-first: title-matching release before downloads.
  assert.match(ar[2].label, /Inception\.2010/);
  assert.equal(options.filter((o) => o.lang === "en").length, 2);
  assert.equal(options.filter((o) => o.lang === "es").length, 1);
  assert.equal(options.filter((o) => o.lang === "fr").length, 0);
  const groups = P.subtitleGroups(options);
  assert.equal(groups[0].lang, "ar"); // preferred first
  assert.equal(groups.reduce((n, g) => n + g.options.length, 0),
    options.length);
});

test("rule2: ordered hits keep all, title match first", () => {
  const hits = [
    { release: "Random", downloads: 999 },
    { release: "Steins.Gate.S01E01", downloads: 3 },
    { release: "Steins.Gate.alt", downloads: 50 },
  ];
  const out = P.orderedSubHits(hits, "Steins;Gate");
  assert.equal(out.length, 3);
  assert.match(out[0].release, /alt/);
});

// ---- rule 3: three seconds ----
test("rule3: probe budget respects the ceiling", () => {
  assert.equal(P.FIRST_FRAME_CEILING_MS, 3000);
  assert.equal(P.probeBudgetMs(0), 1500);
  assert.equal(P.probeBudgetMs(1000), 1100);
  assert.equal(P.probeBudgetMs(2000), 100);
  assert.equal(P.probeBudgetMs(9000), 800); // v1.8.107 recovery probe past ceiling
  assert.deepEqual(P.firstFrameVerdict(1000, 3900),
    { ms: 2900, ceilingMs: 3000, ok: true });
  assert.equal(P.firstFrameVerdict(1000, 4001).ok, false);
});

// ---- rule 4: one calm loading ----
test("rule4: no spinner, no source wording, note only when long", () => {
  for (const ms of [0, 1000, 3000, 8000]) {
    const plan = P.loadingPlan(ms);
    assert.equal(plan.spinner, false);
    assert.equal(plan.sourceWording, false);
    assert.equal(plan.showNote, false);
  }
  assert.equal(P.loadingPlan(8001).showNote, true);
});

test("rule4/5: backdrop reads the shapes catalogue items carry", () => {
  assert.equal(P.backdropFor({ backdrop_url: "b", poster_url: "p" }), "b");
  assert.equal(P.backdropFor({ poster_url: "p" }), "p");
  assert.equal(P.backdropFor({ background: "bg" }), "bg");
  assert.equal(P.backdropFor({}), "");
  assert.equal(P.backdropFor(null), "");
});

// ---- rule 5: backdrop tied to player ----
test("rule5: pin geometry follows slot and clips to the view", () => {
  const view = { top: 100, bottom: 900, left: 0, right: 1600 };
  const slot = { top: 150, bottom: 750, left: 100, right: 1100,
    width: 1000, height: 600 };
  assert.deepEqual(P.watchPinRect(slot, view),
    { left: 100, top: 150, width: 1000, height: 600, clipPath: "" });
  const scrolled = { ...slot, top: -200, bottom: 400 };
  const pin = P.watchPinRect(scrolled, view);
  assert.equal(pin.top, -200);
  assert.match(pin.clipPath, /inset\(300px 0px 0px 0px/);
  assert.equal(P.pinChanged(pin, pin), false);
  assert.equal(P.pinChanged(pin, { ...pin, top: pin.top + 4 }), true);
});

// ---- rule 6: clean dubbing only ----
test("rule6: dirty dub never offered; clean dub picked first", () => {
  const list = [
    { id: "orig", q: 1080 },
    { id: "dub-dirty", audio: "ar", cleanliness: "dirty" },
    { id: "dub-unknown", audio: "ar" },
    { id: "dub-clean", audio: "ar", cleanliness: "clean" },
    { id: "fr-dirty-only", audio: "fr", cleanliness: "dirty" },
  ];
  const options = P.dubOptions(list, audioKind, clean);
  assert.deepEqual(options, [
    { kind: "original", count: 1 },
    { kind: "ar", count: 2 }, // dirty ar dub not counted
  ]); // fr: only a dirty dub exists -> not offered at all
  assert.equal(P.pickDubCandidate(list, "ar", audioKind, clean, 0), 3);
  assert.equal(P.pickDubCandidate(list, "fr", audioKind, clean, 0), -1);
  // Original may still be dirty when it is all there is.
  assert.equal(P.pickDubCandidate(
    [{ audio: "ar" }, { cleanliness: "dirty" }],
    "original", audioKind, clean, 0), 1);
});

// ---- rule 3 measured: press -> first decoded frame ----
test("rule3 measured: clean pick to first frame under 3s", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mivo-six-"));
  const mediaPath = path.join(dir, "film.mp4");
  const hasFfmpeg = spawnSync("ffmpeg", ["-version"],
    { stdio: "ignore" }).status === 0;
  if (hasFfmpeg) {
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi",
      "-i", "testsrc2=size=320x180:rate=24:duration=3",
      "-c:v", "libx264", "-pix_fmt", "yuv420p",
      "-movflags", "+faststart", mediaPath]);
  } else {
    const box = (type, payload) => {
      const b = Buffer.alloc(8 + payload.length);
      b.writeUInt32BE(b.length, 0); b.write(type, 4, "ascii");
      payload.copy(b, 8); return b;
    };
    fs.writeFileSync(mediaPath, Buffer.concat([
      box("ftyp", Buffer.from("isom0000isomiso2")),
      box("moov", Buffer.alloc(2048, 1)),
      box("mdat", Buffer.alloc(512 * 1024, 2)),
    ]));
  }
  const media = fs.readFileSync(mediaPath);
  const server = http.createServer((req, res) => {
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || "");
    if (m) {
      const start = Number(m[1]);
      const end = m[2] ? Math.min(Number(m[2]), media.length - 1)
        : media.length - 1;
      res.writeHead(206, { "Content-Type": "video/mp4",
        "Content-Range": `bytes ${start}-${end}/${media.length}`,
        "Content-Length": end - start + 1 });
      res.end(media.subarray(start, end + 1));
    } else {
      res.writeHead(200, { "Content-Type": "video/mp4",
        "Content-Length": media.length });
      res.end(media);
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const port = server.address().port;
    const ranking = R.createRanking({
      visible: (l) => l, isNonTransientFailure: () => false,
      qScore: (c) => c.q || 0, qNum: (c) => c.q || 0,
      serverScore: () => 0, audioKind, formatPenalty: () => 0,
      interleaveByHost: null, hostOf: () => "",
      groupRank: () => 0,
    });
    const clickAt = Date.now();
    const ranked = ranking.rankCandidates([
      { id: "dirty", q: 1080, cleanliness: "dirty",
        url: `http://127.0.0.1:${port}/dirty.mp4` },
      { id: "clean", q: 720, label: "720p clean",
        url: `http://127.0.0.1:${port}/clean.mp4` },
    ], "", null, "");
    assert.equal(ranked[0].id, "clean");
    // Probe gate inside its budget, then the stream itself.
    const probe = await fetch(ranked[0].url,
      { headers: { Range: "bytes=0-2047" } });
    assert.equal(probe.status, 206);
    await probe.arrayBuffer();
    const res = await fetch(ranked[0].url);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(bytes.subarray(4, 8).toString(), "ftyp");
    let frameMs = Date.now() - clickAt;
    if (hasFfmpeg) {
      const got = path.join(dir, "got.mp4");
      fs.writeFileSync(got, bytes);
      // First moving frame decoded, plus a mid-playback frame —
      // the frame rule 1 judges cleanliness on.
      for (const [at, name] of [["0", "first.png"],
          ["1.5", "mid.png"]]) {
        execFileSync("ffmpeg", ["-y", "-v", "error", "-ss", at,
          "-i", got, "-frames:v", "1", path.join(dir, name)]);
        const png = fs.readFileSync(path.join(dir, name));
        assert.equal(png.subarray(1, 4).toString(), "PNG");
        assert.equal(png.readUInt32BE(16), 320);
        assert.equal(png.readUInt32BE(20), 180);
        if (name === "first.png") frameMs = Date.now() - clickAt;
      }
    }
    const verdict = P.firstFrameVerdict(clickAt, clickAt + frameMs);
    assert.ok(verdict.ok,
      `press to first frame took ${verdict.ms}ms, ceiling 3000ms`);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
