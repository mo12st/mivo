// "More Like This" similarity policy.
//
// How similar two catalogue entries are, and which candidates survive: same
// media type, anime stays anime, cartoons stay cartoons, at least one shared
// real genre, then a weighted score over genre overlap, the same director or
// cast, era, rating, country and language, and overview theme words.
//
// Pure scoring: the few things it needs from the app (id normalization, the
// anime/animation classifiers, year and rating parsing, the content filter) are
// passed in by main.js, so this can be tested without a catalogue or a DOM.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoSimilar = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function createSimilarity(deps) {
    const { normId, isAnime, isAnimation, yearNum, ratingNum,
      filterContent, isAdultItem } = deps;

    const GENRE_ALIAS = { "science fiction": "sci-fi", "sci fi": "sci-fi", "science-fiction": "sci-fi" };
    const normGenre = (g) => { const x = String(g || "").trim().toLowerCase(); return GENRE_ALIAS[x] || x; };
    const genreSet = (i) => new Set((i?.genres || []).map(normGenre).filter(Boolean));
    const SIM_STOP = new Set("the a an and or of to in on for with his her their he she they it is are was were be been at by from as after before when who whom this that into over under about between through young old man woman world life story series film movie season".split(" "));
    const overviewWords = (i) => new Set(String(i?.overview || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/)
      .filter((w) => w.length > 3 && !SIM_STOP.has(w)));
    const nameSet = (list) => new Set((list || []).map((x) => String(x).trim().toLowerCase()).filter(Boolean));
    function simScore(item, cand) {
      if (!cand?.id || normId(cand.id) === normId(item.id)) return -1;
      if (item.media_type && cand.media_type && cand.media_type !== item.media_type) return -1;
      if (isAnime(item) !== isAnime(cand)) return -1; // anime stays anime
      if (isAnimation(item) !== isAnimation(cand)) return -1; // cartoons stay cartoons
      const a = genreSet(item), b = genreSet(cand);
      const shared = [...a].filter((g) => b.has(g));
      const sharedReal = shared.filter((g) => g !== "animation");
      const aReal = [...a].filter((g) => g !== "animation");
      if (aReal.length && !sharedReal.length) return -1; // must share a real genre
      if (a.size && !shared.length) return -1;
      let score = 0;
      // Genre overlap dominates: Jaccard + raw shared count + primary match.
      const union = new Set([...a, ...b]).size || 1;
      score += (shared.length / union) * 60 + sharedReal.length * 12;
      const primary = (i) => [...genreSet(i)].find((g) => g !== "animation") || [...genreSet(i)][0];
      if (primary(item) && primary(item) === primary(cand)) score += 10;
      // Same people: director is the strongest signal, then cast/writers.
      const dirs = nameSet(item.directors), cast = nameSet(item.cast), wrs = nameSet(item.writers);
      score += [...nameSet(cand.directors)].filter((x) => dirs.has(x)).length * 18;
      score += Math.min(24, [...nameSet(cand.cast)].filter((x) => cast.has(x)).length * 8);
      score += Math.min(10, [...nameSet(cand.writers)].filter((x) => wrs.has(x)).length * 5);
      // Era: same decade / close years.
      const ya = yearNum(item), yb = yearNum(cand);
      if (ya && yb) {
        const diff = Math.abs(ya - yb);
        score += Math.max(0, 14 - diff * 1.4);
        if (Math.floor(ya / 10) === Math.floor(yb / 10)) score += 4;
      }
      // Rating: close to the item's, with a small quality nudge.
      const ra = ratingNum(item), rb = ratingNum(cand);
      if (ra && rb) score += Math.max(0, 8 - Math.abs(ra - rb) * 3);
      if (rb) score += Math.min(4, rb / 2.5);
      // Same country/language (keeps e.g. Japanese anime together).
      if (item.country && cand.country && item.country === cand.country) score += 6;
      if (item.language && cand.language && item.language === cand.language) score += 4;
      // Overview theme words.
      const wa = overviewWords(item);
      if (wa.size) score += Math.min(10, [...overviewWords(cand)].filter((w) => wa.has(w)).length * 2);
      return score;
    }
    function rankSimilar(item, pool, limit = 24) {
      // Merge duplicate copies (same title from several genre pages / home
      // rails), unioning genres and people so metadata gaps in one copy
      // (catalog metas often carry no genre list) don't hide a match.
      const byKey = new Map();
      for (const c of pool || []) {
        if (!c?.id) continue;
        const k = normId(c.id);
        const prev = byKey.get(k);
        if (!prev) { byKey.set(k, { ...c, genres: [...(c.genres || [])] }); continue; }
        prev.genres = [...new Set([...(prev.genres || []), ...(c.genres || [])])];
        if (isAdultItem(c)) { prev.adult = true; prev.isAdult = true; }
        for (const f of ["cast", "directors", "writers"])
          if (!(prev[f]?.length) && c[f]?.length) prev[f] = c[f];
        for (const f of ["year", "rating", "overview", "country", "language", "poster_url", "backdrop_url"])
          if (!prev[f] && c[f]) prev[f] = c[f];
      }
      return filterContent([...byKey.values()])
        .map((c) => [simScore(item, c), c])
        .filter(([sc]) => sc > 0)
        .sort((x, y) => y[0] - x[0] || ratingNum(y[1]) - ratingNum(x[1]))
        .slice(0, limit)
        .map(([, c]) => c);
    }

    return { GENRE_ALIAS, normGenre, genreSet, overviewWords, nameSet, simScore, rankSimilar };
  }

  return { createSimilarity };
});
