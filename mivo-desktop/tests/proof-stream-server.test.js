const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.join(__dirname, "..");

async function waitForPort(portFile, child) {
  const until = Date.now() + 10000;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`proof server exited ${child.exitCode}`);
    if (fs.existsSync(portFile)) {
      const port = Number(fs.readFileSync(portFile, "utf8").trim());
      if (port > 0) return port;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("proof server never wrote its port");
}

test("proof stream lengthens media playlists with discontinuities and keeps the referer gate", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mivo-proof-stream-"));
  const portFile = path.join(dir, "port");
  const referer = "https://proof.invalid/watch";
  const child = spawn(process.execPath, [
    path.join(root, "scripts/proof-stream-server.mjs"),
    path.join(root, "tests/media/hls-ar-two"),
    portFile,
    referer,
    "6",
  ], { stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => {
    child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const port = await waitForPort(portFile, child);
  const base = `http://127.0.0.1:${port}`;

  const refused = await fetch(`${base}/stream_video.m3u8`);
  assert.equal(refused.status, 403);

  const headers = { referer };
  const master = await (await fetch(`${base}/master.m3u8`, { headers })).text();
  assert.match(master, /#EXT-X-STREAM-INF/);
  assert.doesNotMatch(master, /#EXT-X-DISCONTINUITY/);

  const video = await (await fetch(`${base}/stream_video.m3u8`, { headers })).text();
  const durations = [...video.matchAll(/^#EXTINF:([\d.]+),/gm)]
    .map((match) => Number(match[1]));
  assert.equal(durations.length, 36);
  assert.equal(durations.reduce((sum, duration) => sum + duration, 0), 144);
  assert.equal((video.match(/^#EXT-X-DISCONTINUITY$/gm) || []).length, 5);
  assert.match(video, /#EXT-X-ENDLIST\s*$/);

  const audio = await (await fetch(`${base}/stream_Egyptian.m3u8`, { headers })).text();
  assert.doesNotMatch(audio, /#EXTINF:0\.023222,/);
  assert.equal((audio.match(/^#EXT-X-DISCONTINUITY$/gm) || []).length, 5);

  const ranged = await fetch(`${base}/video_seg000.ts`, {
    headers: { ...headers, range: "bytes=0-99" },
  });
  assert.equal(ranged.status, 206);
  assert.equal((await ranged.arrayBuffer()).byteLength, 100);
});
