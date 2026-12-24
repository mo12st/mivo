// Catalog normalization (extracted from main.js v1.8.132):
// Cinemeta meta -> Mivo catalog item, and catalog page URLs.
// Pure: episode ordering is injected, no DOM/storage/network.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoCatalogNormalize = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const _str = (v) => (typeof v === "string" && v.trim()) ? v
    : (typeof v === "number" ? String(v) : null);
  const _strList = (v) => Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  const _rating = (v) => { const s = _str(v);
    return s && parseFloat(s) > 0 ? s : null; }; // "0" is no rating, never ★0
  const _strOrList = (v) => typeof v === "string" && v.trim() ? [v] : _strList(v);
  function cinemetaItem(v, normalizeEpisodes) {
    const id = _str(v?.imdb_id) || _str(v?.id), title = _str(v?.name);
    if (!id || !title) return null;
    const media_type = _str(v.type) || "movie";
    // Manga/novel rows are not watchable works: a manga segment
    // (Sisters / Imouto no Ane) must never become a standalone
    // anime page with borrowed artwork.
    if (!["movie", "series"].includes(media_type)) return null;
    const trailer = (v.trailers || []).map((x) => _str(x?.source)).find(Boolean)
      || (v.trailerStreams || []).map((x) => _str(x?.ytId)).find(Boolean) || null;
    // The provider hands over every trailer it has (measured 2026-12-23:
    // 12 of 12 films and 12 of 12 series have one, 10 films and 5 series
    // have more than one, Dune has three) and the app used to keep only
    // the first. They are YouTube ids, so the list is deduped and the
    // first one still fills trailer_youtube_id for anything that wants
    // a single trailer.
    const ytId = (x) => {
      const s = _str(x);
      return s && /^[A-Za-z0-9_-]{11}$/.test(s) ? s : null;
    };
    const trailers = [];
    const addTrailer = (id, type) => {
      if (!id || trailers.some((t) => t.id === id)) return;
      trailers.push({ id, type: type || "Trailer" });
    };
    for (const t of (Array.isArray(v.trailers) ? v.trailers : []))
      addTrailer(ytId(t?.source), _str(t?.type));
    for (const t of (Array.isArray(v.trailerStreams) ? v.trailerStreams : []))
      addTrailer(ytId(t?.ytId), _str(t?.title));
    const episodes = (Array.isArray(v.videos) ? v.videos : []).map((e) => {
      const season = +e.season || 0, episode = +e.episode || +e.number || 0;
      return { id: _str(e.id) || "", season, episode,
        name: _str(e.name) || ("Episode " + episode),
        overview: _str(e.overview) || _str(e.description),
        thumbnail_url: _str(e.thumbnail),
        released: _str(e.released) || _str(e.firstAired), rating: _rating(e.rating),
        runtime: _str(e.runtime) || (Number(e.runtime) > 0 ? String(e.runtime) : null) };
    });
    // One row per season+episode in release order (v1.8.38):
    // catalog videos can repeat an episode or arrive scrambled.
    const orderedEpisodes = normalizeEpisodes
      ? normalizeEpisodes(episodes) : episodes;
    const genres = _strList(v.genre).length ? _strList(v.genre) : _strList(v.genres);
    const tags = [..._strList(v.tags), ..._strList(v.keywords)];
    const age_rating = _str(v.certification) || _str(v.ageRating)
      || _str(v.contentRating) || _str(v.age_rating);
    const adult = v.adult === true || v.isAdult === true
      || v.behaviorHints?.adult === true
      || genres.some((g) => /^(adult|porn|pornographic|hentai|nsfw|xxx)$/i.test(g.trim()))
      || tags.some((g) => /^(adult|porn|pornographic|hentai|nsfw|xxx)$/i.test(g.trim()))
      || /^(nc-17|x|xxx|rx - hentai|r18)$/i.test(age_rating || "");
    return { id, title, year: _str(v.year), media_type, adult,
      // v1.8.119: Cinemeta meta already carries the TMDB id
      // (moviedb_id); dropping it forced a Wikidata lookup that
      // misses newer titles (harness: 3/399 unresolved there,
      // all 3 present here). Carry it so Vidrift never waits.
      tmdb_id: /^\d+$/.test(_str(v.moviedb_id) || "") ? _str(v.moviedb_id) : null,
      isAdult: adult, age_rating, tags,
      kind: media_type === "series" ? "Series" : "Movie",
      rating: _rating(v.imdbRating), overview: _str(v.description),
      // v1.8.127 keyless artwork: metahub serves poster/background/
      // logo by IMDb id with no API key (measured live: poster
      // small ~21-60KB, background small ~22KB). A Cinemeta row
      // missing poster used to be dropped from the catalog
      // entirely; construct the keyless URL instead. TMDB's API
      // needs a key we do not have; this is the alternative.
      poster_url: _str(v.poster)
        || (/^tt\d+$/.test(id)
          ? `https://images.metahub.space/poster/medium/${id}/img` : null),
      backdrop_url: _str(v.background)
        || (/^tt\d+$/.test(id)
          ? `https://images.metahub.space/background/medium/${id}/img` : null),
      genres, cast: _strList(v.cast), runtime: _str(v.runtime),
      trailer_youtube_id: trailer, logo_url: _str(v.logo),
      trailers,
      directors: _strOrList(v.director), writers: _strOrList(v.writer),
      country: _str(v.country), language: _str(v.language),
      awards: _str(v.awards), status: _str(v.status),
      // The feed carries no company field today (measured against live
      // Cinemeta meta 2026-12-23); the key exists so every item has the
      // same shape from the moment it is normalised, and main.js fills
      // it from Wikidata and Wikipedia afterwards.
      companies: [],
      released: _str(v.released), episodes: orderedEpisodes };
  }
  function catalogUrl(base, { mediaType, genre, skip, search }) {
    const kind = mediaType === "series" ? "series" : "movie";
    const extras = [];
    if (search?.trim()) extras.push("search=" + encodeURIComponent(search.trim()).replace(/%20/g, "+"));
    if (genre?.trim()) extras.push("genre=" + encodeURIComponent(genre.trim()).replace(/%20/g, "+"));
    if (skip > 0) extras.push("skip=" + skip);
    return extras.length ? `${base}/catalog/${kind}/top/${extras.join("&")}.json`
      : `${base}/catalog/${kind}/top.json`;
  };
  return { cinemetaItem, catalogUrl };
});
