#!/usr/bin/env node
/* Mivo play-path harness.
 *
 * Loads the real app (src/index.html + src/main.js + src/hls.min.js) in
 * Chromium, answers the provider/stream commands from fixtures shaped like the
 * lines in his logs, presses Play, and measures the play the way a person
 * experiences it: the time from the press to the first decoded frame, or to the
 * "all sources failed" box.
 *
 * It fails on facts, not on source text:
 *   - the first frame takes longer than the ceiling the app's own plan encodes
 *   - a failing play leaves the shell up past that ceiling
 *   - the same source is asked again after its stream already failed
 *   - the player gives up while sources are still answering, or a stream
 *     arrives after it gave up
 *   - the provider-table drift line is printed at all
 *   - the first frame is a rendition other than the one asked for
 *
 * Usage:
 *   node harness/run.mjs                     # every scenario
 *   node harness/run.mjs --scenario dead-url # one (repeatable)
 *   node harness/run.mjs --list              # names only
 *   node harness/run.mjs --json /tmp/x.json  # machine-readable result
 *   node harness/run.mjs --keep-shots        # screenshots into harness/shots
 *
 * Exit code is 0 only when every scenario passes.
 */
import { chromium } from "playwright-core";
import { readFile, mkdir, writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "./serve.mjs";
import { scenarios } from "./scenarios.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO = join(HERE, "..", "..");
const SRC = join(HERE, "..", "src");
const MEDIA = join(HERE, "media");
const STUB = await readFile(join(HERE, "stub.js"), "utf8");

/* ---------- arguments ---------- */
const argv = process.argv.slice(2);
const arg = (name, dflt = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const has = (name) => argv.includes(name);
const pick = [];
for (let i = 0; i < argv.length; i++) if (argv[i] === "--scenario" && argv[i + 1]) pick.push(argv[i + 1]);

if (has("--list")) {
  for (const s of scenarios) console.log(`${s.id}\t${s.title}`);
  process.exit(0);
}

const chosen = pick.length ? scenarios.filter((s) => pick.includes(s.id)) : scenarios;
if (!chosen.length) {
  console.error(`no such scenario. known: ${scenarios.map((s) => s.id).join(", ")}`);
  process.exit(2);
}

/* ---------- head under test ---------- */
const REF = arg("--ref"); // a branch or commit to test instead of the checkout
function head() {
  try {
    const target = REF || "HEAD";
    const rev = execFileSync("git", ["-C", REPO, "rev-parse", "--short", target], { encoding: "utf8" }).trim();
    const branch = REF || execFileSync("git", ["-C", REPO, "rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim();
    let version = "";
    try {
      version = JSON.parse(execFileSync("git", ["-C", REPO, "show", `${REF || "HEAD"}:mivo-desktop/package.json`], { encoding: "utf8" })).version;
    } catch { /* package.json may be missing on an old ref */ }
    return { rev, branch, version };
  } catch {
    return { rev: "unknown", branch: "unknown", version: "" };
  }
}

/* ---------- helpers ---------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const secs = (ms) => (ms == null ? "-" : `${(ms / 1000).toFixed(1)}s`);

function snapshotJs(item) {
  return `window.__MIVO_HOME_SNAPSHOT = ${JSON.stringify({
    rails: [{ title: "Harness", items: [item] }],
  })};\n`;
}

function metaFor(item) {
  return {
    id: item.id,
    type: item.type || "movie",
    name: item.name,
    year: item.year,
    description: item.description,
    genres: item.genres || [],
    imdbRating: item.imdbRating,
    videos: [],
  };
}

async function stateOf(page) {
  try {
    return await page.evaluate(() => (window.__harnessState ? window.__harnessState() : null));
  } catch {
    return null;
  }
}

async function waitOutcome(page, sc, { requireFrame = null, settleMs = 800, timeoutMs = null } = {}) {
  const wantFrame = requireFrame == null ? !!sc.expect.frame : requireFrame;
  const limit = timeoutMs || sc.timeoutMs || 40000;
  const t0 = Date.now();
  let st = null;
  while (Date.now() - t0 < limit) {
    st = await stateOf(page);
    if (!st) { await sleep(120); continue; }
    if (st.frames.length) break;
    if (st.failAt) break;
    await sleep(100);
  }
  await sleep(settleMs);
  st = (await stateOf(page)) || st;
  return st;
}

/* A press is a click on the card's own Play button on Home, which is what he
 * does: the app's own handler runs autoPlay with the item it already has. */
async function press(page, sc) {
  const card = page.locator(`.mc[data-id="${sc.item.id}"]`).first();
  await card.waitFor({ state: "attached", timeout: 20000 });
  await card.scrollIntoViewIfNeeded().catch(() => {});
  await card.hover({ timeout: 8000 }).catch(() => {});
  const btn = page.locator(`.mc[data-id="${sc.item.id}"] button[data-a="watch"]`).first();
  await btn.waitFor({ state: "attached", timeout: 8000 });
  // A real click event on the button itself: the card also carries
  // data-a="open", and a forced pointer click can land on the card instead,
  // which opens Details and starts a second, competing play.
  await btn.evaluate((el) => el.click());
}

/* ---------- assertions ---------- */
function plainFailReason(st, sc) {
  const dur = (st.observedAt || 0) - (st.pressAt || 0);
  const shell = st.shellAt ? "with the player open" : "without ever opening the player";
  const tail = st.failAt ? "and then said all sources failed"
    : "and never said anything was wrong";
  return `no picture ever appeared: the shell stayed up for ${secs(dur)} ${shell}, ${tail}`;
}

function evaluate(sc, st, mediaLog, failText) {
  const checks = [];
  // Everything below is scoped to the play being judged: a fail record from an
  // earlier play in the same page must never be read as this play's.
  const thisPlay = st.play || 1;
  const pressAt = st.pressAt || 0;
  const noteFail = failText
    ? (st.notes || []).find((n) => n.play === thisPlay && n.t > pressAt && n.text === failText) : null;
  const boxFail = st.failAt > pressAt && (st.failPlay === thisPlay || !st.failPlay) ? st.failAt : 0;
  if (noteFail) st = { ...st, failAt: noteFail.t, failSurface: "note" };
  else if (!boxFail) st = { ...st, failAt: 0 };
  const add = (id, ok, say, evidence) => checks.push({ id, ok, say, evidence });
  const press = st.pressAt || 0;
  const first = st.frames[0] || null;
  const ttff = first && press ? Math.round(first.t - press) : null;
  const failMs = st.failAt && press ? Math.round(st.failAt - press) : null;
  const max = sc.expect.maxMs;
  const play = st.play || 1;

  // 1. did a picture appear, or the fail box, as the scenario says it must
  if (sc.expect.driftOnly) {
    // judged on the startup log alone: nothing is pressed, nothing is timed
  } else if (sc.expect.frame) {
    add("picture", !!first,
      first ? null : plainFailReason(st, sc),
      { ttff, frames: st.frames.length });
  } else {
    add("picture", !first && !!st.failAt,
      first ? "a stream played although every source had nothing to give"
        : "no fail state ever appeared and no picture did either — the shell just stayed up",
      { failMs });
  }

  // 2. the ceiling
  const measured = sc.expect.frame ? ttff : failMs;
  if (sc.expect.driftOnly) {
    // no play, so no ceiling
  } else if (sc.expect.frame) {
    add("ceiling", measured != null && measured <= max,
      measured == null ? "no measurement: nothing decoded and nothing failed"
        : `the first frame took ${secs(measured)}; the ceiling the app promises is ${secs(max)}`,
      { measured, max });
  } else {
    add("ceiling", measured != null && measured <= max,
      measured == null ? "the play never ended: no frame, no fail state"
        : `the shell stayed up for ${secs(measured)} and then said all sources failed; the ceiling the app promises is ${secs(max)}`,
      { measured, max });
  }

  // 3. the drift line must not be printed at all
  const ring = (st.appLogRing || []).map((line) => String(line).replace(/^\S+\s+/, ""));
  const drift = [
    ...st.logs.filter((l) => /provider table drift/i.test(l.message)).map((l) => l.message),
    ...ring.filter((m) => /provider table drift/i.test(m)),
  ];
  if (sc.expect.driftOnly)
    add("no-drift", drift.length === 0,
      drift.length ? `the app printed its own provider-table drift at startup: ${String(drift[0]).slice(0, 120)}` : null,
      { lines: drift.map(String) });

  // 4. a source proved dead must not be asked again
  const deadPages = new Map();
  for (const ex of st.extracts.filter((e) => e.play === play)) {
    const prior = deadPages.get(ex.page);
    if (prior) {
      deadPages.get(ex.page).repeat = ex.t;
      continue;
    }
    deadPages.set(ex.page, { first: ex.t, urls: ex.urls, repeat: 0 });
  }
  const mediaPaths = mediaLog.filter((m) => m.status === 404);
  const deadMediaRepeats = mediaPaths.filter((m, i) => mediaPaths.findIndex((x) => x.path === m.path) !== i);
  const repeats = [...deadPages.entries()].filter(([, v]) => v.repeat);
  add("no-loop", repeats.length === 0 && deadMediaRepeats.length === 0,
    repeats.length
      ? `the same source was asked again ${secs(repeats[0][1].repeat - repeats[0][1].first)} after it had already been tried: ${repeats[0][0]}`
      : deadMediaRepeats.length
        ? `the player went back to a stream it had already proved dead: ${deadMediaRepeats[0].path}`
        : null,
    { repeats: repeats.map(([page, v]) => ({ page, first: v.first, repeat: v.repeat })), deadMedia: mediaPaths });

  // 5. no terminal while sources are still answering
  if (st.failAt) {
    const late = st.calls.filter((c) => c.play === play && c.t < st.failAt && (c.doneAt == null || c.doneAt > st.failAt + 120));
    add("no-terminal-while-inflight", late.length === 0,
      late.length
        ? `the player declared failure at ${secs(failMs)} while ${late.length} source ${late.length === 1 ? "request was" : "requests were"} still running (${late.map((c) => c.cmd).join(", ")})`
        : null,
      { late: late.map((c) => ({ cmd: c.cmd, started: Math.round(c.t - press), provider: c.provider, url: c.url })) });

    // 6. a stream arriving after the terminal must be visible as such
    const after = st.extracts.filter((e) => e.play === play && e.urls.length && e.t >= st.failAt - 200);
    add("no-stream-after-terminal", after.length === 0,
      after.length
        ? `a source returned a stream ${secs(Math.round(after[0].t - st.failAt))} after the app had already said all sources failed`
        : null,
      { after: after.map((e) => ({ at: Math.round(e.t - press), page: e.page, urls: e.urls })) });
  }

  // 7. the rendition he asked for
  if (sc.expect.minHeight) {
    const h = first ? first.h : 0;
    add("rendition", h >= sc.expect.minHeight,
      `the first frame was ${h ? h + "p" : "not decoded"}; quality was pinned to ${sc.expect.minHeight}p or better`,
      { height: h, wanted: sc.expect.minHeight });
  }

  return {
    checks,
    metrics: {
      ttff, failMs, frames: st.frames.length,
      firstFrame: first ? { h: first.h, w: first.w, src: first.src } : null,
      press: Math.round(press),
      providersAsked: st.calls.filter((c) => c.play === play && c.cmd === "provider_search").length,
      extractions: st.extracts.filter((e) => e.play === play).length,
      driftLines: drift.length,
      mediaRequests: mediaLog.length,
      media404: mediaPaths.length,
      pageErrors: st.pageErrors.slice(0, 5),
      unstubbed: st.unstubbed,
    },
    logs: st.logs.filter((l) => l.play === play).map((l) => `${Math.round(l.t - press)}ms ${l.message}`),
  };
}

/* ---------- one scenario ---------- */
async function runScenario(browser, srv, sc) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
  });
  const cfg = {
    id: sc.id,
    providers: sc.providers,
    search: sc.search,
    links: sc.links,
    extract: sc.extract,
    probe: sc.probe,
    details: sc.details,
    home: sc.home,
    localStorage: {
      "mivo-settings": { version: 1, lang: "en", onboarded: true, ...(sc.settings || {}) },
    },
    pressSelector: sc.pressSelector,
  };
  await ctx.addInitScript({ content: `window.__HARNESS_CFG__ = ${JSON.stringify(cfg)};\n${STUB}` });

  const mediaFrom = srv.media.length;
  const reqFrom = srv.requests.length;
  const base = srv.url;
  await ctx.route("**/*", async (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) {
      if (u === `${base}/catalog-snapshot.js`)
        return route.fulfill({ contentType: "text/javascript", body: snapshotJs(sc.item) });
      return route.continue();
    }
    if (/cinemeta|strem\.io/.test(u)) {
      const body = u.includes("/meta/")
        ? JSON.stringify({ meta: metaFor(sc.item) })
        : JSON.stringify({ metas: [] });
      return route.fulfill({ contentType: "application/json", body });
    }
    // Fonts, posters, anything else on the internet: not part of the play.
    return route.fulfill({ status: 204, contentType: "text/plain", body: "" });
  });

  const page = await ctx.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e && e.message || e)));

  let result;
  try {
    await page.goto(`${base}/index.html`, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForSelector("#view .mc, #view .spot", { timeout: 25000 }).catch(() => {});
    await press(page, sc);
    let st = await waitOutcome(page, sc);

    // second press: the same title again, after the first play ended
    if (sc.plays === 2 && sc.phase2) {
      await page.keyboard.press("Escape").catch(() => {});
      await sleep(300);
      await page.evaluate((patch) => window.__HARNESS__.setPhase(2, patch), sc.phase2);
      await page.evaluate(() => window.__HARNESS__.reset());
      await press(page, sc);
      st = await waitOutcome(page, sc, { settleMs: 1200 });
    }

    const mediaLog = srv.media.slice(mediaFrom);
    const failText = await page.evaluate(() => { try { return t("allSourcesFailed"); } catch { return ""; } }).catch(() => "");
    result = evaluate(sc, st, mediaLog, failText);
    result.requests = srv.requests.slice(reqFrom);
    result.state = st;
  } catch (err) {
    result = {
      checks: [{ id: "harness", ok: false, say: `the harness could not run this scenario: ${err && err.message || err}` }],
      metrics: { pageErrors },
      logs: [],
      state: null,
    };
  }

  if (has("--keep-shots")) {
    await mkdir(join(HERE, "shots"), { recursive: true });
    await page.screenshot({ path: join(HERE, "shots", `${sc.id}.png`) }).catch(() => {});
  }
  await ctx.close();
  return result;
}

