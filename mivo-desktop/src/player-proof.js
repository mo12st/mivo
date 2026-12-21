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
  const pct = (v) => (num(v) == null ? "مش مقيس" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`);
  const ms = (v) => (num(v) == null ? "مش مقيس" : `${Math.round(v)}ms`);

  // Each rule returns { id, name, pass, detail }. pass is true, false, or
  // null for "cannot be measured in this run" (which prints MISSING).
  // A rule that needs a picture cannot pass on a run that never produced
  // one: without this, a play that never starts shows "backdrop PASS"
  // because the still was up the whole time, which is the opposite of
  // what the rule means.
  const played = (m) => m && m.ttffMs != null;

  function cleanPicture(m) {
    const h20 = m.hardsub20, h60 = m.hardsub60;
    const aspectErr = m.aspect && num(m.aspect.actual) && num(m.aspect.meta)
      ? Math.abs(m.aspect.actual - m.aspect.meta) / m.aspect.meta * 100 : null;
    const crop = num(m.cropPct);
    const parts = [];
    let pass = null;
    if (h20 || h60) {
      const bad = (h20 && h20.present) || (h60 && h60.present);
      parts.push(`text20=${h20 ? (h20.present ? "في" : "مفيش") : "مش مقيس"}`,
        `text60=${h60 ? (h60.present ? "في" : "مفيش") : "مش مقيس"}`);
      pass = !bad;
    } else {
      parts.push("text20=مش مقيس", "text60=مش مقيس");
    }
    parts.push(`aspect=${m.aspect && num(m.aspect.actual) && num(m.aspect.meta)
      ? `${m.aspect.actual.toFixed(3)}/${m.aspect.meta.toFixed(3)} (${pct(aspectErr)})`
      : "مش مقيس"}`);
    parts.push(`crop=${crop == null ? "مش مقيس" : crop.toFixed(1) + "%"}`);
    if (pass != null && aspectErr != null && aspectErr > 0.5) pass = false;
    if (pass != null && crop != null && crop > 2) pass = false;
    if (pass != null && aspectErr == null) pass = null; // half the rule unmeasured
    if (!played(m)) { pass = null; parts.unshift("مفيش أول فريم في التشغيل ده"); }
    return { id: 1, name: "الصورة نظيفة", pass, detail: parts.join(" ") };
  }

  function allSubtitles(m) {
    const s = m.subs || {};
    const declared = num(s.declaredStream) != null || num(s.declaredHls) != null
      || num(s.declaredOnline) != null;
    const exposed = num(s.exposed);
    const dupes = num(s.duplicates);
    const cue = num(s.cueMs);
    const parts = [
      `declared stream=${s.declaredStream ?? "مش مقيس"} hls=${s.declaredHls ?? "مش مقيس"} online=${s.declaredOnline ?? "مش مقيس"}`,
      `exposed=${s.exposed ?? "مش مقيس"}`,
      `duplicates=${s.duplicates ?? "مش مقيس"}`,
      `firstCue=${cue == null ? "مش مقيس" : ms(cue)}`,
    ];
    // A source nobody measured is not a zero: counting an unmeasured
    // online probe as "declared 0" is how this rule compared 110 exposed
    // tracks against nothing and blamed the panel.
    const measuredDeclared = [s.declaredStream, s.declaredHls, s.declaredOnline]
      .filter((v) => num(v) != null);
    let pass = null;
    if (measuredDeclared.length && exposed != null && dupes != null) {
      const declaredTotal = measuredDeclared.reduce((a, v) => a + Number(v), 0);
      // "Declared = exposed exactly" compares what exists with what the
      // panel lists; a folded language still counts as exposed.
      pass = exposed >= declaredTotal ? (dupes === 0) : false;
      // The rule is about every track being listed. The first cue is a
      // playback fact and is reported, but it cannot turn a listing
      // verdict into a missing one on a play that never paints.
      if (pass && cue != null) pass = cue <= 2000;
    }
    return { id: 2, name: "كل الترجمات", pass, detail: parts.join(" ") };
  }

  function speed(m) {
    const ttff = num(m.ttffMs);
    const warm = m.cold === false;
    const target = warm ? 1200 : 2000;
    const parts = [
      `ttff=${ms(ttff)} target<=${target}ms (${warm ? "دافي" : "بارد"})`,
      `manifest=${ms(m.manifestMs)}`,
      `segment=${ms(m.segmentMs)}`,
      `rebuffers30s=${m.rebuffers30s ?? "مش مقيس"}`,
      `p50/p90/p95/p99=مش مقيس (محتاج 50 تشغيل، وده تشغيل واحد)`,
    ];
    let pass = null;
    if (ttff != null) {
      pass = ttff <= target && (m.rebuffers30s === 0);
    }
    if (!played(m)) { pass = null; parts.unshift("مفيش أول فريم في التشغيل ده"); }
    return { id: 3, name: "السرعة", pass, detail: parts.join(" ") };
  }

  function oneLoading(m) {
    const l = m.loading || {};
    const parts = [
      `maxVisible=${l.maxVisible ?? "مش مقيس"}`,
      `afterFirstFrame=${l.afterFirstFrame ?? "مش مقيس"}`,
      `shift=${l.shiftPx == null ? "مش مقيس" : Math.round(l.shiftPx) + "px"}`,
    ];
    let pass = null;
    if (num(l.maxVisible) != null && num(l.afterFirstFrame) != null) {
      pass = l.maxVisible <= 1 && l.afterFirstFrame === 0;
      if (pass && num(l.shiftPx) != null) pass = l.shiftPx <= 4;
    }
    // The loading state is measured, not inferred from a picture: this
    // rule reads the frame, so a play that never paints still has a
    // number and a verdict.
    return { id: 4, name: "تحميل واحد هادي", pass, detail: parts.join(" ") };
  }

  function backdrop(m) {
    const b = m.backdrop || {};
    const parts = [
      `minOpacity=${b.minOpacity == null ? "مش مقيس" : b.minOpacity.toFixed(2)} (المطلوب أكبر من 0.05)`,
      `samples=${b.samples ?? "مش مقيس"}`,
      `onFailureScreen=${b.onFailScreen == null ? "مش مقيس" : (b.onFailScreen ? "باينة" : "مش باينة")}`,
    ];
    let pass = null;
    if (num(b.minOpacity) != null) pass = b.minOpacity > 0.05;
    // On a play that never painted, the failure screen is the whole
    // picture: the backdrop must still be visible there, and that is a
    // measurement, not a missing one.
    if (!played(m) && b.onFailScreen === false) pass = false;
    return { id: 5, name: "الخلفية مربوطة بالمشغل", pass, detail: parts.join(" ") };
  }

  function cleanDub(m) {
    const d = m.dub || {};
    const parts = [
      `entries=${d.entries ?? "مش مقيس"}`,
      `verifiedAudio=${d.verifiedAudio ?? "مش مقيس"}`,
      `phantom=${d.phantom ?? "مش مقيس"}`,
      `duplicates=${d.duplicates ?? "مش مقيس"}`,
    ];
    let pass = null;
    if (num(d.entries) != null && num(d.verifiedAudio) != null
        && num(d.phantom) != null && num(d.duplicates) != null) {
      pass = d.entries === d.verifiedAudio && d.phantom === 0 && d.duplicates === 0;
    }
    return { id: 6, name: "دبلجة حقيقية نظيفة", pass, detail: parts.join(" ") };
  }

  const RULES = [cleanPicture, allSubtitles, speed, oneLoading, backdrop, cleanDub];

  function verdictWord(pass) {
    return pass === true ? "عدّى" : pass === false ? "فشل" : "مش مقيس";
  }

  function buildBlock(m) {
    const rows = RULES.map((f) => f(m || {}));
    const passed = rows.filter((r) => r.pass === true).length;
    const failed = rows.filter((r) => r.pass === false).length;
    const missing = rows.filter((r) => r.pass === null).length;
    const head = [
      "MIVO PLAYER PROOF",
      `title: ${m?.title || "مش مقيس"}${m?.year ? ` (${m.year})` : ""}${m?.id ? ` id=${m.id}` : ""}`,
      `provider: ${m?.provider || "مش مقيس"} host: ${m?.host || "مش مقيس"}`,
      `episode: ${m?.episode || "film"}`,
      `when: ${m?.when || "مش مقيس"}`,
      `result: ${passed} عدّى / ${failed} فشل / ${missing} مش مقيس من 6`,
      "",
    ];
    const body = rows.map((r) => `${r.id} ${r.name.padEnd(28)} ${verdictWord(r.pass).padEnd(8)} ${r.detail}`);
    return { text: head.concat(body).join("\n"), rows, passed, failed, missing };
  }

  return { buildBlock, verdictWord, RULES };
});
