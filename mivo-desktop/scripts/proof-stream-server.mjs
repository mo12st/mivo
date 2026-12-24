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
// Usage: node proof-stream-server.mjs <mediaDir> <portFile> <referer>
import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, basename } from "node:path";

const mediaDir = process.argv[2];
const portFile = process.argv[3];
const expectedReferer = process.argv[4] || "";
if (!mediaDir || !portFile) {
  console.error("usage: proof-stream-server.mjs <mediaDir> <portFile> <referer>");
  process.exit(2);
}

const TYPES = {
  ".m3u8": "application/vnd.apple.mpegurl",
  ".ts": "video/mp2t",
};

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
  const body = readFileSync(file);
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
  console.log(`proof-stream-server listening port=${port} dir=${mediaDir}`);
});
