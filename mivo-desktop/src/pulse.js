// MIVO PULSE — predictive source intelligence (v1.8.118).
//
// Pure, dependency-free policy module (window.MivoPulse in the
// WebView, module.exports under node --test), same pattern as
// orchestrator.js / playback-rules.js. main.js wires DOM/Tauri and
// persistence; every decision that can be measured lives here so it
// is unit-tested without a UI.
//
// What Pulse adds on top of what already existed (prepared playback
// on Details, series pin, server memory + hunt counters, hls.js
// ABR): rolling per-source intelligence profiles with cooldown,
// a bounded connection-warmup plan, an adaptive buffer plan driven
// by measured seed/rebuffers, seek planning + seek-to-frame stats,
// a deterministic preparation-priority score, and one observability
// summary (prep hit rate, ttff/seek percentiles). No signed URL is
// ever stored: profiles are provider label + host only.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoPulse = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const PULSE_VERSION = 1;
  const MAX_PROFILES = 64;
  const EWMA_ALPHA = 0.3;
  const COOLDOWN_BASE_MS = 5 * 60 * 1000;
  const COOLDOWN_MAX_MS = 30 * 60 * 1000;
  const PROFILE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

  const clamp01 = (n) => Math.min(1, Math.max(0, Number(n) || 0));
  const hostOf = (h) => String(h || "").toLowerCase()
    .replace(/^https?:\/\//, "").split(/[/?#]/)[0].split(":")[0].trim();
  const profileKey = (provider, host) =>
    String(provider || "?").toLowerCase().trim() + "|" + hostOf(host);

  function emptyPulse() {
    return { v: PULSE_VERSION, profiles: {},
      prep: { hits: 0, misses: 0, leadMsTotal: 0 },
      seeks: [] };
  }
  function sanitizePulse(raw, now = Date.now()) {
    const out = emptyPulse();
    if (!raw || typeof raw !== "object") return out;
    const profiles = raw.profiles && typeof raw.profiles === "object"
      ? raw.profiles : {};
    for (const [key, p] of Object.entries(profiles)) {
      if (!p || typeof p !== "object") continue;
      if (now - (Number(p.lastAt) || 0) > PROFILE_TTL_MS) continue;
      out.profiles[String(key).slice(0, 120)] = {
        provider: String(p.provider || "?").slice(0, 60),
        host: hostOf(p.host),
        ok: Math.max(0, Number(p.ok) || 0),
        fail: Math.max(0, Number(p.fail) || 0),
        streak: Math.max(0, Number(p.streak) || 0),
        successEwma: clamp01(p.successEwma ?? 0.5),
        latencyEwmaMs: Math.max(0, Number(p.latencyEwmaMs) || 0),
        cooldownUntil: Math.max(0, Number(p.cooldownUntil) || 0),
        lastAt: Math.max(0, Number(p.lastAt) || 0),
      };
    }
    const keys = Object.keys(out.profiles)
      .sort((a, b) => out.profiles[b].lastAt - out.profiles[a].lastAt);
    for (const k of keys.slice(MAX_PROFILES)) delete out.profiles[k];
    if (raw.prep && typeof raw.prep === "object") {
      out.prep.hits = Math.max(0, Number(raw.prep.hits) || 0);
      out.prep.misses = Math.max(0, Number(raw.prep.misses) || 0);
      out.prep.leadMsTotal = Math.max(0, Number(raw.prep.leadMsTotal) || 0);
    }
    if (Array.isArray(raw.seeks))
      out.seeks = raw.seeks.filter((n) => Number.isFinite(n) && n >= 0)
        .slice(-40);
    return out;
  }

  // One observation: a hunt answer or a playback outcome. Temporary
  // failures never permanently bury a source: success/latency are
  // EWMA, cooldown only after 3 consecutive failures and it doubles
  // per further failure up to a cap, and one success clears it.
  function recordObservation(state, obs = {}, now = Date.now()) {
    const s = sanitizePulse(state, now);
    const key = profileKey(obs.provider, obs.host);
    const p = s.profiles[key] || {
      provider: String(obs.provider || "?").slice(0, 60),
      host: hostOf(obs.host), ok: 0, fail: 0, streak: 0,
      successEwma: 0.5, latencyEwmaMs: 0, cooldownUntil: 0, lastAt: 0 };
    const ok = !!obs.ok;
    p.successEwma = clamp01(p.successEwma
      + EWMA_ALPHA * ((ok ? 1 : 0) - p.successEwma));
    if (Number.isFinite(obs.latencyMs) && obs.latencyMs > 0)
      p.latencyEwmaMs = p.latencyEwmaMs > 0
        ? Math.round(p.latencyEwmaMs
            + EWMA_ALPHA * (obs.latencyMs - p.latencyEwmaMs))
        : Math.round(obs.latencyMs);
    if (ok) { p.ok++; p.streak = 0; p.cooldownUntil = 0; }
    else {
      p.fail++; p.streak++;
      if (p.streak >= 3)
        p.cooldownUntil = now + Math.min(COOLDOWN_MAX_MS,
          COOLDOWN_BASE_MS * 2 ** (p.streak - 3));
    }
    p.lastAt = now;
    s.profiles[key] = p;
    return sanitizePulse(s, now);
  }

  // 0..1, higher is better. Reliability dominates, latency breaks
  // ties, cooldown is a heavy but temporary penalty, and stale
  // profiles decay toward neutral instead of ruling forever.
  function profileScore(p, now = Date.now()) {
    if (!p) return 0.5;
    const ageDays = Math.max(0, (now - (p.lastAt || now)) / 86400000);
    const freshness = Math.exp(-ageDays / 14);
    const reliability = 0.5 + (clamp01(p.successEwma) - 0.5) * freshness;
    const latency = p.latencyEwmaMs > 0
      ? 1 / (1 + p.latencyEwmaMs / 4000) : 0.5;
    let score = reliability * 0.75 + latency * 0.25;
    if (p.cooldownUntil > now) score *= 0.15;
    return clamp01(score);
  }
  function rankProfiles(state, now = Date.now()) {
    const s = sanitizePulse(state, now);
    return Object.values(s.profiles)
      .map((p) => ({ ...p, score: profileScore(p, now) }))
      .sort((a, b) => b.score - a.score || b.lastAt - a.lastAt);
  }

  // Connection warmup: at most `limit` https origins, pin host
  // first (the series server that already worked), then best
  // profiles, then known foreign source hosts. Nothing on
  // save-data or a very slow measured line: warmup must never
  // compete with the first frame it exists to speed up.
  function warmupPlan(opts = {}) {
    const limit = Math.min(6, Math.max(0, opts.limit ?? 4));
    if (!limit || opts.saveData) return [];
    if (opts.downlinkMbps > 0 && opts.downlinkMbps < 0.7) return [];
    const seen = new Set(); const out = [];
    const push = (host) => {
      const h = hostOf(host);
      if (!h || !h.includes(".") || seen.has(h) || out.length >= limit)
        return;
      seen.add(h); out.push("https://" + h);
    };
    push(opts.pinHost);
    for (const p of rankProfiles(opts.state, opts.now)) {
      if (p.cooldownUntil > (opts.now || Date.now())) continue;
      push(p.host);
    }
    for (const h of opts.knownHosts || []) push(h);
    return out;
  }

  // Adaptive buffer: measured seed + recent rebuffers decide, not a
  // fixed size. Weak/rebuffering line -> longer cushion, slower ABR
  // climb, no speculative first-fragment prefetch. Strong line ->
  // lean buffer and fast climb. Always bounded (Core 2 Duo budget).
  function bufferPlan(opts = {}) {
    const seed = Math.max(0, Number(opts.seedBps) || 0);
    const rebuffers = Math.max(0, Number(opts.rebuffers) || 0);
    const weak = seed > 0 && seed < 1000000;
    const unstable = rebuffers >= 2;
    if (weak || unstable) return {
      maxBufferLength: 60, maxMaxBufferLength: 90,
      backBufferLength: 30, maxBufferSizeMB: 60,
      abrBandWidthUpFactor: 0.5, startFragPrefetch: false,
      reason: unstable ? "rebuffering" : "weak-line" };
    if (seed >= 4000000) return {
      maxBufferLength: 30, maxMaxBufferLength: 60,
      backBufferLength: 30, maxBufferSizeMB: 80,
      abrBandWidthUpFactor: 0.75, startFragPrefetch: true,
      reason: "strong-line" };
    return {
      maxBufferLength: 40, maxMaxBufferLength: 60,
      backBufferLength: 30, maxBufferSizeMB: 60,
      abrBandWidthUpFactor: 0.65,
      startFragPrefetch: seed >= 1200000, reason: "default" };
  }

  // Smart seek: a target inside an already-buffered range is
  // instant and must not trigger a fetch; outside, one fetch seek
  // (latest request wins is enforced by the caller's debounce).
  function seekPlan(opts = {}) {
    const duration = Number(opts.duration) || 0;
    let target = Math.max(0, Number(opts.target) || 0);
    if (duration > 0) target = Math.min(target, Math.max(0, duration - 0.5));
    const ranges = Array.isArray(opts.buffered) ? opts.buffered : [];
    const buffered = ranges.some((r) =>
      target >= (Number(r.start) || 0) && target <= (Number(r.end) || 0));
    return { target, mode: buffered ? "buffered" : "fetch" };
  }
  function recordSeek(state, ms, now = Date.now()) {
    const s = sanitizePulse(state, now);
    if (Number.isFinite(ms) && ms >= 0) s.seeks = [...s.seeks, Math.round(ms)].slice(-40);
    return s;
  }
  function recordPrepOutcome(state, hit, leadMs = 0, now = Date.now()) {
    const s = sanitizePulse(state, now);
    if (hit) { s.prep.hits++;
      if (leadMs > 0) s.prep.leadMsTotal += Math.round(leadMs); }
    else s.prep.misses++;
    return s;
  }

  // Deterministic preparation priority: what the user is looking at
  // and is likely to play next outranks speculation. Bounded by the
  // caller (one hunt + a 2-deep viewport queue already exist).
  function prepPriority(opts = {}) {
    let score = 0;
    if (opts.focused) score += 50;
    if (opts.detailsOpen) score += 40;
    if (opts.nextEpisode) score += 35;
    if (opts.resume) score += 30;
    if (opts.visible) score += 15;
    if (opts.inHistory) score += 10;
    if (opts.cached) score -= 60;
    if (opts.playingOther) score -= 25;
    return score;
  }

  const percentile = (sorted, q) => sorted.length
    ? sorted[Math.min(sorted.length - 1,
        Math.floor(q * sorted.length))] : null;
  function summarize(state, ttffSamples = [], now = Date.now()) {
    const s = sanitizePulse(state, now);
    const ttff = (ttffSamples || [])
      .map((x) => Number(x?.total ?? x)).filter((n) => n > 0)
      .sort((a, b) => a - b);
    const seeks = [...s.seeks].sort((a, b) => a - b);
    const prepTotal = s.prep.hits + s.prep.misses;
    const ranked = rankProfiles(s, now);
    return {
      profiles: ranked.length,
      coolingDown: ranked.filter((p) => p.cooldownUntil > now).length,
      topScore: ranked.length ? +ranked[0].score.toFixed(2) : null,
      prepHitRate: prepTotal
        ? +(s.prep.hits / prepTotal).toFixed(2) : null,
      prepAvgLeadMs: s.prep.hits
        ? Math.round(s.prep.leadMsTotal / s.prep.hits) : null,
      ttffP50Ms: percentile(ttff, 0.5),
      ttffP95Ms: percentile(ttff, 0.95),
      ttffWithin3sRate: ttff.length
        ? +(ttff.filter((n) => n <= 3000).length / ttff.length).toFixed(2)
        : null,
      seekP50Ms: percentile(seeks, 0.5),
      seekP95Ms: percentile(seeks, 0.95),
      seekSamples: seeks.length,
    };
  }

  return { PULSE_VERSION, MAX_PROFILES, emptyPulse, sanitizePulse,
    recordObservation, profileScore, rankProfiles, warmupPlan,
    bufferPlan, seekPlan, recordSeek, recordPrepOutcome,
    prepPriority, summarize, hostOf };
});
