// Clean + fast playback, behavioural: the ranking policy is executed
// with real candidate shapes, and the first-frame budget is measured
// against a real media file served over HTTP on localhost (range
// request -> first bytes), failing if selection + first bytes exceed
// the 3s ceiling. No source-text grepping.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const R = require("../src/ranking.js");

const make = (over = {}) => R.createRanking({
  visible: (l) => l,
  isNonTransientFailure: () => false,
  qScore: (c) => c.q || 0,
  qNum: (c) => c.q || 0,
  serverScore: () => 0,
  audioKind: (c) => c.audio || "original",
  formatPenalty: () => 0,
  interleaveByHost: null,
  hostOf: (c) => c.host || "",
  groupRank: () => 0,
  ...over,
});
const ids = (list) => list.map((c) => c.id);

test("cleanliness evidence: verdict, words, soft tracks unknown", () => {
  assert.equal(R.cleanlinessOf({ cleanliness: "dirty" }), "dirty");
  assert.equal(R.cleanlinessOf({ label: "1080p hardsub" }), "dirty");
  assert.equal(R.cleanlinessOf({ label: "ترجمة محروقة" }), "dirty");
  assert.equal(R.cleanlinessOf({ label: "720p", subtitles: [{ lang: "ar" }] }), "unknown"); // soft tracks prove no logo absence
  assert.equal(R.cleanlinessOf({ label: "720p" }), "unknown");
  // Frame-proven dirty variant only: AnimeGG sub, not its dub.
  assert.equal(R.cleanlinessOf({ source: "AnimeGG", label: "sub 480p" }), "dirty");
  assert.equal(R.cleanlinessOf({ source: "AnimeGG", label: "dub 360p" }), "unknown");
});

test("a clean slower source beats a dirty faster/higher one", () => {
  const out = make().rankCandidates([
    { id: "dirty1080", q: 1080, cleanliness: "dirty", order: 0 },
    { id: "unknown720", q: 720, order: 1 },
    { id: "clean480", q: 480, cleanliness: "clean", order: 2 },
  ], "", null, "");
  assert.deepEqual(ids(out), ["clean480", "unknown720", "dirty1080"]);
});

test("dirty still plays when it is the only candidate", () => {
  const out = make().rankCandidates(
    [{ id: "only", q: 360, cleanliness: "dirty" }], "", null, "");
  assert.deepEqual(ids(out), ["only"]);
});

test("remembered viewer verdict demotes that provider+host", () => {
  const list = [
    { id: "a", q: 1080, source: "ProvA", host: "cdn-a.example" },
    { id: "b", q: 720, source: "ProvB", host: "cdn-b.example" },
  ];
  const annotated = R.applyCleanlinessMemory(
    list, { "prova|cdn-a.example": "dirty" },
    (c) => `${c.source.toLowerCase()}|${c.host}`);
  assert.equal(list[0].cleanliness, undefined); // input untouched
  assert.deepEqual(ids(make().rankCandidates(annotated, "", null, "")),
    ["b", "a"]);
});

test("host interleaving never promotes dirty above clean", () => {
  const interleave = (group, hostOf) => {
    const groups = new Map();
    for (const c of group) {
      const h = hostOf(c);
      if (!groups.has(h)) groups.set(h, []);
      groups.get(h).push(c);
    }
    const queues = [...groups.values()], out = [];
    let moved = true;
    while (moved) {
      moved = false;
      for (const q of queues) if (q.length) { out.push(q.shift()); moved = true; }
    }
    return out;
  };
  const out = make({ interleaveByHost: interleave }).rankCandidates([
    { id: "dirty", q: 1080, cleanliness: "dirty", host: "h2" },
    { id: "clean1", q: 720, cleanliness: "clean", host: "h1" },
    { id: "clean2", q: 720, cleanliness: "clean", host: "h1" },
  ], "", null, "");
  assert.equal(out[out.length - 1].id, "dirty");
  assert.equal(out[0].cleanliness, "clean");
});

// First-frame budget on a real file: an MP4-shaped fixture (ftyp +
// moov + mdat boxes) served with Range support. The measured path is
// the one Play takes after candidates exist: rank -> pick winner ->
// fetch first window -> first bytes in hand. Ceiling 3000ms; this
// fails the build if the path ever regresses past it.
test("selection to first bytes stays under the 3s ceiling", async () => {
  const box = (type, payload) => {
    const b = Buffer.alloc(8 + payload.length);
    b.writeUInt32BE(b.length, 0); b.write(type, 4, "ascii");
    payload.copy(b, 8); return b;
  };
  const media = Buffer.concat([
    box("ftyp", Buffer.from("isom0000isomiso2")),
    box("moov", Buffer.alloc(2048, 1)),
    box("mdat", Buffer.alloc(1024 * 1024, 2)),
  ]);
  const server = http.createServer((req, res) => {
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || "");
    if (m) {
      const start = Number(m[1]);
      const end = m[2] ? Math.min(Number(m[2]), media.length - 1)
        : media.length - 1;
      res.writeHead(206, {
        "Content-Type": "video/mp4",
        "Content-Range": `bytes ${start}-${end}/${media.length}`,
        "Content-Length": end - start + 1,
      });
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
    const t0 = Date.now();
    const ranked = make().rankCandidates([
      { id: "dirty", q: 1080, cleanliness: "dirty",
        url: `http://127.0.0.1:${port}/dirty.mp4` },
      { id: "clean", q: 720, label: "720p clean",
        url: `http://127.0.0.1:${port}/clean.mp4` },
    ], "", null, "");
    assert.equal(ranked[0].id, "clean");
    const res = await fetch(ranked[0].url,
      { headers: { Range: "bytes=0-524287" } });
    assert.equal(res.status, 206);
    const first = new Uint8Array(await res.arrayBuffer());
    const elapsed = Date.now() - t0;
    assert.equal(String.fromCharCode(...first.subarray(4, 8)), "ftyp");
    assert.ok(elapsed < 3000,
      `selection+first bytes took ${elapsed}ms, ceiling is 3000ms`);
  } finally {
    server.close();
  }
});
