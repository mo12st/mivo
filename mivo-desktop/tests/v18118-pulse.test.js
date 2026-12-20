// v1.8.131 MIVO PULSE: predictive source intelligence policy.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const PULSE = require("../src/pulse.js");
const main = fs.readFileSync(path.join(__dirname, "../src/main.js"), "utf8")
  .replace(/\r\n/g, "\n");
const index = fs.readFileSync(path.join(__dirname, "../src/index.html"), "utf8");

test("pulse module loads before main.js", () => {
  assert.ok(index.indexOf("pulse.js") > -1);
  assert.ok(index.indexOf('src="pulse.js"') < index.indexOf('src="main.js"'));
  assert.match(main, /const PULSE = window\.MivoPulse/);
});

test("profiles are EWMA, bounded, host-only (no signed URL stored)", () => {
  let s = PULSE.emptyPulse();
  s = PULSE.recordObservation(s,
    { provider: "Srv", host: "https://cdn.example.com/x.m3u8?sig=SECRET",
      ok: true, latencyMs: 1000 }, 1000);
  const p = Object.values(s.profiles)[0];
  assert.equal(p.host, "cdn.example.com");
  assert.ok(!JSON.stringify(s).includes("SECRET"));
  assert.ok(p.successEwma > 0.5);
  for (let i = 0; i < 200; i++)
    s = PULSE.recordObservation(s,
      { provider: "p" + i, host: `h${i}.example.com`, ok: true }, 2000 + i);
  assert.ok(Object.keys(s.profiles).length <= PULSE.MAX_PROFILES);
});

test("cooldown after 3 consecutive failures, one success clears it", () => {
  let s = PULSE.emptyPulse(); const now = 100000;
  for (let i = 0; i < 3; i++)
    s = PULSE.recordObservation(s,
      { provider: "a", host: "a.example.com", ok: false }, now);
  let p = Object.values(s.profiles)[0];
  assert.ok(p.cooldownUntil > now);
  assert.ok(PULSE.profileScore(p, now) < 0.2);
  s = PULSE.recordObservation(s,
    { provider: "a", host: "a.example.com", ok: true, latencyMs: 800 }, now);
  p = Object.values(s.profiles)[0];
  assert.equal(p.cooldownUntil, 0);
  assert.equal(p.streak, 0);
});

test("reliable fast source outranks unreliable slow one", () => {
  let s = PULSE.emptyPulse();
  for (let i = 0; i < 5; i++) {
    s = PULSE.recordObservation(s, { provider: "good",
      host: "good.example.com", ok: true, latencyMs: 600 }, 5000);
    s = PULSE.recordObservation(s, { provider: "bad",
      host: "bad.example.com", ok: i === 0, latencyMs: 9000 }, 5000);
  }
  assert.equal(PULSE.rankProfiles(s, 5000)[0].provider, "good");
});

test("warmup plan: pin first, bounded, https only, save-data off", () => {
  let s = PULSE.emptyPulse();
  s = PULSE.recordObservation(s, { provider: "a",
    host: "a.example.com", ok: true, latencyMs: 500 }, 1000);
  const plan = PULSE.warmupPlan({ state: s, pinHost: "pin.example.com",
    knownHosts: ["x.example.com", "pin.example.com", "javascript:alert(1)"],
    limit: 3, now: 1000 });
  assert.deepEqual(plan, ["https://pin.example.com",
    "https://a.example.com", "https://x.example.com"]);
  assert.deepEqual(PULSE.warmupPlan({ state: s, saveData: true }), []);
  assert.deepEqual(PULSE.warmupPlan({ state: s, downlinkMbps: 0.3 }), []);
  assert.match(main, /pulseWarmup\(seriesPinOf\(item\)/);
  assert.match(main, /link\.rel = "preconnect"/);
});

test("adaptive buffer: weak/rebuffering cushions, strong stays lean", () => {
  const weak = PULSE.bufferPlan({ seedBps: 600000 });
  assert.equal(weak.maxBufferLength, 60);
  assert.equal(weak.startFragPrefetch, false);
  const unstable = PULSE.bufferPlan({ seedBps: 5000000, rebuffers: 3 });
  assert.equal(unstable.reason, "rebuffering");
  assert.ok(unstable.abrBandWidthUpFactor < 0.6);
  const strong = PULSE.bufferPlan({ seedBps: 8000000 });
  assert.equal(strong.maxBufferLength, 30);
  assert.equal(strong.startFragPrefetch, true);
  for (const plan of [weak, unstable, strong])
    assert.ok(plan.maxBufferSizeMB <= 80, "bounded memory");
  assert.match(main, /PULSE\.bufferPlan/);
  assert.match(main, /pulse-buffer reason=/);
});

test("smart seek: buffered target is instant-mode, target clamped", () => {
  const buffered = [{ start: 0, end: 120 }, { start: 300, end: 360 }];
  assert.deepEqual(PULSE.seekPlan({ target: 60, duration: 600, buffered }),
    { target: 60, mode: "buffered" });
  assert.equal(PULSE.seekPlan({ target: 200, duration: 600, buffered }).mode,
    "fetch");
  assert.equal(PULSE.seekPlan({ target: 9999, duration: 600, buffered }).target,
    599.5);
  assert.match(main, /pulse-seek ms=/);
});

test("prep priority is deterministic and cached work sinks", () => {
  const details = PULSE.prepPriority({ detailsOpen: true, focused: true });
  const viewport = PULSE.prepPriority({ visible: true });
  const cached = PULSE.prepPriority({ detailsOpen: true, cached: true });
  assert.ok(details > viewport);
  assert.ok(cached < viewport);
  assert.ok(PULSE.prepPriority({ nextEpisode: true })
    > PULSE.prepPriority({ visible: true }));
});

test("summary reports prep hit rate, ttff<=3s rate, seek percentiles", () => {
  let s = PULSE.emptyPulse();
  s = PULSE.recordPrepOutcome(s, true, 4000);
  s = PULSE.recordPrepOutcome(s, true, 6000);
  s = PULSE.recordPrepOutcome(s, false);
  s = PULSE.recordSeek(s, 300); s = PULSE.recordSeek(s, 900);
  const sum = PULSE.summarize(s, [{ total: 1200 }, { total: 2800 },
    { total: 9000 }]);
  assert.equal(sum.prepHitRate, 0.67);
  assert.equal(sum.prepAvgLeadMs, 5000);
  assert.equal(sum.ttffWithin3sRate, 0.67);
  assert.equal(sum.seekSamples, 2);
  assert.match(main, /pulse-summary /);
  assert.match(main, /recordPrepOutcome/);
});

test("observations wire from hunt and playback outcomes", () => {
  assert.match(main, /pulseObserve\(name, "", !!outcome\.found\)/);
  assert.match(main, /pulseObserve\(c\.source/);
  assert.match(main, /mivo\.pulse\.v1/);
});

test("six rules surfaces stay wired (clean/subs/loading/backdrop/dub)", () => {
  // Rule wiring lives in playback-rules.js + main.js; Pulse must not
  // have removed any of it. Spot-check the load-bearing markers.
  assert.match(main, /firstFrameVerdict/);
  assert.match(main, /warmShell\(item, episode, mode\)/);
  assert.ok(fs.existsSync(path.join(__dirname, "../src/playback-rules.js")));
});
