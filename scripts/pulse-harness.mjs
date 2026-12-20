// MIVO PULSE hundreds-titles harness (log-and-solve loop).
//
// Samples real catalogs (Cinemeta movies/series, AniList anime),
// then measures the systematic links playback depends on:
//   1. catalog identity fields present (id/title/year/poster)
//   2. IMDb -> TMDB id resolution via Wikidata (batched SPARQL)
//   3. Vidrift embed answering for a bounded subset (status only;
//      no stream URL is ever printed or stored)
//   4. episode-list invariants on sampled series (order, dupes)
// Usage: node scripts/pulse-harness.mjs [vidriftSample=60]
// Prints one JSON summary line; exit 0 unless a stage crashes.
const VID_SAMPLE = Math.min(120, Math.max(0, Number(process.argv[2]) || 60));
const t0 = Date.now();
const timed = async (label, fn) => {
  const at = Date.now();
  try { const r = await fn();
    return { label, ok: true, ms: Date.now() - at, ...r }; }
  catch (e) { return { label, ok: false, ms: Date.now() - at,
    error: String(e?.message || e).slice(0, 120) }; }
};
const getJson = async (url, opts = {}) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000),
    headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) MivoPulseHarness/1.0" }, ...opts });
  if (!res.ok) throw new Error("http " + res.status);
  return res.json();
};

const stages = [];
let movies = [], series = [], anime = [];
stages.push(await timed("cinemeta-movies", async () => {
  for (const skip of [0, 50, 100, 150]) {
    const d = await getJson("https://v3-cinemeta.strem.io/catalog/movie/top"
      + (skip ? `/skip=${skip}` : "") + ".json");
    movies.push(...(d.metas || []));
  }
  movies = [...new Map(movies.map((m) => [m.imdb_id || m.id, m])).values()];
  return { n: movies.length,
    withId: movies.filter((m) => /^tt\d+$/.test(m.imdb_id || m.id || "")).length,
    withPoster: movies.filter((m) => m.poster).length };
}));
stages.push(await timed("cinemeta-series", async () => {
  for (const skip of [0, 50, 100, 150]) {
    const d = await getJson("https://v3-cinemeta.strem.io/catalog/series/top"
      + (skip ? `/skip=${skip}` : "") + ".json");
    series.push(...(d.metas || []));
  }
  series = [...new Map(series.map((m) => [m.imdb_id || m.id, m])).values()];
  return { n: series.length,
    withId: series.filter((m) => /^tt\d+$/.test(m.imdb_id || m.id || "")).length,
    withPoster: series.filter((m) => m.poster).length };
}));
stages.push(await timed("anilist-anime", async () => {
  const q = `query($p:Int){Page(page:$p,perPage:50){media(type:ANIME,sort:POPULARITY_DESC){id idMal title{romaji english} seasonYear episodes coverImage{extraLarge} relations{edges{relationType node{id title{romaji}}}}}}}`;
  for (let p = 1; p <= 2; p++) {
    const d = await getJson("https://graphql.anilist.co", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: q, variables: { p } }) });
    anime.push(...(d.data?.Page?.media || []));
  }
  return { n: anime.length,
    withMal: anime.filter((a) => a.idMal).length,
    withCover: anime.filter((a) => a.coverImage?.extraLarge).length,
    withRelations: anime.filter((a) =>
      (a.relations?.edges || []).length).length };
}));

// IMDb -> TMDB via Wikidata, batched VALUES (50/query), the same
// P4947/P4983 properties the app uses.
// Dedupe: one id can sit in both catalogs; counting it twice
// made a 398/398 result print as 0.997 (v1.8.128 denominator fix).
const imdbIds = [...new Set([...movies, ...series]
  .map((m) => m.imdb_id || m.id).filter((id) => /^tt\d+$/.test(id || "")))];
const tmdbByImdb = new Map();
stages.push(await timed("wikidata-imdb-tmdb", async () => {
  let batches = 0, rateLimited = 0;
  for (let i = 0; i < imdbIds.length; i += 50) {
    const chunk = imdbIds.slice(i, i + 50);
    const values = chunk.map((id) => `"${id}"`).join(" ");
    const sparql = `SELECT ?imdb ?tmdb WHERE { VALUES ?imdb { ${values} } `
      + `?item wdt:P345 ?imdb. { ?item wdt:P4947 ?tmdb } UNION `
      + `{ ?item wdt:P4983 ?tmdb } }`;
    try {
      const d = await getJson("https://query.wikidata.org/sparql?format=json&query="
        + encodeURIComponent(sparql));
      batches++;
      for (const b of d.results?.bindings || [])
        if (b.imdb?.value && b.tmdb?.value)
          tmdbByImdb.set(b.imdb.value, b.tmdb.value);
    } catch (e) { if (/429/.test(e.message)) rateLimited++; }
  }
  return { asked: imdbIds.length, resolved: tmdbByImdb.size,
    rate: imdbIds.length ? +(tmdbByImdb.size / imdbIds.length).toFixed(3) : 0,
    batches, rateLimited };
}));

