// Frame export: artwork in, premultiplied BGRA out, and a file the bar blits.
//
// The card's still is the one thing in the bar that cannot be drawn from a
// path: `overlay-add` takes pixels. Each rule here is one that would show up
// as a wrong picture rather than an error: the channel order, the
// premultiply, the fit, and the fact that the app's bytes are what get drawn.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../src/frame-export.js");

const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const html = fs.readFileSync(path.join(__dirname, "../src/index.html"), "utf8");
const rust = fs.readFileSync(path.join(__dirname, "../src-tauri/src/frame_export.rs"), "utf8");

test("straight RGBA becomes premultiplied BGRA", () => {
  // One opaque red pixel, one half-alpha green, one transparent blue.
  const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0]);
  const out = F.toBgraPremultiplied(rgba);
  assert.deepEqual([...out.slice(0, 4)], [0, 0, 255, 255]);
  // 255 * 128 / 255 = 128, and the alpha stays 128.
  assert.deepEqual([...out.slice(4, 8)], [0, 128, 0, 128]);
  assert.deepEqual([...out.slice(8, 12)], [0, 0, 0, 0]);
});

test("the still is fitted into the card's plate without growing it", () => {
  assert.deepEqual(F.fitSize(1920, 1080, 320, 180), { w: 320, h: 180 });
  assert.deepEqual(F.fitSize(640, 640, 320, 180), { w: 180, h: 180 });
  assert.deepEqual(F.fitSize(160, 90, 320, 180), { w: 160, h: 90 });
  assert.deepEqual(F.fitSize(0, 0, 320, 180), { w: 0, h: 0 });
});

test("a full export asks the app for the bytes, then writes what it drew", async () => {
  const calls = [];
  const out = await F.exportStill({
    url: "https://image.example/x.jpg",
    invoke: async (cmd, args) => {
      calls.push([cmd, args.width || args.url, args.data ? args.data.length : 0]);
      if (cmd === "frame_image_bytes") return Buffer.from([0xff, 0xd8, 1, 2]).toString("base64");
      return "C:\\Temp\\mivo-bar\\frames\\still-0-320x180.rgba";
    },
    name: "still",
    decode: async () => ({ width: 1920, height: 1080 }),
    draw: async (bitmap, size) => new Uint8Array(size.w * size.h * 4).fill(200),
  });
  assert.equal(out.ok, true);
  assert.deepEqual(out.width, 320);
  assert.equal(out.path.endsWith("still-0-320x180.rgba"), true);
  assert.deepEqual(calls.map((c) => c[0]), ["frame_image_bytes", "frame_write"]);
  // The write carries the pixels, and 320x180 BGRA is 230400 bytes.
  assert.equal(calls[1][2], Math.ceil((320 * 180 * 4) / 3) * 4);
});

test("an export that cannot get its bytes says so instead of drawing a blank", async () => {
  const out = await F.exportStill({
    url: "",
    invoke: async () => "x",
    decode: async () => ({}),
    draw: async () => new Uint8Array(0),
  });
  assert.equal(out.ok, false);
  assert.match(out.reason, /no artwork/);
  const none = await F.exportStill({
    url: "https://image.example/x.jpg",
    invoke: async () => "",
    decode: async () => ({}),
    draw: async () => new Uint8Array(0),
  });
  assert.equal(none.ok, false);
  assert.match(none.reason, /no artwork bytes/);
});

test("the Rust side fetches only http artwork and writes only whole frames", () => {
  assert.match(rust, /fn frame_image_bytes\(url: String\)/);
  assert.match(rust, /fn frame_write\(name: String, data: String, width: u32, height: u32\)/);
  assert.match(rust, /starts_with\("http:\/\/"\)/);
  assert.match(rust, /MAX_IMAGE_BYTES/);
  assert.match(rust, /bytes\.len\(\) != want/);
  assert.match(rust, /"mivo-bar"\)\.join\("frames"\)/);
});

test("the webview loads the module", () => {
  assert.match(html, /<script src="frame-export\.js"><\/script>/);
});
