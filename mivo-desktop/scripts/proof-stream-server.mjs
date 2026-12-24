// The controlled stream for the mechanism half of the live proof.
//
// It serves the repo's own HLS fixture, but only to a request that carries
// the expected Referer, exactly like a provider CDN. A player that fetches
// it directly gets 403; the only way to a picture is through the app's
// proxy, which replays the referer and rewrites the playlist children back
// through the same door. That is the chain this server exists to prove:
// token, base threading, playlist rewrite, segment Range, attach, frame.
// It proves nothing about any real provider's willingness to serve.
//
// Usage: node proof-stream-server.mjs <mediaDir> <portFile> <referer> [repeats]
import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, basename } from "node:path";

const mediaDir = process.argv[2];
const portFile = process.argv[3];
const expectedReferer = process.argv[4] || "";
const repeats = Math.max(1, Math.min(24, Number(process.argv[5] || 1) || 1));
if (!mediaDir || !portFile) {
  console.error("usage: proof-stream-server.mjs <mediaDir> <portFile> <referer> [repeats]");
  process.exit(2);
}

const TYPES = {
  ".m3u8": "application/vnd.apple.mpegurl",
  ".ts": "video/mp2t",
};

// The click/hover/fullscreen/panel pass needs longer than the fixture's
// 24 seconds. Repeating segment URIs without a discontinuity makes the
// timestamps run backwards and the picture freezes, so each repeat is a
// new HLS discontinuity sequence. The master playlist is untouched; only
// media playlists (the ones carrying EXTINF entries) are lengthened.
function lengthenPlaylist(text) {
  if (repeats < 2 || !/^#EXTINF:/m.test(text)) return text;
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const firstEntry = lines.findIndex((line) => line.startsWith("#EXTINF:"));
  if (firstEntry < 0) return text;
  const prelude = lines.slice(0, firstEntry)
    .filter((line) => line && line !== "#EXT-X-ENDLIST");
  const entries = [];
  let entry = null;
  for (const line of lines.slice(firstEntry)) {
    if (!line || line === "#EXT-X-ENDLIST") continue;
    if (line.startsWith("#EXTINF:")) {
      if (entry) entries.push(entry);
      entry = [line];
    } else if (entry) {
      entry.push(line);
    }
  }
  if (entry) entries.push(entry);
  const usable = entries.filter((linesForEntry) => {
    const duration = Number(linesForEntry[0].slice("#EXTINF:".length).split(",")[0]);
    // The audio fixture ends in a 23 ms tail segment. Repeating that tail
    // at every seam is needless; the real segments carry the proof.
    return !(entries.length > 1 && Number.isFinite(duration) && duration < 0.1);
  });
  if (!usable.length) return text;
  const out = [...prelude];
  for (let repeat = 0; repeat < repeats; repeat += 1) {
    if (repeat) out.push("#EXT-X-DISCONTINUITY");
    for (const linesForEntry of usable) out.push(...linesForEntry);
  }
  out.push("#EXT-X-ENDLIST", "");
  return out.join("\n");
}

const server = createServer((req, res) => {
  const name = basename(new URL(req.url, "http://127.0.0.1").pathname);
  const referer = req.headers.referer || "";
  const range = req.headers.range || "";
  console.log(`proof-stream-server ${req.method} ${name} referer=${referer ? "yes" : "no"} range=${range || "-"}`);
  if (expectedReferer && referer !== expectedReferer) {
    res.writeHead(403, { "Content-Type": "text/html" });
    res.end("<html><body>referer required</body></html>");
    return;
  }
  const file = join(mediaDir, name);
  const ext = name.slice(name.lastIndexOf("."));
  if (!TYPES[ext] || !existsSync(file)) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("not found");
    return;
  }
  const raw = readFileSync(file);
  const body = ext === ".m3u8"
    ? Buffer.from(lengthenPlaylist(raw.toString("utf8")), "utf8")
    : raw;
  const m = /^bytes=(\d+)-(\d*)$/.exec(range);
  if (m) {
    const start = Number(m[1]);
    const end = m[2] ? Math.min(Number(m[2]), body.length - 1) : body.length - 1;
    if (start > end) {
      res.writeHead(416, { "Content-Range": `bytes */${body.length}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      "Content-Type": TYPES[ext],
      "Content-Range": `bytes ${start}-${end}/${body.length}`,
      "Accept-Ranges": "bytes",
      "Content-Length": end - start + 1,
    });
    res.end(body.subarray(start, end + 1));
    return;
  }
  res.writeHead(200, {
    "Content-Type": TYPES[ext],
    "Accept-Ranges": "bytes",
    "Content-Length": body.length,
  });
  res.end(body);
});

server.listen(0, "127.0.0.1", () => {
  const port = server.address().port;
  writeFileSync(portFile, String(port));
  console.log(`proof-stream-server listening port=${port} dir=${mediaDir} repeats=${repeats}`);
});
