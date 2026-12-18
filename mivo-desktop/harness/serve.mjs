/* Mivo play-path harness — static server.
 *
 * Serves the real app (mivo-desktop/src) exactly as the webview loads it, and
 * the local HLS fixture from harness/media. Every media request is logged with
 * its time so a scenario can say whether the manifest or a segment was the
 * thing that was slow.
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".m3u8": "application/vnd.apple.mpegurl",
  ".ts": "video/mp2t",
  ".mp4": "video/mp4",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

function safeJoin(root, urlPath) {
  const p = normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, "");
  const full = join(root, p);
  if (!full.startsWith(root + sep) && full !== root) return null;
  return full;
}

export function startServer({ srcDir, mediaDir }) {
  const media = [];
  const requests = [];
  const started = Date.now();
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const path = url.pathname;
    let root = srcDir;
    let rel = path === "/" ? "/index.html" : path;
    if (path.startsWith("/media/")) {
      root = mediaDir;
      rel = path.slice("/media".length);
    }
    const file = safeJoin(root, rel);
    if (!file) {
      res.writeHead(403).end("forbidden");
      return;
    }
    try {
      requests.push({ t: Date.now() - started, path, status: 200 });
      const body = await readFile(file);
      const type = TYPES[extname(file)] || "application/octet-stream";
      const headers = { "content-type": type, "cache-control": "no-store" };
      if (path.startsWith("/media/")) {
        media.push({ t: Date.now() - started, path, status: 200, bytes: body.length });
        headers["access-control-allow-origin"] = "*";
      }
      res.writeHead(200, headers).end(body);
    } catch {
      if (path.startsWith("/media/")) media.push({ t: Date.now() - started, path, status: 404, bytes: 0 });
      requests.push({ t: Date.now() - started, path, status: 404 });
      res.writeHead(404, { "content-type": "text/plain" }).end("not found");
    }
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        media,
        requests,
        mark: () => Date.now() - started,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}