/* ---------- main ---------- */
/* --ref exports that commit's src/ so the harness can point at any branch
 * without touching the working tree. One flag, nothing else changes. */
let srcDir = SRC;
if (REF) {
  const dir = await mkdtemp(join(tmpdir(), "mivo-ref-"));
  execFileSync("sh", ["-c", `git -C ${REPO} archive ${REF} mivo-desktop/src | tar -x -C ${dir}`]);
  srcDir = join(dir, "mivo-desktop", "src");
}
const srv = await startServer({ srcDir, mediaDir: MEDIA });
const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--autoplay-policy=no-user-gesture-required",
    "--mute-audio", "--disable-gpu", "--no-first-run", "--disable-extensions"],
});

const h = head();
const results = [];
for (const sc of chosen) {
  const r = await runScenario(browser, srv, sc);
  results.push({ sc, r });
  const failed = r.checks.filter((c) => !c.ok);
  console.log(`${failed.length ? "FAIL" : "PASS"}  ${sc.id} — ${sc.title}`);
  console.log(`      ${sc.aim}`);
  const m = r.metrics;
  console.log(`      first frame ${secs(m.ttff)}   fail state ${secs(m.failMs)}   frames ${m.frames}` +
    (m.firstFrame ? `   rendition ${m.firstFrame.h}p` : "") +
    `   sources asked ${m.providersAsked}   extractions ${m.extractions}   drift lines ${m.driftLines}`);
  for (const c of failed) console.log(`      ✗ ${c.id}: ${c.say}`);
  if (has("--logs")) for (const l of r.logs.slice(-40)) console.log(`        ${l}`);
  console.log("");
}

