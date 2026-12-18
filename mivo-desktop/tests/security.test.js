// Security regression tests (v1.4.5): CSP without script
// 'unsafe-inline', no inline event handlers, Google tokens never
// persisted by the frontend, test-gated packaging.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const orch = require("../src/orchestrator.js");

test("CSP script-src has no unsafe-inline and no remote scripts", () => {
  const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
  const csp = conf.app.security.csp;
  const script = csp.split(";").map((s) => s.trim())
    .find((s) => s.startsWith("script-src"));
  assert.equal(script, "script-src 'self'");
  // v1.5.3: trailers play in YouTube's normal embedded player —
  // the ONLY frames allowed. Episode/movie streams stay extracted
  // into Mivo's player; no broad frame permission.
  const frame = csp.split(";").map((s) => s.trim())
    .find((s) => s.startsWith("frame-src"));
  assert.equal(frame,
    "frame-src https://www.youtube-nocookie.com https://www.youtube.com");
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /form-action 'none'/);
});

test("no inline event handlers or inline scripts in the frontend", () => {
  for (const f of ["src/main.js", "src/index.html"]) {
    const src = read(f);
    assert.doesNotMatch(src, /\son(load|error|click|toggle|change|input|submit)=/,
      `${f} must use delegated listeners, not inline handlers`);
  }
  assert.doesNotMatch(read("src/index.html"), /<script>/);
  assert.match(read("src/index.html"), /boot-guard\.js/);
});

test("frontend never persists Google tokens", () => {
  const main = read("src/main.js");
  assert.doesNotMatch(main, /accessToken:|refreshToken: r\./);
  assert.match(main, /google_token_store/); // legacy migration
  assert.match(main, /google_token_delete/); // sign-out clears store
  const lib = read("src-tauri/src/lib.rs");
  assert.match(lib, /keyring::Entry::new/); // Credential Manager
  assert.doesNotMatch(lib, /pub access_token|pub refresh_token/);
});

test("scrubGoogleAccount drops every token field", () => {
  const out = orch.scrubGoogleAccount({
    name: "M", email: "m@example.com", picture: "p", expiresAt: 1,
    accessToken: "a", refreshToken: "r", access_token: "a2",
    refresh_token: "r2", idToken: "i",
  });
  assert.deepEqual(out, { name: "M", email: "m@example.com",
    picture: "p", expiresAt: 1 });
  assert.equal(orch.scrubGoogleAccount(null), null);
});

test("createSingleFlight shares one run and resets after", async () => {
  let calls = 0;
  const fn = orch.createSingleFlight(async (x) => {
    calls++; await new Promise((r) => setTimeout(r, 10)); return x * 2;
  });
  const [a, b] = await Promise.all([fn(2), fn(3)]);
  assert.equal(a, 4); assert.equal(b, 4); assert.equal(calls, 1);
  assert.equal(await fn(5), 10); assert.equal(calls, 2);
});

test("packaging is gated on JS + Rust tests", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.match(pkg.scripts.prebuild, /npm test/);
  assert.match(pkg.scripts.prebuild, /cargo test/);
  // v1.8.63: the test script globs the directory instead of listing
  // every file by hand, which twice dropped a new test during landing.
  assert.match(pkg.scripts.test, /tests\/\*\.test\.js/);
  const files = require("node:fs").readdirSync("tests")
    .filter((f) => f.endsWith(".test.js"));
  assert.ok(files.length > 50, "the glob must cover the suite");
  const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
  assert.deepEqual(conf.bundle.targets, ["nsis", "msi"]);
});
