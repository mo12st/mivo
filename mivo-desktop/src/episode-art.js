// Episode art: which image a season-episode card shows, and when to stop asking.
//
// Measured 2026-12-24 across 90 catalogue titles plus 21 airing anime: title
// art (poster, backdrop, logo) is essentially complete, but episode stills
// from episodes.metahub.space are missing in whole seasons, not scattered
// episodes. Blue Box season 2 is 0 of 12 while season 1 is 25 of 25, and every
// metahub size variant 404s for it. Airing anime latest seasons measured
// 152/161 stills, with 2 of 21 titles at zero.
//
// Two consequences, both handled here as pure decisions so main.js only has to
// fetch what this module asks for:
//
//   1. A card never invents a placeholder. The chain falls through still,
//      TVMaze image, series backdrop, poster, and ends in an explicit
//      {kind:"empty"} that the page renders in its own honest empty state.
//   2. A season that has no art is not asked twelve times. The gate stops a
//      season after its first 404, so a blank season costs one request.
//
// TVMaze is keyless and episode-level, but it fills only 8 of the 29 metahub
// gaps measured (27.6%), and its season numbering cannot be trusted: Detective
// Conan is seasons 1..35 in the catalogue and 1996..2025 on TVMaze. So TVMaze
// episodes are matched by exact season/episode only when the show's numbering
// is compatible, and by air date otherwise.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoEpisodeArt = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const isHttp = (u) => typeof u === "string" && /^https?:\/\//.test(u.trim());
  const url = (u) => (isHttp(u) ? u.trim() : null);

  // The order a card tries. `still` is the catalogue's own episode thumbnail,
  // `tvmaze` the second source, then the title's own art, which always exists
  // for a catalogue title, then the explicit empty state.
  function episodeArtChain(sources) {
    const s = sources || {};
    const out = [];
    const push = (kind, u) => {
      const v = url(u);
      if (v && !out.some((c) => c.url === v)) out.push({ kind, url: v });
    };
    push("still", s.still);
    push("tvmaze", s.tvmaze);
    push("backdrop", s.backdrop);
    push("poster", s.poster);
    if (s.posterAlt) push("poster", s.posterAlt);
    out.push({ kind: "empty", url: null });
    return out;
  }

  // Which sources a chain can offer for one episode, given what the catalogue
  // gave us and whether TVMaze has an image for it.
  function sourcesForEpisode(opts) {
    const o = opts || {};
    const episode = o.episode || {};
    const title = o.title || {};
    return {
      still: episode.thumbnail || null,
      tvmaze: o.tvmazeImage || null,
      backdrop: title.background || null,
      poster: title.poster || null,
      posterAlt: title.posterAlt || null,
    };
  }

  // A per-season gate. main.js asks it before every still request and reports
  // what came back. After the first 404 the whole season is closed, because the
  // measurement showed holes are seasons, not episodes: one probe is enough.
  function createSeasonGate(options) {
    const o = options || {};
    const limit = Number.isFinite(o.maxProbes) ? o.maxProbes : 1;
    const closed = new Map(); // season -> true
    const probes = new Map(); // season -> count

    return {
      // "probe" means fetch the still, "skip" means do not ask this season again.
      decide(season) {
        const s = String(season);
        if (closed.has(s)) return "skip";
        const n = probes.get(s) || 0;
        if (n >= limit) return "skip";
        return "probe";
      },
      // status is the HTTP status of the still that was fetched, or null when
      // there was no still URL at all.
      observe(season, status) {
        const s = String(season);
        probes.set(s, (probes.get(s) || 0) + 1);
        if (status !== 200) closed.set(s, true);
        return closed.has(s) ? "closed" : "open";
      },
      isClosed(season) {
        return closed.has(String(season));
      },
      stats() {
        return { probed: probes.size, closed: closed.size };
      },
    };
  }

  // TVMaze episode matching. The catalogue numbers seasons; TVMaze sometimes
  // numbers them by year (Conan: 1996, 1997, ...). Exact match first, but only
  // when the show's seasons look compatible; otherwise match on air date.
  function tvmazeEpisodeFor(tvmazeEpisodes, target) {
    const eps = Array.isArray(tvmazeEpisodes) ? tvmazeEpisodes : [];
    const t = target || {};
    const season = Number(t.season);
    const number = Number(t.episode);
    if (!eps.length || !Number.isFinite(number)) return null;

    const seasons = new Set(eps.map((e) => Number(e.season)).filter(Number.isFinite));
    const maxSeason = seasons.size ? Math.max(...seasons) : 0;
    const numberingCompatible = Number.isFinite(season) && maxSeason <= season + 5;

    if (numberingCompatible) {
      const exact = eps.find((e) => Number(e.season) === season && Number(e.number) === number);
      if (exact) return exact;
    }

    const day = String(t.airdate || "").slice(0, 10);
    if (day) {
      const sameDay = eps.find((e) => String(e.airdate || "").slice(0, 10) === day);
      if (sameDay) return sameDay;
      // Airing shows slip by a day across timezones; one day either side is
      // still the same episode, two is a different one.
      const near = eps.find((e) => {
        const d = String(e.airdate || "").slice(0, 10);
        if (!d) return false;
        const delta = Math.abs(Date.parse(d) - Date.parse(day));
        return Number.isFinite(delta) && delta <= 86400000;
      });
      if (near) return near;
    }
    return null;
  }

  // The image URL TVMaze carries for an episode, preferring the larger one.
  function tvmazeImageFor(episode) {
    const img = (episode && episode.image) || {};
    return url(img.original) || url(img.medium) || null;
  }

  return {
    episodeArtChain,
    sourcesForEpisode,
    createSeasonGate,
    tvmazeEpisodeFor,
    tvmazeImageFor,
  };
});
