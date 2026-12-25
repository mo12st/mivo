const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const rust = fs.readFileSync(path.join(__dirname,
  "../src-tauri/src/mpv_window.rs"), "utf8");

test("Stage1 native rect is physical pixels and viewport-clipped", () => {
  const slice = main.slice(main.indexOf("let nativeRect = null;"),
    main.indexOf("// What mpv is really drawing"));
  const el = {
    getBoundingClientRect: () => ({ left: -100, top: 0, width: 1000, height: 800 }),
    querySelector: (sel) => sel === ".top"
      ? { getBoundingClientRect: () => ({ top: 0, bottom: 80 }) }
      : { hidden: true, getBoundingClientRect: () => ({ top: 700, bottom: 800 }) },
  };
  const window = { innerWidth: 1000, innerHeight: 800, devicePixelRatio: 1.5,
    __TAURI__: { core: { invoke: () => Promise.resolve() } } };
  const rect = new Function("$", "window", "currentPlayback",
    `${slice}\nreturn nativeVideoRect;`)(
    (s) => s === "#player" ? el : null, window, { native: true })();
  assert.deepEqual(rect, { x: 0, y: 120, w: 1350, h: 930 });
});

test("Stage1 forwarded pointer, panels, tracks and switch state are wired", () => {
  // The subclass of mpv's child never installed (cross-thread, run
  // 51694500853); picture pointer comes from the WH_MOUSE_LL hook.
  assert.match(rust, /SetWindowsHookExW\(14/);
  assert.ok(!/SetWindowSubclass/.test(rust), "futile subclass is gone");
  assert.ok(!/0x0000_0020/.test(rust), "no WS_EX_TRANSPARENT");
  assert.match(rust, /"aid" =>/);
  assert.match(rust, /"sid" =>/);
  assert.match(rust, /"sub-add" \| "audio-add"/);
  assert.match(rust, /track-list\/count/);
  assert.match(rust, /paused-for-cache/);
  assert.match(main, /MutationObserver\(\(\) => nativeSyncRect\(true\)\)/);
  assert.match(main, /data-naudio/);
  assert.match(main, /data-nsub/);
  assert.match(main, /nativeCommand\("sub-add", path\)/);
  assert.match(main, /startAt: seekTarget \?\? \(nat \? \(nativeState\?\.time/);
  assert.match(main, /document\.fullscreenElement \|\| nativeWindowFs\)\s*\n\s*setPlayerFullscreen\(false\)/);
  assert.match(main, /state\?\.w > 0 && dur > 0/);
});
