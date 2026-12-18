// Source ranking: which found stream is tried first.
//
// The policy that decides the order the player attempts sources in: a chosen dub
// first, then a composite of quality, a remembered preference, bounded server
// reputation, native-over-embed, a probe-validated candidate, seekability, a
// container WebView2 can decode, and discovery order - then host interleaving so
// failover does not retry the same dead host.
//
// Pure policy: everything it reads from the app (the adult filter, the quality
// score, server memory, dub matching, the format penalty, host interleaving) is
// passed in, so the ordering can be tested without a player.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoRanking = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // v1.8.44: FOREIGN providers first, Arabic providers LAST. His
  // words: "Arabic goes last, because most Arabic providers are not
  // reliable" (this replaces the earlier Arabic-first instruction of
  // the same evening). The classification stays factual: every
  // provider in src-tauri/src/lib.rs declares its own language
  // ("ar" | "en"), the list below is exactly the ones that say "ar",
  // and tests/v1844.test.js fails if the list and the table ever
  // disagree, so the group can never drift silently. The ORDER is the
  // policy; the GROUP is the fact.
  const ARABIC_PROVIDERS = [
    // language: "ar" in the provider table
    "anim3rb", "topcinema", "egibest", "aradrama", "lodynet",
    "conanaraby", "aflaam", "stardima", "anime4up", "faselhd",
    "wecima", "mycimaprovider", "shahid4u", "cimalight", "cinemana",
    "akwam", "egydead", "tuktukcima", "cimaclub", "witanime",
    "animerco", "animewitcher",
  ];
  const ARABIC_SET = new Set(ARABIC_PROVIDERS);
  function providerGroup(name) {
    const key = String(name || "").trim().toLowerCase();
    return ARABIC_SET.has(key) ? "ar" : "foreign";
  }
  // Rank 0 goes out first. Foreign providers are 0, Arabic 1: an
  // Arabic source only leads when nothing foreign is available, which
  // is the reliability call he made.
  function groupRank(name) {
    return providerGroup(name) === "ar" ? 1 : 0;
  }

  function createRanking(deps) {
    // The group policy is the module's own by default; a caller may
    // inject another one (tests, or a future per-user list).
    const groupOf = typeof deps.groupRank === "function" ? deps.groupRank : groupRank;
    // dubLang is still accepted so callers do not have to change, and is
    // deliberately unused: a dub is chosen from the player, never promoted
    // by a setting.
    function rankCandidates(list, preferred = "", ctx = null, dubLang = "") {
      // v1.8.27: a candidate already proven non-media (JSON/HTML
      // error page, unsupported container/codec) never ranks again --
      // his log retried the same Aniworld JSON candidate in a new
      // session. Explicit manual pick from the Sources sheet bypasses
      // ranking and may still revisit it.
      list = deps.visible(list).filter((c) =>
        !(c.failureCategory && deps.isNonTransientFailure
          && deps.isNonTransientFailure(c.failureCategory)));
      const kindRank = (c) => c.native ? 0 : 1;
      // Fast seek: segmented HLS and range-served mp4 scrub instantly.
      const seekRank = (c) => (c.hls || /\.m3u8/i.test(c.rawUrl || c.url)) ? 3
        : /\.mp4/i.test(c.rawUrl || c.url) ? 2 : 1;
      // v1.8.48: a playable-sized direct MP4 starts ahead of HLS
      // (partial buffer versus a whole segment). It outranks the 12
      // points HLS gets for seeking, but nothing else.
      const bwNow = deps.bwBps ? deps.bwBps() : (ctx && ctx.bwBps) || 0;
      const composite = (c) => deps.qScore(c)
        + firstFrameBonus(c, bwNow, deps.qNum)
        + (c.url === preferred ? 180 : 0)
        // Reputation is bounded: quality and chosen audio are separate
        // dimensions and must not be buried by health history.
        + Math.max(-180, Math.min(180, deps.serverScore(c, ctx)))
        + (c.native ? 35 : 0)
        // v1.8.25: a probe-validated prepared candidate starts first;
        // bounded so a chosen dub (separate tier) still outranks it.
        + (c.validationState === "prepared" ? 90 : 0)
        + seekRank(c) * 12
        // v1.7.2: containers WebView2 cannot decode (mkv/avi/flv…)
        // sink below playable ones instead of burning attempt #1
        // with unsupported-format; still tried if nothing else.
        - (deps.formatPenalty ? deps.formatPenalty(c.rawUrl || c.url) : 0)
        - (c.order ?? 99) * 2;
      // Audio tier (v1.8.44): the ORIGINAL track ranks above any dub, and
      // that is the whole audio policy. His rule: a dub is only ever
      // chosen in the player, so a dub language in settings must not
      // promote anything - the v1.8.41/v1.8.42 dubLang tier is gone, not
      // demoted. Ranking is original audio plus provider reliability;
      // the player's own track list is where a dub gets picked.
      const tierOf = (c) => {
        if (!deps.audioKind) return 0;
        return deps.audioKind(c) === "original" ? 1 : 0;
      };
      const sorted = [...list].sort((a, b) =>
        (tierOf(b) - tierOf(a)) ||
        // v1.8.44: inside the same audio tier a foreign provider beats an
        // Arabic one (Arabic last: his reliability call). Measured speed
        // and the remembered winner still order candidates *within*
        // each group (composite below).
        (groupOf(a.source || a.label) - groupOf(b.source || b.label)) ||
        (composite(b) - composite(a)) ||
        (kindRank(a) - kindRank(b)));
      // Failover diversity: alternate hosts after the winner so the
      // next-server chain is not the same dead host repeatedly. A
      // chosen-dub winner stays first regardless.
      if (!deps.interleaveByHost) return sorted;
      // Interleave inside the winning audio tier only, so the winner keeps the
      // first slot no matter how the rest is spread across hosts.
      const top = sorted.length ? tierOf(sorted[0]) : 0;
      const head = sorted.filter((c) => tierOf(c) === top);
      const rest = sorted.filter((c) => tierOf(c) !== top);
      return [...deps.interleaveByHost(head, deps.hostOf),
        ...deps.interleaveByHost(rest, deps.hostOf)];
    }

    return { rankCandidates };
  }

  // ---- v1.8.48: first frame, then seek ----
  // Measured on a real watch page (Akwam, Up 2009): their player is
  // handed a direct faststart MP4 and renders from the first few
  // hundred KB, while our HLS path must receive a whole segment before
  // it can show one frame - 5.07MB for 1080p at ten-second segments.
  // So a direct MP4 that the measured line can actually sustain starts
  // ahead of an HLS candidate of the same quality. An MP4 bigger than
  // the line can carry does not get that place: HLS can start on a
  // small rendition and climb, one 1.8GB file cannot.
  function sustainableQuality(bwBps) {
    const bw = Number(bwBps) || 0;
    if (!bw) return 0; // nothing measured: never guess in favour of a big file
    if (bw >= 4000000) return 1080;
    if (bw >= 2500000) return 720;
    if (bw >= 1200000) return 480;
    return 360;
  }
  function firstFrameBonus(c, bwBps, qNum) {
    const url = String(c?.rawUrl || c?.url || "");
    if (!/\.mp4(\?|$)/i.test(url)) return 0;
    const cap = sustainableQuality(bwBps);
    if (!cap) return 0;
    const q = Number(qNum ? qNum(c) : c?.qualityNum) || 0;
    return q && q > cap ? 0 : 40;
  }

  return { createRanking, providerGroup, groupRank,
    sustainableQuality, firstFrameBonus,
    ARABIC_PROVIDERS: [...ARABIC_PROVIDERS] };
});