await browser.close();
await srv.close();

const failedScenarios = results.filter((x) => x.r.checks.some((c) => !c.ok));
const total = results.length;
console.log(`head ${h.branch}@${h.rev}${h.version ? ` (${h.version})` : ""} — ${total - failedScenarios.length}/${total} scenarios pass`);

const out = {
  head: h,
  ranAt: new Date().toISOString(),
  scenarios: results.map(({ sc, r }) => ({
    id: sc.id, title: sc.title, aim: sc.aim,
    pass: !r.checks.some((c) => !c.ok),
    checks: r.checks, metrics: r.metrics, logs: r.logs.slice(-80),
    requests: (r.requests || []).filter((q) => q.status !== 200 || !/\.(png|css|js|m3u8|ts)$/.test(q.path)).slice(0, 60),
    calls: (r.state && r.state.calls || []).map((c) => ({ t: Math.round(c.t), done: c.doneAt && Math.round(c.doneAt), play: c.play,
      cmd: c.cmd, ok: c.ok, n: c.n, provider: c.provider, url: c.url, error: c.error })),
  })),
};
const jsonPath = arg("--json");
if (jsonPath) {
  await writeFile(jsonPath, JSON.stringify(out, null, 1));
  console.log(`json: ${jsonPath}`);
}

process.exit(failedScenarios.length ? 1 : 0);
