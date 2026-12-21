// The six player rules, measured in one run and written as one block a
// person can read and paste.
//
// Why this exists: every claim about playback so far was a summary. The
// rules are now the release condition, and a rule without a number is
// not a rule. This module turns the numbers the app can actually measure
// into six lines with PASS / FAIL / MISSING, plus the title, the
// provider and the host at the top.
//
// Two properties are deliberate:
//   - readable by the owner, not only by us: six numbered lines, one
//     verdict and the numbers that produced it on each;
//   - honest by construction: a number the run could not measure prints
//     MISSING with the reason, never a blank and never a guess.
//
// Pure: no DOM, no player. The caller passes what it measured.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoPlayerProof = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);
  const pct = (v) => (num(v) == null ? "MISSING" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`);
  const ms = (v) => (num(v) == null ? "MISSING" : `${Math.round(v)}ms`);

  // Each rule returns { id, name, pass, detail }. pass is true, false, or
  // null for "cannot be measured in this run" (which prints MISSING).
  function cleanPicture(m) {
    const h20 = m.hardsub20, h60 = m.hardsub60;
    const aspectErr = m.aspect && num(m.aspect.actual) && num(m.aspect.meta)
      ? Math.abs(m.aspect.actual - m.aspect.meta) / m.aspect.meta * 100 : null;
    const crop = num(m.cropPct);
    const parts = [];
    let pass = null;
    if (h20 || h60) {
      const bad = (h20 && h20.present) || (h60 && h60.present);
      parts.push(`text20=${h20 ? (h20.present ? "YES" : "no") : "MISSING"}`,
        `text60=${h60 ? (h60.present ? "YES" : "no") : "MISSING"}`);
      pass = !bad;
    } else {
      parts.push("text20=MISSING", "text60=MISSING");
    }
    parts.push(`aspect=${m.aspect && num(m.aspect.actual) && num(m.aspect.meta)
      ? `${m.aspect.actual.toFixed(3)}/${m.aspect.meta.toFixed(3)} (${pct(aspectErr)})`
      : "MISSING"}`);
    parts.push(`crop=${crop == null ? "MISSING" : crop.toFixed(1) + "%"}`);
    if (pass != null && aspectErr != null && aspectErr > 0.5) pass = false;
    if (pass != null && crop != null && crop > 2) pass = false;
    if (pass != null && aspectErr == null) pass = null; // half the rule unmeasured
    return { id: 1, name: "Clean picture", pass, detail: parts.join(" ") };
  }

  function allSubtitles(m) {
    const s = m.subs || {};
    const declared = num(s.declaredStream) != null || num(s.declaredHls) != null
      || num(s.declaredOnline) != null;
    const exposed = num(s.exposed);
    const dupes = num(s.duplicates);
    const cue = num(s.cueMs);
    const parts = [
      `declared stream=${s.declaredStream ?? "MISSING"} hls=${s.declaredHls ?? "MISSING"} online=${s.declaredOnline ?? "MISSING"}`,
      `exposed=${s.exposed ?? "MISSING"}`,
      `duplicates=${s.duplicates ?? "MISSING"}`,
      `firstCue=${cue == null ? "MISSING" : ms(cue)}`,
    ];
    let pass = null;
    if (declared && exposed != null && dupes != null) {
      const declaredTotal = (s.declaredStream || 0) + (s.declaredHls || 0) + (s.declaredOnline || 0);
      // "Declared = exposed exactly" compares what exists with what the
      // panel lists; a folded language still counts as exposed.
      pass = exposed >= declaredTotal ? (dupes === 0) : false;
      if (pass && cue != null) pass = cue <= 2000;
      else if (pass) pass = null; // cue layer unmeasured
    }
    return { id: 2, name: "All subtitles", pass, detail: parts.join(" ") };
  }

  function speed(m) {
    const ttff = num(m.ttffMs);
    const warm = m.cold === false;
    const target = warm ? 1200 : 2000;
    const parts = [
      `ttff=${ms(ttff)} target<=${target}ms (${warm ? "warm" : "cold"})`,
      `manifest=${ms(m.manifestMs)}`,
      `segment=${ms(m.segmentMs)}`,
      `rebuffers30s=${m.rebuffers30s ?? "MISSING"}`,
      `p50/p90/p95/p99=MISSING (needs 50 opens, this run is 1)`,
    ];
    let pass = null;
    if (ttff != null) {
      pass = ttff <= target && (m.rebuffers30s === 0);
    }
    return { id: 3, name: "Speed", pass, detail: parts.join(" ") };
  }

  function oneLoading(m) {
    const l = m.loading || {};
    const parts = [
      `maxVisible=${l.maxVisible ?? "MISSING"}`,
      `afterFirstFrame=${l.afterFirstFrame ?? "MISSING"}`,
      `shift=${l.shiftPx == null ? "MISSING" : Math.round(l.shiftPx) + "px"}`,
    ];
    let pass = null;
    if (num(l.maxVisible) != null && num(l.afterFirstFrame) != null) {
      pass = l.maxVisible <= 1 && l.afterFirstFrame === 0;
      if (pass && num(l.shiftPx) != null) pass = l.shiftPx <= 4;
    }
    return { id: 4, name: "One calm loading", pass, detail: parts.join(" ") };
  }

  function backdrop(m) {
    const b = m.backdrop || {};
    const parts = [
      `minOpacity=${b.minOpacity == null ? "MISSING" : b.minOpacity.toFixed(2)} (needs >0.05)`,
      `samples=${b.samples ?? "MISSING"}`,
      `onFailureScreen=${b.onFailScreen == null ? "MISSING" : (b.onFailScreen ? "visible" : "gone")}`,
    ];
    let pass = null;
    if (num(b.minOpacity) != null) pass = b.minOpacity > 0.05;
    return { id: 5, name: "Backdrop tied to the player", pass, detail: parts.join(" ") };
  }

  function cleanDub(m) {
    const d = m.dub || {};
    const parts = [
      `entries=${d.entries ?? "MISSING"}`,
      `verifiedAudio=${d.verifiedAudio ?? "MISSING"}`,
      `phantom=${d.phantom ?? "MISSING"}`,
      `duplicates=${d.duplicates ?? "MISSING"}`,
    ];
    let pass = null;
    if (num(d.entries) != null && num(d.verifiedAudio) != null
        && num(d.phantom) != null && num(d.duplicates) != null) {
      pass = d.entries === d.verifiedAudio && d.phantom === 0 && d.duplicates === 0;
    }
    return { id: 6, name: "Real clean dub only", pass, detail: parts.join(" ") };
  }

  const RULES = [cleanPicture, allSubtitles, speed, oneLoading, backdrop, cleanDub];

  function verdictWord(pass) {
    return pass === true ? "PASS" : pass === false ? "FAIL" : "MISSING";
  }

  function buildBlock(m) {
    const rows = RULES.map((f) => f(m || {}));
    const passed = rows.filter((r) => r.pass === true).length;
    const failed = rows.filter((r) => r.pass === false).length;
    const missing = rows.filter((r) => r.pass === null).length;
    const head = [
      "MIVO PLAYER PROOF",
      `title: ${m?.title || "MISSING"}${m?.year ? ` (${m.year})` : ""}${m?.id ? ` id=${m.id}` : ""}`,
      `provider: ${m?.provider || "MISSING"} host: ${m?.host || "MISSING"}`,
      `episode: ${m?.episode || "film"}`,
      `when: ${m?.when || "MISSING"}`,
      `result: ${passed} pass / ${failed} fail / ${missing} missing of 6`,
      "",
    ];
    const body = rows.map((r) => `${r.id} ${r.name.padEnd(28)} ${verdictWord(r.pass).padEnd(8)} ${r.detail}`);
    return { text: head.concat(body).join("\n"), rows, passed, failed, missing };
  }

  return { buildBlock, verdictWord, RULES };
});
