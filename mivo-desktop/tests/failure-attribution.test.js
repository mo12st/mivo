// Who owns a failed attempt: the player, the proxy, or the CDN.
//
// Named for his 22 Dec run: the player reported unsupported-format on a
// proxied URL, the log recorded origin=player, and 690ms later the probe
// found the proxy had answered 502 with a text/plain body. The first
// line blamed the format layer for the proxy's error, which is the one
// thing this attribution exists to prevent.

const test = require("node:test");
const assert = require("node:assert/strict");
const O = require("../src/orchestrator.js");

const PROXY = "http://mivo-stream.localhost/stream?u=x";
const DIRECT = "https://cdn.example/master.m3u8";

test("a proxied format failure with no status yet is the proxy's, not the player's", () => {
  const a = O.failureAttribution({ url: PROXY, category: "unsupported-format", httpStatus: 0 });
  assert.equal(a.origin, "proxy");
  assert.equal(a.code, "proxy-unverified");
});

test("the same holds for decode, container and codec categories", () => {
  for (const category of ["decode", "unsupported-container", "unsupported-codec"]) {
    const a = O.failureAttribution({ url: PROXY, category, httpStatus: 0 });
    assert.equal(a.origin, "proxy", category);
    assert.equal(a.code, "proxy-unverified", category);
  }
});

test("a known proxy 5xx still wins, and still names the status", () => {
  const a = O.failureAttribution({ url: PROXY, category: "unsupported-format", httpStatus: 502 });
  assert.equal(a.origin, "proxy");
  assert.equal(a.code, "proxy-502");
});

test("a direct URL keeps blaming the player for a format failure", () => {
  const a = O.failureAttribution({ url: DIRECT, category: "unsupported-format", httpStatus: 0 });
  assert.equal(a.origin, "player");
  assert.equal(a.code, "unsupported-format");
});

test("a proxy transport failure is still transport, not unverified", () => {
  const a = O.failureAttribution({
    url: PROXY, category: "unsupported-format", httpStatus: 0,
    message: "connection reset by peer" });
  assert.equal(a.origin, "proxy");
  assert.equal(a.code, "proxy-transport");
});

test("a failure header from the CDN still outranks the unverified default", () => {
  const a = O.failureAttribution({
    url: PROXY, category: "unsupported-format", httpStatus: 0,
    failureHeader: "html-response" });
  assert.equal(a.origin, "cdn");
  assert.equal(a.code, "html-response");
});
