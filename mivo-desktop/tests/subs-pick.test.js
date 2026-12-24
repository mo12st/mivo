// The bar's "Load from file" row: the app's half.
//
// The row is drawn by the bar, the picker belongs to the webview, and the
// bytes are written by the app. Each rule here is one that would look like
// "the row does nothing" if it broke: the extension gate, the size gate, the
// empty-file gate, and the fact that a good pick ends with the bar being told
// the path. The Rust side is checked as text, because its own unit tests only
// run once the module is declared in lib.rs.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const P = require("../src/subs-pick.js");

const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const html = fs.readFileSync(path.join(__dirname, "../src/index.html"), "utf8");
const rust = fs.readFileSync(path.join(__dirname, "../src-tauri/src/subs_pick.rs"), "utf8");
const bar = fs.readFileSync(path.join(__dirname, "../src-tauri/src/mivo_bar.lua"), "utf8");

function fakeFile(name, text) {
  return { name, size: Buffer.byteLength(text, "utf8"), text: async () => text };
}

test("the picker offers exactly the formats the player reads", () => {
  assert.deepEqual(P.EXTENSIONS, ["srt", "ass", "ssa", "vtt"]);
  assert.equal(P.ACCEPT, ".srt,.ass,.ssa,.vtt");
});

test("a name is read by its last dot, and case does not matter", () => {
  assert.equal(P.extensionOf("Show.S01E02.EN.srt"), "srt");
  assert.equal(P.extensionOf("C:\\Users\\me\\Downloads\\track.ASS"), "ass");
  assert.equal(P.extensionOf("/home/me/sub.vtt"), "vtt");
  assert.equal(P.extensionOf("noextension"), "");
  assert.equal(P.extensionOf(".srt"), "");
  assert.equal(P.extensionOf(""), "");
});

test("anything that is not a subtitle is refused, with a reason", () => {
  assert.match(P.refuseReason({ name: "notes.txt", size: 10 }), /not txt/);
  assert.match(P.refuseReason({ name: "noextension", size: 10 }), /no extension/);
  assert.match(P.refuseReason({ name: "empty.srt", size: 0 }), /empty/);
  assert.match(P.refuseReason(null), /no file/);
  const big = { name: "huge.srt", size: P.MAX_BYTES + 1 };
  assert.match(P.refuseReason(big), /limit/);
  assert.equal(P.refuseReason({ name: "ok.srt", size: 120 }), "");
});

test("a good pick hands the text to the app and tells the bar the path", async () => {
  const calls = [];
  const out = await P.accept(fakeFile("Show.EN.srt", "1\n00:00:01,000 --> 00:00:02,000\nhello\n"), {
    invoke: async (cmd, args) => { calls.push(["invoke", cmd, args.name]); return "C:\\Temp\\mivo-subs\\Show-1.srt"; },
    tellBar: (name, arg) => calls.push(["bar", name, arg]),
  });
  assert.equal(out.ok, true);
  assert.equal(out.path, "C:\\Temp\\mivo-subs\\Show-1.srt");
  assert.deepEqual(calls, [
    ["invoke", "subs_load_file", "Show.EN.srt"],
    ["bar", "sub-file", "C:\\Temp\\mivo-subs\\Show-1.srt"],
  ]);
});

test("a refused pick never reaches the app and never tells the bar", async () => {
  const calls = [];
  const out = await P.accept(fakeFile("notes.txt", "not a subtitle"), {
    invoke: async () => { calls.push("invoke"); return "x"; },
    tellBar: () => calls.push("bar"),
  });
  assert.equal(out.ok, false);
  assert.deepEqual(calls, []);
});

test("a file of nothing but whitespace is refused, not added as an empty track", async () => {
  const out = await P.accept(fakeFile("blank.srt", "   \n\n  "), {
    invoke: async () => "should not be called",
    tellBar: () => {},
  });
  assert.equal(out.ok, false);
  assert.match(out.reason, /empty/);
});

test("the webview loads the module and routes the bar's ask into it", () => {
  assert.match(html, /<script src="subs-pick\.js"><\/script>/);
  assert.match(main, /name === "mivo-subfile"/);
  assert.match(main, /MivoSubsPick\?*\.open\(/);
  // The path the bar gets back is the app's, not the bar's guess.
  assert.match(main, /tellBar: nativeTellBar/);
});

test("the Rust command only writes subtitle formats, and writes what it was given", () => {
  for (const ext of ["srt", "ass", "ssa", "vtt"]) assert.match(rust, new RegExp(`"${ext}"`));
  assert.match(rust, /MAX_TEXT_BYTES/);
  assert.match(rust, /fn subs_load_file\(name: String, text: String\)/);
  assert.match(rust, /#\[tauri::command\]/);
  // It writes into the app's own temp directory, not beside the user's files.
  assert.match(rust, /temp_dir\(\)/);
  assert.match(rust, /"mivo-subs"/);
});

test("the bar has a real row and a handler for the path that comes back", () => {
  assert.match(bar, /register_script_message\("sub-file"/);
  assert.match(bar, /script-message", "mivo-subfile"/);
  assert.match(bar, /sub-add/);
});
