// A proxied request that never arrives and one that is refused both
// reach the player as the same opaque networkError. The proxy names
// its own entry and its own transport failure, and a failed fetch
// answers with CORS headers so hls.js can see the status instead of
// reporting a CORS block.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const rust = fs.readFileSync(
  path.join(__dirname, "..", "src-tauri", "src", "lib.rs"), "utf8");
const js = fs.readFileSync(
  path.join(__dirname, "..", "src", "main.js"), "utf8");

test("the proxy names every entry", () => {
  assert.match(rust, /proxy-in host=\{proxy_host\} range=\{/);
});

test("the proxy names a transport failure without the signed URL", () => {
  assert.match(rust, /proxy-fail host=\{proxy_host\} err=\{msg\}/);
  assert.match(rust, /e\.replace\(stream\.as_str\(\), proxy_host\.as_str\(\)\)/);
});

test("a failed fetch carries CORS headers", () => {
  const at = rust.indexOf("proxy-fail host={proxy_host}");
  assert.ok(at > 0);
  const tail = rust.slice(at, at + 700);
  assert.match(tail, /Access-Control-Allow-Origin/);
});

test("the engine error names its status and message", () => {
  assert.match(js, /hls-error type=\$\{data\?\.type \|\| "\?"\} details=/);
  assert.match(js, /status=\$\{data\?\.response\?\.code \?\? "-"\}/);
  assert.match(js, /msg=\$\{String\(data\?\.error\?\.message/);
});
