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

  function createRanking(deps) {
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
      const sorted = [...list].sort((a, b) =>
        // A chosen dub outranks everything: never settle on the wrong
        // audio just because that server worked last time.
        (deps.dubMatch(b, dubLang) - deps.dubMatch(a, dubLang)) ||
        (composite(b) - composite(a)) ||
        (kindRank(a) - kindRank(b)));
      // Failover diversity: alternate hosts after the winner so the
      // next-server chain is not the same dead host repeatedly. A
      // chosen-dub winner stays first regardless.
      if (!deps.interleaveByHost) return sorted;
      const dubTier = sorted.filter((c) => deps.dubMatch(c, dubLang));
      const rest = sorted.filter((c) => !deps.dubMatch(c, dubLang));
      return [...deps.interleaveByHost(dubTier, deps.hostOf),
        ...deps.interleaveByHost(rest, deps.hostOf)];
    }

    return { rankCandidates };
  }

  return { createRanking };
});
