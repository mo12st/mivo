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

  // v1.8.44: Arabic providers first, foreign providers after (his
  // words: always give the Arabic providers priority, not the foreign
  // ones without translation). The basis is the provider table's own
  // declared language - every provider in src-tauri/src/lib.rs carries
  // language: "ar" | "en" - plus the named sites that serve Arabic
  // content while their table entry says something else. Anything not
  // listed here is foreign, and tests/v1844.test.js fails if this list
  // and the provider table ever disagree, so it cannot drift silently.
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
  function groupRank(name) {
    return providerGroup(name) === "ar" ? 0 : 1;
  }

  function createRanking(deps) {
    // The group policy is the module's own by default; a caller may
    // inject another one (tests, or a future per-user list).
    const groupOf = typeof deps.groupRank === "function" ? deps.groupRank : groupRank;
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
      const composite = (c) => deps.qScore(c)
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
      // Audio tier (v1.8.41, his request): the original track first, then
      // English, then anything dubbed. A dub language he actually chose still
      // wins over the original, so the existing setting keeps meaning what it
      // says; leaving it on "original" is what gives the new order.
      const tierOf = (c) => {
        if (!deps.audioKind) return deps.dubMatch(c, dubLang) ? 1 : 0;
        const kind = deps.audioKind(c);
        if (dubLang && dubLang !== "original")
          return kind === dubLang ? 3 : (kind === "original" ? 2 : 1);
        if (kind === "original") return 3;
        if (kind === "en") return 2;
        return 1;
      };
      const sorted = [...list].sort((a, b) =>
        (tierOf(b) - tierOf(a)) ||
        // v1.8.44: inside the same audio tier an Arabic provider beats a
        // foreign one. Measured speed and the remembered winner still
        // order candidates *within* each group (composite below).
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

  return { createRanking, providerGroup, groupRank,
    ARABIC_PROVIDERS: [...ARABIC_PROVIDERS] };
});
