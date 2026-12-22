// Serve the gate's local media with CORS.
//
// hls.js fetches playlists and segments with XHR/fetch, and the app page
// is a different origin (http://tauri.localhost). Python's http.server
// sends no Access-Control-Allow-Origin, so every HLS fixture fetch was
// blocked and hls.js reported zero levels and zero audio tracks - the
// player then had nothing to play and the panel described an empty
// stream. A plain <video src> does not need CORS, which is why the mkv
// case always played.
import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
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

createServer((req, res) => {
  const url = decodeURIComponent((req.url || "/").split("?")[0]);
  const path = join(root, normalize(url).replace(/^(\.\.[/\\])+/, ""));
  const head = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "*",
    "Access-Control-Expose-Headers": "*",
    "Cache-Control": "no-store",
  };
  if (req.method === "OPTIONS") { res.writeHead(204, head); res.end(); return; }
  let size = 0;
  try { size = statSync(path).size; } catch {
    res.writeHead(404, head); res.end("not found"); return;
  }
  res.writeHead(200, {
    ...head,
    "Content-Type": types[extname(path).toLowerCase()] || "application/octet-stream",
    "Content-Length": size,
  });
  createReadStream(path).pipe(res);
}).listen(port, "127.0.0.1", () => {
  console.log(`serving ${root} on http://127.0.0.1:${port} with CORS`);
});
