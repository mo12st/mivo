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

// bps throttles the stream so a download can be observed, paused and
// interrupted while it is still running. A local 300 MB file otherwise
// finishes in about three seconds and there is nothing to pause.
function synthStream(size, start, end, bps) {
  let sent = start;
  let timer = null;
  const chunk = Buffer.alloc(64 * 1024, 0x61);
  const every = bps > 0 ? Math.max(1, Math.round((chunk.length / bps) * 1000)) : 0;
  return new Readable({
    read() {
      if (timer) return; // one pump only: extra read() calls must not add streams
      const push = this.push.bind(this);
      const step = () => {
        if (sent > end) { push(null); return false; }
        const n = Math.min(chunk.length, end - sent + 1);
        sent += n;
        push(chunk.subarray(0, n));
        return true;
      };
      if (!every) { while (step()) { /* as fast as the socket takes it */ } return; }
      if (!step()) return;
      timer = setInterval(() => {
        if (!step()) { clearInterval(timer); timer = null; }
      }, every);
      this.on("close", () => { if (timer) { clearInterval(timer); timer = null; } });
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
  const bps = Number(new URLSearchParams((req.url || "").split("?")[1] || "").get("bps") || 0);
  if (synth) {
    const size = Number(synth[1]);
    const r = rangeOf(req.headers.range, size);
    if (r === "bad") { res.writeHead(416, { ...head, "Content-Range": `bytes */${size}` }); res.end(); return; }
    if (r) {
      res.writeHead(206, { ...head, "Content-Type": "application/octet-stream",
        "Content-Length": r.end - r.start + 1,
        "Content-Range": `bytes ${r.start}-${r.end}/${size}` });
      synthStream(size, r.start, r.end, bps).pipe(res);
      return;
    }
    res.writeHead(200, { ...head, "Content-Type": "application/octet-stream", "Content-Length": size });
    synthStream(size, 0, size - 1, bps).pipe(res);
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
