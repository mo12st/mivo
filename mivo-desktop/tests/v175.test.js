// v1.7.5: CloudStream compatibility foundation — honest extension
// classification, adapter kinds, SSRF-safe redirects, direct-media
// extraction short-circuit. Plugin code never executes on desktop.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const ORCH = require("../src/orchestrator.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8");
const lib = fs.readFileSync(
  path.join(__dirname, "../src-tauri/src/lib.rs"), "utf8");
const downloads = fs.readFileSync(
  path.join(__dirname, "../src-tauri/src/downloads.rs"), "utf8");

const ctx = {
  nativeVerified: new Set(["HiAnime"]),
  nativeEngine: new Set(["HiAnime"]),
};

test("extension classes: native, engine, guessed, unsupported, down", () => {
  const c = (pl, extra = {}) =>
    ORCH.classifyExtension(pl, { ...ctx, ...extra });
  assert.equal(c({ internalName: "HiAnime", name: "HiAnime" }).compatClass,
    "native-verified");
  const excluded = c({ internalName: "Anim3rb", name: "Anime3rb" },
    { domain: "anime3rb.com" });
  assert.equal(excluded.compatClass, "unsupported");
  assert.equal(excluded.playablePath, false);
  assert.equal(c({ internalName: "SomeSite", name: "SomeSite" },
    { domain: "somesite.tv" }).compatClass, "pc-engine");
  assert.equal(c({ internalName: "SomeSite", name: "SomeSite" },
    { domain: "somesite.com", guessed: true }).compatClass, "guessed-domain");
  const noDomain = c({ internalName: "Mystery", name: "Mystery" });
  assert.equal(noDomain.compatClass, "unsupported");
  assert.equal(noDomain.requiresJvm, true);
  assert.equal(noDomain.playablePath, false);
  // Repo-marked DOWN wins over a native adapter claim.
  assert.equal(c({ internalName: "HiAnime", name: "HiAnime", status: 0 })
    .compatClass, "marked-down");
  assert.equal(c({ internalName: "MegaProvider", name: "Mega" }).compatClass,
    "meta");
  // No class ever claims the Android plugin code runs here.
  for (const pl of [{ internalName: "HiAnime", name: "H" },
                    { internalName: "X", name: "X" }])
    assert.equal(c(pl, { domain: "x.tv" }).codeExecutable, false);
});

test("compatibility summary never counts guesses as reachable", () => {
  const classified = [
    ORCH.classifyExtension({ internalName: "HiAnime", name: "H" }, ctx),
    ORCH.classifyExtension({ internalName: "A", name: "A" },
      { ...ctx, domain: "a.tv" }),
    ORCH.classifyExtension({ internalName: "B", name: "B" },
      { ...ctx, domain: "b.com", guessed: true }),
    ORCH.classifyExtension({ internalName: "C", name: "C" }, ctx),
    ORCH.classifyExtension({ internalName: "D", name: "D", status: 0 }, ctx),
  ];
  const sum = ORCH.extensionCompatibilitySummary(classified);
  assert.equal(sum.total, 5);
  assert.equal(sum.reachable, 2); // native + pc-engine only
  assert.match(sum.line,
    /extension-compat total=5 native=1 pc-engine=1 guessed=1 unsupported=1 down=1/);
});

test("extensions UI and refresh log use the audit, not raw counts", () => {
  assert.ok(main.includes("function compatAudit()"));
  assert.ok(main.includes("ORCH.classifyExtension(pl,"));
  assert.ok(main.includes('t("compatSummary")(a.reachable'));
  assert.ok(main.includes("logEvent(compatAudit().line)"));
  assert.ok(main.includes("compat.compatClass === \"guessed-domain\""));
});

test("rust: adapter kinds, redirect guard, direct-media short-circuit", () => {
  assert.ok(lib.includes("enum ProviderKind { Generic, Api }"));
  assert.ok(!lib.includes('spec.internal == "Anim3rb"'));
  assert.equal((lib.match(/kind: ProviderKind::/g) || []).length, 10);
  // Pooled clients refuse private-host redirects; since v1.8.16
  // provider/proxy fetches follow redirects manually (to capture
  // Set-Cookie per hop) and validate every hop is public instead.
  assert.ok(lib.includes("fn safe_redirect_policy()"));
  assert.ok((lib.match(/\.redirect\(safe_redirect_policy\(\)\)/g) || [])
    .length >= 1);
  assert.ok(lib.includes("provider_client_manual"));
  assert.ok((lib.match(/is_public_http_url\(v\)/g) || []).length >= 2);
  assert.ok(downloads.includes("crate::safe_redirect_policy()"));
  assert.ok(lib.includes("redirect(reqwest::redirect::Policy::none())"));
  assert.ok(lib.includes('return Err("Refused non-public URL".to_string())'));
  // A media file URL is already direct; never fetched as HTML.
  assert.ok(lib.includes("fn direct_media_kind(url: &str)"));
  assert.ok(lib.includes("if direct_media_kind(url).is_some()"));
});