// v1.8.119 fallback resolver: Cinemeta meta moviedb_id for
// whatever Wikidata missed. Measures the combined rate.
stages.push(await timed("cinemeta-moviedb-fallback", async () => {
  const missing = [...movies.map((m) => [m, "movie"]),
    ...series.map((m) => [m, "series"])]
    .filter(([m]) => !tmdbByImdb.has(m.imdb_id || m.id));
  let recovered = 0;
  for (const [m, kind] of missing) {
    try {
      const d = await getJson(
        `https://v3-cinemeta.strem.io/meta/${kind}/${m.imdb_id || m.id}.json`);
      const tmdb = String(d.meta?.moviedb_id || "");
      if (/^\d+$/.test(tmdb)) { tmdbByImdb.set(m.imdb_id || m.id, tmdb); recovered++; }
    } catch { /* counted below */ }
  }
  return { missing: missing.length, recovered,
    combined: tmdbByImdb.size, asked: imdbIds.length,
    rate: imdbIds.length ? +(tmdbByImdb.size / imdbIds.length).toFixed(3) : 0 };
}));

// Vidrift embed status for a bounded subset of resolved movies.
// Status + latency only; bodies/URLs never printed.
stages.push(await timed("vidrift-embed-status", async () => {
  const movieIds = movies.map((m) => tmdbByImdb.get(m.imdb_id || m.id))
    .filter(Boolean).slice(0, VID_SAMPLE);
  let ok = 0, notFound = 0, other = 0; const lat = []; const statuses = {};
  for (let i = 0; i < movieIds.length; i += 2) {
    await Promise.all(movieIds.slice(i, i + 2).map(async (id) => {
      const at = Date.now();
      try {
        const res = await fetch(
          `https://embed.vidrift.net/embed/movie/${id}`,
          { signal: AbortSignal.timeout(12000),
            headers: { "user-agent": "MivoPulseHarness/1.0" } });
        lat.push(Date.now() - at); statuses[res.status] = (statuses[res.status] || 0) + 1;
        if (res.ok) ok++; else if (res.status === 404) notFound++;
        else other++;
        await res.body?.cancel().catch(() => {});
      } catch (e) { other++; const k = String(e?.cause?.code || e?.name || "err"); statuses[k] = (statuses[k] || 0) + 1; }
    }));
  }
  lat.sort((a, b) => a - b);
  return { asked: movieIds.length, ok, notFound, other,
    rate: movieIds.length ? +(ok / movieIds.length).toFixed(3) : 0,
    p50Ms: lat.length ? lat[Math.floor(lat.length / 2)] : null, statuses };
}));

// Episode invariants on sampled series details.
stages.push(await timed("episode-invariants", async () => {
  const sample = series.slice(0, 25);
  let checked = 0, ordered = 0, dupes = 0, withArt = 0, eps = 0;
  for (const s of sample) {
    try {
      const d = await getJson(
        `https://v3-cinemeta.strem.io/meta/series/${s.imdb_id || s.id}.json`);
      const vids = d.meta?.videos || [];
      if (!vids.length) continue;
      checked++; eps += vids.length;
      const keys = vids.map((v) => `${v.season}x${v.episode}`);
      if (new Set(keys).size !== keys.length) dupes++;
      const sorted = [...vids].sort((a, b) =>
        a.season - b.season || a.episode - b.episode);
      if (vids.every((v, i) => v === sorted[i])) ordered++;
      withArt += vids.filter((v) => v.thumbnail).length;
    } catch { /* counted by checked<sample */ }
  }
  return { sampled: sample.length, checked, episodes: eps,
    ordered, withDupes: dupes,
    artRate: eps ? +(withArt / eps).toFixed(3) : 0 };
}));

console.log(JSON.stringify({ harness: "pulse", at: new Date().toISOString(),
  titles: movies.length + series.length + anime.length,
  totalMs: Date.now() - t0, stages }, null, 1));
