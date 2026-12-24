// The detail shader stage: off by default, vendored, and never claimed.
//
// He asked for something that increases detail. A shader cannot add detail
// that is not there, but it can rebuild edges that compression destroyed, and
// that is a visible difference at 1080 on anime. These tests hold the four
// things that would make the row dishonest: a default that changes his
// picture, a preset fetched at runtime, a preset that cannot load still
// drawn as on, and a trace that stops saying which stage is running.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (name) => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const main = read("src/main.js");
const mpv = read("src-tauri/src/mpv_window.rs");
const i18n = read("src/i18n.js");
const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
const root = path.join(__dirname, "..");

test("the stage is off until he asks for it", () => {
  assert.match(main, /shaderPreset: "off"/);
  assert.match(mpv, /shader: "off"\.to_string\(\)/);
  // Off means no glsl-shaders option is written at all.
  assert.match(mpv, /if let Some\(files\) = shader_files\(&nopt\.shader\) \{/);
});

test("the presets ship with the installer and are never fetched", () => {
  assert.deepEqual(conf.bundle.resources["resources/shaders/"], "shaders/");
  for (const name of ["Anime4K_Clamp_Highlights.glsl", "Anime4K_Restore_CNN_M.glsl",
    "Anime4K_Restore_CNN_Soft_M.glsl", "Anime4K-LICENSE.txt"]) {
    const p = path.join(root, "src-tauri", "resources", "shaders", name);
    assert.ok(fs.existsSync(p), `${name} is not vendored`);
    assert.ok(fs.statSync(p).size > 200, `${name} looks empty`);
  }
  // MIT, and the licence text travels with the files.
  const licence = read("src-tauri/resources/shaders/Anime4K-LICENSE.txt");
  assert.match(licence, /MIT License/);
  assert.match(licence, /bloc97/);
  // No network anywhere in the shader path.
  const stage = mpv.slice(mpv.indexOf("fn shader_files"), mpv.indexOf("const MIVO_BAR_LUA"));
  assert.ok(!/reqwest|http/i.test(stage), "the shader stage must not fetch anything");
});

test("a preset that cannot load is never drawn as running", () => {
  // Availability is read from the bundle, and the play only sends a preset it
  // can back.
  assert.match(mpv, /pub fn mpv_shader_presets\(\) -> ShaderPresets/);
  assert.match(mpv, /pub anime: bool/);
  assert.match(mpv, /pub gentle: bool/);
  assert.match(main, /invoke\("mpv_shader_presets"\)/);
  assert.match(main, /function nativeShaderChoice\(\)/);
  assert.match(main, /if \(nativeShaderStatus && nativeShaderStatus\[preset\] === false\) return "missing";/);
  assert.match(main, /shader: shader === "missing" \? "off" : shader,/);
  // And a compile failure is reported, not swallowed.
  assert.match(mpv, /request_log_messages/);
  assert.match(mpv, /emit\("mivo:\/\/mpv-shader-failed", line\)/);
  assert.match(main, /ev\.listen\("mivo:\/\/mpv-shader-failed"/);
  assert.match(main, /toast\(t\("shaderFailed"\), "alert"\)/);
});

test("the trace names the stage that is running", () => {
  assert.match(main, /shader=\$\{nativeShaderChoice\(\)\}/);
  assert.match(main, /diag-native-scale shader=failed/);
});

test("both presets and their labels exist in both languages", () => {
  for (const key of ["shaderStage", "shaderStageBody", "shaderOff", "shaderAnime",
    "shaderGentle", "shaderUnavailable", "shaderFailed"]) {
    assert.equal((i18n.match(new RegExp(`\\b${key}:`, "g")) || []).length, 2, key);
  }
  // The two presets are the two files the Rust side knows about.
  assert.match(mpv, /"anime" => &\["Anime4K_Clamp_Highlights\.glsl", "Anime4K_Restore_CNN_M\.glsl"\]/);
  assert.match(mpv, /"gentle" => &\["Anime4K_Clamp_Highlights\.glsl", "Anime4K_Restore_CNN_Soft_M\.glsl"\]/);
});
