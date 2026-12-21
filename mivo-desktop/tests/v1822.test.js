// v1.8.24 build-failure repair: the v1.8.21 proxy redirect cap
// declared `hops` in proxy_fetch_h but incremented it inside
// fetch_page_once, whose bounded loop has no such variable and
// whose error type is FetchPageError -- three compile errors that
// failed the Windows prebuild cargo gate while JS tests passed.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")
  .replace(/\r\n/g, "\n");
const lib = read("src-tauri/src/lib.rs");

test("stream redirect cap lives in proxy_fetch_h, not fetch_page_once", () => {
  const fetchPage = lib.slice(lib.indexOf("async fn fetch_page_once"),
    lib.indexOf("async fn fetch_page_ctx"));
  assert.ok(!fetchPage.includes("hops +="), fetchPage);
  assert.ok(!fetchPage.includes("too many stream redirects"), fetchPage);
  const proxy = lib.slice(lib.indexOf("async fn proxy_fetch_h"),
    lib.indexOf("let stream = current.as_str();"));
  assert.ok(proxy.includes("let mut hops = 0usize;"), proxy);
  assert.ok(proxy.includes("hops += 1;"), proxy);
  assert.ok(proxy.includes("if hops > 10"), proxy);
  assert.ok(proxy.includes(
    'return Err("too many stream redirects".to_string());'), proxy);
});

test("version is 1.8.64 everywhere", () => {
  assert.strictEqual(JSON.parse(read("package.json")).version, "1.8.146");
  assert.ok(read("src-tauri/Cargo.toml").includes('version = "1.8.146"'));
  assert.strictEqual(
    JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.8.146");
  assert.ok(read("src-tauri/Cargo.lock").includes(
    'name = "mivo-desktop"\nversion = "1.8.146"'));
});
