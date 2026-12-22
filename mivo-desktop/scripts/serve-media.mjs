// Serve the gates' local media with CORS and HTTP Range.
//
// Two reasons this exists instead of python -m http.server:
//  - hls.js fetches playlists with XHR from http://tauri.localhost, and a
//    server without Access-Control-Allow-Origin is blocked (the audio
//    gate read zero audio tracks for a day because of that).
//  - the download engine resumes with a Range request; a server that
//    answers 200 to a Range request makes it restart from zero, which is
//    exactly the behaviour the download gate has to rule out.
//
// /synth/<bytes>.bin streams a synthetic file of exactly that many bytes,
// so a download test needs no large fixture on disk and the declared size
// and the served size are the same number by construction.
import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { Readable } from "node:stream";
import { extname, join, normalize } from "node:path";

const port = Number(process.argv[2] || 8731);
const root = process.argv[3] || "mivo-desktop/tests/media";
const types = {
  ".m3u8": "application/vnd.apple.mpegurl",
  ".ts": "video/mp2t",
  ".mkv": "video/x-matroska",
  ".mp4": "video/mp4",
  ".vtt": "text/vtt",
};

function rangeOf(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || "").trim());
  if (!m) return null;
  const start = m[1] === "" ? size - Number(m[2]) : Number(m[1]);
  const end = m[2] === "" || m[1] === "" ? size - 1 : Number(m[2]);
  if (!Number.isFinite(start) || start < 0 || start >= size) return "bad";
  return { start, end: Math.min(end, size - 1) };
}

function synthStream(size, start, end) {
  let sent = start;
  const chunk = Buffer.alloc(64 * 1024, 0x61);
  return new Readable({
    read() {
      if (sent > end) { this.push(null); return; }
      const n = Math.min(chunk.length, end - sent + 1);
      sent += n;
      this.push(chunk.subarray(0, n));
    },
  });
}

createServer((req, res) => {
  const url = decodeURIComponent((req.url || "/").split("?")[0]);
  const head = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "*",
    "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
  };
  if (req.method === "OPTIONS") { res.writeHead(204, head); res.end(); return; }

  const synth = /^\/synth\/(\d+)\.bin$/.exec(url);
  if (synth) {
    const size = Number(synth[1]);
    const r = rangeOf(req.headers.range, size);
    if (r === "bad") { res.writeHead(416, { ...head, "Content-Range": `bytes */${size}` }); res.end(); return; }
    if (r) {
      res.writeHead(206, { ...head, "Content-Type": "application/octet-stream",
        "Content-Length": r.end - r.start + 1,
        "Content-Range": `bytes ${r.start}-${r.end}/${size}` });
      synthStream(size, r.start, r.end).pipe(res);
      return;
    }
    res.writeHead(200, { ...head, "Content-Type": "application/octet-stream", "Content-Length": size });
    synthStream(size, 0, size - 1).pipe(res);
    return;
  }

  const path = join(root, normalize(url).replace(/^(\.\.[/\\])+/, ""));
  let size = 0;
  try { size = statSync(path).size; } catch {
    res.writeHead(404, head); res.end("not found"); return;
  }
  const type = types[extname(path).toLowerCase()] || "application/octet-stream";
  const r = rangeOf(req.headers.range, size);
  if (r === "bad") { res.writeHead(416, { ...head, "Content-Range": `bytes */${size}` }); res.end(); return; }
  if (r) {
    res.writeHead(206, { ...head, "Content-Type": type,
      "Content-Length": r.end - r.start + 1,
      "Content-Range": `bytes ${r.start}-${r.end}/${size}` });
    createReadStream(path, { start: r.start, end: r.end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...head, "Content-Type": type, "Content-Length": size });
  createReadStream(path).pipe(res);
}).listen(port, "127.0.0.1", () => {
  console.log(`serving ${root} on http://127.0.0.1:${port} with CORS and Range`);
});
