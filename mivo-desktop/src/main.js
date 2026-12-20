// MIVO Desktop — design applied from Mostafa's MIVO-Desktop preview,
// wired to real catalog data via Rust commands (get_home/get_details).
// No sample data, no provider names on the surface.
"use strict";
window.__mivoMainParsed = true;
const invoke = window.__TAURI__?.core?.invoke;
// Unified streaming architecture (src/orchestrator.js): canonical
// media identity, catalog/source dedupe, bounded playback recovery.
// Guarded so a failed module load degrades to the old behaviour.
const ORCH = window.MivoOrchestrator || null;
// The six playback rules as pure policy (src/playback-rules.js).
const RULES = window.MivoPlaybackRules || null;
// MIVO PULSE predictive source intelligence (src/pulse.js).
const PULSE = window.MivoPulse || null;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// hls.js 1.5.13 is bundled locally (src/hls.min.js, Apache-2.0,
// see hls.LICENSE.txt) and loaded lazily: playback must not depend
// on a CDN being reachable, and it must never sit in the boot path.
// Attempt-scoped loader (orchestrator.js): a hung script load
// times out, is torn down, and the NEXT call retries with a fresh
// injection instead of re-racing a permanently pending promise.
// Concurrent callers share one injection. The fallback below only
// runs if the orchestrator module failed to load at all.
const hlsLoader = ORCH?.createLazyScriptLoader
  ? ORCH.createLazyScriptLoader({
      isReady: () => !!window.Hls,
      inject: (onload, onerror) => {
        const sc = document.createElement("script");
        sc.src = "hls.min.js";
        sc.async = true;
        sc.onload = onload;
        sc.onerror = onerror;
        document.head.appendChild(sc);
        return { remove: () => {
          sc.onload = sc.onerror = null;
          sc.remove();
        } };
      },
    })
  : null;
function ensureHls(timeoutMs = 8000) {
  if (window.Hls) return Promise.resolve(true);
  if (hlsLoader) return hlsLoader.ensure(timeoutMs);
  return new Promise((resolve) => {
    const sc = document.createElement("script");
    sc.src = "hls.min.js";
    sc.async = true;
    const timer = setTimeout(() => { sc.remove(); resolve(!!window.Hls); }, timeoutMs);
    sc.onload = () => { clearTimeout(timer); resolve(!!window.Hls); };
    sc.onerror = () => { clearTimeout(timer); sc.remove(); resolve(false); };
    document.head.appendChild(sc);
  });
}
// Race any boot invoke against a deadline so a hung command can
// never leave the shell on the loading screen forever.
const bootTimeout = (promise, ms, label) => Promise.race([promise,
  new Promise((_, rej) => setTimeout(() => rej(new Error(label + " timed out")), ms))]);
// v0.6.0: on the Core 2 Duo the renderer froze inside load() and
// even the 5s get_home timeout timer never fired, which means the
// main thread was blocked by synchronous work. Every boot/load sync
// phase is now timed into crash.log (level "phase"), heavy phases
// yield to the main thread between chunks, and localStorage values
// are parsed once and cached (see store()).
const appLog = (level, msg, fields) => { try { invoke?.("app_log", { level, message: ORCH?.formatLogLine ? ORCH.formatLogLine(msg, fields) : String(msg || "empty-event") }); } catch { /* best-effort */ } };
const phaseLog = (msg, fields) => appLog("phase", msg, fields);
const phase = (name, fn) => {
  const t0 = performance.now();
  try { return fn(); }
  finally { phaseLog(`${name} ${Math.round(performance.now() - t0)}ms`); }
};
const yieldMain = () => new Promise((r) => setTimeout(r, 0));
// TTFF instrumentation (v1.4.7): one timing per Play, nine stages
// click -> first rendered frame, logged to crash.log at first
// frame with the largest gap named. Last 20 kept locally so the
// bottleneck is measured on his machine, not claimed.
let lastTtff = null;
function newPlayTiming(source) {
  const timing = ORCH?.createPlaybackTiming
    ? ORCH.createPlaybackTiming(() => performance.now()) : null;
  if (timing) {
    timing.source = source;
    timing.cacheState = source;
    timing.rebuffers = 0;
    timing.rebufferMs = 0;
    timing.mark("click");
    timing.clickAt = performance.now();
  }
  return timing;
}
function finishPlayTiming(timing) {
  if (!timing || timing.reported) return;
  timing.reported = true;
  const r = timing.report();
  lastTtff = { ...r, source: timing.source || "cold",
    bwEstimate: timing.bwEstimate || 0,
    firstFragBytes: timing.firstFragBytes || 0,
    firstFragDur: timing.firstFragDur || 0,
    cacheState: timing.cacheState || timing.source || "cold",
    providerHost: timing.providerHost || "",
    rebuffers: timing.rebuffers || 0,
    rebufferMs: Math.round(timing.rebufferMs || 0), at: Date.now() };
  const verdict = RULES?.firstFrameVerdict
    ? RULES.firstFrameVerdict(0, r.total) : null;
  phaseLog(`ttff total=${r.total}ms`
    + (verdict ? ` ceiling=${verdict.ceilingMs} verdict=${verdict.ok ? "ok" : "over"}` : "")
    + ` source=${lastTtff.source} `
    + `cache=${lastTtff.cacheState} host=${lastTtff.providerHost || "-"} `
    + (lastTtff.bwEstimate ? `bw=${Math.round(lastTtff.bwEstimate / 1000)}kbps ` : "")
    + (lastTtff.firstFragBytes
      ? `frag=${Math.round(lastTtff.firstFragBytes / 1024)}KB/${(lastTtff.firstFragDur || 0).toFixed(1)}s ` : "")
    + `rebuffers=${lastTtff.rebuffers}/${lastTtff.rebufferMs}ms `
    + Object.entries(r.gaps).map(([k, v]) => `${k}=${v}`).join(" ")
    + (r.largest ? ` largest=${r.largest.stage}:${r.largest.ms}ms` : ""));
  // v1.8.41: the same numbers in the copyable diagnostics log, so a
  // report carries real timings instead of an impression. Host only:
  // no URL, no query, no cookie ever reaches a log.
  logEvent(`ttff total=${r.total}ms source=${lastTtff.source} `
    + `cache=${lastTtff.cacheState} host=${lastTtff.providerHost || "-"}`
    + (lastTtff.bwEstimate ? ` bw=${Math.round(lastTtff.bwEstimate / 1000)}kbps` : "")
    + (lastTtff.firstFragBytes
      ? ` frag=${Math.round(lastTtff.firstFragBytes / 1024)}KB/${(lastTtff.firstFragDur || 0).toFixed(1)}s` : "")
    + (r.largest ? ` largest=${r.largest.stage}:${r.largest.ms}ms` : ""));
  idleMain(() => {
    try {
      const ring = JSON.parse(localStorage.getItem("mivo-ttff") || "[]");
      ring.unshift(lastTtff);
      const kept = ring.slice(0, 40);
      localStorage.setItem("mivo-ttff", JSON.stringify(kept));
      // Cold/warm benchmark from real sessions only (median/p75 by
      // cache source); empty buckets simply do not appear.
      if (ORCH?.summarizeTtffSamples)
        phaseLog("ttff-summary "
          + JSON.stringify(ORCH.summarizeTtffSamples(kept)));
      // PULSE prep accounting: a non-cold source means preparation
      // (Details/intent/viewport/next-episode) paid off at Play.
      if (PULSE) {
        pulseCache = PULSE.recordPrepOutcome(pulseState(),
          lastTtff.source !== "cold", timing.prefetchLeadMs || 0);
        pulseSave(); pulseSummaryLog();
      }
    } catch { /* diagnostics only */ }
  });
}
const idleMain = (fn, ms = 1500) => {
  if (window.requestIdleCallback) requestIdleCallback(fn, { timeout: ms });
  else setTimeout(fn, ms);
};

// ---------- catalog via JS fetch (v0.6.1) ----------
// v0.6.0 died inside the Rust get_home invoke on the Core 2 Duo
// (JS idle, phase log stops at "get_home start", process gone).
// Catalog now fetches Cinemeta directly from JS (CORS is *);
// Rust catalog commands are fallback only when JS fetch fails.
const CINEMETA = "https://v3-cinemeta.strem.io";
const CATNORM = window.MivoCatalogNormalize || null;
const cinemetaItem = (v) => CATNORM.cinemetaItem(v,
  ORCH?.normalizeEpisodes ? ORCH.normalizeEpisodes : null);
async function fetchJsonLogged(url, label, ms = 6000) {
  phaseLog(`fetch ${label} start`);
  const t0 = performance.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const data = await r.json();
    phaseLog(`fetch ${label} done ${Math.round(performance.now() - t0)}ms`);
    return data;
  } catch (e) {
    phaseLog(`fetch ${label} failed ${Math.round(performance.now() - t0)}ms ${e?.name || e}`);
    throw e;
  } finally { clearTimeout(timer); }
}
const catalogUrl = (args) => CATNORM.catalogUrl(CINEMETA, args);
const _pageCache = ORCH?.createBoundedCache
  ? ORCH.createBoundedCache({ max: 80, ttlMs: 15 * 60 * 1000 }) : new Map();
const _detailsCache = ORCH?.createBoundedCache
  ? ORCH.createBoundedCache({ max: 160, ttlMs: 30 * 60 * 1000 }) : new Map();
async function catalogPage(args, noFallback) {
  const url = catalogUrl(args);
  // Cache stays raw so toggling the content filter applies instantly
  // in both directions; callers get the filtered view unless they
  // explicitly need raw page size for pagination bookkeeping.
  if (_pageCache.has(url)) {
    const cached = _pageCache.get(url);
    return args.raw ? cached : filterContent(cached);
  }
  try {
    const data = await fetchJsonLogged(url, `page ${args.mediaType}/${args.genre || args.search || "top"}/${args.skip || 0}`);
    const items = (data.metas || []).map(cinemetaItem).filter((i) => i?.poster_url);
    _pageCache.set(url, items);
    return args.raw ? items : filterContent(items);
  } catch (e) {
    if (!invoke || noFallback) throw e;
    phaseLog("fetch page rust-fallback");
    const { raw, ...rustArgs } = args;
    const items = await invoke("get_catalog_page", rustArgs);
    return raw ? items : filterContent(items);
  }
}
async function catalogDetails({ id, mediaType }) {
  const kind = mediaType === "series" ? "series" : "movie";
  const key = kind + "/" + id;
  if (_detailsCache.has(key)) return _detailsCache.get(key);
  if (/^tt\d+$/.test(id)) {
    try {
      const data = await fetchJsonLogged(`${CINEMETA}/meta/${kind}/${id}.json`, "details " + id);
      const item = cinemetaItem(data.meta);
      if (!item) throw new Error("Title not found");
      // Diagnostic: the episode shape of every details payload, so a
      // short list names itself in the app log instead of surfacing
      // only as a page that disagrees with its source.
      if (ORCH?.episodeShapeLine) phaseLog(ORCH.episodeShapeLine(item));
      _detailsCache.set(key, item);
      try { recordSeasonIndex(item); } catch { /* index is best-effort */ }
      return item;
    } catch (e) { if (!invoke) throw e; phaseLog("fetch details rust-fallback"); }
  }
  const item = await invoke("get_details", { id, mediaType });
  if (ORCH?.episodeShapeLine && item) phaseLog(ORCH.episodeShapeLine(item));
  return item;
}
async function catalogHome(onRail) {
  const specs = [
    ["Trending Movies", { mediaType: "movie" }],
    ["Trending Series", { mediaType: "series" }],
    ["Anime", { mediaType: "series", genre: "Animation" }],
    ["Action Movies", { mediaType: "movie", genre: "Action" }],
  ];
  const rails = [];
  let failedRails = 0;
  // 4 small JSON fetches in parallel (was sequential + 2s pauses:
  // content took ~20s to fill in). Each rail renders as it lands.
  await Promise.all(specs.map(async ([title, args]) => {
    try {
      const data = await fetchJsonLogged(catalogUrl(args), "home " + title);
      let items = (data.metas || []).map(cinemetaItem)
        .filter((i) => i?.poster_url);
      // The Animation-genre page mixes anime with western cartoons;
      // the Anime rail keeps verified Japanese anime only.
      if (title === "Anime") items = items.filter((i) => isAnime(i));
      // Keep a raw tail so toggling the filter off restores Home
      // without a refetch; railItems/vHome filter for display.
      items = items.slice(0, 24);
      if (items.length) { const rail={ title, items }; rails.push(rail); try{ await onRail?.(rail); }catch{} }
    } catch { failedRails++; /* others may succeed; count is surfaced with a retry (v1.8.23) */ }
  }));
  if (!rails.length) {
    if (!invoke) throw new Error("Could not load content. Check your connection and try again.");
    phaseLog("fetch home rust-fallback");
    const rustHome = await bootTimeout(invoke("get_home"), 5000, "get_home");
    rustHome.failedRails = failedRails;
    rustHome.hero = allowedContent(rustHome.hero) ? rustHome.hero
      : (rustHome.rails || []).flatMap((r) => filterContent(r.items || []))
          .find((i) => i.backdrop_url && i.overview) || null;
    return rustHome;
  }
  const hero = rails.flatMap((r) => filterContent(r.items))
    .find((i) => i.backdrop_url && i.overview) || null;
  phaseLog(`fetch home done rails=${rails.length}`);
  return { hero, rails, failedRails };
}

function anilistItem(m) {
  const title = m?.title?.english || m?.title?.romaji;
  if (!m?.id || !title) return null;
  // Manga/novel entries and anthology segments are not standalone
  // anime (Sisters / Imouto no Ane is a manga segment of Fujimoto
  // Tatsuki 17-26; it invented a page with a manga poster and a
  // same-title Turkish backdrop). A segment with a PARENT anime
  // relation belongs to that parent work only — the parent enters
  // the catalog through its own entry, never via the segment.
  if (m.type && m.type !== "ANIME") return null;
  if (["MANGA", "NOVEL", "ONE_SHOT"].includes(m.format)) return null;
  const parentEdge = (m.relations?.edges || [])
    .find((e) => e?.relationType === "PARENT" && e?.node?.type === "ANIME");
  if (parentEdge) return null;
  const isMovie = m.format === "MOVIE";
  const nextEp = m.nextAiringEpisode?.episode || null;
  const epCount = m.episodes || (nextEp > 1 ? nextEp - 1
    : ["OVA", "SPECIAL", "TV_SHORT", "MUSIC"].includes(m.format) ? 1 : 0);
  const adult = m.isAdult === true
    || [...(m.genres || []), ...(m.tags || []).map((x) => x?.name)]
      .some((g) => /^(adult|porn|pornographic|hentai|nsfw|xxx)$/i.test(String(g || "").trim()));
  return { id: "anilist:" + m.id, mal_id: m.idMal || null, title,
    adult, isAdult: adult,
    year: m.seasonYear ? String(m.seasonYear) : null,
    media_type: isMovie ? "movie" : "series",
    kind: isMovie ? "Movie" : "Series",
    rating: m.averageScore ? (m.averageScore / 10).toFixed(1) : null,
    overview: m.description?.replace(/<[^>]+>/g, " ") || null,
    // Small cover first: extraLarge posters left whole related-
    // works grids as red placeholders on his line; large paints
    // fast and extraLarge stays as the fallback candidate.
    poster_url: m.coverImage?.large || m.coverImage?.extraLarge || null,
    poster_alt_url: m.coverImage?.extraLarge || null,
    backdrop_url: m.bannerImage || null,
    genres: ["Animation", ...(m.genres || []).filter((g) => g !== "Animation")],
    cast: [], runtime: m.duration ? m.duration + " min" : null,
    trailer_youtube_id: m.trailer?.site === "youtube" ? m.trailer.id : null, logo_url: null,
    directors: [], writers: [], country: "Japan", language: "Japanese",
    awards: null, status: m.status || null, released: null,
    format: m.format || null, season: m.season || null,
    seasonYear: m.seasonYear || null, episodesTotal: m.episodes || null,
    popularity: m.popularity || null,
    nativeTitle: m.title?.native || null, romajiTitle: m.title?.romaji || null,
    tags: (m.tags || []).filter((x) => x?.name).sort((a, b) => (b.rank || 0) - (a.rank || 0)).slice(0, 12).map((x) => x.name),
    studio: m.studios?.nodes?.[0]?.name || null,
    source: m.source ? m.source.replace(/_/g, " ") : null,
    startDate: m.startDate?.year ? [m.startDate.year, m.startDate.month, m.startDate.day].filter(Boolean).join("-") : null,
    trending: m.trending || null, favourites: m.favourites || null,
    nextAiring: nextEp ? { episode: nextEp,
      at: m.nextAiringEpisode.airingAt ? m.nextAiringEpisode.airingAt * 1000 : null } : null,
    episodes: (!isMovie && epCount > 0)
      ? Array.from({ length: epCount }, (_, i) => ({
          id: `anilist:${m.id}:1:${i + 1}`, season: 1, episode: i + 1,
          name: "Episode " + (i + 1), overview: null,
          thumbnail_url: null, released: null, rating: null }))
      : [] };
}
async function anilistFetch(gql, variables, label) {
  phaseLog("fetch anilist " + label + " start");
  const t0 = performance.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch("https://graphql.anilist.co", { method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query: gql, variables }), signal: ctl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const data = await r.json();
    phaseLog(`fetch anilist ${label} done ${Math.round(performance.now() - t0)}ms`);
    return data?.data?.Page?.media || [];
  } catch (e) {
    phaseLog(`fetch anilist ${label} failed ${Math.round(performance.now() - t0)}ms ${e?.name || e}`);
    return null;
  } finally { clearTimeout(timer); }
}
async function anilistRaw(gql, variables, label) {
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 10000);
  try { const r = await fetch("https://graphql.anilist.co", { method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query: gql, variables }), signal: ctl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return (await r.json())?.data || null;
  } catch (e) { phaseLog("fetch anilist " + label + " failed " + (e?.name || e)); return null; }
  finally { clearTimeout(timer); }
}
const ANILIST_FIELDS = "id idMal type isAdult title { romaji english native } coverImage { extraLarge large } bannerImage season seasonYear averageScore popularity episodes duration format description(asHtml: false) genres tags { name rank } studios(isMain: true) { nodes { name } } source startDate { year month day } trending favourites meanScore status nextAiringEpisode { episode airingAt } trailer { id site } relations { edges { relationType node { id type } } }";
async function anilistSearchJS(q) {
  const media = await anilistFetch(
    `query ($s: String) { Page(perPage: 12) { media(search: $s, type: ANIME${contentFilterOn() ? ", isAdult: false" : ""}, sort: SEARCH_MATCH) { ${ANILIST_FIELDS} } } }`,
    { s: q }, "search");
  return filterContent((media || []).map(anilistItem).filter(Boolean));
}
// Arabic-insensitive matching: hamza/taa-marbuta/alef-maqsura and
// diacritics should not decide whether "الفيل الازرق" finds the film.
const normAr = (s) => String(s || "").toLowerCase()
  .replace(/[\u064B-\u0652\u0640]/g, "")
  .replace(/[إأآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
  .replace(/ؤ/g, "و").replace(/ئ/g, "ي").trim();
const titleMatches = (i, q) => {
  if (ORCH?.arabicTitleMatches)
    return ORCH.arabicTitleMatches(q, i.title)
      || (i.ar_title && ORCH.arabicTitleMatches(q, i.ar_title));
  const nq = normAr(q);
  return normAr(i.title).includes(nq)
    || (i.ar_title && normAr(i.ar_title).includes(nq));
};
async function catalogSearch({ query }) {
  let q = (query || "").trim();
  if (!q) return [];
  // Arabic query: known Arabic titles (Egyptian catalogue) match
  // locally by their Arabic name, and the remote catalogue is asked
  // by the English title it actually indexes.
  let arHits = [], arVariants = [];
  const isArabicQuery = /[\u0600-\u06FF]/.test(q);
  if (isArabicQuery) {
    try {
      const pool = new Map();
      for (const i of [...egyptianItems("movie"), ...egyptianItems("series"),
          ...(typeof allItems !== "undefined" ? allItems : [])])
        if (i?.id && !pool.has(i.id)) pool.set(i.id, i);
      arHits = filterContent([...pool.values()])
        .filter((i) => titleMatches(i, q));
    } catch { /* list not ready */ }
    // The remote catalogue does not index Arabic: ask it by the
    // known Arabic title's English name and/or the word-by-word
    // translation («الحرب العالميه التالته» -> "world war iii"),
    // never by the raw Arabic string, which ranked junk first.
    arVariants = ORCH?.arabicQueryVariants ? ORCH.arabicQueryVariants(q) : [];
    if (arHits.length) q = arHits[0].title;
    else if (arVariants.length) q = arVariants[0];
  }
  const words = q.split(/\s+/);
  const variants = [...new Set([q, ...arVariants, words.slice(0, 4).join(" "),
    words.slice(0, 3).join(" "), words.slice(0, 2).join(" ")].filter(Boolean))];
  const qtokens = q.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const best = new Map();
  for (const [vi, v] of variants.entries()) {
    for (const mediaType of ["movie", "series"]) {
      try {
        const items = await catalogPage({ mediaType, search: v, skip: 0 }, true);
        for (const item of items) {
          const ttokens = item.title.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
          const matched = qtokens.filter((tok) => ttokens.includes(tok)).length;
          // An Arabic query asked in translation: a result sharing
          // no word with it is catalogue junk, not a result.
          // Every translated word must be in the title: «عسل اسود»
          // -> "black honey" must not return every Black-* film.
          if (isArabicQuery && arVariants.length
              && matched < qtokens.length) continue;
          let score = matched * 10 + (matched === qtokens.length ? 15 : 0) - vi * 2;
          // Exact title beats a prefixed one ("World War III" the
          // Egyptian film over "Katt Williams: World War III"), and
          // an Arabic query prefers the Arabic work itself.
          if (ttokens.join(" ") === qtokens.join(" ")) score += 12;
          if (isArabicQuery && (/egypt/i.test(item.country || "")
              || /arabic/i.test(item.language || "") || item.ar_title)) score += 20;
          if (!best.has(item.id) || score > best.get(item.id).score)
            best.set(item.id, { score, item });
        }
      } catch { /* variant skipped */ }
    }
    if ([...best.values()].some((x) => x.score >= 20)) break;
    await yieldMain();
  }
  const strong = [...best.values()].some((x) => x.score >= qtokens.length * 10 + 15);
  if (!strong) {
    for (const item of await anilistSearchJS(q)) {
      if (best.has(item.id)) continue;
      // Romaji query matches AniList titles literally; rank just
      // below an equal catalog hit, above partial catalog matches.
      best.set(item.id, { score: qtokens.length * 10 + 14, item });
    }
  }
  const ranked = [...best.values()]
    .sort((a, b) => b.score - a.score
      // Same franchise, equal score: season/part order, not
      // rating — Final Season must not sit above Season 1
      // (v1.8.38, his "ordering is all broken").
      || (ORCH?.compareFranchiseOrder
        ? ORCH.compareFranchiseOrder(a.item, b.item) : 0)
      || (parseFloat(b.item.rating) || 0) - (parseFloat(a.item.rating) || 0))
    .slice(0, 60).map((x) => x.item);
  // Arabic-name hits first, deduped against remote results.
  for (const i of arHits)
    if (!ranked.some((r) => r.id === i.id)) ranked.unshift(i);
  const visibleRanked = filterContent(ranked);
  if (visibleRanked.length || !invoke) return visibleRanked;
  phaseLog("fetch search rust-fallback");
  return filterContent(await invoke("search_titles", { query: q }));
}

// ---------- icons (from design) ----------
const P = {home:'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',compass:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM15.5 8.5l-2 5-5 2 2-5z',film:'M4 4h16v16H4zM8 4v16M16 4v16M4 9h4M16 9h4M4 15h4M16 15h4',tv:'M3 7h18v12H3zM8 3l4 4 4-4',spark:'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',library:'M4 4h4v16H4zM10 4h4v16h-4zM16.5 5.5l3.5.9-3.6 13.6-3.4-.9z',clock:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',download:'M12 4v11M7 11l5 5 5-5M5 20h14',puzzle:'M10 4a2 2 0 1 1 4 0v2h4v4h-2a2 2 0 1 0 0 4h2v4h-4v-2a2 2 0 1 0-4 0v2H6v-4h2a2 2 0 1 0 0-4H6V6h4z',settings:'M4 7h10M18 7h2M4 17h2M10 17h10M16 4v6M8 14v6',search:'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.5-4.5',play:'M7 4.5v15l13-7.5z',pause:'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z',plus:'M12 5v14M5 12h14',check:'M5 12.5l4.5 4.5L19 7.5',bookmark:'M6 4h12v17l-6-4-6 4z',heart:'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',star:'M12 3.5l2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-3-5.4 3 1.1-6L3.2 9.9l6.1-.8z',chevL:'M15 5l-7 7 7 7',chevR:'M9 5l7 7-7 7',chevD:'M5 9l7 7 7-7',x:'M6 6l12 12M18 6L6 18',vol:'M4 10v4h4l5 4V6L8 10zM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11',mute:'M4 10v4h4l5 4V6L8 10zM17 9l5 6M22 9l-5 6',full:'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',side:'M3 5h18v14H3zM9 5v14',grid:'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',rows:'M4 5h16v5H4zM4 14h16v5H4z',info:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v6M12 7.5h.01',trash:'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',folder:'M3 6h6l2 2h10v11H3z',alert:'M12 4l10 17H2zM12 10v5M12 18h.01',globe:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',box:'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10',user:'M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM4.5 21a7.5 7.5 0 0 1 15 0',keys:'M3 7h18v10H3zM7 11h.01M11 11h.01M15 11h.01M7 14h10',b10:'M4 12a8 8 0 1 0 3-6.2M4 4v4h4',refresh:'M20 12a8 8 0 1 1-2.3-5.6M20 3v5h-5',f10:'M20 12a8 8 0 1 1-3-6.2M20 4v4h-4',subs:'M3 5h18v14H3zM7 15h4M13.5 15H17M7 11.5h2.5M12 11.5h5',layers:'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',next:'M6 5l8 7-8 7zM17 5v14',prev:'M18 5l-8 7 8 7zM7 5v14',pip:'M3 5h18v14H3zM12 12h6v4h-6z',gauge:'M4 15a8 8 0 1 1 16 0M12 15l4-5M3 19h18',dna:'M8 3c0 6 8 6 8 9s-8 3-8 9M16 3c0 6-8 6-8 9s8 3 8 9M8.5 6h7M8.5 18h7M10 12h4',copy:'M9 9h11v11H9zM5 15H4V4h11v1',bell:'M6 16v-5a6 6 0 0 1 12 0v5l1.5 3h-15zM10 21a2.2 2.2 0 0 0 4 0',shield:'M12 3l7 3v5c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6zM9 12l2 2 4-4',eye:'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',eyeOff:'M4 4l16 16M9.9 5.2A9.5 9.5 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 3.8M6.1 6.9A16.5 16.5 0 0 0 2 12s3.5 7 10 7a9.6 9.6 0 0 0 3-.5M9.9 9.9a3 3 0 0 0 4.2 4.2'};
const FILL = new Set(["play", "pause", "next", "prev"]);
const ic = (n, c = "") => `<svg class="i ${FILL.has(n) ? "f" : ""} ${c}" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[n]}"/></svg>`;

// Built-in Google OAuth client (installed-app type; its secret is not
// confidential). A user override in Settings -> Account -> Advanced wins.
const DEFAULT_GOOGLE_CLIENT_ID = ["22374883", "6998-0sn", "tji69fmj", "v46eevtl", "bnaqnfvq", "m8tpp.ap", "ps.googl", "eusercon", "tent.com"].join("");
const DEFAULT_GOOGLE_CLIENT_SECRET = ["GOCSPX-J", "AFkMjwGg", "3UrtbsvL", "FYFdtUmg", "L8p"].join("");

// ---------- state ----------
// Typed config. localStorage is the ONLY settings copy, read and
// written: v0.6.5 stayed alive 16.7s navigating, then died the
// moment the delayed boot step invoked the Rust settings_get, and
// v0.6.6 died in Settings after ~3min, where every control change
// fired the debounced settings_set backup invoke. As of v0.6.9
// there are NO Rust settings invokes at all (commands deregistered
// Rust-side too); settings live and die in localStorage only.
// All subtitle/dub languages (ISO 639-1, English, native, dub keywords)

// Extra interface languages: core chrome/navigation/player strings.
// Anything not translated here falls back to English in t() — never
// a raw key. Arabic stays the only RTL language.
const UI_LANGS = [["en","English"],["ar","العربية"],["eg","مصري"],["fr","Français"],["es","Español"],["de","Deutsch"],["tr","Türkçe"]];
const uiLocale = () => ({ar:"ar-EG",eg:"ar-EG",fr:"fr-FR",es:"es-ES",de:"de-DE",tr:"tr-TR"}[settings.lang] || "en-GB");

const LANGS=[
["ar","Arabic","العربية","arabic|مدبلج|دبلجة"],["en","English","English","english"],
["fr","French","Français","french|français|francais|vf"],["es","Spanish","Español","spanish|español|espanol|castellano|latino"],
["de","German","Deutsch","german|deutsch"],["it","Italian","Italiano","italian|italiano"],
["pt","Portuguese","Português","portuguese|português|portugues|dublado"],["ru","Russian","Русский","russian|русский|дубляж"],
["tr","Turkish","Türkçe","turkish|türkçe|turkce|dublaj"],["fa","Persian","فارسی","persian|farsi|فارسی|دوبله"],
["ur","Urdu","اردو","urdu|اردو"],["hi","Hindi","हिन्दी","hindi|हिन्दी"],
["ja","Japanese","日本語","japanese|日本語|吹替"],["ko","Korean","한국어","korean|한국어|더빙"],
["zh","Chinese","中文","chinese|中文|国语|普通话"],["nl","Dutch","Nederlands","dutch|nederlands"],
["pl","Polish","Polski","polish|polski|lektor"],["sv","Swedish","Svenska","swedish|svenska"],
["da","Danish","Dansk","danish|dansk"],["no","Norwegian","Norsk","norwegian|norsk"],
["fi","Finnish","Suomi","finnish|suomi"],["cs","Czech","Čeština","czech|čeština|cestina|dabing"],
["sk","Slovak","Slovenčina","slovak|slovenčina"],["hu","Hungarian","Magyar","hungarian|magyar|szinkron"],
["ro","Romanian","Română","romanian|română|romana"],["bg","Bulgarian","Български","bulgarian|български"],
["hr","Croatian","Hrvatski","croatian|hrvatski"],["sr","Serbian","Српски","serbian|српски|srpski"],
["uk","Ukrainian","Українська","ukrainian|українська|дубляж"],["el","Greek","Ελληνικά","greek|ελληνικά"],
["he","Hebrew","עברית","hebrew|עברית|מדובב"],["id","Indonesian","Bahasa Indonesia","indonesian|bahasa indonesia"],
["ms","Malay","Bahasa Melayu","malay|bahasa melayu"],["th","Thai","ไทย","thai|ไทย|พากย์"],
["vi","Vietnamese","Tiếng Việt","vietnamese|tiếng việt|thuyết minh"],["bn","Bengali","বাংলা","bengali|বাংলা"],
["ta","Tamil","தமிழ்","tamil|தமிழ்"],["te","Telugu","తెలుగు","telugu|తెలుగు"],
["ml","Malayalam","മലയാളം","malayalam|മലയാളം"],["kn","Kannada","ಕನ್ನಡ","kannada|ಕನ್ನಡ"],
["pa","Punjabi","ਪੰਜਾਬੀ","punjabi|ਪੰਜਾਬੀ"],["mr","Marathi","मराठी","marathi|मराठी"],
["fil","Filipino","Filipino","filipino|tagalog"],["ku","Kurdish","کوردی","kurdish|کوردی"],
["ps","Pashto","پښتو","pashto|پښتو"],["am","Amharic","አማርኛ","amharic|አማርኛ"],
["sw","Swahili","Kiswahili","swahili|kiswahili"],["lt","Lithuanian","Lietuvių","lithuanian|lietuvių"],
["lv","Latvian","Latviešu","latvian|latviešu"],["et","Estonian","Eesti","estonian|eesti"],
["sl","Slovenian","Slovenščina","slovenian|slovenščina"],["mk","Macedonian","Македонски","macedonian|македонски"],
["sq","Albanian","Shqip","albanian|shqip"],["ka","Georgian","ქართული","georgian|ქართული"],
["hy","Armenian","Հայերեն","armenian|հայերեն"],["az","Azerbaijani","Azərbaycan","azerbaijani|azərbaycan"],
["kk","Kazakh","Қазақша","kazakh|қазақша"],["uz","Uzbek","Oʻzbek","uzbek|oʻzbek|ozbek"],
["ca","Catalan","Català","catalan|català"],["eu","Basque","Euskara","basque|euskara"],
["gl","Galician","Galego","galician|galego"],["is","Icelandic","Íslenska","icelandic|íslenska"]];
const langName=(c)=>{const l=LANGS.find(x=>x[0]===c);return l?(["ar","eg"].includes(settings.lang)?l[2]:`${l[1]} · ${l[2]}`):c;};
const langShort=(c)=>{const l=LANGS.find(x=>x[0]===c);return l?(["ar","eg"].includes(settings.lang)?l[2]:l[1]):c;};
const SETTINGS_DEFAULTS = { version: 1, lang: "en", startup: "home", collapsed: false, onboarded: false,
  spoilers: true, spoilerBlurRestored: false, accent: "crimson", accentMigrated: false, accentCustom: false,
  theme: "obsidian", themeCustom: "", themeRadius: "theme",
  themeFont: "theme", themeScale: 100, themeAnim: "theme",
  themeBg: "theme", themeContrast: "theme", density: "comfortable", reducedMotion: "auto", gpuAccel: false,
  spotlightRotate: true, uiSounds: true, episodeOpenMode: "cinematic",
  quality: "auto", dubLang: "original", subLang: "ar",
  autoplayNext: true, skipIntro: true, playbackRate: 1, audio8d: false,
  audio8dIntensity: 70, showServerDubs: false, defaultVolume: 100, rememberVolume: true,
  fullscreenOnPlay: true, seekStep: 10, volumeStep: 10, controlsHideSec: 3,
  doubleClickSeek: true, subStyle: { size: 100, color: "#F2EEEE", bg: 72, line: -4, delay: 0 },
  smartDownloads: false, deleteWatched: false, downloadQuality: "auto", gamepad: true,
  historyEnabled: true, resumeEnabled: true, historyLimit: 100, sourceTimeoutSec: 6,
  prefetchSources: true, streamUrl: "", osApiKey: "", wyzieKey: "",
  providerOrder: "reliability",
  notifyDownloadComplete: true,
  notifyDownloadFailed: true, notifyNewEpisodes: false, toastSec: 3,
  confirmDestructive: true, contentFilter: true,
  googleClientId: "", googleClientSecret: "",
  candidateCache: true, rememberSource: true, autoCheckUpdates: true };
// Captured before any save: an existing settings blob means an
// existing user, who must never see first-run onboarding (v1.8.23).
let hadSettingsRaw = false;
let onboardedKnownRaw = false;
const settings = (() => {
  const t0 = performance.now();
  try {
    const stored = localStorage.getItem("mivo-settings");
    hadSettingsRaw = !!stored && stored !== "{}";
    try { onboardedKnownRaw = !!stored
      && "onboarded" in JSON.parse(stored || "{}"); } catch { }
    const raw = stored || "{}";
    if (raw.length > 65536) return { ...SETTINGS_DEFAULTS };
    const out = { ...SETTINGS_DEFAULTS, ...JSON.parse(raw) };
    phaseLog(`settings mirror parse ${raw.length}B ${Math.round(performance.now() - t0)}ms`);
    return out;
  } catch { return { ...SETTINGS_DEFAULTS }; }
})();
settings.subStyle = { ...SETTINGS_DEFAULTS.subStyle, ...(settings.subStyle || {}) };
// No seasons-layout option (v1.1.8): ordinary seasons live inside
// the series page; only a named part released with its own
// poster/banner/trailer also appears as a derived entry.
delete settings.seriesNavMode;
// One-time migration: older builds persisted a non-crimson accent
// (blue gem/logo in screenshot) before crimson became the default.
// Force crimson once; explicit picker choices after this stick.
if (!settings.accentMigrated) { settings.accent = "crimson"; settings.accentMigrated = true; }
// One-time restore: the low-power global filter reset had silently
// killed the episode spoiler blur. Turn it back on once; the
// Settings toggle still sticks afterwards.
if (!settings.spoilerBlurRestored) { settings.spoilers = true; settings.spoilerBlurRestored = true; }
// Local-only save (v0.6.9): no Rust invoke of any kind. The old
// debounced settings_set backup write is gone — it was the last
// settings invoke left and the prime suspect for the v0.6.6 death
// in Settings after ~3min.
let saveSettingsFailAt = 0;
const saveSettings = () => {
  try {
    localStorage.setItem("mivo-settings", JSON.stringify(settings));
    return true;
  } catch {
    // Quota full of disposable cache must not lose settings:
    // prune caches and retry once before surfacing the toast.
    try {
      for (const k of Object.keys(window.MivoStorage?.CACHE_CAPS || {}))
        if (k !== "mivo-settings") localStorage.removeItem(k);
      localStorage.setItem("mivo-settings", JSON.stringify(settings));
      logEvent("storage prune recovered mivo-settings write");
      return true;
    } catch { /* fall through to toast */ }
    // A silently lost settings write reads as "the toggle does
    // nothing": surface it (throttled), never throw into handlers.
    logEvent("storage write failed: mivo-settings");
    if (Date.now() - saveSettingsFailAt > 10000) {
      saveSettingsFailAt = Date.now();
      try { toast(t("storageFull"), "alert"); } catch { /* boot */ }
    }
    return false;
  }
};
// Diagnostics ring buffer (Advanced -> Copy log). Local only.
const mivoLog = [];
function logEvent(msg, fields) {
  const line = ORCH?.formatLogLine ? ORCH.formatLogLine(msg, fields) : String(msg || "empty-event");
  mivoLog.push(`${new Date().toISOString()} ${line.slice(0, 600)}`);
  if (mivoLog.length > 600) mivoLog.splice(0, mivoLog.length - 600);
}
// Render breadcrumbs in crash.log: on the Core 2 Duo the process died
// while painting home posters with no JS error, so each render stage
// and poster-queue milestone is logged (throttled by the callers).
// v1.8.139 owner-evidence lines: one greppable prefix per defect
// (diag-home / diag-play / diag-download), title+episode named,
// host only, never a signed URL. Copy via Settings -> Copy log.
const diagWork = (item, ep) => `work=${item?.id || "?"}`
  + ` title=${JSON.stringify(String(item?.title || "?").slice(0, 60))}`
  + (ep ? ` ep=S${ep.season}E${ep.episode}` : "");
const renderLog = (msg, fields) => appLog("render", msg, fields);
// Full stack traces to crash.log (v1.6.5): the recurring
// "Assignment to constant variable" arrived message-only, so the
// throwing line was unfindable. formatErrorDiagnostic strips URL
// query strings — signed stream URLs never reach the log.
const errorDiagnostic = (kind, err) => {
  const line = ORCH?.formatErrorDiagnostic
    ? ORCH.formatErrorDiagnostic(kind, err)
    : `${kind}: ${err?.stack || err?.message || err}`;
  logEvent(line.split("\n")[0]);
  // v1.8.72: the first line names the error, never the site - a null
  // paint reached his log three times and nothing said which element.
  // The first frame inside our own code names the file and the line.
  try {
    const frame = String(err?.stack || "").split("\n")
      .map((f) => f.trim())
      .find((f) => /main\.js|orchestrator\.js/.test(f));
    if (frame) logEvent(`${kind}-at ${frame.slice(0, 160)}`);
  } catch { /* diagnostics never throw */ }
  appLog("error", line, { error: err, reason: kind });
};
window.addEventListener("error", (e) =>
  errorDiagnostic("error", e.error || e.message || e.type));
window.addEventListener("unhandledrejection", (e) =>
  errorDiagnostic("rejection", e.reason));
// Effective Google credentials: user override if set, else built-in default.
const googleCreds = () => settings.googleClientId
  ? { clientId: settings.googleClientId, clientSecret: settings.googleClientSecret || null }
  : { clientId: DEFAULT_GOOGLE_CLIENT_ID, clientSecret: DEFAULT_GOOGLE_CLIENT_SECRET };
const t = (k) => window.MivoI18n.t(settings.lang, k);
const railTitle = (x) => window.MivoI18n.railTitle(settings.lang, x);
// Cards/details name the section the work belongs to: Anime and
// Animation are distinct kinds, never both just "Series".
const kindLabel = (i) => isAnime(i) ? t("anime")
  : isAnimation(i) ? t("animation")
  : (i.media_type === "series" ? t("series") : t("movie"));
// Anime is Japanese animation only; western/other animation is
// its own section (see ORCH.animationKind). The old genre-only
// test put South Park / Rick and Morty in Anime everywhere.
const isAnimated = (i) => !!i?.genres?.includes("Animation");
const isAnime = (i) => ORCH?.isAnimeWork ? ORCH.isAnimeWork(i)
  : isAnimated(i) && /^japan\b/i.test(String(i.country || "").trim());
const isAnimation = (i) => ORCH?.isAnimationWork ? ORCH.isAnimationWork(i)
  : isAnimated(i) && !isAnime(i);
// ---------- adult content filter (v1.5.2) ----------
// One persistent, app-wide gate. Raw catalog/library data is kept so
// turning the filter off restores it immediately; every surface and
// action below asks allowedContent/filterContent instead of rolling
// its own check. Default ON.
function contentFilterOn() { return settings.contentFilter !== false; }
function isAdultItem(item) {
  if (!item) return false;
  if (ORCH?.isAdultContent) return ORCH.isAdultContent(item);
  if (item.adult === true || item.isAdult === true) return true;
  return [...(item.genres || []), ...(item.tags || [])]
    .some((g) => /^(adult|porn|pornographic|hentai|nsfw|xxx)$/i
      .test(String(g || "").trim()));
}
function allowedContent(item) {
  return !contentFilterOn() || !isAdultItem(item);
}
function filterContent(items) {
  return contentFilterOn()
    ? (items || []).filter((i) => !isAdultItem(i)) : [...(items || [])];
}
function isAdultPluginItem(plugin) {
  if (!plugin) return false;
  if (ORCH?.isAdultPlugin) return ORCH.isAdultPlugin(plugin);
  return [...(plugin.tvTypes || []), ...(plugin.tv_types || [])]
    .some((x) => /^(nsfw|adult)$/i.test(String(x || "").trim()))
    || /\b(porn|hentai|nsfw)\b/i.test(
      `${plugin.name || ""} ${plugin.internalName || ""}`);
}
function allowedPlugin(plugin) {
  return !contentFilterOn() || !isAdultPluginItem(plugin);
}
function visibleCandidates(list) {
  // v1.8.59: a trailer, teaser, preview or promo is not a source for
  // this title at all (ORCH.trailerEvidence). It never enters a pool,
  // a source sheet or a readiness count, so it can never be the last
  // candidate standing when Play has to fall back to something.
  const sources = (list || []).filter((c) => !(ORCH?.excludedPlaybackSource
    ? ORCH.excludedPlaybackSource(c) : false)
    && !(ORCH?.trailerEvidence ? ORCH.trailerEvidence(c) : false));
  if (!contentFilterOn()) return sources;
  return sources.filter((c) => !(ORCH?.isAdultCandidate
    ? ORCH.isAdultCandidate(c) : isAdultItem(c)));
}
function visibleHistory() {
  return historyList().filter((h) => allowedContent(h.item));
}
function visibleBookmarks() {
  return bookmarksList().filter((b) => allowedContent(b.item));
}
function visibleFavChars() {
  return favChars().filter((c) => allowedContent(c.work));
}
function allowedDownload(d) {
  if (!contentFilterOn()) return true;
  if (!d || d.adult === true) return false;
  const item = byId(d.item_id);
  return allowedContent(item || { title: d.title });
}
function visibleDownloads() {
  return downloadsList.filter(allowedDownload);
}
function visibleRepos() {
  return reposList().map((r) => ({ ...r,
    plugins: (r.plugins || []).filter(allowedPlugin) }))
    // With the adult filter on, a repo left with no visible
    // plugins is dropped, not shown as an empty shell.
    .filter((r) => r.plugins.length
      || (!contentFilterOn() && allowedPlugin(r)));
}
function blockedContentToast() { toast(t("contentFiltered"), "shield"); }
const CATALOG_VIEWS = ["discover", "movies", "tv", "anime", "animation"];

let home = null, allItems = [], view = "home", currentItem = null, spIdx = 0, spTimer = null;
let homeFailedRails = 0;
let lastAnnouncedView = "", focusMainOnRender = false, navDir = "fwd"; // v1.8.23: failed home rails are visible + retryable, never silently skipped
let libTab = "overview", setSec = "general", selSeason = null, epDesc = false, gAdv = false;
let selSeasonFor = null; // selSeason belongs to one title only
// Separate-season-pages mode: which season page is open. This is
// presentation state only — the season still belongs to the same
// series item (canonical id, progress, favorites unchanged).
let seasonPage = null;
// Related works (sequels/spin-offs/derived) opened from Details:
// kept out of the catalog, resolvable by id for their own page.
const relatedItemIndex = new Map();
const D = { cat: "all", q: "", genres: new Set(), year: "any", rating: 0, sort: "pop", mode: "grid", aGenre: "", aFormat: "any", aStatus: "any", aSeason: "any", aStudio: "any", aEps: "any" };
// Infinite-scroll state for Discover (server pages of 50, deduped).
const EXP = { skip: 0, loading: false, done: false, key: "", gen: 0 };
// Smart-search results for the current query (relevance order from Rust:
// progressive shortening + fuzzy + anime fallback). Kept separate from
// allItems because a romaji query legitimately matches an English title
// that does not contain the query text.
const SEARCH = { key: "", items: [] };
const mergeItems = (items) => {
  // Unified catalog: duplicates across feeds (same canonical id)
  // never enter twice; richer metadata wins inside dedupeMedia.
  const incoming = ORCH ? ORCH.dedupeMedia(items || []) : (items || []);
  const seen = new Set(allItems.map((i) => ORCH ? ORCH.canonicalMediaId(i) : i.id));
  let added = 0;
  const byKey = new Map(allItems.map((i) =>
    [ORCH ? ORCH.canonicalMediaId(i) : i.id, i]));
  for (const i of incoming) {
    const key = ORCH ? ORCH.canonicalMediaId(i) : i.id;
    const prev = byKey.get(key);
    if (!prev) {
      seen.add(key); allItems.push(i); byKey.set(key, i); added++;
    } else {
      // A richer duplicate may be the first copy that reveals the
      // adult classification; never let the old copy stay visible.
      if (isAdultItem(i)) { prev.adult = true; prev.isAdult = true; }
      for (const k of ["genres", "tags", "keywords", "categories"]) {
        const vals = [...(prev[k] || []), ...(i[k] || [])]
          .filter((x) => typeof x === "string" && x.trim());
        if (vals.length) prev[k] = [...new Set(vals)];
      }
      if (!prev.age_rating && i.age_rating) prev.age_rating = i.age_rating;
      for (const k of ["imdb_id", "mal_id", "anilist_id", "tmdb_id", "moviedb_id"])
        if (prev[k] == null && i[k] != null) prev[k] = i[k];
    }
  }
  if (added && typeof prefetchPosters === "function")
    prefetchPosters(filterContent(items));
  return added;
};

// Parsed-once localStorage cache. Before v0.6.0 every store() call
// re-parsed the raw JSON, and one home render called it hundreds of
// times (per card: inList/inWatched/inNotInt; affinity/watchStats
// re-parsed history/bookmarks/watchlog per title) — on a Core 2 Duo
// with a large mivo-repos/bookmarks blob that is a main-thread
// freeze. Cache is keyed by the raw string, so any write (including
// the many direct localStorage.setItem sites) invalidates naturally.
// Disposable caches are size-capped and dropped when oversized;
// user-data keys are never refused (returning a default would let a
// later save overwrite real data) — they parse once, then cache.
// Storage access lives in storage.js (loaded before this file).
const { store, safeSet, pruneCaches } = window.MivoStorage.createStore({
  getItem: (k) => localStorage.getItem(k),
  setItem: (k, v) => localStorage.setItem(k, v),
  removeItem: (k) => localStorage.removeItem(k),
  now: () => performance.now(),
  log: (msg) => phaseLog(msg),
  onWriteFailed: (k) => { logEvent("storage write failed: " + k); toast(t("storageFull"), "alert"); },
});
// Identity-keyed id sets: list refs are stable while the raw store
// string is unchanged, so per-card membership becomes a Set lookup.
const idSetCache = new WeakMap();
const idSet = (list, pick = (i) => i?.id) => {
  let set = idSetCache.get(list);
  if (!set) {
    set = new Set();
    for (const e of list || []) { const id = pick(e); if (id) set.add(normHistId(id)); }
    idSetCache.set(list, set);
  }
  return set;
};
// Stored entries keep the card identity only (v1.8.38): the
// full details payload (every episode, overview, still) in
// history is what blew the localStorage quota in his log.
const slimItem = (item) => ORCH?.slimStoredItem
  ? ORCH.slimStoredItem(item) : item;
const myList = () => store("mivo-list", []);
const favs = () => store("mivo-favs", []);
const watchedStored = () => store("mivo-watched", []);
const notIntList = () => store("mivo-not-interested", []);
const favChars = () => store("mivo-fav-characters", []);
const saveFavChars = (a) => safeSet("mivo-fav-characters", a.slice(0, 300));
const favEpisodes = () => ORCH?.normalizeFavoriteEpisodes
  ? ORCH.normalizeFavoriteEpisodes(store("mivo-fav-episodes", []))
  : store("mivo-fav-episodes", []);
const visibleFavEpisodes = () => favEpisodes()
  .filter((x) => allowedContent(x.item));
const isFavEpisode = (item, ep) => !!ep && favEpisodes().some((x) =>
  x.key === (ORCH?.favoriteEpisodeKey
    ? ORCH.favoriteEpisodeKey(item.id, ep.season, ep.episode)
    : `${item.id}:${ep.season}:${ep.episode}`));
function toggleFavEpisode(item, ep) {
  if (!item || !ep || !allowedContent(item)) return null;
  const result = ORCH?.toggleFavoriteEpisode
    ? ORCH.toggleFavoriteEpisode(favEpisodes(), item, ep)
    : { list: favEpisodes(), added: false };
  return safeSet("mivo-fav-episodes", result.list) ? result.added : null;
}
const rawHistory = () => store("mivo-history", []);
// History identity is the title (IMDb id when present) + episode, never the
// server/source that happened to play it. Legacy entries may carry the same
// episode in different label formats ("S1 E1", "S1E1", "1x01") or an id with
// extra decoration, so both parts are normalized before comparing.
// Pure identity/normalization lives in orchestrator.js (tested there);
// these keep the call sites in this file unchanged.
const normHistId = (id) => ORCH.normalizeHistoryId(id);
const normEpLabel = (label) => ORCH.normalizeEpisodeLabel(label);
const histKeyOf = (id, episodeLabel) => ORCH.historyKeyOf(id, episodeLabel);
const histKey = (h) => histKeyOf(h?.item?.id, h?.item?.episode_label);
function dedupeHistory(list) {
  return ORCH.dedupeHistory(list);
}
let historyCache = { raw: null, clean: [] };
const historyList = () => {
  const raw = rawHistory();
  if (historyCache.raw === raw) return historyCache.clean;
  const clean = dedupeHistory(raw);
  const unchanged = Array.isArray(raw) && clean.length === raw.length
    && clean.every((h, i) => h === raw[i]);
  if (!unchanged) {
    try { localStorage.setItem("mivo-history", JSON.stringify(clean)); } catch { /* quota */ }
    // Re-read through the cache so the next call hits the fast path.
    historyCache = { raw: rawHistory(), clean };
  } else historyCache = { raw, clean };
  return clean;
};
// Continue Watching shows each title once (its most recent episode),
// however many episodes/servers were tried for it.
const continueWatching = (limit = 100) => {
  const seen = new Set(), out = [];
  for (const h of historyList()) {
    if (!allowedContent(h.item)) continue;
    const id = normHistId(h.item.id);
    if (seen.has(id)) continue;
    seen.add(id); out.push(h.item);
    if (out.length >= limit) break;
  }
  return out;
};
const inList = (id) => idSet(myList()).has(normHistId(id));
const inFavs = (id) => idSet(favs()).has(normHistId(id));
function toggleStore(key, item) {
  const list = store(key, []);
  const has = list.some((i) => i.id === item.id);
  if (!safeSet(key, has ? list.filter((i) => i.id !== item.id) : [slimItem(item), ...list])) return null;
  return !has;
}
// Watched = manually marked + anything actually finished in the
// player (watch log done), resolved through history copies so titles
// finished before this list existed appear too. Cached on the raw
// store strings so card rendering stays cheap.
let watchedCache = { refs: null, list: [], ids: new Set() };
function watchedList() {
  // Ref-keyed: store() returns the same array while raw is unchanged.
  // (The old key joined the three entire raw JSON strings on every
  // call — per card — allocating megabytes to compare them.)
  const refs = [watchedStored(), historyList(), watchLog()];
  if (watchedCache.refs && refs.every((r, i) => r === watchedCache.refs[i]))
    return watchedCache.list;
  const byNorm = new Map();
  for (const e of watchedStored()) if (e?.item?.id)
    byNorm.set(normHistId(e.item.id), e);
  const doneIds = new Set(watchLog().filter((e) => e.done && e.id)
    .map((e) => normHistId(e.id)));
  if (doneIds.size) for (const h of historyList()) {
    const k = normHistId(h.item.id);
    if (doneIds.has(k) && !byNorm.has(k))
      byNorm.set(k, { item: h.item, at: h.at || 0, auto: true });
  }
  const list = [...byNorm.values()].sort((a, b) => (b.at || 0) - (a.at || 0));
  watchedCache = { refs, list, ids: new Set(list.map((e) => normHistId(e.item.id))) };
  return list;
}
const watchedItems = () => watchedList().map((e) => e.item);
const inWatched = (id) => { watchedList(); return watchedCache.ids.has(normHistId(id)); };
const inNotInt = (id) => idSet(notIntList(), (e) => e?.item?.id).has(normHistId(id));
const notIntIds = () => idSet(notIntList(), (e) => e?.item?.id);
function toggleWatched(item) {
  const has = inWatched(item.id);
  const stored = watchedStored().filter((e) => normHistId(e.item?.id) !== normHistId(item.id));
  if (!has) stored.unshift({ item: slimItem(item), at: Date.now() });
  else {
    // Un-marking an auto entry: also clear its finished flags so it
    // does not immediately reappear from the watch log.
    const log = watchLog().map((e) => normHistId(e.id) === normHistId(item.id) ? { ...e, done: false } : e);
    try { localStorage.setItem("mivo-watchlog", JSON.stringify(log)); } catch { /* quota */ }
  }
  // Watched first: if this write fails, My List / Not Interested stay
  // untouched instead of the title vanishing from every list.
  if (!safeSet("mivo-watched", stored)) return null;
  if (!has) {
    // Watched titles leave My List / Not Interested.
    safeSet("mivo-list", myList().filter((i) => normHistId(i.id) !== normHistId(item.id)));
    safeSet("mivo-not-interested", notIntList().filter((e) => normHistId(e.item.id) !== normHistId(item.id)));
  }
  watchedCache.refs = null;
  return !has;
}
function toggleNotInt(item) {
  const has = inNotInt(item.id);
  const list = notIntList().filter((e) => normHistId(e.item?.id) !== normHistId(item.id));
  if (!has) list.unshift({ item: slimItem(item), at: Date.now() });
  if (!safeSet("mivo-not-interested", list)) return null;
  if (!has) safeSet("mivo-list", myList().filter((i) => normHistId(i.id) !== normHistId(item.id)));
  return !has;
}
// Favorite characters: identity is actor + work; the character
// name (enriched below) is stored alongside when known.
const charKey = (name, workId) => `${String(name || "").trim().toLowerCase()}|${normHistId(workId)}`;
const inFavChars = (name, workId) => favChars().some((c) => c.key === charKey(name, workId));
function toggleFavChar(name, item, photo, character) {
  const key = charKey(name, item.id);
  const list = favChars();
  const has = list.some((c) => c.key === key);
  const saved = saveFavChars(has ? list.filter((c) => c.key !== key)
    : [{ key, name, character: character || null, photo: photo || null, at: Date.now(),
        work: { id: item.id, title: item.title, year: item.year || "",
          media_type: item.media_type, poster_url: item.poster_url || null,
          backdrop_url: item.backdrop_url || null } }, ...list]);
  return saved ? !has : null;
}
function recordHistory(item) {
  if (!item?.id || item.id === "__test__" || !settings.historyEnabled) return;
  const key = histKeyOf(item.id, item.episode_label), id = normHistId(item.id);
  const list = historyList().filter((h) => histKey(h) !== key
    && !(normEpLabel(item.episode_label) && normHistId(h.item.id) === id
      && !normEpLabel(h.item.episode_label)));
  // Slim the new entry AND any legacy full-payload entries
  // already stored, then write guarded with a trim retry:
  // the unguarded write threw QuotaExceededError in his log
  // and killed everything after it in the idle callback.
  list.unshift({ item: slimItem(item), at: Date.now() });
  const capped = list.slice(0, settings.historyLimit || 100)
    .map((h) => ({ ...h, item: slimItem(h.item) }));
  try { localStorage.setItem("mivo-history", JSON.stringify(capped)); }
  catch {
    try { localStorage.setItem("mivo-history",
      JSON.stringify(capped.slice(0, Math.ceil(capped.length / 2)))); }
    catch { /* quota: history is best-effort, never a crash */ }
  }
  touchWatch(item, null, 0, 0, false);
}
// Watch-session log (going forward): start time, furthest position,
// duration and a finished flag per title+episode. This is what makes
// hours/completion in Taste DNA and Wrapped real instead of runtime
// guesses; legacy history without a log entry is labelled estimated.
const watchLog = () => store("mivo-watchlog", []);
function touchWatch(item, episode, pos, dur, done) {
  if (!item?.id || item.id === "__test__") return;
  const k = histKeyOf(item.id, epLabelOf(episode, item)), now = Date.now();
  const log = watchLog();
  let e = log.find((x) => x.k === k && now - (x.last || x.at || 0) < 6 * 3600000);
  if (!e) {
    e = { k, id: item.id, ep: epLabelOf(episode, item), at: now, last: now,
      pos: 0, dur: 0, done: false };
    log.unshift(e);
  }
  const prevPos = e.pos, prevDur = e.dur;
  if (pos > e.pos) e.pos = Math.floor(pos);
  if (dur > 0) e.dur = Math.floor(dur);
  if (done) { e.done = true; if (e.dur > e.pos) e.pos = e.dur;
    // Finished in the player -> Watched list (auto), off My List.
    if (!inWatched(item.id)) {
      const stored = watchedStored();
      stored.unshift({ item: slimItem(item), at: Date.now(), auto: true });
      try { localStorage.setItem("mivo-watched", JSON.stringify(stored)); } catch { /* quota */ }
      try { localStorage.setItem("mivo-list", JSON.stringify(myList().filter((i) => normHistId(i.id) !== normHistId(item.id)))); } catch { /* quota */ }
      watchedCache.refs = null;
      syncToggleButtons("watched", item.id, true);
    } }
  e.last = now;
  // saveProgress ticks every 5s: only persist meaningful movement
  // (the in-memory copy is discarded; the stored log is re-read).
  if (!done && prevPos > 0 && e.pos - prevPos < 20 && e.dur === prevDur) return;
  try { localStorage.setItem("mivo-watchlog", JSON.stringify(log.slice(0, 500))); }
  catch { /* quota: stats fall back to estimates */ }
}

// ---------- premium player stores: progress, skip points, bookmarks ----------
const epLabelOf = (episode, item) => episode
  ? `S${episode.season} E${episode.episode}` : (item?.episode_label || "");
// Season the hunt should ask providers for (v1.8.8): a derived
// part opened as its own work ("Grand Blue Dreaming 3rd Season")
// renumbers episodes from S1, but sites index it under season 3 —
// asking for S1 there would reject its own correct page as the
// wrong season. The title's named season wins in that case only.
// v1.8.38 (his Attack on Titan report): the full hunt target —
// a split-cour entry ("Season 3 Part 2", "The Final Season
// Part 2") carries BOTH numberings when the parent structure
// proved the offset (local E1 = S3E13 / S4E17), the parent
// season count (so a Final Season page can only serve the
// last season, never S1E1), and no invented season for an
// unmapped Final Season entry (null, not S1).
const huntTargetOf = (item, episode) => {
  if (!episode) return { season: null, episode: null,
    altEpisodes: [], seasonCount: null, offset: null };
  const seasons = [...new Set((item?.episodes || [])
    .map((e) => e.season).filter((s) => s > 0))];
  const seasonCount = seasons.length > 1 ? Math.max(...seasons)
    : (item?._partMap?.seasonCount || null);
  const info = ORCH?.seasonPartOf ? ORCH.seasonPartOf(item?.title) : null;
  if (episode.season === 1 && info
      && (info.part > 1 || info.final || info.season > 1)) {
    const map = item?._partMap;
    if (map) return { season: map.season, episode: episode.episode,
      altEpisodes: map.offset ? [episode.episode + map.offset] : [],
      seasonCount: map.seasonCount, offset: map.offset };
    return { season: info.season ?? null, episode: episode.episode,
      altEpisodes: [], seasonCount, offset: null };
  }
  return { season: episode.season, episode: episode.episode,
    altEpisodes: [], seasonCount, offset: null };
};
const huntSeasonOf = (item, episode) => huntTargetOf(item, episode).season;
const parseEpLabel = (label) => {
  const m = normEpLabel(label).match(/^S(\d+) E(\d+)$/);
  return m ? { season: +m[1], episode: +m[2], label: `S${m[1]} E${m[2]}` } : null;
};
let progressCache = null;
const progressStore = () => progressCache ??= store("mivo-progress", {});
function writeProgress(all) {
  const keys = Object.keys(all).sort((a, b) => (all[b].at || 0) - (all[a].at || 0));
  for (const k of keys.slice(200)) delete all[k];
  progressCache = all;
  try { localStorage.setItem("mivo-progress", JSON.stringify(all)); } catch { /* quota */ }
}
const progressKey = (item, episode) => histKeyOf(item?.id, epLabelOf(episode, item));
// Exact resume position per title+episode. Near the end counts as
// finished: the entry is dropped so Continue Watching moves on.
function saveProgress(item, episode, pos, dur) {
  if (!item?.id || item.id === "__test__" || !isFinite(pos)) return;
  const finished = ORCH.isFinishedProgress(pos, dur);
  // Unchanged on purpose: this branch has always used the ratio alone
  // for the watched flag, not the near-the-end rule.
  if (!settings.resumeEnabled && pos > 5) { touchWatch(item, episode, pos, dur, dur > 0 && pos / dur > 0.97); return; }
  if (pos > 0) touchWatch(item, episode, pos, dur, finished);
  const all = { ...progressStore() }, key = progressKey(item, episode);
  if (!ORCH.shouldStoreResume(pos, dur)) {
    if (all[key]) { delete all[key]; writeProgress(all); }
    return;
  }
  all[key] = { pos: Math.floor(pos), dur: Math.floor(dur || 0), at: Date.now(),
    id: item.id, label: epLabelOf(episode, item) };
  writeProgress(all);
}
const progressFor = (item, episode) => {
  if (!item?.id) return null;
  const e = progressStore()[progressKey(item, episode)];
  return e && e.pos >= 5 ? e : null;
};
// Per-episode watched state. Explicit toggles live in
// mivo-ep-watched (watched:false is a real override, so un-marking
// sticks); an episode also counts once 5 minutes of it have
// actually played (accumulated across sessions, seeks don't count),
// or legacy progress/watch-log shows it reached that far / finished.
// Merely opening an episode (a history entry) no longer marks it.
const EP_WATCHED_AFTER_SEC = 300;
const epWatchedStore = () => store("mivo-ep-watched", {});
function writeEpWatched(all) {
  const keys = Object.keys(all).sort((a, b) => (all[b].at || 0) - (all[a].at || 0));
  for (const k of keys.slice(3000)) delete all[k];
  try { localStorage.setItem("mivo-ep-watched", JSON.stringify(all)); } catch { /* quota */ }
}
function epWatchedEntry(item, episode) {
  if (!item?.id || !episode) return null;
  return epWatchedStore()[progressKey(item, episode)] || null;
}
function isEpWatched(item, episode) {
  if (!item?.id || !episode) return false;
  const e = epWatchedEntry(item, episode);
  if (e?.manual) return !!e.watched;
  if (e?.watched) return true;
  const key = progressKey(item, episode);
  if ((progressStore()[key]?.pos || 0) >= EP_WATCHED_AFTER_SEC) return true;
  return watchLog().some((x) => x.k === key && (x.done || (x.pos || 0) >= EP_WATCHED_AFTER_SEC));
}
function setEpWatched(item, episode, watched, auto = false) {
  if (!item?.id || !episode) return false;
  const all = { ...epWatchedStore() }, key = progressKey(item, episode);
  const prev = all[key] || {};
  if (!!prev.watched === !!watched && prev.at && auto) return watched;
  all[key] = { ...prev, id: item.id, label: epLabelOf(episode, item),
    watched: !!watched, auto: !!auto, manual: !auto,
    played: watched ? (prev.played || 0) : 0, at: Date.now() };
  writeEpWatched(all);
  refreshEpisodeList(item);
  return watched;
}
const toggleEpWatched = (item, episode) =>
  setEpWatched(item, episode, !isEpWatched(item, episode));
// Accumulate real played seconds (called from the player tick with
// the playhead delta, so seeking forward never inflates it); at
// 5 minutes the episode marks itself watched.
function noteEpPlayed(item, episode, deltaSec) {
  if (!item?.id || !episode || !(deltaSec > 0)) return;
  const all = { ...epWatchedStore() }, key = progressKey(item, episode);
  const prev = all[key] || {};
  if (prev.watched) return;
  const played = Math.floor((prev.played || 0) + deltaSec);
  all[key] = { ...prev, id: item.id, label: epLabelOf(episode, item),
    watched: played >= EP_WATCHED_AFTER_SEC, auto: played >= EP_WATCHED_AFTER_SEC,
    played, at: Date.now() };
  writeEpWatched(all);
  if (all[key].watched) refreshEpisodeList(item);
}
function refreshEpisodeList(item) {
  const box = document.querySelector("#episodes");
  if (box && currentItem && normHistId(currentItem.id) === normHistId(item.id))
    box.innerHTML = episodesHtml(currentItem, selSeason,
      view === "watch" ? watchCtx?.episode : null);
}
let latestProgCache = { ref: null, map: new Map() };
const latestProgress = (item) => {
  if (!item?.id) return null;
  if (item.episode_label) return progressFor(item, null);
  const all = progressStore();
  if (latestProgCache.ref !== all) {
    // One pass per progress change instead of scan+sort per card.
    const map = new Map();
    for (const e of Object.values(all)) {
      if (!e.id || !(e.pos >= 5)) continue;
      const k = normHistId(e.id), prev = map.get(k);
      if (!prev || (e.at || 0) > (prev.at || 0)) map.set(k, e);
    }
    latestProgCache = { ref: all, map };
  }
  return latestProgCache.map.get(normHistId(item.id)) || null;
};
const progressPct = (e) => e?.dur > 0 ? Math.min(100, Math.max(0, (e.pos / e.dur) * 100)) : 0;
const progressBar = (e, cls = "") => e && progressPct(e) > 0
  ? `<span class="pbar ${cls}"><i style="width:${progressPct(e).toFixed(1)}%"></i></span>` : "";
// Learned intro segment per series, from the user's own seek: both
// ends are stored, because an end alone would put the button over
// the normal scene before the intro (his complaint). Legacy entries
// stored only an end second; with no known start they are ignored
// rather than guessed from 0:01.
const learnedIntro = (item) => {
  const v = store("mivo-skip-intro", {})[normHistId(item?.id)];
  return v && isFinite(v.start) && isFinite(v.end)
    && v.start >= 0 && v.end > v.start + 5 ? v : null;
};
function learnIntro(item, from, to) {
  if (!item?.id || !(from >= 0 && to > from + 30 && to <= 420)) return;
  const all = store("mivo-skip-intro", {});
  const prev = all[normHistId(item.id)];
  if (prev && Math.abs((prev.start ?? -99) - from) < 3
      && Math.abs((prev.end ?? -99) - to) < 3) return;
  all[normHistId(item.id)] = { start: Math.round(from), end: Math.round(to) };
  try { localStorage.setItem("mivo-skip-intro", JSON.stringify(all)); } catch { /* quota */ }
  toast(t("skipPointSaved"), "check");
}
const bookmarksList = () => store("mivo-bookmarks", []);
const saveBookmarks = (a) => {
  // Frame dataURLs are the bulk of this blob and it is parsed on the
  // home path: keep frames only for the newest 20, cap entries at
  // 100, always — not just after a quota failure.
  const slim = a.slice(0, 100).map((b, i) => i < 20 ? b : { ...b, frame: null });
  try { localStorage.setItem("mivo-bookmarks", JSON.stringify(slim)); return true; }
  catch {
    try { localStorage.setItem("mivo-bookmarks",
      JSON.stringify(slim.map((b) => ({ ...b, frame: null })))); return true; }
    catch {
      logEvent("storage write failed: mivo-bookmarks");
      toast(t("storageFull"), "alert");
      return false;
    }
  }
};
let bookmarksById = { ref: null, map: new Map() };
const bookmarksFor = (item) => {
  const list = bookmarksList();
  if (bookmarksById.ref !== list) {
    const map = new Map();
    for (const b of list) {
      const k = normHistId(b.item?.id);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(b);
    }
    bookmarksById = { ref: list, map };
  }
  return bookmarksById.map.get(normHistId(item?.id)) || [];
};
const subStyle = () => settings.subStyle;
function applySubVars(el) {
  if (!el) return;
  const st = subStyle();
  el.style.setProperty("--sub-size", (st.size / 100).toFixed(2));
  el.style.setProperty("--sub-color", st.color);
  el.style.setProperty("--sub-bg", (st.bg / 100).toFixed(2));
}
const sourcesList = () => store("mivo-sources", []);
const saveSources = (a) => safeSet("mivo-sources", a);
// Mirror of the Rust curated provider table. verified/priority were
// re-audited live on 2026-12-16 with real title searches: Wecima,
// FaselHD, EgyBest, Aflaam and MyCima returned Arabic results;
// HiAnime, Reanime, GogoAnime and AnimeGG returned anime results.
// Blocked/unverifiable sources (TopCinema, Shahid4u,
// Cimalight, Cinemana, SuperStream from the audit network) are not
// deleted — Egypt-network reality may differ — but they no longer
// take the first hunt slots. Server memory can reorder further.
// Anime3rb/Anim3rb is deliberately absent (his 2026-12-18 order:
// «ميرشحش انمي عرب طز فيه»); ORCH.excludedPlaybackSource also closes
// the repository-plugin, cache and vid3rb-embed routes back in.
const NATIVE_PROVIDERS = [
  { internalName: "HiAnime", name: "HiAnime", language: "en", verified: true, animeOnly: true, animePriority: 2, priority: 90,
    description: "English movies and series, native desktop provider." },
  { internalName: "AnimeGG", name: "AnimeGG", language: "en", verified: true, animeOnly: true, animePriority: 5, priority: 90,
    description: "English movies and series, native desktop provider." },
  { internalName: "GogoAnime", name: "GogoAnime", language: "en", verified: true, animeOnly: true, animePriority: 4, priority: 90,
    description: "English movies and series, native desktop provider." },
  { internalName: "Reanime", name: "Reanime", language: "en", verified: true, animeOnly: true, animePriority: 3, priority: 90,
    description: "English movies and series, native desktop provider." },
  // v1.8.39 add-source pass (his «وزود سورس»): seven Arabic /
  // Arabic-anime sources that already existed in the seeded
  // re-3arabi repository but only as guessed-domain plugin hunts
  // (their repository icons carry no real domain) are now curated
  // native providers with their current domains (checked against
  // maintained provider definitions, 2026-12-17). They stay
  // verified:false — no live search/playback proof on his PC yet —
  // and rank behind the audited Wecima/FaselHD/EgyBest/Aflaam/
  // MyCima and HiAnime lines; server memory reorders from
  // real outcomes. Repository copies dedupe by internal name.
  // v1.8.95 foreign clean sources (his 2026-12-19 direction:
  // foreign matched to content, clean picture over branded Arabic;
  // subtitles from subtitle services). Probed from check env
  // 2026-12-19: SFlix search returns title pages carrying embed
  // servers (vidrift page carried a direct HLS), AniWatch search
  // returns anime title pages. verified:false — no proof on his
  // PC yet.
  { internalName: "SFlix", name: "SFlix", language: "en", verified: false, priority: 4, movieOnly: true,
    description: "Foreign movies and series, native desktop provider." },
  { internalName: "AniWatch", name: "AniWatch", language: "en", verified: false, animeOnly: true, animePriority: 4, priority: 90,
    description: "Foreign anime, native desktop provider." },
  { internalName: "Miruro", name: "Miruro", language: "en", verified: false, animeOnly: true, animePriority: 3, priority: 90,
    description: "Foreign anime, native desktop provider." },
  { internalName: "Anikoto", name: "Anikoto", language: "en", verified: false, animeOnly: true, animePriority: 3, priority: 90,
    description: "Foreign anime, native desktop provider." },
  { internalName: "HydraHD", name: "HydraHD", language: "en", verified: false, priority: 5, movieOnly: true,
    description: "Foreign movies and series, native desktop provider." },
  { internalName: "SuperStream", name: "SuperStream", language: "en", verified: false, priority: 60,
    description: "English movies and series, native desktop provider." },
];
// Mirror of the Rust domain_from_icon: recover a site domain from
// repository icon metadata (favicon parameters / site-hosted icon).
const GENERIC_ICON_HOSTS = ["raw.githubusercontent.com","github.com","github.io","gstatic.com",
  "googleusercontent.com","imgur.com","wikimedia.org","jsdelivr.net","licdn.com","wccftech.com",
  "utdstc.com","pngtree.com","pngall.com","medium.com","catbox.moe","wp.com","aptoide.com",
  "podchaser.com","teamtailor-cdn.com","wallpapers.com","google.com","drive.google.com"];
function domainFromIcon(icon) {
  icon = String(icon || "").trim();
  if (!icon) return null;
  let m = icon.match(/domain=([^&/?]+)/);
  if (m && m[1].includes(".")) return m[1].replace(/^www\./, "").toLowerCase();
  if (icon.includes("faviconV2") && (m = icon.match(/url=([^&]+)/))) {
    try { return new URL(decodeURIComponent(m[1])).hostname.replace(/^www\./, ""); } catch { /* fall through */ }
  }
  if ((m = icon.match(/a\.favicon\.im\/([^/?]+)/)) && m[1].includes("."))
    return m[1].replace(/^www\./, "").toLowerCase();
  try {
    const host = new URL(icon).hostname.replace(/^www\./, "").toLowerCase();
    if (host.includes(".") && !GENERIC_ICON_HOSTS.some((g) => host === g || host.endsWith("." + g)))
      return host.replace(/^(images?|cdn|media|static|amd)\./, "");
  } catch { /* not a URL */ }
  return null;
}
// Recover a domain from free text (plugin description / name often
// carry the site URL or bare domain).
function domainFromText(text) {
  const txt = String(text || "");
  const candidates = [];
  for (const m of txt.matchAll(/https?:\/\/([^\s\/"'<>]+)/gi)) candidates.push(m[1]);
  for (const m of txt.matchAll(/\b((?:[a-z0-9-]+\.)+(?:com|net|org|io|cc|tv|me|top|site|online|club|xyz|bond|ac|vip|co|info|live|stream|watch|fun|pro|one|to|sh|gg|cz|by|fm))\b/gi))
    candidates.push(m[1]);
  for (const raw of candidates) {
    const host = raw.toLowerCase().replace(/^www\./, "").split(":")[0];
    if (!host.includes(".")) continue;
    if (GENERIC_ICON_HOSTS.some((g) => host === g || host.endsWith("." + g))) continue;
    if (/\.(json|cs3|png|jpe?g|gif|svg|webp|ico)$/.test(host)) continue;
    return host.replace(/^(images?|cdn|media|static|amd)\./, "");
  }
  return null;
}
// Site domain for a plugin: icon metadata, then description/name URLs,
// then a name-based guess (slug + .com, labelled as guessed in the UI).
// Learned plugin sites (v1.8.4x): the host recovered from a plugin's
// own archive, one record per internal name, bound to the plugin
// version it was read from. Only the host is stored — never the file.
const pluginDomainCache = () => store("mivo-plugin-domains", {});
// v1.8.53: what a plugin has actually proven. A win is a playable
// stream handed over by that plugin; three wins promote it out of the
// wide pool into the head of the extension order. Counted, never
// assumed, and the store is bounded in orchestrator.recordPluginWin.
let pluginSpecStore = store("mivo-plugin-specs", {});
function savePluginSpecs(next) {
  pluginSpecStore = next || {};
  localStorage.setItem("mivo-plugin-specs", JSON.stringify(pluginSpecStore));
}
// Which sources hand a direct MP4 (measured: it starts on its first few
// hundred KB while HLS needs a whole segment). Counted per source name.
let directMp4Store = store("mivo-direct-mp4", {});
let directMp4Timer = null;
function recordDirectMp4Source(name) {
  if (!name || !ORCH?.recordDirectMp4) return;
  directMp4Store = ORCH.recordDirectMp4(directMp4Store, name);
  if (directMp4Timer) return;
  directMp4Timer = setTimeout(() => {
    directMp4Timer = null;
    localStorage.setItem("mivo-direct-mp4", JSON.stringify(directMp4Store));
  }, 1200);
}
const learnedPluginDomain = (pl) => {
  const rec = pluginDomainCache()[String(pl?.internalName || "")];
  if (!rec) return null;
  const sameVersion = String(rec.v ?? "") === String(pl.version ?? "");
  if (rec.d && (sameVersion || !domainFromIcon(pl.iconUrl))) return rec;
  return null;
};
function savePluginDomain(internal, rec) {
  if (!internal) return;
  const all = { ...pluginDomainCache() };
  all[internal] = rec;
  const now = Date.now();
  const keys = Object.keys(all)
    .filter((k) => now - (all[k]?.t || 0) < 60 * 24 * 3600e3)
    .sort((a, b) => (all[b]?.t || 0) - (all[a]?.t || 0))
    .slice(0, 2500);
  const kept = {};
  for (const k of keys) kept[k] = all[k];
  localStorage.setItem("mivo-plugin-domains", JSON.stringify(kept));
}
function domainForPlugin(pl) {
  const learned = learnedPluginDomain(pl);
  if (learned?.d) return { domain: learned.d, guessed: false, learned: true };
  const fromIcon = domainFromIcon(pl.iconUrl);
  if (fromIcon) return { domain: fromIcon, guessed: false };
  const fromText = domainFromText(pl.description) || domainFromText(pl.name);
  if (fromText) return { domain: fromText, guessed: false };
  const slug = String(pl.internalName || pl.name || "")
    .replace(/(provider|plugin)$/i, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (slug.length >= 4 && /^[a-z]/.test(slug)) return { domain: `${slug}.com`, guessed: true };
  return { domain: null, guessed: false };
}
// Background learner for the plugin pool (v1.8.4x): one archive at a
// time, bounded per launch, cached by plugin version. A plugin whose
// site is already readable from its icon is skipped — nothing to gain.
// The archive is read in memory and never stored; only the host is.
let pluginDomainLearning = false;
function b64ToBytes(b64) {
  const bin = atob(String(b64 || ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function learnPluginDomains(limit = 24) {
  if (!invoke || pluginDomainLearning || !ORCH?.pluginDomainFromArchive) return 0;
  pluginDomainLearning = true;
  let learned = 0, tried = 0;
  try {
    const known = pluginDomainCache();
    const queue = [];
    for (const repo of enabledRepos()) for (const pl of repo.plugins || []) {
      if (!pl?.internalName || !pl.url) continue;
      if (pl.status != null && +pl.status === 0) continue;
      const rec = known[pl.internalName];
      if (rec && String(rec.v ?? "") === String(pl.version ?? "")) continue;
      if (rec && Date.now() - (rec.t || 0) < 14 * 24 * 3600e3) continue;
      queue.push(pl);
    }
    queue.sort((a, b) => (a.language === "ar" ? 0 : 1) - (b.language === "ar" ? 0 : 1));
    for (const pl of queue.slice(0, limit)) {
      tried++;
      let rec;
      try {
        const b64 = await invoke("fetch_plugin_bytes", { url: pl.url });
        const got = await ORCH.pluginDomainFromArchive(b64ToBytes(b64),
          { internalName: pl.internalName, name: pl.name,
            iconUrl: pl.iconUrl, description: pl.description });
        rec = { d: got?.domain || null, c: got?.confidence || null,
          v: pl.version ?? null, t: Date.now() };
      } catch (e) {
        rec = { d: null, c: null, v: pl.version ?? null, t: Date.now(),
          err: String(e?.message || e).slice(0, 60) };
      }
      savePluginDomain(pl.internalName, rec);
      if (rec.d) learned++;
      await yieldMain();
    }
  } finally { pluginDomainLearning = false; }
  if (learned) logEvent(`plugin domains learned: ${learned}/${tried}`);
  return learned;
}
// One source of truth for the curated table (v1.8.4x): the engine's own
// spec wins for base/mirrors/kind, and main.js keeps only the ranking
// fields it owns (priority, animePriority). `verified` is deliberately
// NOT adopted here: four sources disagree between the two tables and the
// flag is decided by the coverage measurement, so the disagreement is
// logged instead of silently flipping what the Sources sheet shows.
let providerSpecsLoaded = false;
async function loadProviderSpecs() {
  if (!invoke || providerSpecsLoaded) return;
  providerSpecsLoaded = true;
  try {
    const data = await invoke("provider_specs");
    const rows = Array.isArray(data?.providers) ? data.providers : [];
    if (!rows.length) return;
    const byInternal = new Map(rows.map((r) => [String(r.internal).toLowerCase(), r]));
    const drift = [];
    for (const x of NATIVE_PROVIDERS) {
      const spec = byInternal.get(String(x.internalName).toLowerCase());
      if (!spec) continue;
      x.engineBase = spec.base;
      x.engineMirrors = spec.mirrors || [];
      x.engineKind = spec.kind;
      // v1.8.88: the flag stays declared, not adopted. The engine's table
      // and this one disagree on four sources, neither value is measured,
      // and adopting one would move 25 ranking points and a ready pill onto
      // the strength of a literal boolean. The disagreement is logged until
      // there is a measurement to decide it.
      if (!!spec.verified !== !!x.verified)
        drift.push(`${x.internalName} ui=${!!x.verified} engine=${!!spec.verified}`);
    }
    if (drift.length) logEvent(`provider table drift: ${drift.join("; ")}`);
  } catch { /* the local mirror stays the fallback */ }
}
// v1.8.53: what counts as a win is a stream that actually played, and
// a source that played is not a rejected source. Play-last-resort can
// hand over a stream from a candidate the probe had rejected, so the
// rejection must not outlive the fact that it played - otherwise the
// promotion counter and the rejection state contradict each other on
// the same provider.
function clearSourceRejection(source) {
  const key = String(source || "").trim().toLowerCase();
  if (!key) return 0;
  let cleared = 0;
  for (const entry of candidateCache.values())
    for (const c of entry?.candidates || []) {
      if (!c || (!c.failureCategory && c.validationState !== "failed")) continue;
      if (String(c.source || c.label || "").trim().toLowerCase() !== key) continue;
      delete c.failureCategory;
      c.validationState = "";
      cleared++;
    }
  return cleared;
}
// The playing candidate carries a display name; only a repository
// extension can be promoted, so a curated provider or an addon simply
// does not resolve here.
function recordExtensionWin(sourceLabel) {
  const label = String(sourceLabel || "").trim().toLowerCase();
  if (!label || !ORCH?.recordPluginWin) return false;
  if (NATIVE_PROVIDERS.some((x) => String(x.name || "").toLowerCase() === label))
    return false;
  const ext = engineExtensions().find((x) =>
    String(x.name || "").toLowerCase() === label
    || String(x.internalName || "").toLowerCase() === label);
  if (!ext) return false;
  savePluginSpecs(ORCH.recordPluginWin(pluginSpecStore, ext.internalName,
    { domain: ext.domain }));
  return true;
}

// Dead-source domain health (v1.8.14): a domain that did not
// respond rests instead of being re-hunted on every Play (his
// sheet was a wall of identical "Site did not respond" rows).
// Pure model in orchestrator.js; persisted localStorage-only,
// writes debounced so hundreds of outcomes never jank the UI.
let domainHealthCache = null, domainHealthTimer = null;
function domainHealth() {
  if (!domainHealthCache)
    domainHealthCache = store("mivo.domainHealth.v1", {});
  return domainHealthCache;
}
function recordDomain(ext, outcome) {
  if (!ext?.domain || !ORCH?.recordDomainHealth) return;
  domainHealthCache = ORCH.recordDomainHealth(domainHealth(),
    ext.domain, outcome, { guessed: !!ext.guessed,
      online: typeof navigator === "undefined"
        || navigator.onLine !== false });
  clearTimeout(domainHealthTimer);
  domainHealthTimer = setTimeout(() => {
    try { localStorage.setItem("mivo.domainHealth.v1",
      JSON.stringify(domainHealthCache)); } catch { /* best-effort */ }
  }, 2000);
}
// EVERY enabled repository extension gets a PC-engine attempt — no cap,
// no language filter, no domain requirement (no-domain ones are listed
// honestly in the Sources sheet). Curated providers are attempted
// separately and always, so they are excluded here to avoid duplicates.
// Arabic first, then English, then the rest (priority, not a filter).
function engineExtensions(item = null) {
  // Canonical alias key: repository copies of a curated provider
  // (FaselHDX, Topcima, EgyBest/Egibest, MyCima/MyCimaProvider,
  // Anime3rb/Anim3rb) must not run a second guessed-domain hunt
  // beside the native provider that already covers that site.
  const canon = (v) => {
    const k = String(v || "").toLowerCase().replace(/[^a-z0-9]/g, "")
      .replace(/(provider|plugin)$/, "");
    return { faselhdx: "faselhd", topcima: "topcinema",
      egibest: "egybest", anime3rb: "anim3rb" }[k] || k;
  };
  const native = new Set(NATIVE_PROVIDERS.flatMap((x) =>
    [canon(x.internalName), canon(x.name)]));
  const ext = extState(); // once: this loop runs over ~800 plugins
  const seen = new Set(), out = [];
  const anime = item ? isLikelyAnime(item) : false;
  enabledRepos().forEach((repo, repoIdx) => { for (const pl of repo.plugins || []) {
    const name = pl.internalName;
    if (!name || name === "MegaProvider") continue;
    if (ORCH?.excludedPlaybackSource
        && ORCH.excludedPlaybackSource(pl,
          { domain: domainForPlugin(pl).domain })) continue;
    if (native.has(canon(name)) || native.has(canon(pl.name))) continue;
    if (seen.has(canon(name))) continue;
    if (pl.status != null && +pl.status === 0) continue; // repo itself marks it DOWN
    if (!allowedPlugin(pl) || !allowedPlugin(repo)) continue;
    seen.add(canon(name));
    if (ext[name] === false) continue;
    const lang = (pl.language || "").toLowerCase();
    const { domain, guessed } = domainForPlugin(pl);
    out.push({ internalName: name, name: pl.name || name, language: lang || "en",
      iconUrl: pl.iconUrl, domain, guessed, repoIdx, status: pl.status,
      tvTypes: pl.tvTypes || pl.tv_types || undefined,
      animePlugin: /anime|أنمي|انمي/i.test(`${name} ${pl.name || ""}`) });
  } });
  // Scheduling priority, not a filter: for anime, anime plugins go
  // first, then dub-language / Arabic / English; for everything
  // else anime plugins sink to the back instead of wasting slots.
  const rank = (x) => (anime && x.animePlugin ? 0
    : x.language === settings.dubLang ? 2
    : x.language === "ar" || x.language === "en" ? 3 : 4)
    + (!anime && x.animePlugin ? 10 : 0)
    // Audit: ~47% of starter plugins have only a guessed slug.com
    // domain. They still run, but behind every plugin whose real
    // domain was recovered, and never in the first hunt slots.
    + (x.guessed ? 6 : 0) + (!x.domain ? 20 : 0)
    + (+x.status === 2 ? 3 : 0);
  const ordered = out.sort((a, b) => rank(a) - rank(b) || a.repoIdx - b.repoIdx);
  // v1.8.53: a plugin that has actually played three times heads the
  // pool, ahead of every unproven entry, keeping its own order inside
  // each group. The promotion is evidence, not a preference.
  return ORCH?.orderExtensionsByPromotion
    ? ORCH.orderExtensionsByPromotion(ordered, pluginSpecStore)
    : ordered;
}
// Built-in extractor inputs keyed by IMDb id. Priority re-audited
// 2026-12-16: 2embed and vidsrc.sh returned the richest embed
// pages, vidsrc.to a thin shell, multiembed was Cloudflare-blocked
// from the audit network (kept last, not deleted). CloudStream model: a provider hands over an embed
// page, an extractor resolves it to a direct ExtractorLink
// (m3u8/mp4 + referer), and only that plays — in Mivo's player.
// The server's own player is NEVER shown, not even as a fallback:
// if extraction finds nothing, that server simply does not exist
// as a candidate. Generic labels only (no source names rule).
const EMBED_SERVERS = [
  // v1.8.115: Vidrift is the one family proven to carry direct
  // HLS in its embed HTML, but it is TMDB-keyed and was only
  // reached through an SFlix/HydraHD page naming the TMDB id --
  // on his PC those pages yield no id, so the proven family was
  // never queued and every movie read no-links. It is now a
  // first-class server: the TMDB id is resolved from the IMDb
  // id (Wikidata, cached) and the embed constructed directly.
  { id: "srv-0", n: 0, priority: 1, tmdbKeyed: true,
    movie: (id) => `https://embed.vidrift.net/embed/movie/${id}`,
    tv: (id, se, ep) => `https://embed.vidrift.net/embed/tv/${id}/${se}/${ep}` },
  { id: "srv-1", n: 1, priority: 3,
    movie: (id) => `https://vidsrc.to/embed/movie/${id}`,
    tv: (id, se, ep) => `https://vidsrc.to/embed/tv/${id}/${se}/${ep}` },
  { id: "srv-2", n: 2, priority: 2,
    movie: (id) => `https://vidsrc.sh/embed/movie?imdb=${id}`,
    tv: (id, se, ep) => `https://vidsrc.sh/embed/tv?imdb=${id}&season=${se}&episode=${ep}` },
  { id: "srv-3", n: 3, priority: 1,
    movie: (id) => `https://www.2embed.cc/embed/${id}`,
    tv: (id, se, ep) => `https://www.2embed.cc/embedtv/${id}&s=${se}&e=${ep}` },
  { id: "srv-4", n: 4, priority: 4,
    movie: (id) => `https://multiembed.mov/?video_id=${id}&tmdb=0`,
    tv: (id, se, ep) => `https://multiembed.mov/?video_id=${id}&tmdb=0&s=${se}&e=${ep}` },
  // v1.8.109, his "all the movie servers are down": more foreign
  // IMDb-keyed embed families so one dead family never empties
  // the movie hunt. Extraction only, same as above; a family
  // that resolves nothing contributes no candidate.
  { id: "srv-5", n: 5, priority: 2,
    movie: (id) => `https://embed.vidsrc.pk/movies/${id}`,
    tv: (id, se, ep) => `https://embed.vidsrc.pk/tv/${id}/${se}/${ep}` },
  { id: "srv-6", n: 6, priority: 3,
    movie: (id) => `https://vidsrc.xyz/embed/movie/${id}`,
    tv: (id, se, ep) => `https://vidsrc.xyz/embed/tv/${id}/${se}/${ep}` },
  { id: "srv-7", n: 7, priority: 3,
    movie: (id) => `https://vidsrc.cc/v2/embed/movie/${id}`,
    tv: (id, se, ep) => `https://vidsrc.cc/v2/embed/tv/${id}/${se}/${ep}` },
  { id: "srv-8", n: 8, priority: 4,
    movie: (id) => `https://player.smashy.stream/movie/${id}`,
    tv: (id, se, ep) => `https://player.smashy.stream/tv/${id}?s=${se}&e=${ep}` },
];
const embedUrl = (srv, item, episode) => { const id = imdbIdOf(item) || item.id;
  if (!episode) return srv.movie(id);
  // AniList seasons are numbered S1 always; the title's real
  // season (hunt target) is what the embed must ask for, or
  // Apothecary Season 3 E3 resolves as S1E3.
  const target = huntTargetOf(item, episode);
  return srv.tv(id, target.season ?? episode.season, episode.episode); };
// IMDb -> TMDB id via Wikidata (P4947 film / P4983 series), no
// API key, cached 30 days. Verified live 2026-12-20:
// tt0468569 -> 155, and the Vidrift embed for 155 carries a
// direct HLS while the IMDb-keyed URL 404s.
async function tmdbIdFor(item) {
  const imdb = imdbIdOf(item);
  // v1.8.119 success-rate: the id the catalog already gave us
  // wins instantly; Wikidata is only a fallback now.
  const carried = String(item?.tmdb_id || item?.moviedb_id || "");
  if (/^\d+$/.test(carried)) return carried;
  if (!imdb) return null;
  const cache = store("mivo-tmdb-ids", {});
  const hit = cache[imdb];
  if (hit?.tmdb && Date.now() - hit.at < 30 * 86400000) return hit.tmdb;
  // Negative answers expire in 6h: a title Wikidata/Cinemeta
  // learns tomorrow must not stay dead for a month, but a dead
  // lookup must not repeat on every Play either.
  if (hit && !hit.tmdb && Date.now() - hit.at < 6 * 3600000) return null;
  const remember = (tmdb) => {
    const next = { ...cache, [imdb]: { tmdb: tmdb || null, at: Date.now() } };
    const keys = Object.keys(next);
    if (keys.length > 400) for (const k of keys.slice(0, keys.length - 400)) delete next[k];
    try { localStorage.setItem("mivo-tmdb-ids", JSON.stringify(next)); } catch { /* quota */ }
    return tmdb || null;
  };
  // Playfix: Cinemeta meta carries moviedb_id directly and
  // answers fast; Wikidata SPARQL (429s + retries) was gating
  // the proven Vidrift family behind seconds of lookup.
  try {
    const kind = item.media_type === "series" ? "series" : "movie";
    const d = await withTimeout(malFetchJson(
      `${CINEMETA}/meta/${kind}/${imdb}.json`), 6000);
    const tmdb = String(d?.meta?.moviedb_id || "");
    if (/^\d+$/.test(tmdb)) return remember(tmdb);
  } catch { /* Wikidata below */ }
  // Both TMDB properties: media_type is sometimes missing or
  // mislabelled (animation film vs series), and the single-prop
  // query then answered empty for a title that does resolve.
  const q = `SELECT ?tmdb WHERE { ?w wdt:P345 "${imdb}" . `
    + `{ ?w wdt:P4947 ?tmdb } UNION { ?w wdt:P4983 ?tmdb } } LIMIT 1`;
  // v1.8.117 harness (298 titles): Wikidata intermittently 429s;
  // one failed lookup used to kill the proven Vidrift family for
  // that title. Retry with backoff before giving up.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const d = await withTimeout(malFetchJson(
        "https://query.wikidata.org/sparql?format=json&query="
        + encodeURIComponent(q)), 6000);
      const tmdb = d?.results?.bindings?.[0]?.tmdb?.value || null;
      if (tmdb && /^\d+$/.test(tmdb)) return remember(tmdb);
      break; // answered, no TMDB id there: try Cinemeta below
    } catch { await new Promise((r) => setTimeout(r, 700 * (attempt + 1))); }
  }
  return remember(null);
}
// Extracted streams sit behind CDN Referer/CORS checks: play them
// through the Rust mivo-stream proxy, which replays the Referer and
// rewrites HLS playlists. Just the video, in Mivo's own player.
const proxyStreamUrl = (url, referer, headers, sessionId) => {
  const clean = ORCH?.sanitizeStreamHeaders
    ? ORCH.sanitizeStreamHeaders(headers) : {};
  const sid = ORCH?.validSessionId ? ORCH.validSessionId(sessionId) : null;
  if (!referer && !Object.keys(clean).length && !sid) return url;
  let out = `http://mivo-stream.localhost/?u=${encodeURIComponent(url)}`;
  if (referer) out += `&r=${encodeURIComponent(referer)}`;
  if (Object.keys(clean).length)
    out += `&h=${encodeURIComponent(JSON.stringify(clean))}`;
  // Opaque id only: cookie values live in the Rust jar (v1.8.16).
  if (sid) out += `&sid=${encodeURIComponent(sid)}`;
  return out;
};
// Add-on session context (behaviorHints.proxyHeaders.request
// Cookie/Authorization) is registered straight into the Rust
// per-provider jar; the candidate keeps only the opaque session
// id. Registration also mints an empty jar when no secret was
// declared, so playlist/segment Set-Cookie responses are captured
// and replayed behind playback instead of dying at segment 2.
async function prepareAddonCandidate(st, sourceName) {
  const reqH = st.behaviorHints?.proxyHeaders?.request || {};
  const referer = reqH.Referer || reqH.referer || st.referer || null;
  const cookie = reqH.Cookie || reqH.cookie || null;
  const authorization = reqH.Authorization || reqH.authorization || null;
  let sessionId = ORCH?.validSessionId
    ? ORCH.validSessionId(st.sessionId) : null;
  if (!sessionId && invoke) {
    try {
      sessionId = await invoke("register_stream_session", {
        provider: sourceName || st.source || st.name || "addon",
        url: st.rawUrl || st.url, cookie, authorization });
    } catch { sessionId = null; }
  }
  const clean = { ...st };
  delete clean.behaviorHints;
  delete clean.sessionSecrets;
  return { ...clean, rawUrl: st.rawUrl || st.url, referer,
    headers: ORCH?.sanitizeStreamHeaders
      ? ORCH.sanitizeStreamHeaders(reqH) : {},
    sessionId: sessionId || null,
    url: proxyStreamUrl(st.rawUrl || st.url, referer, reqH, sessionId) };
}
const directCandidate = (l, extra = {}) => ({
  url: proxyStreamUrl(l.url, l.referer, l.headers, l.sessionId),
  rawUrl: l.url,
  headers: l.headers || null, sessionId: l.sessionId || null,
  kind: "direct",
  hls: /\.m3u8(\?|$)/i.test(l.url), quality: l.quality, name: l.name, referer: l.referer || null,
  // v1.8.37: the extractor tags the audio variant it resolved
  // (HiAnime sub/dub embeds); without this the dub candidate read
  // as "original" and never appeared in the audio panel.
  audioLang: l.audioLang || null,
  // Real track metadata when the provider supplies it; normalized
  // in rankedNow, never invented when absent.
  audioTracks: l.audioTracks || l.audio || null,
  subtitles: l.subtitles || l.subtitleTracks || null,
  extractedAt: Date.now(), ...extra,
});
const providerState = () => store("mivo-providers", {});
// v1.8.53: the core tier's breaker state for this app session. A core
// that fails twice with no answer at all loses its fast-lane slot until
// the app restarts; an answer of any kind clears it.
let coreBreaker = {};
const providerEnabled = (n) => providerState()[n] !== false;
// Unified repository registry (v1.8.20): every stored repository
// carries enabled/health/timestamps; legacy entries migrate on
// read with honest defaults (enabled, never refreshed).
const reposList = () => store("mivo-repos", []).map((r) => ({
  ...r, enabled: r.enabled !== false,
  status: r.status || (r.lastError ? "error" : "ok"),
  addedAt: r.addedAt || 0, updatedAt: r.updatedAt || 0,
  failures: r.failures || 0, lastError: r.lastError || null }));
const saveRepos = (a) => safeSet("mivo-repos", a);
const enabledRepos = () => visibleRepos().filter((r) => r.enabled !== false);
const extState = () => store("mivo-ext-state", {});
const megaState = () => store("mivo-mega", null);
const googleAccount = () => store("mivo-google", null);
// v1.4.5: tokens NEVER persist in localStorage. The refresh token
// lives in the Windows Credential Manager (Rust google_* commands);
// only the public profile + expiry are kept here. Legacy entries
// with a refreshToken are migrated by migrateGoogleToken() below.
const scrubGoogle = (a) => ORCH?.scrubGoogleAccount ? ORCH.scrubGoogleAccount(a)
  : a ? { name: a.name, email: a.email, picture: a.picture, expiresAt: a.expiresAt } : null;
const saveGoogleAccount = (a) => {
  try {
    if (a) localStorage.setItem("mivo-google", JSON.stringify(scrubGoogle(a)));
    else localStorage.removeItem("mivo-google");
    return true;
  } catch { return false; }
};
let megaRunning = false;
// Starter plugin pack, seeded automatically in the background:
// Arabic cartoons and the big verified English/French/German/
// Italian catalogues, with re-3arabi last for its other plugins
// (its Anime3rb entry is excluded from candidacy; see above).
// Seeding trails
// boot, never gates it, adds one repository at a time with yields
// so the Core 2 Duo never stalls, retries next launch on failure,
// and respects an explicit user removal of any of them.
const STARTER_REPOS = [
  "https://raw.githubusercontent.com/med1245/cartoonyrepo/builds/repo.json",
  "https://raw.githubusercontent.com/phisher98/cloudstream-extensions-phisher/refs/heads/builds/repo.json",
  "https://raw.githubusercontent.com/recloudstream/extensions/master/repo.json",
  "https://raw.githubusercontent.com/mouradchaouche/cloudstream-frenchrepo/main/repo.json",
  "https://raw.githubusercontent.com/Bnyro/GermanProviders/refs/heads/master/repo.json",
  "https://raw.githubusercontent.com/doGior/doGiorsHadEnough/refs/heads/builds/repo.json",
  "https://raw.githubusercontent.com/Abodabodd/re-3arabi/refs/heads/main/repo.json",
];
let starterSeeding = false;
async function seedStarterRepos() {
  if (!invoke || starterSeeding) return;
  starterSeeding = true;
  try {
    const removed = new Set(store("mivo-repos-removed", []).map(normRepoUrl));
    for (const url of STARTER_REPOS) {
      if (removed.has(normRepoUrl(url))) continue;
      if (reposList().some((r) => normRepoUrl(r.url) === normRepoUrl(url))) continue;
      try {
        const fetched = await invoke("fetch_repository", { url });
        if (!fetched?.plugins?.length) continue;
        fetched.plugins = fetched.plugins.map(trimPlugin);
        const repo = ORCH?.mergeRepositoryRefresh
          ? ORCH.mergeRepositoryRefresh(null, fetched) : fetched;
        const cur = reposList();
        if (cur.some((r) => normRepoUrl(r.url) === normRepoUrl(repo.url))) continue;
        saveRepos([...cur, repo]);
        logEvent(`starter repository seeded: ${repo.name} (${repo.plugins.length} extensions)`);
        if (view === "extensions") render();
      } catch { /* offline: retry next launch, hunt still has natives */ }
      await yieldMain();
    }
  } finally { starterSeeding = false; }
}
const seedDefaultRepo = seedStarterRepos;
// Re-fetch every added repository and replace its plugin list with
// the live one (new plugins appear, dead ones drop). One at a time,
// failures keep the old list instead of wiping it.
let reposRefreshing = false;
async function refreshRepositories(opts = {}) {
  if (!invoke || reposRefreshing) return;
  reposRefreshing = true;
  if (!opts.silent) toast(t("reposRefreshing"), "puzzle");
  try {
    // Bounded concurrency; one failing repository records its
    // health/backoff and keeps its last good index, never blocks
    // or wipes the others (v1.8.20 repository manager).
    const targets = reposList().filter((r) => r.enabled !== false);
    const run = ORCH?.mapBounded
      ? (items, fn) => ORCH.mapBounded(items, 4, fn)
      : async (items, fn) => { for (const x of items) await fn(x); };
    await run(targets, async (old) => {
      let fetched = null, error = null;
      try { fetched = await invoke("fetch_repository", { url: old.url }); }
      catch (e) { error = String(e?.message || e || "fetch-failed").slice(0, 120); }
      if (fetched?.plugins) fetched.plugins = fetched.plugins.map(trimPlugin);
      const merged = ORCH?.mergeRepositoryRefresh
        ? ORCH.mergeRepositoryRefresh(old, fetched, { error })
        : (fetched?.plugins?.length ? fetched : old);
      saveRepos(reposList().map((r) =>
        normRepoUrl(r.url) === normRepoUrl(old.url) ? merged : r));
      await yieldMain();
    });
    const total = enabledRepos().reduce((n, r) => n + (r.plugins || []).length, 0);
    logEvent(compatAudit().line);
    localStorage.setItem("mivo-repos-refreshed-at", String(Date.now()));
    if (!opts.silent) toast(t("reposRefreshed")(total), "check");
  } finally {
    reposRefreshing = false;
    if (view === "extensions") render();
  }
}
const normRepoUrl = (u) => ORCH?.normalizeRepoUrl ? ORCH.normalizeRepoUrl(u)
  : String(u || "").trim().toLowerCase().replace(/\/$/, "");
const trimPlugin = (pl) => ({ name: pl.name, internalName: pl.internalName, version: pl.version,
  language: pl.language,
  // Where the plugin's own archive lives. Kept (v1.8.4x) because the
  // site a plugin talks to is a string literal inside that archive:
  // domain recovery reads it without ever executing it. Dropping this
  // field was why ~half the pool could only be guessed as <slug>.com.
  url: typeof pl.url === "string" && /^https?:\/\//i.test(pl.url) ? pl.url : undefined,
  // Repository health flag (0 = DOWN, 2 = Slow): preserved so the
  // hunt never spends slots on plugins their own repo marks dead.
  status: pl.status != null && Number.isFinite(+pl.status)
    ? +pl.status : undefined,
  description: pl.description ? String(pl.description).slice(0, 200) : undefined,
  tvTypes: Array.isArray(pl.tvTypes)
    ? pl.tvTypes.filter((x) => typeof x === "string").slice(0, 12) : undefined,
  iconUrl: pl.iconUrl });
// Native MegaProvider: import every repository from the live CloudStream
// repos database (same list the mobile plugin uses), deduped by URL.
async function runMegaProvider() {
  if (megaRunning || !invoke) return;
  megaRunning = true;
  const prog = (txt) => { const n = $("#mega-progress"); if (n) n.textContent = txt; };
  try {
    prog(t("megaImporting")(0, "…"));
    const urls = await invoke("fetch_mega_repositories");
    const have = new Set(reposList().map((r) => normRepoUrl(r.url)));
    let done = 0, added = 0, failed = 0;
    const pendingRepos = [];
    const flushRepos = () => {
      if (!pendingRepos.length) return;
      saveRepos([...reposList(), ...pendingRepos.splice(0)]);
    };
    const queue = [...urls];
    const worker = async () => {
      while (queue.length) {
        const url = queue.shift();
        if (!have.has(normRepoUrl(url))) {
          try {
            const fetched = await invoke("fetch_repository", { url });
            if (!fetched?.plugins) throw new Error("invalid");
            fetched.plugins = fetched.plugins.map(trimPlugin);
            const repo = ORCH?.mergeRepositoryRefresh
              ? ORCH.mergeRepositoryRefresh(null, fetched) : fetched;
            const cur = reposList();
            if (!cur.some((r) => normRepoUrl(r.url) === normRepoUrl(repo.url))) {
              // saveRepos stringifies the whole (growing, ~MB) blob:
              // batch it instead of paying that per repository.
              pendingRepos.push(repo); added++;
              if (pendingRepos.length >= 10) flushRepos();
            }
            have.add(normRepoUrl(repo.url));
          } catch { failed++; }
        }
        done++;
        prog(t("megaImporting")(done, urls.length));
        await yieldMain(); // never monopolise the main thread
      }
    };
    await Promise.all(Array.from({ length: 5 }, worker));
    flushRepos();
    localStorage.setItem("mivo-mega", JSON.stringify(
      { at: Date.now(), added, total: urls.length, failed }));
    const st = extState(); st.MegaProvider = true;
    localStorage.setItem("mivo-ext-state", JSON.stringify(st));
    toast(t("megaDone")(added, urls.length, failed), "puzzle");
  } catch {
    toast(t("megaFail"), "alert");
  } finally {
    megaRunning = false;
    const sc = $("#view")?.scrollTop || 0;
    await render();
    const v = $("#view"); if (v) v.scrollTop = sc;
  }
}
let streamPool = [], sourcesCtx = null;
// Sources-sheet generation: closing/reopening invalidates every
// in-flight discovery write, so a late provider answer can never
// paint into (or push candidates for) a newer sheet/session.
let sourcesGen = 0;
const byId = (id) => allItems.find((i) => i.id === id) || myList().find((i) => i.id === id) || favs().find((i) => i.id === id) || watchedItems().find((i) => i.id === id) || notIntList().find((e) => e.item.id === id)?.item || historyList().find((h) => h.item.id === id)?.item || relatedItemIndex.get(id);
const yearNum = (i) => parseInt(String(i.year || "").slice(0, 4), 10) || 0;
const ratingNum = (i) => parseFloat(i.rating) || 0;

// ---------- chrome ----------
// v1.6.9 (his screenshot): the 12-icon pill crowded/overlapped the
// brand. Only the browsing sections stay in the pill; History,
// Taste DNA, Downloads, Extensions and Settings moved into the
// profile menu (renderTop), next to Profile itself.
const NAV = [["home","home"],["discover","compass"],["movies","film"],["tv","tv"],["anime","spark"],["animation","layers"],["library","library"]];
const PROFILE_MENU = [["profile","user"],["history","clock"],["taste","dna"],["wrapped","spark"],["downloads","download"],["extensions","puzzle"],["settings","settings"]];
let profMenuOpen = false;
let ccOpen = false;
const activeDownloadCount = () => visibleDownloads()
  .filter((d) => d.status === "downloading" || d.status === "queued").length;
// Downloads badge lives on the avatar now; existing download
// call sites refresh it through renderSide without repainting
// the top bar (which would wipe the search box mid-typing).
function syncDlBadge() {
  const n = activeDownloadCount();
  $$(".prof-dl").forEach((b) => { b.textContent = n; b.hidden = !n; });
}
function closeCc() {
  ccOpen = false;
  const m = $("#cc-menu"); if (m) m.hidden = true;
  $("[data-a='cc']")?.setAttribute("aria-expanded", "false");
}
function closeProfMenu() {
  profMenuOpen = false;
  const m = $("#prof-menu"); if (m) m.hidden = true;
  $(".prof-top")?.setAttribute("aria-expanded", "false");
}
function renderSide() {
  // v1.5.7 (his neon mockup): no sidebar — one floating icon pill
  // centred at the top, the active section expanded with its label.
  // Brand/back live top-start, search + profile top-end (renderTop).
  const item = ([k, i]) =>
    `<button class="ni ${view === k ? "on" : ""}" data-a="nav" data-to="${k}" aria-label="${esc(t(k))}"${view === k ? ' aria-current="page"' : ""}>${ic(i)}<span class="lbl">${t(k)}</span></button>`;
  $("#side").innerHTML = `<nav class="nav" aria-label="Mivo">${NAV.map(item).join("")}</nav>`;
  $("#app").classList.toggle("collapsed", settings.collapsed);
  syncDlBadge();
}
function renderTop() {
  const g = googleAccount();
  const profName = g?.name || t("guest");
  // Rebuilding the top bar must not destroy a search in progress:
  // keep value, focus and caret across the repaint.
  const oldInp = $("#tsearch");
  const searchKeep = oldInp && document.activeElement === oldInp
    ? { value: oldInp.value, start: oldInp.selectionStart,
        end: oldInp.selectionEnd } : null;
  $("#top").innerHTML = `
    <div class="brand" aria-label="Mivo"><img class="brand-gem" src="logo-${accentKey()}.png" alt=""><span class="wordmark">MIVO</span></div>
    ${navStack.length || view !== "home" ? `<button class="ib" data-a="back" aria-label="${t("back")}" title="${t("back")}"><span class="flip">${ic("chevL")}</span></button>` : ""}
    <div class="sp" style="flex:1"></div>
    <div class="sbar">${ic("search")}<input id="tsearch" value="${esc(CATALOG_VIEWS.includes(view) ? D.q : "")}" placeholder="${esc(t("searchPh"))}" autocomplete="off" aria-label="${t("discover")}"><kbd>Ctrl K</kbd>
      <div class="suggest" id="tsuggest" hidden></div></div>
    <button class="ib top-cc" data-a="cc" aria-label="${t("controlCenter")}" title="${t("controlCenter")}" aria-haspopup="menu" aria-expanded="${ccOpen}">${ic("gauge")}</button>
    <div class="ctx cc-menu" id="cc-menu" role="menu" aria-label="${t("controlCenter")}" ${ccOpen ? "" : "hidden"}>
      <div class="prof-menu-head"><b>${t("controlCenter")}</b></div><hr>
      ${[["uiSounds","uiSounds"],["spotlightRotate","spotlightRotate"],
         ["autoplayNext","autoplayNext"],["skipIntro","skipIntro"]]
        .map(([k, label]) => `<div class="cc-row"><span>${t(label)}</span><button class="toggle ${settings[k] ? "on" : ""}" role="switch" aria-checked="${!!settings[k]}" aria-label="${esc(t(label))}" data-a="set-toggle" data-k="${k}"><i></i></button></div>`).join("")}
      <hr>
      <button role="menuitem" data-a="nav" data-to="downloads">${ic("download")}<span>${t("downloads")}</span><span class="cnt prof-dl" hidden></span></button>
      <button role="menuitem" data-a="nav" data-to="settings">${ic("settings")}<span>${t("settings")}</span></button>
    </div>
    <button class="prof-top ${PROFILE_MENU.some(([k]) => k === view) ? "on" : ""}" data-a="prof" title="${esc(profName)}" aria-label="${esc(t("profile"))}" aria-haspopup="menu" aria-expanded="${profMenuOpen}">
      <span class="av">${g?.picture ? `<img src="${esc(g.picture)}" alt="" referrerpolicy="no-referrer">` : esc(profName.trim().charAt(0).toUpperCase() || "G")}</span>
      <span class="prof-dl" hidden></span><span class="prof-upd" hidden></span>
    </button>
    <div class="ctx prof-menu" id="prof-menu" role="menu" aria-label="${esc(t("profile"))}" ${profMenuOpen ? "" : "hidden"}>
      <div class="prof-menu-head"><b>${esc(profName)}</b><small>${esc(g?.email || t("localProfile"))}</small></div>
      <hr>
      ${updatePending() ? `<button role="menuitem" class="prof-upd-item" data-a="update-now">${ic("download")}<span>${esc(t("updateMenu")(updateState.info.latest_version))}</span><span class="cnt">1</span></button><hr>` : ""}
      ${PROFILE_MENU.map(([k, i]) => `<button role="menuitem" class="${view === k ? "on" : ""}" data-a="nav" data-to="${k}"${view === k ? ' aria-current="page"' : ""}>${ic(i)}<span>${t(k)}</span>${k === "downloads" ? `<span class="cnt prof-dl" hidden></span>` : ""}</button>`).join("")}
    </div>`;
  syncDlBadge(); syncUpdateBadge();
  const inp = $("#tsearch");
  if (searchKeep && inp) {
    inp.value = searchKeep.value;
    inp.focus({ preventScroll: true });
    try { inp.setSelectionRange(searchKeep.start, searchKeep.end); }
    catch { /* caret is best-effort */ }
  }
  // Live suggestions from everything already on this PC (catalog +
  // lists + history): typing shows real titles instantly, Enter
  // still runs the full catalogue search.
  const box = $("#tsuggest");
  let sugIdx = -1;
  const paintSuggest = () => {
    const q = inp.value.trim().toLowerCase();
    sugIdx = -1;
    if (q.length < 2) { box.hidden = true; box.innerHTML = ""; return; }
    const pool = new Map();
    for (const i of [...allItems, ...egyptianItems("movie"),
        ...egyptianItems("series"), ...myList(), ...favs(), ...watchedItems(),
        ...historyList().map((h) => h.item)])
      if (i?.id && i.title && allowedContent(i) && !pool.has(i.id)) pool.set(i.id, i);
    const hits = [...pool.values()]
      .filter((i) => titleMatches(i, q))
      .sort((a, b) => (normAr(b.ar_title || b.title).startsWith(normAr(q))
          - normAr(a.ar_title || a.title).startsWith(normAr(q)))
        || (parseFloat(b.rating) || 0) - (parseFloat(a.rating) || 0))
      .slice(0, 8);
    if (!hits.length) { box.hidden = true; box.innerHTML = ""; return; }
    box.innerHTML = hits.map((i) => `<button class="sug" data-a="open" data-id="${esc(i.id)}" data-type="${esc(i.media_type || "movie")}">
      ${i.poster_url ? `<img src="${esc(i.poster_url)}" alt="" loading="lazy">` : ""}
      <span><b>${esc(["ar","eg"].includes(settings.lang) && i.ar_title ? i.ar_title : i.title)}</b><small>${kindLabel(i)}${i.year ? " · " + esc(String(i.year).slice(0, 4)) : ""}${+i.rating > 0 ? " · ★ " + esc(i.rating) : ""}</small></span></button>`).join("");
    box.hidden = false;
  };
  inp.addEventListener("input", paintSuggest);
  // On a catalogue page the top search IS the page search: typing
  // filters live (debounced catalogue fetch), Escape clears. Off
  // catalogue pages it stays suggestions + Enter, as before.
  let liveQTimer = null;
  inp.addEventListener("input", () => {
    if (!CATALOG_VIEWS.includes(view)) return;
    D.q = inp.value; paintResults();
    clearTimeout(liveQTimer);
    liveQTimer = setTimeout(() => { resetExplore(); loadMore(); }, 500);
  });
  inp.addEventListener("focus", paintSuggest);
  inp.addEventListener("blur", () => setTimeout(() => { box.hidden = true; }, 180));
  inp.addEventListener("keydown", (e) => {
    const rows = [...box.querySelectorAll(".sug")];
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && rows.length && !box.hidden) {
      e.preventDefault();
      sugIdx = (sugIdx + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
      rows.forEach((r, k) => r.classList.toggle("on", k === sugIdx));
      return;
    }
    if (e.key === "Escape") {
      box.hidden = true;
      if (CATALOG_VIEWS.includes(view) && D.q) {
        D.q = ""; inp.value = ""; resetExplore(); paintResults(); loadMore();
      }
      return;
    }
    if (e.key === "Enter") {
      if (sugIdx >= 0 && rows[sugIdx]) { rows[sugIdx].click(); return; }
      box.hidden = true;
      pushNav(); D.cat = "all"; D.q = inp.value.trim(); D.genres.clear(); D.year = "any"; D.rating = 0; D.aGenre = ""; resetExplore(); go("discover", { push: false });
    }
  });
}
function applyLang() {
  document.documentElement.lang = settings.lang === "eg" ? "ar-EG" : settings.lang; // eg is not BCP-47 (v1.8.123)
  document.documentElement.dir = ["ar","eg"].includes(settings.lang) ? "rtl" : "ltr";
}
// Appearance: accent palette -> CSS vars, density + reduced-motion
// body classes. Called at boot and on every appearance change.
// Selectable gem app icons: one choice drives the in-app logo, the
// accent palette, and (best-effort) the live window/taskbar icon.
const ACCENTS = {
  // v1.7.2: no separate "red" gem beside crimson — the two
  // stones looked identical in the picker ("دا متنكرر").
  crimson:{ red: "#D92638", red2: "#8E1224", crimson: "#2A050D" },
  purple: { red: "#9D5CFF", red2: "#7A2FE0", crimson: "#3D1A6E" },
  gold:   { red: "#F5B83D", red2: "#D99A1F", crimson: "#6E4D0B" },
  blue:   { red: "#3373F5", red2: "#1D4FB8", crimson: "#122E6E" },
  green:  { red: "#17C978", red2: "#0A9E57", crimson: "#065F34" },
};
const ACCENT_LEGACY = { violet: "purple", amber: "gold", teal: "green", ivory: "crimson", red: "crimson" };
const accentKey = () => ACCENTS[settings.accent] ? settings.accent
  : (ACCENT_LEGACY[settings.accent] || "crimson");
let lastWindowIcon = "";
async function applyWindowIcon(key) {
  // Runtime window/taskbar icon (Tauri setIcon). The installed
  // shortcut/installer icon is fixed at build time and stays crimson.
  // NEVER called at boot: a native setIcon fault must not be able to
  // take the app down on open. Only an explicit picker choice runs it,
  // and only with verified PNG bytes (a missing asset must not feed
  // an HTML fallback page to the native image decoder).
  if (key === lastWindowIcon) return;
  try {
    const win = window.__TAURI__?.window?.getCurrentWindow?.();
    const Image = window.__TAURI__?.image?.Image;
    if (!win?.setIcon || !Image?.fromBytes) return;
    const res = await fetch(`logo-${key}.png`);
    if (!res.ok) return;
    const bytes = new Uint8Array(await res.arrayBuffer());
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (bytes.length < 100 || !png.every((b, i) => bytes[i] === b)) return;
    await win.setIcon(await Image.fromBytes(bytes));
    lastWindowIcon = key;
  } catch (e) { logEvent("window icon failed: " + e); }
}
// Live theme preview (v1.6.6): paints a theme without saving it.
// Cancelling (or restarting mid-preview) restores the saved theme,
// because preview state lives only in this variable.
let themePreviewId = null;
function currentTheme() {
  const gem = settings.accentCustom ? ACCENTS[accentKey()] : null;
  return ORCH.resolveTheme(themePreviewId || settings.theme,
    settings.themeCustom, {
      accent: gem ? gem.red : undefined,
      radius: settings.themeRadius, font: settings.themeFont,
      fontScale: settings.themeScale, anim: settings.themeAnim,
      bgIntensity: settings.themeBg, contrast: settings.themeContrast,
    });
}
function applyAppearance(opts = {}) {
  const key = accentKey();
  if (settings.accent !== key) settings.accent = key;
  const th = currentTheme();
  const tk = th.tokens;
  const root = document.documentElement.style;
  const vars = { "--bg": tk.bg, "--bg2": tk.bg2, "--card": tk.card,
    "--elev": tk.elev, "--red": tk.accent, "--red2": tk.accent2,
    "--red-fill": tk.accentFill || tk.accent,
    "--crimson": tk.deep, "--text": tk.text, "--muted": tk.muted,
    "--soft": tk.soft, "--line": tk.line, "--on-accent": tk.onAccent,
    "--glow": tk.glow, "--r": th.radius + "px",
    "--font-head": th.fontHead, "--fs": (14 * th.fontScale / 100) + "px",
    "--t": th.animMs + "ms" };
  for (const [k, v] of Object.entries(vars)) root.setProperty(k, v);
  document.documentElement.dataset.theme = th.id;
  document.documentElement.dataset.themeKind = th.kind;
  root.colorScheme = th.kind;
  document.querySelectorAll("img.brand-gem").forEach((img) => { img.src = `logo-${key}.png`; });
  const favicon = document.querySelector('link[rel="icon"]');
  if (favicon) favicon.href = `logo-${key}.png`;
  if (opts.windowIcon) applyWindowIcon(key);
  document.body.classList.toggle("density-compact", settings.density === "compact");
  document.body.classList.toggle("reduce", reducedMotion());
  document.body.classList.toggle("lite", liteMode());
}

// ---------- components ----------
// Artwork fallback chain. Cinemeta hands out metahub URLs even when no
// image exists yet (e.g. Steel Ball Run tt38268282: poster/background/
// logo all 404), so a bare <img> showed the broken-image icon over an
// empty black box. Every artwork slot now renders a designed
// placeholder underneath and walks alternate candidates on error:
// the other meta fields, other metahub sizes, the live.metahub host,
// and metahub URLs built from the IMDb id when fields are missing.
// When every candidate fails the <img> is removed and the placeholder
// (gradient + title typography) is what remains.
// Artwork fallback chain lives in artwork.js (loaded before this file).
const { phGrad, metahubVariants, artCandidates } = window.MivoArtwork;
// Inline onerror target: try the next candidate, else drop the <img>
// so the placeholder shows (logo: reveal the text title instead).
window.imgFallback = (el) => {
  // A failed quality upgrade must never remove art already on
  // screen: restore the small image that painted instantly.
  if (el.dataset.prevSrc) { const prev = el.dataset.prevSrc;
    delete el.dataset.prevSrc; el.src = prev; return; }
  let next = [];
  try { next = JSON.parse(el.dataset.fallbacks || "[]"); } catch { /* none */ }
  if (next.length) {
    el.dataset.fallbacks = JSON.stringify(next.slice(1));
    el.src = next[0];
    return;
  }
  if (el.classList.contains("banner-small")) startBannerBig(el);
  if (el.classList.contains("dlogo")) {
    const fb = (el.closest(".slide,.dinfo") || document)
      .querySelector(".logo-fallback");
    if (fb) { fb.removeAttribute("hidden"); fb.style.display = ""; }
  }
  el.remove();
};
// Instant artwork (v0.7.9): posters render with a real src,
// loading=eager and fetchpriority=high — no queue, no stagger, no
// boot delay. The old staggered queue (6 concurrent, 60ms apart,
// visible-scan capped at 80) left whole grids of placeholders on
// screen; the browser's own per-host connection limit is the only
// throttle now, and posters are the small metahub size, async decode.
// URLs that have loaded before are remembered (session + persisted,
// capped) and render already-visible (class ok, no fade), so repeat
// views and relaunches paint posters from cache immediately.
const artKnown = new Set();
try {
  for (const u of JSON.parse(localStorage.getItem("mivo-art-ok") || "[]"))
    if (typeof u === "string") artKnown.add(u);
} catch { /* cache is best-effort */ }
let artKnownTimer = null;
const rememberArt = (url) => {
  if (!url || artKnown.has(url)) return;
  artKnown.add(url);
  if (artKnown.size > 800) // drop oldest half, keep it tiny
    for (const u of [...artKnown].slice(0, 400)) artKnown.delete(u);
  clearTimeout(artKnownTimer);
  artKnownTimer = setTimeout(() => { try {
    localStorage.setItem("mivo-art-ok", JSON.stringify([...artKnown]));
  } catch { /* quota: session cache still works */ } }, 1500);
};
window.rememberArt = rememberArt;
window.artOk = (el) => { el.classList.add("ok"); rememberArt(el.currentSrc || el.src);
  if (el.classList.contains("banner-small")) startBannerBig(el);
  // Progressive banner: the small metahub backdrop (~28KB) paints
  // immediately; the medium one is 660KB/1920px and on a slow line
  // left a red placeholder for many seconds (BoJack/Re:Zero
  // screenshots: "where did the banner go?"). Upgrade in place
  // once the big file has actually arrived — never blank meanwhile.
  const up = el.dataset.upgrade;
  if (up && !el.dataset.upgraded && !liteMode()) { el.dataset.upgraded = "1";
    const im = new Image(); im.fetchPriority = "low";
    im.onload = () => { el.dataset.prevSrc = el.currentSrc || el.src; el.src = up; rememberArt(up); };
    im.src = up; } };
// Delegated artwork load/error handling (v1.4.5): replaces every
// inline onload/onerror attribute so CSP script-src can drop
// 'unsafe-inline'. load/error do not bubble, so listen in capture.
document.addEventListener("load", (e) => {
  const el = e.target;
  if (!el || el.tagName !== "IMG") return;
  if (el.classList.contains("dlogo")) {
    el.classList.add("ok");
    // Details puts the text title before the logo, the hero after
    // it — checking only the previous sibling left BOTH visible on
    // Home (logo + text title = the duplicated-title defect).
    const fb = el.closest(".dtitle,.slide")?.querySelector(".logo-fallback")
      || [el.previousElementSibling, el.nextElementSibling]
        .find((s) => s?.classList?.contains("logo-fallback"));
    if (fb) fb.style.display = "none";
    rememberArt(el.currentSrc || el.src);
  } else if (el.classList.contains("deferred-art")) window.artOk(el);
}, true);
document.addEventListener("error", (e) => {
  const el = e.target;
  if (!el || el.tagName !== "IMG") return;
  if (el.classList.contains("deferred-art") || el.classList.contains("dlogo")
      || el.dataset.fallbacks !== undefined) window.imgFallback(el);
  else if (el.classList.contains("eic")) {
    const d = document.createElement("div");
    d.className = "eic";
    d.style.background = "linear-gradient(135deg,#28282D,#202024)";
    el.replaceWith(d);
  } else el.remove();
}, true);
document.addEventListener("toggle", (e) => {
  if (e.target?.classList?.contains("ready-subs-det"))
    window.__readySubsOpen = e.target.open;
}, true);
const artImg = (i, backdrop, cls = "", priority = false, low = false, eager = false, upgradeUrl = null) => {
  const cands = artCandidates(i, backdrop);
  const [first, ...rest] = cands;
  if (!first) return "";
  const known = artKnown.has(first);
  // Small first ALWAYS (v1.4.4): the details poster used to ask for
  // medium (~83KB Loki) first, defeating the small poster already
  // cached from its card (~35KB) and queueing behind the banner +
  // 165-310KB logo PNG — poster placeholder for seconds. Small
  // paints instantly (usually from cache), medium upgrades behind.
  // v1.8.15: the sharper twin (AniList extraLarge cover, metahub
  // medium) upgrades in place after first paint. Posters upgrade
  // only when priority (details) — cards keep the light cover so a
  // grid never queues dozens of extraLarge downloads.
  const upgrade = upgradeUrl || (ORCH?.artUpgradeUrl
    ? ORCH.artUpgradeUrl(i, first, backdrop) : null);
  // low = off-screen hero slides: lazy + low priority so only the
  // visible slide competes for bandwidth/decode on the Core 2 Duo.
  // Lazy by default: a details page used to fire banner+poster+
  // every episode still+cast+rails at once and they starved each
  // other on his line ("image rendering is delayed"). Priority
  // art (banner small, logo, details poster) and the first
  // episode stills are eager; the browser lazy-loads the rest
  // just ahead of scroll.
  return `<img class="deferred-art${known ? " ok" : ""}${cls ? " " + cls : ""}" loading="${priority || eager ? "eager" : "lazy"}" decoding="async" fetchpriority="${low ? "low" : priority ? "high" : "auto"}"${priority ? ' data-priority="1"' : ""}${low ? ' data-defer="1"' : ""} alt="" src="${esc(first)}"${upgrade ? ` data-upgrade="${esc(upgrade)}"` : ""} data-fallbacks="${esc(JSON.stringify(rest))}">`;
};
// Prefetch: warm the browser cache for posters of items we hold but
// have not painted yet (next grid page, rails below the fold), at low
// priority during idle time so visible posters always win bandwidth.
const artPrefetching = new Set();
function prefetchPosters(items, limit = 60) {
  if (liteMode()) return; // background poster warming starves visible art in lite
  const urls = [];
  for (const i of filterContent(items)) {
    if (urls.length >= limit) break;
    const u = artCandidates(i, false)[0];
    if (u && !artKnown.has(u) && !artPrefetching.has(u)) urls.push(u);
  }
  if (!urls.length) return;
  const warm = () => {
    for (const u of urls.splice(0, 12)) {
      artPrefetching.add(u);
      const im = new Image();
      im.fetchPriority = "low";
      im.onload = () => { artPrefetching.delete(u); rememberArt(u); };
      im.onerror = () => artPrefetching.delete(u);
      im.src = u;
    }
    if (urls.length) idleMain(warm, 800);
  };
  idleMain(warm, 800);
}
// Kept for existing callers: no queueing any more. Visible/near
// posters stay eager+high; far off-screen ones drop to low priority
// (still loading, just behind the visible ones) and their URLs join
// the prefetch set so a scroll finds them cached.
let artObserver = null;
function scheduleArtwork(root = document) {
  const imgs = root?.querySelectorAll?.("img.deferred-art:not(.ok)") || [];
  if (!imgs.length) return;
  const vh = window.innerHeight || 800, vw = window.innerWidth || 1280;
  let visible = 0;
  // Native loading=lazy inside the #view scroll container proved
  // unreliable (episode stills stayed placeholders while on
  // screen): an IntersectionObserver with a generous margin
  // promotes art to eager as it approaches, whatever scrolls.
  if (!artObserver && "IntersectionObserver" in window) {
    artObserver = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        const el = en.target;
        artObserver.unobserve(el);
        if (!el.dataset.defer && !el.classList.contains("ok")) {
          el.loading = "eager";
          if (el.fetchPriority === "low") el.fetchPriority = "auto";
        }
      }
    }, { rootMargin: liteMode() ? "300px 200px" : "900px 400px" });
  }
  imgs.forEach((el) => {
    if (el.complete && el.naturalWidth) { window.artOk(el); return; }
    if (el.dataset.defer) return; // hidden hero slide: stays lazy/low
    const r = el.getBoundingClientRect();
    const near = r.bottom > -300 && r.top < vh + 300 && r.right > -300 && r.left < vw + 300;
    if (near || el.dataset.priority) { el.loading = "eager"; el.fetchPriority = el.dataset.priority ? "high" : "auto"; visible++; }
    else { el.fetchPriority = "low"; artObserver?.observe(el); }
    // Stall watchdog: a request that neither loads nor errors used
    // to leave the placeholder forever ("sometimes never shows").
    // Visible art still pending after 10s moves to its next
    // candidate (mirror host); deferred banner-big is exempt.
    if (el.classList.contains("banner-small") && !el.dataset.bigTimer) {
      el.dataset.bigTimer = "1";
      setTimeout(() => { if (el.isConnected) startBannerBig(el); }, 2500);
    }
    if ((near || el.dataset.priority) && el.getAttribute("src")
        && !el.classList.contains("banner-big") && !el.dataset.watchdog) {
      el.dataset.watchdog = "1";
      setTimeout(() => {
        if (el.isConnected && !el.classList.contains("ok")
            && !(el.complete && el.naturalWidth)) window.imgFallback(el);
      }, 10000);
    }
  });
  renderLog(`posters instant visible=${visible} total=${imgs.length}`);
}
const art = (i, backdrop, priority = false, low = false, eager = false, upgradeUrl = null) => {
  if (!allowedContent(i))
    return `<div class="art"><div class="art-ph" aria-hidden="true"><b>${ic("shield")}</b></div></div>`;
  const [g1, g2] = phGrad(i.title);
  return `<div class="art"><div class="art-ph" style="--ph1:${g1};--ph2:${g2}" aria-hidden="true">
    <b>${esc(i.title || "")}</b>
    ${i.year || i.genres?.length ? `<small>${esc([i.year, ...(i.genres || []).slice(0, 2)
      .map((g) => g === "Animation" && isAnime(i) ? t("anime") : genreLabel(g))].filter(Boolean).join(" · "))}</small>` : ""}
    </div>${artImg(i, backdrop, "", priority, low, eager, upgradeUrl)}</div>`;
};
// Details banner, parallel progressive: the small backdrop
// (480px, ~34KB) and the medium one (1920px, ~900KB) start at the
// SAME time and crossfade. The old path loaded small first and only
// then started medium (serial), so on a slow line he stared at a
// red placeholder, then a pixelated 480px banner stretched across
// the window ("late and pixelated"). Medium already cached -> it
// paints alone, immediately. Non-metahub backdrops (AniList banner)
// are already full-size and render as one image.
const bannerArt = (i) => {
  const [g1, g2] = phGrad(i.title);
  const ph = `<div class="art-ph" style="--ph1:${g1};--ph2:${g2}" aria-hidden="true"><b>${esc(i.title || "")}</b></div>`;
  const cands = artCandidates(i, true);
  // v1.8.28: no backdrop and no poster at all — a deliberate
  // titled gradient hero, not an empty panel (the dback
  // placeholder title is CSS-hidden when art is expected).
  if (!cands.length)
    return `<div class="art empty-hero"><div class="art-ph" style="--ph1:${g1};--ph2:${g2}" aria-hidden="true"><b>${esc(i.title || "")}</b>${i.year ? `<small>${esc(i.year)}</small>` : ""}</div></div>`;
  const small = cands.find((u) => /\/background\/small\//.test(u));
  const big = cands.find((u) => /\/background\/(medium|large)\//.test(u));
  if (!small || !big || small === big) {
    // v1.8.26 item 7: no real backdrop — the portrait poster is
    // stretched across the hero; style that case as a deliberate
    // soft hero (blur + scale + darken, zero extra bytes) instead
    // of a mosaic. Real backdrops are untouched.
    const soft = !i.backdrop_url && (i.poster_url || i.poster_alt_url);
    const html = art(i, true, true);
    return soft ? html.replace('class="art"', 'class="art soft-hero"') : html;
  }
  // v1.8.31: metahub background/medium is 1280px — stretched
  // 1.13x across a 1440 window (1.5x at 1920). The details banner
  // upgrades to background/large (1920); medium stays in the
  // fallback chain if large 404s. Small still paints first.
  const bigLarge = /\/background\/medium\//.test(big)
    ? big.replace("/background/medium/", "/background/large/") : big;
  const rest = cands.filter((u) => u !== small && u !== bigLarge);
  const img = (src, cls, fb) => `<img class="deferred-art ${cls}${artKnown.has(src) ? " ok" : ""}" loading="eager" decoding="async" fetchpriority="${cls === "banner-big" ? "low" : "high"}" data-priority="1" alt="" src="${esc(src)}" data-fallbacks="${esc(JSON.stringify(fb))}">`;
  if (artKnown.has(bigLarge))
    return `<div class="art banner-art">${ph}${img(bigLarge, "banner-big", rest)}</div>`;
  // Big (520-720KB) no longer starts in parallel: it starved the
  // poster, logo and episode stills on his line. It starts the
  // moment the small banner paints (artOk), if small fails
  // (imgFallback), or after 2.5s if small stalls — the small
  // backdrop is on screen first either way, then it sharpens.
  const bigImg = `<img class="deferred-art banner-big" loading="eager" decoding="async" fetchpriority="low" data-priority="1" alt="" data-src="${esc(bigLarge)}" data-fallbacks="${esc(JSON.stringify(rest))}">`;
  return `<div class="art banner-art">${ph}${img(small, "banner-small", [])}${bigImg}</div>`;
}
function startBannerBig(fromEl) {
  if (liteMode()) return; // v1.8.135: no 1920px repaint in lite
  const big = fromEl?.closest?.(".banner-art")?.querySelector?.("img.banner-big[data-src]");
  if (!big) return;
  const src = big.dataset.src;
  delete big.dataset.src;
  big.src = src;
};
// The work's own logo artwork candidates (name as designed):
// metadata logo variants first, then constructed metahub URLs.
const logoCandidates = (i) => {
  const cands = [];
  const push = (u) => { if (u && !cands.includes(u)) cands.push(u); };
  metahubVariants(i?.logo_url).forEach(push); push(i?.logo_url);
  // v1.8.127: AniList-shaped items carry imdb_id, not a tt id;
  // derived pages never borrow the parent logo.
  const tt = (i?._seasonEntry || i?._derivedPage) ? null
    : String(i?.imdb_id || i?.canonicalId || i?.id || "")
      .match(/tt\d+/)?.[0];
  if (tt) for (const size of ["small", "medium"])
    for (const host of ["images.metahub.space", "live.metahub.space"])
      push(`https://${host}/logo/${size}/${tt}/img`);
  return cands;
};
// Warm a title's Details artwork while the pointer rests on its
// card (and again at details-fetch start): poster small, banner
// small and the logo PNG (165-310KB — the real reason the title
// stayed plain text). The 520-720KB banner medium is NOT warmed
// any more; it used to starve everything else. Deduped per URL.
const bannerWarmed = new Set();
function warmDetailsArt(item) {
  if (liteMode()) return; // hover downloads starve posters in lite
  if (!item?.id || !allowedContent(item)) return;
  const back = artCandidates(item, true);
  const urls = [artCandidates(item, false)[0],
    // Warm the sharp poster twin too (AniList extraLarge), so the
    // details poster is crisp on arrival, not seconds later.
    ORCH?.artUpgradeUrl?.(item, artCandidates(item, false)[0], false),
    back.find((x) => /\/background\/small\//.test(x)) || back[0],
    logoCandidates(item)[0]];
  for (const u of urls) {
    if (!u || artKnown.has(u) || bannerWarmed.has(u)) continue;
    bannerWarmed.add(u);
    const im = new Image(); im.fetchPriority = "low";
    im.onload = () => rememberArt(u);
    im.onerror = () => bannerWarmed.delete(u);
    im.src = u;
  }
}
const runtimeLabel = (i) => ORCH?.runtimeLabelFor
  ? ORCH.runtimeLabelFor(runtimeMin(i), settings.lang) : (i?.runtime || null);
const meta = (i) => `<div class="meta">${+i.rating > 0 && ORCH?.releaseState?.(i)?.state !== "future" ? `<span class="rate">${ic("star","f")}${esc(i.rating)}</span>` : ""}${i.year ? `<span>${esc(i.year)}</span>` : ""}<span>${kindLabel(i)}</span>${runtimeLabel(i) ? `<span>${esc(runtimeLabel(i))}</span>` : ""}${i.genres?.length ? `<span>${esc(i.genres.slice(0,3).map(genreLabel).join(" · "))}</span>` : ""}</div>`;
// Hero/details title treatment: the work's own logo artwork (name
// as designed) when it exists — from metadata, else constructed
// metahub logo URLs from the IMDb id — with the plain title text
// as the fallback if every logo candidate 404s.
const detailsTitleHtml = (i) => {
  const cands = logoCandidates(i);
  // No logo artwork (most AniList anime): designed title treatment
  // instead of flat text — his "text effect missing" complaint.
  if (!cands.length) return `<h1 class="title-fx">${esc(i.title)}</h1>`;
  const [first, ...rest] = cands;
  const known = artKnown.has(first);
  return `<div class="dtitle"><h1 class="logo-fallback title-fx"${known ? ' style="display:none"' : ""}>${esc(i.title)}</h1><img class="dlogo${known ? " ok" : ""}" loading="eager" decoding="async" fetchpriority="high" src="${esc(first)}" alt="${esc(i.title)}" data-fallbacks="${esc(JSON.stringify(rest))}"></div>`;
};
const titleLogoHtml = (i, active = true) => {
  const cands = logoCandidates(i);
  if (!cands.length) return `<h1 class="title-fx">${esc(i.title)}</h1>`;
  const [first, ...rest] = cands;
  const known = artKnown.has(first);
  return `<img class="dlogo spot-logo${known ? " ok" : ""}" loading="${active ? "eager" : "lazy"}" decoding="async" fetchpriority="${active ? "high" : "low"}" src="${esc(first)}" alt="${esc(i.title)}" data-fallbacks="${esc(JSON.stringify(rest))}"><h1 class="logo-fallback title-fx"${known ? " hidden" : ""}>${esc(i.title)}</h1>`;
};
// Hover actions for any poster/thumb anywhere (related cards,
// list rows, history, recommendations): play + add-to-list appear
// over the artwork on hover/focus, same as the main cards.
const hoverActs = (i) => i?.id && allowedContent(i) ? `<span class="hov-acts"><button class="rb hov-play" data-a="watch" data-id="${esc(i.id)}" aria-label="${esc(t("watchNow"))}" title="${esc(t("watchNow"))}">${ic("play")}</button>${wlBtn(i)}</span>` : "";
const wlBtn = (i) => { const on = inList(i.id);
  return `<button class="rb ${on ? "on" : ""}" data-a="wl" data-id="${esc(i.id)}" aria-label="${on ? t("inLib") : t("addLib")}" aria-pressed="${on}">${ic(on ? "check" : "plus")}</button>`; };
const watchedBtn = (i) => { const on = inWatched(i.id);
  return `<button class="rb ${on ? "on" : ""}" data-a="watched" data-id="${esc(i.id)}" aria-label="${t("markWatched")}" title="${t("markWatched")}" aria-pressed="${on}">${ic("eye")}</button>`; };
const notIntBtn = (i) => { const on = inNotInt(i.id);
  return `<button class="rb ${on ? "on" : ""}" data-a="notint" data-id="${esc(i.id)}" aria-label="${t("markNotInt")}" title="${t("markNotInt")}" aria-pressed="${on}">${ic("eyeOff")}</button>`; };
// My List / Favorite toggles update every matching button in place
// (card +, spotlight, trailer modal, details) instead of render():
// a full rerender rebuilt the view and reset scroll to the top, so
// adding a title from a home rail / Discover / Details jumped away.
function syncToggleButtons(action, id, active) {
  document.querySelectorAll(`[data-a="${action}"]`).forEach((b) => {
    if (b.dataset.id !== id) return;
    b.classList.toggle("on", active);
    b.setAttribute("aria-pressed", String(active));
    if (action === "wl") {
      const labelled = b.classList.contains("btn") && !b.classList.contains("icon-only");
      b.innerHTML = ic(active ? "check" : "plus") + (labelled ? (active ? t("inLib") : t("addLib")) : "");
      if (!labelled) b.setAttribute("aria-label", active ? t("inLib") : t("addLib"));
    }
    if ((action === "watched" || action === "notint") && b.classList.contains("btn"))
      b.innerHTML = ic(action === "watched" ? "eye" : "eyeOff")
        + (action === "watched" ? t("watchedList") : t("notInterested"));
  });
}
// Removing from the Library page itself: drop just that card from the
// watchlist rail/grid (same title may also sit in Continue/Favorites,
// those stay) and an emptied carousel header with it — no rerender,
// so scroll position is preserved.
function dropLibraryCard(id, rails = ["watchlist", "mylist"]) {
  const sel = rails.map((r) => `[data-rail="${r}"] .mc`).join(", ");
  document.querySelectorAll(sel).forEach((c) => {
    if (c.dataset.id !== id) return;
    const box = c.parentElement;
    c.remove();
    if (box?.classList.contains("car") && !box.children.length) {
      const wrap = box.closest(".rail");
      if (box.previousElementSibling?.classList.contains("rh")) box.previousElementSibling.remove();
      box.remove(); wrap?.remove();
    }
  });
}
// Remove a title's cards from the current page in place (Not
// Interested from Home/Discover) without a rerender/scroll jump.
function dropCards(id) {
  document.querySelectorAll(".mc").forEach((c) => {
    if (normHistId(c.dataset.id) !== normHistId(id)) return;
    const box = c.parentElement;
    c.remove();
    if (box?.classList.contains("car") && !box.children.length) {
      const wrap = box.closest(".rail");
      if (box.previousElementSibling?.classList.contains("rh")) box.previousElementSibling.remove();
      box.remove(); wrap?.remove();
    }
  });
}
// v1.8.59: the enlarged card's own caption. His reference shows, below
// the bigger artwork: the title, one meta line (year, episode count,
// quality tag, score) and one short ellipsised line of the catalogue's
// overview — the same field the details page reads, never a provider's
// text. It is rendered only for a card in a row (o.inRail) and drawn
// over the resting caption, so the card's box and every neighbour stay
// exactly where they were.
function knownQuality(item) {
  if (!item?.id) return "";
  // Evidence only: the quality that actually played this title, or the
  // best one already found for it — this session's candidates, or the
  // discovery metadata kept for the last day. No evidence, no tag.
  const key = workKey(item, null);
  const played = Number(rememberedEntry(item, null)?.quality) || 0;
  const found = candidateCache.get(key)?.candidates || [];
  const remembered = candMetaStore()[key]?.metadata || [];
  const q = Math.max(played,
    found.reduce((m, c) => Math.max(m, qNum(c)), 0),
    remembered.reduce((m, x) => Math.max(m, Number(x?.quality) || 0), 0));
  return q ? `${q}p` : "";
}
function hoverCaption(i) {
  const title = ["ar","eg"].includes(settings.lang) && i.ar_title ? i.ar_title : i.title;
  const eps = Number(i.episodesTotal)
    || (Array.isArray(i.episodes) ? i.episodes.length : 0);
  const meta = [i.year, eps ? t("episodesCount")(eps) : "",
    knownQuality(i), +i.rating > 0 ? "★ " + i.rating : ""].filter(Boolean)
    .map(String).join(" · ");
  const overview = String(i.overview || "").trim();
  return `<div class="hcap" aria-hidden="true"><b>${esc(title)}</b>${meta
    ? `<span>${esc(meta)}</span>` : ""}${overview
    ? `<p>${esc(overview)}</p>` : ""}</div>`;
}
function card(i, matchPct, o = {}) {
  // An untitled card is a clipped empty box, never a work: drop it
  // at the one place every card family is built.
  if (!allowedContent(i) || !String(i?.title || "").trim()) return "";
  // Only a real matchFor score (52..99) may show; anything else
  // (e.g. an array index leaking in via .map(card)) is hidden.
  if (!(matchPct >= 45 && matchPct <= 99)) matchPct = 0;
  const se = i._seasonEntry || null;
  // Derived entries share the parent id, so the parent's match
  // would repeat identically on every part card — misleading.
  if (se) matchPct = 0;
  let prog = latestProgress(i);
  // A season entry only carries its own season's resume point.
  if (se && prog?.label
      && !normEpLabel(prog.label).startsWith(`S${se.season} `)) prog = null;
  const seAttr = se ? ` data-season="${se.season}"` : "";
  // Normal portrait posters everywhere (user verdict on the
  // v1.7.4 wide backdrop cards: wants the normal posters).
  return `<div class="mc${o.rank ? " ranked" : ""}${o.inRail ? " hv" : ""}" tabindex="0" role="button" aria-label="${esc(["ar","eg"].includes(settings.lang) && i.ar_title ? i.ar_title : i.title)}" data-a="open" data-id="${esc(i.id)}" data-type="${esc(i.media_type)}"${seAttr}>
    ${o.rank ? `<span class="rank-num" aria-hidden="true">${o.rank}</span>` : ""}
    <div class="poster"><div class="media">${art(i)}</div>${matchPct ? `<span class="match-bdg">${t("matchPct")(matchPct)}</span>` : ""}${inWatched(i.id) ? `<span class="watched-bdg">${ic("eye")}${t("watchedList")}</span>` : ""}<div class="po"><div class="cbtns"><button class="cbtn" data-a="open" data-id="${esc(i.id)}" data-type="${esc(i.media_type)}"${seAttr} aria-label="${t("moreDetails")}" title="${t("moreDetails")}">${ic("chevD")}</button><button class="cbtn${inList(i.id) ? " on" : ""}" data-a="wl" data-id="${esc(i.id)}" aria-pressed="${inList(i.id)}" aria-label="${inList(i.id) ? t("inLib") : t("addLib")}" title="${inList(i.id) ? t("inLib") : t("addLib")}">${ic(inList(i.id) ? "check" : "plus")}</button><button class="cbtn play" data-a="watch" data-id="${esc(i.id)}"${seAttr} aria-label="${t("watchNow")}" title="${t("watchNow")}">${ic("play")}</button></div></div>${progressBar(prog)}</div>
    <div class="cap"><b title="${esc(["ar","eg"].includes(settings.lang) && i.ar_title ? i.ar_title : i.title)}">${esc(["ar","eg"].includes(settings.lang) && i.ar_title ? i.ar_title : i.title)}</b>${se ? `<small class="seq-line">${esc(se.relationKind === "sequel" && se.sequelOfSeason ? t("sequelToSeason")(se.sequelOfSeason) : t("originalSeason"))}</small>` : ""}<span>${prog
      ? `${t("resume")}${prog.label ? " · " + esc(prog.label) : ""} · ${fmtTime(prog.pos)}${prog.dur ? " · " + t("timeLeft")(fmtTime(Math.max(0, prog.dur - prog.pos))) : ""}`
      : se ? [i.year, t("season")(se.season), se.count ? t("episodesCount")(se.count) : ""].filter(Boolean).map(esc).join(" · ")
      : [i.year, kindLabel(i)].filter(Boolean).map(esc).join(" · ")}</span></div>${o.inRail ? hoverCaption(i) : ""}</div>`;
}
// Scene bookmark card (Library + Details): frame, moment, note.
function bookmarkCard(b) {
  if (!allowedContent(b?.item)) return "";
  const img = b.frame || b.item?.backdrop_url || b.item?.poster_url;
  return `<div class="bmk" tabindex="0" role="button" data-a="bm-play" data-id="${esc(b.id)}">
    <div class="bmk-th">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : ""}
      <span class="bmk-time">${fmtTime(b.time)}</span><span class="pl2">${ic("play")}</span></div>
    <div class="bmk-tx"><b>${esc(b.item?.title || "")}</b>
      <small>${b.episode ? esc(b.episode.label) + (b.episode.name ? " · " + esc(b.episode.name) : "") : kindLabel(b.item || {})}</small>
      ${b.note ? `<p>${esc(b.note)}</p>` : ""}</div>
    <button class="ib" data-a="bm-del" data-id="${esc(b.id)}" aria-label="${t("remove")}" title="${t("remove")}">${ic("trash")}</button></div>`;
}
const bookmarksHtml = (list) => {
  const visible = (list || []).filter((b) => allowedContent(b.item));
  return visible.length
    ? `<div class="bmk-grid">${visible.map(bookmarkCard).join("")}</div>` : "";
};
const uniqItems = (items) => ORCH
  ? ORCH.dedupeMedia((items || []).filter((i) => i?.id))
  : (() => { const seen = new Set();
      return (items || []).filter((i) => i?.id && !seen.has(normHistId(i.id)) && seen.add(normHistId(i.id))); })();
const hideNotInt = (items) => { const hide = notIntIds();
  return hide.size ? items.filter((i) => !hide.has(normHistId(i.id))) : items; };
const Grid = (items, rail, showHidden = false) => `<div class="grid"${rail ? ` data-rail="${rail}"` : ""}>${catalogEntries(uniqItems(filterContent(showHidden ? items : hideNotInt(items)))).map((i) => card(i)).join("")}</div>`;
// Rail arrows tell the truth: Previous is disabled at the start,
// Next at the end, both when everything fits. RTL scrollLeft runs
// negative in Chromium, so progress is measured by magnitude.
function syncCarArrows(car) {
  const rh = car?.closest("section,.sec");
  if (!rh) return;
  const max = car.scrollWidth - car.clientWidth;
  const pos = Math.abs(car.scrollLeft);
  const prev = rh.querySelector('[data-a="car"][data-d="-1"]');
  const next = rh.querySelector('[data-a="car"][data-d="1"]');
  if (prev) prev.disabled = max <= 4 || pos <= 4;
  if (next) next.disabled = max <= 4 || pos >= max - 4;
}
const syncAllCarArrows = (root = document) =>
  root.querySelectorAll(".car,.cast").forEach(syncCarArrows);
document.addEventListener("scroll", (e) => {
  if (e.target?.classList?.contains("car") || e.target?.classList?.contains("cast"))
    syncCarArrows(e.target);
}, { capture: true, passive: true });
// Poster scroll (his screenshots): the floating top bar is
// transparent over the hero, but grid posters/genre chips used to
// scroll UNDER it and collide with the logo, nav pill and search.
// Past a small offset the bar goes solid (theme bg, no blur) so
// content passes behind a clean header; back at the top it is
// transparent over the hero again.
let topBarScrolled = false;
const syncTopBar = () => {
  const on = ($("#view")?.scrollTop || 0) > 24;
  if (on === topBarScrolled) return;
  topBarScrolled = on;
  document.body.classList.toggle("view-scrolled", on);
};
document.addEventListener("scroll", (e) => {
  if (e.target?.id === "view") syncTopBar();
}, { capture: true, passive: true });
// One rail-card contract, shared by Carousel and Home's rail
// budget so filtered rows never consume a slot or block a later rail.
const railCardOk = (i) => !!String(i?.title || "").trim()
  && yearNum(i) > 0
  && !!(i.poster_url || i.poster_alt_url || i.backdrop_url
    || (!i._seasonEntry && /tt\d+/.test(String(i.id || ""))));
function Carousel(title, items, o = {}) {
  items = uniqItems(filterContent(o.showHidden ? items : hideNotInt(items)));
  // Derived part-entries (named season with its own identity) are
  // added beside the parent; Continue Watching opts out (it points
  // at one specific episode, not at a part entry).
  if (!o.noExpand) items = catalogEntries(items);
  // Every rail card carries a name, a year and real artwork of its
  // own. Untitled/year-less/art-less rows (merged history/catalogue
  // leftovers) rendered as empty Top-rated posters and clipped
  // untitled cards; a derived season entry must bring its OWN
  // poster, never borrow the parent's through the tt id.
  items = items.filter(railCardOk);
  items = items.slice(0, o.cap || 8); // ultra-light cap
  if (!items.length) return "";
  // Netflix-style row: heading with an explore link that reveals on
  // hover, and full-height edge arrows over the row itself (not
  // small buttons in the header) so paging feels like the row.
  return `<section class="rail${o.ranked ? " rail-ranked" : ""}"><div class="rh"><div><h2>${esc(title)}</h2>${o.sub ? `<span class="rsub">${esc(o.sub)}</span>` : ""}</div><div class="ra">
    ${o.all ? `<button class="btn g sm explore" data-a="nav" data-to="${o.all}"${o.cat ? ` data-cat="${o.cat}"` : ""}${o.genre ? ` data-genre="${esc(o.genre)}"` : ""}>${t("seeAll")} <span class="flip">${ic("chevR")}</span></button>` : ""}
    </div></div>
    <div class="car-wrap"><button class="car-arrow prev" data-a="car" data-d="-1" aria-label="Previous"><span class="flip">${ic("chevL")}</span></button>
    <div class="car rail-car"${o.rail ? ` data-rail="${o.rail}"` : ""}>${items.map((i, k) => card(i, o.match?.get(i.id), o.ranked ? { ...o, rank: k + 1, inRail: true } : { ...o, inRail: true })).join("")}</div>
    <button class="car-arrow next" data-a="car" data-d="1" aria-label="Next"><span class="flip">${ic("chevR")}</span></button></div></section>`;
}
const Empty = (icon, h, p, btn = "") => `<div class="es"><div class="ei">${ic(icon)}</div><h3>${esc(h)}</h3><p>${esc(p)}</p>${btn}</div>`;
let lastToast = { msg: "", family: "", at: 0 };
function toast(msg, icon = "check") {
  // Coalesce identical and same-family status toasts. Server
  // switching/search/failure used to arrive as a stream of messages
  // asking about servers/sources; the player shell already shows
  // live progress, so one quiet status is enough.
  const now = Date.now();
  const family = ORCH?.toastFamily ? ORCH.toastFamily(msg) : msg;
  if (ORCH?.shouldShowToast
      ? !ORCH.shouldShowToast(msg, lastToast, now)
      : msg === lastToast.msg && now - lastToast.at < 4000) return;
  lastToast = { msg, family, at: now };
  uiCue(icon === "alert" ? "error"
    : icon === "download" ? "downloadDone"
    : icon === "bookmark" || icon === "heart" ? "place" : "success");
  logEvent("toast: " + msg);
  const el = document.createElement("div");
  el.className = "toast"; el.setAttribute("role", "status");
  el.title = t("dismiss") || "";
  el.innerHTML = ic(icon) + esc(msg);
  const box = $("#toasts");
  while (box.children.length >= 3) box.firstElementChild?.remove();
  box.appendChild(el);
  // A toast is read at the user's pace: hovering holds it, a click
  // dismisses it now instead of waiting out the timer.
  let timer = null;
  const dismiss = () => { clearTimeout(timer);
    el.style.transition = "opacity .3s"; el.style.opacity = 0;
    setTimeout(() => el.remove(), 300); };
  const arm = () => { clearTimeout(timer);
    timer = setTimeout(dismiss, (settings.toastSec || 3) * 1000); };
  el.addEventListener("click", dismiss);
  el.addEventListener("mouseenter", () => clearTimeout(timer));
  el.addEventListener("mouseleave", arm);
  arm();
}
let modalReturnFocus = null;
let modalItem = null; // content a modal is about (adult-filter close)
function modal(html, wide = false) {
  closeModal(true);
  uiCue("open");
  modalReturnFocus = document.activeElement;
  const s = document.createElement("div");
  s.className = "scrim"; s.id = "modal";
  s.innerHTML = `<div class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true" tabindex="-1">${html}</div>`;
  s.addEventListener("mousedown", (e) => { if (e.target === s) closeModal(); });
  // Keep Tab inside the dialog: focus must never wander to the
  // page behind the scrim while a modal is open.
  s.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const f = [...s.querySelectorAll("button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex]:not([tabindex='-1'])")]
      .filter((el) => el.offsetParent !== null);
    if (!f.length) { e.preventDefault(); return; }
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === s.firstElementChild)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  $("#layer").appendChild(s);
  const dlg = s.firstElementChild;
  const heading = dlg.querySelector("h3,h2")?.textContent?.trim();
  if (heading) dlg.setAttribute("aria-label", heading);
  dlg.focus({ preventScroll: true });
}
const closeModal = (keepFocus = false) => {
  const m = $("#modal"); if (!m) { modalItem = null; return; }
  modalItem = null;
  if (!keepFocus) uiCue("close");
  m.remove();
  // Hand focus back to whatever opened the dialog (unless a new
  // modal is replacing this one, which sets its own target).
  if (!keepFocus && modalReturnFocus?.isConnected) modalReturnFocus.focus?.({ preventScroll: true });
  if (!keepFocus) modalReturnFocus = null;
};
let confirmCb = null;
function confirmDlg(title, body, ok, cb) {
  if (settings.confirmDestructive === false) { cb(); return; }
  confirmCb = cb;
  modal(`<h3>${esc(title)}</h3><p>${esc(body)}</p><div class="ma">
    <button class="btn s" data-a="close">${t("cancel")}</button>
    <button class="btn d" data-a="confirm">${esc(ok)}</button></div>`);
}
function shortcuts() {
  const row = (l, k) => `<span>${l}</span><kbd>${k}</kbd>`;
  modal(`<h3>${t("keysTitle")}</h3><p>${t("keysBody")}</p><dl class="shl">
    ${row(t("kSearch"),"Ctrl K")}${row(t("kSidebar"),"Ctrl B")}${row(t("kBack"),"Esc")}
    ${row(t("kPlay"),"Space / K")}${row(`${t("kSeek")} · ${t("secondsUnit")(settings.seekStep)}`,"← → / J L")}${row(t("kVolume"),"↑ ↓")}${row(t("kMute"),"M")}${row(t("kFull"),"F")}
    ${row(t("kSkip"),"S")}${row(t("kNextEp"),"N")}${row(t("kPrevEp"),"Shift N")}${row(t("kBookmark"),"B")}${row(t("kSpeed"),"[ ]")}${row(t("kPip"),"P")}${row(t("kPanel"),"?")}
    </dl><div class="ma"><button class="btn p" data-a="close">${t("gotIt")}</button></div>`);
}

// ---------- personalization: affinity, recommendations, taste, wrapped ----------
// Everything below is computed from real local signals only: watch
// history (with timestamps), exact resume progress, finished-session
// log, My List, favorites and scene bookmarks. No fake percentages:
// a Match % is a fixed formula over normalized affinities (see
// matchFor), and rows/pages simply do not render without signals.
const reducedMotion = () => settings.reducedMotion === "on" ? true
  : settings.reducedMotion === "off" ? false
  : !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
// v1.8.134 visible lite mode (owner: "literally nothing changed,
// UI very heavy" on Core 2 Duo + software rendering). Few cores
// or software rendering = lite: smaller hero, no hero rotation,
// no hover lift, no spoiler blur filter, offscreen rails/cards
// skipped by content-visibility, no artwork quality upgrades,
// no ambient crossfade. A change he can SEE and feel, not a
// token tweak. GPU rendering on a many-core machine stays full.
const liteMode = () => {
  const cores = navigator.hardwareConcurrency || 4;
  return cores <= 2 || (cores <= 4 && !settings.gpuAccel);
};
// ---------- PS5 layer: ambient tint + interface sounds (v1.8.90) ----------
// Ambient: the room takes the focused work's colour. Two stacked
// washes crossfade opacity only; the colour is the work's designed
// placeholder palette (phGrad) — zero image decode, no CORS risk.
// Honest limit: it approximates the artwork, it is not sampled
// from the poster pixels.
let ambFlip = false, ambTitle = "", ambTimer = null;
function setAmbient(title) {
  if (liteMode() || !title || title === ambTitle) return;
  const a = $("#amb-a"), b = $("#amb-b");
  if (!a || !b) return;
  ambTitle = title;
  const next = ambFlip ? a : b, prev = ambFlip ? b : a;
  ambFlip = !ambFlip;
  next.style.setProperty("--amb", phGrad(title)[0]);
  next.classList.add("on");
  prev.classList.remove("on");
}
const setAmbientSoon = (title) => {
  clearTimeout(ambTimer);
  ambTimer = setTimeout(() => setAmbient(title), 120);
};
// PS5 dynamic focus backdrop (v1.8.124): browsing focus paints the
// focused work's own backdrop behind the page, crossfaded. Small
// candidate only, debounced so scanning a rail does not decode a
// backdrop per card; browsing views only, never over the player.
let fbgFlip = false, fbgId = "", fbgTimer = null;
function setFocusBackdrop(item) {
  if (liteMode()) return; // full-viewport crossfade in software
  if (!item || item.id === fbgId) return;
  if (!NAV.some(([k]) => k === view)) return;
  const url = artCandidates(item, true)[0];
  if (!url) return;
  const a = $("#fbg-a"), b = $("#fbg-b");
  if (!a || !b) return;
  fbgId = item.id;
  const next = fbgFlip ? a : b, prev = fbgFlip ? b : a;
  fbgFlip = !fbgFlip;
  next.style.backgroundImage = `url("${url.replace(/"/g, "%22")}")`;
  next.classList.add("on");
  prev.classList.remove("on");
}
const setFocusBackdropSoon = (item) => {
  clearTimeout(fbgTimer);
  fbgTimer = setTimeout(() => setFocusBackdrop(item), 350);
};
// Interface sounds (v1.8.91): CC0 pack tracks embedded in
// ui-sounds.js, PS5-style processing (playbackRate ~1.1, soft
// tail, alternating pan on move) — Mostafa approved the pack
// demo and asked for more tracks; synthesized cues were
// rejected and removed. Silent while the player is open
// except warning/error; settings.uiSounds turns it all off.
let uiCueAt = 0, uiMoveAt = 0, uiSoundsLoading = false;
let uiSoundsTimer = 0;
function scheduleUiSounds() {
  if (window.MIVO_UI_SOUNDS || uiSoundsLoading || uiSoundsTimer) return;
  const load = () => { uiSoundsTimer = 0; ensureUiSounds(); };
  uiSoundsTimer = (window.requestIdleCallback
    ? requestIdleCallback(load, { timeout: 4000 })
    : setTimeout(load, 2500));
}
function ensureUiSounds() {
  if (window.MIVO_UI_SOUNDS || uiSoundsLoading) return;
  uiSoundsLoading = true;
  const sc = document.createElement("script");
  sc.src = "ui-sounds.js"; sc.async = true;
  document.head.appendChild(sc);
}
function uiCue(kind, force) {
  // v1.8.137: never parse the 328K sound pack on the click path
  // (first click hung / was ignored on 2 cores); idle-load below.
  if (!window.MIVO_UI_SOUNDS) scheduleUiSounds();
  if (settings.uiSounds === false) return;
  const playerOpen = $("#player")?.classList.contains("show");
  if (playerOpen && kind !== "warning" && kind !== "error") return;
  const now = Date.now();
  if (kind === "move") {
    if (now - uiMoveAt < 70) return;
    uiMoveAt = now;
  }
  // Open/close are never swallowed by a preceding select cue.
  if (!force && now - uiCueAt < 45
      && !["warning", "error", "open", "close"].includes(kind)) return;
  uiCueAt = now;
  try { window.MIVO_UI_SOUNDS?.play(kind); }
  catch { /* sound is decoration, never a failure */ }
}
// Directional focus (arrows + gamepad): nearest focusable in the
// pressed visual direction, by rect centres. Physical direction
// in both LTR and RTL — the left key moves focus left on screen,
// which is also "next" in an RTL row.
function moveFocus(dir) {
  // Scope: an open modal owns focus; otherwise the page plus the
  // top chrome (search/profile/back) and nav pill are reachable.
  const modalEl = $("#modal") || $("#trl");
  const roots = modalEl ? [modalEl]
    : [$("#view"), $("#top"), $("#side")].filter(Boolean);
  if (!roots.length) return false;
  const els = roots.flatMap((r) => [...r.querySelectorAll(
    "button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex='0']")])
    .filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0
        && el.offsetParent !== null
        && !el.closest("[hidden],[aria-hidden='true'],.car-arrow,.po");
    });
  if (!els.length) return false;
  const cur = els.includes(document.activeElement)
    ? document.activeElement : null;
  if (!cur) {
    const first = els.find((el) => el.classList.contains("mc")) || els[0];
    first.focus({ preventScroll: true });
    first.scrollIntoView({ block: "nearest", inline: "nearest" });
    uiCue("move");
    return true;
  }
  const c = cur.getBoundingClientRect();
  const cx = c.left + c.width / 2, cy = c.top + c.height / 2;
  let best = null, bestScore = Infinity;
  for (const el of els) {
    if (el === cur || cur.contains(el) || el.contains(cur)) continue;
    const r = el.getBoundingClientRect();
    const dx = (r.left + r.width / 2) - cx;
    const dy = (r.top + r.height / 2) - cy;
    const primary = dir === "left" ? -dx : dir === "right" ? dx
      : dir === "up" ? -dy : dy;
    if (primary < 8) continue;
    const score = primary
      + Math.abs(dir === "left" || dir === "right" ? dy : dx) * 2.5;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  if (!best) return false;
  best.focus({ preventScroll: true });
  best.scrollIntoView({ block: "nearest", inline: "nearest" });
  uiCue("move");
  const cardItem = best.dataset?.id ? byId(best.dataset.id) : null;
  if (cardItem) { setAmbientSoon(cardItem.title); setFocusBackdropSoon(cardItem); }
  return true;
}

const runtimeMin = (i) => {
  const s = String(i?.runtime || "");
  let m = s.match(/(\d+)\s*h(?:\s*(\d+))?/i);
  if (m) return +m[1] * 60 + (+m[2] || 0);
  m = s.match(/(\d+)\s*(?:min|m\b)/i);
  if (m) return +m[1];
  m = s.match(/^\s*(\d+)\s*$/);
  return m ? +m[1] : 0;
};
// Expected runtime for wrong-work duration evidence: an exact
// per-episode runtime when enrichment supplied one, else the
// show/movie runtime. exactRuntime tightens the long-side bound.
function expectedRuntimeFor(item, episode) {
  const exact = runtimeMin({ runtime: episode?.runtime });
  return { expectedMin: exact || runtimeMin(item),
    exactRuntime: !!exact, episode: !!episode };
}
const eraOf = (i) => { const y = yearNum(i); return y ? Math.floor(y / 10) * 10 : 0; };
const ERA_AR = { 1950: "الخمسينيات", 1960: "الستينيات", 1970: "السبعينيات",
  1980: "الثمانينيات", 1990: "التسعينيات", 2000: "الألفينيات",
  2010: "العقد الثاني", 2020: "العشرينيات" };
const eraLabel = (e) => ["ar","eg"].includes(settings.lang) ? (ERA_AR[e] || String(e)) : `${e}s`;
const GENRE_AR = { Action: "أكشن", Adventure: "مغامرات", Animation: "رسوم متحركة",
  Biography: "سيرة ذاتية", Comedy: "كوميديا", Crime: "جريمة", Documentary: "وثائقي",
  Drama: "دراما", Family: "عائلي", Fantasy: "فانتازيا", History: "تاريخي",
  Horror: "رعب", Music: "موسيقى", Musical: "موسيقي", Mystery: "غموض",
  Romance: "رومانسي", "Sci-Fi": "خيال علمي", Sport: "رياضة", Sports: "رياضة", Thriller: "إثارة",
  Fantasy: "فانتازيا", Psychological: "نفسي", "Slice of Life": "شريحة من الحياة",
  Seinen: "سينين", Shounen: "شونين", Isekai: "إيسيكاي", Mecha: "ميكا", Supernatural: "خارق للطبيعة",
  War: "حرب", Western: "غربي" };
const genreLabel = (g) => ["ar","eg"].includes(settings.lang) ? (GENRE_AR[g] || g) : g;
// AniList status enums are not display text (RELEASING read raw in
// the Discover filter); every value has a real label in both langs.
const animeStatusLabel = (x) => t({ RELEASING: "statusAiring",
  FINISHED: "statusFinished", NOT_YET_RELEASED: "statusUpcoming",
  CANCELLED: "statusCancelled", HIATUS: "statusHiatus" }[x] || "statusAll");
// v1.8.133: display status never leaks a raw enum (NOT_YET_RELEASED
// in his Dandadan frame). AniList enums map to labels; Cinemeta
// free-text status passes through title-cased, never "All".
const statusLabel = (x) => {
  if (!x) return "";
  const k = { RELEASING: "statusAiring", FINISHED: "statusFinished",
    NOT_YET_RELEASED: "statusUpcoming", CANCELLED: "statusCancelled",
    HIATUS: "statusHiatus" }[x];
  if (k) return t(k);
  return String(x).replace(/_/g, " ").toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
};
const sourceLabel = (x) => x ? String(x).replace(/_/g, " ").toLowerCase()
  .replace(/\b\w/g, (c) => c.toUpperCase()) : x;

// Merge every copy of a title we hold (catalog, list, favorites,
// history) so affinity uses the richest metadata available: catalog
// copies often lack cast/country, history copies carry full details.
function itemIndex() {
  const idx = new Map();
  const add = (i) => {
    if (!i?.id) return;
    const k = normHistId(i.id), prev = idx.get(k);
    if (!prev) { idx.set(k, { ...i, genres: [...(i.genres || [])] }); return; }
    prev.genres = [...new Set([...(prev.genres || []), ...(i.genres || [])])];
    if (isAdultItem(i)) { prev.adult = true; prev.isAdult = true; }
    for (const f of ["tags", "keywords", "categories"]) {
      const vals = [...(prev[f] || []), ...(i[f] || [])]
        .filter((x) => typeof x === "string" && x.trim());
      if (vals.length) prev[f] = [...new Set(vals)];
    }
    if (!prev.age_rating && i.age_rating) prev.age_rating = i.age_rating;
    for (const f of ["cast", "directors", "writers"])
      if (!(prev[f]?.length) && i[f]?.length) prev[f] = i[f];
    for (const f of ["title", "year", "rating", "overview", "country", "language",
      "runtime", "poster_url", "backdrop_url", "media_type"])
      if (!prev[f] && i[f]) prev[f] = i[f];
  };
  allItems.forEach(add); myList().forEach(add); favs().forEach(add);
  watchedItems().forEach(add); notIntList().forEach((e) => add(e.item));
  historyList().forEach((h) => add(h.item));
  bookmarksList().slice(0, 100).forEach((b) => add(b.item));
  return idx;
}
const enrich = (idx, i) => idx.get(normHistId(i?.id)) || i;

// Weighted signal per title. History dominates (recency-decayed,
// capped so one binged series cannot drown everything), favorites and
// bookmarks are explicit taste, My List is intent, progress/finishing
// shows how much was actually enjoyed.
function signalTitles(idx) {
  const sig = new Map();
  const get = (item) => {
    const k = normHistId(item.id);
    if (!sig.has(k)) sig.set(k, { item: enrich(idx, item), w: 0, histW: 0,
      watched: false, eps: new Set(), lastAt: 0, finished: false, ratio: 0 });
    return sig.get(k);
  };
  const now = Date.now();
  for (const h of historyList()) {
    const s = get(h.item);
    s.watched = true;
    s.lastAt = Math.max(s.lastAt, h.at || 0);
    if (h.item.episode_label) s.eps.add(normEpLabel(h.item.episode_label));
    const ageDays = Math.max(0, (now - (h.at || now)) / 86400000);
    s.histW = Math.min(4, s.histW + 0.55 + 0.45 * Math.exp(-ageDays / 90));
  }
  for (const e of Object.values(progressStore())) {
    if (!e.id || !(e.dur > 0)) continue;
    const s = get({ id: e.id });
    s.ratio = Math.max(s.ratio, Math.min(1, e.pos / e.dur));
  }
  for (const e of watchLog()) if (e.done && e.id) get({ id: e.id }).finished = true;
  const bmCount = new Map();
  for (const b of bookmarksList().slice(0, 100))
    if (b.item?.id) bmCount.set(normHistId(b.item.id),
      (bmCount.get(normHistId(b.item.id)) || 0) + 1);
  for (const s of sig.values()) {
    s.w = s.histW + s.ratio * 1.2 + (s.finished ? 1.5 : 0)
      + Math.min(3, bmCount.get(normHistId(s.item.id)) || 0) * 0.8;
  }
  for (const i of favs()) get(i).w += 3;
  for (const i of myList()) get(i).w += 1.2;
  for (const i of watchedItems()) { const s = get(i); s.w += 2.5; s.watched = true; }
  // Explicit status is the cleanest taste signal there is.
  const statusW = { watching: 2.2, completed: 2.5, planning: 1.2, hold: 0.4 };
  for (const storeObj of [animeLibStore(), workStatusStore()])
    for (const e of Object.values(storeObj)) {
      if (!e?.item?.id || !statusW[e.status]) continue;
      get(e.item).w += statusW[e.status];
    }
  // Abandonment: started long ago, barely progressed, never
  // finished — that title's flavour is a negative signal, not a
  // recommendation seed.
  for (const s of sig.values()) {
    const ageDays = s.lastAt ? (now - s.lastAt) / 86400000 : 0;
    if (s.watched && !s.finished && s.ratio > 0 && s.ratio < 0.25 && ageDays > 30)
      s.w -= 1.5;
  }
  // Not Interested / Dropped titles never feed recommendations
  // positively; affinity() reads them as negative taste instead.
  for (const e of notIntList()) sig.delete(normHistId(e.item.id));
  if (contentFilterOn())
    for (const [k, s] of sig) if (!allowedContent(s.item)) sig.delete(k);
  for (const storeObj of [animeLibStore(), workStatusStore()])
    for (const e of Object.values(storeObj))
      if (e?.item?.id && e.status === "dropped") sig.delete(normHistId(e.item.id));
  return sig;
}

function affinity() {
  const idx = itemIndex();
  const sig = signalTitles(idx);
  const usable = [...sig.values()].filter((s) => s.w > 0
    && (s.item.genres?.length || s.item.cast?.length || s.item.country));
  const maps = { genre: new Map(), era: new Map(), country: new Map(),
    cast: new Map(), director: new Map(), type: new Map() };
  const bump = (map, key, label, w) => {
    if (!key || !(w > 0)) return;
    const e = map.get(key) || { key, label, raw: 0 };
    e.raw += w; map.set(key, e);
  };
  for (const s of usable) {
    const i = s.item, gs = i.genres || [];
    for (const g of gs) bump(maps.genre, normGenre(g), g, s.w / Math.sqrt(gs.length));
    if (eraOf(i)) bump(maps.era, eraOf(i), eraLabel(eraOf(i)), s.w);
    if (i.country) bump(maps.country, i.country.toLowerCase(), i.country, s.w);
    (i.cast || []).slice(0, 5).forEach((c) =>
      bump(maps.cast, c.trim().toLowerCase(), c, s.w * 0.5 / Math.sqrt(Math.min(5, i.cast.length))));
    (i.directors || []).slice(0, 2).forEach((d) =>
      bump(maps.director, d.trim().toLowerCase(), d, s.w * 0.6));
    if (i.media_type) bump(maps.type, i.media_type, i.media_type, s.w);
  }
  for (const c of visibleFavChars())
    bump(maps.cast, c.name.trim().toLowerCase(), c.name, 2.5);
  // Negative taste: genres/cast of Not Interested + Dropped works
  // push similar titles DOWN in matchFor instead of merely being
  // absent from the positive signal.
  const neg = { genre: new Map(), cast: new Map() };
  const negItems = [...notIntList().map((e) => e.item),
    ...[animeLibStore(), workStatusStore()].flatMap((o) =>
      Object.values(o).filter((e) => e?.status === "dropped").map((e) => e.item))];
  for (const raw of negItems) {
    if (!raw?.id || !allowedContent(enrich(idx, raw))) continue;
    const i = enrich(idx, raw), gs = i.genres || [];
    for (const g of gs) bump(neg.genre, normGenre(g), g, 1 / Math.sqrt(gs.length || 1));
    (i.cast || []).slice(0, 5).forEach((c) =>
      bump(neg.cast, c.trim().toLowerCase(), c, 0.5));
  }
  for (const map of Object.values(neg)) {
    const max = Math.max(1, ...[...map.values()].map((e) => e.raw));
    for (const e of map.values()) e.norm = e.raw / max;
  }
  const sorted = {};
  for (const [name, map] of Object.entries(maps)) {
    const arr = [...map.values()].sort((a, b) => b.raw - a.raw);
    const max = arr[0]?.raw || 1, total = arr.reduce((n, e) => n + e.raw, 0) || 1;
    for (const e of arr) { e.norm = e.raw / max; e.share = e.raw / total; }
    sorted[name] = arr;
    maps[name] = new Map(arr.map((e) => [e.key, e]));
  }
  return { idx, sig, maps, neg, sorted, signals: usable.length,
    ready: usable.length >= 2 && sorted.genre.length > 0 };
}

// Match %: weighted mean of the candidate's normalized affinities
// over the components the candidate actually has metadata for
// (genre .45, cast .18, era .15, country .12, director .05, type
// .05). The shown percentage is the score itself (ORCH.honestMatch);
// the old 52..99 mapping claimed 60% for a 0.18 score. No genre
// metadata or a title already in his signals = no match claim.
function matchFor(item, aff) {
  if (!aff?.ready || !item) return null;
  if (aff.sig?.has(normHistId(item.id))) return null;
  const i = enrich(aff.idx, item);
  if (!i.genres?.length) return null;
  const parts = [];
  const avg = (vals) => vals.reduce((a, b) => a + b, 0) / vals.length;
  if (i.genres?.length) parts.push([0.45,
    avg(i.genres.map((g) => aff.maps.genre.get(normGenre(g))?.norm || 0))]);
  if (i.cast?.length) parts.push([0.18,
    avg(i.cast.slice(0, 5).map((c) => aff.maps.cast.get(c.trim().toLowerCase())?.norm || 0))]);
  if (eraOf(i)) parts.push([0.15, aff.maps.era.get(eraOf(i))?.norm || 0]);
  if (i.country) parts.push([0.12, aff.maps.country.get(i.country.toLowerCase())?.norm || 0]);
  if (i.directors?.length) parts.push([0.05,
    Math.max(...i.directors.map((d) => aff.maps.director.get(d.trim().toLowerCase())?.norm || 0))]);
  if (i.media_type) parts.push([0.05, aff.maps.type.get(i.media_type)?.norm || 0]);
  if (!parts.length) return null;
  const wSum = parts.reduce((n, [w]) => n + w, 0);
  let score = parts.reduce((n, [w, v]) => n + w * v, 0) / wSum;
  if (aff.neg) {
    const negGenre = i.genres?.length
      ? avg(i.genres.map((g) => aff.neg.genre.get(normGenre(g))?.norm || 0)) : 0;
    const negCast = i.cast?.length
      ? avg(i.cast.slice(0, 5).map((c) => aff.neg.cast.get(c.trim().toLowerCase())?.norm || 0)) : 0;
    score -= 0.3 * negGenre + 0.15 * negCast;
  }
  const pct = ORCH?.honestMatch ? ORCH.honestMatch(score)
    : (score >= 0.45 ? Math.min(99, Math.round(score * 100)) : null);
  return pct ? { score, pct } : null;
}

function topPicks(aff, exclude, limit = 14) {
  if (!aff.ready) return [];
  const seen = new Set();
  const pool = filterContent(allItems).slice(0, 300)
    .filter((i) => i.genres?.length && !exclude.has(normHistId(i.id))
      && !seen.has(normHistId(i.id)) && seen.add(normHistId(i.id)))
    .map((i) => ({ i, m: matchFor(i, aff) }))
    .filter((x) => x.m)
    .map((x) => ({ ...x, rel: x.m.score + ratingNum(x.i) / 200 }))
    .sort((a, b) => b.rel - a.rel)
    .slice(0, Math.max(limit * 3, limit));
  if (!ORCH?.mmrRerank) return pool.slice(0, limit);
  // MMR: relevance minus similarity (genre overlap, same franchise
  // stem, shared director) to already-picked titles, so Top Picks
  // is a spread of his taste, not one genre repeated 14 times.
  const sim = (a, b) => {
    const ga = new Set((a.i.genres || []).map(normGenre));
    const gb = new Set((b.i.genres || []).map(normGenre));
    const inter = [...ga].filter((g) => gb.has(g)).length;
    const jaccard = inter / Math.max(1, ga.size + gb.size - inter);
    const stem = (t) => String(t || "").toLowerCase().split(/[:\-]/)[0].trim();
    const franchise = stem(a.i.title) && stem(a.i.title) === stem(b.i.title) ? 0.6 : 0;
    const director = (a.i.directors || []).some((d) =>
      (b.i.directors || []).includes(d)) ? 0.3 : 0;
    return Math.min(1, jaccard * 0.7 + franchise + director);
  };
  return ORCH.mmrRerank(pool, (x) => x.rel, sim, { lambda: 0.72, limit });
}

// Two "Because you watched" rows from the most recent distinct
// watched titles that yield a genuinely similar row (rankSimilar's
// same-type / shared-genre rules), deduped against earlier rows.
function becauseRows(aff, exclude) {
  const rows = [], seeds = new Set();
  for (const h of visibleHistory()) {
    if (rows.length >= 2) break;
    const k = normHistId(h.item.id);
    if (seeds.has(k)) continue;
    seeds.add(k);
    const seed = enrich(aff.idx, h.item);
    if (!seed.genres?.length) continue;
    const items = rankSimilar(seed, filterContent(allItems).slice(0, 300), 30)
      .filter((i) => !exclude.has(normHistId(i.id))).slice(0, 14);
    if (items.length < 5) continue;
    items.forEach((i) => exclude.add(normHistId(i.id)));
    rows.push({ seed, items });
  }
  return rows;
}
const matchMap = (aff, items) => new Map(items
  .map((i) => [i.id, matchFor(i, aff)?.pct]).filter(([, p]) => p));

// ---------- viewing statistics (Taste DNA + Wrapped) ----------
// Seconds watched: finished/in-progress sessions use the real logged
// position; legacy history without a session log falls back to a
// runtime estimate (85% of runtime, or a 45/105-minute default) and
// is flagged so the UI can label it an estimate.
function watchStats(entries, aff) {
  entries = (entries || []).filter((h) =>
    allowedContent(enrich(aff.idx, h.item)));
  const logByKey = new Map();
  for (const e of watchLog()) {
    const prev = logByKey.get(e.k);
    if (!prev || (e.pos || 0) > (prev.pos || 0)) logByKey.set(e.k, e);
  }
  const prog = progressStore();
  let seconds = 0, estimated = 0, episodes = 0;
  const titles = new Map(), days = new Set(), weekdays = Array(7).fill(0),
    buckets = [0, 0, 0, 0], genreRaw = new Map();
  for (const h of entries) {
    const i = enrich(aff.idx, h.item), k = histKey(h), id = normHistId(i.id);
    const isEp = !!h.item.episode_label;
    if (isEp) episodes++;
    const log = logByKey.get(k), pr = prog[k];
    let sec = 0;
    if (log?.done && log.dur > 0) sec = log.dur;
    else if (log?.pos > 0) sec = log.pos;
    else if (pr?.pos > 0) sec = pr.pos;
    else {
      sec = (runtimeMin(i) || (isEp ? 45 : 105)) * 60 * 0.85;
      estimated++;
    }
    seconds += sec;
    if (h.at) {
      const d = new Date(h.at);
      days.add(d.toDateString()); weekdays[d.getDay()]++;
      buckets[d.getHours() < 6 ? 3 : d.getHours() < 12 ? 0 : d.getHours() < 18 ? 1 : 2]++;
    }
    for (const g of i.genres || [])
      genreRaw.set(g, (genreRaw.get(g) || 0) + 1 / Math.sqrt(i.genres.length));
    const s = aff.sig.get(id);
    const cur = titles.get(id) || { item: i, eps: 0, sessions: 0, score: 0 };
    cur.sessions++; if (isEp) cur.eps++;
    cur.score = cur.sessions + cur.eps * 0.5
      + (s?.finished ? 2 : 0) + (inFavs(i.id) ? 2 : 0)
      + Math.min(3, bookmarksFor(i).length) + (s?.ratio || 0);
    titles.set(id, cur);
  }
  const finished = [...logByKey.values()].filter((e) => e.done
    && entries.some((h) => histKey(h) === e.k)).length;
  const inProgress = entries.filter((h) => prog[histKey(h)]?.pos > 0).length;
  // Current streak: consecutive days with a session, ending today or
  // yesterday (a streak is not broken until a full day is missed).
  let streak = 0;
  const cursor = new Date(); cursor.setHours(0, 0, 0, 0);
  if (!days.has(cursor.toDateString())) cursor.setDate(cursor.getDate() - 1);
  while (days.has(cursor.toDateString())) { streak++; cursor.setDate(cursor.getDate() - 1); }
  const genres = [...genreRaw.entries()].map(([label, raw]) => ({ label, raw }))
    .sort((a, b) => b.raw - a.raw);
  const gMax = genres[0]?.raw || 1;
  genres.forEach((g) => { g.norm = g.raw / gMax; });
  return { seconds, hours: seconds / 3600, estimated, episodes,
    sessions: entries.length, titles: titles.size,
    topTitles: [...titles.values()].sort((a, b) => b.score - a.score),
    finished, inProgress,
    completion: finished + inProgress ? finished / (finished + inProgress) : null,
    streak, weekdays, buckets, genres, days: days.size };
}
const fmtHours = (h) => h >= 10 ? String(Math.round(h)) : (Math.round(h * 10) / 10).toString();

// Taste archetype from the dominant affinities — a label for the
// pattern, never a claim about the person beyond their viewing.
function archetype(aff) {
  const top = aff.sorted.genre[0];
  if (!top) return null;
  const share = (name) => aff.maps.genre.get(name)?.share || 0;
  const anime = share("animation");
  const seriesShare = aff.maps.type.get("series")?.share || 0;
  const classic = (aff.sorted.era[0]?.key || 9999) <= 1990;
  let key = "archEclectic";
  if (anime >= 0.34) key = "archAnime";
  else if (share("horror") + share("thriller") >= 0.4) key = "archThrill";
  else if (share("action") + share("adventure") >= 0.4) key = "archAction";
  else if (share("drama") + share("romance") >= 0.4) key = "archDrama";
  else if (share("comedy") >= 0.3) key = "archComedy";
  else if (share("sci-fi") + share("fantasy") >= 0.34) key = "archWorlds";
  else if (share("crime") + share("mystery") >= 0.34) key = "archCrime";
  else if (share("documentary") + share("history") + share("biography") >= 0.3) key = "archCurious";
  else if (classic) key = "archClassic";
  else if (seriesShare >= 0.72) key = "archBinge";
  return { key, label: t(key), classic, seriesShare };
}
let wrappedOff = 0; // 0 = current month, -1 = last month, ...
const wrappedMonth = () => {
  const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + wrappedOff);
  return d;
};
const monthEntries = (d) => historyList().filter((h) => {
  if (!h.at) return false;
  const x = new Date(h.at);
  return x.getFullYear() === d.getFullYear() && x.getMonth() === d.getMonth();
});
const monthLabel = (d) => d.toLocaleDateString(
  uiLocale(), { month: "long", year: "numeric" });

// ---------- views ----------
const railItems = (title) =>
  filterContent(home?.rails.find((r) => r.title === title)?.items || []);
let homePersonalToken = 0;

// Egyptian movies & series were missing from the catalogue rails
// (Cinemeta top/genre lists barely surface them). These ids were
// verified against Cinemeta meta (country: Egypt); artwork comes
// from metahub by id with the normal fallback chain, full details
// load on open, and Play hunts the Arabic sources like any title.
// No ratings are invented here — details fills the real one in.
const EGYPTIAN = [
  // [imdb, english title, arabic title, year, type]
  ["tt10935956","Kira & El Gin","كيرة والجن","2022","movie"],
  ["tt4840206","Sons of Rizk","ولاد رزق","2015","movie"],
  ["tt10151260","Sons of Rizk 2","ولاد رزق 2","2019","movie"],
  ["tt3461252","The Blue Elephant","الفيل الأزرق","2014","movie"],
  ["tt3957098","World War III","الحرب العالمية الثالثة","2014","movie"],
  ["tt2210441","Bittersweet","عسل أسود","2010","movie"],
  ["tt0107227","The Terrorism and the Kebab","الإرهاب والكباب","1992","movie"],
  ["tt0382010","Ellembi","اللمبي","2002","movie"],
  ["tt0328349","Sleepless Nights","سهر الليالي","2003","movie"],
  ["tt10443808","The Passage","الممر","2019","movie"],
  ["tt0417202","Tito","تيتو","2004","movie"],
  ["tt1459040","Ibrahim Labyad","إبراهيم الأبيض","2009","movie"],
  ["tt1764141","Cairo 678","678","2010","movie"],
  ["tt0425321","The Yacoubian Building","عمارة يعقوبيان","2006","movie"],
  ["tt8805486","El-Badlah","البدلة","2018","movie"],
  ["tt1423961","Morgan Ahmed Morgan","مرجان أحمد مرجان","2007","movie"],
  ["tt0424986","The Headmaster","الناظر","2000","movie"],
  ["tt0389340","Upper Egyptian in the American University","صعيدي في الجامعة الأمريكية","1998","movie"],
  ["tt0051390","Cairo Station","باب الحديد","1958","movie"],
  ["tt6968492","Kalabsh","كلبش","","series"],
  ["tt7302168","Raafat Al Haggan","رأفت الهجان","","series"],
  ["tt7962956","Al Helmeya Nights","ليالي الحلمية","","series"],
  ["tt3705688","El Mal We El Banon","المال والبنون","","series"],
  ["tt6221482","Nelly and Sherihan","نيللي وشريهان","2016","series"],
  ["tt3882622","Women's Jail","سجن النسا","","series"],
  ["tt5616368","El Saba Wassaya","السبع وصايا","","series"],
  ["tt5044186","Masrah Masr","مسرح مصر","","series"],
  ["tt12323880","Zelzal","زلزال","","series"],
];
const egyptianItems = (type) => EGYPTIAN.filter((e) => e[4] === type).map(([id, title, ar, year]) => ({
  id, title, ar_title: ar, year: year || null, media_type: type,
  kind: type === "series" ? "Series" : "Movie", rating: null, overview: null,
  poster_url: `https://images.metahub.space/poster/medium/${id}/img`,
  backdrop_url: `https://images.metahub.space/background/medium/${id}/img`,
  genres: [], cast: [], runtime: null, trailer_youtube_id: null, logo_url: null,
  directors: [], writers: [], country: "Egypt", language: "Arabic",
  awards: null, status: null, released: null, episodes: [] }));

function vHome() {
  const t0 = performance.now();
  renderLog(`home build start items=${allItems.length}`);
  // Hero: rotating carousel (several heroes that change, dots),
  // each slide the backdrop image with the work's name/logo over it. Up to 5 distinct titles
  // that actually have artwork — backdrop first, then poster — so a
  // slide never renders as an empty panel. If every candidate 404s,
  // art() walks backdrop -> poster -> logo -> constructed metahub
  // URLs and finally the designed placeholder. Only the visible
  // slide loads eager/high; hidden slides are lazy/low (Core 2 Duo).
  // A hero slide needs its own title, description and artwork —
  // an overview-only row rendered as an empty plate with the
  // description pushed out by the placeholder title.
  const heroPool = hideNotInt(filterContent(allItems).filter((i) =>
    i.overview && String(i.title || "").trim()
    && (i.backdrop_url || i.poster_url || i.poster_alt_url)));
  // Deterministic editorial ranking (artwork, metadata, rating,
  // recognition, freshness, taste) with genre/type diversity —
  // never just the first five rows the catalog happened to return.
  const preferredGenres = {};
  for (const i of [...visibleHistory().slice(0, 30).map((h) => h.item), ...favs().slice(0, 20)])
    for (const g of i?.genres || []) preferredGenres[g] = (preferredGenres[g] || 0) + 1;
  const spot = ORCH?.selectHeroes
    ? ORCH.selectHeroes(heroPool, { limit: 5, preferredGenres })
    : heroPool.slice(0, 5);
  const spotSeen = new Set(spot.map((i) => normHistId(i.id)));
  if (spot.length) spIdx = ((spIdx % spot.length) + spot.length) % spot.length;
  const hist = continueWatching(8);
  const visibleAll = filterContent(allItems);
  const notHero = visibleAll.filter((i) => !spotSeen.has(normHistId(i.id)));
  const byRating = [...notHero].filter((i) => ratingNum(i) > 0)
    .sort((a, b) => ratingNum(b) - ratingNum(a)).slice(0, 10);
  const recent = [...notHero].sort((a, b) => yearNum(b) - yearNum(a)).slice(0, 8);
  // Image with the work's name/logo over it (user correction: not
  // image-only): logo artwork or big title, meta, overview and big
  // Watch / Details / Library buttons. Clicking the image itself
  // still opens details; dots switch slides.
  const html = spot.length ? `<section class="spot spot-hero" id="spot" aria-roledescription="carousel">${spot.map((i, k) => `<div class="slide${k === spIdx ? " on" : ""}" aria-hidden="${k !== spIdx}"><button class="spot-img" data-a="open" data-id="${esc(i.id)}" data-type="${esc(i.media_type)}" aria-label="${esc(i.title)}" tabindex="${k === spIdx ? 0 : -1}">${art(i, true, k === spIdx, k !== spIdx)}</button><div class="shade"></div><div class="sc"><div class="tagrow"><span class="tag">${t("featured")}</span><span class="kind-tag">${kindLabel(i)}</span></div>${titleLogoHtml(i, k === spIdx)}${meta(i)}${i.overview ? `<p dir="auto">${esc(i.overview)}</p>` : ""}<div class="acts"><button class="btn p lg" data-a="watch" data-id="${esc(i.id)}">${ic("play")}${t("watchNow")}</button><button class="btn s lg" data-a="open" data-id="${esc(i.id)}" data-type="${esc(i.media_type)}">${ic("info")}${t("moreDetails")}</button><button class="btn s lg icon-only ${inList(i.id) ? "on" : ""}" data-a="wl" data-id="${esc(i.id)}" aria-pressed="${inList(i.id)}" aria-label="${inList(i.id) ? t("inLib") : t("addLib")}" title="${inList(i.id) ? t("inLib") : t("addLib")}">${ic(inList(i.id) ? "check" : "plus")}</button></div></div></div>`).join("")}${spot.length > 1 ? `<div class="spot-thumbs">${spot.map((i, k) => `<button data-a="spot" data-i="${k}" class="spot-thumb${k === spIdx ? " on" : ""}" aria-label="${esc(i.title)}"${k === spIdx ? ' aria-current="true"' : ""}><span class="spot-thumb-t" aria-hidden="true">${String(k + 1).padStart(2, "0")}</span><span class="spot-thumb-bar"><i></i></span></button>`).join("")}</div>` : ""}</section>` : "";
  // Personalized rows (affinity/picks/because/wrapped) are NOT built
  // in first paint: v0.6.0 defers them to idle time, chunked with
  // yields, into #home-personal. They were the heaviest synchronous
  // block in load() — affinity + watchStats re-walked history,
  // bookmarks and watchlog while the get_home timeout timer starved.
  const hasSignals = visibleHistory().length > 0
    || filterContent(favs()).length > 0
    || filterContent(watchedItems()).length > 0;
  // DOM budget: max 5 rails / 40 cards total. With signals, core
  // paints 3 rails and personal fills the other 2 after paint.
  // v1.5.8: hasSignals used to cut core to 3 rails, silently
  // hiding Movies/TV/Anime/Recent for anyone with history. All
  // core sections render (empty ones hide); posters stay lazy.
  let budget = 72, railCount = 0;
  const maxRails = 8;
  const railSeen = new Set();
  const add = (title, items, opts = {}) => {
    const fresh = (items || []).filter((i) =>
      railCardOk(i) && !railSeen.has(normHistId(i.id)));
    if (railCount >= maxRails || budget <= 0 || !fresh.length) return "";
    const cap = Math.min(opts.cap || 8, budget);
    const out = Carousel(title, fresh, { ...opts, cap });
    if (out) fresh.slice(0, cap).forEach((i) => railSeen.add(normHistId(i.id)));
    if (out) { railCount++; budget -= cap; }
    return out;
  };
  const contRail = add(t("contWatch"), hist, { noExpand: true });
  // One title per screen: the hero works do not repeat in the
  // discovery rails below (Continue Watching above may still
  // resume one — that is a different job, not a duplicate).
  spotSeen.forEach((id) => railSeen.add(id));
  const body = contRail
    + (hasSignals ? `<div id="home-personal"></div>` : "")
    + `<div id="home-season"></div>`
    + `<div id="home-trending-anime"></div>`
    + add(t("myList"), myList(), { all: "library", rail: "mylist" })
    + add(t("topRatedRail"), byRating, { all: "discover", ranked: true, cap: 10 })
    + add(t("popMovies"), railItems("Trending Movies"), { all: "movies" })
    + add(t("popTv"), railItems("Trending Series"), { all: "tv" })
    + add(t("animeColl"), railItems("Anime").filter((i) => isAnime(i)), { all: "anime" })
    + add(t("recent"), recent, { all: "discover" });
  // Lazy placeholders: header only, no skeleton cards, max 6.
  const egMovies = filterContent(egyptianItems("movie")),
    egSeries = filterContent(egyptianItems("series"));
  mergeItems([...egMovies, ...egSeries]);
  // Egyptian rails sit outside the core rail cap (both must show)
  // but inside the same no-duplicate / name+year+art contract.
  const egFresh = (items) => items.filter((i) =>
    railCardOk(i) && !railSeen.has(normHistId(i.id)));
  const egM = egFresh(egMovies), egS = egFresh(egSeries);
  [...egM.slice(0, 10), ...egS.slice(0, 10)]
    .forEach((i) => railSeen.add(normHistId(i.id)));
  const egyptRails = Carousel(t("egyptianMovies"), egM, { all: "movies", cap: 10 })
    + Carousel(t("egyptianSeries"), egS, { all: "tv", cap: 10 });
  const lazy = LAZY_RAILS.slice(0, 6).map((r) => `<section class="rail lazy-rail" data-title="${esc(r.title)}" data-type="${r.type}" data-genre="${esc(r.genre)}">
        <div class="rh"><h2>${esc(railTitle(r.title))}</h2></div></section>`).join("");
  phaseLog(`home core build ${Math.round(performance.now() - t0)}ms rails=${railCount} personal=${hasSignals ? "deferred" : "none"}`);
  const railNotice = homeFailedRails > 0
    ? `<div class="rail-notice" role="status">${ic("alert")}<span>${esc(t("railFailed")(homeFailedRails))}</span><button class="btn s sm" data-a="home-retry">${ic("refresh")}${esc(t("retry"))}</button></div>` : "";
  return html + railNotice + body + egyptRails + lazy;
}
// Chunked personalized fill: each sync phase is timed and separated
// by a main-thread yield so heartbeat/timeout timers always run.
// v1.8.26 item 12: side-story row from AniList relations of
// titles in his own history, behind a 12h cache, hidden empty.
async function sideStoryRowItems() {
  const cache = store("mivo-side-stories", null);
  if (cache?.at && Date.now() - cache.at < 12 * 3600000
      && Array.isArray(cache.items)) return cache.items;
  const seeds = uniqItems(visibleHistory().map((h) => h.item)
    .filter((i) => i && isLikelyAnime(i))).slice(0, 4);
  if (!seeds.length) return [];
  const rels = [];
  for (const seed of seeds) {
    try { rels.push(...await relatedViaAniList(seed)); }
    catch { /* one seed failing never blocks the row */ }
  }
  const exclude = new Set([...visibleHistory().map((h) => normHistId(h.item.id)),
    ...notIntIds()]);
  const items = (ORCH?.sideStoryItems
    ? ORCH.sideStoryItems(rels, [...exclude].map(String)) : [])
    .filter((i) => allowedContent(i) && i.poster_url);
  // sideStoryItems excludes by raw id; also drop normalized dupes
  const shown = items.filter((i) => !exclude.has(normHistId(i.id)));
  shown.forEach((i) => mergeItems([i]));
  try { localStorage.setItem("mivo-side-stories",
    JSON.stringify({ at: Date.now(), items: shown })); } catch { /* quota */ }
  return shown;
}
async function fillHomePersonal(token) {
  const alive = () => token === homePersonalToken && view === "home"
    && document.querySelector("#home-personal");
  if (!alive()) return;
  const aff = phase("personal affinity", () => affinity());
  await yieldMain(); if (!alive()) return;
  const used = new Set([...aff.sig.values()].filter((x) => x.watched)
    .map((x) => normHistId(x.item.id)));
  myList().forEach((x) => used.add(normHistId(x.id)));
  notIntIds().forEach((id) => used.add(id));
  watchedItems().forEach((x) => used.add(normHistId(x.id)));
  const picks = phase("personal picks", () => topPicks(aff, used));
  picks.forEach(({ i: x }) => used.add(normHistId(x.id)));
  await yieldMain(); if (!alive()) return;
  const because = phase("personal because",
    () => aff.ready ? becauseRows(aff, used).slice(0, 1) : []);
  await yieldMain(); if (!alive()) return;
  const monthSt = phase("personal wrapped stats", () => visibleHistory().length
    ? watchStats(monthEntries(wrappedMonth()), aff) : null);
  await yieldMain(); if (!alive()) return;
  const wrappedCard = monthSt?.sessions ? `<section class="wrap-card">
      <div class="wc-ic">${ic("spark")}</div>
      <div class="tx"><h2>${t("wrapped")} · ${esc(monthLabel(wrappedMonth()))}</h2>
      <p>${t("wrappedCardBody")(fmtHours(monthSt.hours), monthSt.titles)}</p></div>
      <button class="btn p" data-a="nav" data-to="wrapped">${t("viewWrapped")}</button>
      <button class="btn s" data-a="nav" data-to="taste">${ic("dna")}${t("tasteDna")}</button>
    </section>` : "";
  let sideStories = [];
  try { sideStories = await sideStoryRowItems(); } catch { sideStories = []; }
  if (!alive()) return;
  const html = phase("personal html", () =>
    Carousel(t("topPicks"), picks.map(({ i: x }) => x),
      { sub: t("topPicksSub"), cap: 10,
        match: new Map(picks.map(({ i: x, m }) => [x.id, m.pct])) })
    + because.map(({ seed, items }) => Carousel(t("becauseWatched")(seed.title),
        items, { cap: 10, match: matchMap(aff, items) })).join("")
    + (sideStories.length
      ? Carousel(t("sideStoriesRow"), sideStories,
          { sub: t("sideStoriesSub"), cap: 8 }) : "")
    + wrappedCard);
  const box = document.querySelector("#home-personal");
  if (!box || token !== homePersonalToken || view !== "home") return;
  box.innerHTML = html;
  phaseLog(`personal inserted html=${html.length}`);
  scheduleArtwork(box);
}
function queueHomePersonal() {
  const token = ++homePersonalToken;
  if (!document.querySelector("#home-personal")) return;
  idleMain(() => fillHomePersonal(token).catch((e) =>
    phaseLog("personal failed: " + (e?.message || e))));
}
const LAZY_RAILS = [
  { title: "Drama Series", type: "series", genre: "Drama", all: "tv" },
  { title: "Comedy Movies", type: "movie", genre: "Comedy", all: "movies" },
  { title: "Horror Movies", type: "movie", genre: "Horror", all: "movies" },
  { title: "Sci-Fi Movies", type: "movie", genre: "Sci-Fi", all: "movies" },
  { title: "Thriller Movies", type: "movie", genre: "Thriller", all: "movies" },
  { title: "Romance Movies", type: "movie", genre: "Romance", all: "movies" },
  { title: "Animation Movies", type: "movie", genre: "Animation", all: "animation" },
  { title: "Comedy Series", type: "series", genre: "Comedy", all: "tv" },
  { title: "Crime Movies", type: "movie", genre: "Crime", all: "movies" },
  { title: "Adventure Movies", type: "movie", genre: "Adventure", all: "movies" },
  { title: "Family Movies", type: "movie", genre: "Family", all: "movies" },
  { title: "Crime Series", type: "series", genre: "Crime", all: "tv" },
  { title: "Horror Series", type: "series", genre: "Horror", all: "tv" },
  { title: "Sci-Fi Series", type: "series", genre: "Sci-Fi", all: "tv" },
  { title: "Romance Series", type: "series", genre: "Romance", all: "tv" },
  { title: "Thriller Series", type: "series", genre: "Thriller", all: "tv" },
];
let networkAllowed=false;
let lazyRailsIO = null;
function setupLazyRails() {
  if(!networkAllowed){ phaseLog("lazy rails deferred until network stage"); return; }
  const els = $$(".lazy-rail");
  lazyRailsIO?.disconnect(); // one observer, never a leak per render
  lazyRailsIO = null;
  if (!els.length || !invoke) return;
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      io.unobserve(en.target);
      const el = en.target, spec = LAZY_RAILS.find((r) => r.title === el.dataset.title);
      renderLog("lazy rail fetch " + spec.title);
      catalogPage( { mediaType: spec.type, genre: spec.genre, skip: 0, search: null })
        .then((items) => {
          mergeItems(items);
          // Animation Movies = animated, not anime (anime has its
          // own rail/section); See-all opens the Animation section
          // without a redundant Animation genre chip.
          const shown = filterContent(spec.all === "animation"
            ? items.filter((i) => isAnimation(i)) : items);
          el.outerHTML = Carousel(railTitle(spec.title), shown.slice(0, 10),
            { all: spec.all,
              genre: spec.all === "animation" ? null : spec.genre });
          renderLog("lazy rail rendered " + spec.title);
          scheduleArtwork($("#view"));
        })
        .catch(() => el.remove());
    }
  }, { root: $("#view"), rootMargin: liteMode() ? "200px" : "700px" });
  lazyRailsIO = io;
  els.forEach((el) => io.observe(el));
}
// Paint the active hero slide + dot in place (no rerender, so
// switching slides never resets home scroll). The newly visible
// slide's image is promoted from lazy/low to eager/high.
function paintSpot(s) {
  $$(".slide", s).forEach((e, k) => {
    const on = k === spIdx;
    e.classList.toggle("on", on);
    e.setAttribute("aria-hidden", String(!on));
    const btn = e.querySelector(".spot-img");
    if (btn) btn.tabIndex = on ? 0 : -1;
    if (on) {
      setAmbient(btn?.getAttribute("aria-label"));
      const img = e.querySelector("img.deferred-art");
      if (img && img.dataset.defer) {
        delete img.dataset.defer;
        img.loading = "eager"; img.fetchPriority = "high";
      }
    }
  });
  $$(".spot-thumb", s).forEach((e, k) => {
    e.classList.toggle("on", k === spIdx);
    if (k === spIdx) e.setAttribute("aria-current", "true");
    else e.removeAttribute("aria-current");
  });
  const cnt = s.querySelector(".spot-count b");
  if (cnt) cnt.textContent = String(spIdx + 1).padStart(2, "0");
}
function startSpot() {
  clearInterval(spTimer);
  const s = $("#spot"); if (!s) return;
  const n = $$(".slide", s).length; if (n < 2) return;
  spIdx = ((spIdx % n) + n) % n;
  paintSpot(s);
  if (reducedMotion() || liteMode() || !settings.spotlightRotate) return;
  spTimer = setInterval(() => {
    // Pause while the user is interacting with the hero or the
    // window is hidden; resume on the next tick.
    if (document.hidden || s.matches(":hover")
        || (s.contains(document.activeElement) && document.activeElement.matches(":focus-visible"))) return;
    spIdx = (spIdx + 1) % n;
    paintSpot(s);
  }, 7000);
}

function filterData() {
  if (!["pop", "rate", "apop", "new", "az"].includes(D.sort)) D.sort = "pop";
  if (D.year !== "any" && D.year !== "older"
      && !/^\d{4}$/.test(String(D.year))) D.year = "any";
  const q = D.q.trim().toLowerCase();
  const searching = !!q && SEARCH.key === q;
  const base = filterContent(searching ? SEARCH.items : allItems);
  // An active search shows its results regardless of the tab category /
  // genre chips: catalog search metas carry no genre list, so e.g. an
  // anime found from the Anime tab (genres: []) would otherwise be
  // hidden by the Animation category check. Explicit year/rating
  // filters below still apply.
  // Category split: Movies = every movie, TV Shows = every series,
  // Anime = verified Japanese anime (either type), Animation =
  // animated works that are not anime. The anime/animation split
  // also applies to search results inside those sections, so a
  // western cartoon can never surface under Anime (or vice versa).
  const hide = searching ? null : notIntIds();
  let a = base.filter((i) => (!hide || !hide.has(normHistId(i.id))) &&
    (D.cat === "anime" ? isAnime(i)
     : D.cat === "animation" ? isAnimation(i)
     : searching || D.cat === "all" || (D.cat === "movie" && i.media_type === "movie") ||
       (D.cat === "tv" && i.media_type === "series")) &&
    (searching || !q || (i.title + " " + (i.genres || []).join(" ")).toLowerCase().includes(q)) &&
    (searching || [...D.genres].every((g) => i.genres?.includes(g))) &&
    ratingNum(i) >= D.rating &&
    (searching || D.cat !== "anime" || (!D.aGenre || (i.genres || []).includes(D.aGenre) || (i.tags || []).includes(D.aGenre)) &&
      (D.aFormat === "any" || i.format === D.aFormat) &&
      (D.aStatus === "any" || i.status === D.aStatus) &&
      (D.aSeason === "any" || i.season === D.aSeason) &&
      (D.aStudio === "any" || i.studio === D.aStudio) &&
      (D.aEps === "any" || (i.episodesTotal && (D.aEps === "short" ? i.episodesTotal <= 13 : D.aEps === "mid" ? i.episodesTotal >= 14 && i.episodesTotal <= 26 : i.episodesTotal >= 27)))) &&
    (D.year === "any" || (D.year === "older" ? yearNum(i) < 2023 : yearNum(i) === +D.year)));
  if (searching && D.sort === "pop") return a; // relevance order
  const s = { pop: (x, y) => ((y.popularity || 0) - (x.popularity || 0)) || (ratingNum(y) - ratingNum(x)), rate: (x, y) => ratingNum(y) - ratingNum(x),
    apop: (x, y) => (y.popularity || 0) - (x.popularity || 0),
    new: (x, y) => yearNum(y) - yearNum(x), az: (x, y) => x.title.localeCompare(y.title) };
  return a.sort(s[D.sort]);
}
// ---------- Anime: Currently Airing + New Episodes ----------
// Real data only: current/recent-season Animation series from the
// catalog, then each title's Cinemeta meta episodes with released
// dates. Airing = a future episode exists, or the latest episode
// landed within 21 days on a continuing/recent series. New Episodes
// = episodes released in the last 14 days, newest first.
let animeRowsCache = null, animeRowsLoading = false;
const ANIME_EP_ITEMS = new Map();
const epDate = (e) => { const d = Date.parse(e?.released || ""); return isFinite(d) ? d : null; };
async function loadAnimeRows() {
  const box = $("#anime-rows");
  // v1.8.109: the anime HUB has no #anime-rows box, and this early
  // return meant the loaders never fetched at all on the hub — the
  // whole anime section sat empty ("قسم الانمي واقع"). Hub paints
  // through animePaintWhere/repaintAnimeHub instead.
  if ((!box && !animeHubOn()) || D.cat !== "anime" || D.q.trim()) return;
  if (animeRowsCache) { animePaintWhere(box, (b) => paintAnimeRows(b, animeRowsCache)); return; }
  const cached = store("mivo-anime-rows", null);
  if (cached?.at && Date.now() - cached.at < 6 * 3600000 && cached.rows) {
    animeRowsCache = cached.rows;
    cached.rows.items?.forEach((i) => ANIME_EP_ITEMS.set(normHistId(i.id), i));
    animePaintWhere(box, (b) => paintAnimeRows(b, animeRowsCache));
    return;
  }
  if (animeRowsLoading) return;
  animeRowsLoading = true;
  if (box) box.innerHTML = `<div class="rh"><h2>${t("currentlyAiring")}</h2></div>
    <div class="skrow">${'<div class="sk skc"></div>'.repeat(6)}</div>`;
  try {
    const pages = await Promise.all([0, 50].map((skip) =>
      catalogPage( { mediaType: "series", genre: "Animation", skip, search: null })
        .catch(() => [])));
    mergeItems(pages.flat());
    const year = new Date().getFullYear();
    // Year ranges: "2026–" / "1999–" are still running, "2013–2023"
    // ended. Long-running airing anime must not be filtered out by
    // their start year.
    const endYear = (i) => {
      const ys = String(i.year || "").match(/\d{4}/g) || [];
      if (!ys.length) return 0;
      return /[-–—]\s*$/.test(String(i.year).trim()) ? year + 1 : +ys[ys.length - 1];
    };
    const cand = uniqItems(filterContent(hideNotInt(pages.flat())))
      .filter((i) => isAnime(i) && endYear(i) >= year - 1)
      .sort((a, b) => endYear(b) - endYear(a) || yearNum(b) - yearNum(a)
        || ratingNum(b) - ratingNum(a))
      .slice(0, 42);
    const now = Date.now(), DAY = 86400000;
    const airing = [], fresh = [];
    // Bounded parallelism: details carry the episode release dates.
    for (let k = 0; k < cand.length; k += 7) {
      const dets = await Promise.all(cand.slice(k, k + 7).map((i) =>
        catalogDetails( { id: i.id, mediaType: "series" })
          .then((d) => ({ ...i, ...d })).catch(() => null)));
      for (const item of dets) {
        if (!item?.episodes?.length || !allowedContent(item)) continue;
        const eps = item.episodes.map((e) => ({ ...e, at: epDate(e) }))
          .filter((e) => e.at && e.season > 0)
          .sort((a, b) => a.at - b.at);
        if (!eps.length) continue;
        const released = eps.filter((e) => e.at <= now);
        const future = eps.filter((e) => e.at > now);
        const latest = released[released.length - 1];
        if (!latest) continue;
        ANIME_EP_ITEMS.set(normHistId(item.id), item);
        const continuing = /continu|return|airing/i.test(item.status || "");
        if (future.length || (continuing && now - latest.at <= 21 * DAY)
            || now - latest.at <= 10 * DAY)
          airing.push({ item, latest, next: future[0] || null });
        for (const e of released)
          if (now - e.at <= 14 * DAY) fresh.push({ item, ep: e });
      }
    }
    airing.sort((a, b) => (b.latest.at - a.latest.at));
    fresh.sort((a, b) => b.ep.at - a.ep.at);
    const rows = { airing: airing.slice(0, 20), fresh: fresh.slice(0, 24),
      items: [...ANIME_EP_ITEMS.values()] };
    // Never cache an empty result for 6h: one bad network minute
    // used to pin the section empty until the cache expired.
    if (rows.airing.length || rows.fresh.length) {
      animeRowsCache = rows;
      try { localStorage.setItem("mivo-anime-rows",
        JSON.stringify({ at: Date.now(), rows })); } catch { /* quota */ }
    }
    if (D.cat === "anime" && !D.q.trim())
      animePaintWhere($("#anime-rows"), (b) => paintAnimeRows(b, rows));
  } catch { if (box) box.innerHTML = ""; else repaintAnimeHub(); }
  finally { animeRowsLoading = false; }
}
// ---------- Anime: Seasonal browser (season + year) ----------
// Real AniList seasonal chart: Winter/Spring/Summer/Fall of any
// year, popularity order, with format/episode count/next airing.
// Cached 6h per season so reopening Anime is instant and light.
const ANIME_SEASONS = ["WINTER", "SPRING", "SUMMER", "FALL"];
const seasonLabel = (season, year) =>
  `${t(season.toLowerCase())} ${year}`;
function currentAnimeSeason(now = new Date()) {
  const m = now.getMonth(); // AniList: WINTER Jan-Mar ... FALL Oct-Dec
  return { season: ANIME_SEASONS[Math.floor(m / 3)], year: now.getFullYear() };
}
function shiftAnimeSeason(sel, delta) {
  const idx = ANIME_SEASONS.indexOf(sel.season) + delta;
  return { season: ANIME_SEASONS[((idx % 4) + 4) % 4],
    year: sel.year + Math.floor(idx / 4) };
}
let animeSeasonSel = currentAnimeSeason();
let animeSeasonLoading = false;
const animeSeasonFilter = { genre: "any", status: "all", format: "any",
  query: "", sort: "popularity" };
const animeSeasonState = { key: "", items: [], page: 0, total: 0,
  hasNext: false, loading: false };
const seasonKeyOf = (sel = animeSeasonSel) => `${sel.season}-${sel.year}`;
const animeSeasonTitleOf = (sel = animeSeasonSel) => ORCH?.seasonAnimeTitle
  ? ORCH.seasonAnimeTitle(sel.season, sel.year, settings.lang)
  : `${seasonLabel(sel.season, sel.year)} ${t("anime")}`;
function seasonalHeadHtml(full = true) {
  const cur = currentAnimeSeason();
  const isCur = animeSeasonSel.season === cur.season && animeSeasonSel.year === cur.year;
  return `<div class="rh"><div><h2>${esc(animeSeasonTitleOf())}</h2><span class="rsub">${t("seasonCatalogSub")}</span></div>
  ${full ? "" : `<div class="ra"><button class="btn g sm explore" data-a="home-season-all">${t("seeAll")} <span class="flip">${ic("chevR")}</span></button></div>`}</div>
  ${full ? `<div class="ssel season-sel">
    <button class="chip" data-a="anime-season-shift" data-d="-1" title="${t("prevSeason")}" aria-label="${t("prevSeason")}"><span class="flip">${ic("chevL")}</span></button>
    ${ANIME_SEASONS.map((x) => `<button class="chip ${x === animeSeasonSel.season ? "on" : ""}" data-a="anime-season" data-k="${x}">${t(x.toLowerCase())}</button>`).join("")}
    <span class="season-year">${animeSeasonSel.year}</span>
    <button class="chip" data-a="anime-season-year" data-d="-1" aria-label="${animeSeasonSel.year - 1}">−</button>
    <button class="chip" data-a="anime-season-year" data-d="1" aria-label="${animeSeasonSel.year + 1}">+</button>
    <button class="chip" data-a="anime-season-shift" data-d="1" title="${t("nextSeason")}" aria-label="${t("nextSeason")}"><span class="flip">${ic("chevR")}</span></button>
    ${isCur ? "" : `<button class="chip on" data-a="anime-season-now">${t("thisSeason")}</button>`}
    <input class="sel season-q" data-a="anime-season-query" value="${esc(animeSeasonFilter.query)}" placeholder="${esc(t("seasonSearch"))}" aria-label="${esc(t("seasonSearch"))}">
    <select class="sel" data-a="anime-season-filter" data-k="status">${[["all","statusAll"],["airing","statusAiring"],["new","statusNew"],["upcoming","statusUpcoming"],["finished","statusFinished"]].map(([v,l]) => `<option value="${v}" ${animeSeasonFilter.status === v ? "selected" : ""}>${t(l)}</option>`).join("")}</select>
    <select class="sel" data-a="anime-season-filter" data-k="genre"><option value="any">${t("allGenres")}</option>
      ${ANIME_GENRE_CARDS.filter(([, k]) => k === "genre").map(([g]) => `<option ${animeSeasonFilter.genre === g ? "selected" : ""}>${esc(genreLabel(g))}</option>`).join("")}</select>
    <select class="sel" data-a="anime-season-filter" data-k="format"><option value="any">${t("anyFormat")}</option>
      ${["TV","MOVIE","OVA","ONA","SPECIAL","TV_SHORT"].map((x) => `<option value="${x}" ${animeSeasonFilter.format === x ? "selected" : ""}>${esc(ORCH?.formatLabel ? ORCH.formatLabel(x) : sourceLabel(x))}</option>`).join("")}</select>
    <select class="sel" data-a="anime-season-filter" data-k="sort">${[["popularity","sortPopularity"],["rating","sortRating"],["recent","sortRecent"],["next","sortNext"],["title","sortTitle"]].map(([v,l]) => `<option value="${v}" ${animeSeasonFilter.sort === v ? "selected" : ""}>${t(l)}</option>`).join("")}</select>
  </div>` : ""}`;
}
const seasonCardHtml = (item) => {
  const note = [item.format ? (ORCH?.formatLabel ? ORCH.formatLabel(item.format) : sourceLabel(item.format)) : null,
    item.status ? statusLabel(item.status) : null,
    item.nextAiring?.at ? t("nextAiring")(item.nextAiring.episode,
      fmtDate(new Date(item.nextAiring.at).toISOString())) : null,
  ].filter(Boolean).join(" · ");
  const c = card(item);
  return note ? c.replace(/<\/div><\/div>$/, `<span class="air-note">${esc(note)}</span></div></div>`) : c;
};
function paintSeasonalAnime(box) {
  const all = hideNotInt(uniqItems(filterContent(animeSeasonState.items)));
  const list = ORCH?.filterSeasonCatalog
    ? ORCH.filterSeasonCatalog(all, animeSeasonFilter) : all;
  mergeItems(list);
  const schedule = list.filter((i) => i.nextAiring?.at)
    .sort((a, b) => a.nextAiring.at - b.nextAiring.at).slice(0, 6);
  box.innerHTML = seasonalHeadHtml()
    + `<p class="src-note season-count">${esc(t("seasonCount")(list.length,
      // AniList caps pageInfo.total at 5000: "50 of 5000 titles"
      // was a fake total. Past the cap show the loaded count only.
      animeSeasonState.total >= 5000 ? 0
        : animeSeasonState.total || all.length))}</p>`
    + (schedule.length ? `<div class="season-schedule"><h3>${t("airingSchedule")}</h3>${schedule.map((i) => `<button data-a="open" data-id="${esc(i.id)}" data-type="${esc(i.media_type)}"><b>${esc(i.title)}</b><span>${esc(t("nextAiring")(i.nextAiring.episode, fmtDate(new Date(i.nextAiring.at).toISOString())))} · ${esc(new Date(i.nextAiring.at).toLocaleTimeString(["ar","eg"].includes(settings.lang) ? "ar-EG" : undefined, { hour: "numeric", minute: "2-digit" }))}</span></button>`).join("")}</div>` : "")
    + (list.length ? `<div class="grid season-grid">${list.map(seasonCardHtml).join("")}</div>`
      : `<p class="src-note">${t("seasonEmpty")}</p>`)
    + (animeSeasonState.hasNext
      ? `<div class="loadmore"><button class="btn s" data-a="anime-season-more" ${animeSeasonState.loading ? "disabled" : ""}>${animeSeasonState.loading ? t("loading") : t("loadMoreSeason")}</button></div>` : "");
  scheduleArtwork(box);
}
async function fetchSeasonPage(sel, page) {
  const data = await anilistRaw(
    `query ($season: MediaSeason, $year: Int, $page: Int) { Page(page: $page, perPage: 50) { pageInfo { total hasNextPage currentPage } media(season: $season, seasonYear: $year, type: ANIME, isAdult: false, sort: POPULARITY_DESC) { ${ANILIST_FIELDS} } } }`,
    { season: sel.season, year: sel.year, page }, "seasonal");
  const pg = data?.Page;
  if (!pg) return null;
  return { items: (pg.media || []).map(anilistItem).filter((i) => i?.poster_url),
    total: pg.pageInfo?.total || 0, hasNext: !!pg.pageInfo?.hasNextPage,
    page: pg.pageInfo?.currentPage || page };
}
async function loadSeasonalAnime(more = false) {
  const box = $("#anime-seasonal");
  if ((!box && !animeHubOn()) || D.cat !== "anime" || D.q.trim()) return;
  const sel = { ...animeSeasonSel }, key = seasonKeyOf(sel);
  if (animeSeasonState.key !== key) {
    Object.assign(animeSeasonState, { key, items: [], page: 0, total: 0,
      hasNext: false, loading: false });
    const stored = store("mivo-anime-seasonal", {})[key];
    if (stored?.at && Date.now() - stored.at < 6 * 3600000 && stored.items?.length) {
      animeSeasonState.items = stored.items;
      animeSeasonState.page = stored.page || 1;
      animeSeasonState.total = stored.total || stored.items.length;
      animeSeasonState.hasNext = !!stored.hasNext;
      animePaintWhere(box, paintSeasonalAnime); return;
    }
  } else if (!more && animeSeasonState.items.length) {
    animePaintWhere(box, paintSeasonalAnime); return;
  }
  if (animeSeasonState.loading) return;
  animeSeasonState.loading = true; animeSeasonLoading = true;
  if (!animeSeasonState.items.length && box)
    box.innerHTML = seasonalHeadHtml()
      + `<p class="src-note">${t("seasonLoading")}</p><div class="skrow">${'<div class="sk skc"></div>'.repeat(6)}</div>`;
  else animePaintWhere(box, paintSeasonalAnime);
  try {
    const nextPage = animeSeasonState.page + 1;
    const got = await fetchSeasonPage(sel, nextPage);
    if (seasonKeyOf() !== key) return;
    if (got) {
      animeSeasonState.items = ORCH?.mergePagedItems
        ? ORCH.mergePagedItems(animeSeasonState.items, got.items)
        : uniqItems([...animeSeasonState.items, ...got.items]);
      animeSeasonState.page = got.page;
      animeSeasonState.total = got.total;
      animeSeasonState.hasNext = got.hasNext;
      try {
        const all = { ...store("mivo-anime-seasonal", {}),
          [key]: { at: Date.now(), items: animeSeasonState.items.slice(0, 150),
            page: animeSeasonState.page, total: animeSeasonState.total,
            hasNext: animeSeasonState.hasNext } };
        for (const k of Object.keys(all).sort((a, b) => all[b].at - all[a].at).slice(6)) delete all[k];
        localStorage.setItem("mivo-anime-seasonal", JSON.stringify(all));
      } catch { /* quota: in-memory state still works */ }
    }
  } finally {
    animeSeasonState.loading = false; animeSeasonLoading = false;
    if (D.cat === "anime" && !D.q.trim() && seasonKeyOf() === key)
      animePaintWhere($("#anime-seasonal"), paintSeasonalAnime);
    else if ($("#anime-seasonal") && seasonKeyOf() !== key) loadSeasonalAnime();
  }
}
async function loadHomeSeason() {
  const box = $("#home-season");
  if (!box || view !== "home") return;
  const sel = currentAnimeSeason(), key = seasonKeyOf(sel);
  let items = animeSeasonState.key === key ? animeSeasonState.items : [];
  if (!items.length) {
    const stored = store("mivo-anime-seasonal", {})[key];
    if (stored?.items?.length) items = stored.items;
  }
  if (!items.length) {
    const got = await fetchSeasonPage(sel, 1).catch(() => null);
    if (!got || view !== "home") return;
    items = got.items;
    Object.assign(animeSeasonState, { key, items, page: got.page,
      total: got.total, hasNext: got.hasNext, loading: false });
  }
  const live = $("#home-season");
  if (!live || view !== "home") return;
  const list = hideNotInt(uniqItems(filterContent(items))).slice(0, 12);
  if (!list.length) { live.innerHTML = ""; return; }
  mergeItems(list);
  live.innerHTML = `<section class="rail home-season">${seasonalHeadHtml(false)}
    <div class="car-wrap"><button class="car-arrow prev" data-a="car" data-d="-1" aria-label="Previous"><span class="flip">${ic("chevL")}</span></button>
    <div class="car">${list.map(seasonCardHtml).join("")}</div>
    <button class="car-arrow next" data-a="car" data-d="1" aria-label="Next"><span class="flip">${ic("chevR")}</span></button></div></section>`;
  scheduleArtwork(live);
}

// ---------- Anime expansion: discovery, genres, library ----------
// One aliased AniList request feeds every discovery rail (cached 6h);
// genre cards query AniList genre/tag; the personal library is a
// local status store synced with real playback progress.
const ANIME_GENRE_CARDS = [["Action","genre"],["Adventure","genre"],["Comedy","genre"],
  ["Drama","genre"],["Fantasy","genre"],["Sci-Fi","genre"],["Mystery","genre"],
  ["Psychological","genre"],["Thriller","genre"],["Romance","genre"],
  ["Slice of Life","genre"],["Seinen","tag"],["Shounen","tag"],["Isekai","tag"],
  ["Mecha","genre"],["Supernatural","genre"],["Sports","genre"]];
let animeDiscCache = null, animeDiscLoading = false, animeLibTab = "watching";
const ANIME_LIB_STATUSES = ["watching", "completed", "planning", "hold", "dropped"];
const animeLibStore = () => store("mivo-anime-library", {});
function animeLibEntries() {
  const map = new Map();
  for (const [id, e] of Object.entries(animeLibStore()))
    if (e?.item && allowedContent(e.item)
        && ANIME_LIB_STATUSES.includes(e.status)
        && isAnime(e.item)) map.set(normHistId(id), { ...e });
  // Playback sync: anime in history is Watching (or Completed when
  // finished) unless the user set an explicit status.
  for (const item of continueWatching(60)) {
    if (!isAnime(item)) continue;
    const k = normHistId(item.id);
    // An explicit status (including explicit "No status") wins over
    // playback-derived Watching/Completed.
    if (!map.has(k) && !animeLibStore()[k])
      map.set(k, { item, status: inWatched(item.id) ? "completed" : "watching", at: 0, auto: true });
  }
  return [...map.values()].map((e) => ({ ...e,
    progress: e.item.episodes?.length ? watchedEps(e.item).size : (e.progress || 0),
    total: e.item.episodesTotal || e.item.episodes?.length || null }))
    .sort((a, b) => (b.at || 0) - (a.at || 0));
}
function setAnimeLibStatus(item, status) {
  const all = { ...animeLibStore() }, k = normHistId(item.id);
  // A stored copy may hold an episode list this write does not.
  const kept = ORCH?.carryStoredEpisodes
    ? ORCH.carryStoredEpisodes(all[k]?.item, item) : item;
  if (!status) delete all[k];
  else all[k] = { item: kept, status, at: Date.now(),
    progress: kept.episodes?.length ? watchedEps(kept).size : 0 };
  try { localStorage.setItem("mivo-anime-library", JSON.stringify(all)); } catch { /* quota */ }
}
const animeLibStatusOf = (item) => animeLibStore()[normHistId(item.id)]?.status || "";
// One status control for EVERY work, like anime always had:
// Watching / Watched (completed) / Plan to Watch / On Hold /
// Dropped / No status. Anime keeps its library store; other works
// use mivo-work-status. Both sync to the real lists underneath:
// plan/watching/hold = My List, completed = Watched list.
const workStatusStore = () => store("mivo-work-status", {});
const statusStoreFor = (item) => isLikelyAnime(item)
  ? ["mivo-anime-library", animeLibStore()] : ["mivo-work-status", workStatusStore()];
function workStatusOf(item) {
  if (!item?.id) return "";
  const [, all] = statusStoreFor(item);
  const explicit = all[normHistId(item.id)];
  if (explicit) return explicit.status || ""; // "" = explicit none
  if (inWatched(item.id)) return "completed";
  const started = historyList().some((h) => normHistId(h.item.id) === normHistId(item.id))
    || Object.values(progressStore()).some((e) => normHistId(e.id) === normHistId(item.id));
  if (started) return "watching";
  if (inList(item.id)) return "planning";
  return "";
}
function setWorkStatus(item, status) {
  const [key, all0] = statusStoreFor(item);
  const all = { ...all0 }, k = normHistId(item.id);
  // A stored copy may hold an episode list this write does not.
  const kept = ORCH?.carryStoredEpisodes
    ? ORCH.carryStoredEpisodes(all[k]?.item, item) : item;
  // Tombstone for explicit "No status" so derivation from history
  // does not immediately resurrect a status the user just cleared.
  all[k] = { item: kept, status: status || "", at: Date.now(),
    progress: kept.episodes?.length ? watchedEps(kept).size : 0 };
  try { localStorage.setItem(key, JSON.stringify(all)); } catch { /* quota */ }
  if (["planning", "watching", "hold"].includes(status)) {
    if (inWatched(item.id)) { toggleWatched(item);
      syncToggleButtons("watched", item.id, false); }
    if (!inList(item.id)) { toggleStore("mivo-list", item);
      syncToggleButtons("wl", item.id, true); }
  } else if (status === "completed") {
    if (!inWatched(item.id)) { toggleWatched(item);
      syncToggleButtons("watched", item.id, true); }
    syncToggleButtons("wl", item.id, false);
  } else { // dropped / no status: off My List, not Watched
    if (inList(item.id)) { toggleStore("mivo-list", item);
      syncToggleButtons("wl", item.id, false); }
    if (inWatched(item.id)) { toggleWatched(item);
      syncToggleButtons("watched", item.id, false); }
  }
}
const statusSelectHtml = (item, curOverride = null) => { const cur = curOverride ?? workStatusOf(item);
  return `<label class="status-wrap"><span>${esc(t("statusLabel"))}</span><select class="sel status-sel"
  data-a="work-status" data-id="${esc(item.id)}" aria-label="${esc(t("statusLabel"))}">
  <option value="" ${cur === "" ? "selected" : ""}>${t("alNone")}</option>
  ${ANIME_LIB_STATUSES.map((k) => `<option value="${k}" ${cur === k ? "selected" : ""}>${k === "completed" ? t("watchedList") : t("al" + k[0].toUpperCase() + k.slice(1))}</option>`).join("")}
  </select></label>`; };
function animeGenreCardsHtml() {
  return `<div class="rh"><div><h2>${t("animeGenres")}</h2><span class="rsub">${t("animeGenresSub")}</span></div></div>
  <div class="agenres">${ANIME_GENRE_CARDS.map(([g]) =>
    `<button class="agenre ${D.aGenre === g ? "on" : ""}" data-a="anime-genre" data-g="${esc(g)}">${esc(genreLabel(g))}</button>`).join("")}
    ${D.aGenre ? `<button class="agenre on" data-a="anime-genre" data-g="">${t("allGenres")} ✕</button>` : ""}</div>`;
}
async function loadAnimeGenre(g) {
  if (!g) { paintResults(); return; }
  const kind = ANIME_GENRE_CARDS.find(([x]) => x === g)?.[1] || "genre";
  const arg = kind === "tag" ? `tag_in: [$g]` : `genre_in: [$g]`;
  const media = await anilistFetch(
    `query ($g: String) { Page(perPage: 36) { media(${arg}, type: ANIME, isAdult: false, sort: POPULARITY_DESC) { ${ANILIST_FIELDS} } } }`,
    { g }, "genre " + g);
  mergeItems(filterContent((media || []).map(anilistItem)
    .filter((i) => i?.poster_url)));
  if (D.cat === "anime" && D.aGenre === g) paintResults();
}
function paintAnimeDiscovery(box, rails) {
  const cont = continueWatching(20).filter((i) => isAnime(i));
  const aff = affinity();
  const rec = topPicks(aff, new Set(cont.map((i) => normHistId(i.id))), 14)
    .map((x) => x.i).filter((i) => isAnime(i));
  const order = [["trending","animeTrending"],["season","animePopSeason"],["recent","animeRecent"],
    ["upcoming","animeUpcoming"],["gems","animeGems"],["classics","animeClassics"],["editors","animeEditors"]];
  box.innerHTML = Carousel(t("contWatch"), cont, { cap: 12, noExpand: true })
    + order.map(([k, label]) => Carousel(t(label), rails?.[k] || [], { cap: 12 })).join("")
    + Carousel(t("recommended"), rec, { cap: 12 });
  scheduleArtwork(box);
}
// v1.8.26 item 11: trending-anime row on Home, reusing the
// AniList TRENDING_DESC query and its 6h mivo-anime-discovery
// cache. 12 cards, hidden when empty.
async function loadHomeTrendingAnime() {
  const box = $("#home-trending-anime");
  if (!box || view !== "home") return;
  const paint = (items) => {
    const live = $("#home-trending-anime");
    if (!live || view !== "home") return;
    const shown = filterContent(hideNotInt(items || []))
      .filter((i) => i?.poster_url).slice(0, 12);
    live.innerHTML = shown.length
      ? Carousel(t("animeTrending"), shown, { all: "anime", cap: 12 }) : "";
    if (shown.length) scheduleArtwork(live);
  };
  if (animeDiscCache?.trending?.length) { paint(animeDiscCache.trending); return; }
  const cached = store("mivo-anime-discovery", null);
  if (cached?.at && Date.now() - cached.at < 6 * 3600000
      && cached.rails?.trending?.length) {
    animeDiscCache = cached.rails;
    cached.rails.trending.forEach((i) => mergeItems([i]));
    paint(cached.rails.trending); return;
  }
  try {
    const data = await anilistRaw(
      `query { trending: Page(perPage: 18) { media(type: ANIME, isAdult: false, sort: TRENDING_DESC) { ${ANILIST_FIELDS} } } }`,
      {}, "home trending");
    const items = (data?.trending?.media || []).map(anilistItem)
      .filter((i) => i?.poster_url);
    if (items.length) {
      items.forEach((i) => mergeItems([i]));
      const prev = store("mivo-anime-discovery", null);
      try { localStorage.setItem("mivo-anime-discovery", JSON.stringify(
        { at: Date.now(),
          rails: { ...(prev?.rails || {}), trending: items } })); }
      catch { /* quota */ }
    }
    paint(items);
  } catch { paint([]); }
}
async function loadAnimeDiscovery() {
  const box = $("#anime-discovery");
  if ((!box && !animeHubOn()) || D.cat !== "anime" || D.q.trim()) return;
  if (animeDiscCache) { animePaintWhere(box, (b) => paintAnimeDiscovery(b, animeDiscCache)); return; }
  const cached = store("mivo-anime-discovery", null);
  if (cached?.at && Date.now() - cached.at < 6 * 3600000 && cached.rails) {
    animeDiscCache = cached.rails;
    Object.values(cached.rails).flat().forEach((i) => mergeItems([i]));
    animePaintWhere(box, (b) => paintAnimeDiscovery(b, animeDiscCache)); return;
  }
  if (animeDiscLoading) return;
  animeDiscLoading = true;
  if (box) box.innerHTML = `<div class="rh"><h2>${t("animeDiscovery")}</h2></div>
    <p class="src-note">${t("animeLoading")}</p><div class="skrow">${'<div class="sk skc"></div>'.repeat(6)}</div>`;
  try {
    const cur = currentAnimeSeason();
    const F = ANILIST_FIELDS;
    const data = await anilistRaw(`query ($season: MediaSeason, $year: Int) {
      trending: Page(perPage: 18) { media(type: ANIME, isAdult: false, sort: TRENDING_DESC) { ${F} } }
      season: Page(perPage: 18) { media(season: $season, seasonYear: $year, type: ANIME, isAdult: false, sort: POPULARITY_DESC) { ${F} } }
      recent: Page(perPage: 18) { media(type: ANIME, isAdult: false, status_in: [RELEASING, FINISHED], sort: START_DATE_DESC) { ${F} } }
      upcoming: Page(perPage: 18) { media(type: ANIME, isAdult: false, status: NOT_YET_RELEASED, sort: POPULARITY_DESC) { ${F} } }
      gems: Page(perPage: 18) { media(type: ANIME, isAdult: false, averageScore_greater: 78, popularity_lesser: 60000, sort: SCORE_DESC) { ${F} } }
      classics: Page(perPage: 18) { media(type: ANIME, isAdult: false, startDate_lesser: 20050101, sort: SCORE_DESC) { ${F} } }
      editors: Page(perPage: 18) { media(type: ANIME, isAdult: false, sort: FAVOURITES_DESC) { ${F} } }
      topRated: Page(perPage: 18) { media(type: ANIME, isAdult: false, averageScore_greater: 70, sort: SCORE_DESC) { ${F} } }
      movies: Page(perPage: 18) { media(type: ANIME, format: MOVIE, isAdult: false, sort: SCORE_DESC) { ${F} } }
    }`, { season: cur.season, year: cur.year }, "discovery");
    const rails = {};
    // topRated/movies feed the anime home's rails; the browse page keeps
    // its own order and ignores the extra keys.
    for (const k of ["trending","season","recent","upcoming","gems","classics","editors","topRated","movies"])
      rails[k] = (data?.[k]?.media || []).map(anilistItem).filter((i) => i?.poster_url);
    if (Object.values(rails).some((r) => r.length)) {
      animeDiscCache = rails;
      Object.values(rails).flat().forEach((i) => mergeItems([i]));
      try { localStorage.setItem("mivo-anime-discovery",
        JSON.stringify({ at: Date.now(), rails })); } catch { /* quota */ }
    }
    if (D.cat === "anime" && !D.q.trim()) {
      const live = $("#anime-discovery");
      if (live) animeDiscCache ? paintAnimeDiscovery(live, animeDiscCache)
        : live.innerHTML = `<p class="src-note">${t("animeLoadFail")}</p>`;
      else repaintAnimeHub();
    }
  } finally { animeDiscLoading = false; }
}
function animeLibraryHtml() {
  const entries = animeLibEntries()
    .filter((e) => e.status === animeLibTab && allowedContent(e.item));
  return `<div class="rh"><div><h2>${t("animeLibrary")}</h2><span class="rsub">${t("animeLibSub")}</span></div></div>
  <div class="tabs">${ANIME_LIB_STATUSES.map((k) =>
    `<button class="${animeLibTab === k ? "on" : ""}" data-a="anime-lib" data-k="${k}">${t("al" + k[0].toUpperCase() + k.slice(1))}</button>`).join("")}</div>
  ${entries.length ? `<div class="grid">${entries.map((e) => {
      const c = card(e.item);
      return c.replace(/<\/div><\/div>$/, `<span class="air-note">${esc(t("epProgress")(e.progress, e.total))}</span></div></div>`);
    }).join("")}</div>`
    : Empty("spark", t("alEmpty"), t("alEmptyBody"))}`;
}
function paintAnimeRows(box, rows) {
  const airing = (rows.airing || []).filter((r) =>
    allowedContent(r.item) && isAnime(r.item) && !inNotInt(r.item.id));
  const fresh = (rows.fresh || []).filter((r) =>
    allowedContent(r.item) && isAnime(r.item) && !inNotInt(r.item.id));
  const epCard = ({ item, ep }) => `<div class="mc lc" tabindex="0" role="button"
      data-a="anime-ep" data-id="${esc(item.id)}" data-season="${ep.season}" data-ep="${ep.episode}">
    <div class="poster">${ep.thumbnail_url
      ? `<img src="${esc(ep.thumbnail_url)}" alt="" loading="lazy">` : art(item, true)}
      <span class="ep-bdg">S${ep.season} · E${ep.episode}</span>
      <div class="po"><div class="top">${watchedBtn(item)}${wlBtn(item)}</div>
      <div class="mid"><button class="rb" data-a="anime-ep" data-id="${esc(item.id)}" data-season="${ep.season}" data-ep="${ep.episode}" aria-label="${t("play")}">${ic("play")}</button></div>
      <div class="bot"><span>${esc(fmtDate(ep.released))}</span></div></div></div>
    <div class="cap"><b>${esc(item.title)}</b><span>${esc(t("epReleased")(`S${ep.season} E${ep.episode}`, fmtDate(ep.released)))}${ep.name ? " · " + esc(ep.name) : ""}</span></div></div>`;
  box.innerHTML =
    (airing.length ? `<div class="rh"><div><h2>${t("currentlyAiring")}</h2><span class="rsub">${t("airingSub")}</span></div>
      <div class="ra"><button class="ib" data-a="car" data-d="-1" aria-label="Previous"><span class="flip">${ic("chevL")}</span></button>
      <button class="ib" data-a="car" data-d="1" aria-label="Next"><span class="flip">${ic("chevR")}</span></button></div></div>
      <div class="car">${airing.map(({ item, latest, next }) => {
        const c = card(item);
        return c.replace(/<\/div><\/div>$/, `<span class="air-note">${esc(next
          ? t("nextEpOn")(`S${next.season} E${next.episode}`, fmtDate(next.released))
          : t("latestEp")(`S${latest.season} E${latest.episode}`, fmtDate(latest.released)))}</span></div></div>`);
      }).join("")}</div>` : "")
    + (fresh.length ? `<div class="rh"><div><h2>${t("newEpisodes")}</h2><span class="rsub">${t("newEpSub")}</span></div>
      <div class="ra"><button class="ib" data-a="car" data-d="-1" aria-label="Previous"><span class="flip">${ic("chevL")}</span></button>
      <button class="ib" data-a="car" data-d="1" aria-label="Next"><span class="flip">${ic("chevR")}</span></button></div></div>
      <div class="car">${fresh.map(epCard).join("")}</div>` : "");
}
// ---------- Anime home ----------
// The anime section's own landing page: a full-bleed season hero, a
// season + genre bar, and anime-specific rails. Everything on it is
// built from what the section already fetches — the season chart
// (loadSeasonalAnime), the airing/new-episode rows (loadAnimeRows) and
// the discovery rails (loadAnimeDiscovery) — so it adds no request of
// its own and never invents a title, score or date. The browse page
// (search, filters, the full grid) stays one click away.
let animeBrowse = false;
const ANIME_HUB_CAP = 14;
// Browse boxes vs home rails: the three loaders below paint the browse
// page's own boxes when it is on screen and repaint the home when it is
// not, so both layouts share one data path.
const repaintAnimeHub = () => {
  const box = $("#anime-hub");
  if (!box || view !== "anime" || animeBrowse || D.q.trim()) return;
  const v = $("#view"), y = v?.scrollTop || 0;
  box.innerHTML = animeHubInner();
  if (y) v.scrollTop = y;
  scheduleArtwork(box);
  syncAllCarArrows(box);
};
const animePaintWhere = (box, paint) => box ? paint(box) : repaintAnimeHub();
const animeHubOn = () => view === "anime" && !animeBrowse && !D.q.trim();
// A card on the anime home is the ordinary card: the only difference is
// that the kind label ("Anime", on every card of an anime page) gives
// its place to the score, and an airing card can carry its episode.
const hubCard = (i, o = {}) => {
  let c = card(i);
  if (!c) return "";
  // Cinemeta writes a still-running series' year as "2015–"; the dash
  // reads as a typo next to a score.
  const yr = String(i.year || "").replace(/[\s\u2013\u2014-]+$/, "");
  if (+i.rating > 0 && yr)
    c = c.replace(`<span>${esc(i.year)} · ${esc(kindLabel(i))}</span>`,
      `<span>${esc(yr)} · ★ ${esc(i.rating)}</span>`);
  if (o.badge) c = c.replace('<div class="poster">',
    `<div class="poster"><span class="ep-bdg">${esc(o.badge)}</span>`);
  if (o.note) c = c.replace(/<\/div><\/div>$/,
    `<span class="air-note">${esc(o.note)}</span></div></div>`);
  return c;
};
const animeRail = (title, sub, items, o = {}) => {
  const list = (items || []).filter((i) => i && i.id).slice(0, ANIME_HUB_CAP);
  if (list.length < (o.min || 4)) return "";
  return `<section class="rail hub-rail">
    <div class="rh"><div><h2>${esc(title)}</h2>${sub ? `<span class="rsub">${esc(sub)}</span>` : ""}</div>
      <div class="ra">
        <button class="btn g sm explore" data-a="anime-browse" data-v="1">${t("seeAll")} <span class="flip">${ic("chevR")}</span></button>
        <button class="ib" data-a="car" data-d="-1" aria-label="Previous"><span class="flip">${ic("chevL")}</span></button>
        <button class="ib" data-a="car" data-d="1" aria-label="Next"><span class="flip">${ic("chevR")}</span></button>
      </div></div>
    <div class="car">${list.map((i) => hubCard(i, o.card ? o.card(i) : {})).join("")}</div>
  </section>`;
};
// Latest episodes read as frames, not posters: the episode thumbnail is
// the point, the badge says which episode.
const animeEpisodeRail = (fresh) => {
  const list = (fresh || []).slice(0, 10);
  if (list.length < 4) return "";
  return `<section class="rail hub-rail">
    <div class="rh"><div><h2>${t("newEpisodes")}</h2><span class="rsub">${t("newEpSub")}</span></div>
      <div class="ra">
        <button class="ib" data-a="car" data-d="-1" aria-label="Previous"><span class="flip">${ic("chevL")}</span></button>
        <button class="ib" data-a="car" data-d="1" aria-label="Next"><span class="flip">${ic("chevR")}</span></button>
      </div></div>
    <div class="car">${list.map(({ item, ep }) => `<div class="mc hub-ep" tabindex="0" role="button"
      data-a="anime-ep" data-id="${esc(item.id)}" data-season="${ep.season}" data-ep="${ep.episode}">
      <div class="poster">${ep.thumbnail_url ? `<img src="${esc(ep.thumbnail_url)}" alt="" loading="lazy">` : art(item, true)}
        <span class="ep-bdg">S${ep.season} · E${ep.episode}</span>
        <div class="po"><div class="top">${watchedBtn(item)}${wlBtn(item)}</div>
        <div class="mid"><button class="rb" data-a="anime-ep" data-id="${esc(item.id)}" data-season="${ep.season}" data-ep="${ep.episode}" aria-label="${t("play")}">${ic("play")}</button></div>
        <div class="bot"><span>${esc(fmtDate(ep.released))}</span></div></div></div>
      <div class="cap"><b>${esc(item.title)}</b><span>${esc(fmtDate(ep.released))}${ep.name ? " · " + esc(ep.name) : ""}</span></div></div>`).join("")}</div>
  </section>`;
};
// The hero carries the season itself: which season it is, how many
// titles are in it, and the one title the chart says people are
// actually watching. A title without banner artwork falls back to its
// poster through art(), never to a blank panel.
const animeHubHero = (season) => {
  const cur = animeSeasonSel;
  const pool = season.filter((i) => i.backdrop_url && i.overview && i.rating);
  pool.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  const item = pool[0] || season[0];
  if (!item) return `<section class="hub-hero hub-hero-skel" aria-hidden="true">
      <div class="hub-skel-copy"><span class="hub-skel-line" style="width:210px"></span>
      <span class="hub-skel-line hub-skel-t" style="width:min(460px,46vw)"></span>
      <span class="hub-skel-line" style="width:min(560px,60vw)"></span></div></section>`;
  const next = season.filter((i) => i.nextAiring?.at && i.id !== item.id)
    .sort((a, b) => a.nextAiring.at - b.nextAiring.at).slice(0, 3);
  return `<section class="spot spot-hero hub-hero" aria-roledescription="hero">
    <div class="slide on">
      <button class="spot-img" data-a="open" data-id="${esc(item.id)}" data-type="${esc(item.media_type)}" aria-label="${esc(item.title)}">${art(item, true, true)}</button>
      <div class="shade"></div>
      <div class="sc">
        <div class="hub-kicker"><span class="dot"></span><b>${esc(t("anime"))}</b><i></i><span>${esc(seasonLabel(cur.season, cur.year))}</span><i></i><span>${esc(t("seasonCount")(season.length, 0))}</span></div>
        ${titleLogoHtml(item, true)}
        ${meta(item)}
        ${item.overview ? `<p dir="auto">${esc(item.overview)}</p>` : ""}
        <div class="acts">
          <button class="btn p lg" data-a="watch" data-id="${esc(item.id)}">${ic("play")}${t("watchNow")}</button>
          <button class="btn s lg" data-a="open" data-id="${esc(item.id)}" data-type="${esc(item.media_type)}">${ic("info")}${t("moreDetails")}</button>
          <button class="btn s lg icon-only ${inList(item.id) ? "on" : ""}" data-a="wl" data-id="${esc(item.id)}" aria-pressed="${inList(item.id)}" aria-label="${inList(item.id) ? t("inLib") : t("addLib")}">${ic(inList(item.id) ? "check" : "plus")}</button>
        </div>
      </div>
      ${next.length ? `<aside class="hub-next"><h3>${ic("clock")}${esc(t("airingSchedule"))}</h3>
        ${next.map((i) => `<button class="hub-next-row" data-a="open" data-id="${esc(i.id)}" data-type="${esc(i.media_type)}">
          <span class="hub-next-th">${art(i)}</span>
          <span class="hub-next-tx"><b>${esc(i.title)}</b><small>${esc(t("nextAiring")(i.nextAiring.episode, fmtDate(new Date(i.nextAiring.at).toISOString())))}</small></span>
        </button>`).join("")}</aside>` : ""}
    </div>
  </section>`;
};
// Season switcher + genre strip: the two axes this catalogue is
// actually browsed by. Both reuse the actions the browse page already
// has; a genre opens the browse page filtered to it.
const animeHubBar = () => {
  const sel = animeSeasonSel, cur = currentAnimeSeason();
  const isCur = sel.season === cur.season && sel.year === cur.year;
  return `<div class="hub-bar">
    <div class="hub-seasons" role="group">
      ${ANIME_SEASONS.map((x) => `<button class="chip ${x === sel.season ? "on" : ""}" data-a="anime-season" data-k="${x}">${t(x.toLowerCase())}</button>`).join("")}
      <span class="hub-year">
        <button class="chip" data-a="anime-season-year" data-d="-1" aria-label="${sel.year - 1}">−</button>
        <b>${sel.year}</b>
        <button class="chip" data-a="anime-season-year" data-d="1" aria-label="${sel.year + 1}">+</button>
      </span>
      ${isCur ? "" : `<button class="chip on" data-a="anime-season-now">${t("thisSeason")}</button>`}
      <button class="btn g sm hub-browse" data-a="anime-browse" data-v="1">${ic("search")}${t("discover")}</button>
    </div>
    <div class="hub-genres" role="group">
      <span class="hub-lbl">${esc(t("genre"))}</span>
      ${ANIME_GENRE_CARDS.slice(0, 14).map(([g]) => `<button class="agenre" data-a="anime-genre-open" data-g="${esc(g)}">${esc(genreLabel(g))}</button>`).join("")}
    </div>
  </div>`;
};
function animeHubInner() {
  const season = hideNotInt(filterContent(animeSeasonState.items || []));
  const rows = animeRowsCache;
  const disc = animeDiscCache || {};
  mergeItems([...season, ...Object.values(disc).flat(),
    ...((rows?.airing || []).map((r) => r.item)), ...((rows?.fresh || []).map((r) => r.item))]);
  const seen = new Set();
  const fresh = (list) => {
    const out = [];
    for (const i of filterContent(hideNotInt(list || []))) {
      const k = normHistId(i.id);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(i);
    }
    return out;
  };
  const hero = season.filter((i) => i.backdrop_url && i.overview && i.rating)
    .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))[0] || season[0];
  if (hero) seen.add(normHistId(hero.id));
  const cont = continueWatching(20).filter((i) => isAnime(i) && allowedContent(i) && !inNotInt(i.id));
  cont.forEach((i) => seen.add(normHistId(i.id)));
  const airing = (rows?.airing || []).filter((r) => allowedContent(r.item) && isAnime(r.item) && !inNotInt(r.item.id));
  const seasonByPop = [...season].sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  const body = animeRail(t("contWatch"), "", cont, { cap: 12, min: 1 })
    + animeRail(t("animeTrending"), "", fresh(disc.trending))
    + animeRail(t("statusAiring"), t("airingSub"), airing.map((r) => r.item), {
      card: (i) => {
        const r = airing.find((x) => x.item.id === i.id);
        const ep = r?.next || r?.latest;
        return ep ? { badge: `S${ep.season} · E${ep.episode}`, note: fmtDate(ep.released) } : {};
      } })
    + animeRail(t("animePopSeason"), t("seasonCount")(season.length, 0), fresh(seasonByPop))
    + animeRail(t("sortRating"), "", fresh(disc.topRated))
    + animeEpisodeRail((rows?.fresh || []).filter((r) => allowedContent(r.item) && isAnime(r.item) && !inNotInt(r.item.id)))
    + animeRail(t("movies"), "", fresh(disc.movies))
    + animeRail(t("animeClassics"), "", fresh(disc.classics))
    + animeRail(t("animeUpcoming"), "", fresh(disc.upcoming));
  if (!season.length && !body) return animeHubBar()
    + `<div class="hub-empty">${Empty("spark", t("seasonEmpty"), t("animeLoadFail"),
      `<button class="btn p sm" data-a="anime-retry">${ic("refresh")}${t("retry")}</button>`)}</div>`;
  return animeHubHero(season) + animeHubBar() + body;
}
function vAnimeHome() {
  return `<div class="vin vin-anime"><div class="hub" id="anime-hub">${animeHubInner()}</div></div>`;
}
function vDiscover() {
  // Title follows the selected category tab (D.cat), never a page
  // preset: previously vDiscover("anime") forced D.cat back to
  // "anime" on every render, so picking Movies/TV Shows inside the
  // Anime (or Movies/TV) page just refreshed the same page.
  const title = t(D.cat === "movie" ? "movies" : D.cat === "tv" ? "tv" : D.cat === "anime" ? "anime" : D.cat === "animation" ? "animation" : "discover");
  const sub = t(D.cat === "movie" ? "moviesSub" : D.cat === "tv" ? "tvSub" : D.cat === "anime" ? "animeSub" : D.cat === "animation" ? "animationSub" : "discoverSub");
  const visibleAll = filterContent(allItems);
  const genres = [...new Set(["Action","Adventure","Animation","Comedy","Crime","Drama","Family","Horror","Romance","Sci-Fi","Thriller",
    ...visibleAll.flatMap((i) => i.genres || [])])]
    .filter((g) => allowedContent({ genres: [g] })).sort();
  const years = [...new Set(visibleAll.map(yearNum).filter(Boolean))].sort((a, b) => b - a).slice(0, 6);
  const catBtn = (k, l) => `<button class="${D.cat === k ? "on" : ""}" data-a="cat" data-k="${k}">${l}</button>`;
  return `<div class="vin"><div class="ph"><div><h1>${title}</h1><p>${sub}</p></div>${view === "anime" ? `<button class="btn s sm" data-a="anime-browse" data-v="0">${ic("home")}${esc(t("animeHome"))}</button>` : ""}</div>
  <div class="tabs">${catBtn("all", t("all"))}${catBtn("movie", t("movies"))}${catBtn("tv", t("tv"))}${catBtn("anime", t("anime"))}${catBtn("animation", t("animation"))}</div>
  <div class="fp"><div class="fr"><span class="fl">${t("genre")}</span><div class="ch">${genres.map((g) =>
    `<button class="chip ${D.genres.has(g) ? "on" : ""}" data-a="genre" data-g="${esc(g)}">${esc(genreLabel(g))}</button>`).join("")}</div></div>
  <div class="fr"><span class="fl">${t("filter")}</span>
    <select class="sel" data-a="sel2" data-k="year"><option value="any">${t("anyYear")}</option>
      ${years.map((y) => `<option ${D.year == y ? "selected" : ""}>${y}</option>`).join("")}
      <option value="older" ${D.year === "older" ? "selected" : ""}>${t("before2023")}</option></select>
    <select class="sel" data-a="sel2" data-k="rating">${[[0,t("anyRating")],[7,"7.0+"],[8,"8.0+"],[8.5,"8.5+"]].map(([v,l]) =>
      `<option value="${v}" ${D.rating == v ? "selected" : ""}>${l}</option>`).join("")}</select>
    <select class="sel" data-a="sel2" data-k="sort">${[["pop",t("mostPop")],...(D.cat === "anime" ? [["apop",t("sortPopularity")]] : []),["rate",t("topRated")],["new",t("newest")],["az",t("az")]].map(([v,l]) =>
      `<option value="${v}" ${D.sort === v ? "selected" : ""}>${l}</option>`).join("")}</select>
    ${D.cat === "anime" ? `<select class="sel" data-a="sel2" data-k="aFormat"><option value="any">${t("anyFormat")}</option>${["TV","MOVIE","OVA","ONA","SPECIAL","TV_SHORT"].map((x) => `<option value="${x}" ${D.aFormat === x ? "selected" : ""}>${esc(ORCH?.formatLabel ? ORCH.formatLabel(x) : x)}</option>`).join("")}</select>
    <select class="sel" data-a="sel2" data-k="aStatus"><option value="any">${t("anyStatus")}</option>${["RELEASING","FINISHED","NOT_YET_RELEASED","CANCELLED","HIATUS"].map((x) => `<option value="${x}" ${D.aStatus === x ? "selected" : ""}>${esc(animeStatusLabel(x))}</option>`).join("")}</select>
    <select class="sel" data-a="sel2" data-k="aSeason"><option value="any">${t("anySeason")}</option>${ANIME_SEASONS.map((x) => `<option value="${x}" ${D.aSeason === x ? "selected" : ""}>${t(x.toLowerCase())}</option>`).join("")}</select>
    <select class="sel" data-a="sel2" data-k="aStudio"><option value="any">${t("anyStudio")}</option>${[...new Set(filterContent(allItems).map((i) => i.studio).filter(Boolean))].sort().slice(0, 40).map((x) => `<option ${D.aStudio === x ? "selected" : ""}>${esc(x)}</option>`).join("")}</select>
    <select class="sel" data-a="sel2" data-k="aEps"><option value="any">${t("anyEps")}</option>${[["short",t("epsShort")],["mid",t("epsMid")],["long",t("epsLong")]].map(([v,l]) => `<option value="${v}" ${D.aEps === v ? "selected" : ""}>${l}</option>`).join("")}</select>` : ""}
    <div style="flex:1"></div><button class="btn g sm" data-a="reset">${t("reset")}</button>
    <div class="seg"><button class="${D.mode === "grid" ? "on" : ""}" data-a="view" data-k="grid" aria-label="Grid">${ic("grid")}</button>
    <button class="${D.mode === "list" ? "on" : ""}" data-a="view" data-k="list" aria-label="List">${ic("rows")}</button></div></div></div>
  ${D.cat === "anime" && !D.q.trim() ? `<div id="anime-discovery"></div>${animeGenreCardsHtml()}<div id="anime-seasonal"></div><div id="anime-rows"></div><div id="anime-library">${animeLibraryHtml()}</div>` : ""}
  <div class="rc" id="rc"></div><div id="results"></div></div>`;
}
function paintResults() {
  const el = $("#results"); if (!el) return;
  const a = filterData();
  // Searching must find Not-Interested titles too (that is how you
  // un-hide them); browse still hides them.
  const entries = catalogEntries(uniqItems(D.q.trim() ? a : hideNotInt(a)));
  $("#rc").textContent = entries.length ? t("titles")(entries.length) : "";
  // Query typed but its search has not landed yet: show the loader, not
  // a false "no titles match" (EXP.done may still be set from the
  // previous search/catalogue).
  const q = D.q.trim().toLowerCase();
  const pending = !!q && SEARCH.key !== q;
  // No sentinel id while pending: the input debounce (or render, when
  // arriving with a query) drives the search, not the scroll observer,
  // so each keystroke does not fire a full smart search.
  const tail = pending
    ? `<div class="loadmore">${t("loadingMore")}</div>`
    : EXP.done
    ? (a.length && !q ? `<div class="loadmore">${t("endCatalog")}</div>` : "")
    : `<div class="loadmore" id="sentinel">${EXP.loading ? t("loadingMore") : ""}</div>`;
  // Append-only fast path for infinite scroll: when the new result
  // list extends what is already painted (same filters, next page),
  // append just the new cards. Replacing #results wholesale on every
  // page collapsed the scroll height, clamped scrollTop and looked
  // like the page refreshed itself at the end.
  const grid = el.querySelector(":scope > .grid");
  if (grid && D.mode === "grid" && a.length) {
    const ekey = (id, season) => normHistId(id) + "|" + (season ?? "");
    const shown = [...grid.querySelectorAll(":scope > .mc")]
      .map((c) => ekey(c.dataset.id, c.dataset.season));
    const want = entries;
    const wantIds = want.map((i) => ekey(i.id, i._seasonEntry?.season));
    if (shown.length && shown.every((id, k) => wantIds[k] === id)) {
      const fresh = want.slice(shown.length);
      if (fresh.length) grid.insertAdjacentHTML("beforeend", fresh.map((i) => card(i)).join(""));
      const oldTail = el.querySelector(":scope > .loadmore");
      if (oldTail) oldTail.outerHTML = tail; else el.insertAdjacentHTML("beforeend", tail);
      scheduleArtwork(el);
      setupSentinel();
      maybeLearnSeasons(a);
      return;
    }
  }
  const viewEl = $("#view"), keepScroll = viewEl?.scrollTop || 0;
  el.style.minHeight = el.offsetHeight ? el.offsetHeight + "px" : "";
  el.innerHTML = (!a.length && EXP.done && !pending
    ? Empty("search", t("noMatch"), t("noMatchBody"), `<button class="btn p sm" data-a="reset">${t("clearFilters")}</button>`)
    : D.mode === "grid" ? Grid(a, null, !!D.q.trim())
    : entries.map((i) => `<div class="lrow" data-a="open" data-id="${esc(i.id)}" data-type="${esc(i.media_type)}"${i._seasonEntry ? ` data-season="${i._seasonEntry.season}"` : ""}>
        <div class="th">${art(i)}${hoverActs(i)}</div><div class="tx"><b>${esc(i.title)}</b>${i._seasonEntry ? `<small class="seq-line">${esc(i._seasonEntry.relationKind === "sequel" && i._seasonEntry.sequelOfSeason ? t("sequelToSeason")(i._seasonEntry.sequelOfSeason) : t("originalSeason"))}</small>` : ""}
        <div style="margin-top:3px">${meta(i)}</div><p>${esc(i.overview || "")}</p></div>
        ${wlBtn(i)}<button class="btn p sm" data-a="watch" data-id="${esc(i.id)}"${i._seasonEntry ? ` data-season="${i._seasonEntry.season}"` : ""}>${ic("play")}${t("watchNow")}</button></div>`).join("")) + tail;
  if (viewEl && keepScroll) viewEl.scrollTop = keepScroll;
  requestAnimationFrame(() => { el.style.minHeight = ""; });
  scheduleArtwork(el);
  setupSentinel();
  maybeLearnSeasons(a);
}
// Derived-part learning hook for browse/search: learn the season
// structure of the first unknown series on screen, then repaint
// once so any named part-entries appear beside their parent.
// Attempted ids are remembered, so this never loops or refetches.
function maybeLearnSeasons(items) {
  learnSeasonsFor(items, 16).then((learned) => {
    if (learned && CATALOG_VIEWS.includes(view)
        && document.getElementById("results")) paintResults();
  }).catch(() => {});
}

// Server-side pagination for Discover: pages of 50 from the catalogs
// matching the current category / single genre / search text.
function exploreKey() {
  return [D.cat, D.q.trim().toLowerCase(), [...D.genres].sort().join(",")].join("|");
}
function exploreRequests(skip) {
  const genre = D.genres.size === 1 ? [...D.genres][0] : null;
  const q = D.q.trim() || null;
  // Fetch the correct catalog kind(s) for the tab server-side, not
  // just client-filter a mixed page: Movies -> movie catalog only,
  // TV -> series only, Anime/Animation -> Animation genre from
  // both catalogs (the verified split happens in filterData),
  // All -> both catalogs.
  const types = D.cat === "movie" ? ["movie"] : D.cat === "tv" ? ["series"]
    : ["movie", "series"];
  return types.map((type) => ({
    mediaType: type,
    genre: D.cat === "anime" || D.cat === "animation" ? "Animation" : genre,
    skip, search: q,
  }));
}
async function loadMore() {
  const key = exploreKey();
  // A load for the current key is already running, or this catalogue is
  // exhausted: nothing to do. A load for a *stale* key (query/category
  // changed mid-flight) must not block the new one — previously the
  // stale completion returned without clearing EXP.loading, so every
  // later loadMore() was refused and "Loading more titles…" stuck
  // forever with 0 titles.
  if (EXP.key === key && (EXP.loading || EXP.done)) return;
  if (EXP.key !== key) { EXP.key = key; EXP.skip = 0; EXP.done = false; EXP.gen++; }
  const gen = EXP.gen;
  if (!invoke) { EXP.done = true; EXP.loading = false; paintResults(); return; }
  const q = D.q.trim();
  if (q && SEARCH.key === q.toLowerCase()) {
    // This query already searched (e.g. tab switch): results are in
    // SEARCH, no pages to load.
    EXP.done = true; EXP.loading = false; paintResults(); return;
  }
  EXP.loading = true;
  const sent = $("#sentinel"); if (sent) sent.textContent = t("loadingMore");
  if (q) {
    try {
      const items = await catalogSearch( { query: q });
      if (gen !== EXP.gen) return; // superseded; newer load owns the flags
      SEARCH.key = q.toLowerCase();
      SEARCH.items = items || [];
      mergeItems(SEARCH.items);
    } catch {
      if (gen !== EXP.gen) return;
      SEARCH.key = q.toLowerCase(); SEARCH.items = [];
    }
    EXP.done = true; // search is one shot, no further pages
    EXP.loading = false;
    if (CATALOG_VIEWS.includes(view)) paintResults();
    return;
  }
  try {
    const pages = await Promise.all(exploreRequests(EXP.skip)
      .map((r) => catalogPage({ ...r, raw: true }).catch(() => [])));
    if (gen !== EXP.gen) return; // filters changed mid-flight
    const total = pages.reduce((n, p) => n + p.length, 0);
    mergeItems(pages.flat());
    EXP.skip += 50;
    if (total === 0 || pages.every((p) => p.length < 10)) EXP.done = true;
  } catch { if (gen === EXP.gen) EXP.done = true; }
  if (gen !== EXP.gen) return;
  EXP.loading = false;
  if (CATALOG_VIEWS.includes(view)) paintResults();
}
let sentinelIO = null;
function setupSentinel() {
  sentinelIO?.disconnect();
  const el = $("#sentinel");
  if (!el) return;
  sentinelIO = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) loadMore();
  }, { root: $("#view"), rootMargin: "800px" });
  sentinelIO.observe(el);
}
function resetExplore() {
  EXP.key = ""; EXP.skip = 0; EXP.done = false; EXP.gen++;
}

const fmtDate = (x) => {
  if (!x) return "";
  const d = new Date(x);
  return isNaN(d) ? String(x).slice(0, 10) : d.toLocaleDateString(uiLocale(), { day: "numeric", month: "short", year: "numeric" });
};
const watchedEps = (item) => new Set((item.episodes || [])
  .filter((e) => isEpWatched(item, e))
  .map((e) => `S${e.season} E${e.episode}`));
// The one episode the user is standing on / continues from.
// An unfinished resume point wins (standing on E7 must not also
// mark E1 "Start here" just because E1-E6 were never marked
// watched); otherwise continue after the furthest watched episode
// instead of jumping back to the first unwatched one. Only a
// series with no position at all starts at its first unwatched.
const nextEpisode = (item) => {
  // v1.8.29: specials (S0) never win the Play/prep target on sort
  // order — the target flipped S1E1 <-> S0E1 (prep ep=0x1 in his
  // log). Exact resume still wins; see ORCH.nextEpisodeTarget.
  const prog = latestProgress(item);
  if (ORCH?.nextEpisodeTarget)
    return ORCH.nextEpisodeTarget(item.episodes, watchedEps(item),
      prog?.label ? normEpLabel(prog.label) : null);
  const eps = [...(item.episodes || [])].sort((a, b) => a.season - b.season || a.episode - b.episode);
  return eps[0] || null;
};
function episodesHtml(item, season, currentEp = null) {
  let eps = (item.episodes || []).filter((e) => e.season === season)
    .sort((a, b) => a.episode - b.episode);
  if (!eps.length) return `<p class="src-note">${esc(t("episodesEmpty"))}</p>`;
  if (epDesc) eps = [...eps].reverse();
  // Huge seasons (1000+ rows) stay light on old hardware: render a
  // bounded window; reverse order reaches the other end.
  const EP_ROW_CAP = 300;
  const epOverflow = Math.max(0, eps.length - EP_ROW_CAP);
  if (epOverflow) eps = eps.slice(0, EP_ROW_CAP);
  const seen = watchedEps(item);
  // Exactly one highlighted episode: while one is playing (watch
  // page) it alone is marked — no second "Start here / Up next"
  // highlight on another episode at the same time.
  const nx = currentEp ? null : nextEpisode(item);
  // Duplicate episode thumbnails: Cinemeta often repeats one series
  // image (or none, and the fallback chain landed on the backdrop)
  // for every episode, so the list was the same picture 25 times.
  // A thumbnail only counts when it is the episode's own: present,
  // not the series poster/backdrop, and not shared by 3+ episodes.
  const thumbCount = new Map();
  for (const e of item.episodes || [])
    if (e.thumbnail_url) thumbCount.set(e.thumbnail_url, (thumbCount.get(e.thumbnail_url) || 0) + 1);
  const epThumb = (e) => (e.thumbnail_url
    && e.thumbnail_url !== item.backdrop_url && e.thumbnail_url !== item.poster_url
    && (thumbCount.get(e.thumbnail_url) || 0) < 3) ? e.thumbnail_url : null;
  const epArt = (e, idx = 99) => { const raw = epThumb(e);
    // Cinemeta stills redirect to TMDB w780 (~59KB each); w185 is
    // ~6KB and paints instantly in the 196px row, w342 upgrades
    // behind it (v1.4.4: stills were placeholders on screen).
    const th = raw ? raw.replace("/w780.", "/w185.").replace("/w500.", "/w185.").replace("/w342.", "/w185.") : null;
    const thBig = th && th.includes("/w185.") ? th.replace("/w185.", "/w342.") : null;
    // No fallback to series art (that is the duplicate); without an
    // own still, a distinct designed placeholder per episode.
    const generic = ORCH?.genericEpisodeName
      ? ORCH.genericEpisodeName(e.name, e.episode) : !e.name;
    // v1.8.26 item 8: no still -> the tile shows the episode
    // number (E7), not the clipped series title; no year line.
    return art({ id: "", title: th ? (e.name || item.title)
        : `E${e.episode}`,
      year: null, genres: [],
      backdrop_url: th, poster_url: null, logo_url: null },
      true, false, false, idx < 8, thBig); };
  return `<div class="ep-list">${eps.map((e, epIdx) => {
    const label = `S${e.season} E${e.episode}`;
    const isWatched = seen.has(label);
    const isCur = !!currentEp && currentEp.season === e.season && currentEp.episode === e.episode;
    const isNext = !isCur && !!nx && nx.season === e.season && nx.episode === e.episode;
    // v1.8.137 honest state (GOT frame): selected != playing.
    // "Now playing" only after a confirmed first frame and not
    // in the fail shell; loading/failed shows no pill.
    const isPlaying = isCur && !!playCtx?.session?.confirmed
      && !playerFailState;
    const pill = isPlaying ? `<span class="pill rd"><i></i>${t("nowPlaying")}</span>`
      : isNext && progressFor(item, e) ? `<span class="pill rd"><i></i>${t("resume")}</span>`
      : isWatched ? `<span class="pill ok">${ic("check")}${t("watched")}</span>`
      : isNext ? `<span class="pill rd"><i></i>${seen.size ? t("upNext") : t("startHere")}</span>` : "";
    const favEp = isFavEpisode(item, e);
    return `<div class="er ${isNext ? "nx" : ""} ${isCur ? "cur" : ""} ${isWatched ? "seen" : ""}" tabindex="0" role="button" data-a="episode" data-season="${e.season}" data-ep="${e.episode}"${isCur ? ' aria-current="true"' : ""}>
      <span class="en">${e.episode}</span>
      <span class="th">${epArt(e, epIdx)}<span class="pl2">${ic("play")}</span>${progressBar(progressFor(item, e))}</span>
      <span class="tx"><span class="eh"><b>${esc(e.name || t("episodeN")(e.episode))}</b>${+e.rating > 0 ? `<span class="rt3">★ ${esc(e.rating)}</span>` : ""}</span>
      <small>S${e.season} · E${e.episode}${e.released ? " · " + esc(fmtDate(e.released)) : ""}${e.runtime ? " · " + esc(e.runtime) : ""}</small>
      ${e.overview ? `<p class="${settings.spoilers && !isWatched ? "spo" : ""}">${esc(e.overview)}</p>` : ""}</span>
      <span class="ea">${pill}<button class="ib epfav ${favEp ? "on" : ""}" data-a="ep-fav" data-season="${e.season}" data-ep="${e.episode}" aria-pressed="${favEp}" aria-label="${favEp ? t("unfavEpisode") : t("favEpisode")}" title="${favEp ? t("unfavEpisode") : t("favEpisode")}">${ic("heart")}</button><button class="ib epw ${isWatched ? "on" : ""}" data-a="ep-watched" data-season="${e.season}" data-ep="${e.episode}" aria-pressed="${isWatched}" aria-label="${isWatched ? t("unmarkEpWatched") : t("markEpWatched")}" title="${isWatched ? t("unmarkEpWatched") : t("markEpWatched")}">${ic(isWatched ? "check" : "eye")}</button><button class="ib" data-a="epdl" data-season="${e.season}" data-ep="${e.episode}" aria-label="${t("downloadEp")}" title="${t("downloadEp")}">${ic("download")}</button></span>
    </div>`;
  }).join("")}${epOverflow ? `<p class="src-note">${esc(t("epMoreNote")(epOverflow))}</p>` : ""}</div>`;
}
// Episode art/metadata enrichment (v1.8.12): AniList rows are
// synthetic ("Episode N", no still) and Cinemeta sometimes repeats
// one series image for every episode, so the list was red
// placeholders. Real per-episode rows are fetched behind Details
// from AniList streamingEpisodes (title + thumbnail), Jikan
// (anime title/aired/score) and TVMaze (still/summary/airdate),
// merged by ORCH.mergeEpisodeMetadata — a real title or distinct
// still already present is never replaced, and nothing is invented
// when every source is empty. Cached 7 days per work.
const episodeArtTried = new Set();
async function episodeRowsAniList(item) {
  const m = String(item.id || "").match(/^anilist:(\d+)$/);
  if (!m) return [];
  const data = await anilistRaw(
    "query ($id: Int) { Media(id: $id, type: ANIME) { streamingEpisodes { title thumbnail } } }",
    { id: +m[1] }, "episode-art");
  return (data?.Media?.streamingEpisodes || [])
    .map((r) => ORCH.streamingEpisodeRow(r)).filter(Boolean);
}
async function episodeRowsJikan(item) {
  const seasons = [...new Set((item.episodes || []).map((e) => e.season))];
  // A MAL entry is one cour; only map it onto a single-season list.
  if (seasons.length !== 1 || seasons[0] !== 1 || !isLikelyAnime(item)) return [];
  let malId = item.mal_id || null;
  if (!malId) { try { malId = (await malLookup(item))?.malId || null; } catch { /* no MAL id */ } }
  if (!malId) return [];
  const rows = [];
  for (let page = 1; page <= 5; page++) {
    const j = await malFetchJson(
      `https://api.jikan.moe/v4/anime/${malId}/episodes?page=${page}`);
    for (const e of j?.data || []) {
      const name = e.title && !/^episode\s*\d+$/i.test(e.title) ? e.title : null;
      rows.push({ season: 1, episode: e.mal_id, name,
        released: e.aired || null,
        rating: typeof e.score === "number" ? e.score : null });
    }
    if (!j?.pagination?.has_next_page || rows.length >= item.episodes.length) break;
  }
  return rows;
}
async function episodeRowsTvMaze(item) {
  let show = null;
  if (/^tt\d+$/.test(item.id)) {
    show = await malFetchJson("https://api.tvmaze.com/lookup/shows?imdb=" + item.id);
  } else {
    // v1.8.26 item 9: a colon suffix 404s singlesearch; retry
    // with the title before the colon.
    const titles = ORCH?.tvmazeSearchTitles
      ? ORCH.tvmazeSearchTitles(item.romajiTitle || item.title)
      : [item.romajiTitle || item.title];
    for (const q of titles) {
      try {
        show = await malFetchJson("https://api.tvmaze.com/singlesearch/shows?q="
          + encodeURIComponent(q));
      } catch { show = null; }
      if (show?.id) break;
      // singlesearch 404s on long/localized titles; the ranked
      // search still finds the show, gated by the same score below.
      try {
        const hits = await malFetchJson("https://api.tvmaze.com/search/shows?q="
          + encodeURIComponent(q));
        const best = (hits || []).map((h) => h.show).filter((x) => x?.id)
          .sort((a, b) => malTitleScore(item, [b.name],
              parseInt(String(b.premiered || "").slice(0, 4), 10) || null, b.type)
            - malTitleScore(item, [a.name],
              parseInt(String(a.premiered || "").slice(0, 4), 10) || null, a.type))[0];
        if (best) { show = best; break; }
      } catch { /* keep trying the next title form */ }
    }
    const year = parseInt(String(show?.premiered || "").slice(0, 4), 10) || null;
    if (!show?.id || malTitleScore(item, [show.name], year, show.type) < 70)
      return [];
  }
  if (!show?.id) return [];
  const rows = await malFetchJson(`https://api.tvmaze.com/shows/${show.id}/episodes`);
  const list = (rows || []).filter((e) => e.number >= 1);
  const maxSeason = Math.max(0, ...list.map((e) => e.season || 0));
  // An AniList entry is one season renumbered from S1: TVMaze's S1
  // is only that season when the show has one season, or the title
  // itself names the season (then that season maps onto S1).
  const named = ORCH?.explicitSeasonOf ? ORCH.explicitSeasonOf(item.title) : null;
  const single = [...new Set((item.episodes || []).map((e) => e.season))].length === 1;
  let mapSeason = null, offset = 0;
  if (String(item.id).startsWith("anilist:") && single) {
    // Split-cour mapping (v1.8.38): Part 2 / Final Season rows
    // sit at an offset inside the parent season; mapping the
    // whole season onto local 1..N labelled Part 2 with
    // Part 1 titles. The proven mapping also feeds the hunt
    // (local E1 = parent E13/E17).
    const partMap = ORCH?.seasonPartMapping
      ? ORCH.seasonPartMapping(list, item) : null;
    if (partMap) {
      mapSeason = partMap.season; offset = partMap.offset;
      item._partMap = partMap;
    } else if (named) mapSeason = named;
    else if (maxSeason > 1) {
      // v1.8.26 item 9: map onto the season whose premiere year
      // or episode count matches; no match stays honest-empty.
      mapSeason = ORCH?.pickTvmazeSeason
        ? ORCH.pickTvmazeSeason(list, item) : null;
      if (!mapSeason) return [];
    }
  }
  return list
    .filter((e) => (mapSeason == null || e.season === mapSeason)
      && e.number > offset
      && (!offset || e.number <= offset + (item.episodes || []).length))
    .map((e) => ({ season: mapSeason == null ? e.season : 1,
      episode: e.number - offset,
      name: e.name && !/^episode\s*\d+$/i.test(e.name) ? e.name : null,
      overview: e.summary ? e.summary.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : null,
      thumbnail_url: e.image?.medium || e.image?.original || null,
      released: e.airdate || null,
      rating: typeof e.rating?.average === "number" ? e.rating.average : null,
      runtime: e.runtime ? e.runtime + " min" : null }));
}
async function episodeRowsCinemeta(item) {
  const tt = await resolveImdbId(item);
  if (!tt || !ORCH?.cinemetaEpisodeRows) return [];
  const det = await catalogDetails({ id: tt, mediaType: "series" });
  // Proven split-cour offset feeds the hunt's dual numbering.
  const partMap = ORCH?.seasonPartMapping
    ? ORCH.seasonPartMapping(det?.episodes || [], item) : null;
  if (partMap) item._partMap = partMap;
  return ORCH.cinemetaEpisodeRows(det?.episodes || [], item);
}
async function loadEpisodeArt(item = currentItem) {
  if (!item?.episodes?.length || !ORCH?.episodeArtNeeds) return;
  if (!ORCH.episodeArtNeeds(item.episodes, item).needed) return;
  // v3 (v1.8.38): v2 rows can carry Part 1 titles/stills on
  // Part 2 episodes; never replay them.
  const key = "v3|" + normHistId(item.id) + "|" + item.episodes.length + "|"
    + [...new Set(item.episodes.map((e) => e.season))].join(",");
  if (episodeArtTried.has(key)) return;
  episodeArtTried.add(key);
  let rows = null;
  const cache = store("mivo-episode-art-cache", {});
  const hit = cache[key];
  if (hit?.rows?.length && Date.now() - hit.at < 7 * 86400000) rows = hit.rows;
  else {
    const settled = await Promise.allSettled([
      episodeRowsAniList(item), episodeRowsJikan(item),
      episodeRowsTvMaze(item), episodeRowsCinemeta(item)]);
    // Merge priority: Cinemeta < TVMaze < Jikan < AniList, so an
    // AniList streaming thumbnail/title wins while the others
    // fill aired/score/summary/still gaps it does not carry.
    rows = [settled[3], settled[2], settled[1], settled[0]]
      .flatMap((r) => r.status === "fulfilled" ? r.value : []);
    if (rows.length) {
      const next = { ...cache, [key]: { at: Date.now(), rows } };
      const keys = Object.keys(next);
      if (keys.length > 60) for (const k of keys.slice(0, keys.length - 60)) delete next[k];
      try { localStorage.setItem("mivo-episode-art-cache", JSON.stringify(next)); }
      catch { /* quota: session merge still applies */ }
    }
  }
  if (!rows?.length) { episodeArtTried.delete(key); return; }
  const merged = ORCH.mergeEpisodeMetadata(item.episodes, rows, item);
  if (!merged.changed) return;
  item.episodes = merged.episodes;
  phaseLog(`episode-art ${item.id} enriched=${merged.changed}/${item.episodes.length}`);
  if (currentItem?.id !== item.id) return;
  const box = document.getElementById("episodes");
  if (box) {
    const season = view === "watch" ? (watchCtx?.season ?? selSeason) : selSeason;
    box.innerHTML = episodesHtml(item, season,
      view === "watch" ? watchCtx?.episode : null);
    scheduleArtwork(box);
  }
  if (view === "watch" && watchCtx?.item?.id === item.id) {
    const info = document.getElementById("watch-info");
    if (info) info.innerHTML = watchInfoHtml(item, watchCtx.episode);
  }
}
// Trailer / OP / ED window: playback stays inside this modal
// window — never fullscreen, never the dedicated player. User
// correction (v1.5.3): a YouTube trailer plays normally in
// YouTube's own embedded player here; official OP/ED direct media
// still plays in Mivo's <video>. Movie/episode streams are never
// embeds.
let trailerModalItem = null, trailerModalMedia = null;
let trailerModalGen = 0, trailerModalHls = null;
function openTrailerModal(item, media = null, opts = {}) {
  if (!item || !allowedContent(item)
      || (!item.trailer_youtube_id && !media?.url)) {
    if (item && !allowedContent(item)) blockedContentToast();
    return;
  }
  closeTrailerModal();
  trailerModalItem = item;
  trailerModalMedia = media;
  const label = media?.label || t("trailer");
  const title = media?.title || item.title;
  const sub = media?.subtitle
    || `${t("trailer")} · ${kindLabel(item)}${item.year ? " · " + item.year : ""}`;
  const thumb = media?.thumb || (item.trailer_youtube_id
    ? `https://i.ytimg.com/vi/${encodeURIComponent(item.trailer_youtube_id)}/hqdefault.jpg`
    : item.backdrop_url || item.poster_url || "");
  const el = document.createElement("div");
  el.className = "trl"; el.id = "trl";
  el.innerHTML = `<div class="trb" role="dialog" aria-modal="true" aria-label="${esc(label)}">
    <div class="trv"><span class="lbl2">${esc(label)}</span>
      <button class="xb" data-a="trclose" aria-label="${t("cancel")}">${ic("x")}</button>
      <button class="trplay" data-a="trailer-play" aria-label="${esc(label)}">
        ${thumb ? `<img src="${esc(thumb)}" alt="">` : ""}
        <span class="dbanner-trailer-ic">${ic("play")}</span><span>${media ? t("play") : t("playTrailer")}</span></button></div>
    <div class="trinfo"><div><b>${esc(title)}</b><small>${esc(sub)}</small></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn p" data-a="watch" data-id="${esc(item.id)}">${ic("play")}${t("watchNow")}</button>
        <button class="btn s" data-a="wl" data-id="${esc(item.id)}" aria-pressed="${inList(item.id)}">${ic(inList(item.id) ? "check" : "plus")}${inList(item.id) ? t("inLib") : t("addLib")}</button>
      </div></div></div>`;
  el.addEventListener("mousedown", (e) => { if (e.target === el) closeTrailerModal(); });
  $("#layer").appendChild(el);
  if (opts.autoplay) playTrailerInModal();
}
function closeTrailerModal() {
  trailerModalGen++;
  try { trailerModalHls?.destroy(); } catch { /* already gone */ }
  trailerModalHls = null;
  const v = $("#trl video");
  if (v) { try { v.pause(); v.removeAttribute("src"); v.load(); } catch { /* gone */ } }
  const frame = $("#trl iframe");
  if (frame) frame.src = "about:blank";
  $("#trl")?.remove();
  trailerModalItem = null;
  trailerModalMedia = null;
}
async function playTrailerInModal() {
  const item = trailerModalItem, media = trailerModalMedia;
  const box = $("#trl .trv");
  if (!item || !allowedContent(item) || !box) return;
  const gen = ++trailerModalGen;
  box.querySelector(".trplay")?.remove();
  box.querySelector(".trerror")?.remove();
  box.querySelector("iframe, video")?.remove();
  if (!media?.url && item.trailer_youtube_id) {
    const embed = ORCH?.youtubeTrailerEmbedUrl
      ? ORCH.youtubeTrailerEmbedUrl(item.trailer_youtube_id) : null;
    if (embed) {
      const frame = document.createElement("iframe");
      frame.className = "trvideo";
      frame.src = embed;
      frame.title = `${item.title} — ${t("trailer")}`;
      frame.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
      frame.allowFullscreen = true;
      frame.referrerPolicy = "strict-origin-when-cross-origin";
      box.appendChild(frame);
      return;
    }
  }
  const load = document.createElement("div");
  load.className = "trload";
  load.innerHTML = `<div class="spin"></div><p>${t("loading")}</p>`;
  box.appendChild(load);
  const url = media?.url || null;
  const hls = /\.m3u8(\?|$)/i.test(url || "");
  if (gen !== trailerModalGen || !document.body.contains(box)) return;
  load.remove();
  if (!url) {
    toast(media ? t("themeFail") : t("trailerFail"), "alert");
    box.insertAdjacentHTML("beforeend",
      `<div class="trerror"><p>${media ? t("themeFail") : t("trailerFail")}</p>
       <button class="btn s" data-a="trailer-play">${t("retry")}</button></div>`);
    return;
  }
  const v = document.createElement("video");
  v.className = "trvideo";
  v.controls = true;
  v.autoplay = true;
  v.playsInline = true;
  v.preload = "auto";
  const poster = media?.thumb || item.backdrop_url || item.poster_url;
  if (poster) v.poster = poster;
  box.appendChild(v);
  if (hls) {
    const ok = await ensureHls().catch(() => false);
    if (gen !== trailerModalGen || !document.body.contains(box)) return;
    if (ok && window.Hls?.isSupported?.()) {
      trailerModalHls = new window.Hls({ maxBufferLength: 30 });
      trailerModalHls.loadSource(url);
      trailerModalHls.attachMedia(v);
    } else v.src = url;
  } else v.src = url;
  v.addEventListener("error", () => {
    if (gen !== trailerModalGen || !document.body.contains(box)) return;
    toast(media ? t("themeFail") : t("trailerFail"), "alert");
  }, { once: true });
  v.play().catch(() => { /* controls stay for a manual start */ });
}
function setupSpy() {
  const v = $("#view"), tabs = $$(".dtabs button");
  const back = $(".dback-in"), backBox = $(".dback");
  if (!tabs.length && !back) return;
  const ids = tabs.map((b) => b.dataset.t);
  const parallax = back && !reducedMotion() && !liteMode();
  let ticking = false;
  const paint = () => {
    ticking = false;
    if (ids.length) {
      let cur = ids[0];
      ids.forEach((i) => { const e = document.getElementById(i); if (e && e.getBoundingClientRect().top <= 150) cur = i; });
      tabs.forEach((b) => b.classList.toggle("on", b.dataset.t === cur));
    }
    if (parallax) {
      // No translate drift: the bleed area it needed cropped the
      // top of the banner art (heads cut off). Fade only.
      const y = Math.min(v.scrollTop, backBox.offsetHeight);
      backBox.style.opacity = String(1 - Math.min(0.35, y / (backBox.offsetHeight * 2.4)));
    }
  };
  v.onscroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(paint); } };
}
// ---------- More Like This: genuinely similar, never random ----------
// Candidates come from the item's own genre catalog pages (same media
// type) plus everything already in memory, then are ranked by a
// similarity score. Hard rules: same type (movie/series), anime stays
// anime (and non-anime never gets anime), at least one shared genre
// (a non-Animation one when the item has any), never the item itself.
// Similarity policy lives in similar.js (loaded before this file).
const { normGenre, genreSet, simScore, rankSimilar } = window.MivoSimilar.createSimilarity({
  normId: (id) => ORCH.normalizeHistoryId(id),
  isAnime, isAnimation, yearNum, ratingNum,
  filterContent: (list) => filterContent(list),
  isAdultItem: (item) => isAdultItem(item),
});
const SIM_CACHE = new Map();
const CATALOG_GENRES = { action:"Action", adventure:"Adventure", animation:"Animation", biography:"Biography",
  comedy:"Comedy", crime:"Crime", documentary:"Documentary", drama:"Drama", family:"Family", fantasy:"Fantasy",
  history:"History", horror:"Horror", music:"Music", musical:"Musical", mystery:"Mystery", romance:"Romance",
  "sci-fi":"Sci-Fi", sport:"Sport", thriller:"Thriller", war:"War", western:"Western" };
async function similarFor(item) {
  const key = normHistId(item.id) + "|" + (contentFilterOn() ? "filtered" : "all");
  if (SIM_CACHE.has(key)) return SIM_CACHE.get(key);
  let pool = filterContent(allItems);
  if (invoke && item.genres?.length) {
    // Fetch the item's own genre pages, same type. Non-Animation genres
    // first (they define the classification); Animation always included
    // for anime so candidates carry the anime tag.
    const gs = [...genreSet(item)].sort((x, y) => (x === "animation") - (y === "animation"))
      .map((g) => CATALOG_GENRES[g]).filter(Boolean);
    let fetchGenres = gs.slice(0, 3);
    if (isAnime(item) && gs.includes("Animation") && !fetchGenres.includes("Animation"))
      fetchGenres = [...fetchGenres.slice(0, 2), "Animation"];
    const type = item.media_type === "series" ? "series" : "movie";
    const fetchPage = (genre, skip) => catalogPage(
      { mediaType: type, genre, skip, search: null })
      .then((items) => (items || []).map((c) => ({
        ...c, genres: [...new Set([...(c.genres || []), genre])] })))
      .catch(() => []);
    if (fetchGenres.length) {
      const reqs = fetchGenres.map((g) => fetchPage(g, 0));
      reqs.push(fetchPage(fetchGenres[0], 50)); // deeper pool, same genre
      const pages = await Promise.all(reqs);
      pool = [...pool, ...pages.flat()];
      mergeItems(pages.flat());
      if (rankSimilar(item, pool).length < 8) { // widen once, same genres
        const more = await Promise.all([
          fetchPage(fetchGenres[0], 100),
          ...fetchGenres.slice(1).map((g) => fetchPage(g, 50))]);
        pool = [...pool, ...more.flat()];
        mergeItems(more.flat());
      }
    }
  }
  const ranked = filterContent(hideNotInt(rankSimilar(item, pool)));
  SIM_CACHE.set(key, ranked);
  return ranked;
}

// ---------- IMDb link (work details) ----------
// Cinemeta titles carry their canonical IMDb id, so those open the
// exact IMDb title page. AniList-only works have no IMDb id in their
// metadata; for them the button is an honest IMDb title search
// (title + year) rather than a guessed title page.
const imdbIdOf = (item) => {
  const raw = String(item?.imdb_id || item?.canonicalId || item?.id || "");
  const m = raw.match(/(?:^|:)(tt\d+)(?::\d+:\d+)?$/); // episode-suffixed id
  if (m) return m[1];
  if (String(item?.id || "").startsWith("anilist:")) {
    try {
      const hit = JSON.parse(localStorage.getItem("mivo-imdb-art-v1")
        || "{}")[item.id];
      if (/^tt\d+$/.test(String(hit?.tt || ""))) return hit.tt;
    } catch { /* cache is best-effort */ }
  }
  return null;
};
const imdbUrlOf = (item) => {
  const id = imdbIdOf(item);
  if (id) return `https://www.imdb.com/title/${id}/`;
  const year = String(item?.year || "").match(/\d{4}/)?.[0];
  const q = [item?.title, year].filter(Boolean).join(" ");
  return "https://www.imdb.com/find/?s=tt&q=" + encodeURIComponent(q);
};
// Creative external rating cards: every work gets an IMDb card with
// its real IMDb rating (Cinemeta's imdbRating for tt ids; fetched
// from Cinemeta when only a canonical id is known — an AniList
// average is never passed off as an IMDb rating). Anime also gets
// the matching MyAnimeList card beside it (malBoxHtml below), each
// showing its own score and opening the work's page there.
const imdbRatingOf = (item) => {
  if (item?._imdbRating) return item._imdbRating;
  if (/^tt\d+$/.test(String(item?.id || ""))) {
    const r = parseFloat(item.rating);
    return r > 0 ? r : null; // "0" is no rating
  }
  return null;
};
const extScoreHtml = (score) => score != null
  ? `${ic("star", "f")}${score.toFixed(1)}<small>/ 10</small>`
  : `<span class="ext-none">—</span>`;
const imdbCardHtml = (item) => {
  const id = imdbIdOf(item), score = imdbRatingOf(item);
  return `<button class="ext-card imdb" data-a="ext-open" data-url="${esc(imdbUrlOf(item))}"
    title="${esc(id ? t("imdbOpen") : t("imdbSearch"))}">
    <span class="ext-top"><span class="imdb-badge">IMDb</span></span>
    <span class="ext-score" id="imdb-score">${score != null ? extScoreHtml(score)
      : id ? `<span class="ext-none">…</span>` : extScoreHtml(null)}</span>
    <span class="ext-bar"><i id="imdb-bar" style="width:${score != null ? Math.round(score * 10) : 0}%"></i></span>
    <span class="ext-sub" id="imdb-sub">${score != null ? t("imdbRating") : id ? t("imdbRating") : t("extNoRating")} · ${id ? t("imdbOpen") : t("imdbSearch")}</span>
  </button>`;
};
const extRatingsHtml = (item) => `<div class="ext-row">${imdbCardHtml(item)}${isLikelyAnime(item) ? malBoxHtml(item) : ""}</div>`;
async function loadImdbRating() {
  const item = currentItem, el = document.getElementById("imdb-score");
  if (!item || !el || imdbRatingOf(item) != null) return;
  const id = imdbIdOf(item);
  if (!id) return;
  try {
    const kind = item.media_type === "series" ? "series" : "movie";
    const data = await malFetchJson(`${CINEMETA}/meta/${kind}/${id}.json`);
    const r = parseFloat(data?.meta?.imdbRating);
    if (!(r > 0) || currentItem?.id !== item.id) return;
    item._imdbRating = r;
    const score = document.getElementById("imdb-score");
    if (score) score.innerHTML = extScoreHtml(r);
    const bar = document.getElementById("imdb-bar");
    if (bar) bar.style.width = Math.round(r * 10) + "%";
  } catch { /* fall through to the honest placeholder below */ }
  if (currentItem?.id === item.id && imdbRatingOf(item) == null) {
    const score = document.getElementById("imdb-score");
    if (score) score.innerHTML = extScoreHtml(null);
    const sub = document.getElementById("imdb-sub");
    if (sub) sub.textContent = `${t("extNoRating")} · ${t("imdbOpen")}`;
  }
}

// ---------- MyAnimeList link + score (anime details) ----------
// AniList GraphQL maps a title to its MAL id (idMal); Jikan (the
// public MAL API, no key) then supplies the real MAL score / rank /
// members. Nothing is invented: if either hop fails the panel falls
// back to a plain MAL search link, and an AniList percentage is only
// ever shown labelled as AniList, never as a MAL score. Results are
// cached 7 days so reopening Details is instant and Jikan's rate
// limit is respected. All of this runs after Details paints.
const malSearchUrl = (title) =>
  "https://myanimelist.net/anime.php?q=" + encodeURIComponent(title || "");
// For MAL/provider decisions a slim copy with no origin data may
// still be anime; a known non-Japanese origin never is. The Anime
// section itself uses the strict isAnime above.
const isLikelyAnime = (i) => !!i && (isAnime(i)
  || (isAnimated(i) && !i.country && !i.language));
const malNorm = (x) => String(x || "").toLowerCase()
  .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff]+/g, " ").trim();
function malTitleScore(item, titles, year, type) {
  const want = malNorm(item.title), wt = new Set(want.split(" ").filter(Boolean));
  let best = 0;
  for (const raw of titles || []) {
    const got = malNorm(raw);
    if (!got) continue;
    if (got === want) best = Math.max(best, 100);
    else if (got.includes(want) || want.includes(got)) best = Math.max(best, 70);
    else {
      const gt = new Set(got.split(" ").filter(Boolean));
      const hit = [...wt].filter((w) => gt.has(w)).length;
      if (wt.size) best = Math.max(best, Math.round(60 * hit / Math.max(wt.size, gt.size)));
    }
  }
  const y = parseInt(item.year, 10);
  // Year is a gate, not a penalty: Ranma 1989 vs the 2024 remake
  // scored 81 and passed. A season/part/final marker explains a
  // later year (Apothecary S3 vs its 2023 parent); nothing else does.
  const seasonMarked = /\b(season|part|final|cour)\b/i
    .test(String(item.title || "") + " " + (titles || []).join(" "));
  if (y && year && Math.abs(y - year) > 3 && !seasonMarked) return -Infinity;
  if (y && year) best += Math.abs(y - year) <= 1 ? 12 : Math.abs(y - year) > 3 ? -25 : 0;
  if (type) best += (item.media_type === "movie") === /movie/i.test(type) ? 6 : -6;
  return best;
}
async function malFetchJson(url, opts, timeoutMs = 7000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.json();
  } finally { clearTimeout(timer); }
}
async function malViaAniList(item) {
  const gql = "query ($s: String) { Page(perPage: 10) { media(search: $s, type: ANIME, sort: SEARCH_MATCH) { idMal title { romaji english native } synonyms seasonYear format averageScore } } }";
  const data = await malFetchJson("https://graphql.anilist.co", { method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query: gql, variables: { s: item.title } }) });
  let best = null;
  for (const m of data?.data?.Page?.media || []) {
    const score = malTitleScore(item,
      [m.title?.romaji, m.title?.english, m.title?.native, ...(m.synonyms || [])],
      m.seasonYear, m.format);
    if (!best || score > best.score) best = { score, m };
  }
  if (!best || best.score < 55) return null;
  // v1.8.134 Fool Night: keep the identity titles AniList knows.
  // A Cinemeta anime item carries only the English name, so the
  // hunt searched one spelling on every source and read
  // no-results everywhere; romaji/native are the other spellings
  // anime sites index.
  return { malId: best.m.idMal || null, anilistScore: best.m.averageScore || null,
    romajiTitle: best.m.title?.romaji || null,
    nativeTitle: best.m.title?.native || null,
    synonyms: (best.m.synonyms || []).slice(0, 4) };
}
const malFromJikan = (a) => a?.mal_id ? {
  malId: a.mal_id, url: a.url || `https://myanimelist.net/anime/${a.mal_id}`,
  title: a.title || null, titleEnglish: a.title_english || null,
  score: typeof a.score === "number" ? a.score : null,
  scoredBy: a.scored_by || null, rank: a.rank || null,
  popularity: a.popularity || null, members: a.members || null,
  type: a.type || null, episodes: a.episodes || null,
  status: a.status || null, year: a.year || a.aired?.prop?.from?.year || null,
  season: a.season || null } : null;
// Jikan rate-limits hard (~3 req/s) and Details fires several
// lookups at once, so one 429 used to kill the whole MAL lookup —
// and the scoreless fallback was then cached for 7 days, which is
// why the card kept saying "MAL score unavailable" (JoJo screenshot).
// Now every source is tried independently with retries, the Rust
// side adds Jikan-retry + the MAL page itself as sources, and a
// scoreless result is never cached.
const malSleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function malFetchRetry(url, tries = 3) {
  let err = null;
  for (let i = 0; i < tries; i++) {
    try { return await malFetchJson(url); } catch (e) {
      err = e;
      if (i + 1 < tries) await malSleep(900 * (i + 1));
    }
  }
  throw err;
}
async function malById(malId) {
  // Race every source at once (Rust Jikan+MAL page vs WebView
  // Jikan): sequential retries stacked to 20s+ of "…" in the chip
  // (Re:Zero screenshot). First real score wins.
  const tries = [];
  if (invoke) tries.push(invoke("mal_details", { malId: +malId })
    .then((d) => (d && typeof d.score === "number" ? d : null)).catch(() => null));
  tries.push(malFetchJson(`https://api.jikan.moe/v4/anime/${malId}`)
    .then((j) => { const d = malFromJikan(j?.data);
      return d?.score != null ? d : null; }).catch(() => null));
  return await new Promise((resolve) => {
    let left = tries.length;
    const timer = setTimeout(() => resolve(null), 7000);
    for (const p of tries) p.then((v) => {
      if (v) { clearTimeout(timer); resolve(v); }
      else if (--left === 0) { clearTimeout(timer); resolve(null); }
    });
  });
}
async function malLookup(item) {
  const key = "v3|" + normHistId(item.id) + "|" + malNorm(item.title);
  const cache = store("mivo-mal-cache", {});
  const hit = cache[key];
  if (hit?.data?.score != null && Date.now() - hit.at < 7 * 86400000) return hit.data;
  let malId = item.mal_id || null, anilistScore = null;
  // AniList mapping and Jikan title search run together: waiting
  // for one to fail before starting the other was most of the
  // chip's loading time.
  const jikanSearch = () => malFetchRetry("https://api.jikan.moe/v4/anime?limit=10&q="
    + encodeURIComponent(item.title), 2).then((j) => {
      let best = null;
      for (const a of j?.data || []) {
        const score = malTitleScore(item,
          [a.title, a.title_english, a.title_japanese,
           ...(a.title_synonyms || [])],
          a.year || a.aired?.prop?.from?.year, a.type);
        if (!best || score > best.score) best = { score, a };
      }
      return best && best.score >= 55 ? malFromJikan(best.a) : null;
    }).catch(() => null);
  let searched = null;
  if (!malId) {
    const [a, js] = await Promise.all([
      malViaAniList(item).catch(() => null), jikanSearch()]);
    if (a) { malId = a.malId; anilistScore = a.anilistScore;
      if (!item.romajiTitle && a.romajiTitle) item.romajiTitle = a.romajiTitle;
      if (!item.nativeTitle && a.nativeTitle) item.nativeTitle = a.nativeTitle;
      if (!item.synonyms?.length && a.synonyms?.length) item.synonyms = a.synonyms; }
    searched = js;
    if (!malId && searched) malId = searched.malId;
  }
  let data = malId ? await malById(malId) : null;
  if (!data && searched?.score != null) data = searched;
  if (!data && !searched) {
    try {
      const j = await malFetchRetry("https://api.jikan.moe/v4/anime?limit=10&q="
        + encodeURIComponent(item.title), 2);
      let best = null;
      for (const a of j?.data || []) {
        const score = malTitleScore(item,
          [a.title, a.title_english, a.title_japanese,
           ...(a.title_synonyms || [])],
          a.year || a.aired?.prop?.from?.year, a.type);
        if (!best || score > best.score) best = { score, a };
      }
      if (best && best.score >= 55) {
        data = malFromJikan(best.a);
        if (data && data.score == null) data = await malById(data.malId) || data;
        if (data) malId = data.malId;
      }
    } catch { /* search down too: link-only fallback below */ }
  }
  if (!data && malId) data = { malId, score: null,
    url: `https://myanimelist.net/anime/${malId}` };
  if (data && anilistScore) data.anilistScore = anilistScore;
  if (data?.score != null) {
    const next = { ...cache, [key]: { at: Date.now(), data } };
    const keys = Object.keys(next);
    if (keys.length > 120) for (const k of keys.slice(0, keys.length - 120)) delete next[k];
    try { localStorage.setItem("mivo-mal-cache", JSON.stringify(next)); } catch { /* quota */ }
  }
  return data;
}

// ---------- official anime openings & endings (v1.4.8) ----------
// AnimeThemes holds the anime's actual OP/ED sequences (creditless
// where available). Looked up by the exact MAL entry (season-aware
// on a derived season page), cached 7 days, and painted into the
// Trailers & Extras section as cards that play in the trailer
// window. No match / API down = no cards, never invented themes.
let detailsThemes = { itemId: null, themes: [] };
async function animeThemesFor(item, malIdOverride = null) {
  let malId = malIdOverride || item.mal_id || null;
  if (!malId) {
    try { malId = (await malLookup(item))?.malId || null; } catch { /* none */ }
  }
  if (!malId) return [];
  const cache = store("mivo-anime-themes", {});
  const hit = cache[malId];
  if (hit?.themes?.length && Date.now() - hit.at < 7 * 86400000)
    return hit.themes;
  const qs = new URLSearchParams({
    include: "animethemes.animethemeentries.videos,animethemes.song.artists",
    "filter[has]": "resources",
    "filter[site]": "myanimelist",
    "filter[external_id]": String(malId),
  });
  const data = await malFetchJson(`https://api.animethemes.moe/anime?${qs}`);
  const themes = ORCH?.normalizeAnimeThemes
    ? ORCH.normalizeAnimeThemes(data) : [];
  if (themes.length) {
    const next = { ...cache, [malId]: { at: Date.now(), themes } };
    const keys = Object.keys(next);
    if (keys.length > 80) for (const k of keys.slice(0, keys.length - 80)) delete next[k];
    try { localStorage.setItem("mivo-anime-themes", JSON.stringify(next)); } catch { /* quota */ }
  }
  return themes;
}
const themeLabel = (th) => th.type === "OP"
  ? t("officialOpening")(th.sequence) : t("officialEnding")(th.sequence);
function themeCardsHtml(item, themes) {
  return themes.map((th, i) => `<button class="tc theme-card" data-a="theme-play" data-i="${i}">
    <span class="poster">${art(item, true)}
    <span class="theme-bdg">${th.type}${th.sequence}${th.version ? " v" + th.version : ""}</span>
    <span class="tplay"><i>${ic("play")}</i></span></span>
    <span class="cap"><b>${esc(themeLabel(th))}${th.version ? " v" + th.version : ""}</b>
    <span>${esc([th.song, th.artists].filter(Boolean).join(" — ") || item.title)}</span></span></button>`).join("");
}
async function loadAnimeThemes() {
  const item = currentItem, viewAt = view;
  if (!item || !allowedContent(item) || !isLikelyAnime(item)
      || !["details", "season"].includes(viewAt)) return;
  let malId = null;
  if (viewAt === "season" && seasonPage?.season != null) {
    try {
      malId = await aniskipMalId(item,
        { season: seasonPage.season, episode: 1 });
    } catch { /* series entry fallback below */ }
  }
  const themes = await animeThemesFor(item, malId).catch(() => []);
  if (currentItem?.id !== item.id || view !== viewAt) return;
  const sec = document.getElementById("sec-tr");
  if (!sec) return;
  sec.querySelector("#themes-loading")?.remove();
  if (!themes.length) {
    // No official OP/ED found: drop the placeholder section (and
    // its tab) unless a real trailer card is keeping it alive.
    if (!sec.querySelector(".tc")) {
      sec.remove();
      document.querySelector('.dtabs button[data-t="sec-tr"]')?.remove();
    }
    return;
  }
  detailsThemes = { itemId: item.id, themes };
  const car = sec.querySelector(".car");
  if (car && !car.querySelector(".theme-card")) {
    car.insertAdjacentHTML("beforeend", themeCardsHtml(item, themes));
    scheduleArtwork(sec);
  }
}

// ---------- AniSkip exact skip timings (anime) ----------
// The skip button must appear only while the real OP/ED/recap is on
// screen — never over the normal scene before it. AniSkip
// (api.aniskip.com, no key) holds crowd-sourced start/end seconds
// per MAL entry + episode; episodeLength is required so it can pick
// the submission matching this encode. No data = no button, never a
// guessed 90-second intro.
const ANISKIP_TYPES = ["op", "mixed-op", "recap", "ed", "mixed-ed"];
const seasonMarkerRe = (n) => {
  const ord = { 2: "2nd", 3: "3rd" }[n] || `${n}th`;
  const roman = { 2: "ii", 3: "iii", 4: "iv", 5: "v", 6: "vi" }[n];
  const parts = [`season ${n}`, `${ord} season`, `part ${n}`];
  if (roman) parts.push(roman);
  return new RegExp(`(^| )(${parts.join("|")})( |$)`);
};
// MAL entry for this exact season. AniList entries are per-season, so
// an anilist:/mal_id item is already exact. A Cinemeta series is one
// entry for all seasons while MAL splits them, so season > 1 needs a
// candidate whose title actually carries that season marker —
// falling back to the season-1 entry would show season-1 timings on
// season-2 scenes, which is the bug being fixed. No marker = null.
async function aniskipMalId(item, ep) {
  if (item.mal_id) return +item.mal_id;
  const season = ep?.season || 1;
  if (season <= 1) {
    try { return (await malLookup(item))?.malId || null; } catch { return null; }
  }
  try {
    const gql = "query ($s: String) { Page(perPage: 15) { media(search: $s, type: ANIME, sort: SEARCH_MATCH) { idMal title { romaji english native } synonyms seasonYear format } } }";
    const data = await malFetchJson("https://graphql.anilist.co", { method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query: gql,
        variables: { s: `${item.title} Season ${season}` } }) });
    const marker = seasonMarkerRe(season);
    let best = null;
    for (const m of data?.data?.Page?.media || []) {
      if (!m.idMal) continue;
      const titles = [m.title?.romaji, m.title?.english, m.title?.native,
        ...(m.synonyms || [])].filter(Boolean);
      if (!titles.some((x) => marker.test(" " + malNorm(x) + " "))) continue;
      const score = malTitleScore(item, titles, null, m.format);
      if (!best || score > best.score) best = { score, malId: m.idMal };
    }
    return best && best.score >= 40 ? best.malId : null;
  } catch { return null; }
}
// Segments [{type,start,end}] for this episode, or [] when AniSkip
// has none / the title is not anime. Cached: hits 30 days, misses
// 3 days, keyed by MAL entry + episode; a cached answer fetched for
// a very different encode length is refetched.
async function fetchSkipSegments(item, ep, duration) {
  if (!ep?.episode || !(duration > 60) || !isLikelyAnime(item)) return [];
  const malId = await aniskipMalId(item, ep);
  if (!malId) return [];
  const key = `${malId}:${ep.episode}`;
  const cache = store("mivo-aniskip", {});
  const hit = cache[key];
  if (hit && Math.abs((hit.len || 0) - duration) <= 45
      && Date.now() - hit.at < (hit.segs?.length ? 30 : 3) * 86400000)
    return hit.segs || [];
  let segs = [];
  try {
    const qs = ANISKIP_TYPES.map((x) => `types[]=${x}`).join("&");
    const d = await malFetchJson(
      `https://api.aniskip.com/v2/skip-times/${malId}/${ep.episode}?${qs}`
      + `&episodeLength=${Math.round(duration)}`);
    segs = (d?.results || [])
      .map((r) => ({ type: r.skipType,
        start: r.interval?.startTime, end: r.interval?.endTime }))
      .filter((x) => ANISKIP_TYPES.includes(x.type)
        && isFinite(x.start) && isFinite(x.end)
        && x.start >= 0 && x.end > x.start + 3 && x.end <= duration + 30)
      .sort((a, b) => a.start - b.start);
  } catch { return []; /* offline/404: no button, retry next play */ }
  const next = { ...cache, [key]: { at: Date.now(), len: Math.round(duration), segs } };
  const keys = Object.keys(next);
  if (keys.length > 300) for (const k of keys.slice(0, keys.length - 300)) delete next[k];
  try { localStorage.setItem("mivo-aniskip", JSON.stringify(next)); } catch { /* quota */ }
  return segs;
}

const malFmt = (n) => n == null ? null
  : n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M"
  : n >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K" : String(n);
function malBoxHtml(item) {
  return `<div class="ext-card mal" id="mal-box" role="button" tabindex="0"
    data-a="ext-open" data-url="${esc(malSearchUrl(item.title))}"
    title="${esc(t("malOpen"))}">
    <span class="ext-top"><span class="mal-badge">MAL</span></span>
    <span class="ext-score"><span class="ext-none">…</span></span>
    <span class="ext-bar"><i style="width:0%"></i></span>
    <span class="ext-sub">${t("malLoading")}</span>
  </div>`;
}
function malPaint(item, d) {
  const box = document.getElementById("mal-box");
  if (!box || !["details", "season"].includes(view) || currentItem?.id !== item.id) return;
  if (!d) {
    box.dataset.url = malSearchUrl(item.title);
    box.title = t("malSearch");
    box.innerHTML = `<span class="ext-top"><span class="mal-badge">MAL</span></span>
      <span class="ext-score">${extScoreHtml(null)}</span>
      <span class="ext-bar"><i style="width:0%"></i></span>
      <span class="ext-sub">${t("malNotFound")}</span>`;
    return;
  }
  const stats = [
    d.rank ? `${t("malRank")} #${d.rank}` : null,
    d.popularity ? `${t("malPopularity")} #${d.popularity}` : null,
    d.members ? `${malFmt(d.members)} ${t("malMembers")}` : null,
    [d.type, d.episodes ? `${d.episodes} ep` : null,
     d.season && d.year ? `${d.season} ${d.year}` : d.year].filter(Boolean).join(" · ") || null,
    d.anilistScore ? `${t("anilistScore")} ${d.anilistScore}%` : null,
  ].filter(Boolean);
  box.dataset.url = d.url;
  box.title = [t("malOpen"),
    d.score != null ? `${t("malScore")} ${d.score.toFixed(2)}/10` : t("malScoreNa"),
    ...stats].join(" · ");
  box.innerHTML = `<span class="ext-top"><span class="mal-badge">MAL</span></span>
    <span class="ext-score">${d.score != null
      ? `${ic("star", "f")}${d.score.toFixed(2)}<small>/ 10</small>`
      : extScoreHtml(null)}</span>
    <span class="ext-bar"><i style="width:${d.score != null ? Math.round(d.score * 10) : 0}%"></i></span>
    <span class="ext-sub">${d.score != null
      ? `${t("malScore")}${d.scoredBy ? " " + t("malScoredBy")(malFmt(d.scoredBy)) : ""}`
      : t("malScoreNa")}${stats.length ? " · " + stats.map(esc).join(" · ") : ""}</span>
    <span class="mal-acts">
      <button class="btn g sm" data-a="ext-open"
        data-url="https://myanimelist.net/ownlist/anime/add?selected_series_id=${d.malId}" title="${esc(t("malAdd"))}">${ic("plus")}${t("malAdd")}</button>
    </span>`;
}
async function loadMalBox() {
  const item = currentItem;
  if (!item || !document.getElementById("mal-box")) return;
  let d = null;
  try { d = await malLookup(item); } catch { d = null; }
  malPaint(item, d);
  // Known MAL id but still no score (all sources were rate-limited
  // in the same burst): one quiet retry a few seconds later, and
  // repaint in place if it lands — no refresh needed from him.
  if (d?.malId && d.score == null) {
    await malSleep(6000);
    if (currentItem?.id !== item.id || !document.getElementById("mal-box")) return;
    const retry = await malById(d.malId).catch(() => null);
    if (retry?.score != null) {
      if (d.anilistScore) retry.anilistScore = d.anilistScore;
      malPaint(item, retry);
    }
  }
}

// ---------- characters & their actors ----------
// Cinemeta cast carries actor names only. The character each actor
// plays is enriched after Details paints, from real public sources:
// AniList (anime: character + Japanese voice actor + character art),
// TVMaze (series: character + actor + art), Wikidata (movies/series:
// cast member P161 with character-role qualifier P453). Results are
// merged with the known cast (nobody disappears), cached 7 days, and
// a failed lookup simply leaves the actor-only cards. No invented
// character names, ever.
const CAST_LISTS = new Map();
const cleanBio = (v) => String(v || "").replace(/~![\s\S]*?!~/g, "").replace(/<[^>]+>/g, " ").replace(/[_*`#]/g, "").replace(/\s+/g, " ").trim().slice(0, 1200) || null;
const castCardsHtml = (list, item) => { CAST_LISTS.set(normHistId(item.id), list); return list.map((c, idx) => {
  const actor = c.actor || "", character = c.character || "";
  const main = character || actor;
  const initials = main.split(" ").map((x) => x[0]).slice(0, 2).join("");
  const sub = character && actor
    ? `${c.voice ? t("voiceBy") : t("playedBy")} ${actor}` : "";
  const subHtml = character && actor
    ? `<span class="cm-actor">${c.voice ? t("voiceBy") : t("playedBy")} <button class="name-link" data-a="person-works" data-name="${esc(actor)}" title="${esc(t("allWorks")(actor))}">${esc(actor)}</button></span>` : "";
  return `<div class="cm" data-a="char-open" data-idx="${idx}" data-name="${esc(actor || character)}" data-character="${esc(character)}" data-id="${esc(item.id)}" tabindex="0" role="button" title="${esc(sub ? main + " — " + sub : main)}"><div class="cav" ${!c.photo && actor ? `data-cast-name="${esc(actor)}"` : ""} style="background:linear-gradient(135deg,#28282D,#202024)">${c.photo ? `<img src="${esc(c.photo)}" alt="" loading="lazy">` : ""}${esc(initials)}</div><b>${esc(main)}</b>${subHtml}${c.role ? `<span class="cm-role">${esc(c.role)}</span>` : ""}<button class="char-heart ${inFavChars(actor || character, item.id) ? "on" : ""}" data-a="char-fav" data-name="${esc(actor || character)}" data-character="${esc(character)}" data-id="${esc(item.id)}" aria-label="${t("favCharacters")}" aria-pressed="${inFavChars(actor || character, item.id)}">${ic("heart")}</button></div>`;
}).join(""); };
async function charactersViaAniList(item) {
  const fields = "characters(sort:ROLE,perPage:25){edges{role node{id name{full native} image{large} description(asHtml:false) age gender dateOfBirth{year month day} bloodType favourites} voiceActors(language:JAPANESE){name{full} image{large}}}}";
  let arg = null;
  const m = String(item.id).match(/^anilist:(\d+)$/);
  if (m) arg = `id:${m[1]}`;
  else if (item.mal_id) arg = `idMal:${+item.mal_id}`;
  else {
    const d = await malFetchJson("https://graphql.anilist.co", { method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query: "query($s:String){Page(perPage:10){media(search:$s,type:ANIME,sort:SEARCH_MATCH){id title{romaji english native} synonyms seasonYear format}}}",
        variables: { s: item.title } }) });
    let best = null;
    for (const x of d?.data?.Page?.media || []) {
      const score = malTitleScore(item,
        [x.title?.romaji, x.title?.english, x.title?.native, ...(x.synonyms || [])],
        x.seasonYear, x.format);
      if (!best || score > best.score) best = { score, x };
    }
    if (!best || best.score < 55) return [];
    arg = `id:${best.x.id}`;
  }
  const d = await malFetchJson("https://graphql.anilist.co", { method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query: `query{Media(${arg},type:ANIME){idMal ${fields}}}` }) });
  const malId = d?.data?.Media?.idMal || item.mal_id || null;
  return (d?.data?.Media?.characters?.edges || []).map((e) => ({ _malId: malId, _anilistCharId: e.node?.id || null,
    character: e.node?.name?.full || null,
    actor: e.voiceActors?.[0]?.name?.full || null,
    photo: e.node?.image?.large || e.voiceActors?.[0]?.image?.large || null,
    role: e.role ? e.role.charAt(0) + e.role.slice(1).toLowerCase() : null,
    bio: cleanBio(e.node?.description), bioSource: "anilist",
    age: ORCH?.sanitizeCharacterAge
      ? ORCH.sanitizeCharacterAge(e.node?.age, { fictional: true })
      : e.node?.age || null,
    gender: e.node?.gender || null, bloodType: e.node?.bloodType || null,
    favourites: e.node?.favourites || null, native: e.node?.name?.native || null,
    birthday: e.node?.dateOfBirth?.month ? `${e.node.dateOfBirth.day || ""}/${e.node.dateOfBirth.month}${e.node.dateOfBirth.year ? "/" + e.node.dateOfBirth.year : ""}` : null,
    voice: true })).filter((c) => c.character);
}

// Jikan (public MyAnimeList API) is the preferred description
// source for anime characters (user correction): AniList still
// supplies art/voice/facts, but a MAL "about" replaces its bio
// whenever MAL has one. MAL lists names as "Family, Given" —
// match on token sets.
const charNameKey = (v) => String(v || "").toLowerCase()
  .replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean).sort().join(" ");
async function jikanCharAbout(malCharId) {
  const d = await malFetchJson(`https://api.jikan.moe/v4/characters/${malCharId}`);
  return cleanBio(d?.data?.about);
}
async function jikanCharacterRows(item, malId) {
  if (!malId) { try { malId = (await malLookup(item))?.malId; } catch { /* none */ } }
  if (!malId) return [];
  const d = await malFetchJson(`https://api.jikan.moe/v4/anime/${malId}/characters`);
  return (d?.data || []).slice(0, 25).map((e) => {
    const va = (e.voice_actors || []).find((v) => v.language === "Japanese")
      || (e.voice_actors || [])[0];
    const raw = e.character?.name || "";
    const character = raw.includes(",")
      ? raw.split(",").map((x) => x.trim()).reverse().join(" ") : raw;
    return { character, actor: va?.person?.name || null, voice: true,
      photo: e.character?.images?.jpg?.image_url || null,
      role: e.role || null, _malCharId: e.character?.mal_id || null,
      _malId: malId };
  }).filter((c) => c.character);
}
async function fillMalBios(rows, limit = 12) {
  // First rows only, in small batches, so a slow/rate-limited
  // Jikan never stalls Details. The modal lazily fetches the rest
  // by exact MAL character id when opened.
  const targets = (rows || []).filter((r) => r._malCharId && r.bioSource !== "mal")
    .slice(0, limit);
  for (let i = 0; i < targets.length; i += 3) {
    await Promise.all(targets.slice(i, i + 3).map(async (r) => {
      try {
        const bio = await jikanCharAbout(r._malCharId);
        if (bio) { r.bio = bio; r.bioSource = "mal"; }
      } catch { /* keep AniList fallback */ }
    }));
  }
  return rows;
}
async function charactersViaJikan(item, malId) {
  const rows = await jikanCharacterRows(item, malId);
  return fillMalBios(rows);
}
// Prefer MAL descriptions on AniList rows, matched by name. The
// MAL character id is retained even when its about text is empty,
// so opening that character can retry MAL directly.
function mergeMalCharacterBios(rows, malRows) {
  const byKey = new Map((malRows || []).map((c) =>
    [charNameKey(c.character), c]));
  for (const r of rows || []) {
    const hit = byKey.get(charNameKey(r.character));
    if (!hit) continue;
    r._malCharId = hit._malCharId || r._malCharId || null;
    r._malId = hit._malId || r._malId || null;
    if (hit.bio) { r.bio = hit.bio; r.bioSource = "mal"; }
    if (!r.photo && hit.photo) r.photo = hit.photo;
    if (!r.actor && hit.actor) r.actor = hit.actor;
  }
  return rows;
}
async function charactersViaTvMaze(item) {
  const show = await malFetchJson("https://api.tvmaze.com/singlesearch/shows?q="
    + encodeURIComponent(item.title));
  if (!show?.id) return [];
  const ext = show.externals?.imdb;
  if (ext && ext !== item.id) return [];
  if (!ext && malTitleScore(item, [show.name],
    show.premiered ? +show.premiered.slice(0, 4) : null, "TV") < 55) return [];
  const cast = await malFetchJson(`https://api.tvmaze.com/shows/${show.id}/cast`);
  const seen = new Set(), out = [];
  for (const c of cast || []) {
    const character = c.character?.name, actor = c.person?.name;
    if (!character || !actor) continue;
    const k = (character + "|" + actor).toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ character, actor, voice: !!c.voice,
      photo: c.character?.image?.original || c.character?.image?.medium || c.person?.image?.medium || null,
      actorAge: ORCH?.ageFromDates
        ? ORCH.ageFromDates(c.person?.birthday, c.person?.deathday) : null,
      gender: c.person?.gender || null, birthday: c.person?.birthday || null,
      deathday: c.person?.deathday || null });
    if (out.length >= 40) break;
  }
  return out;
}
async function charactersViaWikidata(item) {
  const lang = ["ar","eg"].includes(settings.lang) ? "ar,en" : "en";
  const q = `SELECT ?actorLabel ?charLabel ?image ?dob ?dod ?desc WHERE { ?w wdt:P345 "${item.id}". ?w p:P161 ?s. ?s ps:P161 ?actor. OPTIONAL { ?s pq:P453 ?char. } OPTIONAL { ?actor wdt:P18 ?image. } OPTIONAL { ?actor wdt:P569 ?dob. } OPTIONAL { ?actor wdt:P570 ?dod. } OPTIONAL { ?actor schema:description ?desc. FILTER(LANG(?desc) IN ("en","ar")) } SERVICE wikibase:label { bd:serviceParam wikibase:language "${lang}". } } LIMIT 60`;
  const d = await malFetchJson("https://query.wikidata.org/sparql?format=json&query="
    + encodeURIComponent(q));
  const clean = (v) => v && !/^Q\d+$/.test(v) ? v : null;
  const byActor = new Map();
  for (const b of d?.results?.bindings || []) {
    const actor = clean(b.actorLabel?.value);
    if (!actor) continue;
    const prev = byActor.get(actor.toLowerCase());
    const birthday = b.dob?.value ? b.dob.value.slice(0, 10) : null;
    const deathday = b.dod?.value ? b.dod.value.slice(0, 10) : null;
    const row = { actor, character: clean(b.charLabel?.value),
      photo: b.image?.value || null, bio: cleanBio(b.desc?.value),
      actorAge: ORCH?.ageFromDates
        ? ORCH.ageFromDates(birthday, deathday) : null,
      birthday, deathday };
    if (!prev || (!prev.character && row.character)) byActor.set(actor.toLowerCase(), row);
  }
  return [...byActor.values()];
}
async function charactersFor(item) {
  const key = "v5|" + normHistId(item.id) + "|" + (["ar","eg"].includes(settings.lang) ? "ar" : "en");
  const cache = store("mivo-characters-cache", {});
  const hit = cache[key];
  if (hit && Date.now() - hit.at < 7 * 86400000) {
    return (hit.data || []).map((c) => ORCH?.sanitizeCharacterFacts
      ? ORCH.sanitizeCharacterFacts(c) : c);
  }
  let found = [];
  if (isLikelyAnime(item)) {
    // AniList and MAL race in parallel: AniList for art/facts/voice,
    // MAL for the preferred character descriptions. Neither source
    // waits for the other to fail first.
    const [ani, mal] = await Promise.allSettled([
      charactersViaAniList(item), charactersViaJikan(item),
    ]);
    const aniRows = ani.status === "fulfilled" ? ani.value : [];
    const malRows = mal.status === "fulfilled" ? mal.value : [];
    found = aniRows.some((c) => c.character)
      ? mergeMalCharacterBios(aniRows, malRows) : malRows;
    if (!found.some((c) => c.character)) {
      // AniList/Jikan both empty (rate limit, unindexed title):
      // TVMaze/Wikidata still know the cast of many anime series.
      // Actor-only cards with real names beat three initials.
      for (const fn of [charactersViaTvMaze, charactersViaWikidata]) {
        try { const rows = await fn(item);
          if (rows.length > found.length) found = rows;
        } catch { /* keep what we have */ }
        if (found.some((c) => c.character)) break;
      }
    }
  } else {
    const tries = item.media_type === "series"
      ? [charactersViaTvMaze, charactersViaWikidata]
      : [charactersViaWikidata];
    for (const fn of tries) {
      let rows = [];
      try { rows = await fn(item); } catch { rows = []; }
      // v1.8.133: never replace richer rows (actor+photo) with a
      // poorer set just because neither named the character.
      const richerRows = (r) => r.some((c) => c.character || c.photo);
      if (rows.length && (!found.length || richerRows(rows) || !richerRows(found)))
        found = rows;
      if (found.some((c) => c.character)) break;
    }
  }
  found = (found || []).map((c) => ORCH?.sanitizeCharacterFacts
    ? ORCH.sanitizeCharacterFacts(c) : c);
  if (!found.length) return null;
  // Merge with the known cast: enriched rows first in cast order,
  // then any known actor the source did not mention.
  const order = new Map((item.cast || []).map((n, i) => [n.trim().toLowerCase(), i]));
  found.sort((a, b) =>
    (order.get((a.actor || "").trim().toLowerCase()) ?? 99)
    - (order.get((b.actor || "").trim().toLowerCase()) ?? 99));
  const have = new Set(found.map((c) => (c.actor || "").trim().toLowerCase()));
  const merged = [...found, ...(item.cast || [])
    .filter((n) => !have.has(n.trim().toLowerCase()))
    .map((actor) => ({ actor, character: null }))].slice(0, 40);
  if (merged.some((c) => c.character)) {
    const next = { ...cache, [key]: { at: Date.now(), data: merged } };
    const keys = Object.keys(next);
    if (keys.length > 80) for (const k of keys.slice(0, keys.length - 80)) delete next[k];
    try { localStorage.setItem("mivo-characters-cache", JSON.stringify(next)); } catch { /* quota */ }
  }
  return merged;
}
async function loadCharacters() {
  const item = currentItem;
  const box = document.getElementById("cast-list");
  if (!item || !allowedContent(item) || !box) return;
  let list = null;
  try { list = await charactersFor(item); } catch { list = null; }
  const richer = list?.some((c) => c.character || c.photo)
    || (list?.length || 0) > (item.cast || []).length;
  if (!richer) {
    // v1.8.133: actor-only rows still deserve real photos; the
    // initials-only cast in his video was this early return
    // skipping the photo lookup entirely.
    loadCastPhotos();
    if (view === "season") document.getElementById("sec-cast")?.remove();
    return;
  }
  if (!["details", "season"].includes(view) || currentItem?.id !== item.id) return;
  const el = document.getElementById("cast-list");
  if (el) { el.innerHTML = castCardsHtml(list, item); loadCastPhotos(); }
}

// ---------- seasons inside the work, derived parts beside it ----------
// No layout option (user correction, v1.1.8): every ordinary season
// lives inside its series page. Only a season/part released with
// its own identity — own title, poster, banner and trailer, like
// JoJo's Stone Ocean / Steel Ball Run — also appears in the catalog
// as a derived entry beside the parent work, labelled as the
// sequel of the season before it, opening its own page. Same
// canonical parent id underneath, so lists, favorites and watch
// progress stay attached to the series. Related-work data is real
// only: AniList relations for anime, Wikidata for IMDb titles.
const seasonsOf = (item) => ORCH?.seasonsOf
  ? ORCH.seasonsOf(item?.episodes)
  : [...new Set((item?.episodes || []).map((e) => e.season))].sort((a, b) => a - b);
function seasonStats(item, season) {
  const eps = (item.episodes || []).filter((e) => e.season === season)
    .sort((a, b) => a.episode - b.episode);
  const watched = eps.filter((e) => isEpWatched(item, e)).length;
  const years = eps.map((e) => String(e.released || "").slice(0, 4))
    .filter((y) => /^\d{4}$/.test(y)).sort();
  return { eps, watched, total: eps.length,
    years: years.length ? (years[0] === years.at(-1) ? years[0] : `${years[0]}–${years.at(-1)}`) : null,
    thumb: eps.find((e) => e.thumbnail_url) || eps[0] || null,
    next: eps.find((e) => !isEpWatched(item, e)) || eps[0] || null };
}
const seasonTitleOf = (item, season) => season === 0
  ? t("specialsOfSeries")(item.title) : t("seasonOfSeries")(season, item.title);
// Season structure index: catalog metas carry no episodes, so the
// seasons of a series are learned from details fetches (opening a
// work, airing rows, bounded background learning below) and kept
// locally. Unknown series stay one entry — never a guessed split.
// AniList entries are already one entry per season, so only IMDb
// series are indexed.
function seasonIndex() {
  const raw = store("mivo-season-index", {});
  const trailers = store("mivo-season-trailers", {});
  const out = {};
  for (const [id, v] of Object.entries(raw || {}))
    if (Array.isArray(v?.seasons) && v.seasons.length)
      // A season's own trailer, learned on its page, is part of
      // its identity package — merge it so derived classification
      // uses real proof instead of name+poster alone.
      out[id] = v.seasons.map((s) => s.trailer ? s
        : { ...s, trailer: trailers[id + "|S" + s.season] || null });
  return out;
}
function recordSeasonIndex(item) {
  if (!item || item.media_type !== "series" || !/^tt\d+$/.test(item.id)
      || !item.episodes?.length) return;
  const seasons = ORCH?.seasonIndexEntry
    ? ORCH.seasonIndexEntry(item.episodes)
    : seasonsOf(item).map((season) => ({ season,
        count: item.episodes.filter((e) => e.season === season).length,
        year: null, thumb: null }));
  if (!seasons.length) return;
  const raw = store("mivo-season-index", {});
  // Keep TVMaze season art/summary already learned for this series.
  for (const s of seasons) {
    const old = (raw[item.id]?.seasons || []).find((x) => x.season === s.season);
    if (old) { s.poster = s.poster || old.poster || null;
      s.summary = s.summary || old.summary || null; s.name = s.name || old.name || null;
      s.backdrop = s.backdrop || old.backdrop || null; s.trailer = s.trailer || old.trailer || null; }
  }
  if (JSON.stringify(raw[item.id]?.seasons) === JSON.stringify(seasons)) return;
  raw[item.id] = { seasons, at: Date.now() };
  const ids = Object.keys(raw);
  if (ids.length > 300) // cap: drop the oldest learned structures
    ids.sort((a, b) => (raw[a].at || 0) - (raw[b].at || 0))
      .slice(0, ids.length - 300).forEach((id) => delete raw[id]);
  try { localStorage.setItem("mivo-season-index", JSON.stringify(raw)); }
  catch { /* index is best-effort */ }
}
// Season's own poster/summary (v1.1.0): TVMaze carries per-season
// artwork and summaries keyed by IMDb id. Learned once per series
// into the season index; failure leaves the parent poster fallback.
const seasonArtTried = new Set();
let seasonTrailerBudget = 24;
async function enrichSeasonArt(item) {
  if (!item || !/^tt\d+$/.test(item.id) || seasonArtTried.has(item.id)) return false;
  const raw = store("mivo-season-index", {});
  // Already art-learned series still need own-trailer proof for
  // named seasons (pre-1.6.7 indexes have none), so only skip
  // when no candidate is missing its trailer.
  const needsTrailer = (raw[item.id]?.seasons || []).some((x) =>
    x.season > 0 && x.poster && x.name && !x.trailer
    && !store("mivo-season-trailers", {})[item.id + "|S" + x.season]);
  if (raw[item.id]?.artAt && !needsTrailer) { seasonArtTried.add(item.id); return false; }
  seasonArtTried.add(item.id);
  try {
    const show = await malFetchJson("https://api.tvmaze.com/lookup/shows?imdb=" + item.id);
    if (!show?.id) return false;
    const rows = await malFetchJson(`https://api.tvmaze.com/shows/${show.id}/seasons`);
    const cur = store("mivo-season-index", {});
    const seasons = cur[item.id]?.seasons?.length ? cur[item.id].seasons
      : (ORCH?.seasonIndexEntry && item.episodes?.length
        ? ORCH.seasonIndexEntry(item.episodes) : []);
    if (!seasons.length) return false;
    let changed = false;
    for (const s of seasons) {
      const hit = (rows || []).find((r) => r.number === s.season);
      if (!hit) continue;
      const poster = hit.image?.original || hit.image?.medium || null;
      const summary = hit.summary ? hit.summary.replace(/<[^>]+>/g, " ").trim() : null;
      if (poster && s.poster !== poster) { s.poster = poster; changed = true; }
      if (summary && s.summary !== summary) { s.summary = summary; changed = true; }
      if (hit.name && s.name !== hit.name) { s.name = hit.name; changed = true; }
    }
    cur[item.id] = { seasons, at: Date.now(), artAt: Date.now() };
    try { localStorage.setItem("mivo-season-index", JSON.stringify(cur)); } catch { /* best-effort */ }
    // Identity proof: a named season with its own poster only
    // becomes a derived entry once its OWN trailer is found.
    // Bounded per session so background learning stays light.
    for (const s of seasons) {
      if (seasonTrailerBudget <= 0) break;
      if (!(s.season > 0) || s.trailer || !s.poster || !s.name
          || /^(season|series|part|volume|chapter|cour|book)\s*\d+$/i.test(s.name)) continue;
      seasonTrailerBudget--;
      const tid = await seasonTrailerFor(item, s.season, s.name);
      if (tid && tid !== item.trailer_youtube_id) { s.trailer = tid; changed = true; }
    }
    if (changed) {
      const again = store("mivo-season-index", {});
      if (again[item.id]) { again[item.id].seasons = seasons;
        try { localStorage.setItem("mivo-season-index", JSON.stringify(again)); } catch { /* best-effort */ } }
    }
    return changed;
  } catch { return false; }
}
const seasonMetaOf = (item, season) =>
  (seasonIndex()[item?.id] || []).find((s) => s.season === season) || null;
// Season's own trailer: searched by title + season (Rust command,
// YouTube results validated there), cached; the series trailer is
// only a labelled fallback, never passed off as the season's.
async function seasonTrailerFor(item, season, name) {
  const key = item.id + "|S" + season;
  const cache = store("mivo-season-trailers", {});
  if (cache[key]) return cache[key];
  if (!invoke) return null;
  try {
    const id = await withTimeout(invoke("find_season_trailer",
      { title: item.title, season, name: name || null }), 9000);
    if (!id) return null;
    cache[key] = id;
    const idx = store("mivo-season-index", {});
    const row = (idx[item.id]?.seasons || []).find((x) => x.season === season);
    if (row && row.trailer !== id) { row.trailer = id;
      try { localStorage.setItem("mivo-season-index", JSON.stringify(idx)); } catch { /* best-effort */ } }
    const keys = Object.keys(cache);
    if (keys.length > 120) for (const k of keys.slice(0, keys.length - 120)) delete cache[k];
    try { localStorage.setItem("mivo-season-trailers", JSON.stringify(cache)); } catch { /* quota */ }
    return id;
  } catch { return null; }
}
// Catalog presentation: the parent work always stays one entry;
// a named part with its own poster/banner/trailer is added beside
// it as a derived entry under its own title. Clones keep the
// parent id, so My List, favorites, watched state and progress
// remain canonical.
function catalogEntries(items) {
  const visible = filterContent(items);
  if (!ORCH?.expandSeasonEntries) return visible;
  return ORCH.expandSeasonEntries(visible, seasonIndex())
    .map((i) => i._seasonEntry && !i._seasonEntry.name
      ? { ...i, title: `${i._seasonEntry.parentTitle} · ${t("season")(i._seasonEntry.season)}` }
      : i);
}
// Bounded background learning so derived part-entries actually
// appear in search / browse / library without opening every series:
// at most `cap` unknown series per call, 4 fetches at a time, each
// id attempted once per session, details cached as usual.
const seasonLearnTried = new Set();
let seasonLearnBudget = 128;
async function learnSeasonsFor(items, cap = 16) {
  if (seasonLearnBudget <= 0) return false;
  const known = seasonIndex();
  const want = [];
  for (const i of items || []) {
    if (want.length >= Math.min(cap, seasonLearnBudget)) break;
    const unproven = (known[i?.id] || []).some((x) => x.season > 0
      && x.poster && x.name && !x.trailer);
    if (!i || !allowedContent(i) || i.media_type !== "series" || !/^tt\d+$/.test(i.id)
        || (known[i.id] && !unproven) || seasonLearnTried.has(i.id)
        || seasonsOf(i).length > 1) continue;
    seasonLearnTried.add(i.id); want.push(i);
  }
  if (!want.length) return false;
  seasonLearnBudget -= want.length;
  let learned = false, at = 0;
  const worker = async () => {
    while (at < want.length) {
      const i = want[at++];
      try {
        const det = await catalogDetails({ id: i.id, mediaType: "series" });
        if (!allowedContent(det)) continue;
        if (det?.episodes?.length) { recordSeasonIndex(det); learned = true;
          if (await enrichSeasonArt(det)) learned = true; }
        else if (await enrichSeasonArt(i)) learned = true;
      } catch { /* stays one entry */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(liteMode() ? 1 : 4, want.length) }, worker));
  return learned;
}
// Open a season entry straight on its own season page. Details are
// fetched on every open and merged into what we hold, because a short
// episode list learned once used to stick forever: his Stone Ocean
// page held six rows of a 38-episode season and nothing ever corrected
// it, since the old rule only fetched when the list was empty. The
// merge can only grow a list, never shrink it, and the catalogue copy
// takes the merged list so the next page reads the fuller one.
async function openSeasonEntry(id, type, season) {
  let item = byId(id) || { id, media_type: type || "series" };
  if (!allowedContent(item)) { blockedContentToast(); return; }
  if (!(view === "season" && seasonPage?.id === id && seasonPage?.season === season))
    pushNav();
  try {
    const det = await catalogDetails({ id, mediaType: "series" });
    if (det?.episodes?.length) {
      const merged = ORCH?.mergeEpisodeLists
        ? ORCH.mergeEpisodeLists(item.episodes, det.episodes) : det.episodes;
      item = { ...item, ...det, episodes: merged };
      const cat = allItems.find((i) => i.id === item.id);
      if (cat) cat.episodes = merged;
    } else if (det) item = { ...item, ...det, episodes: item.episodes }; // never shrink: empty det must not erase held episodes
    for (const f of ["poster_url", "backdrop_url", "logo_url"])
      if (!item[f]) item[f] = byId(id)?.[f] || null;
  } catch { /* keep what we hold; the page says what it has */ }
  if (!allowedContent(item)) { blockedContentToast(); return; }
  recordSeasonIndex(item);
  await enrichSeasonArt(item);
  currentItem = item;
  selSeason = season;
  seasonPage = { id: item.id, season };
  view = "season";
  pendingScrollRestore = 0;
  await render();
}
// Play from a season entry card: resume inside that season when a
// progress point exists there, else continue after the furthest
// watched episode in it (never jump back to E1), else its first
// unwatched episode.
async function playSeasonEntry(item, season) {
  if (!allowedContent(item)) { blockedContentToast(); return; }
  let full = item;
  if (!full.episodes?.length) {
    try { const det = await catalogDetails({ id: item.id, mediaType: "series" });
      full = { ...item, ...det, episodes: ORCH?.mergeEpisodeLists
        ? ORCH.mergeEpisodeLists(item.episodes, det?.episodes || []) : det?.episodes }; }
    catch { /* fall through to the generic play path */ }
  }
  if (!allowedContent(full)) { blockedContentToast(); return; }
  recordSeasonIndex(full);
  const eps = (full.episodes || []).filter((e) => e.season === season)
    .sort((a, b) => a.episode - b.episode);
  if (!eps.length) return autoPlay(full, null);
  const prog = latestProgress(full);
  const resume = prog?.label ? eps.find((e) =>
    `S${e.season} E${e.episode}` === normEpLabel(prog.label)) : null;
  const seen = watchedEps(full);
  let furthest = -1;
  eps.forEach((e, i) => { if (seen.has(`S${e.season} E${e.episode}`)) furthest = i; });
  const ep = resume
    || (furthest >= 0 ? eps.slice(furthest + 1)
      .find((e) => !seen.has(`S${e.season} E${e.episode}`)) : null)
    || eps.find((e) => !seen.has(`S${e.season} E${e.episode}`)) || eps[0];
  currentItem = full;
  return autoPlay(full, { ...ep, label: `S${ep.season} E${ep.episode}` });
}
// Season selector: ONE row, "Season N" chips (his 2026-12-16
// follow-up: write Season beside the number, and season 9 was
// unreachable behind the hidden scrollbar). Episode count stays
// in title/aria-label; Specials keeps its name. Extra seasons
// scroll sideways via the flanking arrows or the mouse wheel.
function seasonSelectorHtml(item, seasons, selected) {
  // A derived part (Steel Ball Run) is its own work: its chip
  // carries its name and opens its own page — banner, description
  // and trailer of that part — instead of swapping episodes under
  // the parent. Ordinary seasons switch in place as before.
  const metaBySeason = {};
  for (const x of seasons) metaBySeason[x] = seasonMetaOf(item, x);
  const plan = ORCH?.seasonSelectorPlan
    ? ORCH.seasonSelectorPlan(item, seasons, metaBySeason, view)
    : seasons.map((season) => ({ season, derived: false, name: null }));
  const chips = plan.map(({ season: x, derived, name }) => {
    const count = (item.episodes || []).filter((e) => e.season === x).length;
    const label = derived && name
      ? `${name} · ${t("season")(x)} · ${t("episodesCount")(count)} · ${t("openSeason")}`
      : `${t("season")(x)} · ${t("episodesCount")(count)}`;
    const text = derived && name ? `${t("season")(x)} · ${name}` : t("season")(x);
    return `<button class="chip ${x === selected ? "on" : ""}${derived ? " derived" : ""}" data-a="${view === "watch" ? "season" : "season-page"}" data-k="${x}" title="${esc(label)}" aria-label="${esc(label)}" aria-pressed="${x === selected}">${esc(text)}</button>`;
  }).join("");
  // Arrows flank the row so later seasons (9+) are reachable even
  // though the scrollbar is hidden; revealSeasonSelector hides an
  // arrow when that side has nothing left to scroll to.
  return `<div class="ssel-wrap"><button class="ssel-arrow" data-a="season-scroll" data-d="-1" aria-label="‹"><span class="flip">${ic("chevL")}</span></button><div class="ssel" id="seasons">${chips}</div><button class="ssel-arrow" data-a="season-scroll" data-d="1" aria-label="›"><span class="flip">${ic("chevR")}</span></button></div>`;
}
// Keep the selected number visible inside the one-row scroller
// without ever scrolling the page itself.
function revealSeasonSelector() {
  const row = $("#seasons");
  if (!row) return;
  const chip = row.querySelector("button.on");
  if (chip) {
    const rr = row.getBoundingClientRect();
    const cr = chip.getBoundingClientRect();
    if (cr.left < rr.left) row.scrollLeft -= rr.left - cr.left + 6;
    else if (cr.right > rr.right) row.scrollLeft += cr.right - rr.right + 6;
  }
  syncSeasonArrows();
}
function syncSeasonArrows() {
  const row = $("#seasons");
  if (!row) return;
  const max = row.scrollWidth - row.clientWidth;
  const rtl = document.documentElement.dir === "rtl";
  // scrollLeft runs 0..max in LTR and 0..-max in RTL (Chromium).
  const pos = rtl ? -row.scrollLeft : row.scrollLeft;
  $$(".ssel-arrow").forEach((b) => {
    const d = +b.dataset.d;
    b.style.visibility = max <= 2 ? "hidden"
      : (d < 0 ? pos <= 2 : pos >= max - 2) ? "hidden" : "visible";
  });
}
// The work page always shows every season with a selector. There
// is no seasons-layout option anywhere; a named part with its own
// identity additionally gets a derived catalog entry/page.
function episodesSectionHtml(item, seasons) {
  return `<div class="sec" id="sec-ep"><h3>${t("episodes")}
    <span style="display:flex;gap:6px;align-items:center"><span class="src-note ep-count">${t("episodesCount")((item.episodes || []).filter((e) => e.season === selSeason).length)}</span>
    <button class="btn g sm" data-a="dl-season">${ic("download")}${t("dlSeasonBtn")}</button>
    <button class="btn g sm" data-a="epsort">${ic("rows")}${epDesc ? t("newestFirst") : t("oldestFirst")}</button></span></h3>
    ${seasonSelectorHtml(item, seasons, selSeason)}
    <div id="episodes">${episodesHtml(item, selSeason)}</div></div>`;
}
// Derived part page: the named part is a derived work with
// everything of its own — poster, summary, trailer,
// characters, episodes — and a small line naming what it continues.
// Same canonical parent id underneath, so progress/lists/favorites
// stay attached to the series; presentation is fully separate.
// TVMaze files some parts as their own show (Steel Ball Run is id 90817,
// premiered 2026-03-19), which is exactly when its season list has no
// name for us. When a season's first episode names the part, that show
// is looked up and accepted only if its premiere falls inside the
// season's own air window; the accepted name is written into the season
// index so the heading, the cards and the part's identity all agree.
const partNameTried = new Set();
async function learnPartName(item, season, name, eps) {
  const key = item?.id + "|S" + season;
  if (!name || !item?.id || partNameTried.has(key)) return;
  partNameTried.add(key);
  try {
    const found = await malFetchJson("https://api.tvmaze.com/search/shows?q="
      + encodeURIComponent(name));
    const hit = (found || []).map((r) => r?.show).find((show) =>
      show?.name && nameEq(show.name, name)
      && ORCH?.tvmazePartAccepted?.(show, eps));
    if (!hit) return;
    const idx = store("mivo-season-index", {});
    const row = (idx[item.id]?.seasons || []).find((x) => x.season === season);
    if (!row || row.name) return;
    row.name = hit.name;
    try { localStorage.setItem("mivo-season-index", JSON.stringify(idx)); } catch { /* quota */ }
    if (view === "season" && seasonPage?.id === item.id && seasonPage?.season === season) render();
  } catch { /* the episode's own title still stands as the name */ }
}
function vSeasonPage() {
  const item = currentItem;
  if (item && !allowedContent(item))
    return Empty("shield", t("contentFiltered"), t("contentFilteredBody"),
      `<button class="btn p sm" data-a="nav" data-to="home">${t("home")}</button>`);
  if (!item || !seasonPage || seasonPage.id !== item.id)
    return Empty("alert", t("noMatch"), t("noMatchBody"),
      `<button class="btn p sm" data-a="nav" data-to="home">${t("home")}</button>`);
  const seasons = seasonsOf(item);
  const season = seasons.includes(seasonPage.season) ? seasonPage.season : seasons[0];
  selSeason = season;
  const st = seasonStats(item, season);
  const idx = seasons.indexOf(season);
  const pct = st.total ? Math.round(100 * st.watched / st.total) : 0;
  const playEp = st.next ? ` data-season="${season}" data-ep="${st.next.episode}"` : "";
  const playLabel = st.watched && st.next && st.watched < st.total
    ? t("resumeEp")(season, st.next.episode) : t("watchNow");
  seasonPlayTarget = st.next
    ? { ...st.next, label: `S${season} E${st.next.episode}` } : null;
  const meta = seasonMetaOf(item, season);
  // What the number counts: a season whose rows include scheduled
  // episodes says so ("12 aired of 24"), and the watched line counts
  // against the aired set, since an unaired episode cannot be watched.
  // A season where the two are the same keeps the plain count.
  const airing = ORCH?.seasonAiringCounts
    ? ORCH.seasonAiringCounts(st.eps) : { total: st.total, aired: st.total, scheduled: 0 };
  const countLabel = airing.scheduled
    ? t("episodesAiredOf")(airing.aired, airing.total) : t("episodesCount")(st.total);
  const watchedTotal = airing.scheduled ? airing.aired : st.total;
  // A part whose season TVMaze does not file still has a name: the
  // season's own first episode carries it (his Steel Ball Run season 6,
  // where Cinemeta calls E1 "STEEL BALL RUN"). Generic first-episode
  // titles keep the "Series · Season N" fallback.
  const partName = meta?.name
    || (ORCH?.partNameFromEpisode
      ? ORCH.partNameFromEpisode(st.eps[0]?.name, item.title) : null);
  if (!meta?.name && partName) learnPartName(item, season, partName, st.eps);
  const nums = seasons.filter((n) => n > 0);
  const prevSeason = nums.filter((n) => n < season).at(-1) ?? null;
  const sequelLine = season > 0 && prevSeason !== null
    ? t("sequelToSeason")(prevSeason) : t("originalSeason");
  // The season's own artwork: TVMaze season poster first, then a
  // season episode still, then the series poster as fallback.
  const own = ORCH?.seasonPageArt
    ? ORCH.seasonPageArt(item, meta, st.thumb?.thumbnail_url || null)
    : { title: meta?.name || null, poster: meta?.poster || item.poster_url,
        backdrop: meta?.backdrop || st.thumb?.thumbnail_url || null,
        overview: meta?.summary || null };
  const seasonItem = { ...item,
    title: own.title || partName || `${item.title} · ${t("season")(season)}`,
    poster_url: own.poster,
    backdrop_url: own.backdrop,
    overview: own.overview };
  const cachedTrailer = store("mivo-season-trailers", {})[item.id + "|S" + season] || null;
  // Own trailer only: falling back to the parent series trailer
  // on a derived part page is exactly the reported glitch.
  const trailerId = cachedTrailer || meta?.trailer || null;
  const otherSeasons = seasons.filter((n) => n !== season
    && ORCH?.isDerivedSeason?.(item, seasonMetaOf(item, n)));
  // The part's own banner, melted into the page like Details.
  // Only its own backdrop/episode still is painted — with none
  // learned yet there is no banner rather than the parent's.
  // v1.8.28: no own backdrop but an OWN poster -> deliberate
  // soft hero from that poster instead of no banner at all.
  // The parent's poster/backdrop are never borrowed here.
  const banner = seasonItem.backdrop_url
    ? `<div class="season-banner"><div class="dback-in">${bannerArt({ ...seasonItem, poster_url: null, logo_url: null, _derivedPage: true })}</div></div>`
    : own.posterOwn
      ? `<div class="season-banner"><div class="dback-in">${bannerArt({ title: seasonItem.title, year: seasonItem.year, poster_url: own.poster, poster_alt_url: null, backdrop_url: null, logo_url: null, _derivedPage: true })}</div></div>`
      : "";
  return `<div class="vin season-page">${banner}
    <div class="season-hero"><div class="dside season-side"><div class="season-poster">${art(seasonItem, false, true)}</div></div>
      <div class="season-info">
        <div class="tagrow"><span>${esc(t("derivedSeason"))}</span></div>
        <h1>${esc(partName || `${item.title} · ${t("season")(season)}`)}</h1>
        <small class="seq-line big">${esc(sequelLine)} · ${esc(t("derivedFrom")(item.title))}</small>
        <div class="meta">${+item.rating > 0 ? `<span>${ic("star", "f")} ${esc(item.rating)}</span>` : ""}
          <span>${countLabel}</span>
          ${st.years ? `<span>${esc(st.years)}</span>` : ""}
          ${(item.genres || []).length ? `<span>${esc(item.genres.map(genreLabel).join(" · "))}</span>` : ""}
          ${st.watched ? `<span>${t("watchedOf")(st.watched, watchedTotal)}</span>` : ""}</div>
        ${seasonItem.overview ? `<p class="season-ov">${esc(seasonItem.overview)}</p>` : ""}
        ${st.watched ? `<div class="season-bar wide"><i style="width:${pct}%"></i></div>` : ""}
        <div class="acts"><button class="btn p lg" data-a="watch" data-prep="1" data-id="${esc(item.id)}"${playEp}>${ic("play")}${playLabel}</button>
        <span id="season-trailer-slot">${trailerId ? `<button class="btn s lg" data-a="season-trailer" data-yt="${esc(trailerId)}">${ic("film")}${t("seasonTrailer")}</button>` : ""}</span>
        ${statusSelectHtml(item, st.watched === 0 ? "" : st.watched < watchedTotal ? "watching" : "completed")}
        <button class="btn s lg" data-a="dl-season">${ic("download")}${t("dlSeasonBtn")}</button>
        <button class="rb ${inFavs(item.id) ? "on" : ""}" style="width:52px;height:52px;background:rgba(255,255,255,.09)" data-a="fav" data-id="${esc(item.id)}" aria-label="${t("favorite")}" aria-pressed="${inFavs(item.id)}">${ic("heart")}</button>
        ${extRatingsHtml(item)}
        </div>
        ${readinessHtml(item, seasonPlayTarget)}
      </div></div>
    <div class="sec" id="sec-ep"><h3>${t("episodes")}
      <span style="display:flex;gap:6px;align-items:center">
      <button class="btn g sm" data-a="season-page" data-k="${seasons[idx - 1]}" ${idx <= 0 ? "disabled" : ""}><span class="flip">${ic("chevL")}</span>${t("prevSeason")}</button>
      <button class="btn g sm" data-a="season-page" data-k="${seasons[idx + 1]}" ${idx >= seasons.length - 1 ? "disabled" : ""}>${t("nextSeason")}<span class="flip">${ic("chevR")}</span></button>
      <button class="btn g sm" data-a="epsort">${ic("rows")}${epDesc ? t("newestFirst") : t("oldestFirst")}</button></span></h3>
      ${seasonSelectorHtml(item, seasons, season)}
      <div id="episodes">${episodesHtml(item, season)}</div></div>
    ${isLikelyAnime(item) ? `<div class="sec" id="sec-tr"><h3>${t("trailersExtras")}</h3>
      <div class="car"><span class="src-note" id="themes-loading">${t("loadingThemes")}</span></div></div>` : ""}
    <div class="sec" id="sec-cast"><h3>${t("castCrew")}</h3>
      <div class="cast" id="cast-list"><span class="src-note">${t("loadingCharacters")}</span></div></div>
    ${otherSeasons.length ? `<div class="sec" id="sec-seasons"><h3>${t("seasons")}</h3>
      <div class="rel-grid">${otherSeasons.map((n) => {
        const m = seasonMetaOf(item, n);
        const prev = nums.filter((x) => x < n).at(-1) ?? null;
        const cardItem = { ...item, title: m?.name || `${item.title} · ${t("season")(n)}`,
          poster_url: m?.poster || item.poster_url };
        return `<div class="rel-card" tabindex="0" role="button" data-a="season-page" data-k="${n}"
          aria-label="${esc(cardItem.title)}">
          <span class="rel-th">${art(cardItem)}</span>
          <span class="rel-tx"><b>${esc(cardItem.title)}</b>
          <small>${[m?.year, m?.count ? t("episodesCount")(m.count) : null].filter(Boolean).join(" · ")}</small>
          <small class="seq-line">${esc(n > 0 && prev !== null ? t("sequelToSeason")(prev) : t("originalSeason"))}</small></span></div>`;
      }).join("")}</div></div>` : ""}
    ${relatedSectionHtml(item)}
  </div>`;
}
// After the season page paints: fetch the season's own trailer in
// the background and swap it in (button + trailer section), and
// load characters like Details does.
async function loadSeasonExtras() {
  const item = currentItem, season = seasonPage?.season;
  if (!item || !allowedContent(item)
      || season === undefined || season === null) return;
  loadCharacters();
  const id = await seasonTrailerFor(item, season, seasonMetaOf(item, season)?.name);
  if (!id || view !== "season" || currentItem?.id !== item.id
      || seasonPage?.season !== season) return;
  const slot = document.getElementById("season-trailer-slot");
  if (slot) slot.innerHTML = `<button class="btn s lg" data-a="season-trailer" data-yt="${esc(id)}">${ic("film")}${t("seasonTrailer")}</button>`;
}
// ---------- related works / derived from ----------
const REL_LABEL = { sequel: "relSequel", prequel: "relPrequel", spinOff: "relSpinOff",
  sideStory: "relSideStory", parent: "relParent", alternative: "relAlternative",
  summary: "relSummary", adaptation: "relAdaptation", source: "relSource",
  character: "relCharacter", partOf: "relPartOf", follows: "relFollows",
  followedBy: "relFollowedBy", basedOn: "relBasedOn", derivative: "relDerivative",
  inspiredBy: "relInspiredBy", other: "relOther" };
const relationLabel = (kind) => t(REL_LABEL[kind] || "relOther");
const relatedPossible = (item) => isLikelyAnime(item) || /^tt\d+$/.test(String(item?.id || ""));
const relatedSectionHtml = (item) => relatedPossible(item)
  ? `<div class="sec" id="sec-related"><h3>${t("relatedWorks")}</h3>
     <p class="src-note">${t("relatedWorksBody")}</p>
     <div id="related-list"><span class="src-note">${t("loadingRelated")}</span></div></div>` : "";
async function relatedViaAniList(item) {
  let arg = null;
  const m = String(item.id).match(/^anilist:(\d+)$/);
  if (m) arg = `id:${m[1]}`;
  else if (item.mal_id) arg = `idMal:${+item.mal_id}`;
  else {
    const d = await malFetchJson("https://graphql.anilist.co", { method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query: "query($s:String){Page(perPage:10){media(search:$s,type:ANIME,sort:SEARCH_MATCH){id title{romaji english native} synonyms seasonYear format}}}",
        variables: { s: item.title } }) });
    let best = null;
    for (const x of d?.data?.Page?.media || []) {
      const score = malTitleScore(item,
        [x.title?.romaji, x.title?.english, x.title?.native, ...(x.synonyms || [])],
        x.seasonYear, x.format);
      if (!best || score > best.score) best = { score, x };
    }
    if (!best || best.score < 55) return [];
    arg = `id:${best.x.id}`;
  }
  const d = await malFetchJson("https://graphql.anilist.co", { method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query: `query{Media(${arg},type:ANIME){relations{edges{relationType node{type ${ANILIST_FIELDS}}}}}}` }) });
  const out = [], seen = new Set();
  for (const e of d?.data?.Media?.relations?.edges || []) {
    if (e.node?.type !== "ANIME") continue; // manga/source stays out of the catalog
    const rel = anilistItem(e.node);
    if (!rel || rel.id === item.id || seen.has(rel.id)) continue;
    seen.add(rel.id);
    out.push({ ...rel, _relationKind: ORCH?.relationKind
      ? ORCH.relationKind(e.relationType) : "other",
      _derivedFromTitle: item.title });
  }
  return out.slice(0, 24);
}
async function relatedViaWikidata(item) {
  if (!/^tt\d+$/.test(String(item.id))) return [];
  const lang = ["ar","eg"].includes(settings.lang) ? "ar,en" : "en";
  // P179 part of the series, P155/P156 follows/followed by,
  // P144 based on, P4969 derivative work, P941 inspired by; plus
  // the reverse of based-on/inspired-by (works derived from this).
  const q = `SELECT ?relLabel ?kind ?imdb ?image ?year ?typeLabel WHERE {
    ?w wdt:P345 "${item.id}".
    { VALUES (?prop ?kind) { (wdt:P179 "partOf") (wdt:P155 "follows")
        (wdt:P156 "followedBy") (wdt:P144 "basedOn")
        (wdt:P4969 "derivative") (wdt:P941 "inspiredBy") }
      ?w ?prop ?rel. }
    UNION { ?rel wdt:P144 ?w. BIND("derivative" AS ?kind) }
    UNION { ?rel wdt:P941 ?w. BIND("derivative" AS ?kind) }
    OPTIONAL { ?rel wdt:P345 ?imdb. }
    OPTIONAL { ?rel wdt:P18 ?image. }
    OPTIONAL { ?rel wdt:P571 ?inception. BIND(YEAR(?inception) AS ?year) }
    OPTIONAL { ?rel wdt:P31 ?type. }
    SERVICE wikibase:label { bd:serviceParam wikibase:language "${lang}". }
  } LIMIT 60`;
  const d = await malFetchJson("https://query.wikidata.org/sparql?format=json&query="
    + encodeURIComponent(q));
  const clean = (v) => v && !/^Q\d+$/.test(v) ? v : null;
  const out = [], seen = new Set();
  for (const b of d?.results?.bindings || []) {
    const title = clean(b.relLabel?.value), imdb = b.imdb?.value;
    // Only works Mivo can actually open (canonical IMDb id) are
    // listed; a franchise/series container without one is skipped
    // rather than shown as a dead card.
    if (!title || !/^tt\d+$/.test(imdb || "") || imdb === item.id) continue;
    const typeLabel = clean(b.typeLabel?.value) || "";
    if (seen.has(imdb)) {
      // Multiple P31 rows: a film type anywhere wins over series.
      const prev = out.find((x) => x.id === imdb);
      if (prev && /film|movie/i.test(typeLabel)) { prev.media_type = "movie"; prev.kind = "Movie"; }
      continue;
    }
    seen.add(imdb);
    out.push({ id: imdb, title, year: b.year?.value ? String(b.year.value) : null,
      media_type: /film|movie/i.test(typeLabel) ? "movie" : "series",
      kind: /film|movie/i.test(typeLabel) ? "Movie" : "Series",
      // Real poster comes from the IMDb-id artwork chain; the
      // Wikidata image (often a logo/photo) is only a fallback.
      poster_url: null, backdrop_url: b.image?.value || null, logo_url: null,
      genres: [], cast: [], directors: [], writers: [], episodes: [],
      _relationKind: ORCH?.relationKind ? ORCH.relationKind(b.kind?.value) : (b.kind?.value || "other"), _derivedFromTitle: item.title });
  }
  return out.slice(0, 24);
}
async function relatedFor(item) {
  const key = "v3|" + normHistId(item.id) + "|" + (["ar","eg"].includes(settings.lang) ? "ar" : "en");
  const cache = store("mivo-related-cache", {});
  const hit = cache[key];
  if (hit && Date.now() - hit.at < 7 * 86400000) return hit.data;
  let found = [];
  const tries = isLikelyAnime(item)
    ? [relatedViaAniList, relatedViaWikidata] : [relatedViaWikidata];
  // Merge every provider's relations (AniList + Wikidata) instead
  // of stopping at the first hit; grouping dedupes the same work.
  for (const fn of tries) {
    try { found.push(...await fn(item)); } catch { /* other provider */ }
  }
  found = ORCH?.groupRelatedWorks
    ? ORCH.groupRelatedWorks(found).flatMap((g) => g.items) : found;
  if (found.length) {
    const next = { ...cache, [key]: { at: Date.now(), data: found } };
    const keys = Object.keys(next);
    if (keys.length > 80) for (const k of keys.slice(0, keys.length - 80)) delete next[k];
    try { localStorage.setItem("mivo-related-cache", JSON.stringify(next)); } catch { /* quota */ }
  }
  return found;
}
const REL_GROUP_LABEL = { mainline: "relGroupMainline",
  spinoff: "relGroupSpinoff", derived: "relGroupDerived",
  versions: "relGroupVersions" };
const relatedCardHtml = (i) => `
  <div class="rel-card" tabindex="0" role="button" data-a="open" data-id="${esc(i.id)}"
    data-type="${esc(i.media_type || "movie")}"
    aria-label="${esc(i.title)} · ${esc(relationLabel(i._relationKind))} · ${esc(t("independentWork"))}">
    <span class="rel-th">${art(i)}${hoverActs(i)}<span class="rel-bdg">${esc(relationLabel(i._relationKind))}</span></span>
    <span class="rel-tx"><b>${esc(i.title)}</b>
    <small>${[i.year, kindLabel(i),
      ORCH?.formatLabel ? ORCH.formatLabel(i.format) : i.format,
      i.episodesTotal ? t("episodesCount")(i.episodesTotal) : null,
      +i.rating > 0 ? "★ " + i.rating : null].filter(Boolean).join(" · ")}</small>
    <small class="rel-from">${["derived","spinoff"].includes(ORCH?.relationGroup?.(i._relationKind)) && i._derivedFromTitle
      ? esc(t("derivedFrom")(i._derivedFromTitle)) + " · " : ""}${t("independentWork")}</small></span></div>`;
const relatedHtml = (rawList) => {
  const list = hideNotInt(filterContent(rawList));
  const groups = ORCH?.groupRelatedWorks ? ORCH.groupRelatedWorks(list)
    : [{ group: "versions", items: list }];
  return `<p class="src-note rel-count">${t("relWorksCount")(list.length)}</p>`
    + groups.map((g) => `<h4 class="rel-group-h">${t(REL_GROUP_LABEL[g.group] || "relGroupVersions")}</h4>
      <div class="rel-grid">${g.items.map(relatedCardHtml).join("")}</div>`).join("");
};
async function loadRelated() {
  const item = currentItem;
  if (!item || !document.getElementById("related-list")) return;
  let list = [];
  try { list = hideNotInt(filterContent(await relatedFor(item))); } catch { list = []; }
  if (!["details", "season"].includes(view) || currentItem?.id !== item.id) return;
  const sec = document.getElementById("sec-related");
  if (!sec) return;
  if (!list.length) { sec.remove(); return; }
  for (const i of list) relatedItemIndex.set(i.id, i);
  // v1.8.115 (Ranma Season 3: "no seasons visible"): an AniList
  // derived season carries only its own episodes renumbered S1,
  // so the selector showed one chip. Its prequel/sequel works
  // ARE the other seasons: surface them as derived chips in the
  // selector, each opening its own page (own art/trailer/eps).
  const sel = document.getElementById("seasons");
  if (sel && String(item.id).startsWith("anilist:")) {
    const kin = list.filter((i) => ["prequel", "sequel"].includes(i._relationKind));
    for (const i of kin) {
      if (sel.querySelector(`[data-id="${CSS.escape(i.id)}"]`)) continue;
      const b = document.createElement("button");
      b.className = "chip derived"; b.dataset.a = "open";
      b.dataset.id = i.id; b.dataset.type = i.media_type || "series";
      b.textContent = i.title; b.title = i.title;
      if (i._relationKind === "prequel") sel.prepend(b); else sel.append(b);
    }
    syncSeasonArrows();
  }
  const box = document.getElementById("related-list");
  if (box) { box.innerHTML = relatedHtml(list); scheduleArtwork(box); }
}

// v1.8.29 (bundle item 2): AniList items carry no IMDb id, so the
// hero could never reach the metahub background and settled for
// the banner strip / stretched poster. Resolve the tt id once via
// the Cinemeta catalog search, gated by malTitleScore, cache it,
// and repaint the banner in place when it lands. Derived/season
// pages never use this (they keep their own art).
const _imdbArtCache = () => {
  try { return JSON.parse(localStorage.getItem("mivo-imdb-art-v1") || "{}"); }
  catch { return {}; }
};
// v1.8.37: subtitle discovery and episode-art rows need the same
// resolved IMDb id the hero art uses — AniList works used to get
// NO subtitle search at all because discovery required a tt id
// the item never carried. One deduped promise per work.
const _imdbResolveInflight = new Map();
function resolveImdbId(item) {
  const known = imdbIdOf(item);
  if (known) return Promise.resolve(known);
  if (!item || !String(item.id || "").startsWith("anilist:"))
    return Promise.resolve(null);
  const cache = _imdbArtCache();
  const hit = cache[item.id];
  if (hit?.tt) { item.imdb_id = hit.tt; return Promise.resolve(hit.tt); }
  if (hit && Date.now() - (hit.at || 0) < 7 * 86400e3)
    return Promise.resolve(null);
  if (_imdbResolveInflight.has(item.id))
    return _imdbResolveInflight.get(item.id);
  const promise = (async () => {
    let tt = null;
    const titles = [...new Set([item.title, item.romajiTitle].filter(Boolean))];
    for (const q of titles) {
      try {
        const cands = await catalogPage(
          { mediaType: item.media_type === "movie" ? "movie" : "series", search: q, skip: 0 }, true);
        let best = null;
        for (const c of cands || []) {
          if (!/^tt\d+$/.test(String(c.id || ""))) continue;
          const score = malTitleScore(item, [c.title], c.year, c.media_type);
          if (!best || score > best.score) best = { score, tt: c.id };
        }
        if (best && best.score >= 70) { tt = best.tt; break; }
      } catch { /* art resolution is best-effort */ }
    }
    try {
      const next = _imdbArtCache();
      next[item.id] = { tt, at: Date.now() };
      const keys = Object.keys(next);
      if (keys.length > 300) for (const k of keys.slice(0, keys.length - 300)) delete next[k];
      localStorage.setItem("mivo-imdb-art-v1", JSON.stringify(next));
    } catch { /* cache is best-effort */ }
    if (!tt) return null;
    item.imdb_id = tt;
    if (currentItem?.id === item.id) {
      currentItem.imdb_id = tt;
      const box = $(".dback-in");
      if (box && view === "details") { box.innerHTML = bannerArt(currentItem); scheduleArtwork(box); }
    }
    return tt;
  })().catch(() => null).finally(() => {
    _imdbResolveInflight.delete(item.id);
  });
  _imdbResolveInflight.set(item.id, promise);
  return promise;
}
function resolveImdbForArt(item) { resolveImdbId(item); }
let detailsPlayTarget = null, seasonPlayTarget = null;
async function vDetails(id, mediaType, gen = null) {
  const stale = () => gen != null && gen !== renderGen;
  if (selSeasonFor !== id) { selSeason = null; selSeasonFor = id; }
  let item = byId(id);
  if (item && !allowedContent(item))
    return Empty("shield", t("contentFiltered"), t("contentFilteredBody"),
      `<button class="btn p sm" data-a="nav" data-to="home">${t("home")}</button>`);
  // Start poster/banner/logo downloads NOW, in parallel with the
  // meta + similar fetches below — art used to start only after
  // both finished and the page painted.
  if (item) warmDetailsArt(item);
  if (item) resolveImdbForArt(item);
  // Movies need no episode resolution: start the hunt NOW, in
  // parallel with the details fetch, not after it.
  if (item && item.media_type !== "series") prefetchCandidates(item, null);
  if (invoke) {
    try {
      const det = await catalogDetails( { id, mediaType: mediaType || item?.media_type || "movie" });
      const prev = item;
      item = { ...prev, ...det };
      // A null image field in meta must not erase artwork we already
      // have from the catalog/search copy.
      for (const f of ["poster_url", "backdrop_url", "logo_url"])
        if (!item[f]) item[f] = prev?.[f] || null;
      // Episode reading: a details payload with no episodes must
      // not erase the list we already have (AniList synthetic rows
      // vanished when get_details answered empty).
      if (prev?.episodes?.length)
        item.episodes = ORCH?.mergeEpisodeLists
          ? ORCH.mergeEpisodeLists(prev.episodes, item.episodes || [])
          : (item.episodes?.length ? item.episodes : prev.episodes);
      if (!item.overview && prev?.overview) item.overview = prev.overview;
    } catch { /* cached */ }
  }
  if (stale()) return ""; // a newer navigation owns the page
  if (!item) return Empty("alert", t("noMatch"), t("noMatchBody"), `<button class="btn p sm" data-a="nav" data-to="home">${t("home")}</button>`);
  if (!allowedContent(item))
    return Empty("shield", t("contentFiltered"), t("contentFilteredBody"),
      `<button class="btn p sm" data-a="nav" data-to="home">${t("home")}</button>`);
  currentItem = item;
  recordSeasonIndex(item);
  // Hunt for servers in the background while the user reads Details;
  // by the time they press Play the candidates are usually cached.
  const nx0 = (item.episodes || []).length ? nextEpisode(item) : null;
  prefetchCandidates(item, nx0 ? { ...nx0, label: `S${nx0.season} E${nx0.episode}` } : null);
  pulseWarmup(seriesPinOf(item)?.host || "");
  // Warm hls.js while reading Details so Play's first frame is not
  // gated on a CDN script fetch (script load only, no player).
  ensureHls().catch(() => {});
  const sim = await similarFor(item);
  if (stale()) return "";
  const rel = sim.slice(0, 12);
  const rec = sim.slice(12, 24);
  const kv = [[t("type"), kindLabel(item)], [t("year"), item.year], [t("runtime"), runtimeLabel(item)],
    [t("rating"), +item.rating > 0 ? `${item.rating} / 10` : null], [t("genres"), item.genres?.map(genreLabel).join(", ")],
    [t("director"), item.directors?.join(", "), item.directors, "person-works"], [t("writer"), item.writers?.join(", "), item.writers, "person-works"],
    [t("country"), item.country], [t("language"), item.language], [t("status"), item.status ? statusLabel(item.status) : null],
    ...(item.season && item.seasonYear ? [[t("seasonalAnime"), seasonLabel(item.season, item.seasonYear)]] : []),
    ...(item.format ? [[t("type"), ORCH?.formatLabel ? ORCH.formatLabel(item.format) : item.format.replace(/_/g, " ")]] : []),
    ...(item.episodesTotal ? [[t("episodes"), t("episodesCount")(item.episodesTotal)]] : []),
    [t("nativeTitle"), item.nativeTitle], [t("romajiTitle"), item.romajiTitle !== item.title ? item.romajiTitle : null],
    [t("studio"), item.studio, item.studio ? [item.studio] : null, "studio-works"], [t("sourceMaterial"), item.source ? sourceLabel(item.source) : null],
    [t("tags"), item.tags?.join(", ")],
    [t("popularity"), item.popularity ? Number(item.popularity).toLocaleString() : null],
    [t("released"), item.released ? fmtDate(item.released) : null], [t("awards"), item.awards]]
    .filter(([, v]) => v);
  const seasons = [...new Set((item.episodes || []).map((e) => e.season))].sort((a, b) => a - b);
  if (selSeason === null || !seasons.includes(selSeason))
    selSeason = seasons.find((x) => x > 0) ?? seasons[0] ?? null;
  const nx = seasons.length ? nextEpisode(item) : null;
  const hasHistory = watchedEps(item).size > 0;
  // Exact resume: an unfinished episode wins over "next unwatched".
  const inProg = latestProgress(item);
  const inProgEp = inProg?.label ? (item.episodes || []).find((e) =>
    `S${e.season} E${e.episode}` === normEpLabel(inProg.label)) : null;
  const playTarget = inProgEp || nx;
  const playLabel = playTarget
    ? (inProgEp || hasHistory ? t("resumeEp")(playTarget.season, playTarget.episode) : t("watchNow"))
    : inProg ? `${t("resume")} · ${fmtTime(inProg.pos)}` : t("play");
  const playEp = playTarget ? ` data-season="${playTarget.season}" data-ep="${playTarget.episode}"` : "";
  detailsPlayTarget = playTarget
    ? { ...playTarget, label: `S${playTarget.season} E${playTarget.episode}` } : null;
  const itemBookmarks = bookmarksFor(item);
  const tabs = [["sec-ov", t("overview")],
    ...(seasons.length ? [["sec-ep", t("episodes")]] : []),
    ...(isLikelyAnime(item) ? [["sec-tr", t("trailersExtras")]] : []),
    ...((item.cast?.length || /^tt\d+$/.test(id) || String(id).startsWith("anilist:")) ? [["sec-cast", t("castCrew")]] : []),
    ...(relatedPossible(item) ? [["sec-related", t("relatedWorks")]] : []),
    ...(itemBookmarks.length ? [["sec-bm", t("bookmarks")]] : []),
    ...(rel.length ? [["sec-rel", t("moreLike")]] : [])];
  const nameLinks = (names, act) => names.map((n) =>
    `<button class="name-link" data-a="${act}" data-name="${esc(n)}" title="${esc(t("allWorks")(n))}">${esc(n)}</button>`).join(", ");
  const credits = [[t("director"), item.directors, "person-works"],
      [t("writer"), item.writers, "person-works"],
      [t("studio"), item.studio ? [item.studio] : null, "studio-works"]]
    .filter(([, v]) => v?.length)
    .map(([k, v, act]) => `<div class="credit"><small>${k}</small><b>${nameLinks(v, act)}</b></div>`).join("");
  return `<div class="vin dwrap">
    <div class="dback${ORCH?.isStripBanner?.(item.backdrop_url) ? " dback-strip" : ""}"><div class="dback-in">${bannerArt(item)}</div>${item.trailer_youtube_id ? `<button class="dbanner-trailer" data-a="trailer" data-id="${esc(id)}" aria-label="${t("playTrailer")}"><span class="dbanner-trailer-ic">${ic("play")}</span><span class="dbanner-trailer-lbl">${t("playTrailer")}</span></button>` : ""}</div>
    <div class="dmain"><div class="dside"><div class="dposter">${art(item, false, true)}</div></div>
      <div class="dinfo"><div class="tagrow"><span>${kindLabel(item)}</span>${item._relationKind ? `<span class="rel-tag">${esc(relationLabel(item._relationKind))} · ${t("independentWork")}</span>` : ""}${item.status ? `<span>${esc(statusLabel(item.status))}</span>` : ""}${(() => {
        const m = historyList().some((h) => normHistId(h.item.id) === normHistId(item.id))
          ? null : matchFor(item, affinity());
        return m ? `<span class="match-pill">${t("matchPct")(m.pct)}</span>` : "";
      })()}</div>
      ${detailsTitleHtml(item)}
      ${item.nativeTitle && item.nativeTitle !== item.title ? `<div class="meta"><span>${esc(item.nativeTitle)}</span>${item.romajiTitle && item.romajiTitle !== item.title ? `<span>${esc(item.romajiTitle)}</span>` : ""}</div>` : ""}
      ${meta(item)}
      ${item.country || item.language ? `<div class="meta">${item.country ? `<span>${esc(item.country)}</span>` : ""}${item.language ? `<span>${esc(item.language)}</span>` : ""}</div>` : ""}
      ${item.genres?.length ? `<div class="gen">${item.genres.map((g) => `<button data-a="dgenre" data-g="${esc(g)}">${esc(genreLabel(g))}</button>`).join("")}</div>` : ""}
      ${(() => { const ov = ORCH?.overviewPlan ? ORCH.overviewPlan(item.overview || "") : { text: item.overview || "", collapsed: item.overview || "", needsToggle: false };
        return ov.text ? `<p class="d-overview" dir="auto" data-full="${esc(ov.text)}" data-short="${esc(ov.collapsed)}">${esc(ov.collapsed)}</p>${ov.needsToggle ? `<button class="btn g sm overview-toggle" data-a="overview-toggle" aria-expanded="false">${t("readMore")}</button>` : ""}` : ""; })()}
      ${credits ? `<div class="credits">${credits}</div>` : ""}
      <div class="acts"><button class="btn p lg" data-a="watch" data-prep="1" data-id="${esc(id)}"${playEp}>${ic("play")}${playLabel}</button>
      <button class="btn s lg" data-a="dl" data-id="${esc(id)}"${playEp}>${ic("download")}${nx ? t("downloadEp") : t("download")}</button></div>
      <div class="acts sub">
      ${statusSelectHtml(item)}
      <button class="btn s ${inFavs(id) ? "on" : ""}" data-a="fav" data-id="${esc(id)}" aria-pressed="${inFavs(id)}">${ic("heart")}${t("favorite")}</button>
      ${extRatingsHtml(item)}
      </div>
      ${readinessHtml(item, detailsPlayTarget)}
      ${inProg ? `<div class="dprog">${progressBar(inProg, "wide")}<small>${t("resume")}${inProg.label ? " · " + esc(inProg.label) : ""} · ${fmtTime(inProg.pos)}${inProg.dur ? " / " + fmtTime(inProg.dur) + " · " + t("timeLeft")(fmtTime(Math.max(0, inProg.dur - inProg.pos))) : ""}</small></div>` : ""}
      </div></div>
    <div class="dbody">
      <div class="dtabs">${tabs.map(([k, l], i) =>
        `<button class="${i ? "" : "on"}" data-a="dscroll" data-t="${k}">${l}</button>`).join("")}</div>
      <div class="sec" id="sec-ov"><h3>${t("details")}</h3><div class="kv">${kv.map(([k, v, names, act]) => `<div><small>${k}</small><b>${names?.length && act ? nameLinks(names, act) : esc(v)}</b></div>`).join("")}</div></div>
      ${seasons.length ? episodesSectionHtml(item, seasons) : ""}
      ${isLikelyAnime(item) ? `<div class="sec" id="sec-tr"><h3>${t("trailersExtras")}</h3>
        <div class="car"><span class="src-note" id="themes-loading">${t("loadingThemes")}</span></div></div>` : ""}
      ${(item.cast?.length || /^tt\d+$/.test(id) || String(id).startsWith("anilist:")) ? `<div class="sec" id="sec-cast"><div class="rh"><div><h3>${t("castCrew")}</h3></div><div class="ra"><button class="btn g sm" data-a="cast-all" data-id="${esc(id)}">${t("seeAll")}</button><button class="ib" data-a="car" data-d="-1" aria-label="Previous"><span class="flip">${ic("chevL")}</span></button><button class="ib" data-a="car" data-d="1" aria-label="Next"><span class="flip">${ic("chevR")}</span></button></div></div><div class="cast" id="cast-list">${item.cast?.length ? castCardsHtml(item.cast.map((actor) => ({ actor })), item) : `<span class="src-note">${t("loadingCharacters")}</span>`}</div></div>` : ""}
      ${relatedSectionHtml(item)}
      ${itemBookmarks.length ? `<div class="sec" id="sec-bm"><h3>${t("bookmarks")}</h3>${bookmarksHtml(itemBookmarks)}</div>` : ""}
      ${rel.length ? `<div class="sec" id="sec-rel" style="margin-top:20px">${Carousel(t("moreLike"), rel)}</div>` : ""}
      <div>${Carousel(t("recommended"), rec)}</div>
    </div></div>`;
}

// Favorite character card (Library): photo/initials, actor, work.
function charCard(c) {
  if (!c?.name || !c.work?.id) return "";
  const initials = c.name.split(" ").map((x) => x[0]).slice(0, 2).join("");
  return `<div class="char-card" tabindex="0" role="button" data-a="char-open" data-name="${esc(c.name)}" data-id="${esc(c.work.id)}">
    <div class="cav big" data-cast-name="${esc(c.name)}">${c.photo ? `<img src="${esc(c.photo)}" alt="" loading="lazy">` : ""}${esc(initials)}</div>
    <b>${esc(c.character || c.name)}</b>${c.character ? `<small>${esc(c.name)}</small>` : ""}<small>${esc(c.work.title)}${c.work.year ? " · " + esc(c.work.year) : ""}</small>
    <button class="char-heart on" data-a="char-fav" data-name="${esc(c.name)}" data-id="${esc(c.work.id)}" aria-label="${t("favCharacters")}" aria-pressed="true">${ic("heart")}</button></div>`;
}
const charsHtml = (list) => list.length
  ? `<div class="char-grid">${list.map(charCard).join("")}</div>` : "";
function favEpisodeCard(entry) {
  const item = entry?.item, ep = entry?.episode;
  if (!item?.id || !ep) return "";
  const label = `S${ep.season} · E${ep.episode}`;
  const meta = [label, ep.name && ep.name !== `Episode ${ep.episode}` ? ep.name : null,
    ep.released || null, +ep.rating > 0 ? `★ ${Number(ep.rating).toFixed(1)}` : null]
    .filter(Boolean).join(" · ");
  const img = ep.still || item.backdrop_url || item.poster_url;
  return `<div class="row fav-ep-row">
    <div class="th" data-a="fav-ep-open" data-key="${esc(entry.key)}" style="cursor:pointer">
      ${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : art(item, true)}
      ${progressBar(progressFor(item, ep))}</div>
    <div class="tx"><b>${esc(item.title)}</b><small>${esc(meta)}</small></div>
    <button class="btn p sm" data-a="fav-ep-watch" data-key="${esc(entry.key)}">${ic("play")}${t("play")}</button>
    <button class="char-heart on" data-a="fav-ep-remove" data-key="${esc(entry.key)}" aria-label="${t("unfavEpisode")}" aria-pressed="true">${ic("heart")}</button>
  </div>`;
}
const favEpisodesHtml = (list) => list.length
  ? `<div class="fav-ep-list">${list.map(favEpisodeCard).join("")}</div>` : "";
// Character modal: photo, actor, every known appearance (saved works
// + catalogue/library titles whose cast includes this actor).
function openCharModal(name, workId, character, idx) {
  modalItem = byId(workId) || { id: workId };
  const saved = visibleFavChars().filter((c) => c.name.trim().toLowerCase() === name.trim().toLowerCase());
  const entry = saved.find((c) => normHistId(c.work.id) === normHistId(workId)) || saved[0];
  const photo0 = entry?.photo || castPhotoCache[name] || null;
  const works = new Map();
  for (const c of saved) works.set(normHistId(c.work.id), c.work);
  const cur = byId(workId);
  if (cur) works.set(normHistId(cur.id), cur);
  for (const i of itemIndex().values())
    if (allowedContent(i)
        && (i.cast || []).some((x) => x.trim().toLowerCase() === name.trim().toLowerCase()))
      works.set(normHistId(i.id), i);
  const list = hideNotInt(filterContent([...works.values()]));
  const rawInfo = (CAST_LISTS.get(normHistId(workId)) || [])[idx]
    || (CAST_LISTS.get(normHistId(workId)) || []).find((c) =>
      (c.character || c.actor || "").toLowerCase() === (character || name).toLowerCase()) || {};
  const info = ORCH?.sanitizeCharacterFacts
    ? ORCH.sanitizeCharacterFacts(rawInfo) : rawInfo;
  const facts = [[t("age"), info.age],
    [info.deathday ? t("ageAtDeath") : t("actorAge"), info.actorAge],
    [t("gender"), info.gender], [t("birthday"), info.birthday],
    [t("bloodType"), info.bloodType],
    [t("favourites"), info.favourites ? Number(info.favourites).toLocaleString() : null]]
    .filter(([, v]) => v !== null && v !== undefined && v !== "");
  const initials = name.split(" ").map((x) => x[0]).slice(0, 2).join("");
  modal(`<div class="char-modal">
    <div class="cav big" data-cast-name="${esc(name)}">${(info.photo || photo0) ? `<img src="${esc(info.photo || photo0)}" alt="">` : ""}${esc(initials)}</div>
    <h3>${esc(character || entry?.character || name)}</h3>
    ${(character || entry?.character) ? `<p class="char-actor">${esc(info.voice ? t("voiceBy") : t("playedBy"))} <button class="name-link" data-a="person-works" data-name="${esc(name)}">${esc(name)}</button></p>` : ""}
    ${info.native ? `<p class="char-native">${esc(info.native)}</p>` : ""}
    ${facts.length ? `<div class="char-facts">${facts.map(([k, v]) => `<span><small>${esc(k)}</small><b>${esc(v)}</b></span>`).join("")}</div>` : ""}
    <h4 class="char-bio-h">${t("aboutCharacter")}</h4>
    <p class="char-bio" id="char-bio">${esc(info.bio || t("loadingCharacters"))}</p>
    <p>${t("knownAppearances")}</p>
    <div class="char-works">${list.map((w) => `<div class="row">
      <div class="th" data-a="char-work" data-id="${esc(w.id)}" data-type="${esc(w.media_type || "movie")}" style="cursor:pointer">${art(w, true)}</div>
      <div class="tx"><b>${esc(w.title)}</b><small>${kindLabel(w)}${w.year ? " · " + esc(w.year) : ""}</small></div>
      <button class="char-heart ${inFavChars(name, w.id) ? "on" : ""}" data-a="char-fav" data-name="${esc(name)}" data-id="${esc(w.id)}" aria-label="${t("favCharacters")}" aria-pressed="${inFavChars(name, w.id)}">${ic("heart")}</button>
    </div>`).join("")}</div>
    <div class="ma"><button class="btn s" data-a="person-works" data-name="${esc(name)}">${t("allWorks")(esc(name))}</button><button class="btn p" data-a="close">${t("gotIt")}</button></div></div>`, true);
  loadCastPhotos();
  const plan = ORCH?.charBioPlan ? ORCH.charBioPlan({
    anime: !!(cur && isLikelyAnime(cur)), hasBio: !!info.bio,
    malCharId: info._malCharId, name }) : "none";
  if (plan === "mal" || plan === "wikipedia") {
    (async () => {
      let bio = null;
      try {
        if (plan === "mal") {
          if (info._malCharId) bio = await jikanCharAbout(info._malCharId);
          if (!bio) {
            const q = character || entry?.character || name;
            const d = await malFetchJson("https://api.jikan.moe/v4/characters?limit=5&q="
              + encodeURIComponent(q));
            const hit = (d?.data || []).find((c) =>
              charNameKey(c.name) === charNameKey(q));
            bio = cleanBio(hit?.about)
              || (hit?.mal_id ? await jikanCharAbout(hit.mal_id) : null);
            if (hit?.mal_id) info._malCharId = hit.mal_id;
          }
        } else {
          const d = await malFetchJson(
            "https://en.wikipedia.org/api/rest_v1/page/summary/"
            + encodeURIComponent(name.replace(/ /g, "_")));
          const desc = String(d?.description || "").toLowerCase();
          if (d?.type === "standard"
              && String(d?.title || "").toLowerCase() === name.toLowerCase()
              && /actor|actress|voice|performer|comedian|singer/.test(desc))
            bio = cleanBio(d.extract);
        }
      } catch { bio = null; }
      const el = document.getElementById("char-bio");
      if (el) el.textContent = bio || info.bio || t("noBio");
      if (bio) { info.bio = bio; info.bioSource = plan; }
    })();
  } else if (!info.bio) {
    const el = document.getElementById("char-bio");
    if (el) el.textContent = t("noBio");
  }
}

// ---------- studio / person works page ----------
// Clicking a studio, director, writer or actor name opens every
// work we can really attribute to them: AniList for studios and
// anime staff/voice actors, Wikidata (IMDb-id works where they are
// cast/director/writer) for live-action people, merged with local
// catalogue copies that already credit the name. Nothing invented:
// an empty result says so honestly.
let worksCtx = null;
const nameEq = (a, b) => String(a || "").trim().toLowerCase()
  === String(b || "").trim().toLowerCase();
function localWorksFor(kind, name) {
  const out = [];
  for (const i of itemIndex().values()) {
    if (!allowedContent(i)) continue;
    const hit = kind === "studio" ? nameEq(i.studio, name)
      : [...(i.cast || []), ...(i.directors || []), ...(i.writers || [])]
          .some((n) => nameEq(n, name));
    if (hit) out.push(i);
  }
  return out;
}
async function studioWorksViaAniList(name) {
  const d = await anilistRaw(
    `query ($s: String) { Studio(search: $s) { id name media(isMain: true, sort: POPULARITY_DESC, perPage: 36) { nodes { isAdult ${ANILIST_FIELDS} } } } }`,
    { s: name }, "studio works");
  const st = d?.Studio;
  if (!st || !nameEq(st.name, name)) return [];
  return filterContent((st.media?.nodes || [])
    .filter((m) => m && (!contentFilterOn() || !m.isAdult))
    .map(anilistItem).filter(Boolean));
}
async function personWorksViaAniList(name) {
  const d = await anilistRaw(
    `query ($s: String) { Staff(search: $s) { id name { full } characterMedia(sort: POPULARITY_DESC, perPage: 36) { nodes { isAdult ${ANILIST_FIELDS} } } staffMedia(sort: POPULARITY_DESC, perPage: 36) { nodes { isAdult ${ANILIST_FIELDS} } } } }`,
    { s: name }, "staff works");
  const st = d?.Staff;
  if (!st || !nameEq(st.name?.full, name)) return [];
  const nodes = [...(st.characterMedia?.nodes || []),
    ...(st.staffMedia?.nodes || [])];
  return filterContent(nodes
    .filter((m) => m && (!contentFilterOn() || !m.isAdult))
    .map(anilistItem).filter(Boolean));
}
// A filmography is a page load, not a playback start: the public sources
// get a real chance to answer before the page gives up on them.
const WORKS_FETCH_TIMEOUT_MS = 20000;
const wikidataGet = (url) => malFetchJson(url,
  { headers: { Accept: "application/sparql-results+json" } }, WORKS_FETCH_TIMEOUT_MS);
// The in-query label service answers as bare Q-ids whenever WDQS is
// degraded, so labels for whatever it left unresolved come from the
// entity API in batches of 50. Nothing is dropped for lacking a label
// the first pass could not resolve.
async function fetchEntityLabels(qids) {
  const out = {};
  for (let i = 0; i < qids.length; i += 50) {
    const ids = qids.slice(i, i + 50).map(encodeURIComponent).join("%7C");
    const d = await wikidataGet("https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=labels&languages=en%7Car%7Cmul&languagefallback=1&ids=" + ids);
    for (const [qid, e] of Object.entries(d?.entities || {})) {
      const lab = e?.labels?.en || e?.labels?.mul || e?.labels?.ar;
      if (lab?.value) out[qid] = lab.value;
    }
  }
  return out;
}
// Returns { items, alternatives, incomplete }. A throw means the source
// failed and the page has to say so; an empty list with no alternatives
// means it genuinely has nothing for this name.
async function personWorksViaWikidata(name, qid) {
  let pick = { qid: qid || null, label: name, alternatives: [] };
  if (!pick.qid) {
    const search = await wikidataGet(
      "https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=en&type=item&limit=5&search="
      + encodeURIComponent(name));
    pick = ORCH?.pickPersonEntity(search?.search || [], name) || { qid: null, alternatives: [] };
  }
  if (!pick.qid) return { items: [], alternatives: pick.alternatives || [], incomplete: false };
  const d = await wikidataGet("https://query.wikidata.org/sparql?format=json&query="
    + encodeURIComponent(ORCH.personWorksQuery(pick.qid)));
  const parsed = ORCH.worksRowsFromBindings(d?.results?.bindings || []);
  let labels = {}, incomplete = false;
  if (parsed.pending.length) {
    try { labels = await fetchEntityLabels(parsed.pending); }
    catch { incomplete = true; }
  }
  return { items: ORCH.applyWorkLabels(parsed.rows, labels, name),
    alternatives: [], incomplete };
}
async function loadWorks() {
  const ctx = worksCtx;
  if (!ctx || ctx.items) return;
  let found = [], failed = false, alternatives = [];
  if (ctx.kind === "studio") {
    try { found = await studioWorksViaAniList(ctx.name); }
    catch { failed = true; }
  } else {
    try { found = [...await personWorksViaAniList(ctx.name)]; }
    catch { failed = true; }
    try {
      const wd = await personWorksViaWikidata(ctx.name, ctx.qid);
      found.push(...wd.items);
      alternatives = wd.alternatives || [];
      if (wd.incomplete) failed = true;
    } catch { failed = true; }
  }
  if (worksCtx !== ctx) return;
  const merged = uniqItems(filterContent(
    [...localWorksFor(ctx.kind, ctx.name), ...found]));
  for (const i of merged) relatedItemIndex.set(i.id, i);
  mergeItems(merged);
  ctx.items = merged;
  ctx.failed = failed;
  ctx.alternatives = alternatives;
  if (view === "works") render();
}
function openWorks(kind, name, qid) {
  if (!name) return;
  closeModal(); closeTrailerModal();
  if (!(view === "works" && worksCtx?.kind === kind && worksCtx?.name === name
        && (worksCtx?.qid || null) === (qid || null)))
    pushNav();
  worksCtx = { kind, name, qid: qid || null, items: null, failed: false, alternatives: [] };
  view = "works";
  pendingScrollRestore = 0;
  render();
}
function vWorks() {
  const ctx = worksCtx;
  const visibleItems = ctx?.items ? hideNotInt(filterContent(ctx.items)) : null;
  if (!ctx) return Empty("alert", t("noMatch"), t("noMatchBody"),
    `<button class="btn p sm" data-a="nav" data-to="home">${t("home")}</button>`);
  const head = `<div class="works-head">
    <small>${ctx.kind === "studio" ? t("studio") : t("castCrew")}</small>
    <h1>${esc(ctx.kind === "studio" ? t("worksByStudio")(ctx.name) : t("worksByPerson")(ctx.name))}</h1>
    <p>${ctx.kind === "studio" ? t("studioWorksSub") : t("personWorksSub")}${visibleItems ? ` · ${t("worksCount")(visibleItems.length)}` : ""}</p></div>`;
  // A failed public fetch is never rendered as "no other works": the
  // catalogue part is kept and the page says the list may be short,
  // with a retry. An ambiguous name offers the people it could mean
  // instead of silently following the first hit.
  const failNote = ctx.failed
    ? `<div class="rail-notice works-notice" role="status">${ic("alert")}<span>${esc(t("worksPartial"))}</span><button class="btn s sm" data-a="works-retry">${ic("refresh")}${esc(t("retry"))}</button></div>`
    : "";
  const altBlock = ctx.alternatives?.length
    ? `<div class="works-alt"><p class="src-note">${ctx.items?.length ? esc(t("worksOtherPeople")) : esc(t("worksAmbiguous")(ctx.name))}</p>
        <div class="works-alt-row">${ctx.alternatives.map((p) =>
          `<button class="btn s sm" data-a="works-person" data-name="${esc(p.label)}" data-qid="${esc(p.id)}">${esc(p.label)}${p.description ? `<span class="dim"> · ${esc(p.description)}</span>` : ""}</button>`).join("")}</div></div>`
    : "";
  const notes = failNote + altBlock;
  if (!ctx.items)
    return `<div class="vin">${head}<p class="src-note">${t("worksLoading")}</p>
      <div class="grid">${Array.from({ length: 12 }, () => `<div class="sk" style="aspect-ratio:2/3"></div>`).join("")}</div></div>`;
  if (!visibleItems.length)
    return `<div class="vin">${head}${notes}${Empty("search", t("worksEmpty"), t("worksEmptyBody"),
      `<button class="btn p sm" data-a="nav" data-to="discover">${t("discoverTitles")}</button>`)}</div>`;
  return `<div class="vin">${head}${notes}${Grid(visibleItems)}</div>`;
}

// ---------- profile (Google account + local lists/stats) ----------
// Identity comes from the existing Google sign-in (mivo-google:
// name/email/picture). Lists, history and stats are the real local
// stores on this PC, presented under that profile; nothing is
// invented and no data leaves the device.
function vProfile() {
  const g = googleAccount();
  const hist = visibleHistory();
  const aff = affinity();
  const st = watchStats(hist, aff);
  const arch = aff.signals ? archetype(aff) : null;
  const movieIds = new Set(), seriesIds = new Set();
  for (const h of hist)
    (h.item.media_type === "series" ? seriesIds : movieIds).add(normHistId(h.item.id));
  const initial = esc((g?.name || (["ar","eg"].includes(settings.lang) ? "ض" : "G")).trim().charAt(0).toUpperCase());
  const hero = `<section class="profile-hero">
    <div class="av huge">${g?.picture ? `<img src="${esc(g.picture)}" alt="" referrerpolicy="no-referrer">` : initial}</div>
    <div class="profile-id">
      <h1>${esc(g?.name || t("guest"))}</h1>
      <p>${esc(g?.email || t("localProfile"))}</p>
      <div class="gen">
        <span>${g ? t("signedInAs") : t("localProfile")}</span>
        ${arch ? `<span>${esc(arch.label)}</span>` : ""}
        ${st.genres[0] ? `<span>${esc(genreLabel(st.genres[0].label))}</span>` : ""}
      </div>
      <small class="src-note">${g ? t("profileLocalNote") : t("profileGuestBody")}</small>
    </div>
    <div class="profile-acts">
      ${g ? `<button class="btn p sm" data-a="google-sync">${t("syncNow")}</button>
             <small class="src-note">${esc(syncStatusText())}</small>
             <button class="btn s sm" data-a="google-signin">${t("reconnectGoogle")}</button>
             <button class="btn d sm" data-a="google-signout">${t("signOut")}</button>`
          : `<button class="btn p" data-a="google-signin" id="g-signin">${t("signInGoogle")}</button>
             <small class="src-note" id="g-status"></small>`}
      <button class="btn s sm" data-a="nav" data-to="taste">${ic("dna")}${t("tasteDna")}</button>
      <button class="btn s sm" data-a="nav" data-to="wrapped">${ic("spark")}${t("wrapped")}</button>
    </div>
  </section>`;
  const stats = `<div class="stats taste-stats">
    ${statCard(t("hoursWatched"), fmtHours(st.hours), st.estimated ? t("estimateNote") : "")}
    ${statCard(t("episodesWatched"), st.episodes)}
    ${statCard(t("moviesWatched"), movieIds.size)}
    ${statCard(t("seriesWatched"), seriesIds.size)}
    ${statCard(t("finishedTitles"), st.finished)}
    ${statCard(t("dayStreak"), st.streak)}
  </div>`;
  const chars = visibleFavChars(), bms = visibleBookmarks();
  const favEps = visibleFavEpisodes();
  const lists = Carousel(t("contWatch"), continueWatching(), { all: "library", rail: "continue", noExpand: true })
    + Carousel(t("myList"), myList(), { all: "library", rail: "mylist" })
    + Carousel(t("favorites"), favs(), { all: "library", rail: "favorites" })
    + (favEps.length ? `<div class="rh"><h2>${t("favEpisodes")}</h2></div>${favEpisodesHtml(favEps.slice(0, 8))}` : "")
    + Carousel(t("watchedList"), watchedItems(), { all: "library", rail: "watched", showHidden: true })
    + (chars.length ? `<div class="rh"><h2>${t("favCharacters")}</h2></div>${charsHtml(chars.slice(0, 12))}` : "")
    + (bms.length ? `<div class="rh"><h2>${t("bookmarks")}</h2></div>${bookmarksHtml(bms.slice(0, 8))}` : "");
  const recent = hist.slice(0, 8);
  const history = recent.length ? `<div class="rh"><h2>${t("recentHistory")}</h2>
      <div class="ra"><button class="btn g sm" data-a="nav" data-to="history">${t("seeAll")}</button></div></div>
    ${recent.map(({ item: i, at }) => `<div class="row">
      <div class="th" data-a="open" data-id="${esc(i.id)}" data-type="${esc(i.media_type)}" style="cursor:pointer">${art(i, true)}${hoverActs(i)}${progressBar(progressFor(i, null))}</div>
      <div class="tx"><b>${esc(i.title)}</b><small>${kindLabel(i)}${i.year ? " · " + esc(i.year) : ""}${i.episode_label ? " · " + esc(i.episode_label) : ""}${at ? " · " + esc(fmtDate(at)) : ""}</small></div>
      <button class="btn p sm" data-a="watch" data-id="${esc(i.id)}">${ic("play")}${t("resume")}</button></div>`).join("")}`
    : Empty("clock", t("histEmpty"), t("histEmptyBody"),
        `<button class="btn p sm" data-a="nav" data-to="discover">${t("findWatch")}</button>`);
  return `<div class="vin"><div class="ph"><div><h1>${t("profile")}</h1><p>${t("profileSub")}</p></div></div>
    ${hero}${stats}
    ${lists ? `<div class="rh"><h2>${t("yourLists")}</h2>
      <div class="ra"><button class="btn g sm" data-a="nav" data-to="library">${t("library")}</button></div></div>${lists}` : ""}
    ${history}</div>`;
}

function vLibrary() {
  const cont = continueWatching();
  const list = myList(), favList = favs(), watched = watchedItems();
  const favEpsAll = visibleFavEpisodes(), charsAll = visibleFavChars();
  const bmsAll = visibleBookmarks(), notInt = notIntList();
  const counts = { watchlist: filterContent(list).length,
    favorites: filterContent(favList).length,
    favepisodes: favEpsAll.length,
    watched: filterContent(watched).length,
    notint: filterContent(notInt.map((e) => e.item)).length,
    characters: charsAll.length,
    continue: cont.length, bookmarks: bmsAll.length };
  const tabs = [["overview", t("overview")], ["watchlist", t("watchlist")], ["favorites", t("favorites")], ["favepisodes", t("favEpisodes")], ["watched", t("watchedList")], ["notint", t("notInterested")], ["characters", t("favCharacters")], ["continue", t("contWatch")], ["bookmarks", t("bookmarks")]];
  let body = "";
  if (libTab === "overview") {
    // My List logic: resume first (normal poster, progress bar),
    // then your saved titles as one scannable poster grid, then
    // favorites. The rest lives behind its tab — overview used to
    // stack every list as a rail, duplicating the tabs below it.
    const summary = [["continue", t("contWatch")], ["watchlist", t("watchlist")],
      ["favorites", t("favorites")], ["watched", t("watchedList")]]
      .filter(([k]) => counts[k])
      .map(([k, l]) => `<button class="lib-sum" data-a="lib" data-k="${k}"><b>${counts[k]}</b><span>${l}</span></button>`).join("");
    const saved = filterContent(list);
    body = (summary ? `<div class="lib-summary">${summary}</div>` : "")
      + Carousel(t("contWatch"), cont, { noExpand: true })
      + (saved.length ? `<section class="rail"><div class="rh"><div><h2>${t("watchlist")}</h2></div>
          <div class="ra">${saved.length > 12 ? `<button class="btn g sm explore" data-a="lib" data-k="watchlist">${t("seeAll")} <span class="flip">${ic("chevR")}</span></button>` : ""}</div></div>
          ${Grid(saved.slice(0, 12), "watchlist")}</section>` : "")
      + Carousel(t("favorites"), filterContent(favList), { rail: "favorites", cap: 10 })
      + (favEpsAll.length ? `<div class="rh"><h2>${t("favEpisodes")}</h2></div>${favEpisodesHtml(favEpsAll.slice(0, 8))}` : "");
    if (!body) {
      // Empty library is a starting point, not a dead end: real
      // top-rated suggestions to save, straight from the catalog.
      const sugg = hideNotInt(filterContent(allItems))
        .filter((i) => ratingNum(i) > 0)
        .sort((a, b) => ratingNum(b) - ratingNum(a)).slice(0, 8);
      body = Empty("library", t("libEmpty"), t("libEmptyBody"), `<button class="btn p sm" data-a="nav" data-to="discover">${t("discoverTitles")}</button>`)
        + Carousel(t("libSuggestions"), sugg, { all: "discover", cap: 10 });
    }
  } else if (libTab === "favepisodes") {
    const favEps = visibleFavEpisodes();
    body = `<div style="margin-top:24px">${favEps.length ? favEpisodesHtml(favEps)
      : Empty("heart", t("favEpEmpty"), t("favEpEmptyBody"))}</div>`;
  } else if (libTab === "characters") {
    const chars = visibleFavChars();
    body = `<div style="margin-top:24px">${chars.length ? charsHtml(chars)
      : Empty("heart", t("charEmpty"), t("charEmptyBody"))}</div>`;
  } else if (libTab === "bookmarks") {
    const bms = visibleBookmarks();
    body = `<div style="margin-top:24px">${bms.length ? bookmarksHtml(bms)
      : Empty("bookmark", t("bmEmpty"), t("bmEmptyBody"))}</div>`;
  } else {
    const items = filterContent(libTab === "watchlist" ? myList()
      : libTab === "favorites" ? favs()
      : libTab === "watched" ? watchedItems()
      : libTab === "notint" ? notIntList().map((e) => e.item) : cont);
    const msg = { watchlist: ["bookmark", t("wlEmpty"), t("wlEmptyBody")],
      favorites: ["heart", t("favEmpty"), t("favEmptyBody")],
      watched: ["eye", t("watchedEmpty"), t("watchedEmptyBody")],
      notint: ["eyeOff", t("notIntEmpty"), t("notIntEmptyBody")],
      continue: ["clock", t("contEmpty"), t("contEmptyBody")] }[libTab];
    body = `<div style="margin-top:24px">${items.length ? Grid(items, libTab, libTab === "watched" || libTab === "notint")
      : Empty(msg[0], msg[1], msg[2], `<button class="btn p sm" data-a="nav" data-to="discover">${t("discoverTitles")}</button>`)}</div>`;
  }
  return `<div class="vin vin-library"><div class="ph"><div><h1>${t("library")}</h1><p>${t("libSub")}</p></div>
    <div style="display:flex;gap:8px"><button class="btn s sm" data-a="nav" data-to="taste">${ic("dna")}${t("tasteDna")}</button>
    <button class="btn s sm" data-a="nav" data-to="wrapped">${ic("spark")}${t("wrapped")}</button></div></div>
    <div class="tabs" role="tablist" aria-label="${esc(t("library"))}">${tabs.map(([k, l]) => `<button role="tab" aria-selected="${libTab === k}" class="${libTab === k ? "on" : ""}" data-a="lib" data-k="${k}">${l}${counts[k] ? `<small>${counts[k]}</small>` : ""}</button>`).join("")}</div>${body}</div>`;
}

function vHistory() {
  const hist = visibleHistory();
  if (!hist.length) return `<div class="vin"><div class="ph"><div><h1>${t("history")}</h1></div></div>
    ${Empty("clock", t("histEmpty"), t("histEmptyBody"), `<button class="btn p sm" data-a="nav" data-to="discover">${t("findWatch")}</button>`)}</div>`;
  const day = 86400000, now = new Date(); now.setHours(0, 0, 0, 0);
  const grpOf = (at) => at >= now.getTime() ? t("today") : at >= now.getTime() - day ? t("yesterday") : t("earlier");
  return `<div class="vin"><div class="ph"><div><h1>${t("history")}</h1></div>
    <button class="btn d sm" data-a="clearhist">${ic("trash")}${t("clearHistory")}</button></div>
    ${[t("today"), t("yesterday"), t("earlier")].map((g) => {
      const a = hist.filter((h) => grpOf(h.at) === g);
      return a.length ? `<div class="rh" style="margin-top:28px"><h2>${g}</h2></div>${a.map(({ item: i }) => `
        <div class="row"><div class="th" data-a="open" data-id="${esc(i.id)}" data-type="${esc(i.media_type)}" style="cursor:pointer">${art(i, true)}${hoverActs(i)}${progressBar(progressFor(i, null))}</div>
        <div class="tx"><b>${esc(i.title)}</b><small>${kindLabel(i)}${i.year ? " · " + esc(i.year) : ""}${i.episode_label ? " · " + esc(i.episode_label) : ""}${progressFor(i, null) ? " · " + fmtTime(progressFor(i, null).pos) : ""}</small></div>
        <button class="btn p sm" data-a="watch" data-id="${esc(i.id)}">${ic("play")}${t("resume")}</button>
        <button class="ib" data-a="rmhist" data-id="${esc(i.id)}" data-ep="${esc(i.episode_label || "")}" aria-label="${t("remove")}">${ic("x")}</button></div>`).join("")}` : "";
    }).join("")}</div>`;
}

// ---------- Taste DNA + Cinema Wrapped ----------
const affBars = (rows, labelFn = (e) => e.label) => rows.length
  ? `<div class="aff-bars">${rows.map((e, k) => `<div class="aff-row">
      <span class="aff-lbl">${esc(labelFn(e))}</span>
      <span class="aff-bar"><i style="--w:${Math.round((e.norm ?? 0) * 100)}%;animation-delay:${k * 60}ms"></i></span>
      <span class="aff-pct">${e.share != null ? Math.round(e.share * 100) + "%" : ""}</span></div>`).join("")}</div>`
  : `<p class="src-note">${t("noDataYet")}</p>`;
const chipCol = (title, rows, labelFn) => `<div class="pnl chipcol"><h3>${title}</h3>
  ${rows.length ? `<div class="gen">${rows.map((e) =>
    `<span>${esc(labelFn(e))}${e.share != null ? ` · ${Math.round(e.share * 100)}%` : ""}</span>`).join("")}</div>`
    : `<p class="src-note">${t("noDataYet")}</p>`}</div>`;
const statCard = (label, value, note = "") => `<div class="stat"><small>${label}</small>
  <b>${value}</b>${note ? `<small class="stat-note">${note}</small>` : ""}</div>`;

function vTaste() {
  const aff = affinity();
  const hist = visibleHistory();
  const head = `<div class="ph"><div><h1>${t("tasteDna")}</h1><p>${t("tasteSub")}</p></div>
    <button class="btn s sm" data-a="nav" data-to="wrapped">${ic("spark")}${t("wrapped")}</button></div>`;
  if (!aff.signals) return `<div class="vin">${head}
    ${Empty("dna", t("tasteEmpty"), t("tasteEmptyBody"),
      `<button class="btn p sm" data-a="nav" data-to="discover">${t("findWatch")}</button>`)}</div>`;
  const st = watchStats(hist, aff);
  const arch = archetype(aff);
  const topGenres = aff.sorted.genre.slice(0, 3);
  const recent = hist.slice(0, 8);
  return `<div class="vin">${head}
    <section class="taste-hero">
      <div class="tagrow"><span class="tag">${t("yourArchetype")}</span>
        <span>${t("basedOn")(aff.signals)}</span></div>
      <h2>${esc(arch?.label || t("archEclectic"))}</h2>
      <p>${t("archetypeBody")}</p>
      <div class="gen">${topGenres.map((g) =>
        `<span>${esc(genreLabel(g.label))} · ${Math.round(g.share * 100)}%</span>`).join("")}</div>
    </section>
    <div class="stats taste-stats">
      ${statCard(t("hoursWatched"), fmtHours(st.hours),
        st.estimated ? t("estimateNote") : "")}
      ${statCard(t("titlesWatched"), st.titles)}
      ${statCard(t("episodesWatched"), st.episodes)}
      ${statCard(t("completionRate"),
        st.completion == null ? "—" : Math.round(st.completion * 100) + "%",
        st.completion == null ? t("completionNote") : "")}
      ${statCard(t("dayStreak"), st.streak)}
    </div>
    <div class="taste-grid">
      <div class="pnl"><h3>${t("genreAffinity")}</h3>
        ${affBars(aff.sorted.genre.slice(0, 8), (e) => genreLabel(e.label))}</div>
      ${chipCol(t("topEras"), aff.sorted.era.slice(0, 4), (e) => eraLabel(e.key))}
      ${chipCol(t("topCountries"), aff.sorted.country.slice(0, 5), (e) => e.label)}
      ${chipCol(t("topCast"), aff.sorted.cast.slice(0, 6), (e) => e.label)}
    </div>
    ${recent.length ? `<div class="rh"><h2>${t("recentActivity")}</h2>
      <div class="ra"><button class="btn g sm" data-a="nav" data-to="history">${t("seeAll")}</button></div></div>
      ${recent.map(({ item: i, at }) => `<div class="row">
        <div class="th" data-a="open" data-id="${esc(i.id)}" data-type="${esc(i.media_type)}" style="cursor:pointer">${art(i, true)}${hoverActs(i)}${progressBar(progressFor(i, null))}</div>
        <div class="tx"><b>${esc(i.title)}</b><small>${kindLabel(i)}${i.episode_label ? " · " + esc(i.episode_label) : ""}${at ? " · " + esc(fmtDate(at)) : ""}</small></div>
        <button class="btn p sm" data-a="watch" data-id="${esc(i.id)}">${ic("play")}${t("resume")}</button></div>`).join("")}` : ""}
  </div>`;
}

function wrappedData() {
  const aff = affinity();
  const month = wrappedMonth();
  const entries = monthEntries(month)
    .filter((h) => allowedContent(h.item));
  const st = watchStats(entries, aff);
  const arch = archetype(aff);
  const wd = st.weekdays.indexOf(Math.max(...st.weekdays));
  const bucket = st.buckets.indexOf(Math.max(...st.buckets));
  return { aff, month, entries, st, arch, wd, bucket };
}
const weekdayLabel = (d) => new Date(2024, 0, 7 + d).toLocaleDateString(
  uiLocale(), { weekday: "long" });
const bucketLabel = (b) => t(["morning", "afternoon", "evening", "night"][b]);

function vWrapped() {
  const { month, entries, st, arch, wd, bucket } = wrappedData();
  const hasEarlier = visibleHistory().some((h) => h.at && h.at < month.getTime());
  const nav = `<div class="month-nav">
    <button class="ib" data-a="wrapped-month" data-d="-1" ${hasEarlier ? "" : "disabled"} aria-label="${t("prevMonth")}"><span class="flip">${ic("chevL")}</span></button>
    <b>${esc(monthLabel(month))}</b>
    <button class="ib" data-a="wrapped-month" data-d="1" ${wrappedOff >= 0 ? "disabled" : ""} aria-label="${t("nextMonth")}"><span class="flip">${ic("chevR")}</span></button></div>`;
  const head = `<div class="ph"><div><h1>${t("wrapped")}</h1><p>${t("wrappedSub")}</p></div>${nav}</div>`;
  if (!entries.length) return `<div class="vin">${head}
    ${Empty("spark", t("wrappedEmpty"), t("wrappedEmptyBody"),
      `<button class="btn p sm" data-a="nav" data-to="discover">${t("findWatch")}</button>`)}</div>`;
  const topGenre = st.genres[0];
  const topTitle = st.topTitles[0];
  return `<div class="vin">${head}
    <section class="share-card" id="share-card">
      <div class="sc-brand"><span>MIVO · ${t("wrapped")}</span></div>
      <div class="sc-month">${esc(monthLabel(month))}</div>
      <div class="sc-hours"><b>${fmtHours(st.hours)}</b><span>${t("hoursWatched")}${st.estimated ? " · " + t("estimated") : ""}</span></div>
      <div class="sc-grid">
        <div><b>${st.titles}</b><small>${t("titlesWatched")}</small></div>
        <div><b>${st.episodes}</b><small>${t("episodesWatched")}</small></div>
        <div><b>${st.streak}</b><small>${t("dayStreak")}</small></div>
        <div><b>${topGenre ? esc(genreLabel(topGenre.label)) : "—"}</b><small>${t("favoriteGenre")}</small></div>
      </div>
      ${arch ? `<div class="sc-arch">${t("yourArchetype")}: <b>${esc(arch.label)}</b></div>` : ""}
      ${topTitle ? `<div class="sc-top">${t("topTitle")}: <b>${esc(topTitle.item.title)}</b></div>` : ""}
    </section>
    <div class="acts" style="margin:18px 0 6px">
      <button class="btn p" data-a="wrapped-png">${ic("download")}${t("downloadPng")}</button>
      <button class="btn s" data-a="wrapped-copy">${ic("copy")}${t("copySummary")}</button>
      <button class="btn s" data-a="nav" data-to="taste">${ic("dna")}${t("tasteDna")}</button>
    </div>
    <div class="stats taste-stats" style="margin-top:26px">
      ${statCard(t("hoursWatched"), fmtHours(st.hours), st.estimated ? t("estimateNote") : "")}
      ${statCard(t("mostWatchedDay"), weekdayLabel(wd))}
      ${statCard(t("favoriteTime"), bucketLabel(bucket))}
      ${statCard(t("dayStreak"), st.streak)}
      ${statCard(t("completionRate"),
        st.completion == null ? "—" : Math.round(st.completion * 100) + "%",
        st.completion == null ? t("completionNote") : "")}
    </div>
    <div class="taste-grid">
      <div class="pnl"><h3>${t("favoriteGenres")}</h3>
        ${affBars(st.genres.slice(0, 6).map((g) => ({
          ...g, share: g.raw / (st.genres.reduce((n, x) => n + x.raw, 0) || 1) })),
          (e) => genreLabel(e.label))}</div>
      <div class="pnl"><h3>${t("topTitlesEnjoyed")}</h3>
        ${st.topTitles.slice(0, 5).map(({ item: i, eps, sessions }) =>
          `<div class="mini-row" data-a="open" data-id="${esc(i.id)}" data-type="${esc(i.media_type)}">
            <span class="th">${art(i)}${hoverActs(i)}</span>
            <span class="tx"><b>${esc(i.title)}</b><small>${[
              eps ? t("episodesCount")(eps) : "",
              sessions > 1 ? t("sessionsCount")(sessions) : "",
              inFavs(i.id) ? t("favorite") : "",
              bookmarksFor(i).length ? t("bookmarksCount")(bookmarksFor(i).length) : "",
            ].filter(Boolean).join(" · ") || kindLabel(i)}</small></span></div>`).join("")}
      </div>
    </div>
  </div>`;
}

function wrappedText() {
  const { month, st, arch, wd, bucket } = wrappedData();
  const lines = [
    `mivo — ${t("wrapped")} · ${monthLabel(month)}`,
    `${t("hoursWatched")}: ${fmtHours(st.hours)}${st.estimated ? ` (${t("estimated")})` : ""}`,
    `${t("titlesWatched")}: ${st.titles} · ${t("episodesWatched")}: ${st.episodes}`,
    st.genres[0] ? `${t("favoriteGenre")}: ${genreLabel(st.genres[0].label)}` : "",
    st.topTitles[0] ? `${t("topTitle")}: ${st.topTitles[0].item.title}` : "",
    `${t("mostWatchedDay")}: ${weekdayLabel(wd)} · ${t("favoriteTime")}: ${bucketLabel(bucket)}`,
    `${t("dayStreak")}: ${st.streak}`,
    arch ? `${t("yourArchetype")}: ${arch.label}` : "",
  ].filter(Boolean);
  return lines.join("\n");
}
async function copyWrapped() {
  const text = wrappedText();
  try { await navigator.clipboard.writeText(text); toast(t("copied")); return; }
  catch { /* fall through to the legacy path */ }
  const ta = document.createElement("textarea");
  ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
  document.body.appendChild(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { /* no */ }
  ta.remove();
  toast(ok ? t("copied") : t("copyFail"), ok ? "check" : "alert");
}
// Shareable PNG drawn on canvas (no external renderer): same real
// numbers as the on-screen card.
async function downloadWrappedPng() {
  const { month, st, arch } = wrappedData();
  const W = 1080, H = 1350, cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const c = cv.getContext("2d");
  const rtl = ["ar","eg"].includes(settings.lang);
  const grad = c.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, "#761D2C"); grad.addColorStop(0.55, "#202024");
  grad.addColorStop(1, "#101012");
  c.fillStyle = grad; c.fillRect(0, 0, W, H);
  c.fillStyle = "#F04452"; c.fillRect(0, 0, W, 14);
  const x = rtl ? W - 90 : 90;
  c.direction = rtl ? "rtl" : "ltr";
  c.textAlign = rtl ? "right" : "left";
  const font = (w, s) => `${w} ${s}px Cairo, Manrope, system-ui, sans-serif`;
  try {
    const gem = new Image();
    await new Promise((res, rej) => { gem.onload = res; gem.onerror = rej;
      gem.src = `logo-${accentKey()}.png`; });
    c.drawImage(gem, rtl ? x - 84 : x, 62, 84, 84);
  } catch { /* gem asset missing: card stays clean, no old wordmark */ }
  c.font = font(700, 34); c.fillStyle = "#ffb3ba";
  c.fillText(`${t("wrapped")} · ${monthLabel(month)}`, x, 195);
  c.fillStyle = "#F2EEEE"; c.font = font(800, 190);
  c.fillText(fmtHours(st.hours), x, 420);
  c.font = font(700, 38); c.fillStyle = "#cfcbcc";
  c.fillText(t("hoursWatched") + (st.estimated ? ` · ${t("estimated")}` : ""), x, 485);
  const rows = [
    [t("titlesWatched"), st.titles], [t("episodesWatched"), st.episodes],
    [t("dayStreak"), st.streak],
    [t("favoriteGenre"), st.genres[0] ? genreLabel(st.genres[0].label) : "—"],
    [t("topTitle"), st.topTitles[0]?.item.title || "—"],
    ...(arch ? [[t("yourArchetype"), arch.label]] : []),
  ];
  let y = 600;
  for (const [label, value] of rows) {
    c.font = font(600, 32); c.fillStyle = "#99999F";
    c.fillText(label, x, y);
    c.font = font(800, 44); c.fillStyle = "#F2EEEE";
    const v = String(value);
    c.fillText(v.length > 34 ? v.slice(0, 33) + "…" : v, x, y + 52);
    y += 118;
  }
  // Favorite-genre bars.
  const bx = 90, bw = W - 180;
  st.genres.slice(0, 4).forEach((g, k) => {
    const by = y + 10 + k * 56;
    c.font = font(700, 28); c.fillStyle = "#cfcbcc";
    c.fillText(genreLabel(g.label), x, by + 8);
    c.fillStyle = "rgba(255,255,255,.12)";
    c.fillRect(bx, by + 18, bw, 12);
    c.fillStyle = "#F04452";
    const w = bw * (g.norm ?? 0);
    c.fillRect(rtl ? bx + bw - w : bx, by + 18, w, 12);
  });
  const a = document.createElement("a");
  a.download = `mivo-wrapped-${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}.png`;
  a.href = cv.toDataURL("image/png");
  document.body.appendChild(a); a.click(); a.remove();
  toast(t("pngSaved"), "download");
}

// ---------- Smart Downloads ----------
let downloadsList = [], dlDirInfo = null, dlPaintAt = 0;
const fmtBytes = (n) => {
  n = Number(n) || 0;
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
};
const fmtEta = (sec) => {
  sec = Math.max(0, Math.round(Number(sec) || 0));
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, "0")}s`;
  return `${Math.floor(sec / 3600)}h ${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}m`;
};
const dlPct = (d) => d.status === "completed" ? 100
  : d.total_bytes ? Math.min(100, (d.downloaded_bytes / d.total_bytes) * 100)
  : d.segments_total ? Math.min(100, (d.segments_done / d.segments_total) * 100) : 0;
const dlStatus = (d) => ({ queued: ["dlQueued", "bl"], downloading: ["dlDownloading", "rd"],
  pausing: ["dlPausingSt", "wn"],
  paused: ["dlPausedSt", "wn"], completed: ["dlCompleted", "ok"],
  failed: ["dlFailed", "rd"], cancelled: ["dlCancelledSt", ""] }[d.status] || ["dlQueued", ""]);
const localDlUrl = (d, file) =>
  `http://mivo-stream.localhost/?f=${encodeURIComponent(d.id)}&file=${encodeURIComponent(file)}`;
const dlFor = (itemId, season, episode) => downloadsList.find((d) =>
  normHistId(d.item_id) === normHistId(itemId)
  && (d.season || null) === (season || null) && (d.episode || null) === (episode || null));
function dlRow(d) {
  const [statusKey, pillCls] = dlStatus(d);
  const pct = dlPct(d);
  const poster = d.poster_file ? localDlUrl(d, d.poster_file) : d.poster_url;
  const metaBits = [d.episode_label, d.episode_name, d.quality,
    d.total_bytes ? `${fmtBytes(d.downloaded_bytes)} / ${fmtBytes(d.total_bytes)}`
      : d.downloaded_bytes ? fmtBytes(d.downloaded_bytes) : "",
    d.status === "downloading" && d.speed_bps ? `${fmtBytes(d.speed_bps)}/s` : "",
    d.status === "downloading" && d.eta_secs ? t("dlLeft")(fmtEta(d.eta_secs)) : "",
    d.kind === "hls" && d.segments_total && d.status !== "completed"
      ? t("dlSegments")(d.segments_done, d.segments_total) : "",
    d.status === "queued"
      ? t("queuedAt")(downloadsList.filter((x) => x.status === "queued")
          .findIndex((x) => x.id === d.id) + 1) : "",
  ].filter(Boolean).join(" · ");
  const btn = (a, icon, label, cls = "btn s sm") =>
    `<button class="${cls}" data-a="${a}" data-id="${esc(d.id)}">${ic(icon)}${label}</button>`;
  const actions = [
    d.status === "completed" ? btn("dl-play", "play", t("dlPlayOffline"), "btn p sm") : "",
    d.status === "downloading" || d.status === "queued" ? btn("dl-pause", "pause", t("dlPause")) : "",
    d.status === "paused" ? btn("dl-resume", "play", t("dlResume"), "btn p sm") : "",
    d.status === "failed" || d.status === "cancelled" ? btn("dl-resume", "download", t("dlRetry"), "btn p sm") : "",
    d.status === "downloading" || d.status === "queued" || d.status === "paused" || d.status === "pausing"
      ? btn("dl-cancel", "x", t("dlCancel")) : "",
    btn("dl-delete", "trash", t("remove"), "btn d sm"),
  ].join("");
  return `<div class="row dl-row" data-dl="${esc(d.id)}">
    <div class="th">${art({ id: d.item_id, title: d.title, media_type: d.media_type, poster_url: poster }, true)}</div>
    <div class="tx"><b>${esc(d.title)}</b>
      <small>${esc(metaBits)}</small>
      <div class="dl-bar"><div class="bar ${d.status === "completed" ? "ok" : ""}"><i style="width:${pct.toFixed(1)}%"></i></div>
      <span class="dl-pct">${d.status === "downloading" || d.status === "paused" ? pct.toFixed(0) + "%" : ""}</span></div>
      ${d.status === "failed" ? `<small class="dl-err">${esc(t("dlFailedBody"))}</small>` : ""}
    </div>
    <span class="pill ${pillCls}"><i></i>${t(statusKey)}</span>
    <div class="dl-acts">${actions}</div></div>`;
}
function dlBodyHtml() {
  const visible = visibleDownloads();
  const active = visible.filter((d) => d.status === "downloading" || d.status === "queued").length;
  const storage = visible.reduce((n, d) => n + (d.downloaded_bytes || 0), 0);
  const stats = `<div class="stats">
      <div class="stat"><small>${t("downloads")}</small><b>${visible.length}</b>
        <div class="bar ${active ? "" : "ok"}"><i style="width:${visible.length ? 100 : 0}%"></i></div></div>
      <div class="stat"><small>${t("dlStorage")}</small><b>${fmtBytes(storage)}</b>
        <div class="bar ok"><i style="width:${storage ? 100 : 0}%"></i></div></div>
      <div class="stat"><small>${t("dlDownloading")}</small><b>${active}</b>
        <div class="bar"><i style="width:${active ? 100 : 0}%"></i></div></div>
      ${dlDirInfo?.free_bytes != null ? `<div class="stat"><small>${t("freeSpace")}</small><b>${fmtBytes(dlDirInfo.free_bytes)}</b>
        <div class="bar ${dlDirInfo.free_bytes < 1073741824 ? "" : "ok"}"><i style="width:100%"></i></div></div>` : ""}
    </div>`;
  const paused = visible.filter((d) => d.status === "paused").length;
  const folder = dlDirInfo ? `<div class="dl-folder-row"><p class="src-note dl-folder">${ic("folder")}<span dir="ltr">${esc(dlDirInfo.path)}</span></p>
    <span class="dl-folder-acts">
      <button class="btn s sm" data-a="dl-open-folder">${ic("folder")}${esc(t("openFolder"))}</button>
      <button class="btn g sm" data-a="dl-copy-path">${ic("copy")}${esc(t("copyPath"))}</button>
      ${active ? `<button class="btn s sm" data-a="dl-pause-all">${ic("pause")}${esc(t("pauseAll"))}</button>` : ""}
      ${paused ? `<button class="btn s sm" data-a="dl-resume-all">${ic("play")}${esc(t("resumeAll"))}</button>` : ""}
    </span></div>` : "";
  if (!visible.length)
    return stats + folder + `<div class="pnl">${Empty("download", t("dlNone"), t("dlNoneBody"),
      `<button class="btn p sm" data-a="nav" data-to="discover">${t("discoverTitles")}</button>`)}</div>`;
  return stats + folder + visible.map(dlRow).join("");
}
function vDownloads() {
  return `<div class="vin"><div class="ph"><div><h1>${t("downloads")}</h1><p>${t("dlSub")}</p></div></div>
    <div id="dl-wrap">${dlBodyHtml()}</div></div>`;
}
function paintDownloads(force = false) {
  if (view !== "downloads") return;
  const now = Date.now();
  if (!force && now - dlPaintAt < 500) return;
  dlPaintAt = now;
  const wrap = $("#dl-wrap");
  if (wrap) wrap.innerHTML = dlBodyHtml();
}
async function refreshDownloads() {
  if (!invoke) return;
  try {
    const fresh = await invoke("download_list") || [];
    // A progress event may have landed while this snapshot was in
    // flight: never let the older snapshot overwrite a terminal
    // state (completed/failed) or a newer progress record.
    const byId = new Map(fresh.map((d) => [d.id, d]));
    for (const cur of downloadsList) {
      const f = byId.get(cur.id);
      if (!f) { byId.set(cur.id, cur); continue; }
      const terminal = (d) => d.status === "completed" || d.status === "failed";
      if ((terminal(cur) && !terminal(f))
          || (cur.status === f.status && (cur.downloaded || 0) > (f.downloaded || 0)))
        byId.set(cur.id, cur);
    }
    downloadsList = [...byId.values()];
    dlDirInfo = await invoke("download_get_dir").catch(() => dlDirInfo);
  } catch { /* keep last known list */ }
  paintDownloads(true);
}
function upsertDownload(rec) {
  if (!rec?.id) return;
  const activeBefore = visibleDownloads().filter((d) => d.status === "downloading" || d.status === "queued").length;
  const i = downloadsList.findIndex((d) => d.id === rec.id);
  const prev = i >= 0 ? downloadsList[i] : null;
  if (i >= 0) downloadsList[i] = rec; else downloadsList.unshift(rec);
  if (!prev || prev.status !== rec.status)
    logEvent(`diag-download status=${rec.status} title=${JSON.stringify(String(rec.title || "?").slice(0, 60))}`
      + ` quality=${rec.quality || "?"} pct=${rec.total ? Math.round(100 * (rec.downloaded || 0) / rec.total) : "?"}`
      + (rec.error ? ` err=${String(rec.error).slice(0, 120)}` : ""));
  if (prev && prev.status !== "completed" && rec.status === "completed") {
    recordServer({ source: rec.source || "download", url: rec.source_url }, "play-ok");
    if (settings.notifyDownloadComplete && allowedDownload(rec))
      toast(t("dlDone")(rec.title), "download");
  }
  if (prev && prev.status !== "failed" && rec.status === "failed")
    recordServer({ source: rec.source || "download", url: rec.source_url }, "play-fail");
  if (prev && prev.status !== "failed" && rec.status === "failed"
      && settings.notifyDownloadFailed && allowedDownload(rec))
    toast(t("dlFailedBody"), "alert");
  const activeAfter = visibleDownloads().filter((d) => d.status === "downloading" || d.status === "queued").length;
  if (activeBefore !== activeAfter) renderSide();
  paintDownloads(rec.status !== "downloading");
}
async function initDownloads() {
  // Listener first, then the snapshot: no completion can fall in
  // the gap between them.
  try {
    await window.__TAURI__?.event?.listen("download-progress", (e) => upsertDownload(e.payload));
  } catch { /* list still refreshes when the page opens */ }
  await refreshDownloads();
}
// Raw downloadable URL + referer behind a candidate (extracted streams
// play through the proxy; the download engine needs the origin URL).
function candidateRaw(c) {
  const url = c?.rawUrl || c?.url || "";
  let referer = c?.referer || null;
  let sessionId = ORCH?.validSessionId
    ? ORCH.validSessionId(c?.sessionId) : null;
  if (/mivo-stream\.localhost/.test(c?.url || "")) {
    try {
      const u = new URL(c.url);
      if (!referer) referer = u.searchParams.get("r");
      if (!sessionId && ORCH?.validSessionId)
        sessionId = ORCH.validSessionId(u.searchParams.get("sid"));
    } catch { /* ignore */ }
  }
  const headers = ORCH?.sanitizeStreamHeaders
    ? ORCH.sanitizeStreamHeaders(c?.headers) : {};
  return { url, referer, headers, sessionId };
}
async function startDownload(item, episode = null, opts = {}) {
  if (!item?.id) return;
  if (!allowedContent(item)) { blockedContentToast(); return false; }
  if (!invoke) { toast(t("needApp"), "alert"); return; }
  const existing = dlFor(item.id, episode?.season, episode?.episode);
  if (existing && ["completed", "downloading", "queued", "paused"].includes(existing.status)) {
    if (!opts.smart) { toast(t("dlAlready"), "download"); go("downloads"); }
    return;
  }
  if (!opts.smart && !opts.quiet) toast(opts.retry ? t("dlRetryFresh") : t("dlFinding"), "download");
  // A retry must hunt FRESH servers: the old record's signed URL is
  // usually expired, which is why retrying a failed download used
  // to fail again on the same dead server. Cached candidates are
  // only a starting point and are never the only option.
  let candidates = opts.candidates?.length ? opts.candidates
    : opts.retry ? []
    : candidateCache.get(workKey(item, episode))?.candidates
      || loadPersistedCandidates(item, episode)?.candidates || [];
  const directOf = (list) => rankCandidates(visibleCandidates(list).filter((c) =>
    c.kind === "direct" && /^https?:\/\//i.test(candidateRaw(c).url)
    && !/mivo-stream\.localhost/.test(candidateRaw(c).url)));
  if (directOf(candidates).length < 3)
    candidates = await collectCandidates(item, episode).catch(() => candidates);
  // Candidates are direct streams only (extraction already ran
  // inside the hunt, CloudStream-style); nothing to mine here.
  const dlCap = opts.quality ? opts.quality
    : settings.downloadQuality === "auto" ? 9999 : parseInt(settings.downloadQuality, 10) || 9999;
  // Ranked like playback (quality within cap, server reputation,
  // dub preference), deduped by URL and by host so fallbacks are
  // genuinely different servers, capped for a light request.
  const seenUrl = new Set(), seenHost = new Set(), sources = [];
  // Exact quality the user picked in the download dialog first.
  const ordered = opts.quality
    ? [...directOf(candidates)].sort((a, b) =>
        (qNum(b) === opts.quality) - (qNum(a) === opts.quality))
    : directOf(candidates);
  for (const c of ordered) {
    // A quality the user explicitly picked is a hard cap: never
    // silently deliver higher (settings cap keeps old leniency).
    if (qNum(c) && qNum(c) > dlCap && (opts.quality || sources.length)) continue;
    const { url, referer, headers, sessionId } = candidateRaw(c);
    let host = ""; try { host = new URL(url).hostname; } catch { /* keep */ }
    if (seenUrl.has(url)) continue;
    if (host && seenHost.has(host) && sources.length >= 2) continue;
    seenUrl.add(url); if (host) seenHost.add(host);
    sources.push({ url, referer: referer || null,
      headers, sessionId: sessionId || null,
      // Stamp the chosen tier on unknown/HLS sources so the HLS
      // variant picker caps at what the user asked for.
      quality: qNum(c) ? `${qNum(c)}p`
        : opts.quality ? `${opts.quality}p` : (c.quality || null),
      source: c.source || c.label || null });
    if (sources.length >= 8) break;
  }
  if (!sources.length) { logEvent(`diag-download result=no-sources ${diagWork(item, episode)} candidates=${candidates.length}`);
    if (!opts.quiet) toast(t("dlEmbedOnly"), "alert"); return false; }

  if (!opts.smart && !opts.quiet && sources.length > 1) toast(t("dlTryingServers")(sources.length), "download");
  const best = sources[0];
  logEvent(`diag-download result=start ${diagWork(item, episode)} quality=${best.quality || "?"} sources=${sources.length}`);
  try {
    const rec = await invoke("download_start", { request: {
      itemId: item.id, mediaType: item.media_type || "movie", title: item.title,
      episodeLabel: episode ? `S${episode.season} E${episode.episode}` : null,
      season: episode?.season ?? null, episode: episode?.episode ?? null,
      episodeName: episode?.name || null,
      posterUrl: item.poster_url || item.backdrop_url || null,
      adult: isAdultItem(item),
      quality: best.quality, url: best.url, referer: best.referer,
      headers: best.headers || {}, sessionId: best.sessionId || null,
      // Explicit quality pick (download dialog) may replace a
      // completed download of another quality instead of no-oping.
      force: !!opts.quality,
      sources,
    } });
    logEvent(`diag-download result=started ${diagWork(item, episode)} status=${rec?.status || "?"}`);
    upsertDownload(rec);
    if (opts.quiet) return true;
    toast(opts.smart
      ? t("dlNextStarted")(`${item.title} · S${episode.season} E${episode.episode}`)
      : t("dlStarted"), "download");
  } catch (e) {
    logEvent(`diag-download result=error ${diagWork(item, episode)} err=${String(e?.message || e).slice(0, 120)}`);
    if (!opts.quiet) toast(typeof e === "string" ? e : t("dlStartFail"), "alert");
    return false;
  }
  return true;
}
// ---------- download dialog: quality + size asked up front ----------
// Episode/movie: hunt first, group real qualities, probe real
// sizes (Range total for files, HLS variant bandwidth x duration),
// estimate only when a server will not say, labelled approx.
// Season: episode count, already-downloaded count, quality choice
// with per-episode and total size, then queue the rest.
const fmtSize = (n) => n && isFinite(n) ? fmtBytes(n) : t("dlSizeUnknown");
const estBytesFor = (q, mins) => {
  const mbps = { 2160: 16, 1440: 10, 1080: 6, 720: 3.5, 576: 2.4, 480: 1.8, 360: 1, 240: 0.6 }[q] || 3;
  return mins ? mbps * 1e6 / 8 * mins * 60 : 0;
};
async function probeCandidateSize(c, q, mins) {
  const { url, referer, headers, sessionId } = candidateRaw(c);
  // Addon titles often carry the real size in text.
  const m = `${c.title || ""} ${c.name || ""}`.match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (m) return { bytes: parseFloat(m[1]) * (m[2].toUpperCase() === "GB" ? 1073741824 : 1048576), approx: true };
  try {
    const probe = await withTimeout(invoke("probe_stream_size",
      { url, referer: referer || null, sessionId: sessionId || null,
        headers }), 7000);
    if (probe?.bytes) return { bytes: probe.bytes, approx: false };
    if (probe?.variants?.length && probe.duration) {
      const v = probe.variants.filter((x) => x.bandwidth)
        .sort((a, b) => q ? Math.abs((a.height || 0) - q) - Math.abs((b.height || 0) - q)
          : (b.height || 0) - (a.height || 0))[0];
      if (v) return { bytes: v.bandwidth / 8 * probe.duration, approx: true };
    }
    if (probe?.duration && q) return { bytes: estBytesFor(q, probe.duration / 60), approx: true };
  } catch { /* estimate below */ }
  const est = estBytesFor(q, mins);
  return est ? { bytes: est, approx: true } : { bytes: 0, approx: true };
}
async function openDownloadDialog(item, episode = null) {
  if (!allowedContent(item)) { blockedContentToast(); return; }
  if (!invoke) { toast(t("needApp"), "alert"); return; }
  const existing = dlFor(item.id, episode?.season, episode?.episode);
  if (existing && ["completed", "downloading", "queued", "paused"].includes(existing.status)) {
    toast(t("dlAlready"), "download"); go("downloads"); return;
  }
  const titleLine = esc(item.title) + (episode ? ` · S${episode.season} E${episode.episode}` : "");
  modal(`<h3>${t("dlAskTitle")}</h3><p>${titleLine}</p>
    <div id="dl-ask"><p class="src-note">${t("dlFinding")}</p></div>
    <div class="ma"><button class="btn s" data-a="close">${t("cancel")}</button></div>`);
  let candidates = visibleCandidates(
    candidateCache.get(workKey(item, episode))?.candidates
    || loadPersistedCandidates(item, episode)?.candidates || []);
  if (candidates.filter(isPlayable).length < 3)
    candidates = await collectCandidates(item, episode).catch(() => candidates);
  const box = $("#dl-ask");
  if (!box) return; // dialog closed while hunting
  // v1.8.132: collectCandidates resolves at commit; the hunt tail
  // keeps publishing. The dialog used to freeze on that snapshot
  // and dead-end at "no downloadable quality yet" forever. Wait
  // for the tail (bounded), updating honestly, before giving up.
  const dlWaitT0 = Date.now();
  while (!candidates.filter(isPlayable).length
      && Date.now() - dlWaitT0 < 25000
      && !(activeCandidateRuns.get(workKey(item, episode))?.done
        && Date.now() - dlWaitT0 > 1500)
      && document.body.contains(box)) {
    box.innerHTML = `<p class="src-note">${t("dlFinding")}</p>`;
    await new Promise((r) => setTimeout(r, 700));
    candidates = visibleCandidates(
      candidateCache.get(workKey(item, episode))?.candidates
      || candidates);
  }
  if (!document.body.contains(box)) return;
  const groups = new Map();
  for (const c of candidates.filter(isPlayable)) {
    const q = qNum(c);
    if (!groups.has(q)) groups.set(q, []);
    groups.get(q).push(c);
  }
  // v1.8.133: HLS master candidates carry no quality in the URL,
  // so every tier collapsed into one "Best available" group and
  // the dialog offered no real choice (his download frame).
  // Probe the master playlist variants and expand real heights
  // into quality groups sharing the same candidate list; the
  // Rust pick_variant cap already honours the chosen tier.
  if (groups.has(0)) {
    const hlsCand = groups.get(0).find((c) => c.hls || /\.m3u8(\?|$)/i.test(c.rawUrl || c.url || ""));
    if (hlsCand) {
      try {
        const { url, referer, headers, sessionId } = candidateRaw(hlsCand);
        const probe = await withTimeout(invoke("probe_stream_size",
          { url, referer: referer || null, sessionId: sessionId || null,
            headers }), 7000);
        const heights = [...new Set((probe?.variants || [])
          .map((v) => v.height).filter((h) => h >= 144))].sort((x, y) => y - x);
        if (heights.length > 1) {
          const shared = groups.get(0);
          groups.delete(0);
          for (const h of heights) if (!groups.has(h)) groups.set(h, shared);
        }
      } catch { /* keep Best available */ }
    }
  }
  const qs = [...groups.keys()].sort((a, b) => b - a);
  if (!qs.length) {
    box.innerHTML = `<p class="src-note">${t("dlNoQuality")}</p>`
      + `<div class="ma"><button class="btn p" id="dl-ask-retry">${t("retry")}</button></div>`;
    const rb = $("#dl-ask-retry");
    if (rb) rb.onclick = () => openDownloadDialog(item, episode);
    return;
  }
  const mins = runtimeMin(item) || (episode ? 24 : 100);
  box.innerHTML = `<p class="src-note">${t("dlProbing")}</p>`;
  const sizes = await Promise.all(qs.map(async (q) => {
    for (const c of groups.get(q).slice(0, 2)) {
      const r = await probeCandidateSize(c, q, mins).catch(() => null);
      if (r?.bytes && !r.approx) return r;
      if (r?.bytes && c === groups.get(q).slice(0, 2).at(-1)) return r;
    }
    return { bytes: estBytesFor(q, mins), approx: true };
  }));
  if (!document.body.contains(box)) return;
  const pref = settings.downloadQuality === "auto" ? qs[0]
    : qs.find((q) => q && q <= parseInt(settings.downloadQuality, 10)) ?? qs[0];
  box.innerHTML = qs.map((q, i) => `
    <label class="dl-opt">
      <input type="radio" name="dl-q" value="${q}" ${q === pref ? "checked" : ""}>
      <span class="dl-opt-tx"><b>${q ? q + "p" : t("dlBest")}</b>
      <small>${t("serversCount")(groups.get(q).length)}${groups.get(q).some((c) => audioKind(c) !== "original") ? " · " + esc(langName(audioKind(groups.get(q).find((c) => audioKind(c) !== "original")))) + " dub" : ""}</small></span>
      <span class="dl-opt-size">${sizes[i].bytes ? (sizes[i].approx ? t("dlSizeApprox") + " " : "") + fmtSize(sizes[i].bytes) : t("dlSizeUnknown")}</span>
    </label>`).join("")
    + `<div class="ma"><button class="btn s" data-a="close">${t("cancel")}</button>
       <button class="btn p" id="dl-ask-go">${ic("download")}${t("dlStart")}</button></div>`;
  $("#dl-ask-go").onclick = () => {
    const q = parseInt(box.querySelector("input[name=dl-q]:checked")?.value || "0", 10);
    closeModal();
    startDownload(item, episode, { quality: q || null, candidates });
  };
}
function openSeasonDownloadDialog(item, season) {
  if (!allowedContent(item)) { blockedContentToast(); return; }
  if (!invoke) { toast(t("needApp"), "alert"); return; }
  const eps = (item.episodes || []).filter((e) => e.season === season
    && (!e.released || Date.parse(e.released) <= Date.now() + 86400000))
    .sort((a, b) => a.episode - b.episode);
  if (!eps.length) { toast(t("dlNoQuality"), "alert"); return; }
  const done = eps.filter((e) => ["completed", "downloading", "queued", "paused"]
    .includes(dlFor(item.id, e.season, e.episode)?.status)).length;
  const todo = eps.length - done;
  const mins = runtimeMin(item) || 24;
  const qualities = [0, 1080, 720, 480, 360];
  const qLabel = (q) => q ? q + "p" : t("dlBest");
  const sizeLine = (q) => {
    const per = estBytesFor(q || 1080, mins);
    return `${t("dlSizeApprox")} ${fmtSize(per)} ${t("dlPerEp")} · ${fmtSize(per * todo)} ${t("dlTotal")}`;
  };
  modal(`<h3>${t("dlAskSeason")(eps.length)}</h3>
    <p>${esc(item.title)} · ${t("season")(season)} · ${t("dlEpisodesN")(eps.length)}${done ? " · " + t("dlAlreadyN")(done) : ""}</p>
    <div id="dl-ask">${qualities.map((q) => `
      <label class="dl-opt">
        <input type="radio" name="dl-q" value="${q}" ${q === 0 ? "checked" : ""}>
        <span class="dl-opt-tx"><b>${qLabel(q)}</b><small data-dl-size="${q}">${sizeLine(q)}</small></span>
        <span class="dl-opt-size">${t("dlEpisodesN")(todo)}</span>
      </label>`).join("")}</div>
    <div class="ma"><button class="btn s" data-a="close">${t("cancel")}</button>
    <button class="btn p" id="dl-ask-go" ${todo ? "" : "disabled"}>${ic("download")}${t("dlStartSeason")(todo)}</button></div>`);
  const goBtn = $("#dl-ask-go");
  if (goBtn) goBtn.onclick = async () => {
    const q = parseInt(document.querySelector("input[name=dl-q]:checked")?.value || "0", 10);
    closeModal();
    toast(t("dlFinding"), "download");
    // Queue in the background, one hunt at a time (light on old
    // hardware); downloads themselves run max 2 parallel in Rust.
    let queued = 0, failed = 0;
    for (const ep of eps) {
      const st = dlFor(item.id, ep.season, ep.episode)?.status;
      if (["completed", "downloading", "queued", "paused"].includes(st)) continue;
      const ok = await startDownload(item, { ...ep, label: `S${ep.season} E${ep.episode}` },
        { quality: q || null, quiet: true }).catch(() => false);
      if (ok) queued++; else failed++;
    }
    toast(t("dlQueuedSeason")(queued) + (failed ? ` · ${failed} ✕` : ""),
      failed ? "alert" : "download");
  };
}

function playDownload(d, opts = {}) {
  if (!allowedDownload(d)) { blockedContentToast(); return; }
  const file = d.kind === "hls" ? "index.m3u8"
    : (d.file_path || "").split(/[\\/]/).pop() || "video.mp4";
  const episode = d.season != null && d.episode != null
    ? { season: d.season, episode: d.episode, label: d.episode_label || `S${d.season} E${d.episode}` }
    : null;
  playCtx = null;
  playSessions?.invalidate();
  openPlayer({ id: d.item_id, title: d.title, media_type: d.media_type,
      adult: !!d.adult,
      poster_url: d.poster_url, backdrop_url: d.poster_url },
    { streamUrl: localDlUrl(d, file), hls: d.kind === "hls", episode, downloadId: d.id, ...opts });
}
// The episode before/after `ep` (dir -1/+1, crossing season
// boundaries), with a full item (episodes list) attached.
async function resolveAdjacentEpisode(item, ep, dir) {
  if (!ep) return null;
  let full = item;
  if (!full.episodes?.length && currentItem?.id === item.id) full = currentItem;
  if (!full.episodes?.length && invoke) {
    try {
      const det = await catalogDetails( { id: item.id, mediaType: item.media_type || "series" });
      full = { ...item, ...det };
    } catch { return null; }
  }
  const eps = [...(full.episodes || [])].sort((a, b) => a.season - b.season || a.episode - b.episode);
  const idx = eps.findIndex((e) => e.season === ep.season && e.episode === ep.episode);
  const adj = idx >= 0 ? eps[idx + dir] : null;
  return adj ? { item: full, episode: { ...adj, label: `S${adj.season} E${adj.episode}` } } : null;
}
// Play a resolved adjacent episode, keeping the current presentation
// (watch page stays a watch page); a completed
// download plays offline. Unreleased episodes toast via autoPlay.
function playAdjacentEpisode(info) {
  if (!info) return false;
  const dl = dlFor(info.item.id, info.episode.season, info.episode.episode);
  if (dl?.status === "completed") playDownload(dl, { mode: playerMode, internal: true });
  else autoPlay(info.item, info.episode, { mode: playerMode, internal: true });
  return true;
}
// Wire prev/next episode buttons (rendered disabled) in either
// player: resolve both neighbours, enable the ones that exist with
// an S/E + name tooltip, and prefetch the next episode's servers.
function wireEpisodeNav(item, ep, onGo, onResolve) {
  const prevBtn = $("#p-prev-ep"), nextBtn = $("#p-next-ep");
  if (!ep || (!prevBtn && !nextBtn)) return { prev: null, next: null };
  const nav = { prev: null, next: null };
  const paint = (btn, info, label) => {
    if (!btn) return;
    btn.disabled = !info;
    const tip = info ? `${label} · S${info.episode.season} E${info.episode.episode}${info.episode.name ? " · " + info.episode.name : ""}` : label;
    btn.title = tip; btn.setAttribute("aria-label", tip);
  };
  paint(prevBtn, null, t("prevEpisode")); paint(nextBtn, null, t("nextEpisode"));
  resolveAdjacentEpisode(item, ep, -1).then((info) => {
    nav.prev = info; onResolve?.(-1, info);
    if (document.body.contains(prevBtn)) paint(prevBtn, info, t("prevEpisode"));
  }).catch(() => {});
  resolveAdjacentEpisode(item, ep, 1).then((info) => {
    nav.next = info; onResolve?.(1, info);
    if (document.body.contains(nextBtn)) paint(nextBtn, info, t("nextEpisode"));
    if (info) prefetchCandidates(info.item, info.episode);
  }).catch(() => {});
  if (prevBtn) prevBtn.onclick = () => { if (nav.prev) onGo(nav.prev); };
  if (nextBtn) nextBtn.onclick = () => { if (nav.next) onGo(nav.next); };
  return nav;
}
// Jump to a saved scene moment, offline copy first when downloaded.
function playBookmark(b) {
  if (!b?.item?.id) return;
  if (!allowedContent(b.item)) { blockedContentToast(); return; }
  const ep = b.episode ? { season: b.episode.season, episode: b.episode.episode,
    name: b.episode.name, label: b.episode.label } : null;
  const dl = dlFor(b.item.id, ep?.season, ep?.episode);
  if (dl?.status === "completed") return playDownload(dl, { startAt: b.time });
  autoPlay(b.item, ep, { startAt: b.time });
}
let pendingBookmark = null;
// Smart Downloads + delete-watched, fired by the Mivo player's
// `ended` event (embed players cannot report completion).
async function onPlaybackEnded(item, opts = {}) {
  if (!allowedContent(item)) return;
  const ep = opts.episode || null;
  touchWatch(item, ep, 0, 0, true);
  if (ep) setEpWatched(item, ep, true, true);
  if (settings.deleteWatched && invoke) {
    const rec = downloadsList.find((d) => d.id === opts.downloadId)
      || dlFor(item.id, ep?.season, ep?.episode);
    if (rec && rec.status === "completed") {
      try {
        await invoke("download_delete", { id: rec.id });
        downloadsList = downloadsList.filter((d) => d.id !== rec.id);
        renderSide(); paintDownloads(true);
        toast(t("dlWatchedDeleted"), "trash");
      } catch { /* keep the download */ }
    }
  }
  if (!settings.smartDownloads || !ep || !invoke) return;
  let full = item;
  if (!full.episodes?.length && currentItem?.id === item.id) full = currentItem;
  if (!full.episodes?.length) {
    try {
      const det = await catalogDetails( { id: item.id, mediaType: item.media_type || "series" });
      full = { ...item, ...det };
    } catch { return; }
  }
  if (!allowedContent(full)) return;
  const eps = [...(full.episodes || [])].sort((a, b) => a.season - b.season || a.episode - b.episode);
  const idx = eps.findIndex((e) => e.season === ep.season && e.episode === ep.episode);
  const next = idx >= 0 ? eps[idx + 1] : null;
  if (next) startDownload(full, { ...next, label: `S${next.season} E${next.episode}` }, { smart: true });
}

// CloudStream compatibility audit over every visible repository
// plugin (ORCH.classifyExtension): native adapter, PC engine on a
// recovered site, guessed domain, or honestly unsupported — the
// .cs3 code itself never runs on desktop in any class.
function compatAudit() {
  if (!ORCH?.classifyExtension)
    return { total: 0, reachable: 0, line: "extension-compat unavailable",
      counts: { "guessed-domain": 0, unsupported: 0, "marked-down": 0 } };
  const nativeVerified = new Set(NATIVE_PROVIDERS.filter((x) => x.verified)
    .map((x) => x.internalName));
  const nativeEngine = new Set(NATIVE_PROVIDERS.map((x) => x.internalName));
  const classified = [];
  for (const repo of enabledRepos())
    for (const pl of repo.plugins || []) {
      if (!allowedPlugin(pl)) continue;
      const dom = domainForPlugin(pl);
      classified.push(ORCH.classifyExtension(pl,
        { nativeVerified, nativeEngine, domain: dom.domain, guessed: dom.guessed }));
    }
  return ORCH.extensionCompatibilitySummary(classified);
}
function vExtensions() {
  const srcs = sourcesList().filter(allowedPlugin);
  const repos = visibleRepos();
  const exts = extState();
  const nativeNames = new Set(NATIVE_PROVIDERS.filter((x) => x.verified).map((x) => x.internalName));
  const engineNames = new Set(NATIVE_PROVIDERS.map((x) => x.internalName));
  const repoSection = (repo) => {
    const q = (window.__extQ || "").toLowerCase();
    const plugins = (repo.plugins || []).filter((pl) =>
      !q || `${pl.name || ""} ${pl.internalName || ""}`.toLowerCase().includes(q));
    const showAll = q || (window.__extShowAll || new Set()).has(repo.url);
    const health = ORCH?.repositoryHealth ? ORCH.repositoryHealth(repo) : "ok";
    const healthLabel = health === "ok" ? t("repoOk")
      : health === "stale" ? t("repoStale")
      : health === "error" ? t("repoError")
      : health === "disabled" ? t("repoDisabled") : t("repoEmpty");
    const shown = showAll ? plugins : plugins.slice(0, 30);
    return `<div class="rh" style="margin-top:28px"><h2>${esc(repo.name)}</h2>
      <span class="src-note">${t("extensionsCount")((repo.plugins || []).length)}</span>
      <span class="pill ${health === "ok" ? "ok" : ""}"><i></i>${healthLabel}</span>
      <span class="src-note">${repo.updatedAt ? t("repoUpdated")(new Date(repo.updatedAt).toLocaleDateString()) : t("repoNeverUpdated")}</span>
      <span style="flex:1"></span>
      <button class="btn s sm" data-a="repo-toggle" data-id="${esc(repo.url)}">${repo.enabled === false ? t("enable") : t("disable")}</button>
      <button class="btn d sm" data-a="repo-remove" data-id="${esc(repo.url)}">${ic("trash")}${t("removeRepo")}</button></div>
      ${repo.description ? `<p class="src-note">${esc(repo.description)}</p>` : ""}
      <div class="egrid">${shown.map((pl) => {
        const mega = pl.internalName === "MegaProvider";
        const dom = domainForPlugin(pl);
        const compat = ORCH?.classifyExtension ? ORCH.classifyExtension(pl,
          { nativeVerified: nativeNames, nativeEngine: engineNames,
            domain: dom.domain, guessed: dom.guessed })
          : { compatClass: "unsupported", playablePath: false };
        const ready = mega || compat.compatClass === "native-verified";
        const on = exts[pl.internalName] !== false;
        const badge = compat.compatClass === "marked-down" ? t("sourceDown")
          : mega && megaState() ? t("megaActive") : ready ? t("ready")
          : compat.compatClass === "guessed-domain" ? t("sourceGuessed")
          : compat.playablePath ? t("pcEngine") : t("notDesktop");
        return `<div class="ex"><div class="hd">
          ${pl.iconUrl ? `<img class="eic" src="${esc(pl.iconUrl)}" alt="" loading="lazy" style="object-fit:cover">`
            : `<div class="eic" style="background:linear-gradient(135deg,#28282D,#202024)">${ic("puzzle")}</div>`}
          <div style="flex:1;min-width:0"><b>${esc(pl.name || pl.internalName || "")}</b>
          <small dir="ltr" style="display:block">${esc(pl.internalName || "")}${pl.version ? " · v" + esc(pl.version) : ""}${pl.language ? " · " + esc(pl.language) : ""}</small></div>
          <span class="pill ${ready || compat.compatClass === "pc-engine" ? "ok" : ""}"><i></i>${badge}</span></div>
          ${pl.description ? `<p>${esc(String(pl.description).slice(0, 160))}</p>` : ""}
          ${mega ? `<p class="src-note">${t("megaNote")}</p>
          <p class="src-note" id="mega-progress">${megaRunning ? t("megaImporting")("…", "…") : ""}</p>` : ""}
          <div class="ft">${mega ? `<button class="btn p sm" data-a="mega-run" ${megaRunning ? "disabled" : ""}>${ic("plus")}${t("megaAddAll")}</button>` : ""}
          <button class="btn s sm" data-a="ext-toggle" data-id="${esc(pl.internalName || "")}">${on ? t("disable") : t("enable")}</button></div></div>`;
      }).join("")}</div>
      ${!q && plugins.length > 30 ? `<button class="btn s sm" style="margin-top:12px" data-a="repo-show-all" data-id="${esc(repo.url)}">${showAll ? t("showLess") : t("showAllExt")(plugins.length)}</button>` : ""}`;
  };
  const totalPlugins = repos.filter((r) => r.enabled !== false)
    .reduce((n, r) => n + (r.plugins || []).length, 0);
  const enabledPlugins = repos.filter((r) => r.enabled !== false).reduce((n, r) => n +
    (r.plugins || []).filter((pl) => exts[pl.internalName] !== false).length, 0);
  // Duplicate internal names for one site (EgyBest x2, TopCinema x3…)
  // are one card for the user; its toggle flips every alias together.
  const nativeGroups = [];
  for (const x of NATIVE_PROVIDERS.filter(allowedPlugin)) {
    const g = nativeGroups.find((y) => y.name === x.name && y.language === x.language);
    if (g) { g.names.push(x.internalName); g.verified = g.verified || x.verified; }
    else nativeGroups.push({ ...x, names: [x.internalName] });
  }
  return `<div class="vin"><div class="ph"><div><h1>${t("extensions")}</h1><p>${t("extSub")}</p>
    <p class="src-note">${t("extSummary")(totalPlugins, repos.length, enabledPlugins)}</p>
    <p class="src-note">${(() => { const a = compatAudit();
      return t("compatSummary")(a.reachable, a.counts["guessed-domain"],
        a.counts.unsupported, a.counts["marked-down"]); })()}</p></div>
    <button class="btn s sm" data-a="repos-refresh" ${reposRefreshing ? "disabled" : ""}>${ic("refresh")}${t("refreshRepos")}</button></div>
    <div class="pnl"><h3 style="margin:0 0 6px">${t("starterPack")}</h3>
      <p class="src-note" style="margin:0">${t("starterPackBody")}</p></div>
    <div class="rh" style="margin-top:28px"><h2>${t("builtIn")}</h2><span style="flex:1"></span>
      <input class="set-input ext-q" type="search" placeholder="${esc(t("searchExt"))}" value="${esc(window.__extQ || "")}" style="max-width:260px"></div>
    <p class="src-note" style="margin:0 0 14px">${t("serversBody")}</p>
    <div class="egrid">${[...EMBED_SERVERS].sort((a, b) => (a.priority || 9) - (b.priority || 9)).map((x) => `
      <div class="ex"><div class="hd"><div class="eic" style="background:linear-gradient(135deg,#B92D40,#761D2C)">${ic("play")}</div>
        <div style="flex:1;min-width:0"><b>${t("server")(x.n)}</b><small style="display:block">${t("movies")} · ${t("tv")} · ${t("anime")} · ${t("priorityFirst")} ${x.priority}</small></div>
        <span class="pill ${x.priority <= 2 ? "ok" : ""}"><i></i>${x.priority <= 2 ? t("ready") : t("pcEngine")}</span></div>
        <p>${t("serverDesc")}</p>
        <div class="ft"><button class="btn s sm" data-a="provider-toggle" data-id="${esc(x.id)}">${providerEnabled(x.id) ? t("disable") : t("enable")}</button></div></div>`).join("")}
    ${[...nativeGroups].sort((a, b) =>
      Math.min(a.priority || 99, a.animePriority || 99)
      - Math.min(b.priority || 99, b.animePriority || 99)).map((x) => `
      <div class="ex"><div class="hd"><div class="eic" style="background:linear-gradient(135deg,#B92D40,#761D2C)">${ic("film")}</div>
        <div style="flex:1;min-width:0"><b>${esc(x.name)}</b><small dir="ltr" style="display:block">${esc(x.names.join(" · "))} · ${esc(x.language)} · ${t("priorityFirst")} ${Math.min(x.priority || 99, x.animePriority || 99)}</small></div>
        <span class="pill ${x.verified ? "ok" : ""}"><i></i>${x.verified ? t("ready") : t("pcEngine")}</span></div>
        <p>${esc(x.description)}</p>
        <div class="ft"><button class="btn s sm" data-a="provider-toggle" data-id="${esc(x.names.join(","))}">${x.names.some((n) => providerEnabled(n)) ? t("disable") : t("enable")}</button></div></div>`).join("")}</div>
    <div class="pnl" style="margin-top:28px"><h3 style="margin:0 0 6px">${t("addRepo")}</h3>
      <p class="src-note" style="margin:0 0 14px">${t("repoBody")}</p>
      <div class="addsrc"><input class="set-input" id="repo-url" type="url" dir="ltr" placeholder="${esc(t("repoUrlPh"))}">
      <button class="btn p" data-a="repo-add">${ic("plus")}${t("addRepo")}</button></div></div>
    ${repos.map(repoSection).join("")}
    <div class="pnl" style="margin-top:28px"><h3 style="margin:0 0 6px">${t("addSource")}</h3>
      <p class="src-note" style="margin:0 0 14px">${t("extAddBody")}</p>
      <div class="addsrc"><input class="set-input" id="src-url" type="url" dir="ltr" placeholder="${esc(t("sourceUrlPh"))}" aria-label="${t("sourceUrl")}">
      <button class="btn p" data-a="source-add">${ic("plus")}${t("addSource")}</button></div></div>
    <div class="rh" style="margin-top:28px"><h2>${t("installedSources")}</h2></div>
    ${srcs.length ? `<div class="egrid">${srcs.map((x) => `
      <div class="ex"><div class="hd"><div class="eic" style="background:linear-gradient(135deg,#B92D40,#761D2C)">${ic("puzzle")}</div>
        <div style="flex:1;min-width:0"><b>${esc(x.name)}</b><small dir="ltr" style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(x.baseUrl)}</small></div>
        <span class="pill ${x.enabled ? "ok" : ""}"><i></i>${x.enabled ? t("enabled") : t("disabled")}</span></div>
        ${x.description ? `<p>${esc(x.description)}</p>` : ""}
        <div class="ft"><button class="btn s sm" data-a="source-toggle" data-id="${esc(x.id)}">${x.enabled ? t("disable") : t("enable")}</button>
        <button class="btn d sm" data-a="source-remove" data-id="${esc(x.id)}">${ic("trash")}${t("remove")}</button></div></div>`).join("")}</div>`
    : `<div class="pnl">${Empty("puzzle", t("noExt"), t("noExtBody"))}</div>`}
    <div class="egrid" style="margin-top:14px"><div class="ex"><div class="hd"><div class="eic" style="background:linear-gradient(135deg,#28282D,#202024)">${ic("film")}</div>
      <div style="flex:1"><b>${t("catalog")}</b><small>${t("movies")} · ${t("tv")} · ${t("anime")}</small></div>
      <span class="pill ok"><i></i>${t("connected")}</span></div></div></div></div>`;
}

// ---------- 8D audio ----------
// WebAudio graph on the direct player's <video>: MediaElementSource
// (created once per element) -> EQ -> StereoPanner swept by a ~0.08 Hz
// LFO + generated-impulse convolver reverb, crossfaded against a dry
// bypass so toggling off is seamless. Only CORS-clean streams are
// eligible (Mivo proxy / local downloads send ACAO:*): routing a
// tainted cross-origin element through WebAudio would silence it, so
// ineligible streams and embed servers keep their own audio and say so.
let audio8dCtx = null, audio8dVideo = null, audio8dEligible = false, audio8dCorsClean = false;
const audio8dGraphs = new WeakMap();
const audio8dUrlEligible = (url) => /mivo-stream\.localhost/.test(url || "")
  || /^(blob:|data:)/.test(url || "");
function audio8dImpulse(ctx) {
  const rate = ctx.sampleRate, len = Math.floor(rate * 1.2);
  const buf = ctx.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++)
      d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
  }
  return buf;
}
function audio8dGraph(video) {
  let g = audio8dGraphs.get(video);
  if (g) return g;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  audio8dCtx = audio8dCtx || new AC();
  const ctx = audio8dCtx;
  const source = ctx.createMediaElementSource(video); // once per element
  const input = ctx.createGain();
  const bypass = ctx.createGain();
  const eqLow = ctx.createBiquadFilter();
  eqLow.type = "lowshelf"; eqLow.frequency.value = 200; eqLow.gain.value = 2;
  const eqMid = ctx.createBiquadFilter();
  eqMid.type = "peaking"; eqMid.frequency.value = 3000; eqMid.Q.value = 0.8; eqMid.gain.value = 1.5;
  const eqHigh = ctx.createBiquadFilter();
  eqHigh.type = "highshelf"; eqHigh.frequency.value = 8000; eqHigh.gain.value = 1.5;
  const panner = ctx.createStereoPanner();
  const wet = ctx.createGain();
  const convolver = ctx.createConvolver();
  convolver.buffer = audio8dImpulse(ctx);
  const reverb = ctx.createGain();
  const lfo = ctx.createOscillator();
  // v1.8.100 tuning (his "fix the 8D mode"): 0.08 Hz was one
  // rotation per 12.5s — inaudible as movement. Rate now maps
  // from intensity in applyAudio8dToPlayer (~0.25 Hz at 70%).
  lfo.frequency.value = 0.25;
  const lfoDepth = ctx.createGain();
  lfoDepth.gain.value = 0;
  // Limiter on the wet path only: EQ boost + reverb + full wet
  // gain clipped on loud scenes; dry bypass stays bit-clean.
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -12; limiter.knee.value = 18;
  limiter.ratio.value = 8; limiter.attack.value = 0.004;
  limiter.release.value = 0.18;
  source.connect(input);
  input.connect(bypass); bypass.connect(ctx.destination);
  input.connect(eqLow); eqLow.connect(eqMid); eqMid.connect(eqHigh);
  eqHigh.connect(panner); panner.connect(wet);
  wet.connect(limiter); limiter.connect(ctx.destination);
  eqHigh.connect(convolver); convolver.connect(reverb); reverb.connect(panner);
  lfo.connect(lfoDepth); lfoDepth.connect(panner.pan);
  lfo.start();
  g = { ctx, source, input, bypass, wet, reverb, lfo, lfoDepth,
    panner, limiter, convolver, eqLow, eqMid, eqHigh };
  audio8dGraphs.set(video, g);
  return g;
}
function applyAudio8dToPlayer() {
  const video = audio8dVideo;
  if (!video || !document.body.contains(video)) return;
  if (!audio8dCorsClean) return; // never silence a tainted stream
  if (!settings.audio8d && !audio8dGraphs.has(video)) return;
  const g = audio8dGraph(video);
  if (!g) return;
  if (g.ctx.state === "suspended") g.ctx.resume().catch(() => {});
  const on = !!settings.audio8d;
  const k = Math.min(1, Math.max(0, (settings.audio8dIntensity ?? 70) / 100));
  const now = g.ctx.currentTime;
  const ramp = (param, v) => {
    param.cancelScheduledValues(now);
    param.setTargetAtTime(v, now, 0.12);
  };
  ramp(g.bypass.gain, on ? 0 : 1);
  // Wet makeup trimmed under unity (limiter catches peaks):
  // rotation must be audible without loudness jumping.
  ramp(g.wet.gain, on ? 0.72 + 0.18 * k : 0);
  ramp(g.reverb.gain, on ? 0.22 * k : 0);
  ramp(g.lfoDepth.gain, on ? 0.35 + 0.6 * k : 0);
  ramp(g.lfo.frequency, on ? 0.12 + 0.18 * k : 0.12);
  if (!on) ramp(g.panner.pan, 0);
  logEvent(`8D audio ${on ? "on" : "off"} (intensity ${settings.audio8dIntensity})`);
}
function releaseAudio8d(video) {
  const g = audio8dGraphs.get(video);
  if (g) {
    try { g.lfo.stop(); } catch { /* already stopped */ }
    // Disconnect every node, not just the source: a graph left
    // wired to destination keeps the convolver/LFO rendering
    // on a dead element across source switches.
    for (const n of [g.source, g.input, g.bypass, g.eqLow, g.eqMid,
      g.eqHigh, g.convolver, g.reverb, g.panner, g.wet, g.limiter,
      g.lfo, g.lfoDepth]) {
      try { n?.disconnect(); } catch { /* gone */ }
    }
    audio8dGraphs.delete(video);
  }
  if (audio8dVideo === video) { audio8dVideo = null; audio8dEligible = false; audio8dCorsClean = false; }
}

// ---------- app updates (GitHub) ----------
let updateState = { status: "idle", info: null, at: 0 };
// v1.8.2 (his "خلي التحديث يبقي من جوا الاب"): the updater existed
// but was easy to miss -- one silent check at launch, no recheck
// while CI was still building the artifact, no visible badge, and
// install meant a second confirm plus the NSIS wizard outside the
// app. Now: pending update shows on the avatar + profile menu,
// a still-building artifact rechecks every 3 minutes, a long-open
// app rechecks every 6 hours, and one click downloads, installs
// silently and restarts (Rust install_update).
const versionNewerThan = (a, b) => {
  const pa = String(a || "0").split(".").map(Number);
  const pb = String(b || "0").split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
};
function updatePending() {
  const info = updateState.info;
  return !!(info?.update_available && info.download_url
    && versionNewerThan(info.latest_version, info.current_version)
    && localStorage.getItem("mivo-update-skip") !== info.latest_version);
}
// A cached update check from a previous app version must not keep
// badging after the update landed: if the running version moved,
// the cached info is stale and dropped.
async function validateUpdateCache() {
  if (!invoke || !updateState.info) return;
  try {
    const a = await invoke("app_info");
    if (a?.version && updateState.info.current_version !== a.version) {
      updateState = { status: "idle", info: null, at: 0 };
      try { localStorage.removeItem("mivo-update-check"); } catch { /* quota */ }
      syncUpdateBadge();
    }
  } catch { /* badge stays until the next real check */ }
}
function syncUpdateBadge() {
  const on = updatePending();
  $$(".prof-upd").forEach((b) => { b.hidden = !on; });
}
let updateRecheckTimer = null, updateRechecks = 0;
function scheduleUpdateRecheck(delayMs) {
  if (settings.autoCheckUpdates === false || !invoke) return;
  clearTimeout(updateRecheckTimer);
  updateRecheckTimer = setTimeout(
    () => checkForUpdates(true).catch(() => {}), delayMs);
}
try { const u = JSON.parse(localStorage.getItem("mivo-update-check") || "null");
  if (u && u.info) updateState = { status: "done", info: u.info, at: u.at || 0 }; } catch { /* ignore */ }
let updateCheckFlight = null;
function checkForUpdates(silent = false) {
  if (updateCheckFlight) return updateCheckFlight;
  updateCheckFlight = checkForUpdatesInner(silent)
    .finally(() => { updateCheckFlight = null; });
  return updateCheckFlight;
}
async function checkForUpdatesInner(silent = false) {
  if (!invoke) { toast(t("needApp"), "alert"); return; }
  updateState = { ...updateState, status: "checking" };
  // v1.8.117 stability: a silent update check must never repaint
  // the page he is reading/clicking (self-refresh + flicker).
  if (!silent && view === "settings") render();
  try {
    const info = await invoke("check_update");
    updateState = { status: "done", info, at: Date.now() };
    try { localStorage.setItem("mivo-update-check",
      JSON.stringify({ info, at: updateState.at })); } catch { /* quota */ }
    syncUpdateBadge();
    if (info.update_available && !info.download_url && updateRechecks < 20) {
      // Version is on main but CI has not published the verified
      // artifact yet: keep checking quietly instead of making him
      // go to GitHub himself.
      updateRechecks++;
      scheduleUpdateRecheck(3 * 60 * 1000);
    } else if (info.update_available) {
      updateRechecks = 0;
      scheduleUpdateRecheck(6 * 60 * 60 * 1000);
    } else scheduleUpdateRecheck(6 * 60 * 60 * 1000);
    if (updatePending() && silent) promptUpdate(info);
    else if (updatePending() && !silent) promptUpdate(info);
    else if (!silent)
      toast(info.update_available ? t("updateAvailable")(info.latest_version)
        : t("upToDate")(info.current_version), info.update_available ? "bell" : "check");
  } catch (e) {
    updateState = { ...updateState, status: "error" };
    if (!silent) toast(t("updateFail"), "alert");
    logEvent(`update check failed: ${e}`);
  }
  syncUpdateBadge();
  if (view === "settings" || view === "profile") render();
}

let updateInstallerPath = "";
let updatePromptTimer = null;
function promptUpdate(info) {
  // Never hijack an open modal (welcome included) or the player:
  // queue the prompt until the surface is free.
  if ($("#modal") || $("#trl")
      || $("#player")?.classList.contains("show")) {
    clearTimeout(updatePromptTimer);
    updatePromptTimer = setTimeout(() => {
      if (updatePending()) promptUpdate(updateState.info);
    }, 5000);
    return;
  }
  modal(`<h3>${esc(t("updates"))}</h3><p>${esc(t("updatePrompt")(info.latest_version))}</p>
    <div class="ma"><button class="btn s" data-a="update-skip">${esc(t("updateSkip"))}</button>
    <button class="btn s" data-a="close">${esc(t("updateLater"))}</button>
    <button class="btn p" data-a="update-now">${esc(t("updateNow"))}</button></div>`);
}
let updateDownloadBusy = false;
async function downloadAndInstallUpdate() {
  if (updateDownloadBusy) return;
  const info = updateState.info;
  if (!info?.download_url || !invoke) return;
  updateDownloadBusy = true;
  const mb = (b) => (b / 1048576).toFixed(1);
  modal(`<h3>${esc(t("updates"))}</h3><p id="upd-msg">${esc(t("updateDownloading")(info.latest_version))}</p>
    <div style="height:8px;border-radius:99px;background:var(--graphite,#202024);overflow:hidden;margin:14px 0 8px">
      <div id="upd-bar" style="height:100%;width:0%;background:#F04452;transition:width .2s"></div></div>
    <p id="upd-pct" style="opacity:.75;font-size:13px">0%</p>`);
  let unlisten = null;
  try {
    unlisten = await window.__TAURI__?.event?.listen("update-progress", (e) => {
      const d = e.payload || {}, bar = $("#upd-bar"), pct = $("#upd-pct"), msg = $("#upd-msg");
      if (!bar) return;
      if (d.stage === "extract") { bar.style.width = "100%"; if (msg) msg.textContent = t("updateExtracting"); }
      else { bar.style.width = (d.pct || 0) + "%";
        if (pct) pct.textContent = `${d.pct || 0}% · ${mb(d.downloaded || 0)}${d.total ? " / " + mb(d.total) : ""} MB`; }
    });
    updateInstallerPath = await invoke("download_update", { url: info.download_url,
      expectedSha256: info.sha256 || null, expectedVersion: info.latest_version });
    // The build artifact can lag the version on main while CI runs;
    // never install an installer that is not actually newer.
    const got = (updateInstallerPath.match(/Mivo[_\- ]v?([0-9]+(?:\.[0-9]+)+)/i) || [])[1];
    const parts = (v) => String(v || "0").split(".").map(Number);
    const newer = got && parts(got).some((n, i) => n > (parts(info.current_version)[i] || 0)
      && parts(got).slice(0, i).every((m, j) => m === (parts(info.current_version)[j] || 0)));
    if (got && !newer) { closeModal(); toast(t("updateDownloadFail"), "alert"); return; }
    // One click total: he already said Download & install, so do
    // not ask again -- install silently and restart (Rust side).
    modal(`<h3>${esc(t("updates"))}</h3><p>${esc(t("updateInstalling")(info.latest_version))}</p>`);
    await invoke("install_update", { path: updateInstallerPath });
  } catch (e) {
    closeModal();
    const msg = String(e || "");
    toast(t(msg.startsWith("security:") ? "updateSecurityFail"
      : msg.startsWith("integrity:") ? "updateIntegrityFail"
      : "updateDownloadFail"), "alert");
    logEvent("update download failed: " + e);
  } finally {
    updateDownloadBusy = false;
    try { unlisten?.(); } catch { /* gone */ }
  }
}
function updateRow() {
  const u = updateState, info = u.info;
  const checking = u.status === "checking";
  let desc = t("updatesBody");
  if (checking) desc = t("checkingUpdates");
  else if (u.status === "error") desc = t("updateFail");
  else if (info) desc = `${info.update_available && !info.download_url
      ? t("updatePreparing")(info.latest_version)
      : info.update_available
      ? t("updateAvailable")(info.latest_version)
      : t("upToDate")(info.current_version)} · ${t("currentVersion")(info.current_version)}`
    + (u.at ? ` · ${t("lastChecked")(new Date(u.at).toLocaleString(uiLocale()))}` : "");
  const btns = `<button class="btn s sm" data-a="check-updates" ${checking ? "disabled" : ""}>${esc(checking ? t("checkingUpdates") : t("checkUpdates"))}</button>`
    + (info?.update_available && info.download_url
      ? `<button class="btn p sm" data-a="update-now">${esc(t("updateNow"))}</button>` : "");
  return sRow(t("updates"), desc, btns, "update github version download تحديث")
    + sRow(t("autoUpdates"), t("autoUpdatesBody"), sToggle("autoCheckUpdates", t("autoUpdates")));
}

// ---------- Settings Center ----------
// 12 sections, searchable, reusable controls. Safe settings apply
// immediately; text/folder fields save or discard explicitly;
// destructive actions confirm (unless the user turned that off).
// Every control writes through saveSettings() -> localStorage mirror +
// Rust settings.json, and every key is wired to real behaviour.
let setQ = "";
const SET_SECTIONS = [
  ["general", "settings", "secGeneral", "genSub2"],
  ["appearance", "spark", "secAppearance", "appSub"],
  ["playback", "play", "secPlayback", "playSub"],
  ["player", "tv", "secPlayer", "playerSub"],
  ["downloads", "download", "secDownloads", "dlSub"],
  ["keyboard", "keys", "secKeyboard", "kbSub"],
  ["library", "library", "secLibrary", "libDataSub"],
  ["network", "globe", "secNetwork", "netSub"],
  ["notifications", "bell", "secNotifications", "notifSub"],
  ["privacy", "shield", "secPrivacy", "privSub"],
  ["advanced", "layers", "secAdvanced", "advSub"],
  ["about", "info", "secAbout", "aboutSub"],
];
const SECTION_KEYS = {
  general: ["lang", "startup", "collapsed", "spoilers"],
  appearance: ["theme", "themeCustom", "themeRadius", "themeFont",
    "themeScale", "themeAnim", "themeBg", "themeContrast",
    "accent", "accentCustom", "density", "reducedMotion", "spotlightRotate", "uiSounds", "gpuAccel"],
  playback: ["episodeOpenMode",
    "quality", "dubLang", "subLang", "autoplayNext", "skipIntro",
    "playbackRate", "audio8d", "audio8dIntensity", "showServerDubs", "defaultVolume", "rememberVolume"],
  player: ["fullscreenOnPlay", "seekStep", "volumeStep", "controlsHideSec",
    "doubleClickSeek", "subStyle"],
  downloads: ["smartDownloads", "deleteWatched", "downloadQuality"],
  keyboard: ["seekStep", "volumeStep", "gamepad"],
  library: ["historyEnabled", "resumeEnabled", "historyLimit"],
  network: ["sourceTimeoutSec", "prefetchSources", "streamUrl", "osApiKey",
    "wyzieKey", "providerOrder"],
  notifications: ["notifyDownloadComplete", "notifyDownloadFailed",
    "notifyNewEpisodes", "toastSec"],
  privacy: ["contentFilter", "confirmDestructive",
    "googleClientId", "googleClientSecret"],
  advanced: ["candidateCache", "rememberSource"],
  about: [],
};
const setMatch = (text) => !setQ.trim()
  || text.toLowerCase().includes(setQ.trim().toLowerCase());
// Reusable row: label + description + control, filtered by search.
const sRow = (label, desc, control, extra = "") => {
  if (!setMatch(`${label} ${desc} ${extra}`)) return "";
  return `<div class="sr"><div><b>${label}</b>${desc ? `<small>${desc}</small>` : ""}</div>
    <div class="ctl2">${control}</div></div>`;
};
const sGroup = (rows) => {
  const html = rows.filter(Boolean).join("");
  return html ? `<div class="grp">${html}</div>` : "";
};
const sToggle = (key, label) => `<button class="toggle ${settings[key] ? "on" : ""}"
  role="switch" aria-checked="${!!settings[key]}" aria-label="${esc(label)}"
  title="${esc(t("appliedNow"))}" data-a="set-toggle" data-k="${key}"><i></i></button>`;
const sSelect = (key, options, type = "str") => `<select class="sel" data-a="set-sel"
  data-k="${key}" data-type="${type}" title="${esc(t("appliedNow"))}">${options.map(([v, l]) =>
    `<option value="${esc(v)}" ${String(settings[key]) === String(v) ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
const sSlider = (key, min, max, step, fmt = "raw") => `<span class="slider-ctl">
  <input type="range" min="${min}" max="${max}" step="${step}" value="${settings[key]}"
    data-a="set-range" data-k="${key}" data-fmt="${fmt}" aria-label="${key}">
  <b data-val-for="${key}">${fmtSetVal(settings[key], fmt)}</b></span>`;
const fmtSetVal = (v, fmt) => fmt === "s" ? t("secondsUnit")(v)
  : fmt === "pct" ? `${v}%` : fmt === "x" ? `${v}×`
  : fmt === "lines" ? `${v} ${t("subLines")}` : String(v);
const sSeg = (key, options) => `<span class="seg">${options.map(([v, l]) =>
  `<button class="${settings[key] === v ? "on" : ""}" data-a="set-seg" data-k="${key}"
    data-v="${esc(v)}" aria-pressed="${settings[key] === v}">${esc(l)}</button>`).join("")}</span>`;
const sBtn = (action, label, cls = "btn s sm", icon = "") =>
  `<button class="${cls}" data-a="${action}">${icon ? ic(icon) : ""}${esc(label)}</button>`;
// Text field with explicit save/discard (confirm-needed settings).
const sTextField = (id, value, placeholder, saveAction, extraBtns = "", type = "text", searchText = "") =>
  setMatch(`${id} ${placeholder} ${searchText}`) ? `<div class="sr set-field">
    <input class="set-input" id="${id}" type="${type}" dir="ltr" placeholder="${esc(placeholder)}"
      value="${esc(value)}">
    <div class="ctl2"><button class="btn p sm" data-a="${saveAction}">${t("saveChanges")}</button>
    <button class="btn s sm" data-a="set-discard" title="${esc(t("confirmNeeded"))}">${t("discard")}</button>
    ${extraBtns}</div></div>` : "";

const cacheBytes = () => ["mivo.candidateCache.v7", "mivo.candidateMeta.v1", "mivo.workingSource.v2"]
  .reduce((n, k) => n + (localStorage.getItem(k)?.length || 0) * 2, 0);
function clearSourceCache() {
  // Hunts already running must not repopulate what the user just
  // cleared: their publishes carry the old generation and are
  // dropped at the choke-point.
  candidateCacheGen++;
  localStorage.removeItem("mivo.candidateCache.v7");
  localStorage.removeItem("mivo.candidateMeta.v1");
  localStorage.removeItem("mivo.workingSource.v2");
  localStorage.removeItem("mivo.serverStats");
  localStorage.removeItem("mivo.serverMemory.v2");
  serverMemoryCache = null;
  candidateCache.clear();
}
function clearHistoryData() {
  // Tombstone first so Drive sync cannot resurrect what was just
  // cleared (history/bookmarks identities + a cleared-at marker
  // for progress/watchlog/episode-watched).
  tombstoneSyncIds(["history", "bookmarks"], "history:cleared");
  for (const k of ["mivo-history", "mivo-progress", "mivo-watchlog",
    "mivo-bookmarks", "mivo-ep-watched", "mivo-skip-intro",
    "mivo-aniskip"]) localStorage.removeItem(k);
  progressCache = null;
  watchedCache.refs = null;
}
const downloadJson = (name, obj) => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)],
    { type: "application/json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
};
// v1.8.1 deletion tombstones (see ORCH.mergeTombstones): field ->
// [localStorage key, identity extractor]. One definition drives
// snapshot ids, local removal and incoming filtering so the three
// can never disagree about an item's identity.
const syncFieldDefs = () => [
  ["list", "mivo-list", (i) => i?.id && normHistId(i.id)],
  ["favs", "mivo-favs", (i) => i?.id && normHistId(i.id)],
  ["watched", "mivo-watched", (e) => e?.item?.id && normHistId(e.item.id)],
  ["notInterested", "mivo-not-interested", (e) => e?.item?.id && normHistId(e.item.id)],
  ["characters", "mivo-fav-characters", (c) => c?.key],
  ["favoriteEpisodes", "mivo-fav-episodes", (e) => e?.key],
  ["history", "mivo-history", (h) => h?.item?.id && histKey(h)],
  ["bookmarks", "mivo-bookmarks", (b) => b?.id],
];
const tombstoneStore = () => store("mivo-tombstones", {});
const saveTombstones = (t) => safeSet("mivo-tombstones", t);
// Record deletions for the given sync fields (or all) plus the
// library cleared-at marker importLibraryData honours for the
// non-tombstoned stores (progress/watchlog/status).
function tombstoneSyncIds(fields = null, marker = "library:cleared") {
  const now = Date.now();
  const tomb = { ...tombstoneStore(), [marker]: now };
  for (const id of syncSnapshotIds())
    if (!fields || fields.includes(id.split(":")[0])) tomb[id] = now;
  saveTombstones(tomb);
  return now;
}
const syncSnapshotIds = () => syncFieldDefs().flatMap(([field, key, keyOf]) =>
  (store(key, []) || []).map((i) => keyOf(i)).filter(Boolean)
    .map((id) => `${field}:${id}`));
const libraryData = () => ({
  app: "mivo", kind: "library", version: 2, exportedAt: new Date().toISOString(),
  list: myList(), favs: favs(), watched: watchedStored(),
  notInterested: notIntList(), characters: favChars(),
  favoriteEpisodes: favEpisodes(), history: historyList(),
  bookmarks: bookmarksList(), progress: progressStore(), watchlog: watchLog(), epWatched: epWatchedStore(),
  animeLibrary: animeLibStore(), workStatus: workStatusStore(),
  tombstones: tombstoneStore(),
});
const exportLibraryData = () => downloadJson("mivo-library.json", libraryData());
function importLibraryData(j) {
  if (!j || j.app !== "mivo" || j.kind !== "library") throw new Error("invalid");
  let n = 0;
  // Deletions first: merge tombstones, drop tombstoned items from
  // local stores and from the incoming payload, then union-merge
  // what remains. A deleted item can no longer resurrect.
  if (ORCH?.mergeTombstones) {
    const tomb = ORCH.mergeTombstones(tombstoneStore(), j.tombstones);
    saveTombstones(tomb);
    for (const [field, key, keyOf] of syncFieldDefs()) {
      const cur = store(key, []);
      const kept = ORCH.filterTombstoned(cur, field, tomb, keyOf);
      if (kept.length !== cur.length) safeSet(key, kept);
      if (Array.isArray(j[field]))
        j[field] = ORCH.filterTombstoned(j[field], field, tomb, keyOf);
    }
    watchedCache.refs = null;
    // A library clear on any device drops pre-clear progress,
    // watchlog, episode-watched and status entries instead of
    // union-merging them back to life.
    const clearedAt = Math.max(Number(tomb["library:cleared"]) || 0,
      Number(tomb["history:cleared"]) || 0);
    const libraryClearedAt = Number(tomb["library:cleared"]) || 0;
    if (clearedAt) {
      const freshObj = (obj) => Object.fromEntries(
        Object.entries(obj && typeof obj === "object" ? obj : {})
          .filter(([, e]) => (Number(e?.at) || 0) > clearedAt));
      const freshLog = (list) => (Array.isArray(list) ? list : [])
        .filter((e) => (Number(e?.last || e?.at) || 0) > clearedAt);
      writeProgress(freshObj(progressStore()));
      writeEpWatched(freshObj(epWatchedStore()));
      safeSet("mivo-watchlog", freshLog(watchLog()));
      if (libraryClearedAt) {
        const freshStatus = (obj) => Object.fromEntries(
          Object.entries(obj && typeof obj === "object" ? obj : {})
            .filter(([, e]) => (Number(e?.at) || 0) > libraryClearedAt));
        safeSet("mivo-anime-library", freshStatus(animeLibStore()));
        safeSet("mivo-work-status", freshStatus(workStatusStore()));
        if (j.animeLibrary) j.animeLibrary = freshStatus(j.animeLibrary);
        if (j.workStatus) j.workStatus = freshStatus(j.workStatus);
      }
      if (j.progress) j.progress = freshObj(j.progress);
      if (j.epWatched) j.epWatched = freshObj(j.epWatched);
      if (j.watchlog) j.watchlog = freshLog(j.watchlog);
    }
  }
  const mergeBy = (key, incoming, keyOf) => {
    const m = window.MivoLibrarySync.mergeNew(store(key, []), incoming, keyOf);
    if (!m.applied) return;
    safeSet(key, m.list);
    n += m.added;
  };
  mergeBy("mivo-list", j.list, (i) => i?.id && i.title && i.id);
  mergeBy("mivo-favs", j.favs, (i) => i?.id && i.title && i.id);
  mergeBy("mivo-watched", j.watched, (e) => e?.item?.id && e.item.title && normHistId(e.item.id));
  mergeBy("mivo-not-interested", j.notInterested, (e) => e?.item?.id && e.item.title && normHistId(e.item.id));
  mergeBy("mivo-fav-characters", j.characters, (c) => c?.key && c.name && c.work?.id && c.work.title && c.key);
  mergeBy("mivo-fav-episodes",
    ORCH?.normalizeFavoriteEpisodes
      ? ORCH.normalizeFavoriteEpisodes(j.favoriteEpisodes) : j.favoriteEpisodes,
    (e) => e?.key && e.item?.id && e.item.title && e.episode && e.key);
  watchedCache.refs = null;
  mergeBy("mivo-history", j.history, (h) => h?.item?.id && h.item.title && histKey(h));
  mergeBy("mivo-bookmarks", j.bookmarks, (b) => b?.id);
  mergeBy("mivo-watchlog", j.watchlog, (e) => e?.k && `${e.k}|${e.at}`);
  if (j.epWatched && typeof j.epWatched === "object") {
    const m = window.MivoLibrarySync.mergeNewest(epWatchedStore(), j.epWatched);
    writeEpWatched(m.store);
    n += m.added;
  }
  for (const [field, key, cur] of [["animeLibrary", "mivo-anime-library", animeLibStore()],
      ["workStatus", "mivo-work-status", workStatusStore()]]) {
    if (ORCH?.mergeStatusStore && j[field]) {
      const m = ORCH.mergeStatusStore(cur, j[field]);
      if (m.changed) { safeSet(key, m.store); n += m.changed; }
    }
  }
  if (j.progress && typeof j.progress === "object") {
    const m = window.MivoLibrarySync.mergeNewest(progressStore(), j.progress);
    writeProgress(m.store);
    n += m.added;
  }
  return n;
}

// ---------- Google Drive sync (v1.8.0) ----------
// Sign-in now saves his playlists/history/progress to a hidden
// appDataFolder file in HIS Google Drive and merges it back on any
// PC he signs into. Merge is union/newest-wins plus deletion
// tombstones (v1.8.1), so removing an item on one PC removes it
// everywhere on the next sync; delete-then-re-add also works.
const syncState = () => store("mivo-google-sync", {});
const saveSyncState = (patch) => {
  try { localStorage.setItem("mivo-google-sync",
    JSON.stringify({ ...syncState(), ...patch })); } catch { /* quota */ }
};
const libraryPayload = () => {
  const d = libraryData(); delete d.exportedAt;
  return JSON.stringify(d);
};
// v1.8.21 account isolation. The active keys stay the same (every
// accessor already reads them), but their contents belong to ONE
// namespace: anonymous, or one Google subject. Switching accounts
// stashes the outgoing library and restores the incoming one (or
// an empty library) instead of leaving account A's lists visible
// to -- and syncable into -- account B. The first Google account
// claims the pre-existing anonymous library once, with a backup.
const LIBRARY_KEYS = ["mivo-list", "mivo-favs", "mivo-watched",
  "mivo-not-interested", "mivo-fav-characters", "mivo-fav-episodes",
  "mivo-history", "mivo-bookmarks", "mivo-progress", "mivo-watchlog",
  "mivo-ep-watched", "mivo-anime-library", "mivo-work-status",
  "mivo-tombstones"];
// mivo-google-sync is deliberately NOT a library key (v1.8.24):
// stashing it per namespace lost the known-missing-Drive-consent
// flag on account activation, so auto sync retried and re-logged
// drive-consent-needed every boot. The sync snapshot itself is
// account-guarded inside googleSync (mismatch resets ids/hash).
const libraryOwner = () => store("mivo-library-owner",
  { active: "anonymous", claimedAnonymousBy: "" });
const saveLibraryOwner = (meta) => {
  try { localStorage.setItem("mivo-library-owner",
    JSON.stringify(meta)); return true; } catch { return false; }
};
const snapshotLibrary = () => Object.fromEntries(LIBRARY_KEYS.map(
  (k) => [k, localStorage.getItem(k)]));
function stashLibrary(ns) {
  try {
    const all = store("mivo-library-namespaces", {});
    all[ns] = snapshotLibrary();
    localStorage.setItem("mivo-library-namespaces",
      JSON.stringify(all));
    return true;
  } catch { return false; }
}
function applyLibrarySnapshot(snap) {
  for (const k of LIBRARY_KEYS) {
    if (snap[k] == null) localStorage.removeItem(k);
    else localStorage.setItem(k, snap[k]);
  }
  progressCache = null;
  watchedCache.refs = null;
}
// All-or-nothing restore: a quota failure halfway through the key
// loop used to leave a half-swapped library (account A's lists
// under account B's owner). Roll back to the pre-swap snapshot.
function restoreLibrary(ns) {
  const snap = store("mivo-library-namespaces", {})[ns] || {};
  const prev = snapshotLibrary();
  try {
    applyLibrarySnapshot(snap);
    return true;
  } catch {
    try { applyLibrarySnapshot(prev); } catch { /* best effort */ }
    return false;
  }
}
function activateLibraryNamespace(target, sameAccount = false) {
  if (!target) return false;
  const meta = libraryOwner();
  const active = meta.active || "anonymous";
  const plan = ORCH?.libraryNamespacePlan
    ? ORCH.libraryNamespacePlan({ active, target,
        claimedAnonymousBy: meta.claimedAnonymousBy || "",
        sameAccount })
    : { action: active === target ? "none" : "swap" };
  if (plan.action === "none") return true;
  if (plan.action === "rename") {
    return saveLibraryOwner({ active: target,
      claimedAnonymousBy: meta.claimedAnonymousBy === active
        ? target : (meta.claimedAnonymousBy || "") });
  }
  if (plan.action === "claim") {
    try {
      if (!localStorage.getItem("mivo-library-anonymous-backup"))
        localStorage.setItem("mivo-library-anonymous-backup",
          JSON.stringify(snapshotLibrary()));
    } catch { return false; } // no backup, no claim: data first
    return saveLibraryOwner({ active: target,
      claimedAnonymousBy: target });
  }
  // Swap: never destroy the outgoing library to make room. If it
  // cannot be stashed (quota), stay on it rather than lose it.
  if (!stashLibrary(active)) return false;
  const prevSnap = snapshotLibrary();
  if (!restoreLibrary(target)) return false;
  if (!saveLibraryOwner({ active: target,
      claimedAnonymousBy: meta.claimedAnonymousBy || "" })) {
    // Owner record failed: the keys and the owner must agree, so
    // roll the keys back to the outgoing library.
    try { applyLibrarySnapshot(prevSnap); } catch { /* best effort */ }
    return false;
  }
  return true;
}
function activateGoogleLibrary(account) {
  const target = ORCH?.accountNamespaceId
    ? ORCH.accountNamespaceId(account) : "anonymous";
  const active = libraryOwner().active || "anonymous";
  const email = String(account?.email || "").trim().toLowerCase();
  const sameAccount = !!account?.subject && !!email
    && active === "google-email:" + email;
  return activateLibraryNamespace(target, sameAccount);
}
function reconcileLibraryOwner() {
  const g = googleAccount();
  if (g) {
    if (!activateGoogleLibrary(g))
      logEvent("library namespace activation failed at boot");
    return;
  }
  const meta = libraryOwner();
  if ((meta.active || "anonymous") !== "anonymous") {
    if (!activateLibraryNamespace("anonymous"))
      logEvent("library namespace activation failed at boot");
    return;
  }
  // Legacy upgrade, signed out, but sync state names the account
  // whose library is still active: stash it under that account
  // and show the anonymous library instead of leaking it.
  const acct = String(syncState().account || "");
  if (acct.includes("@") && !meta.claimedAnonymousBy) {
    const owner = "google-email:" + acct.trim().toLowerCase();
    if (stashLibrary(owner) && restoreLibrary("anonymous")
        && !saveLibraryOwner({ active: "anonymous",
          claimedAnonymousBy: owner }))
      logEvent("library owner save failed at boot");
  }
}
let syncBusy = false;
async function googleSync(manual = false) {
  if (!invoke || !googleAccount()) return false;
  if (syncBusy) {
    if (manual) toast(t("syncing"));
    return false;
  }
  // Failure backoff: automatic sync waits out the retry window
  // instead of hammering Drive every minute; manual always tries.
  if (!manual && (syncState().nextRetryAt || 0) > Date.now())
    return false;
  // Known-missing Drive consent: automatic sync stops retrying
  // (repeated drive-consent-needed in his log); manual Sync now
  // and a fresh sign-in still retry, local data is preserved.
  const gate = ORCH?.syncConsentGate
    ? ORCH.syncConsentGate(syncState(),
        [ORCH.accountNamespaceId(googleAccount()),
         googleAccount()?.email || ""], manual)
    : { allowed: true };
  if (!gate.allowed) {
    // Manual press inside the consent cooldown: answer locally
    // with the Reconnect instruction, no Drive call/log spam.
    if (manual && gate.reason === "manual-cooldown")
      toast(t("syncNeedConsent"), "alert");
    return false;
  }
  syncBusy = true;
  if (manual) toast(t("syncing"));
  try {
    // Local deletions since the last successful sync become
    // tombstones BEFORE the pull, so the remote copy cannot
    // resurrect them during merge. Account switch resets the
    // snapshot: another account's ids must never tombstone this
    // account's library.
    const acct = ORCH?.accountNamespaceId
      ? ORCH.accountNamespaceId(googleAccount())
      : (googleAccount()?.email || "");
    const st0 = syncState();
    const legacySame = st0.account
      && st0.account === (googleAccount()?.email || "");
    if (st0.account && acct && st0.account !== acct && !legacySame)
      saveSyncState({ ids: null, hash: "", account: acct });
    else if (Array.isArray(st0.ids) && ORCH?.diffTombstones)
      saveTombstones(ORCH.diffTombstones(st0.ids, syncSnapshotIds(),
        tombstoneStore()));
    // Pull -> merge -> compare-and-swap save. An unreadable remote
    // payload aborts WITHOUT pushing (the old code overwrote it
    // with the local copy and reported success), and a revision
    // conflict re-pulls and merges once instead of clobbering the
    // other device's update.
    let merged = 0, payload = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const remote = await invoke("google_drive_load", googleCreds());
      if (remote?.found) {
        let parsed;
        try { parsed = JSON.parse(remote.payload || ""); }
        catch { throw new Error("drive-payload-unreadable"); }
        merged += importLibraryData(parsed); // throws if not ours
      }
      payload = libraryPayload();
      try {
        await invoke("google_drive_save", { ...googleCreds(), payload,
          expectedRevision: remote?.revision || null });
        break;
      } catch (e) {
        if (!String(e || "").includes("drive-conflict")
            || attempt === 1) throw e;
        logEvent("google-sync revision conflict; re-pull and merge");
      }
    }
    saveSyncState({ at: Date.now(), error: "", failCount: 0,
      nextRetryAt: 0, account: acct,
      consentNeeded: false, consentAt: 0, consentAccount: "", consentEmail: "",
      ids: syncSnapshotIds(),
      hash: ORCH?.libraryHash ? ORCH.libraryHash(payload) : "" });
    logEvent(`google-sync ok merged=${merged}`);
    if (manual) toast(t("syncedOk"), "check");
    if (merged && view === "home") queueBackgroundHomeRepaint("drive-merge");
    else if (merged && (view === "library" || view === "profile")) render();
    return true;
  } catch (e) {
    const msg = String(e || "");
    const friendly = msg.includes("drive-consent-needed") ? t("syncNeedConsent")
      : msg.includes("drive-api-disabled") ? t("syncApiOff")
      : `${t("syncFail")}: ${msg}`;
    const failCount = (syncState().failCount || 0) + 1;
    saveSyncState({ error: friendly, failCount,
      nextRetryAt: Date.now()
        + Math.min(30 * 60000, 60000 * 2 ** Math.min(failCount, 5)),
      ...(msg.includes("drive-consent-needed")
        ? { consentNeeded: true, consentAt: Date.now(),
            consentAccount: ORCH?.accountNamespaceId
              ? ORCH.accountNamespaceId(googleAccount()) : "",
            consentEmail: String(googleAccount()?.email || "")
              .trim().toLowerCase() } : {}) });
    logEvent("google-sync failed " + msg.slice(0, 120));
    if (manual) toast(friendly, "alert");
    return false;
  } finally { syncBusy = false; }
}
// Auto-push: cheap hash check once a minute while signed in; only
// an actual library change uploads. Never gates playback/boot.
setInterval(() => {
  if (!invoke || !googleAccount() || syncBusy) return;
  const st = syncState();
  if (!st.at) return; // first sync happens at sign-in/boot
  const hash = ORCH?.libraryHash ? ORCH.libraryHash(libraryPayload()) : "";
  if (hash && hash !== st.hash) googleSync(false);
}, 60000);
const syncStatusText = () => {
  const st = syncState();
  if (st.error) return st.error;
  return st.at ? t("syncLast")(fmtDate(st.at)) : t("syncNever");
};
const exportSettingsData = () => downloadJson("mivo-settings.json", {
  app: "mivo", kind: "settings", version: settings.version,
  exportedAt: new Date().toISOString(),
  settings: { ...settings, googleClientSecret: "", osApiKey: "", wyzieKey: "" },
});
function importSettingsData(j) {
  const incoming = j?.kind === "settings" ? j.settings : j;
  if (!incoming || typeof incoming !== "object" || Array.isArray(incoming))
    throw new Error("invalid");
  for (const k of Object.keys(SETTINGS_DEFAULTS)) {
    // Credentials are never imported from a file (export strips
    // them; a crafted file must not plant its own OAuth/API keys).
    if (k === "googleClientSecret" || k === "osApiKey" || k === "wyzieKey") continue;
    if (!(k in incoming) || incoming[k] === "") continue;
    const def = SETTINGS_DEFAULTS[k], v = incoming[k];
    // Type must match the default: a string where a boolean/number
    // belongs (or an object anywhere) is rejected, not stored.
    if (typeof def === "boolean" && typeof v === "boolean") settings[k] = v;
    else if (typeof def === "number" && typeof v === "number"
      && Number.isFinite(v)) settings[k] = v;
    else if (typeof def === "string" && typeof v === "string"
      && v.length <= 512) settings[k] = v;
    else if (k === "subStyle" && v && typeof v === "object"
      && !Array.isArray(v)) {
      const clean = {};
      for (const [sk, sv] of Object.entries(SETTINGS_DEFAULTS.subStyle)) {
        const iv = v[sk];
        if (typeof sv === "number" && typeof iv === "number"
          && Number.isFinite(iv)) clean[sk] = iv;
        else if (typeof sv === "string" && typeof iv === "string"
          && /^#[0-9a-fA-F]{3,8}$/.test(iv)) clean[sk] = iv;
      }
      settings.subStyle = { ...SETTINGS_DEFAULTS.subStyle, ...clean };
    }
  }
  delete settings.seriesNavMode;
  // Theme fields from a file are re-validated, never trusted raw.
  if (!ORCH.themeById(settings.theme) && settings.theme !== "custom")
    settings.theme = "obsidian";
  if (settings.themeCustom) {
    let ok = false;
    try { ok = ORCH.validateTheme(JSON.parse(settings.themeCustom)).ok; }
    catch { ok = false; }
    if (!ok) { settings.themeCustom = ""; if (settings.theme === "custom")
      settings.theme = "obsidian"; }
  }
  if (![90, 100, 110].includes(+settings.themeScale)) settings.themeScale = 100;
  saveSettings();
  applyLang(); applyAppearance(); renderSide();
}
// New-episode check: series in My List/favorites, latest released
// episode vs the last seen marker. First sighting seeds silently.
async function checkNewEpisodes(manual) {
  if (!invoke) { if (manual) toast(t("needApp"), "alert"); return; }
  const series = uniqItems(filterContent([...myList(), ...favs()]))
    .filter((i) => i.media_type === "series").slice(0, 12);
  const seen = store("mivo-ep-seen", {});
  let found = 0;
  for (const item of series) {
    try {
      const det = await catalogDetails(
        { id: item.id, mediaType: "series" });
      if (!allowedContent({ ...item, ...det })) continue;
      const today = new Date().toISOString().slice(0, 10);
      const eps = (det.episodes || []).filter((e) =>
        !e.released || String(e.released).slice(0, 10) <= today);
      if (!eps.length) continue;
      const latest = eps.reduce((a, b) =>
        (b.season * 1000 + b.episode) > (a.season * 1000 + a.episode) ? b : a);
      const mark = latest.season * 1000 + latest.episode;
      const prev = seen[item.id];
      if (prev != null && mark > prev && found < 3) {
        toast(t("newEpFound")(item.title,
          `S${latest.season} E${latest.episode}`), "bell");
        found++;
      }
      seen[item.id] = Math.max(prev || 0, mark);
    } catch { /* one title failing must not stop the rest */ }
  }
  try { localStorage.setItem("mivo-ep-seen", JSON.stringify(seen)); } catch { /* quota */ }
  if (manual && !found) toast(t("newEpNone"), "check");
  logEvent(`new-episode check: ${series.length} series, ${found} new`);
}

async function vSettings() {
  let version = "", platform = "";
  if (invoke) {
    try { const a = await invoke("app_info"); version = a.version; platform = a.platform;
      if (a.gpu_fallback && settings.gpuAccel) {
        settings.gpuAccel = false; saveSettings();
        toast(t("gpuFallback"), "alert");
        logEvent("gpu fallback: preference cleared after unverified trial");
      } }
    catch { /* ignore */ }
    try { dlDirInfo = await invoke("download_get_dir"); } catch { /* keep */ }
  }
  const searching = !!setQ.trim();
  const shown = searching ? SET_SECTIONS.map(([k]) => k) : [setSec];
  const body = shown.map((sec) => settingsSection(sec, version, platform))
    .filter(Boolean).join("");
  return `<div class="vin"><div class="ph"><div><h1>${t("settings")}</h1></div>
      <div class="sbar set-search">${ic("search")}
        <input id="set-q" type="search" placeholder="${esc(t("setSearchPh"))}"
          value="${esc(setQ)}" autocomplete="off" aria-label="${esc(t("setSearchPh"))}"></div></div>
    <div class="set"><nav class="snav">${SET_SECTIONS.map(([k, i, label]) =>
      `<button class="${setSec === k && !searching ? "on" : ""}" data-a="sec" data-k="${k}">${ic(i)}${t(label)}</button>`).join("")}</nav>
    <div class="spn">${body || `<div class="pnl">${Empty("search", t("setNoMatch"), "")}</div>`}
    <input type="file" id="set-import-file" accept="application/json,.json" hidden></div></div></div>`;
}

function settingsSection(sec, version, platform) {
  const meta = SET_SECTIONS.find(([k]) => k === sec);
  let groups = "";
  if (sec === "general") {
    groups = sGroup([
      sRow(t("ifaceLang"), t("ifaceLangBody"),
        sSelect("lang", UI_LANGS)),
      sRow(t("startup"), "", sSelect("startup",
        [["home", t("home")], ["discover", t("discover")], ["library", t("library")]])),
      sRow(t("sidebarCollapsed"), t("sidebarCollapsedBody"), sToggle("collapsed", t("sidebarCollapsed"))),
      sRow(t("spoilerBlur"), t("spoilersBody"), sToggle("spoilers", t("spoilerBlur"))),
    ]) + sGroup([updateRow()]);
  } else if (sec === "appearance") {
    const swatches = `<span class="accent-row">${Object.keys(ACCENTS).map((k) =>
      `<button class="accent-sw gem ${accentKey() === k ? "on" : ""}" data-a="set-seg"
        data-k="accent" data-v="${k}" aria-pressed="${accentKey() === k}"
        title="${esc(t("accent" + k[0].toUpperCase() + k.slice(1)))}"
        aria-label="${esc(t("accent" + k[0].toUpperCase() + k.slice(1)))}"><img src="logo-${k}.png" alt=""></button>`).join("")}</span>`;
    const themeCards = [...ORCH.THEMES,
      ...(settings.themeCustom ? [ORCH.resolveTheme("custom",
        settings.themeCustom)] : [])].map((th) => {
      const tk = th.tokens || ORCH.resolveTheme(th.id).tokens;
      const on = (themePreviewId || settings.theme) === th.id;
      return `<div class="theme-card2 ${on ? "on" : ""}">
        <div class="theme-prev" style="background:${tk.bg};color:${tk.text};font-family:${ORCH.THEME_FONTS[th.font] || "inherit"}">
          <div class="tp-nav"><span class="tp-dot" style="background:${tk.accent}"></span>
            <span class="tp-pill" style="background:${tk.accent};color:${tk.onAccent}">Home</span>
            <span class="tp-pill" style="background:${tk.card};color:${tk.muted}">Movies</span></div>
          <div class="tp-title">${esc(th.name)}</div>
          <div class="tp-row"><span class="tp-card" style="background:${tk.card}"></span>
            <span class="tp-card" style="background:${tk.elev}"></span>
            <span class="tp-card" style="background:${tk.deep}"></span></div>
        </div>
        <div class="theme-meta"><span class="theme-kind">${th.kind === "light" ? t("themeLight") : t("themeDark")}</span>
          <b>${esc(th.name)}</b><span>${esc(th.desc || "")}</span></div>
        <div class="theme-acts">
          <button class="btn p" data-a="theme-apply" data-v="${th.id}">${t("themeApply")}</button>
          <button class="btn s" data-a="theme-preview" data-v="${th.id}">${t("themePreview")}</button>
        </div></div>`;
    }).join("");
    groups = (setMatch(`${t("themes")} theme ثيم مظهر`) ?
      `<div class="grp"><div class="sr"><div><b>${t("themes")}</b>
        <small>${t("themesBody")}</small></div></div>
        <div class="theme-grid">${themeCards}</div>
        <div class="sr"><div><b>${t("themeCustomName")}</b>
          <small>${t("themeAccentNote")}</small></div>
          <div class="ctl2 ctl-wrap"><button class="btn s" data-a="theme-import">${t("themeImport")}</button>
          <button class="btn s" data-a="theme-export">${t("themeExport")}</button>
          <button class="btn s" data-a="theme-reset">${t("themeReset")}</button>
          <button class="btn s" data-a="theme-apply" data-v="obsidian">${t("themeRestore")}</button>
          <input type="file" id="theme-import-file" accept=".json,application/json" hidden></div></div></div>` : "")
      + sGroup([
      sRow(t("themeRadius"), "", sSeg("themeRadius",
        [["theme", t("themeRadiusTheme")], ["sharp", t("themeRadiusSharp")],
         ["round", t("themeRadiusRound")]])),
      sRow(t("themeFont"), "", sSelect("themeFont",
        [["theme", t("themeFontTheme")], ["grotesque", "Grotesque"],
         ["manrope", "Manrope"], ["serif", "Serif"], ["mono", "Mono"],
         ["rounded", "Rounded"]])),
      sRow(t("themeScale"), "", sSeg("themeScale",
        [[90, "90%"], [100, "100%"], [110, "110%"]])),
      sRow(t("themeAnim"), "", sSeg("themeAnim",
        [["theme", t("themeRadiusTheme")], ["calm", t("themeAnimCalm")],
         ["snappy", t("themeAnimSnappy")]])),
      sRow(t("themeBg"), "", sSeg("themeBg",
        [["theme", t("themeRadiusTheme")], ["softer", t("themeBgSofter")],
         ["deeper", t("themeBgDeeper")]])),
      sRow(t("themeContrast"), "", sSeg("themeContrast",
        [["theme", t("themeRadiusTheme")], ["high", t("themeContrastHigh")]])),
      sRow(t("accent"), t("accentBody"), swatches),
      sRow(t("density"), t("densityBody"),
        sSeg("density", [["comfortable", t("densityComfortable")], ["compact", t("densityCompact")]])),
      sRow(t("reducedMotion"), t("reducedMotionBody"), sSelect("reducedMotion",
        [["auto", t("rmAuto")], ["on", t("rmOn")], ["off", t("rmOff")]])),
      sRow(t("spotlightRotate"), t("spotlightRotateBody"), sToggle("spotlightRotate", t("spotlightRotate"))),
      sRow(t("uiSounds"), t("uiSoundsBody"), sToggle("uiSounds", t("uiSounds"))),
      sRow(t("welcomeReplay"), t("welcomeReplayBody"), sBtn("welcome-replay", t("welcomeReplayBtn"))),
      sRow(t("gpuAccel"), t("gpuAccelBody"), sToggle("gpuAccel", t("gpuAccel"))),
    ]);
  } else if (sec === "playback") {
    groups = sGroup([
      sRow(t("episodeOpen"), t("episodeOpenBody"),
        sSelect("episodeOpenMode", [["cinematic", t("modeCinematic")],
          ["watch", t("modeWatch")], ["fullscreen", t("modeFullscreen")]]),
        "cinematic watch page fullscreen"),
      sRow(t("defQuality"), "", sSelect("quality",
        [["auto", t("auto")], ["2160", "2160p"], ["1080", "1080p"], ["720", "720p"], ["480", "480p"]])),
      sRow(t("audio"), "", sSelect("dubLang",
        [["original", t("dubOriginal")], ...LANGS.map(l=>[l[0],langName(l[0])])])),
      sRow(t("subtitles"), "", sSelect("subLang",
        [["off", t("subOff")], ...LANGS.map(l=>[l[0],langName(l[0])])])),
      sRow(t("autoplayNext"), t("autoplayNextBody"), sToggle("autoplayNext", t("autoplayNext"))),
      sRow(t("skipIntroSet"), t("skipIntroBody"), sToggle("skipIntro", t("skipIntroSet"))),
      sRow(t("playbackSpeed"), "", sSelect("playbackRate",
        [0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => [r, `${r}×`]), "num")),
      sRow(t("showServerDubs"), t("showServerDubsBody"),
        sToggle("showServerDubs", t("showServerDubs"))),
      sRow(t("audio8d"), t("audio8dBody"), sToggle("audio8d", t("audio8d"))),
      sRow(t("audio8dIntensity"), "", sSlider("audio8dIntensity", 0, 100, 5, "pct")),
      sRow(t("defVolume"), "", sSlider("defaultVolume", 0, 100, 5, "pct")),
      sRow(t("rememberVolume"), t("rememberVolumeBody"), sToggle("rememberVolume", t("rememberVolume"))),
    ]);
  } else if (sec === "player") {
    const st = subStyle();
    const subSlider = (label, field, min, max, step, fmt) => {
      if (!setMatch(`${t("subStyle")} ${label}`)) return "";
      return `<div class="sr"><div><b>${label}</b></div><div class="ctl2"><span class="slider-ctl">
        <input type="range" min="${min}" max="${max}" step="${step}" value="${st[field]}"
          data-a="set-subrange" data-k="${field}" data-fmt="${fmt}" aria-label="${esc(label)}">
        <b data-subval-for="${field}">${fmtSetVal(st[field], fmt)}</b></span></div></div>`;
    };
    groups = sGroup([
      sRow(t("fullscreenOnPlay"), t("fullscreenOnPlayBody"), sToggle("fullscreenOnPlay", t("fullscreenOnPlay"))),
      sRow(t("seekStep"), t("seekStepBody"), sSlider("seekStep", 5, 60, 5, "s")),
      sRow(t("volumeStep"), "", sSlider("volumeStep", 5, 25, 5, "pct")),
      sRow(t("controlsHide"), t("controlsHideBody"), sSlider("controlsHideSec", 1, 10, 1, "s")),
      sRow(t("doubleClickSeek"), t("doubleClickSeekBody"), sToggle("doubleClickSeek", t("doubleClickSeek"))),
    ]) + sGroup([
      setMatch(t("subStyle")) ? `<div class="sr"><div><b>${t("subStyle")}</b></div>
        <div class="ctl2"><span class="subprev set-subprev" id="set-subprev"
          style="--sub-size:${st.size / 100};--sub-color:${esc(st.color)};--sub-bg:${st.bg / 100}">
          <span dir="auto">${t("subPreview")}</span><span dir="auto" class="subprev-mix">${["ar","eg"].includes(settings.lang) ? "Mivo 2026 · الحلقة 12" : "Mivo · الحلقة 12 · 2026"}</span></span></div></div>` : "",
      subSlider(t("subSize"), "size", 50, 200, 5, "pct"),
      setMatch(`${t("subStyle")} ${t("subColor")}`) ? `<div class="sr"><div><b>${t("subColor")}</b></div>
        <div class="ctl2"><span class="sswatches">${["#F2EEEE", "#FFD54F", "#7FE7DC", "#A5D6A7", "#F48FB1"].map((c) =>
          `<button class="sswatch ${st.color === c ? "on" : ""}" data-a="set-subcolor" data-v="${c}"
            style="background:${c}" aria-label="${c}"></button>`).join("")}
          <input type="color" id="set-sub-color" value="${esc(st.color)}" aria-label="${esc(t("subColor"))}"></span></div></div>` : "",
      subSlider(t("subBg"), "bg", 0, 100, 2, "pct"),
      subSlider(t("subPos"), "line", -12, 2, 1, "lines"),
      subSlider(t("subDelay"), "delay", -5, 5, 0.1, "s"),
    ]);
  } else if (sec === "downloads") {
    groups = sGroup([
      sRow(t("smartDl"), t("smartDlBody"), sToggle("smartDownloads", t("smartDl"))),
      sRow(t("deleteWatched"), t("deleteWatchedBody"), sToggle("deleteWatched", t("deleteWatched"))),
      sRow(t("downloadQuality"), t("downloadQualityBody"), sSelect("downloadQuality",
        [["auto", t("auto")], ["1080", "1080p"], ["720", "720p"], ["480", "480p"]])),
      sRow(t("downloads"), t("dlSub"), sBtn("nav-downloads", t("downloads"), "btn s sm", "download")),
    ]) + sGroup([
      setMatch(`${t("dlFolder")} ${t("dlFolderHelp")}`) ? `<div class="sr"><div>
        <b>${t("dlFolder")}</b><small>${t("dlFolderHelp")}</small>
        ${dlDirInfo ? `<small dir="ltr">${esc(dlDirInfo.path)}</small>` : ""}</div></div>` : "",
      sTextField("dl-dir", dlDirInfo?.custom ? dlDirInfo.path : "",
        t("dlFolderPh"), "dl-dir-save",
        `<button class="btn s sm" data-a="dl-dir-clear">${t("clear")}</button>`,
        "text", `${t("dlFolder")} ${t("dlFolderHelp")}`),
    ]);
  } else if (sec === "keyboard") {
    const row = (l, k) => `<span>${l}</span><kbd>${k}</kbd>`;
    groups = sGroup([
      sRow(t("seekStep"), t("seekStepBody"), sSlider("seekStep", 5, 60, 5, "s")),
      sRow(t("volumeStep"), "", sSlider("volumeStep", 5, 25, 5, "pct")),
      sRow(t("gamepad"), t("gamepadBody"), sToggle("gamepad", t("gamepad"))),
      sRow(t("shortcuts"), t("shortcutsBody"), sBtn("keys", t("viewShortcuts"))),
    ]) + (setMatch(`${t("shortcuts")} keyboard`) ? `<div class="grp"><div class="sr">
      <dl class="shl set-shl">
      ${row(t("kSearch"), "Ctrl K")}${row(t("kSidebar"), "Ctrl B")}${row(t("kBack"), "Esc")}
      ${row(t("kPlay"), "Space / K")}${row(t("kSeek"), `← → / J L · ${t("secondsUnit")(settings.seekStep)}`)}
      ${row(t("kVolume"), "↑ ↓")}${row(t("kMute"), "M")}${row(t("kFull"), "F")}
      ${row(t("kSkip"), "S")}${row(t("kNextEp"), "N")}${row(t("kPrevEp"), "Shift N")}${row(t("kBookmark"), "B")}
      ${row(t("kSpeed"), "[ ]")}${row(t("kPip"), "P")}${row(t("kPanel"), "?")}
      </dl></div></div>` : "");
  } else if (sec === "library") {
    groups = sGroup([
      sRow(t("library"), t("dataCounts")(filterContent(myList()).length,
        filterContent(favs()).length, visibleHistory().length), ""),
      sRow(t("historyEnabled"), t("historyEnabledBody"), sToggle("historyEnabled", t("historyEnabled"))),
      sRow(t("resumeEnabled"), t("resumeEnabledBody"), sToggle("resumeEnabled", t("resumeEnabled"))),
      sRow(t("historyLimit"), t("historyLimitBody"), sSelect("historyLimit",
        [[50, "50"], [100, "100"], [250, "250"], [500, "500"]], "num")),
    ]) + sGroup([
      sRow(t("exportData"), t("exportDataBody"), sBtn("set-export-data", t("exportBtn"), "btn s sm", "download")),
      sRow(t("importData"), t("importDataBody"), sBtn("set-import-data", t("importBtn"))),
      sRow(t("clearLibrary"), t("clearLibraryBody"),
        sBtn("set-clear-library", t("clear"), "btn d sm", "trash")),
    ]);
  } else if (sec === "network") {
    const enabledProviders = NATIVE_PROVIDERS.filter((x) => allowedPlugin(x) && providerEnabled(x.internalName)).length;
    groups = sGroup([
      sRow(t("sourceTimeout"), t("sourceTimeoutBody"), sSlider("sourceTimeoutSec", 3, 30, 1, "s")),
      sRow(t("prefetchSources"), t("prefetchSourcesBody"), sToggle("prefetchSources", t("prefetchSources"))),
      // v1.8.53: the foreign-first order is his to switch on, not a
      // forced default - it is off unless chosen.
      sRow(t("providerOrderSet"), t("providerOrderBody"),
        sSelect("providerOrder", [["reliability", t("providerOrderReliability")],
          ["foreign-first", t("providerOrderForeign")]])),
      sRow(t("extensions"), t("sourcesSummary")(enabledProviders, NATIVE_PROVIDERS.length),
        sBtn("nav-extensions", t("openExtensions"), "btn s sm", "puzzle")),
    ]) + sGroup([
      setMatch(t("embedServers")) ? `<div class="sr"><div><b>${t("embedServers")}</b>
        <small>${t("embedServersBody")}</small></div></div>` : "",
      ...EMBED_SERVERS.map((x) => sRow(t("server")(x.n), "",
        `<button class="toggle ${providerEnabled(x.id) ? "on" : ""}" role="switch"
          aria-checked="${providerEnabled(x.id)}" aria-label="${esc(t("server")(x.n))}"
          data-a="provider-toggle" data-id="${esc(x.id)}"><i></i></button>`)),
    ]) + sGroup([
      setMatch(`${t("customStream")} ${t("customStreamHelp")}`) ? `<div class="sr"><div>
        <b>${t("customStream")}</b><small>${t("customStreamHelp")}</small></div></div>` : "",
      sTextField("stream-url", settings.streamUrl, "https://example.com/stream.m3u8",
        "stream-save",
        `<button class="btn s sm" data-a="stream-test">${t("testStream")}</button>
         <button class="btn s sm" data-a="stream-clear">${t("clear")}</button>`, "url",
        `${t("customStream")} ${t("customStreamHelp")}`),
      setMatch(`${t("subKey")} ${t("subKeyHelp")}`) ? `<div class="sr"><div>
        <b>${t("subKey")}</b><small>${t("subKeyHelp")}</small></div></div>` : "",
      setMatch(`${t("subKeyWyzie")} ${t("subKeyWyzieHelp")}`) ? `<div class="sr"><div>
        <b>${t("subKeyWyzie")}</b><small>${t("subKeyWyzieHelp")}</small></div></div>` : "",
      sTextField("wyzie-key", settings.wyzieKey, "wyzie-…", "wyzie-save",
        `<button class="btn s sm" data-a="wyzie-test">${t("subKeyTest")}</button>`,
        "password", `${t("subKeyWyzie")} ${t("subKeyWyzieHelp")}`),
      sTextField("os-key", settings.osApiKey, "OpenSubtitles API key", "os-save", "", "password", `${t("subKey")} ${t("subKeyHelp")}`),
    ]);
  } else if (sec === "notifications") {
    groups = sGroup([
      sRow(t("notifyDlDone"), t("notifyDlDoneBody"), sToggle("notifyDownloadComplete", t("notifyDlDone"))),
      sRow(t("notifyDlFail"), t("notifyDlFailBody"), sToggle("notifyDownloadFailed", t("notifyDlFail"))),
      sRow(t("notifyNewEp"), t("notifyNewEpBody"),
        `${sToggle("notifyNewEpisodes", t("notifyNewEp"))}${sBtn("set-check-ep", t("checkNow"))}`),
      sRow(t("toastSec"), t("toastSecBody"), sSlider("toastSec", 2, 10, 1, "s")),
    ]);
  } else if (sec === "privacy") {
    const g = googleAccount();
    groups = sGroup([
      g ? (setMatch(`${t("account")} google ${g.name || ""}`) ? `<div class="sr">
          <div class="acct"><div class="av big">${g.picture
            ? `<img src="${esc(g.picture)}" alt="" referrerpolicy="no-referrer">`
            : esc((g.name || "G").trim().charAt(0).toUpperCase())}</div>
          <div><b>${esc(g.name || t("googleProfile"))}</b>
          <small dir="ltr">${esc(g.email || "")}</small><small>${t("signedInAs")}</small></div></div>
          <div class="ctl2"><button class="btn s sm" data-a="google-signin">${t("reconnectGoogle")}</button><button class="btn d sm" data-a="google-signout">${t("signOut")}</button></div></div>` : "")
        : sRow(t("signInGoogle"), t("accountSub"),
            `<button class="btn p" data-a="google-signin" id="g-signin">${t("signInGoogle")}</button>`),
      g ? sRow(t("syncNow"), `${t("syncBody")} ${syncStatusText()}`,
            `<button class="btn p sm" data-a="google-sync">${t("syncNow")}</button>`) : "",
      setMatch("google status") ? `<div class="sr"><small class="src-note" id="g-status"></small></div>` : "",
      sRow(t("contentFilter"), t("contentFilterBody"),
        sToggle("contentFilter", t("contentFilter"))),
      sRow(t("confirmDestructive"), t("confirmDestructiveBody"),
        sToggle("confirmDestructive", t("confirmDestructive"))),
      sRow(t("clearHistoryData"), t("clearHistoryDataBody"),
        sBtn("set-clear-history", t("clear"), "btn d sm", "trash")),
    ]) + sGroup([
      sRow(t("gAdvanced"), t("gAdvancedBody"),
        `<button class="btn s sm" data-a="google-advanced">${gAdv ? "−" : "+"}</button>`),
    ]) + (gAdv ? sGroup([
      setMatch(`${t("gWizTitle")} google`) ? `<div class="sr"><div><b>${t("gWizTitle")}</b>
        <small>${t("googleSetup")}</small></div></div>` : "",
      ...[["gStep1", "gStep1Body", "gStep1Btn", "https://console.cloud.google.com/projectcreate"],
          ["gStep2", "gStep2Body", "gStep2Btn", "https://console.cloud.google.com/apis/credentials/consent"],
          ["gStep3", "gStep3Body", "gStep3Btn", "https://console.cloud.google.com/apis/credentials/oauthclient"]]
        .map(([a, b, c, u]) => sRow(t(a), t(b),
          `<button class="btn s sm" data-a="google-open" data-url="${u}">${t(c)}</button>`)),
      setMatch(`${t("gPasteJson")} google`) ? `<div class="sr"><div><b>${t("gPasteJson")}</b>
        <small>${t("gPasteJsonHelp")}</small></div></div>
        <div class="sr set-field"><textarea class="set-input gjson" id="g-json" dir="ltr" rows="4"
          placeholder='{"installed":{"client_id":"…","client_secret":"…"}}'></textarea>
        <div class="ctl2"><button class="btn p sm" data-a="google-import">${t("gImport")}</button></div></div>` : "",
      setMatch(`${t("gOrManual")} google`) ? `<div class="sr"><div><b>${t("gOrManual")}</b></div></div>` : "",
      sTextField("g-client-id", settings.googleClientId, "xxxx.apps.googleusercontent.com", "google-save", "", "text", "google"),
      sTextField("g-client-secret", settings.googleClientSecret, t("googleClientSecret"),
        "google-save",
        `<button class="btn s sm" data-a="google-console">${t("googleConsole")}</button>`, "password", "google"),
    ]) : "");
  } else if (sec === "advanced") {
    groups = sGroup([
      sRow(t("candidateCache"), t("candidateCacheBody"), sToggle("candidateCache", t("candidateCache"))),
      sRow(t("rememberSourceSet"), t("rememberSourceBody"), sToggle("rememberSource", t("rememberSourceSet"))),
      sRow(t("cacheSize"), `${t("cacheSizeBody")} · ${fmtBytes(cacheBytes())}`,
        sBtn("set-clear-cache", t("clearCache"), "btn s sm", "trash")),
      sRow(t("logs"), `${t("logsBody")} (${mivoLog.length})`,
        sBtn("set-copy-logs", t("copyLogs"), "btn s sm", "copy")),
      // v1.8.75: on demand only. It reads what the auditor already
      // wrote and copies it to Downloads; it never runs by itself and
      // it touches nothing about playback.
      sRow(t("exportEvidence"), t("exportEvidenceBody"),
        sBtn("set-export-evidence", t("exportBtn"), "btn s sm", "download")),
    ]) + sGroup([
      sRow(t("exportSettings"), t("exportSettingsBody"), sBtn("set-export-settings", t("exportBtn"), "btn s sm", "download")),
      sRow(t("importSettings"), t("importSettingsBody"), sBtn("set-import-settings", t("importBtn"))),
      sRow(t("resetAll"), t("resetAllBody"), sBtn("set-reset-all", t("restoreDefaults"), "btn d sm", "alert")),
    ]);
  } else if (sec === "about") {
    groups = setMatch(`${t("secAbout")} mivo ${version} ${t("updates")} update`) ? `<div class="grp">
      <div class="sr"><div style="display:flex;gap:16px;align-items:center">
        <div><b style="font-size:18px">MIVO Desktop</b>
        <small>${version ? `${t("version")} ${esc(version)}` : ""}</small></div></div></div>
      ${platform ? sRow(t("platform"), esc(platform), "") : ""}
      ${sRow(t("configVersion"), `v${settings.version} · ${t("localOnly")}`, "")}
      ${sRow(t("about"), t("gpl"), "")}${updateRow()}</div>` : "";
  }
  if (!groups) return "";
  const restore = SECTION_KEYS[sec].length
    ? `<div class="set-restore"><button class="btn g sm" data-a="set-restore" data-k="${sec}">
        ${ic("alert")}${t("restoreDefaults")}</button></div>` : "";
  return `<section class="set-sec" data-sec="${sec}"><h2>${t(meta[2])}</h2>
    <p>${t(meta[3])}</p>${groups}${restore}</section>`;
}

// ---------- sources (user-installed, addon protocol) ----------
const qualityOf = (st) => {
  const m = `${st.name || ""} ${st.title || ""}`.match(/2160p|1080p|720p|480p|360p|4K/i);
  return m ? m[0].toUpperCase().replace("4K", "4K") : "";
};
const sizeOf = (st) => {
  const m = `${st.title || ""} ${st.name || ""}`.match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  return m ? `${m[1]} ${m[2].toUpperCase()}` : "";
};
function streamRow(st, sourceName) {
  if (!visibleCandidates([st]).length) return "";
  const idx = streamPool.push(st) - 1;
  const q = qualityOf(st), size = sizeOf(st);
  const title = (st.title || st.name || "Stream").split("\n")[0];
  const sub = [st.name && st.title ? st.name.split("\n")[0] : "", size].filter(Boolean).join(" · ");
  const badges = `${q ? `<span class="qbadge">${esc(q)}</span>` : ""}${!st.url && st.infoHash ? `<span class="tbadge">${t("torrent")}</span>` : ""}`;
  if (st.url && /^https?:\/\//i.test(st.url)) {
    const reqH = st.behaviorHints?.proxyHeaders?.request || {};
    const referer = reqH.Referer || reqH.referer || null;
    // Cookie/Authorization stay in the pool object only until the
    // click registers them into the Rust jar; the row/candidate
    // never renders or persists them (v1.8.16).
    st = { ...st, rawUrl: st.url, referer,
      source: sourceName || st.source || st.name,
      headers: ORCH?.sanitizeStreamHeaders
        ? ORCH.sanitizeStreamHeaders(reqH) : {},
      url: proxyStreamUrl(st.url, referer, reqH) };
    streamPool[idx] = st;
    return `<button class="stream" data-a="stream" data-i="${idx}">${ic("play")}<span class="stx"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span>${badges}</button>`;
  }
  if (st.infoHash) {
    const magnet = `magnet:?xt=urn:btih:${encodeURIComponent(st.infoHash)}${st.fileIdx != null ? `&so=${st.fileIdx}` : ""}`;
    return `<a class="stream" href="${esc(magnet)}" target="_blank" rel="noreferrer">${ic("download")}<span class="stx"><b>${esc(title)}</b><small>${esc(sub ? sub + " · " : "")}${t("openMagnet")}</small></span>${badges}</a>`;
  }
  return "";
}
async function openSources(item, episode = null) {
  if (!allowedContent(item)) { blockedContentToast(); return; }
  const gen = ++sourcesGen;
  const live = () => gen === sourcesGen && sourcesCtx?.item === item;
  sourcesCtx = { item, episode };
  streamPool = [];
  const enabled = sourcesList().filter((x) => x.enabled && allowedPlugin(x));
  let providers = NATIVE_PROVIDERS.filter((x) => allowedPlugin(x)
    && providerEnabled(x.internalName) && extState()[x.internalName] !== false);
  const streamId = episode ? (episode.id || `${item.id}:${episode.season}:${episode.episode}`) : item.id;
  const titleLine = esc(item.title) + (episode ? ` · S${episode.season} E${episode.episode}` : "");
  modal(`<h3>${t("chooseSource")}</h3><p>${titleLine}</p>
    <p class="src-note src-overview" id="src-overview" role="status"></p>
    <div id="src-body">
    ${settings.streamUrl ? `<div class="src-group"><h4>${t("customStreamRow")}</h4>
      <button class="stream" data-a="stream-custom">${ic("play")}<span class="stx"><b dir="ltr">${esc(settings.streamUrl)}</b></span></button></div>` : ""}
    ${providers.map((x) => `<div class="src-group" id="prov-${esc(x.internalName)}"><h4>${esc(x.name)}</h4>
      <p class="src-note">${t("loadingStreams")}</p></div>`).join("")}
    ${enabled.length ? enabled.map((x) => `<div class="src-group" id="src-${esc(x.id)}"><h4>${esc(x.name)}</h4>
      <p class="src-note">${t("loadingStreams")}</p></div>`).join("")
      : providers.length || settings.streamUrl ? "" : `<div class="src-group"><h4>${t("noSources")}</h4><p class="src-note">${t("noSourcesBody")}</p></div>`}
    ${/^tt\d+$/.test(item.id) && EMBED_SERVERS.some((x) => providerEnabled(x.id)) ? `<div class="src-group"><h4>${t("servers")}</h4>
      ${EMBED_SERVERS.filter((x) => providerEnabled(x.id)
        && (!x.tmdbKeyed || /^\d+$/.test(String(item.tmdb_id || item.moviedb_id || "")))).map((srv) => {
        const url = srv.tmdbKeyed
          ? (episode ? srv.tv(item.tmdb_id || item.moviedb_id,
              huntTargetOf(item, episode).season ?? episode.season, episode.episode)
            : srv.movie(item.tmdb_id || item.moviedb_id))
          : embedUrl(srv, item, episode);
        const idx = streamPool.push({ url, name: t("server")(srv.n), kind: "embed" }) - 1;
        return `<button class="stream" data-a="stream" data-i="${idx}">${ic("play")}<span class="stx"><b>${t("server")(srv.n)}</b><small>${t("embedNote")}</small></span></button>`;
      }).join("")}</div>` : ""}
    </div>
    <div class="src-actions">
      ${item.trailer_youtube_id ? `<button class="btn s" data-a="src-trailer">${ic("film")}${t("watchTrailer")}</button>` : `<span id="src-trailer-slot"></span>`}
      <button class="btn s" data-a="src-extensions">${ic("puzzle")}${t("addSource")}</button>
      <button class="btn g" data-a="close">${t("cancel")}</button>
    </div>`, true);
  // trailer may only exist on full details
  if (!item.trailer_youtube_id && invoke) {
    catalogDetails( { id: item.id, mediaType: item.media_type }).then((d) => {
      if (d?.trailer_youtube_id && sourcesCtx?.item === item) {
        item.trailer_youtube_id = d.trailer_youtube_id;
        const slot = $("#src-trailer-slot");
        if (slot) slot.outerHTML = `<button class="btn s" data-a="src-trailer">${ic("film")}${t("watchTrailer")}</button>`;
      }
    }).catch(() => {});
  }
  const paintSrcOverview = () => {
    const el = document.getElementById("src-overview");
    if (!el || !live()) return;
    const groups = [...document.querySelectorAll("#src-body .src-group")];
    const checking = groups.filter((g) => g.dataset.state === "checking").length;
    const ready = groups.filter((g) => g.dataset.state === "ready").length;
    el.textContent = checking
      ? `${t("loadingStreams")} · ${ready}/${groups.length}`
      : `${ready}/${groups.length}`;
  };
  document.querySelectorAll("#src-body .src-group").forEach((g) => {
    g.dataset.state = g.querySelector(".src-note") ? "checking" : "ready";
  });
  paintSrcOverview();
  const setGroupState = (box, state) => {
    if (box) box.dataset.state = state;
    paintSrcOverview();
  };
  const runBounded = ORCH?.mapBounded
    ? (items, fn) => ORCH.mapBounded(items, 4, fn)
    : (items, fn) => Promise.all(items.map(fn));
  await runBounded(providers, async (prov) => {
    const box = document.getElementById(`prov-${prov.internalName}`);
    try {
      const norm = (x) => x.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
      const want = norm(item.title);
      const clean = item.title.replace(/['’:.\-]/g, " ").replace(/\s+/g, " ").trim();
      const queries = [...new Set([
        episode ? `${item.title} ${episode.season} ${episode.episode}` : `${item.title} ${item.year || ""}`.trim(),
        clean,
        want.slice(0, 3).join(" "),
      ].filter(Boolean))];
      let scored = [];
      for (const q of queries) {
        const results = await withTimeout(invoke("provider_search", { provider: prov.internalName, query: q }), settings.sourceTimeoutSec * 1000);
        // Same match model as the hunt (v1.8.8): this sheet used
        // raw token overlap, so a season-3 page outscored the S1
        // page here too and played the wrong season manually.
        scored = (results || []).map((r) => {
          const gotTitles = [r.title,
            ORCH?.resultSlugTitle ? ORCH.resultSlugTitle(r.url) : ""].filter(Boolean);
          const score = ORCH?.resultMatchScore
            ? ORCH.resultMatchScore([item.title], gotTitles,
                { year: item.year, movie: !episode,
                  anime: isLikelyAnime(item),
                  ...huntTargetOf(item, episode) })
            : want.filter((w) => norm(r.title).includes(w)).length * 3;
          return { r, score };
        }).filter((x) => x.score >= 4).sort((a, b) => b.score - a.score);
        if (scored.length) break;
      }
      if (!live() || !box || !document.body.contains(box)) return;
      if (!scored.length) { box.innerHTML = `<h4>${esc(prov.name)}</h4><p class="src-note">${t("noStreams")}</p>`; setGroupState(box, "empty"); return; }
      // Not just scored[0]: the best page can be a dead mirror
      // while the runner-up plays. Evaluate a bounded pool of
      // the top distinct results and merge their links.
      const seenPage = new Set();
      const pages = scored.filter((x) => !seenPage.has(x.r.url)
        && seenPage.add(x.r.url)).slice(0, 3);
      const seenLink = new Set();
      const links = [];
      for (const page of pages) {
        if (!live()) return;
        const got = await withTimeout(invoke("provider_links", { provider: prov.internalName, url: page.r.url,
          season: huntTargetOf(item, episode).season,
          episode: episode?.episode ?? null,
          altEpisode: huntTargetOf(item, episode).altEpisodes[0] ?? null }), settings.sourceTimeoutSec * 1000)
          .catch(() => []);
        for (const l of got || []) {
          if (!l?.url || seenLink.has(l.url)) continue;
          seenLink.add(l.url);
          links.push({ ...l, pageTitle: page.r.title });
          if (links.length >= 12) break;
        }
        if (links.length >= 12) break;
      }
      if (!live() || !box || !document.body.contains(box)) return;
      box.innerHTML = `<h4>${esc(prov.name)}</h4>` + (links.length
        ? links.map((l) => {
            const idx = streamPool.push(l.kind === "embed"
              ? { url: l.url, name: l.name, title: l.pageTitle, kind: "embed", source: prov.name }
              : { ...directCandidate(l), name: l.name, title: l.pageTitle, source: prov.name }) - 1;
            return `<button class="stream" data-a="stream" data-i="${idx}">${ic("play")}<span class="stx"><b>${esc(l.name)}</b><small dir="auto">${l.kind === "embed" ? t("embedNote") : esc(l.pageTitle)}</small></span>${l.quality ? `<span class="qbadge">${esc(l.quality)}</span>` : ""}</button>`;
          }).join("")
        : `<p class="src-note">${t("noStreams")}</p>`);
      setGroupState(box, links.length ? "ready" : "empty");
    } catch {
      if (live() && box && document.body.contains(box)) {
        box.innerHTML = `<h4>${esc(prov.name)}</h4><p class="src-note">${t("streamError")}</p>`;
        setGroupState(box, "failed");
      }
    }
  });
  await runBounded(enabled, async (x) => {
    const box = document.getElementById(`src-${x.id}`);
    try {
      const data = await withTimeout(invoke("get_streams", { baseUrl: x.baseUrl, mediaType: item.media_type, id: streamId }), settings.sourceTimeoutSec * 1000);
      const streams = (data?.streams || []).filter((st) => st.url || st.infoHash);
      if (!live() || !box || !document.body.contains(box)) return;
      box.innerHTML = `<h4>${esc(x.name)}</h4>` + (streams.length
        ? streams.slice(0, 40).map((st) => streamRow(st, x.name)).join("")
        : `<p class="src-note">${t("noStreams")}</p>`);
      setGroupState(box, streams.length ? "ready" : "empty");
    } catch {
      if (live() && box && document.body.contains(box)) {
        box.innerHTML = `<h4>${esc(x.name)}</h4><p class="src-note">${t("streamError")}</p>`;
        setGroupState(box, "failed");
      }
    }
  });
}


// ---------- auto-play: best source, highest quality, auto-fallback ----------
let playCtx = null;
// First-frame priority gate (v1.8.3): set when a candidate starts
// loading, cleared on the first `playing` event (8s cap). While
// it is active and a stream already exists, background discovery
// pauses instead of competing with the first segment.
let firstFrameGateUntil = 0;
// Session generations (orchestrator.js): each Play begins a token
// with the full work+episode identity; async hunts/retry results
// must still be current before touching the player.
const playSessions = ORCH?.createPlaybackSessions
  ? ORCH.createPlaybackSessions() : null;
const beginPlaySession = (item, episode) =>
  playSessions ? playSessions.begin(item, episode) : null;
const playSessionCurrent = (token) =>
  !playSessions || playSessions.isCurrent(token);
const qNum = (c) => {
  // Verified rendition height (HLS manifest / decoded frame) beats
  // provider labels; URL text is never quality evidence (signed
  // paths routinely contain 1080/720-looking tokens).
  if (Number(c?.verifiedQuality)) return Number(c.verifiedQuality);
  if (Number(c?.qualityNum)) return Number(c.qualityNum);
  const txt = `${c.quality || ""} ${c.name || ""} ${c.title || ""} ${c.label || ""}`;
  const m = txt.match(/2160|1440|1080|720|576|480|360|240|4K|FHD|UHD|\bHD\b|\bSD\b/i);
  if (!m) return 0;
  const v = m[0].toUpperCase();
  return v === "4K" || v === "UHD" ? 2160 : v === "FHD" ? 1080 : v === "HD" ? 720 : v === "SD" ? 480 : parseInt(v, 10);
};
// Candidates are direct streams only; unknown quality counts as
// 480 so a known 240p stream never wins by default.
const effQ = (c) => qNum(c) || 480;
const isPlayable = (c) => !!c?.url && c.kind === "direct"
  && !(ORCH?.excludedPlaybackSource && ORCH.excludedPlaybackSource(c));
// v1.8.79: the single reading of the quality setting. "" and null mean
// Auto, exactly as the label has always shown; before this the start-level
// cap compared the raw value and took the pinned path for those.
const isAutoQuality = () => ORCH?.isAutoQualityValue
  ? ORCH.isAutoQualityValue(settings.quality)
  : (settings.quality === "auto" || settings.quality === null
    || settings.quality === undefined || settings.quality === "");
const prefQ = () => isAutoQuality() ? 9999 : parseInt(settings.quality, 10) || 9999;
const qScore = (c) => { const q = effQ(c), cap = prefQ();
  // v1.8.115 (Solo Leveling cam frame): a CAM/TS-labelled or
  // known <=360p stream sinks below every real rendition; it
  // only plays when nothing better exists at all.
  const txt = `${c?.quality || ""} ${c?.name || ""} ${c?.title || ""} ${c?.label || ""}`;
  const cam = /\b(cam|hdcam|hdts|ts|telesync|telecine)\b/i.test(txt) ? 600 : 0;
  const low = qNum(c) && qNum(c) <= 360 ? 300 : 0;
  return (q <= cap ? q : cap - (q - cap) / 4) - cam - low; };
// What audio a found stream actually carries, from its labels.
// Explicit dub markers only: Arabic sites mostly serve مترجم
// (subtitled, original audio) — that must never read as a dub.
const audioKind = (c) => ORCH.audioKindOf(c, LANGS);
const dubMatch = (c, lang) => ORCH.dubMatches(c, lang, LANGS);
// Real audio options for this title: only kinds present among the
// found streams, with how many servers carry each. Rule 6 (clean
// dubbing): a proven-dirty dub is never offered — not in the player
// panel, not in the Details readiness strip. The viewer's own
// dirty verdicts count as proof here too.
const cleanlinessOfCand = (c) => {
  const mem = cleanlinessMemory();
  const verdict = mem[cleanlinessKey(c)];
  if (verdict === "clean" || verdict === "dirty") return verdict;
  // Pixel evidence counts here too, not only in ranking demotion:
  // a frame-proven branded or hardsubbed stream is dirty for the
  // dub panel, the clean upgrade and the dirty-button alike.
  try {
    if (typeof brandSignalOf === "function"
        && brandSignalOf(c).branded) return "dirty";
    if (ORCH?.streamIdentity) {
      const rec = hardsubMemory().streams?.[ORCH.streamIdentity(c)];
      if (rec && rec.verdict === "hardsubbed") return "dirty";
    }
  } catch { /* evidence is best-effort */ }
  return window.MivoRanking?.cleanlinessOf
    ? window.MivoRanking.cleanlinessOf(c) : "unknown";
};
function availableAudio(candidates) {
  const live = (candidates || []).filter((c) => !c?.failureCategory);
  if (RULES?.dubOptions)
    return RULES.dubOptions(live, audioKind, cleanlinessOfCand);
  return ORCH.availableAudioKinds(live, LANGS);
}
const withTimeout = (p, ms) => ORCH.withTimeout(p, ms, null);
// v1.8.40: same deadline, but the answer that lands after it is
// still delivered to onLate instead of being dropped (see
// ORCH.keepLateAnswer). No extra request - the invoke was already
// in flight, so its cost was paid either way.
const withLateAnswer = async (p, ms, onLate) => {
  if (!ORCH?.keepLateAnswer) return withTimeout(p, ms);
  const { early, late } = ORCH.keepLateAnswer(p, ms);
  const e = await early;
  if (e.late) {
    if (onLate) late.then((v) => (v
      ? Promise.resolve(onLate(v)).catch(() => {}) : null)).catch(() => {});
    return null;
  }
  return e.value;
};
const candidateCache = new Map();
const workKey = (item, episode) => `${item.id}:${episode ? episode.season + "x" + episode.episode : "movie"}`;
// One publish choke-point for hunt results. A hunt's tail keeps
// publishing after its foreground return, from its own local list;
// the old unconditional whole-list replace resurrected candidates
// judged invalid meanwhile (the failure stamp lives on cache
// copies, never on the hunt's originals), dropped dub finds merged
// in meanwhile, let an empty/partial list wipe a usable cache, and
// let an older hunt's tail overwrite a newer hunt's fresher entry.
// Merge instead (ORCH.mergeCandidatePublish), never publish from a
// run that predates a user cache clear, and return the merged list
// so the open player receives the same truth the cache holds.
let candidateCacheGen = 0;
let candidateRunSeq = 0;
function publishRunCandidates(run, incoming, opts = {}) {
  const cur = run ? candidateCache.get(run.key) : null;
  if (!run || run.cacheGen !== candidateCacheGen)
    return cur?.candidates || [];
  if (!incoming?.length) return cur?.candidates || [];
  const superseded = !!(cur?.run && cur.run !== run
    && (cur.run.seq || 0) > (run.seq || 0));
  const merged = ORCH?.mergeCandidatePublish
    ? ORCH.mergeCandidatePublish(cur?.candidates || [], incoming,
        { superseded })
    : incoming;
  candidateCache.set(run.key, { candidates: merged,
    run: superseded ? cur.run : run,
    at: superseded ? cur.at : (opts.at ?? Date.now()) });
  if (opts.persist && merged.length)
    persistCandidates(run.key, merged);
  return merged;
}
// Multi-layer candidate cache (v1.4.9):
//  1) in-memory active candidates (candidateCache, timestamped),
//  2) persistent discovery metadata (host/quality/audio/expiry,
//     no second copy of signed URLs), and
//  3) a temporary signed-URL cache trusted without refresh only
//     for CAND_FRESH_TTL. Older URLs are fallback-only while a
//     fresh hunt races in parallel; a URL whose own expiry has
//     passed is dropped, never blindly replayed. Metadata may
//     live a day so readiness/provider priority survives expiry.
const CAND_FRESH_TTL = 15 * 60 * 1000;
const CAND_TTL = CAND_FRESH_TTL;
const CAND_STALE_TTL = 24 * 60 * 60 * 1000;
// v4 (v1.8.8): v3 entries can hold a wrong season's stream
// persisted under the wanted episode's key; never replay them.
// v6 (v1.8.37): v5 entries can hold a compilation movie's stream
// persisted under an episode key (Attack on Titan S4E11).
// v7 (v1.8.38): v6 entries can hold a Final Season / Part 2
// stream persisted under an earlier episode's key (his S1E1
// opening an unknown episode); the remembered-source store
// bumps with it for the same reason.
const candStore = () => store("mivo.candidateCache.v7", {});
const candMetaStore = () => store("mivo.candidateMeta.v1", {});
const annotateCandidate = (c) => {
  if (!c || typeof c !== "object") return c;
  if (!c.foundAt) c.foundAt = Date.now();
  if (!c.expiresAt && ORCH?.streamUrlExpiry)
    c.expiresAt = ORCH.streamUrlExpiry(c.rawUrl || c.url);
  return c;
};
const candidateExpired = (c, now = Date.now()) => {
  const exp = Number(c?.expiresAt)
    || (ORCH?.streamUrlExpiry ? ORCH.streamUrlExpiry(c?.rawUrl || c?.url) : null);
  return !!exp && exp <= now + 30000;
};
// Provider-configuration fingerprint: cached discovery is only
// reused when the configuration that produced it is still current
// (enabled curated/built-in providers, disabled extensions,
// repositories, user addons). Toggling any of those invalidates.
let _discFp = "", _discFpAt = 0;
function discoveryFingerprint() {
  if (Date.now() - _discFpAt < 2000 && _discFp) return _discFp;
  const parts = [
    ...NATIVE_PROVIDERS.filter((x) => providerEnabled(x.internalName))
      .map((x) => "p:" + x.internalName),
    ...EMBED_SERVERS.filter((x) => providerEnabled(x.id)).map((x) => "s:" + x.id),
    ...Object.entries(extState()).filter(([, v]) => v === false)
      .map(([k]) => "x:" + k).sort(),
    ...enabledRepos().map((r) => "r:" + (r.url || r.name || "")
      + ":" + (r.plugins?.length || 0)),
    ...sourcesList().filter((x) => x.enabled).map((x) => "a:" + x.baseUrl),
  ];
  _discFp = ORCH?.configFingerprint ? ORCH.configFingerprint(parts)
    : String(parts.length);
  _discFpAt = Date.now();
  return _discFp;
}
function loadPersistedCandidates(item, episode) {
  if (!settings.candidateCache) return null;
  const key = workKey(item, episode);
  const entry = candStore()[key];
  const meta = candMetaStore()[key];
  if (!entry?.candidates?.length && !meta?.metadata?.length) return null;
  // Results discovered under another provider configuration are
  // not current readiness; legacy entries (no fingerprint) are
  // treated as stale so they refresh behind playback once.
  if (entry?.cfg && entry.cfg !== discoveryFingerprint()) return null;
  const decision = ORCH?.candidateCacheDecision
    ? ORCH.candidateCacheDecision(
        { ...(entry || {}), metadata: meta?.metadata || entry?.metadata || [] },
        Date.now(), { freshMs: CAND_FRESH_TTL, staleMs: CAND_STALE_TTL })
    : null;
  const list = (decision?.candidates || entry?.candidates || [])
    // v1.8.88: a candidate already judged invalid (his Anime3rb
    // invalid-response) must not replay from the persisted cache
    // every session and burn prep + last-resort on it again.
    .filter((c) => isPlayable(c) && !candidateExpired(c)
      && !c.failureCategory && c.validationState !== "failed"
      && !(ORCH?.excludedPlaybackSource
        && ORCH.excludedPlaybackSource(c)))
    .map((c) => annotateCandidate(ORCH?.sanitizeCandidateForCache
      ? ORCH.sanitizeCandidateForCache(c) : c));
  if (settings.streamUrl && item.id !== "__test__")
    list.unshift({ url: settings.streamUrl, kind: "direct", label: t("customStreamRow"),
      source: t("customStreamRow"), order: 0 });
  if (!list.length && !decision?.metadata?.length) return null;
  return { candidates: rankCandidates(list, rememberedSource(item, episode), { item, episode }),
    at: entry?.at || meta?.at || 0,
    state: decision?.state || "stale",
    stale: decision ? decision.state !== "fresh" : true,
    refresh: decision ? decision.refresh : true,
    metadata: decision?.metadata || [] };
}
function persistCandidates(key, candidates) {
  if (!settings.candidateCache) return;
  try {
    const all = candStore();
    const metaAll = candMetaStore();
    const now = Date.now();
    for (const k of Object.keys(all))
      if (now - (all[k].at || 0) > CAND_STALE_TTL) delete all[k];
    for (const k of Object.keys(metaAll))
      if (now - (metaAll[k].at || 0) > CAND_STALE_TTL) delete metaAll[k];
    // The custom-stream row depends on current settings; never persist it.
    const kept = candidates
      .filter((c) => isPlayable(c) && c.url !== settings.streamUrl
        && !candidateExpired(c, now)
        && !c.failureCategory && c.validationState !== "failed")
      .map((c) => annotateCandidate(ORCH?.sanitizeCandidateForCache
        ? ORCH.sanitizeCandidateForCache(c) : c)).slice(0, 20);
    all[key] = { at: now, cfg: discoveryFingerprint(), candidates: kept };
    metaAll[key] = { at: now, cfg: discoveryFingerprint(),
      metadata: ORCH?.candidateMetadata ? ORCH.candidateMetadata(kept) : [] };
    const keys = Object.keys(all).sort((a, b) => all[b].at - all[a].at);
    for (const k of keys.slice(80)) { delete all[k]; delete metaAll[k]; }
    const write = () => {
      localStorage.setItem("mivo.candidateCache.v7", JSON.stringify(all));
      localStorage.setItem("mivo.candidateMeta.v1", JSON.stringify(metaAll));
    };
    try { write(); }
    catch { // Quota: drop the oldest half and retry once instead of
      // wiping the whole cache (that made the next Play cold again).
      for (const k of keys.slice(20)) { delete all[k]; delete metaAll[k]; }
      try { write(); } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
}
// Warm the winning stream before Play: fetch the HLS manifest
// (or the first bytes of a file) through the same proxy URL the
// player will use, so DNS/TLS/CDN + the Rust proxy pool are hot
// and the first frame does not pay a cold connection. Best-effort,
// deduped per URL, body cancelled as soon as headers land.
const warmedStreams = new Set();
function warmStream(c) {
  const url = c?.url;
  if (!url || warmedStreams.has(url) || !/^https?:\/\//i.test(url)) return;
  warmedStreams.add(url);
  if (warmedStreams.size > 60) warmedStreams.clear();
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 3000);
    fetch(url, { signal: ctl.signal,
      headers: c.hls || /\.m3u8/i.test(url) ? {} : { Range: "bytes=0-65535" } })
      .then((r) => { clearTimeout(timer); r.body?.cancel?.().catch(() => {}); })
      .catch(() => clearTimeout(timer));
  } catch { /* warming is best-effort */ }
}
// v1.8.41: the entry is {url, host, provider, at} now; a plain URL
// string from an older build still reads back through the same
// normalizer, so an upgrade never loses the memory.
// v1.8.47: the bandwidth the last play actually measured. hls.js
// seeds its estimate from this, so the next play opens on a rendition
// whose first fragment fits instead of guessing from a fixed default.
const BW_KEY = "mivo.bw.v1";
// v1.8.72: the record is a short history of MEASUREMENTS. His 1.8.70 log
// seeded every play at 400kbps (the clamp floor) while the fragments it
// loaded measured 2689, 9668 and 7092kbps. The only writer that could put
// a floor value there was the estimate fallback - hls.js's estimate
// STARTS at the seed we pass in, so storing it wrote the seed back and
// pinned the next play to the floor. It is gone: a play that cannot
// measure keeps what it had.
const BW_WINDOW_MS = 6 * 3600 * 1000; // a measurement is good for six hours
const BW_MIN_SAMPLE_BYTES = 65536; // below this it is not a line sample
// v1.8.78: the samples live in MEMORY as well as in localStorage. His
// 1.8.77 log had `bw-read bps=0 n=0 ageMs=-1` for the whole session -
// nothing was ever stored, so every one of the twenty attempts seeded
// from the 500kbps default and the failover never saw what the failed
// attempt had measured. The memory copy survives a failover inside the
// session even when storage does not.
const BW_WEAK_CAP_BPS = 2000000; // a playlist transfer overstates a line
let bwMemorySamples = [];
const bwFromStorage = () => {
  try {
    const v = JSON.parse(localStorage.getItem(BW_KEY) || "null");
    // the <= 1.8.71 shape {bps, at} still reads back as one sample
    const list = Array.isArray(v?.samples) ? v.samples
      : (Number(v?.bps) > 0 ? [{ bps: Number(v.bps), at: Number(v.at) || 0 }] : []);
    return list.filter((s) => s && Number(s.bps) > 0
      && Date.now() - (Number(s.at) || 0) <= BW_WINDOW_MS);
  } catch { return []; }
};
const bwSampleList = () => {
  const mem = bwMemorySamples.filter((s) => s && Number(s.bps) > 0
    && Date.now() - (Number(s.at) || 0) <= BW_WINDOW_MS);
  if (mem.length) return mem;
  return bwFromStorage();
};
// v1.8.83 (D8): true when every sample we have is a weak (playlist)
// transfer. A weak sample overstates a line, so it gets a wider divisor
// than a real fragment measurement.
const bwWeakOnly = () => {
  const raw = bwSampleList();
  return raw.length > 0 && !raw.some((s) => !s.weak);
};
const bwSeedPool = (list) => {
  // a real fragment measurement always outranks a playlist transfer
  const strong = list.filter((s) => !s.weak);
  if (strong.length) return strong;
  return list.map((s) => ({ bps: Math.min(Number(s.bps) || 0, BW_WEAK_CAP_BPS),
    at: s.at }));
};
const rememberedBandwidth = (opts = {}) => {
  const raw = bwSampleList();
  const list = bwSeedPool(raw);
  const med = ORCH?.bwSampleMedian ? ORCH.bwSampleMedian(list) : 0;
  const newest = raw.length
    ? Math.max(...raw.map((s) => Number(s.at) || 0)) : 0;
  // v1.8.78: the ranking calls this per candidate, so the line is logged
  // only where it is evidence (the seed), not on every comparison.
  if (opts.log)
    logEvent(`bw-read bps=${med} n=${raw.length}`
      + ` weak=${raw.filter((s) => s.weak).length}`
      + ` src=${raw.length ? (bwMemorySamples.length ? "memory" : "storage") : "none"}`
      + ` ageMs=${newest ? Date.now() - newest : -1}`);
  return med;
};
const rememberBandwidth = (bps, src = "measured", opts = {}) => {
  const v = Math.round(Number(bps) || 0);
  if (!(v > 0)) return;
  const now = Date.now();
  const sample = { bps: v, at: now, weak: !!opts.weak };
  bwMemorySamples = ORCH?.bwSamplePush
    ? ORCH.bwSamplePush(bwMemorySamples, v, now, { windowMs: BW_WINDOW_MS })
    : bwMemorySamples.concat([sample]);
  if (opts.weak && bwMemorySamples.length)
    bwMemorySamples[bwMemorySamples.length - 1].weak = true;
  let persisted = 1;
  try {
    localStorage.setItem(BW_KEY,
      JSON.stringify({ v: 2, samples: bwMemorySamples }));
  } catch { persisted = 0; }
  logEvent(`bw-store bps=${v} src=${src} weak=${opts.weak ? 1 : 0}`
    + ` persisted=${persisted} n=${bwMemorySamples.length}`);
};
const rememberedEntry = (item, episode) => (settings.rememberSource
  ? (ORCH?.rememberedSourceEntry
    ? ORCH.rememberedSourceEntry(store("mivo.workingSource.v2", {})[workKey(item, episode)])
    : null)
  : null);
const rememberedSource = (item, episode) => rememberedEntry(item, episode)?.url || "";
// v1.8.47: a source that played this title recently, in the shape the
// player takes. Twelve hours is the window: past that a CDN URL is
// usually signed-out or the file re-packaged, and replaying it would
// cost a failed attempt instead of saving one.
const REMEMBERED_MAX_AGE = 12 * 3600 * 1000;
const rememberedCandidate = (item, episode) => {
  const e = rememberedEntry(item, episode);
  if (!e?.url) return null;
  if (!e.at || Date.now() - e.at > REMEMBERED_MAX_AGE) return null;
  const cand = { url: e.url, rawUrl: e.rawUrl || "",
    kind: e.kind || "direct", qualityNum: e.quality || 0,
    source: e.provider || "", audioLang: e.audioLang || "", remembered: true };
  if (!isPlayable(cand) || candidateExpired(cand)) return null;
  // v1.8.56: never replay a dub from memory. His complaint was landing
  // on a dubbed variant while the provider also had the original, and
  // the shortcut replays whatever played last time - including a dub.
  // The remembered stream is still tried first; it just has to go
  // through the normal hunt so ranking can prefer the original variant.
  if (audioKind(cand) !== "original") {
    logEvent(`remembered-skip reason=dub lang=${audioKind(cand)}`);
    return null;
  }
  return cand;
};
// v1.8.103 series server pin (his speed point): once a suitable
// foreign server plays an episode, reopening it or moving to the
// next episode goes to the SAME provider first instead of a full
// hunt from scratch. Identity only — provider + host family +
// quality/audio/subtitle choices, never a signed URL — persisted
// across sessions; the full hunt is the fallback on failure.
let sessionSeriesPin = null; // v1.8.133: in-session working server
const seriesPinOf = (item) => {
  try {
    const pin = store("mivo.seriesPin.v1", {})[item?.id]
      || (sessionSeriesPin?.itemId === item?.id ? sessionSeriesPin : null);
    if (!pin?.provider) return null;
    if (ORCH?.excludedPlaybackSource
        && ORCH.excludedPlaybackSource({ source: pin.provider,
          url: pin.host ? `https://${pin.host}/` : "" })) return null;
    // v1.8.132: a pin recorded as non-clean (or whose provider/host
    // now classifies dirty) is dropped, never auto-served.
    if (pin.cleanliness === "dirty") return null;
    if (window.MivoRanking?.cleanlinessOf
        && window.MivoRanking.cleanlinessOf({ source: pin.provider,
          referer: pin.host ? `https://${pin.host}/` : "" }) === "dirty")
      return null;
    return pin;
  } catch { return null; }
};
function rememberSeriesPin(item, episode, provider, rawUrl, cand) {
  if (!item?.id || !provider) return;
  // v1.8.133: pin the working server unless proven dirty. The
  // clean-only pin (v1.8.132) meant AniWatch-class unknown-clean
  // anime winners never pinned, so changing episode lost the
  // server that just played (his Firefly Wedding report). Pin is
  // ordering only; ranking still prefers clean over unknown.
  const pinCleanliness = cand ? cleanlinessOfCand(cand) : "unknown";
  if (pinCleanliness === "dirty") return;
  sessionSeriesPin = { itemId: item.id, provider,
    host: ORCH?.rememberHostOf ? ORCH.rememberHostOf(rawUrl || "") : "",
    cleanliness: pinCleanliness, at: Date.now() };
  try {
    const all = { ...store("mivo.seriesPin.v1", {}) };
    all[item.id] = { provider,
      host: ORCH?.rememberHostOf ? ORCH.rememberHostOf(rawUrl || "") : "",
      quality: Number(cand?.verifiedQuality || cand?.qualityNum
        || cand?.quality) || 0,
      audioLang: cand ? audioKind(cand) : "",
      cleanliness: pinCleanliness,
      subLang: settings.subLang || "",
      season: episode?.season ?? null, episode: episode?.episode ?? null,
      at: Date.now() };
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete all[k];
    localStorage.setItem("mivo.seriesPin.v1", JSON.stringify(all));
    logEvent(`series-pin saved provider=${provider} ep=${episode ? episode.season + "x" + episode.episode : "movie"}`);
  } catch { /* pin is an optimisation */ }
}
function rememberSource(item, episode, url, provider, rawUrl, cand) {
  rememberSeriesPin(item, episode, provider, rawUrl, cand);
  if (!settings.rememberSource) return;
  try {
    const all = { ...store("mivo.workingSource.v2", {}) };
    const prev = ORCH?.rememberedSourceEntry
      ? ORCH.rememberedSourceEntry(all[workKey(item, episode)]) : null;
    all[workKey(item, episode)] = {
      url,
      host: ORCH?.rememberHostOf ? ORCH.rememberHostOf(rawUrl || url) : "",
      provider: provider || prev?.provider || "",
      // v1.8.47: enough to replay it without searching again.
      rawUrl: rawUrl || prev?.rawUrl || "",
      kind: cand?.kind || prev?.kind || "direct",
      audioLang: cand ? audioKind(cand) : (prev?.audioLang || ""),
      quality: Number(cand?.verifiedQuality || cand?.qualityNum
        || cand?.quality) || prev?.quality || 0,
      at: Date.now() };
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 100))) delete all[k];
    localStorage.setItem("mivo.workingSource.v2", JSON.stringify(all));
  } catch { /* ignore */ }
}

// Remembered server reputation: extraction/playback success, speed
// and delivered quality decide which servers are tried first next
// time. Stats are local only and keyed by source + stream host, so
// a fast reliable server rises while flaky/slow ones sink — without
// ever overriding a chosen dub or a much higher quality stream.
const serverHost = (c) => {
  try { return new URL(c?.rawUrl || c?.url || "").hostname; } catch { return ""; }
};
const serverKey = (c) => ORCH?.canonicalServerKey
  ? ORCH.canonicalServerKey(c)
  : `${String(c?.source || c?.label || c?.name || "server").toLowerCase()}|${serverHost(c)}`;
// Cleanliness memory: the viewer's own frame verdict per
// provider+host ("picture is not clean" in the player), remembered
// so a logo/burned-subtitle source never leads again on any title.
// Identity is provider+host only, never a signed URL.
const cleanlinessKey = (c) =>
  `${String(c?.source || c?.label || c?.name || "server").trim().toLowerCase()}|${serverHost(c)}`;
const cleanlinessMemory = () => store("mivo.cleanliness.v1", {});
function rememberCleanliness(cand, verdict) {
  if (!cand || !["clean", "dirty"].includes(verdict)) return;
  cand.cleanliness = verdict;
  try {
    const mem = cleanlinessMemory();
    mem[cleanlinessKey(cand)] = verdict;
    const keys = Object.keys(mem);
    for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete mem[k];
    localStorage.setItem("mivo.cleanliness.v1", JSON.stringify(mem));
  } catch { /* memory is best-effort; ranking still demotes this session */ }
}
// Adaptive server memory v2 (v1.5.0): persistent, context-aware
// reputation (exact episode > content > type > protocol > quality
// scopes over the provider bucket), 14-day half-life decay, and
// no punishment for offline/user-cancelled failures. Legacy flat
// stats migrate once; identities are label+host only, never a
// signed URL. Pure model in orchestrator.js, unit-tested.
let serverMemoryCache = null;
function serverMemory() {
  if (serverMemoryCache) return serverMemoryCache;
  const raw = store("mivo.serverMemory.v2", null);
  const mem = ORCH?.migrateServerMemory
    ? ORCH.migrateServerMemory(raw || store("mivo.serverStats", {}))
    : { v: 2, servers: {}, scopes: {} };
  serverMemoryCache = mem;
  if (!raw && Object.keys(mem.servers).length) {
    try { localStorage.setItem("mivo.serverMemory.v2", JSON.stringify(mem));
      localStorage.removeItem("mivo.serverStats"); } catch { /* keep legacy */ }
  }
  return mem;
}
const memoryContext = (item, episode) => item ? {
  contentId: String(item.id || ""),
  episodeKey: episode ? episode.season + "x" + episode.episode : "",
  type: isLikelyAnime(item) ? "anime"
    : episode || item.media_type === "series" ? "series" : "movie",
} : {};
function recordServer(c, event, ms = null, ctx = null) {
  if (!c || !ORCH?.recordServerMemory) return;
  try {
    const context = ctx?.item ? memoryContext(ctx.item, ctx.episode)
      : ctx || (typeof playCtx !== "undefined" && playCtx
        ? memoryContext(playCtx.item, playCtx.episode) : {});
    const out = ORCH.recordServerMemory(serverMemory(), c, event,
      { ms, context, quality: qNum(c),
        online: typeof navigator === "undefined" || navigator.onLine !== false });
    if (!out.recorded) return;
    serverMemoryCache = out.memory;
    pulseObserve(c.source || c.provider || "server",
      c.host || c.url || "", /ok|stable/.test(event),
      Number.isFinite(ms) ? ms : null);
    localStorage.setItem("mivo.serverMemory.v2",
      JSON.stringify(out.memory));
  } catch { /* memory is best-effort, never blocks playback */ }
}
// Hunt measurement (v1.8.90): one counter record per native
// provider per hunt — queried/responded/matched/links/streams —
// into the same server memory. Measurement only: no ranking,
// tier or verified change reads these yet. Saves are debounced
// because a hunt settles dozens of providers in a burst.
let huntSaveTimer = null;
function recordHunt(name, outcome) {
  if (!name || !ORCH?.recordHuntMemory) return false;
  try {
    const out = ORCH.recordHuntMemory(serverMemory(), name, outcome,
      { online: typeof navigator === "undefined"
          || navigator.onLine !== false });
    if (!out.recorded) return false;
    serverMemoryCache = out.memory;
    pulseObserve(name, "", !!outcome.found);
    clearTimeout(huntSaveTimer);
    huntSaveTimer = setTimeout(() => {
      try { localStorage.setItem("mivo.serverMemory.v2",
        JSON.stringify(serverMemoryCache)); } catch { /* best-effort */ }
    }, 2000);
    return true;
  } catch { return false; /* measurement never blocks playback */ }
}
// MIVO PULSE (v1.8.118): rolling source-intelligence profiles,
// prep hit-rate and seek-to-frame samples, persisted bounded in
// mivo.pulse.v1 (provider label + host only, never a signed URL).
// Pure policy in pulse.js; this is only the store + wiring. Every
// write is best-effort and debounced: measurement never blocks Play.
let pulseCache = null, pulseSaveTimer = null;
function pulseState() {
  if (pulseCache) return pulseCache;
  let raw = null;
  try { raw = store("mivo.pulse.v1", null); } catch { raw = null; }
  pulseCache = PULSE ? PULSE.sanitizePulse(raw) : null;
  return pulseCache;
}
function pulseSave() {
  clearTimeout(pulseSaveTimer);
  pulseSaveTimer = setTimeout(() => {
    try { localStorage.setItem("mivo.pulse.v1",
      JSON.stringify(pulseCache)); } catch { /* best-effort */ }
  }, 1500);
}
function pulseObserve(provider, host, ok, latencyMs = null) {
  if (!PULSE || !provider) return;
  try {
    pulseCache = PULSE.recordObservation(pulseState(),
      { provider, host, ok, latencyMs });
    pulseSave();
  } catch { /* measurement never blocks playback */ }
}
// Connection warmup on Details: preconnect the pin host and the
// best-profile source hosts (bounded, save-data/slow-line aware in
// pulse.js) so DNS/TLS is already done when Play extracts. Links
// are replaced per page, never accumulated.
function pulseWarmup(pinHost = "") {
  if (!PULSE || !settings.prefetchSources) return;
  try {
    const origins = PULSE.warmupPlan({ state: pulseState(), pinHost,
      saveData: !!navigator.connection?.saveData,
      downlinkMbps: (rememberedBandwidth() / 1e6)
        || navigator.connection?.downlink || 0, limit: 4 });
    document.querySelectorAll("link[data-pulse-warmup]")
      .forEach((el) => el.remove());
    for (const origin of origins) {
      const link = document.createElement("link");
      link.rel = "preconnect"; link.href = origin;
      link.crossOrigin = "anonymous";
      link.dataset.pulseWarmup = "1";
      document.head.appendChild(link);
    }
    if (origins.length)
      logEvent(`pulse-warmup origins=${origins.length}`);
  } catch { /* warmup is an optimization, never a gate */ }
}
function pulseSummaryLog() {
  if (!PULSE) return;
  try {
    const ring = JSON.parse(localStorage.getItem("mivo-ttff") || "[]");
    logEvent("pulse-summary "
      + JSON.stringify(PULSE.summarize(pulseState(), ring)));
  } catch { /* diagnostics only */ }
}
// Burned-brand memory (v1.8.74): which STREAMS carry a site's mark
// burned into the picture. Requirement 1 is that the video is clean,
// and it outranks quality. The model is pure (ORCH.brandSignal /
// ORCH.recordBrandVerdict); this is only the store, keyed per stream
// identity (host + path hash + audio kind + height), so a branded dub
// and a clean original of the same provider never share a verdict.
let brandMemoryCache = null;
function brandMemory() {
  if (brandMemoryCache) return brandMemoryCache;
  let raw = null;
  try { raw = store("mivo.brandMemory.v1", null); } catch { raw = null; }
  brandMemoryCache = raw && raw.streams
    ? raw : { v: ORCH?.BRAND_MEMORY_VERSION || 1, streams: {} };
  return brandMemoryCache;
}
function saveBrandMemory(mem) {
  brandMemoryCache = mem;
  try { localStorage.setItem("mivo.brandMemory.v1", JSON.stringify(mem)); }
  catch { /* memory is best-effort, never blocks playback */ }
}
const brandSignalOf = (c) => ORCH?.brandSignal
  ? ORCH.brandSignal(c, brandMemory())
  : { branded: false, strength: null, why: [] };
function recordBrand(c, verdict, opts = {}) {
  if (!ORCH?.recordBrandVerdict || !c) return null;
  try {
    const next = ORCH.recordBrandVerdict(brandMemory(), c, verdict, opts);
    saveBrandMemory(next);
    logEvent(`brand ${verdict} strength=${opts.strength || "label"}`
      + ` token=${opts.token || "?"} provider=${c.source || c.label || "?"}`
      + ` audio=${c.audioLang || "original"} q=${qNum(c) || "?"}`);
    return next;
  } catch { return null; }
}
// Burned-in subtitle memory (item 7, v1.8.77): which STREAMS have
// subtitles baked into the picture. Keyed like the brand memory, per
// stream identity, so a hardsubbed dub and a clean original of one
// provider stay apart. Detection only for now: the demotion is gated
// behind settings.hardsubDemote until the thresholds are validated on
// real files.
let hardsubMemoryCache = null;
function hardsubMemory() {
  if (hardsubMemoryCache) return hardsubMemoryCache;
  let raw = null;
  try { raw = store("mivo.hardsubMemory.v1", null); } catch { raw = null; }
  hardsubMemoryCache = raw && raw.streams ? raw : { v: 1, streams: {} };
  return hardsubMemoryCache;
}
function recordHardsub(candidate, verdict, evidence = {}) {
  if (!ORCH?.streamIdentity || !candidate) return null;
  try {
    const mem = hardsubMemory();
    const key = ORCH.streamIdentity(candidate);
    const next = { ...mem, streams: { ...mem.streams,
      [key]: { verdict, at: Date.now(), ...evidence } } };
    hardsubMemoryCache = next;
    localStorage.setItem("mivo.hardsubMemory.v1", JSON.stringify(next));
    logEvent(`hardsub ${verdict} reason=${evidence.reason || "-"}`
      + ` samples=${evidence.samples ?? "-"} watched=${evidence.watched ?? "-"}`
      + ` offs=${evidence.offTransitions ?? "-"} costMs=${evidence.costMs ?? "-"}`
      + ` provider=${candidate.source || candidate.label || "?"}`
      + ` audio=${candidate.audioLang || "original"} q=${qNum(candidate) || "?"}`);
    return next;
  } catch { return null; }
}
const hardsubOf = (candidate) => {
  // Demotion is OFF until real-file validation; the verdict is still
  // recorded so the evidence exists either way.
  if (!settings.hardsubDemote || !ORCH?.streamIdentity || !candidate) return null;
  try {
    const rec = hardsubMemory().streams?.[ORCH.streamIdentity(candidate)];
    return rec && rec.verdict === "hardsubbed" ? rec : null;
  } catch { return null; }
};
// One look at the lower band of the VIDEO ELEMENT. Never the page: our
// subtitle cues are an HTML text layer above the element and every
// control is DOM, so none of it is in these pixels.
function sampleHardsubBand(video) {
  if (!video || !video.videoWidth || video.readyState < 2) return null;
  const w = video.videoWidth, h = video.videoHeight;
  const box = ORCH?.hardsubBandBox ? ORCH.hardsubBandBox(w, h) : null;
  if (!box) return null;
  const t0 = (performance?.now?.() || Date.now());
  const sw = 360, sh = Math.max(8, Math.round(box.h * (sw / box.w)));
  const canvas = brandCanvas(sw, sh);
  if (!canvas) return null;
  let data = null;
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(video, box.x, box.y, box.w, box.h, 0, 0, sw, sh);
    data = ctx.getImageData(0, 0, sw, sh).data;
  } catch { return null; } // tainted: unknown, never clean
  const luma = new Float32Array(sw * sh);
  for (let i = 0, p = 0; i < data.length; i += 4, p++)
    luma[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  const sample = ORCH?.hardsubSample ? ORCH.hardsubSample(luma, sw, sh) : null;
  if (!sample) return null;
  sample.cost = (performance?.now?.() || Date.now()) - t0;
  return sample;
}
function startHardsubAudit(video, candidate, opts = {}) {
  if (settings.hardsubAudit === false || !ORCH?.hardsubVerdict || !video || !candidate)
    return () => {};
  const samples = [];
  let stopped = false, timer = null, totalCost = 0;
  const t0 = Date.now();
  const stop = () => {
    stopped = true;
    if (timer) clearInterval(timer);
    timer = null;
    brandAuditStops.delete(stop);
  };
  brandAuditStops.add(stop);
  const tick = () => {
    if (stopped || !document.body.contains(video)) return stop();
    // Only real playback counts: a paused or seeking video is not
    // dialogue, and sampling it would poison the cadence.
    if (video.paused || video.seeking || video.readyState < 2) return;
    const sample = sampleHardsubBand(video);
    if (!sample) return stop(); // tainted or unreadable: unknown
    totalCost += sample.cost || 0;
    samples.push({ at: Date.now() - t0, present: sample.present,
      ink: sample.ink, components: sample.components,
      box: sample.box, sig: sample.sig });
    if (samples.length > 60) samples.shift();
    const verdict = ORCH.hardsubVerdict(samples);
    if (verdict.verdict === "hardsubbed" || verdict.verdict === "clean") {
      const evidence = { reason: verdict.reason, samples: verdict.samples,
        watched: Math.round(verdict.watched || 0),
        offTransitions: verdict.offTransitions ?? 0,
        presentRatio: verdict.presentRatio ?? 0,
        costMs: Math.round(totalCost) };
      recordHardsub(candidate, verdict.verdict, evidence);
      if (verdict.verdict === "hardsubbed") opts.onHardsubbed?.(candidate);
      stop();
    }
  };
  timer = setInterval(tick, ORCH.HARDSUB?.sampleMs || 1500);
  return stop;
}

// Corner auditor (v1.8.74, stage B): the pixel half of the brand
// model. Runs only after the first frame is up, never in front of it,
// and every failure path is "unknown" - never clean, never branded.
// Cost is bounded: four native-resolution corner crops plus one 32x18
// downscale per sample, six samples at most, cancelled on close.
const BRAND_AUDIT_TIMES = [600, 3000, 90000, 600000];
let brandAuditStops = new Set();
const brandAuditOn = () => settings.brandAudit !== false;
// Evidence for the release pack: the crops the verdict was taken from.
// Capped, in memory; the disk copy is written by the evidence export.
const brandEvidenceLog = [];
function brandEvidenceAdd(rec) {
  try {
    brandEvidenceLog.push(rec);
    if (brandEvidenceLog.length > 12) brandEvidenceLog.shift();
    window.__mivoBrandEvidence = brandEvidenceLog;
    // The crop and its record go to <app_data>/brand-evidence/ so the
    // release pack carries what the check saw, not a verdict object.
    if (invoke) {
      const name = `${new Date().toISOString().replace(/[:.]/g, "-")}`
        + `-${rec.stream || "stream"}-${rec.audio || "original"}-${rec.height || "na"}`;
      invoke("save_brand_evidence", { name, json: JSON.stringify(rec),
        pngBase64: rec.crop || null }).catch(() => {});
    }
  } catch { /* evidence is best-effort */ }
}
function brandCanvas(w, h) {
  try {
    const c = document.createElement("canvas");
    c.width = Math.max(1, w); c.height = Math.max(1, h);
    return c;
  } catch { return null; }
}
// One look at the picture, ONE readback. Draws the whole frame once at
// a bounded width, reads it once, and cuts the corners out of that
// single buffer in JS. The first version drew five canvases and read
// five times per sample, which cost ~200ms a sample on his machine
// (his log, 2026-12-18) - the draw and the readback, not the analysis.
// Costs are returned separately so the next log says which part is
// which instead of us guessing.
const BRAND_FRAME_MAX_W = 1280;
const BRAND_SAMPLE_ORDER = ["TL", "TR", "BL", "BR"];
function sampleBrandFrame(video, cornerName) {
  if (!video || !video.videoWidth || video.readyState < 2) return null;
  const t0 = (performance?.now?.() || Date.now());
  const vw = video.videoWidth, vh = video.videoHeight;
  const scale = Math.min(1, BRAND_FRAME_MAX_W / vw);
  const cw = Math.max(2, Math.round(vw * scale));
  const ch = Math.max(2, Math.round(vh * scale));
  const canvas = brandFrameCanvas(cw, ch);
  if (!canvas) return null;
  let data = null;
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, vw, vh, 0, 0, cw, ch);
  } catch { return null; } // tainted: unknown, never clean
  const tDraw = (performance?.now?.() || Date.now());
  try {
    data = canvas.getContext("2d", { willReadFrequently: true })
      .getImageData(0, 0, cw, ch).data;
  } catch { return null; }
  const tRead = (performance?.now?.() || Date.now());
  // Luma once, for everything: the band, the motion grid, the corners.
  const luma = new Float32Array(cw * ch);
  for (let i = 0, p = 0; i < data.length; i += 4, p++)
    luma[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  const sw = 32, sh = 18;
  const rowLuma = new Array(sh).fill(0);
  const small = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y++) {
    let rowSum = 0;
    for (let x = 0; x < sw; x++) {
      const sy = Math.min(ch - 1, Math.floor((y + 0.5) * ch / sh));
      const sx = Math.min(cw - 1, Math.floor((x + 0.5) * cw / sw));
      const v = luma[sy * cw + sx];
      small[y * sw + x] = v;
      rowSum += v;
    }
    rowLuma[y] = rowSum / sw;
  }
  const bandSmall = ORCH?.pictureBand ? ORCH.pictureBand(rowLuma) : { top: 0, bot: sh - 1 };
  const sy2 = ch / sh;
  const band = { top: Math.round(bandSmall.top * sy2),
    bot: Math.round(bandSmall.bot * sy2) };
  const boxes = ORCH?.cornerBoxes ? ORCH.cornerBoxes(cw, ch, band) : null;
  if (!boxes) return null;
  const box = boxes[cornerName];
  if (!box) return null;
  const corner = { w: box.w, h: box.h, luma: new Float32Array(box.w * box.h) };
  for (let y = 0; y < box.h; y++) {
    const src = (box.y + y) * cw + box.x;
    corner.luma.set(luma.subarray(src, src + box.w), y * box.w);
  }
  const tAnalyse = (performance?.now?.() || Date.now());
  return {
    corner, small,
    costs: { draw: Math.round(tDraw - t0), read: Math.round(tRead - tDraw),
      analyse: Math.round(tAnalyse - tRead) },
  };
}
// One canvas for the whole audit: allocating a fresh canvas per sample
// was part of the 200ms.
let brandFrameCanvasEl = null;
let brandFrameCanvasSize = "";
function brandFrameCanvas(w, h) {
  const size = `${w}x${h}`;
  try {
    if (!brandFrameCanvasEl) brandFrameCanvasEl = document.createElement("canvas");
    if (brandFrameCanvasSize !== size) {
      brandFrameCanvasEl.width = w;
      brandFrameCanvasEl.height = h;
      brandFrameCanvasSize = size;
    }
    return brandFrameCanvasEl;
  } catch { return null; }
}
// Is the player within 2s of the buffered edge? Then the segment it is
// waiting for owns the connection and the check must not compete.
function nearBufferEdge(video, marginSec = 2) {
  try {
    const t = video.currentTime;
    const ranges = video.buffered;
    for (let i = 0; i < ranges.length; i++) {
      if (t >= ranges.start(i) - 0.25 && t <= ranges.end(i)) {
        return (ranges.end(i) - t) < marginSec;
      }
    }
    return true; // nothing buffered ahead: do not compete
  } catch { return true; }
}
function startBrandAudit(video, candidate, opts = {}) {
  if (!brandAuditOn() || !ORCH?.auditBrand || !video || !candidate) return () => {};
  // One corner per tick: the same work spread out, so no single slice
  // blocks the main thread for long enough to be seen.
  const series = { TL: [], TR: [], BL: [], BR: [] };
  const cost = { draw: 0, read: 0, analyse: 0, total: 0, samples: 0 };
  let stopped = false, turn = 0, timer = null, prevSmall = null;
  const t0 = Date.now();
  const stop = () => {
    stopped = true;
    if (timer) { clearTimeout(timer); timer = null; }
    brandAuditStops.delete(stop);
  };
  brandAuditStops.add(stop);
  const finish = (verdict, evidence, corner) => {
    const ev = { ...evidence, corner, costMs: Math.round(cost.total),
      costBreakdown: { draw: cost.draw, read: cost.read, analyse: cost.analyse },
      samples: cost.samples };
    brandEvidenceAdd(ev);
    recordBrand(candidate, verdict === "branded" ? "branded" : "clean",
      { strength: "pixels", token: candidate.source || candidate.label,
        evidence: { at: ev.at, corner: ev.corner, cluster: ev.cluster } });
    // Kept as the total so his older logs stay comparable, with the
    // three parts beside it so the next one says which part it is.
    logEvent(`brand-audit verdict=${verdict} reason=${ev.reason}`
      + ` corner=${corner} cluster=${ev.cluster ?? "-"} samples=${cost.samples}`
      + ` costMs=${Math.round(cost.total)} draw=${cost.draw} read=${cost.read}`
      + ` analyse=${cost.analyse}`
      + ` provider=${candidate.source || candidate.label || "?"}`
      + ` audio=${candidate.audioLang || "original"} q=${qNum(candidate) || "?"}`);
    if (verdict === "branded" && !opts.noSwitch && playCtx
      && playCtx.candidates?.length > 1)
      opts.onBranded?.(candidate);
    stop();
  };
  const schedule = (ms) => {
    if (stopped) return;
    timer = setTimeout(() => {
      timer = null;
      // Yield to playback: the analysis runs when the main thread is
      // free, never in the middle of a frame that is trying to play.
      if (typeof idleMain === "function") idleMain(tick, 250);
      else tick();
    }, ms);
  };
  const tick = () => {
    if (stopped || !document.body.contains(video)) return stop();
    if (video.readyState < 2 || video.videoWidth < 2) return schedule(1200);
    // The segment the player is waiting for owns the connection.
    if (nearBufferEdge(video)) return schedule(1200);
    const cornerName = BRAND_SAMPLE_ORDER[turn % BRAND_SAMPLE_ORDER.length];
    turn++;
    const look = sampleBrandFrame(video, cornerName);
    if (!look) return stop(); // tainted or unreadable: unknown
    cost.draw += look.costs.draw; cost.read += look.costs.read;
    cost.analyse += look.costs.analyse;
    cost.samples++;
    let motion = 1;
    if (prevSmall) {
      let changed = 0;
      for (let i = 0; i < look.small.length; i++)
        if (Math.abs(look.small[i] - prevSmall[i]) > 12) changed++;
      motion = changed / look.small.length;
    }
    prevSmall = look.small;
    series[cornerName].push({ at: Date.now() - t0, motion,
      corners: { [cornerName]: look.corner } });
    cost.total = cost.draw + cost.read + cost.analyse;
    // Judge each corner on its own series: one look at a time, so a
    // corner is only judged once it has enough of its own samples.
    const v = ORCH.auditBrand(series[cornerName]);
    if (v.verdict === "branded")
      return finish("branded", { at: new Date().toISOString(), verdict: "branded",
        reason: v.reason, cluster: v.cluster ?? null, baselineMs: v.baseline ?? null,
        edgePx: v.edgePx ?? null }, cornerName);
    const all = BRAND_SAMPLE_ORDER.every((c) => {
      const each = ORCH.auditBrand(series[c]);
      return each.verdict === "clean";
    });
    if (all) {
      const any = BRAND_SAMPLE_ORDER.map((c) => ({ c, v: ORCH.auditBrand(series[c]) }))
        .sort((a, b) => (b.v.cluster ?? 0) - (a.v.cluster ?? 0))[0];
      return finish("clean", { at: new Date().toISOString(), verdict: "clean",
        reason: "no-mark-over-long-baseline", cluster: any.v.cluster ?? 0,
        baselineMs: any.v.baseline ?? null, edgePx: any.v.edgePx ?? null }, any.c);
    }
    schedule(BRAND_AUDIT_TICK_MS);
  };
  schedule(BRAND_AUDIT_TIMES[0]);
  return stop;
}
const BRAND_AUDIT_TICK_MS = 1500;
function serverScore(c, ctx = null) {
  if (!ORCH?.serverReliability) return 0;
  const context = ctx?.item ? memoryContext(ctx.item, ctx.episode)
    : ctx || (typeof playCtx !== "undefined" && playCtx
      ? memoryContext(playCtx.item, playCtx.episode) : {});
  let score = ORCH.serverReliability(serverMemory(), c, context).score;
  // Pulse wiring (v1.8.122): rolling source profiles were recorded
  // and logged but never reordered anything — Pulse's core promise
  // unplugged. Bounded bonus (+-60 against reliability's +-180):
  // a proven-fast source leads equals, a cooling-down source sinks,
  // but Pulse alone never outranks cleanliness/quality tiers and
  // never bans a source (foreign pool must not starve).
  try {
    if (PULSE?.profileScore) {
      const key = String(c?.source || c?.label || "").toLowerCase().trim()
        + "|" + PULSE.hostOf(serverHost(c));
      // Hunt observations key provider-only ("name|"); fall back to
      // them so hunt evidence actually ranks (v1.8.123).
      const prof = pulseState()?.profiles?.[key]
        || pulseState()?.profiles?.[String(c?.source || c?.label || "").toLowerCase().trim() + "|"];
      if (prof && (prof.ok + prof.fail) >= 2)
        score += Math.round((PULSE.profileScore(prof) - 0.5) * 120);
    }
  } catch { /* ranking never blocks on measurement */ }
  return score;
}
const serverNameScore = (name, ctx = null) => ORCH?.providerReliability
  ? ORCH.providerReliability(serverMemory(), name,
      ctx?.item ? memoryContext(ctx.item, ctx.episode) : ctx || {}).score
  : 0;
// Aggregate playback metrics (v1.6.5), local only: real session
// outcomes (confirmed at first `playing`, never at URL return),
// cache hit/miss, failover recovery, extraction outcomes, median
// TTFF. Pure model in orchestrator.js; persisted versioned.
let playbackMetricsCache = null;
function recordPlaybackMetric(event, data = {}) {
  if (!ORCH?.recordPlaybackMetric) return;
  try {
    if (!playbackMetricsCache)
      playbackMetricsCache = store("mivo.playbackMetrics.v1", null);
    playbackMetricsCache = ORCH.recordPlaybackMetric(
      playbackMetricsCache, event, data);
    localStorage.setItem("mivo.playbackMetrics.v1",
      JSON.stringify(playbackMetricsCache));
    if (event === "confirmed" || event === "failed"
        || event === "no-source")
      phaseLog("playback-metrics " + JSON.stringify(
        ORCH.summarizePlaybackMetrics(playbackMetricsCache)));
  } catch { /* metrics never block playback */ }
}
// One PlaybackSession per Play, created at Play time (state
// "discovering") instead of lazily at first candidate, so the
// unified state machine covers discovery too.
function newPlaySession(item, episode) {
  if (!ORCH?.PlaybackSession) return null;
  return new ORCH.PlaybackSession(
    ORCH.canonicalEpisodeId(item, episode),
    { maxAttempts: 20, qualityCap: prefQ(),
      preferredAudio: settings.dubLang || "original" });
}
// Ranking policy lives in ranking.js (loaded before this file).
const { rankCandidates: rankCandidatesWith } = window.MivoRanking.createRanking({
  visible: (list) => visibleCandidates(list),
  isNonTransientFailure: ORCH?.isNonTransientFailure
    ? (category) => ORCH.isNonTransientFailure(category) : null,
  qScore: (c) => qScore(c),
  qNum: (c) => qNum(c),
  // v1.8.48: the bandwidth the last play measured, so a direct MP4
  // only jumps ahead of HLS when the line can actually carry it.
  bwBps: () => rememberedBandwidth(),
  serverScore: (c, ctx) => serverScore(c, ctx),
  // v1.8.74: a confirmed branded stream never leads a clean one.
  brandOf: (c) => brandSignalOf(c),
  // Item 7, gated: off until the thresholds are validated on real
  // files, so detection records but cannot reorder yet.
  hardsubOf: (c) => hardsubOf(c),
  dubMatch: (c, lang) => dubMatch(c, lang),
  audioKind: (c) => audioKind(c),
  formatPenalty: ORCH?.formatPenalty ? (url) => ORCH.formatPenalty(url) : null,
  interleaveByHost: ORCH?.interleaveByHost
    ? (list, hostOf) => ORCH.interleaveByHost(list, hostOf) : null,
  hostOf: (c) => serverHost(c),
  // v1.8.53: the foreign-first order is a preference, not a law. It was
  // a forced default and his app stopped playing; now it is a setting
  // (off by default) and ranking falls back to quality, reputation and
  // the measured winner, which is the order that actually produced
  // playing streams.
  groupRank: (name) => (settings.providerOrder === "foreign-first"
    && window.MivoRanking?.groupRank
    ? window.MivoRanking.groupRank(name) : 0),
});
const rankCandidates = (list, preferred = "", ctx = null) =>
  rankCandidatesWith(
    window.MivoRanking?.applyCleanlinessMemory
      ? window.MivoRanking.applyCleanlinessMemory(
          list, cleanlinessMemory(), cleanlinessKey)
      : list,
    preferred, ctx, settings.dubLang);
// v1.8.45: a real dub search for the title being played.
// The dub queries used to ride at the END of each provider's background
// query list, where a provider that had already opened five pages never
// reached them, and the hunt stops its foreground at the first stream -
// so a title's dubs were only ever found by luck and the player's
// Audio/Dubbing list could offer nothing but the original. This is its
// own bounded pass: its own query list (ORCH.dubQueries), its own
// provider and plugin budget, its own deadline, and it waits for the
// same buffer cushion the enrichment gate uses so it never competes with
// the stream that is playing. A late find publishes into the cache and
// the open panel, so the dub appears without a restart.
const dubHunts = new Map(); // workKey -> { promise, run }
let refreshAudioPanel = null; // set by the player: repaints Audio/Dubbing
function huntDubs(item, episode, opts = {}) {
  if (!invoke || !item?.id || !allowedContent(item)) return Promise.resolve([]);
  const key = workKey(item, episode);
  const existing = dubHunts.get(key);
  if (existing) return existing.promise;
  const lang = opts.lang || (settings.dubLang !== "original" ? settings.dubLang : "ar");
  const run = { startedAt: Date.now(), abandoned: false, found: 0, lang,
    queries: ORCH?.dubQueries
      ? ORCH.dubQueries({ title: item.title, lang })
      : [`${item.title} مدبلج`] };
  const promise = (async () => {
    const cap = Math.max(15000, Math.min(45000, settings.sourceTimeoutSec * 4000));
    const deadline = run.startedAt + cap;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const out = [], seen = new Set();
    const over = () => run.abandoned || Date.now() > deadline;
    // Same rule as the enrichment gate: while the stream that is
    // playing has no real buffer, the dub pass waits instead of
    // taking the line.
    const cushionWait = async () => {
      while (!over() && !playbackBufferCushion()) await sleep(400);
    };
    const push = (c) => {
      if (!c || !isPlayable(c)) return;
      const u = candidateRaw(c).url || c.url;
      if (!u || seen.has(u)) return;
      seen.add(u); out.push(c);
    };
    const collectLinks = async (links, label, sourceLang) => {
      let embeds = 0;
      for (const l of links || []) {
        if (l.kind !== "embed") {
          push(directCandidate(l, { native: true, label, source: label,
            title: item.title, order: 2, sourceLang }));
          continue;
        }
        if (embeds++ >= 4 || over()) continue; // bounded extraction
        await cushionWait();
        if (over()) return;
        try {
          const direct = await withTimeout(invoke("extract_stream",
            { url: l.url, provider: label }),
            Math.min(9000, Math.max(5000, settings.sourceTimeoutSec * 2200)));
          for (const d of (direct || []).filter((x) => x.kind !== "embed"))
            push(directCandidate(d, { native: true, label, source: label,
              title: item.title, order: 2, sourceLang }));
        } catch { /* this embed contributes nothing */ }
      }
    };
    const target = huntTargetOf(item, episode);
    // A dub search looks where dubs live: providers in the dub's own
    // language first (measured 2026-12-18: Akwam answers "Up مدبلج" in
    // 7.0s with 24 dub-marked rows), then the rest by name fit.
    // v1.8.99: generalize the clean HLS anime dub to every
    // anime. Foreign anime sources carry the dub as a track on
    // the same page (Miruro ssub+dub, Anikoto/HiAnime dub
    // servers), so for anime they lead this pass with the plain
    // title query — Arabic dub words never match their index,
    // and the language sort used to bury them past the slice.
    const animeDub = isLikelyAnime(item);
    if (animeDub) {
      const plain = ORCH?.huntTitleQueries
        ? ORCH.huntTitleQueries(item.title,
            { season: target.season, episode: episode?.episode,
              episodeName: episode?.name || null })
        : [item.title];
      run.queries = [...new Set([...plain.slice(0, 2),
        ...run.queries])];
    }
    const dubProviders = NATIVE_PROVIDERS
      .filter((x) => allowedPlugin(x) && providerEnabled(x.internalName)
        && extState()[x.internalName] !== false)
      .sort((a, b) => ((animeDub && b.animeOnly) - (animeDub && a.animeOnly))
        || ((b.language === lang) - (a.language === lang))
        || (serverNameScore(b.name, { item, episode })
          - serverNameScore(a.name, { item, episode })))
      .slice(0, animeDub ? 8 : 6);
    for (const prov of dubProviders) {
      if (over() || out.length >= 4) break;
      for (const q of run.queries) {
        if (over() || out.length >= 4) break;
        await cushionWait();
        if (over()) break;
        let results = null;
        try { results = await withTimeout(invoke("provider_search",
          { provider: prov.internalName, query: q }),
          Math.min(9000, Math.max(4000, settings.sourceTimeoutSec * 1200))); } catch { /* none */ }
        const picks = (visibleCandidates(results || [])).map((r) => ({
          r, score: ORCH?.resultMatchScore
            ? ORCH.resultMatchScore([item.title], [r.title,
                ORCH?.resultSlugTitle ? ORCH.resultSlugTitle(r.url) : ""],
              { year: item.year, season: target.season,
                movie: !episode,
                anime: isLikelyAnime(item),
                episodeName: episode?.name || null,
                episode: episode?.episode ?? null })
            : 1 })).filter((x) => x.score >= 4)
          .sort((a, b) => b.score - a.score).slice(0, 2);
        for (const pick of picks) {
          if (over()) break;
          await cushionWait();
          if (over()) break;
          let links = null;
          try { links = await withTimeout(invoke("provider_links",
            { provider: prov.internalName, url: pick.r.url,
              season: target.season, episode: episode?.episode ?? null,
              altEpisode: target.altEpisodes[0] ?? null }),
            Math.min(9000, Math.max(5000, settings.sourceTimeoutSec * 2200))); } catch { /* none */ }
          await collectLinks(links, prov.name, prov.language);
        }
      }
    }
    // Arabic dubs mostly live in the repository plugins, so they get a
    // small explicit budget too - only when the curated lanes found
    // nothing, and only real domains.
    if (!out.length && !over()) {
      const plan = ORCH?.planExtensionHunt
        ? ORCH.planExtensionHunt(engineExtensions(item), domainHealth(), {})
        : { run: engineExtensions(item) };
      const exts = (plan.run || []).filter((x) => x.domain).slice(0, 8);
      for (const ext of exts) {
        if (over() || out.length) break;
        for (const q of run.queries.slice(0, 2)) {
          if (over() || out.length) break;
          await cushionWait();
          if (over()) break;
          let results = null;
          try { results = await withTimeout(invoke("provider_search_ext",
            { internal: ext.internalName, iconUrl: ext.iconUrl || null,
              domain: ext.domain, query: q }),
            Math.min(8000, Math.max(3500, settings.sourceTimeoutSec * 1000))); } catch { /* none */ }
          const picks = visibleCandidates(results || []).map((r) => ({
            r, score: ORCH?.resultMatchScore
              ? ORCH.resultMatchScore([item.title], [r.title,
                  ORCH?.resultSlugTitle ? ORCH.resultSlugTitle(r.url) : ""],
                { year: item.year, season: target.season,
                  movie: !episode,
                  anime: isLikelyAnime(item),
                  episodeName: episode?.name || null,
                  episode: episode?.episode ?? null })
              : 1 })).filter((x) => x.score >= 4)
            .sort((a, b) => b.score - a.score).slice(0, 2);
          for (const { r: pick } of picks) {
            if (over()) break;
            let links = null;
            try { links = await withTimeout(invoke("provider_links_ext",
              { internal: ext.internalName, url: pick.url,
                season: target.season, episode: episode?.episode ?? null,
                altEpisode: target.altEpisodes[0] ?? null }),
              Math.min(9000, Math.max(5000, settings.sourceTimeoutSec * 2200))); } catch { /* none */ }
            await collectLinks(links, ext.name, ext.language);
          }
        }
      }
    }
    // Only dubs are useful here: the original was already found by the
    // hunt, and re-finding it must not be published as a dub result.
    const dubs = out.filter((c) => audioKind(c) !== "original");
    run.found = dubs.length;
    if (dubs.length) publishDubs(item, episode, dubs);
    phaseLog(`dub-hunt lang=${run.lang} queries=${run.queries.length}`
      + ` ms=${Date.now() - run.startedAt} found=${dubs.length}`);
    return dubs;
  })().catch(() => []).finally(() => { dubHunts.delete(key); });
  dubHunts.set(key, { promise, run });
  return promise;
}
// A dub found late is merged into the same candidate list the player is
// already using, persisted, and painted - no restart, no second list.
// Adopt a republished candidate list without corrupting the
// playing index: match the current candidate by identity, and if
// the new list dropped it, keep it inserted at its old position so
// idx always points at the candidate actually playing.
function adoptCandidateList(list) {
  if (!playCtx) return list;
  const cur = playCtx.candidates[playCtx.idx];
  if (!cur) { playCtx.candidates = list; return list; }
  const idOf = (c) => ORCH?.sourceIdentity ? ORCH.sourceIdentity(c) : c?.url;
  const curId = idOf(cur);
  let ni = list.findIndex((c) => c === cur || c.url === cur.url
    || (curId && idOf(c) === curId));
  if (ni < 0) {
    ni = Math.min(playCtx.idx, list.length);
    list = [...list.slice(0, ni), cur, ...list.slice(ni)];
  }
  playCtx.candidates = list;
  playCtx.idx = ni;
  return list;
}
function publishDubs(item, episode, dubs) {
  const key = workKey(item, episode);
  const cur = candidateCache.get(key);
  const merged = rankCandidates(
    visibleCandidates([...(cur?.candidates || []), ...dubs]),
    rememberedSource(item, episode), { item, episode });
  // Keep the original cache timestamp: a dub merge is not a fresh
  // hunt and must not extend the signed URLs' freshness window.
  candidateCache.set(key, { candidates: merged, run: cur?.run,
    at: cur?.at || Date.now() });
  persistCandidates(key, merged);
  if (playCtx && workKey(playCtx.item, playCtx.episode) === key)
    adoptCandidateList(merged);
  refreshCandidateSheet();
  refreshAudioPanel?.();
}
// Per-source status for the current/last Play run, so the Sources
// sheet can show every plugin that was considered and what happened.
let lastSourceRun = null;
let sheetRefreshAt = 0;
function refreshCandidateSheet() {
  const now = Date.now();
  if (now - sheetRefreshAt < 600) return;
  sheetRefreshAt = now;
  if ($("#src-body") && playCtx) openCandidateSheet();
}
const inflightCandidates = new Map();
// v1.8.25 prepared playback: one preparation per exact
// title+episode identity, generation-guarded so stale probe
// results from a previous page/episode can never land.
const preparations = new Map();
let prepGen = 0;
// v1.8.88: one global probe slot became a map. The page prepares the next
// episode while the current one is still being prepared, and a single flag
// made the second preparation wait for the first, so its readiness was
// measured from a probe that had nothing to do with it. Three may probe at
// once, a slot is released by its own bound, and a slot held past the bound
// is reclaimed by whoever asks next.
const prepProbeSlots = new Map(); // work key -> takenAt (ms)
const PREP_PROBE_MAX = 3;
const PREP_PROBE_BOUND_MS = 4000;
function prepProbeTake(key) {
  const now = Date.now();
  for (const [k, at] of [...prepProbeSlots]) {
    const held = now - at;
    if (held >= PREP_PROBE_BOUND_MS) {
      prepProbeSlots.delete(k);
      logEvent(`prep-probe-slot-stale work=${String(k).slice(0, 40)}`
        + ` heldMs=${held}`);
    }
  }
  if (prepProbeSlots.has(key)) return false; // this work is already probing
  if (prepProbeSlots.size >= PREP_PROBE_MAX) return false;
  prepProbeSlots.set(key, now);
  return true;
}
function prepProbeRelease(key) { prepProbeSlots.delete(key); }
// Runs stay joinable after their first candidate returns: if that
// candidate dies, failover waits for late finds from THIS hunt
// instead of launching a duplicate full hunt beside it.
const activeCandidateRuns = new Map();
// v1.8.71: one fresh hunt per work. His log had six identical
// `fresh-hunt candidates=1 new=0` lines stamped at the same
// millisecond - six sessions for the same title each running their
// own deep hunt, which is the duplicate-hunt contention the join
// above was added to avoid, one level up.
const freshHuntRuns = new Map();
// One hunt per title+episode at a time: Details prefetch and Play
// share it, so pressing Play mid-prefetch waits only for what's left.
function collectCandidates(item, episode, opts = {}) {
  if (!allowedContent(item)) return Promise.resolve([]);
  const key = workKey(item, episode);
  const existing = inflightCandidates.get(key);
  if (existing) {
    if (opts.timing) existing.run.timing = opts.timing;
    if (opts.playToken) existing.run.claimedToken = opts.playToken;
    if (!opts.background) { // Play/download claims the hunt
      existing.run.background = false;
      existing.run.abandoned = false;
    }
    if (opts.onProgress) {
      existing.run.onProgress = opts.onProgress;
      // Play pressed mid-prefetch: the hunt gets a fair window
      // from the press, not whatever was left of the prefetch cap
      // (screenshot: 24.0s · 0 sources, seconds from giving up).
      existing.run.playDeadlineAt = Date.now() + 20000;
    }
    return existing.promise;
  }
  const run = { key, itemId: item.id, episode, status: new Map(), done: false,
    seq: ++candidateRunSeq, cacheGen: candidateCacheGen,
    background: !!opts.background, abandoned: false,
    claimedToken: opts.playToken || null, timing: opts.timing || null,
    startedAt: Date.now(), onProgress: opts.onProgress || null,
    // v1.8.85 (D13): the same instants on the timing clock, so a prefetch
    // hit can report when its discovery really happened instead of
    // pretending it happened at the press.
    startedPerf: performance.now(),
    playDeadlineAt: opts.onProgress ? Date.now() + 20000 : null };
  const promise = collectCandidatesInner(item, episode, run, opts)
    .finally(() => { inflightCandidates.delete(key); drainPrefetchQueue(); });
  inflightCandidates.set(key, { promise, run });
  return promise;
}
// Background hunt when Details opens / a card is hovered, so Play
// is usually instant. One background hunt at a time (browsing must
// not stack hundreds of plugin searches per title), but the LATEST
// intent is queued instead of dropped: the old code returned
// silently whenever any hunt was running, so the title the user
// actually settled on was exactly the one never prefetched.
let queuedPrefetch = null;
const viewportPrefetchQueue = [];
// Current playback always wins the connection. A next-episode or
// viewport hunt may only run behind playback once the current
// stream has a real buffer cushion; until then it stays queued
// instead of competing with the first segment (one root cause of
// the one-minute start: next-episode discovery began at once).
// v1.8.83 (audit D1): a shown player is not automatically playback. A
// failed play leaves the shell up with the error box (paintPlayerFail keeps
// #player.show), and a paused or ended video is not consuming the line -
// both used to hold every queued prep for the rest of the session, which is
// his 76-second hole and every prep after it.
let playerFailState = null; // when the last play ended in the fail shell
function playbackBufferCushion() {
  const el = $("#player");
  if (!el?.classList.contains("show")) return true;
  if (playerFailState || el.classList.contains("error")) return true;
  const v = $("#p-video");
  if (!v) return true;
  if (v.ended || v.paused) return true;
  if (v.readyState < 3) return false;
  try {
    for (let i = 0; i < v.buffered.length; i++)
      if (v.buffered.start(i) <= v.currentTime + 0.5
          && v.buffered.end(i) - v.currentTime >= 12) return true;
  } catch { /* no buffered ranges yet */ }
  return false;
}
// Navigating away cancels background discovery: workers stop taking
// new queries/pages/extensions (in-flight requests finish or time
// out; nothing new is started). A hunt Play claimed is never
// abandoned, and found candidates still land in the cache.
function abandonBackgroundHunts(keepItemId = null, keepKey = null) {
  for (const prep of preparations.values())
    if (keepKey ? prep.key !== keepKey
        : prep.identity.contentId !== keepItemId) prep.cancelled = true;
  for (const { run } of inflightCandidates.values())
    if (run.background && (keepKey ? run.key !== keepKey
        : run.itemId !== keepItemId)) run.abandoned = true;
  if (queuedPrefetch && (keepKey
      ? workKey(queuedPrefetch.item, queuedPrefetch.episode) !== keepKey
      : queuedPrefetch.item.id !== keepItemId))
    queuedPrefetch = null;
  for (let i = viewportPrefetchQueue.length - 1; i >= 0; i--) {
    const q = viewportPrefetchQueue[i];
    if (keepKey ? workKey(q.item, q.episode) !== keepKey
        : q.item.id !== keepItemId) viewportPrefetchQueue.splice(i, 1);
  }
}
// v1.8.82: both refusals used to be silent, which is how his log carried
// 76 seconds between `prep-hunt state=queued` and the next line with
// nothing in between. The refusal now names its reason, at most once per
// ten seconds, and the drain names what it released and how long it waited.
let prefetchDrainLoggedAt = 0;
// v1.8.83 (D1): a queued prep has an age limit. Waiting for "no hunt in
// flight and a real cushion" is right for speculation and wrong for the
// prep of the title he is looking at: queuedPrefetch had no timestamp, so
// one bad state parked it for the session. After PREP_QUEUE_MAX_WAIT_MS it
// drains whatever the two guards say, and says why.
// v1.8.85: "whatever the guards say" went too far. His 2026-12-18 log
// shows aged drains firing every ~5s during playback with no cushion,
// starting provider hunts that competed with the stream on a weak line
// (rebuffer count=4 totalMs=22771 in the same window). Age now
// overrides a missing cushion only when nothing is actually playing,
// and never overrides a hunt already in flight
// (ORCH.prepDrainDecision). The 5s playback timer and the readiness
// timer keep re-checking, so a held prep drains as soon as a real
// cushion exists or playback pauses/ends.
const PREP_QUEUE_MAX_WAIT_MS = 4000;
function playbackActuallyPlaying() {
  const el = $("#player");
  if (!el?.classList.contains("show")) return false;
  if (playerFailState || el.classList.contains("error")) return false;
  const v = $("#p-video");
  return !!(v && !v.paused && !v.ended);
}
function drainPrefetchQueue() {
  const decision = ORCH?.prepDrainDecision
    ? ORCH.prepDrainDecision({
        queuedAgeMs: queuedPrefetch?.queuedAt
          ? Date.now() - queuedPrefetch.queuedAt : 0,
        maxWaitMs: PREP_QUEUE_MAX_WAIT_MS,
        inflight: inflightCandidates.size,
        cushion: playbackBufferCushion(),
        msSinceRebuffer: window.__mivoLastRebufferAt
          ? Date.now() - window.__mivoLastRebufferAt : Infinity,
        playing: playbackActuallyPlaying() })
    : "drain";
  if (decision === "aged" && queuedPrefetch) {
    const q = queuedPrefetch;
    queuedPrefetch = null;
    logEvent(`prep-drain reason=aged`
      + ` waitedMs=${Date.now() - q.queuedAt}`
      + ` work=${workKey(q.item, q.episode).slice(0, 40)}`
      + ` inflight=${inflightCandidates.size}`);
    prefetchCandidates(q.item, q.episode, { priority: q.priority });
    return;
  }
  if (decision === "blocked-inflight") {
    if (Date.now() - prefetchDrainLoggedAt > 10000) {
      prefetchDrainLoggedAt = Date.now();
      const [holdKey] = inflightCandidates.keys();
      logEvent(`prep-drain-blocked reason=inflight`
        + ` hold=${String(holdKey || "?").slice(0, 40)}`
        + ` inflight=${inflightCandidates.size}`
        + (queuedPrefetch
          ? ` waiting=${workKey(queuedPrefetch.item, queuedPrefetch.episode)
              .slice(0, 40)}` : ""));
    }
    return;
  }
  if (decision === "blocked-cushion") {
    if (Date.now() - prefetchDrainLoggedAt > 10000) {
      prefetchDrainLoggedAt = Date.now();
      logEvent(`prep-drain-blocked reason=cushion`
        + (queuedPrefetch
          ? ` waiting=${workKey(queuedPrefetch.item, queuedPrefetch.episode)
              .slice(0, 40)}` : ""));
    }
    return; // keep queued, current wins
  }
  const q = queuedPrefetch || viewportPrefetchQueue.shift();
  if (!q) return;
  if (q === queuedPrefetch) queuedPrefetch = null;
  const waitedMs = q.queuedAt ? Date.now() - q.queuedAt : -1;
  logEvent(`prep-drain work=${workKey(q.item, q.episode).slice(0, 40)}`
    + ` waitedMs=${waitedMs}`);
  prefetchCandidates(q.item, q.episode, { priority: q.priority });
}
function prefetchCandidates(item, episode = null, opts = {}) {
  if (!invoke || !item?.id || !allowedContent(item)
      || !settings.prefetchSources) return;
  const key = workKey(item, episode);
  if (inflightCandidates.has(key)) return "joined";
  // The foreground promise resolves while the hunt tail still runs;
  // a partial list from that tail is not a fresh complete cache,
  // and a second hunt beside the tail is the duplicate-hunt race.
  const activeRun = activeCandidateRuns.get(key);
  if (activeRun && !activeRun.done) return "joined";
  const memory = candidateCache.get(key);
  if (memory?.candidates?.length
      && (!memory.run || memory.run.done)
      && Date.now() - (memory.at || 0) < CAND_FRESH_TTL
      && memory.candidates.some((c) => !candidateExpired(c))) return "memory-cache";
  const persisted = loadPersistedCandidates(item, episode);
  // Fresh cache: Play is already instant. Stale/expired cache:
  // hunt now so Play gets fresh URLs instead of expired ones.
  if (persisted?.state === "fresh" && persisted.candidates.length) return "persisted-cache";
  const priority = opts.priority ?? 2;
  if (inflightCandidates.size || !playbackBufferCushion()) {
    // Intent/details (priority 2) preempts queued viewport work;
    // viewport work itself is capped by its own queue.
    if (priority >= 2) queuedPrefetch = { item, episode, priority,
      queuedAt: Date.now() };
    else if (!viewportPrefetchQueue.some((q) =>
        workKey(q.item, q.episode) === key)
        && viewportPrefetchQueue.length < 2)
      viewportPrefetchQueue.push({ item, episode, priority });
    return "queued";
  }
  collectCandidates(item, episode, { background: true }).catch(() => {});
  return "hunting";
}
// Intent prefetch: hovering/focusing a Play button or episode row
// for a beat starts its hunt before the click lands. Series cards
// resolve their resume/next episode through the (cached) details
// fetch first, so the hunt targets the episode Play will open.
let intentTimer = null, intentKey = "", intentDelay = Infinity;
function intentPrefetch(item, episode, delay = 80) {
  if (!item?.id || !allowedContent(item)) return;
  const key = workKey(item, episode);
  if (key === intentKey && delay >= intentDelay) return;
  intentKey = key; intentDelay = delay;
  clearTimeout(intentTimer);
  intentTimer = setTimeout(() => {
    intentDelay = Infinity;
    // A serious candidate preempts queued viewport speculation.
    viewportPrefetchQueue.length = 0;
    if (episode || item.media_type !== "series") { prefetchCandidates(item, episode); return; }
    catalogDetails({ id: item.id, mediaType: "series" })
      .then((det) => { const full = { ...item, ...det };
        if (!allowedContent(full)) return;
        const nx = nextEpisode(full);
        if (nx) prefetchCandidates(full, { ...nx, label: `S${nx.season} E${nx.episode}` }); })
      .catch(() => {});
  }, delay);
}
// Viewport-aware predictive preparation, strictly bounded: only
// cards that stay visible for a dwell, at most two queued, none
// on save-data/slow links, and any hover/Details/Play intent
// preempts it. Resume/continue cards outrank ordinary rails.
let viewportObserver = null, viewportDwell = null;
function scheduleViewportPrefetch(root) {
  viewportObserver?.disconnect();
  clearTimeout(viewportDwell);
  // Lite: no speculative viewport hunt on 2 cores. Intent
  // (hover/focus Play) and Details readiness hunts are separate
  // paths and stay on, so anime speed/dubs are unaffected.
  if (!root || liteMode() || !settings.prefetchSources
      || !["home", "discover", "movies", "tv", "anime", "animation", "library"].includes(view)
      || !("IntersectionObserver" in window)) return;
  const visible = new Map();
  viewportObserver = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const id = e.target.dataset.id;
      if (!id) continue;
      if (e.isIntersecting) visible.set(id, e.target);
      else visible.delete(id);
    }
    clearTimeout(viewportDwell);
    viewportDwell = setTimeout(() => {
      if ($("#player")?.classList.contains("show")) return;
      const cards = [...visible.values()].slice(0, 24).map((el, index) => {
        const item = byId(el.dataset.id);
        if (!item) return null;
        const episode = parseEpLabel(item.episode_label);
        const key = workKey(item, episode);
        return { item, episode, key, index,
          priority: latestProgress(item) ? 3 : index < 4 ? 2 : 1,
          cached: !!candidateCache.get(key)?.candidates?.length
            || loadPersistedCandidates(item, episode)?.state === "fresh",
          inflight: inflightCandidates.has(key),
          playing: nowPlaying?.item?.id === item.id };
      }).filter(Boolean);
      const plan = ORCH?.viewportPrefetchPlan
        ? ORCH.viewportPrefetchPlan(cards, {
            enabled: settings.prefetchSources,
            saveData: !!navigator.connection?.saveData,
            // v1.8.95: measured bandwidth beats navigator downlink
        // (distrusted in orchestrator) for stall windows.
        downlinkMbps: (rememberedBandwidth() / 1e6)
          || navigator.connection?.downlink,
            limit: 2 })
        : [];
      for (const c of plan)
        prefetchCandidates(c.item, c.episode, { priority: 0 });
    }, 900);
  }, { root: $("#view"), rootMargin: "0px", threshold: 0.65 });
  root.querySelectorAll(".mc[data-id]").forEach((el) => viewportObserver.observe(el));
}
// v1.8.60: the card has ONE media slot. The poster fills it with
// cover-fit; the trailer is the alternative occupant of that same
// box, never a sibling layer with its own geometry. Before this the
// trailer was a 16:9 band pinned across the middle of a 2:3 poster,
// so both were visible at once, neither cropped, and his Home Alone
// card read as a promo frame stuck over the artwork.
// Poster stays until the embed has actually loaded, then swaps;
// muted; leaving the card stops it and puts the poster back.
let trailerSlotEl = null, trailerPreviewTimer = null,
  trailerRevealTimer = null, trailerGiveUpTimer = null,
  trailerGraceTimer = null, trailerPreviewCard = null;
// v1.8.59: an embed that loads is not an embed that plays. YouTube's
// own "This video is unavailable" page loads like a player and shows
// its Watch-on-YouTube button inside the media box, which is not
// something a card may ever show. The player with the JS API on tells
// the parent which it is; a video that reported an error is not tried
// again for the rest of the session.
const deadTrailerIds = new Set();
// A video that cannot play never reaches the media box: YouTube serves
// its "no thumbnail" placeholder (120x90) for one that is gone and the
// real frame (480x360) for one that works, so one cached image request
// answers it without trusting the embed's load event.
const trailerKnown = new Map();
function trailerAvailable(videoId, done) {
  const id = String(videoId || "");
  if (!id) return done(false);
  if (trailerKnown.has(id)) return done(trailerKnown.get(id));
  let settled = false;
  const finish = (ok, cache = true) => {
    if (settled) return;
    settled = true;
    if (cache) {
      trailerKnown.set(id, ok);
      if (!ok) deadTrailerIds.add(id);
    }
    done(ok);
  };
  const probe = new Image();
  // Only what the image itself says is a verdict. A request that failed
  // or timed out is not evidence that the video is gone, so it blocks
  // nothing and is not remembered: the embed gets its chance and the
  // player's own error is what settles it.
  probe.onload = () => finish(probe.naturalWidth > 120);
  probe.onerror = () => finish(true, false);
  probe.src = `https://img.youtube.com/vi/${encodeURIComponent(id)}/hqdefault.jpg`;
  setTimeout(() => finish(true, false), 2500);
}
// One reveal path for both signals. Called from the player's own
// playing/buffering message, or from the grace window when the player
// loaded but never spoke (see the load handler).
function revealTrailer() {
  clearTimeout(trailerGraceTimer); trailerGraceTimer = null;
  if (!trailerSlotEl || !trailerPreviewCard?.isConnected
      || !trailerPreviewCard.matches(":hover")) return;
  trailerSlotEl.classList.add("live");
  trailerPreviewCard.querySelector(".poster")?.classList.add("trailer-live");
}
function trailerFailed(videoId) {
  clearTimeout(trailerGraceTimer); trailerGraceTimer = null;
  clearTimeout(trailerRevealTimer); trailerRevealTimer = null;
  if (videoId) deadTrailerIds.add(String(videoId));
  if (trailerPreviewCard) {
    trailerPreviewCard.querySelector(".poster")?.classList.remove("trailer-live");
  }
  if (trailerSlotEl) { trailerSlotEl.innerHTML = ""; trailerSlotEl.remove(); }
  trailerSlotEl = null;
}
// Only the card's own frame can move it: the source is checked before
// any message is read, and a message that is not JSON is ignored.
window.addEventListener("message", (ev) => {
  if (!trailerSlotEl || !trailerPreviewCard) return;
  const frame = trailerSlotEl.querySelector("iframe");
  if (!frame || ev.source !== frame.contentWindow) return;
  if (typeof ev.data !== "string" || ev.data.charAt(0) !== "{") return;
  let msg = null;
  try { msg = JSON.parse(ev.data); } catch { return; }
  const kind = String(msg?.event || "");
  if (kind === "onError") {
    logEvent(`trailer-embed rejected code=${msg?.info ?? "?"}`);
    trailerFailed(trailerPreviewCard?.dataset.id);
    return;
  }
  const state = kind === "onStateChange" ? Number(msg.info) : -1;
  // Playing (1) or buffering (3) is the player's own word that there is
  // a video behind the frame: the poster may go now, ahead of the grace
  // window. onReady alone is not that word (a video whose embedding is
  // disabled reports ready and then an error).
  if (!(state === 1 || state === 3)) return;
  revealTrailer();
});
function stopTrailerPreview() {
  clearTimeout(trailerPreviewTimer); trailerPreviewTimer = null;
  clearTimeout(trailerRevealTimer); trailerRevealTimer = null;
  clearTimeout(trailerGiveUpTimer); trailerGiveUpTimer = null;
  clearTimeout(trailerGraceTimer); trailerGraceTimer = null;
  if (trailerPreviewCard) {
    trailerPreviewCard.querySelector(".poster")?.classList.remove("trailer-live");
  }
  trailerPreviewCard = null;
  if (trailerSlotEl) { trailerSlotEl.innerHTML = ""; trailerSlotEl.remove(); }
  trailerSlotEl = null;
}
document.addEventListener("pointerover", (e) => {
  if (liteMode()) return; // no YouTube embed decode on 2 cores
  if (view !== "home" || e.pointerType === "touch") return;
  const cardEl = e.target.closest?.(".mc[data-id]");
  if (!cardEl || cardEl === trailerPreviewCard) return;
  stopTrailerPreview();
  const item = byId(cardEl.dataset.id);
  if (item?.trailer_youtube_id && deadTrailerIds.has(String(item.trailer_youtube_id)))
    return; // this embed already said it cannot play; the poster stays
  const embed = item?.trailer_youtube_id && ORCH?.youtubeTrailerEmbedUrl
    ? ORCH.youtubeTrailerEmbedUrl(item.trailer_youtube_id,
      { mute: true, api: true, origin: location.origin })
    : null;
  if (!embed) return;
  trailerPreviewCard = cardEl;
  trailerPreviewTimer = setTimeout(() => {
    if (view !== "home" || trailerPreviewCard !== cardEl
        || !cardEl.isConnected || !cardEl.matches(":hover")) return;
    const poster = cardEl.querySelector(".poster");
    if (!poster) return;
    trailerAvailable(item.trailer_youtube_id, (ok) => {
      if (!ok) { trailerPreviewCard = null; return; } // the poster stays
      if (view !== "home" || trailerPreviewCard !== cardEl
          || !cardEl.isConnected || !cardEl.matches(":hover")) return;
      mountTrailerSlot(cardEl, poster, embed);
    });
  }, 700);
});
function mountTrailerSlot(cardEl, poster, embed) {
  {
    if (!trailerSlotEl) {
      trailerSlotEl = document.createElement("div");
      trailerSlotEl.className = "media-video";
      trailerSlotEl.setAttribute("aria-hidden", "true");
    }
    const frame = document.createElement("iframe");
    frame.src = embed;
    frame.allow = "autoplay; encrypted-media";
    frame.tabIndex = -1;
    frame.title = "";
    // The video is known to play, so the frame's own load is enough to
    // swap; if the player reports an error instead, the poster comes
    // back (the message listener above). No word at all in 6s is a
    // failure too.
    frame.addEventListener("load", () => {
      // The iframe API stays silent until the parent says it is
      // listening; without this handshake a dead video and a live one
      // are both silent, and the load event alone would show YouTube's
      // own error page inside the card.
      try {
        frame.contentWindow?.postMessage(JSON.stringify({ event: "listening",
          id: "mivo-card", channel: "widget" }), "*");
      } catch { /* a frame we cannot reach simply never reports */ }
      // A dead or non-embeddable video answers error 150 within a
      // second, well inside this window; a live one that autoplays
      // reports playing first. The window only decides the case nobody
      // here can test: a player that loads and plays but never talks
      // back, where showing the embed is the right call.
      clearTimeout(trailerGraceTimer);
      trailerGraceTimer = setTimeout(revealTrailer, 2500);
    }, { once: true });
    trailerSlotEl.appendChild(frame);
    poster.appendChild(trailerSlotEl);
    trailerGiveUpTimer = setTimeout(() => {
      // Keyboard navigation detaches the card without the click/
      // scroll that stops the preview; a detached slot never going
      // live is navigation, not a dead trailer.
      if (!trailerSlotEl || !trailerSlotEl.isConnected
          || trailerSlotEl.classList.contains("live")) return;
      trailerFailed(cardEl.dataset.id);
    }, 6000);
  }
}
document.addEventListener("pointerout", (e) => {
  const cardEl = e.target.closest?.(".mc[data-id]");
  if (cardEl && cardEl === trailerPreviewCard
      && !cardEl.contains(e.relatedTarget)) stopTrailerPreview();
});
document.addEventListener("click", stopTrailerPreview, true);
document.addEventListener("scroll", stopTrailerPreview,
  { capture: true, passive: true });
let bannerWarmTimer = null, bannerWarmId = "";
for (const ev of ["pointerover", "focusin"]) document.addEventListener(ev, (e) => {
  const cardEl = e.target.closest?.(".mc[data-id], .rel-card[data-id], .lrow[data-id]");
  if (cardEl && cardEl.dataset.id !== bannerWarmId) {
    bannerWarmId = cardEl.dataset.id;
    clearTimeout(bannerWarmTimer);
    bannerWarmTimer = setTimeout(() => warmDetailsArt(byId(bannerWarmId)), 250);
    // Hovering the card itself is intent too: start its hunt (and
    // warm the HLS engine) before the click, so opening the work
    // — or Play straight from the card — is already prepared.
    const cardItem = byId(cardEl.dataset.id);
    if (cardItem) {
      uiCue("move");
      setAmbientSoon(cardItem.title);
      setFocusBackdropSoon(cardItem);
      // v1.8.117: scanning cards must not saturate a Core 2 Duo:
      // no HLS warm-up on hover, hunt only after real dwell.
      // v1.8.121: focus (keyboard/gamepad) is deliberate intent, so
      // its dwell is short; pointer scanning keeps a longer dwell.
      intentPrefetch(cardItem, parseEpLabel(cardItem.episode_label),
        ev.type === "focusin" ? 250 : 600);
    }
  }
  const el = e.target.closest?.('[data-a="watch"], [data-a="episode"]');
  if (!el) return;
  const item = (currentItem && el.dataset.id === currentItem.id) ? currentItem
    : el.dataset.id ? byId(el.dataset.id) : currentItem;
  if (!item) return;
  if (el.dataset.season && el.dataset.ep)
    intentPrefetch(item, { season: +el.dataset.season, episode: +el.dataset.ep,
      label: `S${el.dataset.season} E${el.dataset.ep}` });
  else intentPrefetch(item, parseEpLabel(item.episode_label));
}, { passive: true });
// ---------- instant content readiness (v1.3.1) ----------
// Opening Details/season starts discovery immediately (source hunt
// above + subtitle discovery here) and the readiness strip paints
// ONLY verified results progressively: streams/qualities/audio that
// candidates actually carry, subtitle languages that really
// returned hits. "Checking…" is shown separately from confirmed
// availability; nothing is listed before it is verified. Play
// reuses the same hunt/cache, so no discovery repeats.
const subDiscovery = new Map(); // workKey -> {state,hits,at,promise}
const SUB_DISCOVERY_TTL = 2 * 60 * 60 * 1000;
// Per-hit filter (v1.8.123): one matching release used to keep
// every hit incl. wrong-title tracks; none matching dropped all.
// Word-boundary title token + SxxExx must agree when present.
const subHitsFiltered = (item, episode, hits) => {
  if (!episode) return hits || [];
  const words = String(item.title || "").toLowerCase().split(/[^a-z0-9]+/)
    .filter((w) => w.length > 3);
  if (!words.length) return hits || []; // short title: query was episode-scoped
  const se = "s" + String(episode.season).padStart(2, "0")
    + "e" + String(episode.episode).padStart(2, "0");
  return (hits || []).filter((x) => {
    const rel = String(x.release || "").toLowerCase();
    if (!rel) return true; // no release name: cannot judge, keep
    const tokens = new Set(rel.split(/[^a-z0-9]+/));
    if (!words.some((w) => tokens.has(w))) return false;
    const m = rel.match(/s(\d{1,2})e(\d{1,3})/);
    return !m || ("s" + m[1].padStart(2, "0") + "e" + m[2].padStart(2, "0")) === se;
  });
};
// One subtitle discovery per title+episode, shared by the Details
// readiness strip and the player panel (deduped, cached 2h in
// memory, preferred languages first, batches of 4 so a slow
// language never delays the rest).
function discoverSubtitles(item, episode, onUpdate, opts = {}) {
  const key = workKey(item, episode);
  const hit = subDiscovery.get(key);
  if (hit && Date.now() - hit.at < SUB_DISCOVERY_TTL) {
    if (hit.state !== "done" && onUpdate) hit.listeners.push(onUpdate);
    if (opts.full) hit.expand?.();
    return hit;
  }
  const entry = { state: "searching", hits: {}, at: Date.now(),
    listeners: onUpdate ? [onUpdate] : [], promise: null, expand: null };
  subDiscovery.set(key, entry);
  const notify = () => {
    entry.listeners.forEach((fn) => { try { fn(entry); } catch { /* listener gone */ } });
    // Prune on done (v1.8.123): stale player listeners repainted
    // the next episode's panel with the old episode's hits.
    if (entry.state === "done") entry.listeners = [];
  };
  // Two phases: preferred + Arabic + English + UI language first
  // (what almost everyone needs, ~4 requests instead of ~60 on
  // every details page); the full language sweep runs when the
  // player panel asks for it, or quietly 20s later.
  const priority = [...new Set([settings.subLang, "ar", "en", settings.lang])]
    .filter((l) => l && l !== "off" && LANGS.some((x) => x[0] === l));
  const rest = LANGS.map((l) => l[0]).filter((l) => !priority.includes(l));
  let expanded = false;
  let subImdbId = imdbIdOf(item);
  const runLangs = async (order) => {
    if (!subImdbId) subImdbId = await resolveImdbId(item);
    if (!subImdbId) return;
    for (let i = 0; i < order.length; i += 4) {
      await Promise.all(order.slice(i, i + 4).map(async (lang) => {
        try {
          // v1.8.46: the user's own Wyzie key first (one request
          // in front of ~15 sources), then the keyless legacy REST,
          // then OpenSubtitles v1 for anyone who pasted that key too.
          // Every attempt is silent: a language with no hit is a
          // language with no hit, never an error to explain.
          const subArgs = { imdbId: subImdbId, season: episode?.season ?? null,
            episode: episode?.episode ?? null, language: lang };
          // v1.8.87: every configured service answers in parallel
          // and ALL their tracks merge - the old fallback chain
          // stopped at the first non-empty service, hiding tracks
          // that existed only on the others (rule 2).
          const jobs = [];
          if (settings.wyzieKey)
            jobs.push(invoke("search_subtitles_wyzie",
              { apiKey: settings.wyzieKey, ...subArgs })
              .catch((err) => { entry.wyzieError = String(err); return []; }));
          jobs.push(invoke("search_subtitles_free", subArgs).catch(() => []));
          if (settings.osApiKey)
            jobs.push(invoke("search_subtitles", { apiKey: settings.osApiKey, ...subArgs }).catch(() => []));
          const lists = await Promise.all(jobs);
          if (lists.some((l) => l?.length)) entry.wyzieError = null;
          const subs = RULES?.mergeSubHits
            ? RULES.mergeSubHits(lists) : lists.flat();
          // Legacy episode search can return a wrong title; only
          // count hits whose release plausibly matches.
          entry.hits[lang] = subHitsFiltered(item, episode, subs || []);
        } catch { entry.hits[lang] = []; }
      }));
      notify(); // progressive: verified languages appear per batch
    }
  };
  entry.expand = () => {
    if (expanded) return entry.promise;
    expanded = true;
    entry.state = "searching";
    entry.promise = runLangs(rest).then(() => {
      entry.state = "done"; entry.at = Date.now(); notify(); return entry;
    }).catch(() => { entry.state = "done"; notify(); return entry; });
    return entry.promise;
  };
  entry.promise = (async () => {
    // AniList works carry no tt id: resolve it (score-gated,
    // cached) instead of declaring "no subtitles" unsearched.
    if (!subImdbId) subImdbId = await resolveImdbId(item);
    if (!invoke || !subImdbId) {
      entry.state = "done"; notify(); return entry;
    }
    await runLangs(priority);
    if (opts.full) return entry.expand();
    entry.state = "partial";
    notify();
    setTimeout(() => { if (subDiscovery.get(key) === entry) entry.expand(); }, 20000);
    return entry;
  })().catch(() => { entry.state = "done"; notify(); return entry; });
  return entry;
}
let readinessCtx = null; // {key, itemId, episode}
let readinessTimer = null;
function readinessInner(item, episode) {
  if (!allowedContent(item)) return "";
  const key = workKey(item, episode);
  const cached = candidateCache.get(key);
  const liveCands = inflightCandidates.get(key)?.run?.liveCandidates?.() || [];
  const cands = visibleCandidates(cached?.candidates?.length ? cached.candidates
    : liveCands.length ? liveCands
    : (loadPersistedCandidates(item, episode)?.candidates || []))
    .filter((c) => !candidateExpired(c));
  const run = inflightCandidates.get(key)?.run || cached?.run;
  const checking = !!(run && !run.done && !run.abandoned);
  const sum = ORCH?.summarizeReadiness
    ? ORCH.summarizeReadiness(cands.map((c) => ({
        url: c.url, qualityNum: qNum(c), audioLang: audioKind(c) })))
    : { ready: !!cands.length, count: cands.length, qualities: [],
        bestQuality: 0, audio: availableAudio(cands) };
  const subs = subDiscovery.get(key);
  const subLangs = subs
    ? [...new Set([settings.subLang, "ar", "en", ...LANGS.map((l) => l[0])])]
        .filter((l) => subs.hits[l]?.length) : [];
  const epLbl = episode ? `S${episode.season} E${episode.episode}` : "";
  // v1.8.25: "Ready" only when a probe actually validated a
  // candidate. Discovered-but-unverified streams say so plainly;
  // Play still tries them through the normal pipeline.
  const prep = preparations.get(key);
  const validated = cands.filter((c) => c.validationState === "prepared").length;
  const phase = ORCH?.preparationPhase ? ORCH.preparationPhase({
    discovered: sum.count, validated, checking,
    validating: !!prep?.validating }) : (sum.ready ? "ready" : "preparing");
  const head = phase === "ready"
    ? `<span class="ready-dot on"></span><b>${t("readyReady")}</b>`
      + `<span>${t("readyStreams")(sum.count)}${sum.bestQuality
          ? " · " + t("readyBest")(sum.bestQuality) : ""}</span>`
    : phase === "preparing"
      // v1.8.75: no "checking sources" narration. While a hunt runs the
      // strip says nothing at all; the dot is the whole message.
      ? `<span class="ready-dot"></span>`
      : phase === "unverified"
        ? `<span class="ready-dot"></span><b>${t("readyUnverified")(sum.count)}</b>`
        : `<span class="ready-dot"></span><b>${t("readyNone")}</b>`;
  // Dubbing availability is stated plainly and only from verified
  // candidates: found dubs are named, "only original" is claimed
  // only after the hunt finished, and while it runs it says
  // checking — never a dub that was not actually found.
  // Through availableAudio, so a proven-dirty dub is never
  // advertised here while hidden in the player panel.
  const dubKinds = availableAudio(cands)
    .filter((a) => a.kind !== "original");
  const dubTxt = dubKinds.length
    ? `<span class="ready-chip dub-on">${esc(t("dubbingLabel"))}: ${dubKinds
        .map((a) => esc(langShort(a.kind))).join(" · ")} ✓</span>`
    : checking
      ? ""
      : sum.count
        ? `<span class="ready-chip">${esc(t("dubbingLabel"))}: ${esc(t("dubOnlyOriginal"))}</span>`
        : "";
  const chips = [
    ...sum.qualities.slice(0, 4).map((q) => `<span class="ready-chip">${q}p</span>`),
    dubTxt,
  ].join("");
  const subTxt = subLangs.length
    ? `<details class="ready-subs-det" ${window.__readySubsOpen ? "open" : ""}><summary>${t("subtitles")}:
        ${subLangs.slice(0, 3).map((l) => esc(langShort(l))).join(" · ")}${subLangs.length > 3
        ? " +" + (subLangs.length - 3) : ""}${subs?.state === "searching" ? " …" : ""}
        <span class="ready-chev">${ic("chevD")}</span></summary>
        <span class="ready-subs-all">${subLangs.map((l) => esc(langShort(l))).join(" · ")}</span></details>`
    : subs?.state === "searching"
      ? ""
      : subs ? `<span class="ready-subs">${t("readySubsNone")}</span>` : "";
  return `${epLbl ? `<span class="ready-ep">${t("readyFor")(epLbl)}</span>` : ""}`
    + head

    + (chips ? `<span class="ready-chips">${chips}</span>` : "")
    + subTxt;
}
function readinessHtml(item, episode) {
  return `<div class="ready-strip" id="ready-strip" aria-live="polite"
    data-key="${esc(workKey(item, episode))}">${readinessInner(item, episode)}</div>`;
}
function paintReadiness() {
  const box = document.getElementById("ready-strip");
  if (!box || !readinessCtx || box.dataset.key !== readinessCtx.key) return;
  if (!["details", "season"].includes(view)
      || currentItem?.id !== readinessCtx.itemId) return;
  const html = readinessInner(readinessCtx.item, readinessCtx.episode);
  if (box.__sig !== html) { box.__sig = html; box.innerHTML = html; }
  paintPlayPrep();
}
// Play button carries the preparation phase as a dot + title; it
// is never disabled — unverified/unavailable still plays through
// normal discovery, exactly as before.
function paintPlayPrep() {
  const btn = document.querySelector('[data-prep="1"]');
  if (!btn || !readinessCtx) return;
  const key = readinessCtx.key;
  const cands = visibleCandidates(candidateCache.get(key)?.candidates || [])
    .filter((c) => !candidateExpired(c) && !c.failureCategory);
  const run = inflightCandidates.get(key)?.run;
  const phase = ORCH?.preparationPhase ? ORCH.preparationPhase({
    discovered: cands.length,
    validated: cands.filter((c) => c.validationState === "prepared").length,
    checking: !!(run && !run.done && !run.abandoned),
    validating: !!preparations.get(key)?.validating }) : "preparing";
  btn.classList.toggle("prep-ready", phase === "ready");
  btn.classList.toggle("prep-preparing", phase === "preparing");
  btn.title = phase === "ready" ? t("readyReady") : "";
  btn.dataset.prepPhase = phase;
}
// v1.8.27: stamp a definitive failure on every cached copy of a
// candidate (same source identity), so readiness counts, ranking
// and the next Play session all skip it instead of replaying a
// JSON/HTML error page as if it were a stream.
function markCandidateFailed(cand, category) {
  if (!cand || !category) return;
  cand.failureCategory = category;
  // Expired/token-dead is a host-family verdict, not a per-URL one:
  // his Miruro log burned six attempts on 32 same-family URLs.
  // Stamp every sibling from the same provider+host so failover
  // moves to a different family immediately.
  if (category === "expired-url") {
    try {
      const host = new URL(cand.rawUrl || cand.url).hostname;
      const prov = providerKeyOf(cand);
      const stamp = (c) => {
        try {
          if (c !== cand && providerKeyOf(c) === prov
              && new URL(c.rawUrl || c.url).hostname === host
              && !c.failureCategory) {
            c.failureCategory = category;
            c.validationState = "failed";
          }
        } catch { /* unparseable sibling */ }
      };
      for (const c of playCtx?.candidates || []) stamp(c);
      for (const entry of candidateCache.values())
        for (const c of entry?.candidates || []) stamp(c);
      logEvent(`expired-host-skip provider=${prov} host=${host}`);
    } catch { /* best-effort */ }
  }
  cand.validationState = "failed";
  const id = ORCH?.sourceIdentity ? ORCH.sourceIdentity(cand) : null;
  if (!id) return;
  for (const entry of candidateCache.values())
    for (const c of entry?.candidates || [])
      if (c !== cand && ORCH.sourceIdentity(c) === id) {
        c.failureCategory = category;
        c.validationState = "failed";
      }
  // v1.8.88: evict the same identity from the persisted cache too,
  // or the next session loads it back unstamped (sanitize strips
  // nothing about the verdict, but persist/load now filter it -
  // eviction keeps the store honest for older entries as well).
  try {
    const all = candStore();
    let changed = false;
    for (const k of Object.keys(all)) {
      const list = all[k]?.candidates || [];
      const kept = list.filter((c) => ORCH.sourceIdentity(c) !== id);
      if (kept.length !== list.length) {
        all[k] = { ...all[k], candidates: kept };
        changed = true;
      }
    }
    if (changed)
      localStorage.setItem("mivo.candidateCache.v7", JSON.stringify(all));
  } catch { /* cache eviction is best-effort */ }
}
// v1.8.53: one attempt per distinct provider, and a provider the probe
// already rejected for this title is never re-entered. His log tried
// TopCinema at idx 0, Lodynet at idx 1, then TopCinema at idx 0 again
// and declared every server failed at attempt 3 of 20 with five
// candidates - the loop advanced by index and ignored both the probe's
// verdicts and which providers it had already burned.
const providerKeyOf = (c) => String(c?.source || c?.label || c?.url || "");
// v1.8.73: the last-resort turn an offer belongs to is over once that
// stream actually plays, so a later offer for the provider is a new turn
// rather than a duplicate of one still in flight.
function markLastResortOfferSettled(cand) {
  if (!playCtx?.lastResortOffers || !cand) return;
  const rec = playCtx.lastResortOffers.get(providerKeyOf(cand));
  if (rec) rec.live = false;
}
// A duplicate offer joins the one in flight for this long; past it the
// offer never reported back, so it is treated as ended instead of
// blocking playback forever.
const LAST_RESORT_OFFER_LIVE_MS = 8000;
const LAST_RESORT_OFFER_WINDOW_MS = 5000;
// v1.8.81: a work whose sources are exhausted is decided once for this
// play attempt-chain. Re-entering playCandidate with a rebuilt ctx must
// not re-decide it, re-log it, or restart a hunt for it.
const terminalWorks = new Set();
const rejectedProviders = new Map(); // workKey -> Set(providerKey|id:identity)
const rejectedFor = (key) => rejectedProviders.get(key) || null;
// v1.8.109: a verdict about ONE stream is not a verdict about
// its provider. His Made in Abyss log: one Miruro candidate
// measured 1480s (a TV episode) for the 71-minute film, the
// wrong-work stamp rejected the whole provider, and the other
// 13 Miruro candidates were play-skip probe-rejected without
// ever being judged — any correct film copy among them died
// with the wrong one. Stream-scoped categories reject only
// that stream identity; provider-wide rejection stays for
// host/token failures (expired-url stamps its host family in
// markCandidateFailed).
const STREAM_SCOPED_REJECTIONS = new Set(["wrong-work", "trailer",
  "invalid-response", "html-response", "unsupported-format",
  "unsupported-manifest", "unsupported-container",
  "unsupported-codec"]);
function markProviderRejected(item, episode, cand, category) {
  if (!cand) return;
  const key = workKey(item, episode);
  const set = rejectedProviders.get(key) || new Set();
  const identity = ORCH?.sourceIdentity ? ORCH.sourceIdentity(cand) : "";
  if (STREAM_SCOPED_REJECTIONS.has(category) && identity)
    set.add(`id:${identity}`);
  else
    set.add(providerKeyOf(cand));
  rejectedProviders.set(key, set);
}
// v1.8.60: which providers have already been given their one
// last-resort turn, per work. Kept apart from the rejected set because a
// provider is usually already marked rejected when last-resort fires -
// that first turn is the escape hatch, only the repeat is the loop.
// v1.8.82: the provider whose last-resort turn FAILED is recorded on that
// work's own Set (`offered.failed`). The Set already survives a rebuilt
// ctx and the marker on the ctx did not, so a rebuilt ctx re-offered a
// provider whose turn had already failed - his log shows five
// `play-last-resort CimaClub` in 1.85s with only two `-dup` joins between
// them. One record per work, kept where the offers already live.
const lastResortOffers = new Map();
const lastResortOfferedFor = (key) => {
  let set = lastResortOffers.get(key);
  if (!set) { set = new Set(); lastResortOffers.set(key, set); }
  if (lastResortOffers.size > 24) {
    const first = lastResortOffers.keys().next().value;
    if (first !== key) lastResortOffers.delete(first);
  }
  return set;
};
const providerRejected = (cand) => {
  if (!cand || !playCtx) return false;
  const set = rejectedFor(workKey(playCtx.item, playCtx.episode));
  if (!set) return false;
  if (set.has(providerKeyOf(cand))) return true;
  const identity = ORCH?.sourceIdentity ? ORCH.sourceIdentity(cand) : "";
  return !!identity && set.has(`id:${identity}`);
};
const noteProviderTried = (cand) => {
  if (!playCtx || !cand) return;
  if (!playCtx.triedProviders) playCtx.triedProviders = new Set();
  playCtx.triedProviders.add(providerKeyOf(cand));
};
// The next candidate whose provider has not been tried yet, so a
// failure advances to a DIFFERENT provider instead of the next
// variant of the same one.
function firstUntriedIdx() {
  const list = playCtx?.candidates || [];
  const tried = playCtx?.triedProviders;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (providerRejected(c)) continue;
    if (!tried || !tried.has(providerKeyOf(c))) return i;
  }
  return -1;
}
// v1.8.59: the probe measures a length only for an HLS playlist. A
// direct .mp4 comes back as "bytes, no duration", which made the
// wrong-work gate a no-op on exactly the files it exists for — his
// 494-second trailer for a 103-minute film. Read the file's own moov
// header (a 2MB head, then a 1MB tail for files that keep the index
// at the end) and hand that measured length to the same gate. Bounded,
// and only when the title has a known runtime and the probe answered
// without one; no length evidence stays inconclusive, never a guess.
async function measureMissingDuration(cand, probe, identity) {
  if (!cand || !probe || Number(probe.duration) > 0) return probe;
  if (!(Number(identity?.expectedMin) > 0)) return probe;
  if (!ORCH?.mp4DurationSeconds) return probe;
  if (!/\.mp4(\?|$)/i.test(cand.rawUrl || cand.url || "")) return probe;
  for (const range of ["bytes=0-2097151", "bytes=-1048576"]) {
    try {
      const res = await withTimeout(fetch(cand.url, { headers: { Range: range } }),
        2500, null);
      if (!res || !res.ok) continue;
      const head = new Uint8Array(await res.arrayBuffer());
      const sec = ORCH.mp4DurationSeconds(head);
      if (sec > 0) {
        // v1.8.67: this length came from a partial read, so it is
        // evidence, not a verdict - the gate downgrades instead of
        // stamping wrong-work. The header itself is logged so the next
        // occurrence names the mechanism (two-part file, a body that
        // did not start at byte 0, or a fragmented mp4 declaring only
        // its init window) instead of leaving us to reason about it.
        const mvhd = ORCH?.mp4MvhdInfo ? ORCH.mp4MvhdInfo(head) : null;
        logEvent(`prep-duration measured=${sec}s via=${range}`
          + ` partial=1`
          + (mvhd ? ` mvhdTimescale=${mvhd.timescale}`
            + ` mvhdDuration=${mvhd.duration}`
            + ` mvhdAt=${mvhd.at} moovAt=${mvhd.moovAt}`
            + ` boxes=${mvhd.boxes.join(",")}` : ""));
        logEvent(`prep-duration-match provider=${cand.source || cand.label || "?"}`
          + ` want=S${identity?.season ?? "?"}E${identity?.episode ?? "?"}`
          + ` got=${cand.seasonLabel || cand.episode_label || "?"}`
          + ` title=${String(cand.title || "").slice(0, 60)}`);
        return { ...probe, duration: sec, durationPartial: true };
      }
    } catch { /* an unreadable header is not a failure */ }
  }
  return probe;
}
// v1.8.25 validation: probe ONE candidate at a time (globally),
// at most 3 per preparation, 6s bound, only while this exact
// identity is still the live readiness context. A validated
// candidate becomes "prepared" and ranks first at Play; an
// inconclusive probe keeps the candidate in the pool without
// claiming readiness. Nothing here downloads media beyond the
// playlist / first byte-range the probe already requests.
async function validatePrepared(item, episode) {
  if (!invoke || !ORCH?.pickValidationCandidate) return;
  const key = workKey(item, episode);
  // v1.8.88: the wait for a probe slot is counted, not lost.
  if (!prepProbeTake(key)) {
    const waiting = preparations.get(key);
    if (waiting) waiting.slotWaits = (waiting.slotWaits || 0) + 1;
    return;
  }
  const prep = preparations.get(key);
  if (!prep || prep.cancelled || prep.validated.size) {
    prepProbeRelease(key);
    return;
  }
  if (readinessCtx?.key !== key) { prepProbeRelease(key); return; }
  const cached = candidateCache.get(key)?.candidates || [];
  const live = inflightCandidates.get(key)?.run?.liveCandidates?.() || [];
  // v1.8.31: warm persisted candidates were shown by readiness
  // but never probed (pool only looked at memory/live), so a
  // cached title still waited for a fresh hunt to say "ready".
  const persisted = cached.length || live.length ? []
    : (loadPersistedCandidates(item, episode)?.candidates || []);
  const pool = visibleCandidates(cached.length ? cached
    : live.length ? live : persisted)
    .filter((c) => !candidateExpired(c));
  const cand = ORCH.pickValidationCandidate(
    rankCandidates(pool, rememberedSource(item, episode), { item, episode }),
    { attemptedIds: prep.attempted, maxAttempts: 3,
      idOf: (c) => ORCH.sourceIdentity(c) });
  if (!cand) { prepProbeRelease(key); return; }
  // v1.8.71: the moment a candidate first existed, so the next waitMs
  // can be split into discovery and probe-slot time instead of one
  // number that reads as a slow probe.
  if (!prep.poolAt) prep.poolAt = Date.now();
  const id = ORCH.sourceIdentity(cand);
  prep.attempted.add(id);
  prep.validating = true;
  const gen = prep.generation;
  const probeT0 = Date.now();
  // v1.8.71: waitMs is measured from preparation start (page open), so
  // it carries discovery plus any probe-slot wait. His 50111ms reading
  // was that whole stretch, not a slow probe - the probe itself is
  // bounded at 6000ms here and 1500ms in the play gate. poolAtMs and
  // slotWaits split the number so the next occurrence names its stage.
  const overdue = probeT0 - prep.startedAt > 12000;
  if (overdue)
    logEvent(`prep-probe-overdue ms=${probeT0 - prep.startedAt}`
      + ` provider=${cand.source || cand.label || "?"}`);
  logEvent(`prep-probe provider=${cand.source || cand.label || "?"}`
    + ` waitMs=${probeT0 - prep.startedAt} discovered=${pool.length}`
    + ` poolAtMs=${prep.poolAt ? prep.poolAt - prep.startedAt : -1}`
    + ` slotWaits=${prep.slotWaits || 0}`
    + ` gen=${gen}`);
  try {
    const probe = await withTimeout(invoke("probe_stream_size", {
      url: cand.rawUrl || cand.url, referer: cand.referer || null,
      sessionId: cand.sessionId || null,
      headers: cand.headers || null }), 6000, null).catch(() => null);
    if (!ORCH.preparationAccepts(preparations.get(key), key, gen)
        || readinessCtx?.key !== key) return; // stale: page/episode moved
    const identity = expectedRuntimeFor(item, episode);
    const measured = await measureMissingDuration(cand, probe, identity);
    if (!ORCH.preparationAccepts(preparations.get(key), key, gen)
        || readinessCtx?.key !== key) return; // the measure took time
    const verdict = ORCH.probeVerdict(measured, cand, identity);
    if (verdict.state === "validated") {
      cand.validationState = "prepared";
      if (verdict.verifiedQuality) {
        cand.verifiedQuality = verdict.verifiedQuality;
        cand.qualityVerified = true;
      }
      prep.validated.add(id);
      prep.preparedAt = Date.now();
      logEvent(`prep-ready ms=${Date.now() - prep.startedAt}`
        + ` probeMs=${Date.now() - probeT0}`
        + ` discovered=${pool.length} quality=${verdict.verifiedQuality || 0}`
        + ` bitrate=${Math.round((verdict.verifiedBitrate || 0) / 1000)}kbps`
        + ` ep=${prep.identity.season ?? "-"}x${prep.identity.episode ?? "-"}`);
    } else if (verdict.state === "invalid") {
      markCandidateFailed(cand, verdict.category);
      if (playCtx) markProviderRejected(playCtx.item, playCtx.episode, cand, verdict.category);
      logEvent(`prep-invalid provider=${cand.source || cand.label || "?"}`
        + ` category=${verdict.category}`
        + ` attempt=${prep.attempted.size}/3`
        + (verdict.durationDetail
          ? ` side=${verdict.durationDetail.side}`
            + ` expected=${verdict.durationDetail.expectedSec}s`
            + ` actual=${Math.round(verdict.durationDetail.actualSec)}s`
            + ` allowed=${verdict.durationDetail.allowedSec}s`
          : ""));
    } else {
      logEvent(`prep-inconclusive provider=${cand.source || cand.label || "?"}`
        + ` attempt=${prep.attempted.size}/3`);
    }
  } finally {
    prep.validating = false;
    prepProbeRelease(key);
    paintReadiness();
  }
  // Still nothing validated and attempts remain: try the next
  // candidate, still one at a time.
  if (!prep.validated.size && !prep.cancelled
      && readinessCtx?.key === key) validatePrepared(item, episode);
}
// Start (or join) discovery for the episode Play will open, paint
// progressively, then preload the NEXT episode's sources behind it
// (queued single background hunt, never competing with playback).
function startReadiness(item, episode) {
  if (!item?.id || !allowedContent(item)) return;
  const key = workKey(item, episode);
  readinessCtx = { key, itemId: item.id, item, episode };
  // One preparation per exact identity; rejoining the same page
  // keeps its validated candidate, a cancelled one starts fresh
  // with a new generation so old probe results cannot land.
  let prep = preparations.get(key);
  if (!prep || prep.cancelled) {
    prep = { key, generation: ++prepGen, cancelled: false,
      identity: ORCH?.preparationIdentity
        ? ORCH.preparationIdentity(item, episode)
        : { key, contentId: item.id, season: episode?.season ?? null,
            episode: episode?.episode ?? null },
      attempted: new Set(), validated: new Set(),
      validating: false, startedAt: Date.now(), preparedAt: null,
      poolAt: null, slotWaits: 0 };
    preparations.set(key, prep);
    logEvent(`prep-start ep=${prep.identity.season ?? "-"}`
      + `x${prep.identity.episode ?? "-"} gen=${prep.generation}`);
  }
  paintReadiness();
  if (!settings.prefetchSources) return;
  ensureHls().catch(() => {}); // engine ready before Play, not during
  logEvent(`prep-hunt state=${prefetchCandidates(item, episode) || "off"}`);
  validatePrepared(item, episode);
  // Subtitles wait until a stream is actually ready (or 2.5s):
  // probing ~60 languages in batches competed with the source
  // hunt's fast lane for the same slow connection, delaying the
  // very stream the user is waiting for.
  const subT0 = Date.now();
  const subWait = setInterval(() => {
    if (readinessCtx?.key !== key) { clearInterval(subWait); return; }
    const ready = candidateCache.get(key)?.candidates?.length
      || loadPersistedCandidates(item, episode)?.candidates?.length;
    if (ready || Date.now() - subT0 > 2500) {
      clearInterval(subWait);
      discoverSubtitles(item, episode, () => paintReadiness());
      paintReadiness();
    }
  }, 300);
  clearInterval(readinessTimer);
  const t0 = Date.now();
  readinessTimer = setInterval(() => {
    if (readinessCtx?.key !== key || !["details", "season"].includes(view))
      { clearInterval(readinessTimer); return; }
    if (Date.now() - t0 > 90000) {
      clearInterval(readinessTimer);
      const cands = candidateCache.get(key)?.candidates || [];
      logEvent(`prep-timeout ms=${Date.now() - t0} stage=`
        + (ORCH?.prepStuckStage ? ORCH.prepStuckStage({
            validated: prep.validated.size, validating: prep.validating,
            discovered: cands.length,
            queued: !!queuedPrefetch
              && workKey(queuedPrefetch.item, queuedPrefetch.episode) === key,
            checking: !!inflightCandidates.get(key) }) : "?")
        + ` discovered=${cands.length} gen=${prep.generation}`);
      return;
    }
    drainPrefetchQueue(); // a queued prep must not wait forever
    paintReadiness();
    validatePrepared(item, episode);
    const run = inflightCandidates.get(key)?.run;
    const subs = subDiscovery.get(key);
    if ((!run || run.done) && subs?.state === "done")
      clearInterval(readinessTimer);
  }, 800);
  if (episode && item.episodes?.length) {
    const next = ORCH?.nextEpisodeOf
      ? ORCH.nextEpisodeOf(item.episodes, episode.season, episode.episode)
      : null;
    if (next) setTimeout(() => {
      if (readinessCtx?.key !== key
          || !["details", "season"].includes(view)) return;
      prefetchCandidates(item,
        { ...next, label: `S${next.season} E${next.episode}` });
    }, 1500);
  }
}

async function collectCandidatesInner(item, episode, run, opts = {}) {
  activeCandidateRuns.set(run.key, run);
  // Playfix: resolve TMDB id in parallel with provider search so
  // the Vidrift embed job never waits on the lookup serially.
  const tmdbWarm = tmdbIdFor(item).catch(() => null);
  const out = [];
  // Event-driven first stream: every found candidate wakes the
  // race below immediately instead of waiting for the next poll
  // tick plus an artificial quality threshold (that alone added
  // up to ~700ms after a stream was already in hand).
  let wakeRace = () => {};
  // Intake dedupe (v1.6.5): the same stream arriving via several
  // providers (different proxy referer / signed query) is ONE
  // candidate. It used to enter `out` per copy and only collapse
  // at ranking time, inflating counts, notifications and the
  // persisted cache. The richer copy (native / known quality)
  // wins in place; a different dub rendition stays distinct
  // because identity carries the audio kind.
  const outIndex = new Map();
  const pushOut = (c) => {
    annotateCandidate(c);
    // v1.8.53: which sources actually hand a direct MP4. One funnel, so
    // curated providers, repository plugins and addons are all counted
    // the same way, and lane order can use it.
    if (/\.mp4(\?|$)/i.test(String(c?.rawUrl || c?.url || "")) && (c?.source || c?.label))
      recordDirectMp4Source(c.source || c.label);
    if (!visibleCandidates([c]).length) return;
    if (candidateExpired(c)) return; // never queue a dead signed URL
    c.contentId = ORCH?.canonicalEpisodeId
      ? ORCH.canonicalEpisodeId(item, episode) : c.contentId;
    if (c.audioLang === "dub")
      c.audioLang = c.sourceLang && c.sourceLang !== "original"
        ? c.sourceLang : "en";
    if (!c.audioLang) c.audioLang = audioKind(c);
    const identity = ORCH?.sourceIdentity ? ORCH.sourceIdentity(c) : c.url;
    const prevIdx = outIndex.get(identity);
    if (prevIdx != null) {
      const prev = out[prevIdx];
      const richer = (x) => (x.native ? 2 : 0) + (qNum(x) ? 1 : 0);
      if (richer(c) > richer(prev)) out[prevIdx] = c;
      return;
    }
    outIndex.set(identity, out.length);
    out.push(c);
    if (!run.firstStreamAt) { run.firstStreamAt = Date.now();
      run.firstStreamPerf = performance.now();
      if (readinessCtx?.key === run.key)
        logEvent(`prep-first-candidate ms=${run.firstStreamAt - run.startedAt}`
          + ` provider=${c.source || c.label || "?"}`
          + ` kind=${c.kind || "?"} state=unprobed`
          + ` quality=${c.quality || 0}`); }
    run.timing?.mark("firstStream");
    wakeRace();
    run.notifyCandidates?.();
    // v1.8.31: validate on arrival, not on the 800ms readiness
    // poll (and never after that poll's 90s stop).
    if (readinessCtx?.key === run.key) validatePrepared(item, episode);
  };
  lastSourceRun = run;
  const setStatus = (key, name, state, extra = {}) => {
    // v1.8.85 (D4): a provider that never answered is not the first
    // provider. `failed` (and the statuses that never made a request) used
    // to stamp firstProvider, which put the mark before any real answer and
    // made the discovery gap unreadable for three rounds of fixes.
    if (state === "found" || state === "no-links" || state === "no-results"
        || state === "failed") {
      // Every provider answer is progress (TTFF/hunt-tail liveness),
      // not only the first one.
      run.lastProgressAt = Date.now();
      if (state !== "failed") {
        if (run.firstProviderPerf == null)
          run.firstProviderPerf = performance.now();
        run.timing?.mark("firstProvider");
      }
    }
    run.status.set(key, { name, state, ...extra });
    refreshCandidateSheet();
  };
  if (settings.streamUrl && item.id !== "__test__") {
    pushOut({ url: settings.streamUrl, kind: "direct", label: t("customStreamRow"),
      source: t("customStreamRow"), order: 0 });
    setStatus("custom", t("customStreamRow"), "found", { count: 1 });
  }
  const streamId = episode ? (episode.id || `${item.id}:${episode.season}:${episode.episode}`) : item.id;
  const norm = (x) => x.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  const want = norm(item.title);
  const clean = item.title.replace(/['’:.\-]/g, " ").replace(/\s+/g, " ").trim();
  const dubChosen = (opts.dubLang || settings.dubLang) !== "original";
  // v1.8.134 Fool Night: a Cinemeta anime with no romaji/native
  // searched one English spelling everywhere and read no-results
  // on every source. One bounded AniList identity lookup (900ms
  // race, prep usually already did it on Details) supplies the
  // spellings anime sites index; timeout = hunt as before.
  if (isLikelyAnime(item) && !item.romajiTitle && !item.nativeTitle) {
    try {
      const a = await withTimeout(malViaAniList(item), 900);
      if (a?.romajiTitle) item.romajiTitle = a.romajiTitle;
      if (a?.nativeTitle) item.nativeTitle = a.nativeTitle;
      if (a?.synonyms?.length && !item.synonyms?.length)
        item.synonyms = a.synonyms;
      if (a) logEvent(`anime-identity romaji=${item.romajiTitle || "-"}`
        + ` native=${item.nativeTitle ? 1 : 0}`);
    } catch { /* identity lookup is enrichment, never a gate */ }
  }
  const altTitles = [item.romajiTitle, item.nativeTitle,
    ...(item.synonyms || [])]
    .filter((x) => x && x !== item.title);
  // Short core name first ("re zero"), then the full catalogue
  // title: sites index the short name, and searching every source
  // for "Re Zero Starting Life in Another World 1 2" read "No
  // match" on 195 of 205 sources in his screenshot (v1.5.6).
  const coreQ = ORCH?.coreTitle ? ORCH.coreTitle(item.title) : "";
  const plainQueries = ORCH?.huntTitleQueries
    ? ORCH.huntTitleQueries(item.title,
        { season: huntSeasonOf(item, episode), episode: episode?.episode,
          episodeName: episode?.name || null,
          year: item.year, altTitles, anime: isLikelyAnime(item) })
    : [clean];
  const dubBase = coreQ || clean;
  const dubQueries = [
    `${dubBase} dubbed`,
    ...(() => { const dl = opts.dubLang || settings.dubLang;
      if (!dl || dl === "original") return [];
      const L = LANGS.find((l) => l[0] === dl);
      return [`${dubBase} ${L?.[1] || dl} dub`, `${dubBase} ${L?.[2] || ""} dub`,
        dl === "ar" ? `${dubBase} مدبلج عربي` : `${dubBase} ${dl} dubbed`];
    })(),
  ];
  // Dub queries first ONLY when a dub is actually chosen. They used
  // to run first unconditionally, so with Original audio every
  // provider burned two search timeouts on مدبلج/dubbed before the
  // plain episode query — 24s with zero sources (his screenshot).
  // With Original, plain/episode/romaji queries go first and the
  // dub hunt continues behind playback for the panel.
  // Foreground/background query budget (v1.7.9): first queries
  // can start playback; the rest enrich behind it instead of
  // every provider burning every query up front (29.9s / 74
  // sources, no stream, in his BoJack screenshot).
  const queryPlan = ORCH?.huntQueryPlan
    ? ORCH.huntQueryPlan(plainQueries, dubQueries, dubChosen)
    : { foreground: plainQueries.slice(0, 2), background: [] };
  const queries = queryPlan.foreground;
  // Best page + dub-labelled pages + runner-up: taking only the top
  // search result is exactly how dub copies were missed.
  const pickResults = (scored, seenPages) => {
    const fresh = scored.filter((x) => !seenPages.has(x.r.url));
    const picks = [];
    const add = (x) => { if (x && picks.length < 3 && !picks.includes(x)) picks.push(x); };
    add(fresh[0]);
    add(fresh.find((x) => audioKind({ title: x.r.title }) !== "original"));
    add(fresh[1]);
    return picks;
  };
  const scoreResults = (results) => visibleCandidates(results || []).map((r) => {
    // Title/episode/year match model (orchestrator.js): exact
    // phrase + right episode + right year win; wrong episode,
    // wrong year and stray sequel numbers are penalized, so the
    // hunt opens the right work's page first on every server.
    // Score the visible title AND the URL slug: Arabic-titled
    // cards still carry /re-zero-episode-2/ in the URL.
    const gotTitles = [r.title,
      ORCH?.resultSlugTitle ? ORCH.resultSlugTitle(r.url) : ""].filter(Boolean);
    const score = ORCH?.resultMatchScore
      ? ORCH.resultMatchScore([item.title, ...altTitles], gotTitles,
          { year: item.year, anime: isLikelyAnime(item),
            movie: !episode,
            episodeName: episode?.name || null,
            ...huntTargetOf(item, episode) })
      : want.filter((w) => norm(r.title).includes(w)).length * 3;
    return { r, score };
  }).filter((x) => x.score >= 4).sort((a, b) => b.score - a.score);

  // Curated providers ALWAYS run (FaselHD, EgyBest, MyCima, Shahid4u,
  // Wecima, Anime4up, …) — even if the matching repository extension
  // is disabled or not installed at all. Only the explicit Built-in
  // provider toggle in Extensions turns one off. Aliases that share a
  // display name (Faselhd/FaselHDX, TopCinema variants) run once.
  const jobs = [];
  // CloudStream extractor stage: EVERY embed link a provider
  // returns is an extractor input, never a playable candidate.
  // Only the direct streams extraction resolves enter `out`.
  let extractionPending = 0, extractionTried = 0;
  // Bounded, deduplicated extraction (v1.6.5): firing 40
  // extractors at once flooded the connection, and the same embed
  // page returned by several providers was extracted once per
  // copy. The pool caps concurrency at 4, shares one extraction
  // per embed URL, and drops queued work when the hunt is
  // abandoned. Pending is decremented exactly once (finally) —
  // the old catch path could decrement/release twice.
  const extractPool = ORCH?.createDedupedTaskPool
    ? ORCH.createDedupedTaskPool({ concurrency: 4 }) : null;
  const seenEmbedUrls = new Set();
  // v1.8.40: the gate now outlives the first `playing` event when
  // the stream has no buffer cushion yet (ORCH.enrichmentGateActive),
  // so hundreds of plugin searches and extractor fetches stop
  // competing with the segment that is trying to fill the player.
  // Paused playback releases it immediately; 45s is the hard cap so
  // enrichment can never be starved forever.
  let cushionGateSince = 0;
  const enrichmentGateOpen = () => {
    const v = $("#p-video");
    const shown = !!$("#player")?.classList.contains("show");
    const playing = !!(shown && v && !v.paused && !v.ended);
    const cushionOk = !playing || playbackBufferCushion();
    const active = ORCH?.enrichmentGateActive
      ? ORCH.enrichmentGateActive({ hasStream: out.length > 0,
          gateUntil: firstFrameGateUntil, now: Date.now(), playing, cushionOk,
          cushionSince: cushionGateSince, maxWaitMs: 45000 })
      : out.length > 0 && Date.now() < firstFrameGateUntil;
    if (active && !cushionGateSince) cushionGateSince = Date.now();
    if (!active) cushionGateSince = 0;
    return !active;
  };
  const waitFirstFrameGate = async () => {
    while (!run.abandoned && !enrichmentGateOpen())
      await new Promise((r) => setTimeout(r, 160));
  };
  const extractEmbed = (cand, onFound) => {
    if (!invoke || run.abandoned || cand.kind !== "embed"
        || !visibleCandidates([cand]).length) return;
    const isNew = !seenEmbedUrls.has(cand.url);
    if (isNew && extractionTried >= 40) return;
    if (isNew) { seenEmbedUrls.add(cand.url); extractionTried++; }
    extractionPending++;
    jobs.push((async () => {
      const t0x = Date.now();
      try {
        const doExtract = async () => {
          // Queued extraction is enrichment once a stream exists;
          // it must not compete with the first frame (v1.8.3).
          await waitFirstFrameGate();
          let links = null;
          try { links = await withTimeout(invoke("extract_stream", { url: cand.url, provider: cand.source || cand.label || "Server" }),
            Math.min(9000, Math.max(5000, settings.sourceTimeoutSec * 2200))); }
          catch { /* extraction failed: server dropped */ }
          const direct = (links || []).filter((l) => l.kind !== "embed");
          recordPlaybackMetric(direct.length ? "extract-ok" : "extract-fail");
          return direct;
        };
        const direct = extractPool
          ? await extractPool.run(cand.url, doExtract,
              { isCancelled: () => run.abandoned }) || []
          : await doExtract();
        recordServer(cand, direct.length ? "extract-ok" : "extract-fail",
          Date.now() - t0x, huntCtx);
        if (direct.length) onFound?.(direct.length);
        for (const l of direct)
          pushOut(directCandidate(l, { native: cand.native, label: cand.label,
            source: cand.source, title: cand.title, order: Math.max(0, (cand.order ?? 2) - 1),
            sourceLang: cand.sourceLang,
            audioLang: l.audioLang || (ORCH?.dubKindFromEmbedUrl
              ? ORCH.dubKindFromEmbedUrl(cand.url, cand.sourceLang) : null) }));
      } finally { extractionPending--; }
    })().catch(() => {}));
  };
  const seenNames = new Set();
  // Animation film with an IMDb identity (Spider-Man: Across the
  // Spider-Verse, v1.8.114) is a foreign movie hunt, not an anime
  // hunt: a slim item with no country/language read as likely
  // anime, anime cores filled the fast lane, and SFlix/HydraHD +
  // TMDB/IMDb embed families waited in the tail. Confirmed
  // Japanese anime films keep the anime hunt.
  const animeTitle = episode ? isLikelyAnime(item)
    : isAnime(item) || (isLikelyAnime(item) && !imdbIdOf(item));
  const huntCtx = { item, episode };
  const providerFit = (x) =>
    // Audited baseline first (Wecima/FaselHD/EgyBest/Aflaam/MyCima
    // for Arabic; HiAnime/Reanime/GogoAnime/AnimeGG for
    // anime), then chosen-dub language, then live server memory —
    // a baseline favourite that keeps failing on this network is
    // demoted by memory instead of blocking every cold start.
    (ORCH?.sourcePriorityScore ? ORCH.sourcePriorityScore(x, animeTitle) : 0)
    + (animeTitle && x.animeOnly ? 80 : 0)
    + (!episode && !animeTitle && x.movieOnly ? 80 : 0)
    + (x.verified ? 25 : 0)
    + (x.language === (opts.dubLang || settings.dubLang) ? 70 : 0)
    + (x.language === "ar" ? 10 : 0)
    + serverNameScore(x.name, huntCtx);
  let providers = NATIVE_PROVIDERS.filter((x) => allowedPlugin(x) && providerEnabled(x.internalName))
    // Anime-only sources never waste hunt slots on live-action,
    // and live-action hunts start faster for it.
    .filter((x) => animeTitle || !x.animeOnly)
    // Foreign movie sources repeatedly read no-results on anime
    // episode hunts (his 20:33Z log) while taking lane slots
    // from the anime sources that answer; anime movies keep them.
    .filter((x) => !(animeTitle && episode && x.movieOnly))
    .filter((x) => !seenNames.has(x.name.toLowerCase()) && seenNames.add(x.name.toLowerCase()))
    .sort((a, b) => providerFit(b) - providerFit(a));
  try { if (ORCH?.planServerTiers) {
    const plan = ORCH.planServerTiers(serverMemory(), providers,
      memoryContext(item, episode));
    // v1.5.8: the plan used to be computed and only logged.
    // Reliable/promising providers now actually run first,
    // degraded/unavailable last; fit order breaks ties and
    // nobody is dropped.
    const tierRank = { reliable: 0, promising: 1, unverified: 2,
      degraded: 3, unavailable: 4 };
    providers = [...plan.annotated]
      .sort((a, b) => (tierRank[a.tier] ?? 2) - (tierRank[b.tier] ?? 2)
        || b.score - a.score || a.index - b.index)
      .map((x) => x.provider);
    if (plan.diagnostics.promising)
      phaseLog(`server-memory providers=${plan.diagnostics.providers}`
        + ` promising=${plan.diagnostics.promising}`
        + ` tiers=${JSON.stringify(plan.diagnostics.tiers)}`);
  } } catch (e) { phaseLog(`server-memory tier order skipped: ${e?.message || e}`); }
  // v1.8.41: the source that played this title last time goes first,
  // then the providers this machine has measured as fast. One order,
  // one path: the same lanes and the same request budget, only the
  // order in which they go out changes.
  try {
    const remembered = rememberedEntry(item, episode);
    if (ORCH?.planProviderOrder) {
      const before = providers.slice(0, 3).map((p) => p.internalName).join(",");
      providers = ORCH.planProviderOrder(providers,
        { remembered, memory: serverMemory(),
          // v1.8.44: Arabic providers first, foreign after. The group
          // policy lives in ranking.js with its basis documented there.
          groupOf: (name) => (settings.providerOrder === "foreign-first"
            && window.MivoRanking?.groupRank
            ? window.MivoRanking.groupRank(name) : 0),
          // v1.8.53: a source measured to hand a direct MP4 gets the
          // earlier lane, because its first frame does not wait for a
          // whole segment. Counted per source name, never assumed.
          directOf: (name) => ORCH?.directMp4Count
            ? ORCH.directMp4Count(directMp4Store, name) : 0 });
      const after = providers.slice(0, 3).map((p) => p.internalName).join(",");
      if (after !== before) phaseLog(`provider order ${before} -> ${after}`);
    }
  } catch { /* ordering is an optimisation, never a failure */ }
  // v1.8.53: the core sources head every hunt (his fixed first tier),
  // in their declared order, ahead of whatever the memory and the group
  // policy decided. A demoted core is simply left out, so the next
  // source takes its slot instead of the user waiting on it.
  try {
    if (window.MivoRanking?.planCoreOrder) {
      const plan = window.MivoRanking.planCoreOrder(providers, coreBreaker,
        { anime: animeTitle });
      providers = plan.order;
      if (plan.cores.length || plan.demoted.length)
        phaseLog(`core tier: ${plan.cores.join(",") || "none"}`
          + (plan.demoted.length ? ` demoted=${plan.demoted.join(",")}` : ""));
    }
  } catch { /* the tier is a head on the order, never a failure */ }
  // Fast lane (v1.5.3 audit): only the five best-fit providers
  // search immediately. The old eight-provider/two-query burst
  // fired 20-35 HTTP requests at t=0 on a slow line and a Core 2
  // Duo, strangling the fastest source itself. The tail still
  // runs — after a first stream or a real deadline — and enriches
  // behind playback; nothing is skipped.
  // Series pin: pinned provider heads the hunt and the fast lane
  // narrows to it, so reopen/next-episode does not re-search every
  // source; the tail releases as fallback if it fails/slow.
  const seriesPin = episode ? seriesPinOf(item) : null;
  if (seriesPin) {
    const at = providers.findIndex((p) =>
      p.internalName === seriesPin.provider || p.name === seriesPin.provider);
    if (at > 0) providers.unshift(providers.splice(at, 1)[0]);
    if (at >= 0) phaseLog(`series-pin provider=${seriesPin.provider} host=${seriesPin.host || "-"} q=${seriesPin.quality || "-"} audio=${seriesPin.audioLang || "-"} sub=${seriesPin.subLang || "-"}`);
  }
  const laneGate = async (idx, fastLane = 5, tailAfterMs = 3500) => {
    if (idx < fastLane) return;
    // Tail slots release on a stagger, including AFTER a stream
    // lands: releasing everything at first-stream flooded the
    // connection during the first segment (v1.7.9).
    while (!run.abandoned) {
      const until = ORCH?.huntLaneTargetMs
        ? ORCH.huntLaneTargetMs({ index: idx, fastLane, tailAfterMs,
            startedAt: run.startedAt, firstStreamAt: run.firstStreamAt })
        : run.startedAt + tailAfterMs;
      if (Date.now() >= until) { await waitFirstFrameGate(); return; }
      await new Promise((r) => setTimeout(r,
        Math.min(160, Math.max(20, until - Date.now()))));
    }
  };
  providers.forEach((prov, provIdx) => {
    setStatus(`cur:${prov.internalName}`, prov.name, "queued");
    let finishHunt = () => {};
    jobs.push((async () => {
      await laneGate(provIdx, seriesPin ? 3 : 5, seriesPin ? 1800 : 3500); // v1.8.133 pin + backups: a full pinned server must not strand the episode // v1.8.110 regression restore: anime lane 3 + 6s tail (v1.8.109) made anime open slow; verified sources waited behind unverified core
      setStatus(`cur:${prov.internalName}`, prov.name, "searching");
      // v1.8.82: one provider's own time, split into its two requests.
      const provT0 = Date.now();
      let searchMs = -1, linksMs = -1, pagesFetched = 0;
      let found = 0, responded = false, dubFound = false, anyLinks = false, matched = false;
      let queried = false, huntRecorded = false, failReason = "", lastHuntError = null, lastHuntUrl = null;
      // Record the hunt outcome exactly once, whatever path the
      // job ends on (settle, invoke reject, abandon). Outside the
      // hunt-provider log condition below: a provider that never
      // responded is exactly the denominator measurement needs.
      // found is a lower bound — embed extraction is async and
      // may land after this provider settles.
      finishHunt = () => {
        if (huntRecorded) return;
        huntRecorded = true;
        recordHunt(prov.name, { queried, responded, matched,
          anyLinks, found: found > 0, abandoned: run.abandoned });
      };
      const seenPages = new Set();
      const searchBase = () => Math.min(2600, Math.max(1800, settings.sourceTimeoutSec * 667));
      // v1.8.40: the budget is a scheduling deadline, not a verdict
      // on the source. It grows while the hunt has found nothing
      // (measured 2026-12-17: Akwam answers a search in 7-10s and
      // Aflaam in 3.5s against a flat 2.6s budget, so both were
      // dropped and the hunt ended at its 20s cap with nothing),
      // and the answer that lands after it is still used below.
      const searchBudget = () => (ORCH?.searchBudgetMs
        ? ORCH.searchBudgetMs({ baseMs: searchBase(), ceilingMs: 7000,
            elapsedMs: Date.now() - run.startedAt, found: out.length })
        : searchBase());
      const useResults = async (results) => {
        if (!results || run.abandoned || seenPages.size >= 5) return;
        responded = true;
        const picks = pickResults(scoreResults(results), seenPages);
        if (picks.length) matched = true;
        // season/episode ride along (v1.7.3): anime search lands
        // on a series index page with no player — Rust follows
        // the wanted episode's anchor / episode API from there.
        // Open the picked pages in PARALLEL: sequentially, a slow
        // top page (links fetch up to its full timeout) gated the
        // runner-up/dub page behind it, so the first stream waited
        // on the slowest page instead of the fastest.
        await Promise.all(picks.map(async (pick) => {
          if (seenPages.size >= 5 || seenPages.has(pick.r.url)) return;
          seenPages.add(pick.r.url);
          let links = null;
          // v1.8.98: a links answer that lands after the deadline
          // is still used, like search late answers. His SFlix
          // log read pages=1 streams=0 at linksMs 8.7s against
          // the 9s cap — the foreign clean extraction was paid
          // for and then dropped, and branded Arabic played.
          const useLinks = (lateLinks) => {
            if (!lateLinks?.length || run.abandoned) return;
            if (Date.now() - run.startedAt >= 30000) return;
            run.timing?.mark("firstLinks");
            for (const l of lateLinks) {
              anyLinks = true;
              const cand = l.kind === "embed"
                ? { url: l.url, kind: "embed", native: true, label: prov.name, source: prov.name,
                    name: l.name, title: pick.r.title, quality: l.quality, order: 1, sourceLang: prov.language }
                : directCandidate(l, { native: true, label: prov.name, source: prov.name,
                    title: pick.r.title, order: 1, sourceLang: prov.language });
              if (isPlayable(cand)) { pushOut(cand); found++; }
              else extractEmbed(cand, (n) => { found += n; });
              if (audioKind(cand) !== "original") dubFound = true;
            }
          };
          try { links = await withLateAnswer(invoke("provider_links",
            { provider: prov.internalName, url: pick.r.url,
              season: huntTargetOf(item, episode).season,
              episode: episode?.episode ?? null,
              altEpisode: huntTargetOf(item, episode).altEpisodes[0] ?? null })
            .catch((e) => { failReason = failReason || String(e?.message || e).slice(0, 80); throw e; }),
            Math.min(6000, Math.max(3500, settings.sourceTimeoutSec * 1500)), // v1.8.132 zero-link pages ate 10s of weak line
            useLinks); } catch (e) { lastHuntError = e; lastHuntUrl = pick.r.url;
              failReason = failReason || String(e?.message || e).slice(0, 80); }
          pagesFetched++;
          // v1.8.88: linksMs is when the first page answered, even
          // with no extractable links - his log read linksMs=-1
          // beside pages=5, which looks like links were never
          // attempted when extraction is exactly what failed.
          if (linksMs < 0) linksMs = Date.now() - provT0;
          if (links && links.length) run.timing?.mark("firstLinks");
          for (const l of links || []) {
            anyLinks = true;
            const cand = l.kind === "embed"
              ? { url: l.url, kind: "embed", native: true, label: prov.name, source: prov.name,
                  name: l.name, title: pick.r.title, quality: l.quality, order: 1, sourceLang: prov.language }
              : directCandidate(l, { native: true, label: prov.name, source: prov.name,
                  title: pick.r.title, order: 1, sourceLang: prov.language });
            if (isPlayable(cand)) { pushOut(cand); found++; }
            else extractEmbed(cand, (n) => { found += n;
              setStatus(`cur:${prov.internalName}`, prov.name, "found", { count: found }); });
            if (audioKind(cand) !== "original") dubFound = true;
          }
        }));
      };
      const runQuery = async (q) => {
        if (run.abandoned || seenPages.size >= 5) return;
        queried = true;
        let results = null;
        try { results = await withLateAnswer(
          invoke("provider_search", { provider: prov.internalName, query: q })
            .catch((e) => { failReason = failReason || String(e?.message || e).slice(0, 80); throw e; }),
          searchBudget(),
          (late) => { if (Date.now() - run.startedAt < 30000) useResults(late); });
        } catch (e) { lastHuntError = e;
          failReason = failReason || String(e?.message || e).slice(0, 80); }
        if (searchMs < 0) {
          searchMs = Date.now() - provT0;
          run.timing?.mark("firstSearch");
        }
        await useResults(results);
      };
      // Foreground wave: only the top two providers run a second
      // query in parallel; everyone else starts with the single
      // best query so t=0 stays a handful of requests.
      // v1.8.133: every provider runs both foreground queries.
      // Providers idx>=2 used to run only queries[0] (the core
      // "dexter") and the full title was excluded from background,
      // so "dexter resurrection" never searched there at all.
      const fg = queries;
      const batches = provIdx < 2 && fg.length > 1
        ? [fg.slice(0, 2), ...fg.slice(2).map((q) => [q])]
        : fg.map((q) => [q]);
      for (const batch of batches) {
        if (run.abandoned || seenPages.size >= 5) break;
        await Promise.all(batch.map(runQuery));
        if ((found || anyLinks) && (!dubChosen || dubFound)) break;
      }
      // Background queries: only when the foreground found
      // nothing (they are this provider's remaining chance), or
      // a top provider still hunting a real dub for the panel.
      // They stagger behind the foreground wave, never with it.
      const bg = queryPlan.background;
      if (bg.length && !run.abandoned && seenPages.size < 5
          && ((!found && !anyLinks)
            || (provIdx < 3 && !dubFound && (dubChosen || out.length)))) {
        await laneGate(provIdx + 6, 5, 5000);
        for (const q of bg) {
          if (run.abandoned || seenPages.size >= 5) break;
          await runQuery(q);
          if ((found || anyLinks) && (!dubChosen || dubFound)) break;
          if (found && !dubChosen && provIdx >= 3) break;
        }
      }
      // v1.8.82: the hunt is the largest gap in the ttff line, and one
      // number cannot say whether the time went to the search page or to
      // the player page. This splits a provider into searchMs
      // (provider_search) and linksMs (provider_links = page + extract).
      finishHunt();
      const huntState = found ? "found" : matched ? "no-links"
        : responded ? "no-results" : "failed";
      logEvent(`hunt-provider provider=${prov.internalName}`
        + ` searchMs=${searchMs} linksMs=${linksMs}`
        + ` pages=${pagesFetched} streams=${found}`
        + ` dub=${dubFound ? 1 : 0} state=${huntState}`
        + (failReason ? ` reason=${JSON.stringify(failReason)}` : ""),
        { provider: prov.internalName, url: lastHuntUrl, error: lastHuntError,
          reason: failReason ? failReason.replace(/\s+/g, "-")
            : huntState === "found" ? "-" : huntState,
          work: item?.id, ep: episode ? `S${episode.season}E${episode.episode}` : "-",
          ms: Date.now() - provT0 });
      setStatus(`cur:${prov.internalName}`, prov.name,
        found ? "found" : matched ? "no-links"
          : responded ? "no-results" : "failed", { count: found });
      // v1.8.53: only a hard fail (no answer at all) counts against a
      // core. A source that answered and had nothing is not broken, so
      // it keeps its slot.
      if (window.MivoRanking?.recordCoreOutcome
          && window.MivoRanking.coreTierOf(prov.internalName, { anime: animeTitle }))
        coreBreaker = window.MivoRanking.recordCoreOutcome(coreBreaker,
          prov.internalName, found ? "ok" : responded ? "soft" : "hard");
    })().catch((e) => {
      logEvent(`hunt-provider provider=${prov.internalName} state=failed`,
        { provider: prov.internalName, url: lastHuntUrl, error: e, reason: "invoke-failed",
          work: item?.id, ep: episode ? `S${episode.season}E${episode.episode}` : "-" });
      // An invoke reject is a hunt outcome too (queried, no
      // response) — finishHunt is once-only, so a job that
      // already recorded on settle does not double-count.
      try { finishHunt(); } catch { /* measurement only */ }
      setStatus(`cur:${prov.internalName}`, prov.name, "failed");
    }));
  });

  // Repository extensions through a bounded worker pool. Dead
  // domains rest (v1.8.14): one that did not respond last time is
  // not re-hunted on every Play, and invented slug.com domains
  // are capped per hunt (rotated) instead of flooding it — his
  // sheet was a wall of identical "Site did not respond" rows.
  // v1.8.26 item 4: an Anime-only plugin is not queried for a
  // movie (etc.) — declared tvTypes gate the pool before planning.
  const huntKind = isLikelyAnime(item) ? "anime"
    : item.media_type === "series" ? "series" : "movie";
  const exts = engineExtensions(item).filter((x) =>
    !ORCH?.tvTypesMatchTitle || ORCH.tvTypesMatchTitle(x.tvTypes, huntKind));
  const extPlan = ORCH?.planExtensionHunt
    ? ORCH.planExtensionHunt(exts, domainHealth(),
        { deep: !!opts.deep })
    : { run: exts.filter((x) => x.domain), resting: [], deferred: [] };
  const restingSet = new Set(extPlan.resting);
  const deferredSet = new Set(extPlan.deferred);
  for (const ext of exts)
    setStatus(`ext:${ext.internalName}`, ext.name,
      !ext.domain ? "no-domain"
        : restingSet.has(ext) ? "resting"
        : deferredSet.has(ext) ? "deferred" : "queued",
      { guessed: ext.guessed, domain: ext.domain });
  const extQueue = extPlan.run
    .map((x, i) => ({ x, i }))
    .sort((a, b) => (a.i - b.i)
      + Math.max(-40, Math.min(40,
          (serverNameScore(b.x.name, huntCtx) - serverNameScore(a.x.name, huntCtx)) / 10)))
    .map(({ x }) => x);
  const extWorker = async (workerIdx = 0) => {
    // One plugin worker races immediately (the top-ranked real-
    // domain plugin); the rest are background enrichment after a
    // first stream / deadline, so guessed-domain searches never
    // compete with the audited fast lane.
    if (workerIdx >= 1) await laneGate(workerIdx + 4, 5, 4000);
    while (extQueue.length && !run.abandoned) {
      await waitFirstFrameGate();
      if (run.abandoned) break;
      // Guessed slug.com domains (~47% of starter plugins) never
      // compete with the foreground wave: they start only after
      // a stream exists or 7s passed with nothing (v1.7.9).
      let pickIdx = extQueue.findIndex((x) => !x.guessed
        || out.length || Date.now() - run.startedAt > 7000);
      if (pickIdx < 0) {
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      const ext = extQueue.splice(pickIdx, 1)[0];
      setStatus(`ext:${ext.internalName}`, ext.name, "searching",
        { guessed: ext.guessed, domain: ext.domain });
      let found = 0, responded = false, dubFound = false, anyLinks = false, matched = false;
      let errorKind = null; // "fail" no answer · "useless" answered, unusable
      try {
        // Plugins searched ONLY the full title + season/episode
        // numbers before v1.5.6 — the exact query sites do not
        // index. Core name first, full title second.
        const baseQs = plainQueries.slice(0, 2);
        const wantDub = opts.dubLang || settings.dubLang;
        const extDubQ = [
          ...(ext.language === "ar" || wantDub === "ar" ? [`${dubBase} مدبلج`]
            : ext.language === "en" || ext.language === wantDub
              ? [`${dubBase} dubbed`] : []),
          ...(wantDub && wantDub !== "original" && ext.language === wantDub
            ? [`${dubBase} ${LANGS.find((l) => l[0] === wantDub)?.[1] || wantDub} dub`] : [])];
        // Two queries max per plugin (one for guessed domains):
        // hundreds of plugins × three queries × three search
        // templates was the flood behind the 30s hunt.
        const extQueries = [...new Set(wantDub && wantDub !== "original"
          ? [...extDubQ, ...baseQs] : [...baseQs, ...extDubQ])]
          .slice(0, ext.guessed ? 1 : 2);
        const seenPages = new Set();
        // v1.8.40: the result handling moved into one function so
        // the answer that lands after the deadline (withLateAnswer)
        // runs through exactly the same scoring and page opening.
        const useExtResults = async (results) => {
          if (!results || run.abandoned || seenPages.size >= 4) return;
          // v1.8.53: the site tells us its current address every time it
          // moves - a 301 to a new domain answers with result URLs on
          // the new host. Learn it here instead of keeping mirrors by
          // hand; it is the same record the archive reader writes.
          const moved = ORCH?.learnedHostFromResults
            ? ORCH.learnedHostFromResults(results, ext.domain) : null;
          if (moved) {
            ext.domain = moved;
            ext.guessed = false;
            savePluginDomain(ext.internalName,
              { d: moved, c: "redirect", v: ext.version ?? null, t: Date.now() });
          }
          const picks = pickResults(scoreResults(results), seenPages);
          if (picks.length) matched = true;
          // Picked pages in parallel, same as curated providers:
          // the fastest page wins, not the slowest.
          await Promise.all(picks.map(async (pick) => {
            if (seenPages.size >= 4) return;
            seenPages.add(pick.r.url);
            const links = await withTimeout(invoke("provider_links_ext",
              { internal: ext.internalName, url: pick.r.url,
                season: huntTargetOf(item, episode).season,
                episode: episode?.episode ?? null,
                altEpisode: huntTargetOf(item, episode).altEpisodes[0] ?? null }),
              Math.min(9000, Math.max(5000, settings.sourceTimeoutSec * 2200)));
            for (const l of links || []) {
              anyLinks = true;
              const cand = l.kind === "embed"
                ? { url: l.url, kind: "embed", native: true, label: ext.name, source: ext.name,
                    name: l.name, title: pick.r.title, quality: l.quality, order: 2, sourceLang: ext.language }
                : directCandidate(l, { native: true, label: ext.name, source: ext.name,
                    title: pick.r.title, order: 2, sourceLang: ext.language });
              if (isPlayable(cand)) { pushOut(cand); found++; }
              else extractEmbed(cand, (n) => { found += n;
                setStatus(`ext:${ext.internalName}`, ext.name, "found",
                  { count: found, guessed: ext.guessed, domain: ext.domain }); });
              if (audioKind(cand) !== "original") dubFound = true;
            }
          }));
        };
        for (const q of extQueries) {
          if (run.abandoned) break;
          if (seenPages.size >= 4 || ((found || anyLinks)
              && (wantDub === "original" || !wantDub || dubFound))) break;
          // v1.8.40: same deadline discipline as the curated
          // providers - the budget grows while nothing has been
          // found, and an answer that lands after it is still used
          // instead of discarded (withLateAnswer).
          let err = null;
          const searchP = invoke("provider_search_ext",
            { internal: ext.internalName, iconUrl: ext.iconUrl || null,
              domain: ext.domain, query: q })
            .catch((e) => { err = e; throw e; });
          const extBudget = ORCH?.searchBudgetMs
            ? ORCH.searchBudgetMs({ baseMs: Math.min(3500, settings.sourceTimeoutSec * 1000),
                ceilingMs: 8000, elapsedMs: Date.now() - run.startedAt, found: out.length })
            : Math.min(3500, settings.sourceTimeoutSec * 1000);
          const results = await withLateAnswer(searchP, extBudget,
            (late) => { if (Date.now() - run.startedAt < 30000) useExtResults(late); });
          if (err) {
            // The site answered (HTTP error / no usable search
            // page) or never did (DNS/TLS): different rest times.
            errorKind = /HTTP \d|No results/i
              .test(String(err?.message || err)) ? "useless" : "fail";
          }
          if (results) responded = true;
          // No answer from this host: a second query to the same
          // dead domain only burns another timeout.
          if (!results && !responded) break;
          await useExtResults(results);
        }
      } catch { /* failed */ }
      // Domain health: answered-and-usable clears the rest,
      // dead/unusable earns one (never while offline/abandoned).
      if (!run.abandoned)
        recordDomain(ext, found || matched || responded ? "ok"
          : errorKind || "fail");

      setStatus(`ext:${ext.internalName}`, ext.name,
        found ? "found" : matched ? "no-links"
          : responded ? "no-results" : "failed",
        { count: found, guessed: ext.guessed, domain: ext.domain });
    }
  };
  // The top plugins (عرب أنمي repo first for anime) race now;
  // hundreds of guessed-domain searches enrich behind playback
  // instead of strangling the fast lane at t=0.
  jobs.push((async () => {
    // Four workers, not eight: on his line/CPU the extra four
    // only queued behind the same connection (v1.7.9).
    await Promise.all(Array.from({ length: 4 }, (_, i) => extWorker(i)));
  })().catch(() => {}));

  sourcesList().filter((y) => y.enabled && allowedPlugin(y))
    .forEach((x, addonIdx) => {
    setStatus(`addon:${x.id}`, x.name, "queued");
    jobs.push((async () => {
      await laneGate(addonIdx + 4, 5, 4000);
      if (run.abandoned) return;
      setStatus(`addon:${x.id}`, x.name, "searching");
      let found = 0, responded = false;
      try {
        const data = await withTimeout(invoke("get_streams",
          { baseUrl: x.baseUrl, mediaType: item.media_type, id: streamId }), Math.min(2600, Math.max(1800, settings.sourceTimeoutSec * 667)));
        if (data) responded = true;
        const addonStreams = (data?.streams || []).filter((st) => st.url && /^https?:\/\//i.test(st.url))
          .sort((a, b) => (audioKind({ name: b.name, title: b.title }) !== "original")
            - (audioKind({ name: a.name, title: a.title }) !== "original"));
        const sessionByHost = new Map();
        for (const st of addonStreams.slice(0, 80)) {
          let host = "";
          try { host = new URL(st.url).hostname; } catch { /* keep */ }
          const reqH = st.behaviorHints?.proxyHeaders?.request || {};
          // Dedupe key is a hash: secret values themselves are
          // never retained in hunt state.
          const secretRaw = `${host}|${reqH.Cookie || reqH.cookie || ""}`
            + `|${reqH.Authorization || reqH.authorization || ""}`;
          let secretHash = 5381;
          for (let i = 0; i < secretRaw.length; i++)
            secretHash = ((secretHash * 33) ^ secretRaw.charCodeAt(i)) >>> 0;
          const secretKey = `${host}|${secretHash}`;
          let prepared = sessionByHost.get(secretKey);
          if (!prepared) {
            prepared = await prepareAddonCandidate(st, x.name);
            sessionByHost.set(secretKey, prepared);
          } else {
            prepared = await prepareAddonCandidate(
              { ...st, sessionId: prepared.sessionId }, x.name);
          }
          pushOut({ ...prepared, kind: "direct",
            label: (st.title || st.name || x.name).split("\n")[0],
            source: x.name, name: st.name, title: st.title,
            quality: qualityOf(st), order: 2,
            subtitles: st.subtitles || null,
            audioTracks: st.audioTracks || null });
          found++;
        }
      } catch { /* failed */ }
      setStatus(`addon:${x.id}`, x.name,
        found ? "found" : responded ? "no-results" : "failed", { count: found });
    })().catch(() => setStatus(`addon:${x.id}`, x.name, "failed")));
  });
  // Built-in servers: extractor inputs only. The video is pulled
  // out and played in Mivo's player; if extraction finds nothing
  // the server contributes no candidate at all.
  if (imdbIdOf(item) || /^\d+$/.test(String(item.tmdb_id || item.moviedb_id || "")))
    EMBED_SERVERS.filter((x) => providerEnabled(x.id))
      .sort((a, b) => ((a.priority || 9) - (b.priority || 9)) * 20
        + serverNameScore(t("server")(b.n), huntCtx)
        - serverNameScore(t("server")(a.n), huntCtx)
        // v1.8.134: anime carrying a TMDB id (Fool Night
        // moviedb 326247) pins the TMDB-keyed family first;
        // memory score must not push it into the 1.8s tail
        // behind IMDb-keyed families that read no-links.
        // v1.8.137 GOT S1E1: the proven TMDB-keyed family goes
        // first for TV/movies too, not only anime carrying an id;
        // memory score must not bury it in the extraction tail.
        + ((b.tmdbKeyed ? 1000 : 0) - (a.tmdbKeyed ? 1000 : 0)))
      .forEach((srv, i) => {
      const page = srv.tmdbKeyed ? null : embedUrl(srv, item, episode);
      extractionPending++;
      setStatus(`srv:${srv.id}`, t("server")(srv.n), "queued");
      jobs.push((async () => {
        try {
          await laneGate(i, 4, 1800);
          if (run.abandoned) return;
          setStatus(`srv:${srv.id}`, t("server")(srv.n), "searching");
          const pageUrl = page || await (async () => {
            const tmdb = await tmdbWarm;
            const target = episode ? huntTargetOf(item, episode) : null;
            return tmdb ? (episode
              ? srv.tv(tmdb, target.season ?? episode.season, episode.episode)
              : srv.movie(tmdb)) : null;
          })();
          if (!pageUrl) { setStatus(`srv:${srv.id}`, t("server")(srv.n), "failed", { count: 0 }); return; }
          let links = null;
          const extractT0 = Date.now();
          try { links = await withLateAnswer(invoke("extract_stream", { url: pageUrl, provider: srv.id }),
            Math.min(9000, Math.max(5000, settings.sourceTimeoutSec * 2200)),
            (late) => {
              const direct = (late || []).filter((l) => l.kind !== "embed");
              if (!direct.length || run.abandoned) return;
              if (Date.now() - run.startedAt >= 30000) return;
              for (const l of direct)
                pushOut(directCandidate(l, { label: t("server")(srv.n),
                  source: t("server")(srv.n), title: t("directNote"), order: 3 + i }));
            }); }
          catch { /* extraction failed: server dropped, never shown */ }
          const direct = (links || []).filter((l) => l.kind !== "embed");
          recordPlaybackMetric(direct.length ? "extract-ok" : "extract-fail");
          recordServer({ source: t("server")(srv.n), url: pageUrl },
            direct.length ? "extract-ok" : "extract-fail", Date.now() - extractT0, huntCtx);
          if (direct.length) {
            for (const l of direct)
              pushOut(directCandidate(l, { label: t("server")(srv.n),
                source: t("server")(srv.n), title: t("directNote"), order: 3 + i }));
            setStatus(`srv:${srv.id}`, t("server")(srv.n), "found", { count: direct.length });
          } else {
            setStatus(`srv:${srv.id}`, t("server")(srv.n), "failed", { count: 0 });
          }
        } finally { extractionPending--; }
      })().catch(() => {}));
    });

  const rankedNow = () => {
    // Normalize every adapter result into the unified MediaSource
    // model (adapter id, container, seekable, quality, audio) and
    // dedupe identical URLs before ranking; provider shapes never
    // reach the player UI.
    const normalized = ORCH
      ? ORCH.dedupeSources(out.map((c) => ORCH.normalizeSource(
          { ...c, qualityNum: qNum(c), audioLang: audioKind(c) },
          c.source || c.label || "source")).filter(Boolean))
      : out;
    const seen = new Set();
    return rankCandidates(normalized.filter((c) =>
      isPlayable(c) && !candidateExpired(c)
      && !seen.has(c.url) && seen.add(c.url)),
      rememberedSource(item, episode), { item, episode });
  };
  run.liveCandidates = () => rankedNow();
  const candidateWaiters = [];
  run.notifyCandidates = () => {
    for (let i = candidateWaiters.length - 1; i >= 0; i--) {
      const w = candidateWaiters[i];
      const fresh = rankedNow().filter((c) => !w.known.has(c.url)
        && !(ORCH?.sourceIdentity && w.known.has(ORCH.sourceIdentity(c))));
      if (fresh.length) {
        candidateWaiters.splice(i, 1);
        clearTimeout(w.timer);
        w.resolve(fresh);
      }
    }
  };
  run.waitForCandidates = (knownUrls, timeoutMs = 6000) => {
    const known = new Set(knownUrls || []);
    const isNew = (c) => !known.has(c.url)
      && !(ORCH?.sourceIdentity && known.has(ORCH.sourceIdentity(c)));
    const fresh = rankedNow().filter(isNew);
    if (fresh.length || run.done) return Promise.resolve(fresh);
    return new Promise((resolve) => {
      const waiter = { known, resolve, timer: null };
      waiter.timer = setTimeout(() => {
        const i = candidateWaiters.indexOf(waiter);
        if (i >= 0) candidateWaiters.splice(i, 1);
        resolve(rankedNow().filter(isNew));
      }, timeoutMs);
      candidateWaiters.push(waiter);
    });
  };
  // Race: start as soon as a direct stream appears instead of
  // waiting for every plugin/extractor. The rest keep searching
  // and extracting in the background.
  phaseLog(`hunt-plan providers=${providers.length} ext=${extQueue.length}`
    + ` guessed=${extQueue.filter((x) => x.guessed).length}`
    + ` resting=${extPlan.resting.length} deferred=${extPlan.deferred.length}`
    + ` fgQueries=${queries.length} bgQueries=${queryPlan.background.length}`
    + ` anime=${animeTitle ? 1 : 0} dub=${dubChosen ? 1 : 0}`
    + ` deep=${opts.deep ? 1 : 0}`);
  const t0 = run.startedAt;
  let settled = false;
  // Extraction jobs are pushed while provider jobs run, so a plain
  // Promise.all(jobs) snapshot settled BEFORE extraction finished —
  // the race then declared "no servers" with extraction still in
  // flight. Wait until the job list stops growing and no extractor
  // is pending.
  const allJobs = (async () => {
    let seen = 0;
    while (jobs.length > seen || extractionPending > 0) {
      seen = jobs.length;
      await Promise.allSettled(jobs.slice());
      if (extractionPending > 0)
        await new Promise((r) => setTimeout(r, 120));
    }
  })().then(() => {
    settled = true; run.done = true;
    // Hunt measurement summary at settle (v1.8.90): per-label
    // decayed counters, so a real log carries the denominator.
    try {
      const diag = ORCH?.serverMemoryDiagnostics
        ? ORCH.serverMemoryDiagnostics(serverMemory(),
            memoryContext(item, episode)) : null;
      const rows = Object.entries(diag?.hunts || {})
        .sort((a, b) => b[1].hunts - a[1].hunts).slice(0, 12)
        .map(([label, h]) => `${label}:${h.streams}/${h.links}`
          + `/${h.matched}/${h.responded}/${h.hunts}`).join(" ");
      if (rows) logEvent(`hunt-memory streams/links/matched`
        + `/responded/hunts ${rows}`);
    } catch { /* measurement only */ }
    if (activeCandidateRuns.get(run.key) === run)
      activeCandidateRuns.delete(run.key);
    run.notifyCandidates?.();
    for (const w of candidateWaiters.splice(0)) {
      clearTimeout(w.timer);
      w.resolve(rankedNow().filter((c) => !w.known.has(c.url)
        && !(ORCH?.sourceIdentity && w.known.has(ORCH.sourceIdentity(c)))));
    }
  });
  // Ready in at most ~2s: the FIRST direct stream starts playback
  // the moment it lands (event-driven via pushOut, 40ms grace so
  // same-tick arrivals still rank against each other). No quality
  // threshold wait — a 360p start that upgrades seamlessly beats
  // staring at "Finding the best quality…" (the quality-floor
  // upgrade in the player already handles that). The plugin pool
  // never blocks playback; late results enrich behind it.
  // With a dub preference, a non-dub stream gets at most 450ms
  // for a real dub to appear, then starts anyway and switches
  // seamlessly when the dub lands.
  const dubPref = settings.dubLang !== "original" ? settings.dubLang : null;
  // Foreground cap 20s, not 30: past that the Sources sheet is
  // more useful than a spinner, and the tail keeps enriching
  // behind it (late finds still publish into the cache/panel).
  const huntCap = () => out.length ? (dubPref ? 14000 : 12000)
    : Math.max(20000, (run.playDeadlineAt || 0) - t0);
  let firstAt = 0;
  while (!settled && !run.abandoned && Date.now() - t0 < huntCap()) {
    const el = Date.now() - t0;
    const checked = [...run.status.values()]
      .filter((e) => !["queued", "searching", "no-domain"].includes(e.state)).length;
    run.onProgress?.(el, checked, new Set(out.map((c) => c.url)).size);
    if (out.length) {
      if (!firstAt) firstAt = Date.now();
      if (!candidateCache.get(run.key)?.candidates?.length) {
        const nowRanked = rankedNow();
        publishRunCandidates(run, nowRanked);
        // Warm the winning stream (manifest / first bytes through
        // the proxy) while the grace runs, so Play's first frame
        // does not pay a cold CDN connection.
        if (run.background && nowRanked[0]) warmStream(nowRanked[0]);
      }
    }
    // v1.8.132: one audio-aware commit state — cleanliness is
    // judged on the dub-matching subset, not any candidate.
    const commitState = ORCH?.huntCommitState
      ? ORCH.huntCommitState(out, dubPref, cleanlinessOfCand, dubMatch)
      : { count: out.length, dubReady: true,
          bestCleanliness: "unknown", dubCleanliness: undefined };
    if (ORCH?.huntShouldStop
      ? ORCH.huntShouldStop({ ...commitState,
          huntElapsedMs: Date.now() - t0,
          elapsedMs: Date.now() - firstAt })
      : (out.length && Date.now() - firstAt >= 40)) break;
    // Sleep until the next candidate lands (pushOut wakes us) or
    // a short tick for progress/grace bookkeeping.
    await new Promise((r) => {
      const timer = setTimeout(r, out.length ? 45 : 120);
      wakeRace = () => { clearTimeout(timer); r(); };
    });
    wakeRace = () => {};
  }
  const ranked = rankedNow();
  const published = publishRunCandidates(run, ranked);
  // Publish late finds incrementally (throttled): a dub/quality
  // found at t=20s must reach the panel and dub hunt then, not
  // only when every one of hundreds of plugins has finished.
  let lastPub = 0, lastPubN = out.length;
  const publishTimer = setInterval(() => {
    if (run.done) { clearInterval(publishTimer); return; }
    if (out.length === lastPubN || Date.now() - lastPub < 600) return;
    lastPub = Date.now(); lastPubN = out.length;
    // Persist as soon as streams exist: backing out or closing the
    // app mid-hunt must not throw away a found server. The merged
    // list is what persists and what the player receives, so a
    // verdict or dub find landed meanwhile is never undone here.
    const late = publishRunCandidates(run, rankedNow(),
      { persist: true, at: candidateCache.get(run.key)?.at });
    // Only the session that claimed this hunt may receive its late
    // results: same series/episode is not enough — a previous
    // session's hunt must never overwrite a newer one's list.
    if (playCtx && run.claimedToken
        && playCtx.token === run.claimedToken
        && playSessionCurrent(playCtx.token)) {
      adoptCandidateList(late);
      playCtx.sourceRun = run;
    }
    refreshCandidateSheet();
    paintReadiness();
  }, 700);
  if (published.length) persistCandidates(run.key, published);
  // Late results enrich the cache and the open Sources sheet.
  allJobs.then(() => {
    const late = publishRunCandidates(run, rankedNow(),
      { persist: true, at: candidateCache.get(run.key)?.at });
    // Same title/episode is not enough: only the claiming session
    // (full identity + generation) receives late results, so an
    // episode-1 hunt can never overwrite episode 2, and a replay
    // is never overwritten by the previous session's stale URLs.
    if (playCtx && run.claimedToken
        && playCtx.token === run.claimedToken
        && playSessionCurrent(playCtx.token)) {
      adoptCandidateList(late);
      playCtx.sourceRun = run;
    }
    refreshCandidateSheet();
    paintReadiness();
  }).catch(() => {});
  if (!run.metricsRecorded) {
    run.metricsRecorded = true;
    recordPlaybackMetric("discovery", { candidates: ranked.length,
      providers: [...run.status.values()]
        .filter((e) => e.state !== "queued" && e.state !== "no-domain").length });
  }
  return ranked;
}
// ---------- episode opening behaviour: cinematic / watch / fullscreen ----------
// One player element, one playback engine for all three modes. The
// node is never rebuilt or reparented on a mode switch: cinematic
// and fullscreen fill the window, watch pins the same node over a
// 16:9 slot in the watch page (synced to the slot rect, clipped to
// the scrolling view). Position, source, subtitles, volume and
// position/source/subtitles therefore survive switching.
const OPEN_MODES = ["cinematic", "watch", "fullscreen"];
const normOpenMode = (v) => OPEN_MODES.includes(v) ? v : "cinematic";
const resolveOpenMode = (opts = {}) => normOpenMode(opts.mode || settings.episodeOpenMode);
let playerMode = null; // active presentation
let nowPlaying = null; // { item, episode } the player is showing
let autoPlayGen = 0; // closing/manual open cancels a running hunt
let watchCtx = null; // { item, episode, season, similar, gen }
const modeClass = () => "mode-" + (playerMode || "cinematic");
function applyWindowForMode(mode) {
  // Fullscreen is the EPISODE's (the #player element), never the
  // whole app window (v1.5.4, his report): window fullscreen in
  // watch mode fullscreened the entire app with the episode still
  // sitting in its slot. Cinematic keeps honouring "Fullscreen
  // when playback starts"; fullscreen mode guarantees it.
  const plan = ORCH?.playerFullscreenPlan
    ? ORCH.playerFullscreenPlan(mode, settings.fullscreenOnPlay)
    : (mode === "fullscreen" || settings.fullscreenOnPlay !== false)
      ? "element" : "none";
  if (plan === "element") setPlayerFullscreen(true);
  else if (document.fullscreenElement)
    document.exitFullscreen?.().catch(() => {});
}
function clearWatchRect() {
  lastWatchPin = null;
  const el = $("#player");
  for (const p of ["left", "top", "width", "height", "right", "bottom", "clipPath"])
    el.style[p] = "";
}
// v1.8.26 item 6: re-pin after layout settles (double rAF +
// fonts) so the video does not sit ~8px low then snap on scroll.
function syncWatchRectSoon() {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => syncWatchRect()));
  document.fonts?.ready?.then(() => syncWatchRect()).catch(() => {});
}
// v1.8.75: the embedded player lives inside .watch-slot, so there is
// no rect to compute and no scroll to chase. syncWatchRect now only
// guarantees that ownership (the watch page is repainted on settings,
// theme and season changes, and a repaint must not orphan the player).
// It used to re-pin a position:fixed box from getBoundingClientRect()
// on every scroll event: the page and the still under the player moved
// with the compositor while the player could only move when JavaScript
// ran, so on a busy main thread the two detached (measured: a 125px
// scroll with a 160ms busy thread left the player 125px behind).
function syncWatchRect() {
  if (playerMode !== "watch") return;
  const el = $("#player"), slot = $("#watch-slot");
  if (!el || !slot) return;
  // No-op when already owned and clear: the every-frame loop must
  // not churn style invalidation on a Core 2 Duo.
  for (const p of ["left", "top", "width", "height", "right", "bottom", "clipPath"])
    if (el.style[p]) el.style[p] = "";
  if (el.parentElement !== slot) slot.appendChild(el);
}
// Rule 5, integrated: the backdrop layer lives inside the player
// element and the player itself lives inside the watch slot (stack),
// so they cannot separate on scroll. The every-frame loop remains as
// the ownership guarantee: a repaint that orphans the player is
// repaired on the next frame, not on the next scroll.
let lastWatchPin = null;
let watchPinLoop = 0;
function ensureWatchPinLoop() {
  if (watchPinLoop) return;
  const tick = () => {
    watchPinLoop = 0;
    if (playerMode !== "watch"
        || !$("#player")?.classList.contains("show")) return;
    syncWatchRect();
    watchPinLoop = requestAnimationFrame(tick);
  };
  watchPinLoop = requestAnimationFrame(tick);
}
// On the watch page, keyboard focus in the page (episode list,
// recommendations, mode switcher) wins over player shortcuts.
const watchPageFocus = () => playerMode === "watch"
  && !!document.activeElement?.closest?.("#view")
  && /BUTTON|A|INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName || "");
let watchSlotRO = null;
// No scroll listener and no wheel forwarder: the player is page content
// now, so the page scrolls under the wheel by itself and the browser
// keeps the player and the slot in step without a frame of lag.
window.addEventListener("resize", syncWatchRect);

const watchEpFull = (item, episode) => episode
  ? (item.episodes || []).find((e) => e.season === episode.season
      && e.episode === episode.episode) || episode : null;
function watchInfoHtml(item, episode) {
  const ep = watchEpFull(item, episode);
  const epLine = ep ? `S${ep.season} E${ep.episode}${ep.name ? " · " + esc(ep.name) : ""}` : "";
  return `<h1>${esc(item.title)}</h1>
    ${epLine ? `<h2>${epLine}${ep.released ? ` <small>${esc(fmtDate(ep.released))}</small>` : ""}${+ep.rating > 0 ? ` <small>★ ${esc(ep.rating)}</small>` : ""}</h2>` : ""}
    ${meta(item)}
    ${item.genres?.length ? `<div class="gen">${item.genres.map((g) =>
      `<button data-a="dgenre" data-g="${esc(g)}">${esc(genreLabel(g))}</button>`).join("")}</div>` : ""}
    ${ep?.overview ? `<p class="watch-desc">${esc(ep.overview)}</p>` : ""}
    ${item.overview && item.overview !== ep?.overview
      ? `<h3>${t("overview")}</h3><p class="watch-desc">${esc(item.overview)}</p>` : ""}
    ${item.cast?.length ? `<p class="watch-credits"><small>${t("cast")}</small>${esc(item.cast.join(", "))}</p>` : ""}
    ${item.directors?.length ? `<p class="watch-credits"><small>${t("director")}</small>${esc(item.directors.join(", "))}</p>` : ""}`;
}
function watchSideHtml(item, episode) {
  const seasons = [...new Set((item.episodes || []).map((e) => e.season))].sort((a, b) => a - b);
  const season = watchCtx?.season ?? seasons[0];
  const sim = watchCtx?.similar ? hideNotInt(filterContent(watchCtx.similar)) : watchCtx?.similar;
  const recs = sim === null || sim === undefined
    ? `<p class="src-note">${t("loading")}</p>`
    : sim.slice(0, 10).map((i) => `<div class="watch-rec" tabindex="0" role="button"
        data-a="open" data-id="${esc(i.id)}" data-type="${esc(i.media_type)}">
        <span class="watch-rec-th">${art(i)}${hoverActs(i)}</span>
        <span class="tx"><b>${esc(i.title)}</b>
        <small>${kindLabel(i)}${i.year ? " · " + esc(i.year) : ""}${+i.rating > 0 ? " · ★ " + esc(i.rating) : ""}</small>
        ${i.genres?.length ? `<small>${esc(i.genres.slice(0, 3).join(" · "))}</small>` : ""}</span></div>`).join("");
  return `${seasons.length ? `<div class="watch-sec"><h3>${t("episodes")}
      <span class="src-note ep-count">${t("episodesCount")((item.episodes || []).filter((e) => e.season === season).length)}</span></h3>
      ${seasonSelectorHtml(item, seasons, season)}
      <div id="episodes">${episodesHtml(item, season, episode)}</div></div>` : ""}
    ${sim === null || sim === undefined || sim.length
      ? `<div class="watch-sec"><h3>${t("moreLike")}</h3>${recs}</div>` : ""}`;
}
function paintWatchPage() {
  const { item, episode } = watchCtx;
  // v1.8.75: the player is a child of the watch slot, so a repaint of
  // the page (settings, theme, season switch, enrichment) would destroy
  // it and the stream with it. Lift the node out before the new page is
  // written, then hand it to the new slot - same element, same stream.
  const livePlayer = $("#player");
  const keepPlayer = !!livePlayer && livePlayer.classList.contains("show")
    && playerMode === "watch";
  if (keepPlayer) livePlayer.remove();
  $("#view").innerHTML = `<div class="vin watch-wrap">
    <div class="watch-head">
      <b class="watch-head-title">${esc(item.title)}${episode ? ` · S${episode.season} E${episode.episode}` : ""}</b>
      </div>
    <div class="watch-grid">
      <div class="watch-main">
        <div class="watch-slot" id="watch-slot">${art(item, true)}</div>
        <div class="watch-info" id="watch-info">${watchInfoHtml(item, episode)}</div>
      </div>
      <aside class="watch-side" id="watch-side">${watchSideHtml(item, episode)}</aside>
    </div></div>`;
  watchSlotRO?.disconnect();
  const slot = $("#watch-slot");
  if (keepPlayer && slot) slot.appendChild(livePlayer);
  if (slot && window.ResizeObserver) {
    watchSlotRO = new ResizeObserver(syncWatchRect);
    watchSlotRO.observe(slot);
  }
  syncWatchRect(); syncWatchRectSoon(); ensureWatchPinLoop();
}
// Fill in real details + recommendations around the already-playing
// embedded player; only the info/side sections repaint, the player
// node and its stream are untouched.
async function enrichWatch(gen) {
  const ctx = watchCtx;
  if (!ctx || ctx.gen !== gen) return;
  let item = ctx.item;
  const needsDetails = invoke && item.id !== "__test__"
    && (!item.overview || !item.genres?.length || !item.cast?.length
      || (item.media_type === "series" && !item.episodes?.length));
  if (needsDetails) {
    try {
      const det = await catalogDetails(
        { id: item.id, mediaType: item.media_type || "movie" });
      if (watchCtx !== ctx || ctx.gen !== gen) return;
      const prev = item;
      item = { ...prev, ...det };
      for (const f of ["poster_url", "backdrop_url", "logo_url"])
        if (!item[f]) item[f] = prev?.[f] || null;
      ctx.item = item;
      if (currentItem?.id === item.id) currentItem = item;
      if (ctx.season == null && item.episodes?.length) {
        const seasons = [...new Set(item.episodes.map((e) => e.season))].sort((a, b) => a - b);
        ctx.season = ctx.episode?.season ?? seasons.find((x) => x > 0) ?? seasons[0];
        selSeason = ctx.season;
      }
    } catch { /* keep what we have; no fake details */ }
  }
  if (ctx.similar == null) {
    try { ctx.similar = await similarFor(item); }
    catch { ctx.similar = []; }
  }
  if (watchCtx !== ctx || ctx.gen !== gen || view !== "watch") return;
  const info = $("#watch-info"), side = $("#watch-side");
  if (info) info.innerHTML = watchInfoHtml(ctx.item, ctx.episode);
  if (side) side.innerHTML = watchSideHtml(ctx.item, ctx.episode);
  syncWatchRect(); syncWatchRectSoon();
}
function enterWatch(item, episode) {
  const sameTitle = watchCtx
    && normHistId(watchCtx.item.id) === normHistId(item.id);
  if (sameTitle) {
    // A source switch re-opens with the sparse candidate item; the
    // enriched details already on the page must not be lost.
    const merged = { ...item, ...watchCtx.item };
    for (const f of ["episodes", "overview", "genres", "cast", "directors",
      "poster_url", "backdrop_url", "logo_url", "rating", "year", "runtime"])
      if (!merged[f] || (Array.isArray(merged[f]) && !merged[f].length))
        merged[f] = item[f];
    item = merged;
  }
  const sameEp = sameTitle
    && epLabelOf(watchCtx.episode, watchCtx.item) === epLabelOf(episode, item);
  if (view === "watch" && sameEp && $("#watch-slot")) {
    // Source switch / re-open of the same episode: keep scroll,
    // season and recommendations exactly as they are.
    watchCtx.item = item; watchCtx.episode = episode;
    currentItem = item;
    syncWatchRect();
    return;
  }
  // Back from the watch page returns to this page (Details,
  // Discover, Library…) at its scroll position. Re-entering the
  // same title/episode dedupes in navPush instead of stacking.
  pushNav();
  const seasons = [...new Set((item.episodes || []).map((e) => e.season))].sort((a, b) => a - b);
  watchCtx = { item, episode,
    season: episode?.season ?? seasons.find((x) => x > 0) ?? seasons[0] ?? null,
    similar: sameTitle ? watchCtx.similar : null,
    gen: (watchCtx?.gen || 0) + 1 };
  currentItem = item;
  selSeason = watchCtx.season;
  view = "watch";
  paintWatchPage();
  $("#view").scrollTop = 0;
  syncWatchRect();
  enrichWatch(watchCtx.gen);
  loadEpisodeArt(item);
}
// Put the (single) player into a presentation mode. Internal
// switches (source/dub/quality/next-episode) keep the same mode.
function preparePlayerMode(mode, item, episode, opts = {}) {
  mode = normOpenMode(mode);
  playerMode = mode;
  const el = $("#player");
  el.classList.remove("mode-cinematic", "mode-watch", "mode-fullscreen");
  el.classList.add("mode-" + mode);
  if (mode === "watch") { enterWatch(item, episode); ensureWatchPinLoop(); }
  else {
    // Leaving watch mode: the player is page content there, so it has to
    // go back to the document body before it becomes position:fixed again.
    if (el.parentElement !== document.body) document.body.appendChild(el);
    clearWatchRect();
    if (view === "watch") {
      // Leaving the watch page: land on Details underneath, so
      // closing the player never shows an empty slot.
      currentItem = watchCtx?.item || item;
      view = "details";
      pendingScrollRestore = 0;
      render();
    }
  }
  if (!opts.internal) applyWindowForMode(mode);
  syncWatchRect();
}
// v1.8.85 (D13): a prefetch hit discovered its candidates BEFORE the
// press, so stamping discoveryStart/firstProvider/firstStream at press time
// made those gaps zero and the reported p50 flatter than the plays a user
// would call good. The stages now carry the run's own clock, and the click
// is moved back to the hunt's start so `total` is the whole wait - the lead
// is kept separately as prefetchLeadMs, so the press-only number survives.
function stampPrefetchHit(timing, run) {
  if (!timing || !run || !Number.isFinite(run.startedPerf)) return false;
  timing.mark("discoveryStart", run.startedPerf);
  if (Number.isFinite(run.firstProviderPerf))
    timing.mark("firstProvider", run.firstProviderPerf);
  if (Number.isFinite(run.firstStreamPerf))
    timing.mark("firstStream", run.firstStreamPerf);
  const click = timing.get?.("click");
  if (click != null && run.startedPerf < click) {
    timing.prefetchLeadMs = Math.round(click - run.startedPerf);
    timing.set?.("click", run.startedPerf);
  }
  return true;
}
async function autoPlay(item, episode = null, opts = {}) {
  // v1.8.133: a throw after the black shell is up stranded Dexter
  // on "Opening…" forever with only a Something-went-wrong toast.
  // Any failure in the play chain paints the honest fail state
  // (Retry/Sources) instead of a dead shell.
  try { return await autoPlayInner(item, episode, opts); }
  catch (err) {
    errorDiagnostic("autoPlay", err);
    if (!paintPlayerFail(item, episode))
      toast(t("actionFail") || "Something went wrong", "alert");
  }
}
async function autoPlayInner(item, episode = null, opts = {}) {
  closeTrailerModal(); closeModal();
  warmReset(); // a new play starts the one hairline over; a switch never does
  playerFailState = null; // v1.8.83 (D1): a new play is not the failed one
  if (!allowedContent(item)) { blockedContentToast(); return; }
  // v1.8.81: the terminal decision covers ONE attempt-chain, not the rest
  // of the session. A user pressing play again is entitled to a fresh
  // decision; without this the work would stay dead until the app closed.
  // Internal re-entries (next episode, mode switches) keep the decision.
  if (!opts.internal) terminalWorks.delete(workKey(item, episode));
  // Unreleased episode: every server would answer "no content", so
  // say when it airs instead of opening a dead player.
  const relAt = episode?.released ? Date.parse(episode.released) : NaN;
  if (isFinite(relAt) && relAt > Date.now() + 86400000) {
    toast(t("notReleasedYet")(fmtDate(episode.released)), "clock");
    return;
  }
  // v1.8.132: future work (The Odyssey 2026) — honest state, no hunt.
  const relState = ORCH?.releaseState ? ORCH.releaseState(item) : null;
  if (!episode && relState?.state === "future") {
    toast(t("titleNotReleasedYet")(relState.at
      ? fmtDate(new Date(relState.at).toISOString())
      : relState.year ? String(relState.year) : ""), "clock");
    return;
  }
  const gen = ++autoPlayGen;
  const token = beginPlaySession(item, episode);
  const timing = newPlayTiming("cold");
  const session = newPlaySession(item, episode);
  recordPlaybackMetric("session");
  ensureHls().catch(() => {}); // warm the engine while servers hunt
  // Play owns the connection now: background hunts for other
  // titles/episodes stop taking new work instead of competing
  // with the episode the user actually opened.
  abandonBackgroundHunts(item.id, workKey(item, episode));
  const mode = resolveOpenMode(opts);
  nowPlaying = { item, episode };
  // v1.8.87 rule 4 on EVERY path: the one calm shell (still +
  // hairline) is up from the press, including cache/persisted/
  // remembered plays whose probe gate runs before the player
  // opens. Before this, those paths sat on the title page during
  // the gate, then a player appeared - two experiences, and the
  // first one looked like nothing happened.
  if (!$("#p-video")) {
    if (playerCleanup) { playerCleanup(); playerCleanup = null; }
    warmShell(item, episode, mode);
  }
  const cached = candidateCache.get(workKey(item, episode));
  const inflight = inflightCandidates.get(workKey(item, episode));
  const live = !cached?.candidates?.length && inflight?.run?.liveCandidates
    ? visibleCandidates(inflight.run.liveCandidates()) : null;
  if (live?.length) {
    timing.source = "prefetch"; timing.cacheState = "intent";
    stampPrefetchHit(timing, inflight.run);
    inflight.run.background = false; inflight.run.abandoned = false;
    inflight.run.claimedToken = token;
    recordPlaybackMetric("cache-hit");
    session?.transition("preparing");
    playCtx = { item, episode, mode, token, timing,
      candidates: rankCandidates(live, rememberedSource(item, episode), { item, episode }), idx: 0,
      session, sourceRun: inflight.run };
    playCandidate(0, { ...opts, mode, internal: !!opts.internal });
    return;
  }
  const cachedUsable = visibleCandidates(cached?.candidates || [])
    .filter((c) => isPlayable(c) && !candidateExpired(c));
  if (cachedUsable.length) {
    const stale = Date.now() - (cached.at || 0) >= CAND_FRESH_TTL;
    timing.source = stale ? "memory-stale" : "memory-fresh";
    timing.cacheState = stale ? "stale" : "fresh";
    // v1.8.85 (D13): no run to ask, so the stages stay unmarked rather
    // than being stamped at the press (a persisted cache was discovered in
    // an earlier session, and inventing a zero here is what flattered p50).
    if (timing) timing.prefetchLeadMs = null;
    if (cached.run) cached.run.claimedToken = token;
    recordPlaybackMetric("cache-hit");
    session?.transition("preparing");
    playCtx = { item, episode, mode, token, timing, session,
      candidates: rankCandidates(cachedUsable, rememberedSource(item, episode), { item, episode }),
      idx: 0, sourceRun: cached.run };
    playCandidate(0, { ...opts, mode, internal: !!opts.internal });
    // Stale signed URLs may still work, but refresh in parallel;
    // publishTimer swaps in fresh candidates, and if the stale
    // stream has not produced a frame the fresh winner takes over
    // through the normal failover/upgrade path.
    if (stale && invoke)
      collectCandidates(item, episode,
        { background: true, playToken: token }).catch(() => {});
    return;
  }
  if (cached?.candidates?.length)
    candidateCache.delete(workKey(item, episode)); // all expired
  // Replay from the persistent cache: instant, no re-search. A
  // background refresh (only if the entry is getting old) keeps the
  // Sources sheet and next replay fresh without blocking playback.
  const persisted = loadPersistedCandidates(item, episode);
  if (persisted?.candidates?.length)
    persisted.candidates = visibleCandidates(persisted.candidates);
  if (persisted?.candidates?.length) {
    const run = { key: workKey(item, episode), status: new Map(), done: true,
      seq: ++candidateRunSeq, cacheGen: candidateCacheGen };
    publishRunCandidates(run, persisted.candidates,
      { at: persisted.at });
    timing.source = persisted.state === "stale"
      ? "persisted-stale" : "persisted-fresh";
    timing.cacheState = persisted.state;
    // v1.8.85 (D13): no run to ask, so the stages stay unmarked rather
    // than being stamped at the press (a persisted cache was discovered in
    // an earlier session, and inventing a zero here is what flattered p50).
    if (timing) timing.prefetchLeadMs = null;
    recordPlaybackMetric("cache-hit");
    session?.transition("preparing");
    playCtx = { item, episode, mode, token, timing, session,
      candidates: rankCandidates(persisted.candidates, rememberedSource(item, episode), { item, episode }),
      idx: 0, sourceRun: run };
    playCandidate(0, { ...opts, mode, internal: !!opts.internal });
    if (invoke && persisted.refresh)
      collectCandidates(item, episode, { background: true, playToken: token }).catch(() => {});
    return;
  }
  // v1.8.47: the source that played this title last time, replayed
  // before any search starts. Until now a remembered source only
  // ranked first inside a hunt that still ran; this opens the player
  // on it and lets the hunt fill in behind, so a repeat play waits for
  // no provider at all. A dead URL fails over through the normal path.
  const rememberedCand = rememberedCandidate(item, episode);
  if (rememberedCand) {
    const run = { key: workKey(item, episode), status: new Map(), done: true };
    timing.source = "remembered";
    timing.cacheState = "remembered";
    // v1.8.85 (D13): no run to ask, so the stages stay unmarked rather
    // than being stamped at the press (a persisted cache was discovered in
    // an earlier session, and inventing a zero here is what flattered p50).
    if (timing) timing.prefetchLeadMs = null;
    recordPlaybackMetric("cache-hit");
    session?.transition("preparing");
    playCtx = { item, episode, mode, token, timing, session,
      candidates: [rememberedCand], idx: 0, sourceRun: run };
    playCandidate(0, { ...opts, mode, internal: !!opts.internal });
    if (invoke)
      collectCandidates(item, episode,
        { background: true, playToken: token }).catch(() => {});
    return;
  }
  // v1.8.75: one calm shape. The still fills the frame, one hairline
  // creeps once and holds, and nothing narrates the search: no spinner,
  // no counter, no "finding the best quality", no server names. The
  // same frame carries the video when it arrives, so there is no second
  // loading state to replace this one.
  // The opening mode applies from this first shell: in Watch Page
  // mode the hunt happens embedded in the page, not full-window.
  if (playerCleanup) { playerCleanup(); playerCleanup = null; }
  preparePlayerMode(mode, item, episode, opts);
  const el = $("#player");
  el.className = "pl show warming on " + modeClass();
  el.innerHTML = playerShellHtml(item, episode);
  syncWatchRect();
  startWarm();
  // v1.8.60: what the title page shows when a hunt ends with nothing -
  // one line, no modal, and the Sources pill stays available.
  const quietHuntEnd = (message) => {
    const note = $("#find-note");
    if (note) { note.textContent = message; note.hidden = false; }
    el.classList.remove("warming");
    phaseLog("hunt-quiet-end shown=note");
  };
  const onProgress = (ms) => {
    // Creeps on time alone and never completes: a player warming up,
    // not a progress report. Nothing here counts anything.
    warmTo(0.06 + (Number(ms) || 0) / 12000);
    const note = $("#find-note");
    const showNote = RULES?.loadingPlan
      ? RULES.loadingPlan(ms).showNote : (Number(ms) || 0) > 8000;
    if (note && showNote && note.hidden) {
      note.textContent = t("playerStillStarting");
      note.hidden = false;
    }
  };
  timing?.mark("discoveryStart");
  const hunt = invoke
    ? collectCandidates(item, episode, { onProgress, playToken: token, timing })
    : Promise.resolve([]);
  // v1.8.74: the start deadline is measured from the moment the hunt
  // is launched. Kept OFF the discoveryStart line on purpose: the
  // one-loading shell's tests slice the shell on
  // `discoveryStart` followed by `const hunt = invoke`, and moving
  // that anchor turned a slice into the whole file once already.
  const huntStartAt = Date.now();
  // Sources is available during the cold hunt, with candidates
  // appearing live; the shell never pretends playback started.
  recordPlaybackMetric("cache-miss");
  playCtx = { item, episode, mode, token, timing, session, candidates: [], idx: 0,
    sourceRun: activeCandidateRuns.get(workKey(item, episode)) || lastSourceRun };
  // v1.8.74: the ceiling is enforced, not hoped for. A cold hunt may
  // no longer run to the line and past it: when what is left is what a
  // committed candidate needs for its frame, the app commits to the
  // best candidate it already has (the hunt keeps filling in behind
  // it), and when there is nothing in hand and no budget it ends the
  // hunt instead of discovering forever. Three seconds is the target
  // and is NOT claimed here; ten seconds is the line this enforces.
  const liveHuntCandidates = () => {
    try {
      // The run that matters is THIS work's run. playCtx.sourceRun can
      // be a stale run from an earlier title (it is captured before the
      // hunt has registered itself), and reading the wrong run made the
      // deadline see "no stream" while this title's hunt was producing
      // candidates.
      const key = workKey(item, episode);
      const run = activeCandidateRuns.get(key)
        || inflightCandidates.get(key)?.run
        || playCtx?.sourceRun;
      return visibleCandidates(run?.liveCandidates?.() || []);
    } catch { return []; }
  };
  const huntWithDeadline = () => ORCH?.raceWithDeadline
    ? ORCH.raceWithDeadline({
        hunt,
        live: liveHuntCandidates,
        plan: ({ live }) => ORCH.startDeadlinePlan({
          elapsedMs: Date.now() - huntStartAt,
          stage: "discoveryStart",
          haveStream: live.length > 0,
          haveCleanStream: live.some((c) =>
            cleanlinessOfCand(c) !== "dirty"),
          haveVerifiedCleanStream: live.some((c) =>
            cleanlinessOfCand(c) === "clean"),
          // Never a hardcoded zero: a pending hunt means the search is
          // still going, and "no stream in hand" is not "nothing left".
          // v1.8.85 (D2): a boolean "the hunt is unsettled" is not
          // progress. This is the number of providers that have not
          // answered yet, and the age of the last sign of progress, so the
          // plan can end the wait at the ceiling instead of waiting for a
          // hunt that will not settle.
          remainingCandidates: huntRemaining(),
          stalledMs: Date.now() - (lastHuntProgressAt || huntStartAt),
        }),
        onEvent: (e) => {
          if (e.action === "commit-now")
            logEvent(`start-deadline commit-now ms=${Date.now() - huntStartAt} live=${e.live}`);
        },
      })
    : hunt;
  // Is this title's hunt still in flight? That is the honest answer to
  // "is there anything left to find".
  // v1.8.85 (D2): how many providers are still to answer, and when the
  // hunt last showed a sign of life.
  let lastHuntProgressAt = 0;
  const huntRemaining = () => {
    try {
      const key = workKey(item, episode);
      const run = activeCandidateRuns.get(key) || inflightCandidates.get(key)?.run;
      if (!run || run.done || run.abandoned) return 0;
      let pending = 0;
      for (const st of run.status.values())
        if (st.state === "queued" || st.state === "searching") pending++;
      if (run.firstStreamAt) lastHuntProgressAt = Math.max(lastHuntProgressAt, run.firstStreamAt);
      for (const st of run.status.values())
        if (st.state === "found" || st.state === "no-links" || st.state === "no-results")
          lastHuntProgressAt = Math.max(lastHuntProgressAt, run.lastProgressAt || 0);
      return pending;
    } catch { return 0; }
  };
  const huntPending = () => {
    try {
      const key = workKey(item, episode);
      const run = activeCandidateRuns.get(key) || inflightCandidates.get(key)?.run;
      return !!(run && !run.done && !run.abandoned);
    } catch { return true; }
  };
  let candidates = [];
  try { candidates = await huntWithDeadline(); }
  catch (e) {
    // A hunt that throws must surface, not freeze the shell at
    // "0.0s · 0 sources checked" forever (v1.5.8 const bug).
    phaseLog(`hunt failed: ${e?.message || e}`);
    if (gen === autoPlayGen) return quietHuntEnd(t("allSourcesFailed"));
    return;
  }
  if (gen !== autoPlayGen) return; // closed or superseded mid-hunt
  if (!candidates.length) {
    session?.transition("failed", { reason: "no-source" });
    recordPlaybackMetric("no-source");
    // v1.8.60: the "Choose a source" window must never open by itself.
    // His screenshot had it covering the title page during a hunt,
    // listing twelve providers as "no streams found" while the hunt was
    // still running. The shell says it in one quiet line and the
    // Sources button is right there for when he wants to choose.
    return quietHuntEnd(t("allSourcesFailed"));
  }
  // The user may have switched mode during the hunt; that wins.
  const liveMode = playerMode || mode;
  session?.transition("preparing");
  playCtx = { item, episode, mode: liveMode, token, timing, session, candidates, idx: 0,
    sourceRun: activeCandidateRuns.get(workKey(item, episode)) || lastSourceRun };
  playCandidate(0, { ...opts, mode: liveMode, internal: !!opts.internal });
}
// Last loaded subtitle, carried across seamless server switches so
// the track never drops while the new stream buffers.
let lastSubtitle = null;
// Freeze-frame of the outgoing video: the incoming stream crossfades
// in over it, so switching servers has no black flash or spinner.
function captureSwitchState() {
  const v = $("#p-video");
  if (!v) return {};
  let freeze = null;
  try {
    if (v.videoWidth) {
      const c = document.createElement("canvas");
      c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext("2d").drawImage(v, 0, 0);
      freeze = c.toDataURL("image/jpeg", 0.72);
    }
  } catch { /* tainted canvas: crossfade without a freeze frame */ }
  return { seamless: true, freeze, startAt: v.currentTime || 0,
    paused: v.paused, volume: v.volume, muted: v.muted,
    rate: v.playbackRate || 1 };
}
// Terminal playback failure, recorded once per Play session:
// every candidate exhausted (and the fresh hunt, if any, too).
function recordTerminalFailure(ctx) {
  if (!ctx || ctx.terminalRecorded) return false;
  // v1.8.85 (D6): the decision is the WORK's, so every caller is gated on
  // the same key - not on whichever ctx happens to be asking. A rebuilt ctx
  // and the original one can no longer both record the same failure.
  const workK = workKey(ctx.item, ctx.episode);
  if (terminalWorks.has(workK)) return false;
  // v1.8.88: the gate is the work's, but only a session with nothing left
  // may spend it. Marking the work before this check would spend the one
  // record on a call that still had attempts and swallow the real one.
  if (ctx.session?.exhaust && !ctx.session.exhaust()) return false;
  terminalWorks.add(workK);
  ctx.terminalRecorded = true;
  ctx.currentAttemptId = null;
  if (!ctx.session?.exhaust)
    ctx.session?.transition("failed", { reason: "all-sources-failed" });
  recordPlaybackMetric("failed");
  // v1.8.75: the failure is said inside the player, in the same calm
  // shape as the wait - the still stays, one line, two quiet actions.
  // No alarm toast over a video he is no longer watching.
  if (ctx === playCtx) paintPlayerFail(ctx.item, ctx.episode);
  // Kill the dead player so no late event can resurrect the
  // session visually or in diagnostics.
  if (ctx === playCtx && playerCleanup) {
    try { playerCleanup(); } catch { /* teardown continues */ }
    playerCleanup = null;
  }
  return true;
}
// Attempt ownership gate: every player event (playing, error,
// stall, ended, HLS) must belong to the live attempt of the live
// session before it may touch state, UI, or reliability memory.
function attemptIsLive(opts) {
  if (!opts?.candidates || opts.candIdx == null) return true;
  if (!playCtx) return false;
  if (opts.token && playCtx.token !== opts.token) return false;
  if (opts.attemptId) {
    // v1.8.69: a recovered attempt owns playback until another attempt
    // actually takes the slot. Without this a later invalidation (a
    // stale watchdog tick, a bookkeeping clear) put it back to stale and
    // killed the only working stream.
    if (playCtx.recoveredAttempts?.has(opts.attemptId)
        && !playCtx.session?.currentAttemptId
        && !playCtx.currentAttemptId) {
      playCtx.currentAttemptId = opts.attemptId;
      if (playCtx.session && "currentAttemptId" in playCtx.session)
        playCtx.session.currentAttemptId = opts.attemptId;
      return true;
    }
    return opts.attemptId === playCtx.currentAttemptId
      && (playCtx.session?.isCurrentAttempt
        ? playCtx.session.isCurrentAttempt(opts.attemptId) : true);
  }
  return playCtx.idx === opts.candIdx;
}
// v1.8.69: hls.js can throw "no bits available" from its transmuxer
// outside its own error event path, so it reaches him as an Uncaught
// Error (01:30:26.109 in his log) instead of a counted fragment failure.
// It means one fragment's payload ran out mid-parse - a truncated
// response, or a body that is not the media it claims to be. Narrow on
// purpose: only that exact message, only while a stream is live, and it
// never kills a stream that has already reached a frame - it records the
// failure and lets the existing error path decide.
window.addEventListener("error", (e) => {
  const msg = String(e?.message || e?.error?.message || "");
  if (!msg.includes("no bits available")) return;
  if (typeof playCtx === "undefined" || !playCtx) return;
  const video = document.querySelector("#p-video");
  if (!video) return;
  const cand = playCtx.candidates?.[playCtx.idx] || null;
  logEvent(`hls-fragment-nobits provider=${cand?.source || cand?.label || "?"}`
    + ` host=${serverHost(cand || {}) || "?"}`
    + ` attempt=${playCtx.currentAttemptId || "?"}`
    + ` idx=${playCtx.idx}`
    + ` firstFrame=${playCtx.session?.confirmed ? 1 : 0}`
    + ` pos=${Math.round(video.currentTime || 0)}`);
  if (cand) recordServer(cand, "play-fail");
  if (!playCtx.session?.confirmed
      && typeof window.__mivoFailOnce === "function")
    window.__mivoFailOnce({ fragment: true });
  // Counted, not uncaught: the log line above is the evidence.
  e.preventDefault?.();
}, true);
// v1.8.61 late recovery: a stream that starts just after its attempt
// was declared dead is not a stale event - it is the only working
// stream we have. Strictly bounded: only a stall failure (never a hard
// error), only while nothing has confirmed a first frame since, and
// only when no other attempt is live. Anything else stays stale.
function recoverLateAttempt(opts) {
  if (!playCtx || !opts?.attemptId) return false;
  if (playCtx.session?.confirmed) return false;
  const died = playCtx.lastFailedAttempt;
  if (!died || died.id !== opts.attemptId) return false;
  if (died.category && died.category !== "stall-timeout") return false;
  if (playCtx.currentAttemptId && playCtx.currentAttemptId !== opts.attemptId)
    return false;
  playCtx.currentAttemptId = opts.attemptId;
  // v1.8.69: attemptIsLive() asks the SESSION as well, and recovery used
  // to restore only the player's copy. His log: play-late-recovery at
  // 01:30:51.867, selected playing firstFrame=1 at .887, then the same
  // attempt logged result=stale reason=playing at 01:30:54.509 and the
  // session died. Restoring both, and remembering the id as recovered,
  // is what stops a recovered attempt being marked stale again.
  if (playCtx.session && "currentAttemptId" in playCtx.session)
    playCtx.session.currentAttemptId = opts.attemptId;
  if (!playCtx.recoveredAttempts) playCtx.recoveredAttempts = new Set();
  playCtx.recoveredAttempts.add(opts.attemptId);
  if (opts.candIdx != null) playCtx.idx = opts.candIdx;
  playCtx.lastFailedAttempt = null;
  const cand = playCtx.candidates?.[opts.candIdx];
  if (cand) {
    recordServer(cand, "play-ok", Date.now() - (opts.attemptStartedAt || Date.now()));
    logEvent(`play-late-recovery provider=${cand.source || cand.label || "?"}`
      + ` attempt=${opts.attemptId}`);
  }
  return true;
}
function logStaleEvent(opts, event) {
  const cand = opts?.candidates?.[opts.candIdx];
  if (ORCH?.sourceAttemptLine) logEvent(ORCH.sourceAttemptLine({
    attempt: playCtx?.session?.attempts || 0,
    maxAttempts: playCtx?.session?.policy?.maxAttempts || 20,
    candidates: playCtx?.candidates?.length || 0,
    idx: opts?.candIdx ?? -1,
    provider: cand?.source || cand?.label || "unknown",
    url: cand?.url, type: cand?.hls ? "hls" : "direct",
    stage: "playback", result: "stale", reason: event,
    sessionId: playCtx?.session?.sessionId,
    attemptId: opts?.attemptId, stale: true,
    ms: opts?.attemptStartedAt ? Date.now() - opts.attemptStartedAt : null,
    firstFrame: !!playCtx?.session?.confirmed }));
}
// ONE pipeline (v1.8.9): a manual pick from the Sources sheet —
// direct, extracted-from-embed, add-on or custom stream — enters
// the same PlaybackSession/playCandidate orchestration as auto
// Play: normalized candidate, attempt identity, reliability
// recording, classified failover, and the one fresh hunt if the
// explicit choice dies. It used to call openPlayer directly,
// bypassing all of that. The user's choice is attempted first.
function playManualCandidate(item, episode, candidate, extra = {}) {
  if (!allowedContent(item)) { blockedContentToast(); return false; }
  const normalized = ORCH?.normalizeSource
    ? ORCH.normalizeSource({ kind: "direct", ...candidate },
        candidate.source || candidate.label || candidate.name || "manual")
    : candidate;
  if (!normalized || !isPlayable(normalized)
      || !visibleCandidates([normalized]).length) {
    openQuietFail(item, episode);
    return false;
  }
  // v1.8.81: a manual pick overrules the terminal decision for this work.
  terminalWorks.delete(workKey(item, episode));
  ++autoPlayGen;
  const token = beginPlaySession(item, episode);
  const timing = newPlayTiming("manual");
  const session = newPlaySession(item, episode);
  recordPlaybackMetric("session");
  ensureHls().catch(() => {});
  nowPlaying = { item, episode };
  session?.transition("preparing");
  playCtx = { item, episode, mode: resolveOpenMode(extra),
    candidates: [normalized], idx: 0, token, timing, session,
    manualChoice: true };
  playCandidate(0, { ...extra, manual: true, internal: false });
  return true;
}
function playCandidate(idx, extra = {}) {
  if (playCtx && !allowedContent(playCtx.item)) {
    blockedContentToast(); closePlayer(); return;
  }
  if (!playCtx || idx >= playCtx.candidates.length) {
    firstFrameGateUntil = 0; // discovery is the priority again
    // Every candidate failed — often expired signed URLs from the
    // persistent cache. One automatic fresh hunt before giving up.
    if (playCtx && invoke && !playCtx.retriedFresh
        && !terminalWorks.has(workKey(playCtx.item, playCtx.episode))) {
      playCtx.retriedFresh = true;
      const ctx = playCtx;
      const { item, episode, token } = ctx;
      candidateCache.delete(workKey(item, episode));
      // v1.8.88: known by identity as well as URL - a re-signed
      // copy of the stream just judged invalid is not fresh.
      // An explicit manual Retry earns ONE identity retry: the same
      // streams may be tried again (a transient death is not a
      // verdict). The flag is consumed here so the next automatic
      // fresh hunt rejects known identities again.
      const allowIdentityRetry = !!ctx.identityRetry;
      ctx.identityRetry = false;
      const known = allowIdentityRetry ? new Set()
        : new Set(ctx.candidates.flatMap((c) =>
          [c.url, ORCH?.sourceIdentity ? ORCH.sourceIdentity(c) : null]
            .filter(Boolean)));
      const active = activeCandidateRuns.get(workKey(item, episode));
      // Join the original hunt first: its background tail may
      // already be seconds from a late stream. A duplicate full
      // hunt beside it was pure network/CPU contention.
      const joined = active && !active.done && active.waitForCandidates
        ? active.waitForCandidates(known, 6000)
        : Promise.resolve([]);
      const huntFresh = () => joined.then((late) => late.length
        ? late
        : collectCandidates(item, episode,
            { playToken: token, deep: true }))
      .then(async (fresh) => {
        // The deep hunt returns at its foreground cap while its
        // tail may still be seconds from a stream; declaring
        // terminal failure over a live tail is how two attempts
        // became "all servers failed" (his Dec 16 log).
        if (!fresh.length) {
          const tail = activeCandidateRuns.get(workKey(item, episode));
          if (tail && !tail.done && tail.waitForCandidates)
            fresh = await tail.waitForCandidates(known, 8000);
        }
        return fresh;
      });
      // v1.8.71: six sessions for one title used to run six deep hunts
      // over the same slow line. One promise per work, joined by any
      // session that needs it inside ten seconds.
      const huntKey = workKey(item, episode);
      const priorHunt = freshHuntRuns.get(huntKey);
      let sharedHunt;
      if (priorHunt && Date.now() - priorHunt.at < 10000) {
        sharedHunt = priorHunt.promise;
        logEvent(`fresh-hunt-join ageMs=${Date.now() - priorHunt.at}`);
      } else {
        sharedHunt = huntFresh();
        freshHuntRuns.set(huntKey, { at: Date.now(), promise: sharedHunt });
        if (freshHuntRuns.size > 32) {
          const oldest = [...freshHuntRuns.entries()]
            .sort((a, b) => a[1].at - b[1].at)[0];
          if (oldest) freshHuntRuns.delete(oldest[0]);
        }
      }
      sharedHunt
      .then(async (fresh) => {
        // Each joiner still filters against its own known set, so a
        // shared result can never replay a URL this session moved past.
        const freshTotal = fresh.length;
        fresh = ORCH?.freshHuntNew ? ORCH.freshHuntNew(fresh, known)
          : fresh.filter((c) => !known.has(c.url));
        logEvent(`fresh-hunt candidates=${freshTotal} new=${fresh.length}`);
        // v1.8.88: nothing genuinely new yet is not terminal while
        // the hunt tail is still running - his 18:47 log declared
        // last-resort-exhausted at 18:47:00 while Anim3rb found a
        // stream at 18:47:02 and the rest of the tail was still
        // answering. Wait once for an identity-new candidate.
        if (!fresh.length && playCtx === ctx && playSessionCurrent(token)) {
          const tail = activeCandidateRuns.get(workKey(item, episode));
          if (tail && !tail.done && tail.waitForCandidates) {
            const late = await tail.waitForCandidates(known, 8000);
            const lateNew = ORCH?.freshHuntNew
              ? ORCH.freshHuntNew(late, known)
              : late.filter((c) => !known.has(c.url));
            logEvent(`fresh-hunt-tail candidates=${late.length} new=${lateNew.length}`);
            if (playCtx !== ctx || !playSessionCurrent(token)) return;
            fresh = lateNew;
          }
        }
        // Full identity + generation, not just the series id:
        // switching episodes (or replaying, or closing) while this
        // hunt was pending must never let its results overwrite
        // the newer playback session.
        if (playCtx !== ctx || !playSessionCurrent(token)) return;
        fresh = visibleCandidates(fresh);
        // v1.8.95 branded loop (his log): fresh hunts kept returning
        // new branded candidates from the same provider after its
        // branded streams already failed. Exhaust branded offers
        // from providers already tried branded for this work; a
        // clean candidate from anyone still plays, otherwise
        // terminal/Retry surfaces instead of looping.
        try {
          const triedBranded = new Set(ctx.candidates
            .filter((c) => brandSignalOf(c).branded)
            .map((c) => providerKeyOf(c)));
          if (triedBranded.size) {
            const before = fresh.length;
            fresh = fresh.filter((c) =>
              !(brandSignalOf(c).branded
                && triedBranded.has(providerKeyOf(c))));
            if (fresh.length !== before)
              logEvent(`fresh-hunt branded-exhausted`
                + ` dropped=${before - fresh.length}`
                + ` left=${fresh.length}`);
          }
        } catch { /* brand filter never breaks playback */ }
        if (fresh.length) {
          ctx.candidates = fresh;
          // Expired signed URLs get one fresh claim per stream
          // identity; the attempt budget is not reset.
          ctx.session?.freshHunt();
          playCandidate(0, { ...extra, noSeamless: true });
        } else recordTerminalFailure(ctx);
      }).catch(() => {
        if (playCtx === ctx && playSessionCurrent(token))
          recordTerminalFailure(ctx);
      });
      return;
    }
    recordTerminalFailure(playCtx);
    return;
  }
  // Hard rule: only direct streams ever play, in Mivo's player.
  if (!isPlayable(playCtx.candidates[idx])
      || !visibleCandidates([playCtx.candidates[idx]]).length)
    return playCandidate(idx + 1, extra);
  // v1.8.51: a candidate a previous stage already stamped with a
  // definitive failure never reaches the player. His log played a
  // 494-second stranger for a 96-minute film: prep had already said
  // wrong-work, but the probe gate below deliberately skips stamped
  // candidates (it assumed only the gate itself stamps), so the
  // candidate fell through to playback and only the in-player
  // loadedmetadata guard noticed, five seconds in.
  {
    const stamped = playCtx.candidates[idx];
    const fatal = stamped?.failureCategory
      && (ORCH?.isNonTransientFailure
        ? ORCH.isNonTransientFailure(stamped.failureCategory) : true);
    if (fatal) {
      logEvent(`play-skip provider=${stamped.source || stamped.label || "?"}`
        + ` category=${stamped.failureCategory} index=${idx}`);
      return playCandidate(idx + 1, extra);
    }
    // v1.8.53: never re-enter a provider the probe rejected for this
    // title, and do not spend a second attempt on a provider already
    // tried while another one is still untried.
    const provKey = providerKeyOf(stamped);
    // v1.8.53: a skip may never empty the list. His app stopped opening
    // anything at all after the probe verdicts became final, because a
    // provider it had rejected was the only one left. Preference is not
    // a filter: if this is the last candidate standing, it plays.
    const others = (playCtx.candidates || [])
      .filter((c, i) => i !== idx && !providerRejected(c)).length;
    // v1.8.88: the last-resort decision belongs to the call that has NOT
    // probed yet; the probe gate's re-entry (probePassed) owns PLAYING.
    // Before this a single-candidate play offered, the gate re-entered,
    // the re-entry met its own live offer and joined it, and both calls
    // returned: the shell opened and nothing played, with no fail state
    // and no timeout. His TopCinema log was four offers, each a join to
    // itself, commit-now at 10.4s, no picture.
    if (others === 0 && !extra.probePassed && !extra.manual) {
      // v1.8.60: last-resort gets exactly one turn per provider per
      // work. His log looped six times on Anime3rb: last-resort
      // re-offered a provider the probe had just rejected as
      // invalid-response, and that rejection spends no attempt, so
      // nothing counted the repeat and the rejection immediately
      // re-armed last-resort. Once a provider has had its last-resort
      // turn and been rejected, the work is terminal - the "all
      // servers failed" state wins over any later last-resort.
      // v1.8.69: two offers for the same provider 1.5s apart means the
      // record was lost between them - the per-work map evicts its
      // oldest key under churn, and a fresh session rebuilt it empty. The
      // offer now also lives on the session's work record, and the guard
      // logs when it fires so the next occurrence is visible.
      const offerKey = workKey(playCtx.item, playCtx.episode);
      const offered = lastResortOfferedFor(offerKey);
      if (playCtx.lastResortSpent?.has?.(provKey)) offered.add(provKey);
      // v1.8.82: a failure recorded by an earlier ctx for this same work is
      // still this work's decision - the record lives on the work's Set.
      if (!playCtx.lastResortFailed && offered.failed)
        playCtx.lastResortFailed = offered.failed;
      // v1.8.62: a last-resort turn is a real attempt, so it can only be
      // spent - and the work can only be called exhausted - once that
      // attempt has actually run and failed. His log showed the offer at
      // 00:49:55.094 and play-terminal 1.1s later, because the attempt
      // was given the 2500ms repeated-provider window.
      // v1.8.71: a second offer inside five seconds for the same
      // provider is a loop, not a retry - the turn is treated as spent,
      // so the work terminates even if some other path forgot to.
      // v1.8.72: tracked PER PROVIDER. His log repeated one offer for
      // TopCinema (both index=0, 1.5s apart); a single last-offer slot
      // misses that repeat whenever another provider is offered between
      // the two, which is exactly how a loop can still slip through.
      // v1.8.73: and a repeat is only a repeat once the earlier offer has
      // ended. The v1.8.71 guard spent the turn on the second of two
      // offers 132ms apart - his log ended four sessions that way:
      //   02:34:59.474 play-last-resort MyCima index=0
      //   02:34:59.606 play-last-resort-loop since=132ms -> play-terminal
      // That is the preparation path and the play gate both offering the
      // same candidate while the first attempt is still starting, not a
      // loop. A duplicate offer now JOINS the offer in flight; the turn is
      // only spent when an offer has actually failed and a new one arrives
      // inside the window. The log names which of the two it was.
      if (!playCtx.lastResortOffers) playCtx.lastResortOffers = new Map();
      const prevOffer = playCtx.lastResortOffers.get(provKey) || null;
      const sinceOffer = prevOffer ? Date.now() - (Number(prevOffer.at) || 0) : 0;
      if (prevOffer && prevOffer.live && sinceOffer < LAST_RESORT_OFFER_LIVE_MS) {
        logEvent(`play-last-resort-dup provider=${provKey}`
          + ` since=${sinceOffer}ms action=join`);
        return; // the first offer is still starting: do not spend it
      }
      // v1.8.88: a repeat offer carrying a DIFFERENT stream from
      // the same provider is a new candidate, not the loop - it
      // gets probed on its own merits instead of the work being
      // declared terminal over a stream nobody judged.
      const offerIdentity = ORCH?.sourceIdentity
        ? ORCH.sourceIdentity(stamped) : null;
      if (prevOffer && !prevOffer.live && prevOffer.identity
          && offerIdentity && prevOffer.identity !== offerIdentity) {
        logEvent(`play-last-resort-new provider=${provKey}`
          + ` since=${sinceOffer}ms action=reoffer`);
        offered.delete(provKey);
        if (playCtx.lastResortFailed === provKey)
          playCtx.lastResortFailed = null;
        if (offered.failed === provKey) offered.failed = null;
      } else if (prevOffer && !prevOffer.live && sinceOffer < LAST_RESORT_OFFER_WINDOW_MS) {
        logEvent(`play-last-resort-loop provider=${provKey}`
          + ` since=${sinceOffer}ms reason=after-failure action=spend`);
        playCtx.lastResortFailed = provKey;
        offered.failed = provKey;
      } else if (prevOffer && prevOffer.live) {
        // The offer never reported back: the attempt is gone, so this is a
        // fresh offer rather than a repeat - logged, never silent.
        logEvent(`play-last-resort-stale provider=${provKey}`
          + ` since=${sinceOffer}ms action=reoffer`);
      }
      if (offered.has(provKey) && playCtx.lastResortFailed === provKey) {
        // v1.8.81: the decision is taken per WORK, not per session
        // context. His 1.8.79 log printed this line five times at the
        // same millisecond with `fresh-hunt candidates=1 new=1` between
        // each: every re-entry came with a rebuilt ctx that had no memory
        // of the decision, so it re-decided and re-logged. The work is
        // decided once; later entries are silent and return at once.
        if (terminalWorks.has(offerKey)
            || playCtx.terminalLogged) return;
        playCtx.terminalLogged = true;
        logEvent(`play-terminal provider=${provKey}`
          + ` reason=last-resort-exhausted index=${idx}`
          + ` work=${String(offerKey).slice(0, 40)}`);
        recordTerminalFailure(playCtx);
        return;
      }
      offered.add(provKey);
      if (!playCtx.lastResortSpent) playCtx.lastResortSpent = new Set();
      playCtx.lastResortSpent.add(provKey);
      playCtx.lastResortOffer = { provKey, idx, at: Date.now() };
      if (playCtx.lastResortOffers)
        playCtx.lastResortOffers.set(provKey, { at: Date.now(), live: true,
          identity: ORCH?.sourceIdentity ? ORCH.sourceIdentity(stamped) : null });
      playCtx.lastResortFailed = null;
      logEvent(`play-last-resort provider=${provKey} index=${idx}`
        + ` category=${stamped?.failureCategory || "none"}`);
    } else if (!extra.manual && !extra.probePassed && providerRejected(stamped)) {
      logEvent(`play-skip provider=${provKey} reason=probe-rejected index=${idx}`);
      const next = firstUntriedIdx();
      return playCandidate(next >= 0 ? next : idx + 1, extra);
    } else if (!extra.manual && !extra.probePassed && playCtx.triedProviders?.has(provKey)) {
      const next = firstUntriedIdx();
      if (next >= 0 && next !== idx) {
        logEvent(`play-skip provider=${provKey} reason=already-tried`
          + ` next=${next} index=${idx}`);
        return playCandidate(next, extra);
      }
    }
  }
  // v1.8.28 probe mime gate: a candidate whose endpoint answers
  // JSON/HTML (Aniworld/MyCima in his log) is rejected BEFORE it
  // is offered to the player and spends NO attempt. Bounded
  // 1.5s; only a definitive non-media verdict rejects —
  // inconclusive/timeout proceeds exactly as before, and a
  // prepared (already validated) candidate skips the gate.
  const gateCand = playCtx.candidates[idx];
  // Verified-clean HLS (Vidrift/Miruro host evidence) skips the
  // serial probe (v1.8.125): the probe re-fetched the manifest
  // hls.js then fetched again, 200-800ms on every cold play.
  const probeSkipClean = cleanlinessOfCand(gateCand) === "clean"
    && /\.m3u8(\?|$)/i.test(String(gateCand.rawUrl || gateCand.url || ""));
  if (invoke && ORCH?.probeVerdict && !extra.probePassed
      && !probeSkipClean
      && gateCand.validationState !== "prepared"
      && !gateCand.failureCategory) {
    const ctx = playCtx;
    // Rule 3 (3s press -> first frame): the gate spends only what
    // is left of the ceiling. A hunt that already ate the budget
    // leaves a short probe; inconclusive proceeds as before, so
    // the gate can never be the reason the ceiling is missed.
    const elapsed = ctx.timing?.clickAt
      ? performance.now() - ctx.timing.clickAt : 0;
    const probeMs = RULES?.probeBudgetMs
      ? RULES.probeBudgetMs(elapsed) : 1500;
    if (probeMs <= 0) {
      // Ceiling already spent: no probe, proceed inconclusive.
      playCandidate(idx, { ...extra, probePassed: true });
      return;
    }
    withTimeout(invoke("probe_stream_size", {
      url: gateCand.rawUrl || gateCand.url,
      referer: gateCand.referer || null,
      sessionId: gateCand.sessionId || null,
      headers: gateCand.headers || null }), probeMs, null)
      .catch(() => null)
      .then((probe) => {
        if (playCtx !== ctx
            || !playSessionCurrent(ctx.token)) return; // closed/moved on
        const verdict = ORCH.probeVerdict(probe, gateCand,
          expectedRuntimeFor(ctx.item, ctx.episode));
        if (verdict.state === "invalid") {
          markCandidateFailed(gateCand, verdict.category);
          markProviderRejected(ctx.item, ctx.episode, gateCand, verdict.category);
          // v1.8.71: THE RUNAWAY. His log re-offered Pencurimovie's
          // last-resort turn ~18 times between 01:39:04 and 01:42:01:
          // offer, probe-reject invalid-response attempt-spent=0,
          // offer again. The turn was only spent by failOnce, and this
          // gate rejects without ever reaching it, so the loop was open.
          //
          // Every terminal category spends the turn here, and nothing
          // in this gate is category-filtered - a category added later
          // cannot loop by being left out of a list:
          //   invalid-response, html-response, unsupported-manifest,
          //   unsupported-container, unsupported-codec, unsupported-format,
          //   expired-url, http-error, wrong-work, trailer.
          // None of them is retryable: an inconclusive verdict does not
          // come through this branch at all, it proceeds to the player.
          if (ctx.lastResortOffer
              && providerKeyOf(gateCand) === ctx.lastResortOffer.provKey) {
            ctx.lastResortFailed = ctx.lastResortOffer.provKey;
            // v1.8.82: the failure outlives this ctx.
            lastResortOfferedFor(workKey(ctx.item, ctx.episode)).failed =
              ctx.lastResortOffer.provKey;
            // v1.8.73: the offer is over, so a later offer for this
            // provider is a repeat after a failure, not a duplicate.
            const rec = ctx.lastResortOffers?.get?.(ctx.lastResortOffer.provKey);
            if (rec) rec.live = false;
            logEvent(`play-last-resort-spent`
              + ` provider=${ctx.lastResortOffer.provKey}`
              + ` category=${verdict.category} via=probe-gate`);
          }
          logEvent(`probe-reject provider=${gateCand.source || gateCand.label || "?"}`
            + ` category=${verdict.category} attempt-spent=0`
            + (verdict.durationDetail
              ? ` side=${verdict.durationDetail.side}`
                + ` expected=${verdict.durationDetail.expectedSec}s`
                + ` actual=${Math.round(verdict.durationDetail.actualSec)}s`
                + ` allowed=${verdict.durationDetail.allowedSec}s`
              : ""));
              playCandidate(idx + 1, extra);
          return;
        }
        if (verdict.state === "validated")
          gateCand.validationState = "prepared";
        playCandidate(idx, { ...extra, probePassed: true });
      });
    return;
  }
  const switching = $("#p-video") && playCtx.idx !== idx && !extra.noSeamless;
  const sw = switching ? { ...captureSwitchState(), ...extra } : extra;
  playCtx.idx = idx;
  const c = playCtx.candidates[idx];
  // v1.8.74: a branded filename or a known branded CDN is real
  // evidence about THIS stream, so it is remembered the first time it
  // is played. Weak strength on purpose: it orders candidates, it does
  // not convict one (only the corner sampler does that).
  {
    const sig = brandSignalOf(c);
    if (sig.branded && sig.strength === "label")
      recordBrand(c, "branded", { strength: "label", token: sig.token });
  }
  // PlaybackSession: one consistent session across source failures,
  // bounded attempts (no infinite retry loop), position preserved.
  if (!playCtx.session)
    playCtx.session = newPlaySession(playCtx.item, playCtx.episode);
  if (playCtx.session) {
    const claim = playCtx.session.claim(c, { force: !!extra.manual });
    if (!claim.ok) {
      if (claim.reason === "duplicate"
          || claim.reason === "duplicate-provider-failure")
        return playCandidate(idx + 1, extra); // same stream/combo
      playCtx.currentAttemptId = null;
      recordTerminalFailure(playCtx);
      return;
    }
    playCtx.currentAttemptId = claim.attemptId || null;
    playCtx.attemptStartedAt = Date.now();
  }
  playCtx.timing?.mark("candidateSelected");
  if (playCtx.timing) playCtx.timing.providerHost = serverHost(c);
  // Do NOT warm the next candidate here (v1.8.3): warming at
  // +350ms competed with the winner's first segment on his line.
  // Failover warming happens behind real playback instead (the
  // preload cushion in the player). First frame owns the line:
  // v1.8.35: the gate must outlive a slow first frame, not a
  // fixed 8s -- his attempts were still starting when discovery
  // resumed competing for the line. Cleared on playing/close.
  firstFrameGateUntil = Date.now() + 20000;
  const key = workKey(playCtx.item, playCtx.episode);
  // Source/dub/quality switches are internal: same mode. Only
  // autoPlay's first candidate is a fresh open
  // (it passes internal:false unless advancing to the next episode).
  Promise.resolve(openPlayer(playCtx.item, { streamUrl: c.url, hls: !!c.hls,
    episode: playCtx.episode, candidates: playCtx.candidates, candIdx: idx,
    attemptId: playCtx.currentAttemptId || null,
    attemptStartedAt: playCtx.attemptStartedAt || null,
    timing: playCtx.timing || null,
    subCarry: lastSubtitle?.key === key ? lastSubtitle : null,
    startAt: sw.startAt, paused: sw.paused, volume: sw.volume,
    muted: sw.muted, rate: sw.rate, freeze: sw.freeze,
    seamless: sw.seamless, cleanUpgraded: sw.cleanUpgraded,
    qualityUpgraded: sw.qualityUpgraded,
    token: playCtx.token, ...sw,
    mode: extra.mode || playCtx.mode || playerMode,
    internal: extra.internal !== false }))
    .catch((err) => { errorDiagnostic("openPlayer", err);
      failNext({}, "open-player-error"); });
}
function failNext(opts, reason = "unknown") {
  // Stale player events (an old element/HLS instance firing after
  // a switch or episode change) must never fail the CURRENT
  // candidate: the failing opts must still be the live attempt.
  if (playCtx && opts?.candIdx != null && !attemptIsLive(opts)) {
    logStaleEvent(opts, "fail");
    return true; // a replaced attempt owns nothing anymore
  }
  const deadAttemptId = opts?.attemptId || playCtx?.currentAttemptId;
  if (playCtx) {
    // Invalidate immediately: late playing/error/stall events
    // from this attempt are stale from this instant, even while
    // the fresh hunt or the next candidate is still loading.
    playCtx.currentAttemptId = null;
  }
  const failedCand = opts?.candidates?.[opts.candIdx];
  if (failedCand) recordServer(failedCand, "play-fail");
  const category = ORCH?.failureReasonCategory
    ? ORCH.failureReasonCategory({ ...(typeof reason === "object"
        ? reason : { message: reason }), url: failedCand?.url })
    : reason;
  // v1.8.61: the attempt that just died, and why. A `playing` that
  // lands a moment later needs this to tell a late start from a stale
  // event (his 00:48:18 log: attempt 2/20 failed stall-timeout at
  // 2517ms, the same attempt emitted playing at 4389ms, and that
  // working stream was thrown away as stale).
  if (playCtx) playCtx.lastFailedAttempt = { id: deadAttemptId, category };
  if (playCtx?.lastResortOffer && failedCand
      && providerKeyOf(failedCand) === playCtx.lastResortOffer.provKey) {
    playCtx.lastResortFailed = playCtx.lastResortOffer.provKey;
    // v1.8.82: the failure outlives this ctx.
    lastResortOfferedFor(workKey(playCtx.item, playCtx.episode)).failed =
      playCtx.lastResortOffer.provKey;
    // v1.8.73: the offer has now actually failed, which is the only thing
    // that may spend it. Until here a second offer joins this one.
    const rec = playCtx.lastResortOffers?.get?.(playCtx.lastResortOffer.provKey);
    if (rec) rec.live = false;
    logEvent(`play-last-resort-failed provider=${playCtx.lastResortOffer.provKey}`
      + ` category=${category}`);
  }
  // Non-transient combo (html page, unsupported container/codec):
  // same provider+host+container is skipped for this session.
  playCtx?.session?.noteFailure?.(failedCand, category);
  // v1.5.9: every failover leaves one diagnostic line (provider,
  // host only, stage, reason, position) so "Switching to another
  // server" in the log is explainable after the fact.
  if (ORCH?.sourceAttemptLine) logEvent(ORCH.sourceAttemptLine({
    attempt: playCtx?.session?.attempts || 0,
    candidates: playCtx?.candidates?.length || 0,
    idx: opts?.candIdx ?? -1,
    maxAttempts: playCtx?.session?.policy?.maxAttempts || 20,
    provider: failedCand?.source || failedCand?.label || "unknown",
    url: failedCand?.url, type: failedCand?.hls ? "hls" : "direct",
    stage: (typeof reason === "object" && reason.stage) || "playback",
    result: "fail", reason: category,
    sessionId: playCtx?.session?.sessionId,
    attemptId: deadAttemptId,
    ms: playCtx?.attemptStartedAt
      ? Date.now() - playCtx.attemptStartedAt : null,
    extractor: failedCand?.extractor || failedCand?.adapterId,
    firstFrame: !!playCtx?.session?.confirmed,
    position: $("#p-video")?.currentTime || 0 }));
  recordPlaybackMetric("failover");
  // Unsupported-format is the video element's generic shrug: probe
  // the proxy headers in the background (never delaying failover)
  // so the log/memory learn html-response vs range-unsupported vs
  // a real codec refusal (his Aniworld attempt, Dec 16 log).
  if (category === "unsupported-format" && failedCand?.url
      && /mivo-stream\.localhost/i.test(failedCand.url)) {
    const cand = failedCand, sess = playCtx?.session;
    fetch(cand.url, { headers: { Range: "bytes=0-2047" } })
      .then((r) => {
        const failure = r.headers.get("x-mivo-failure");
        const mime = r.headers.get("content-type") || "";
        const real = ORCH?.failureReasonCategory
          ? ORCH.failureReasonCategory({ failureHeader: failure,
              httpStatus: r.status, contentType: mime,
              url: cand.rawUrl || cand.url }) : category;
        logEvent(`stream-probe provider=${cand.source || cand.label || "?"}`
          + ` category=${real} status=${r.status}`
          + ` mime=${mime.split(";")[0] || "-"}`);
        markCandidateFailed(cand, real);
        sess?.noteFailure?.(cand, real);
        // v1.8.95: non-transient probe verdict rejects the provider
        // for this work too (gate path already did; diagnostic
        // path let a sibling candidate be re-offered).
        if (playCtx && ORCH?.isNonTransientFailure?.(real))
          markProviderRejected(playCtx.item, playCtx.episode, cand, real);
        try { r.body?.cancel(); } catch { /* probe done */ }
      }).catch(() => logEvent(
        `stream-probe provider=${cand.source || cand.label || "?"}`
        + " category=unavailable"));
  }
  // v1.8.53: the provider that just failed is done for this session,
  // and a probe verdict is final for it too.
  {
    const dead = opts?.candidates?.[opts.candIdx] || playCtx?.candidates?.[playCtx?.idx];
    if (dead) {
      noteProviderTried(dead);
      if (["wrong-work", "invalid-response", "html-response",
          "unsupported-manifest", "unsupported-container",
          "unsupported-codec"].includes(category)
          && playCtx) markProviderRejected(playCtx.item, playCtx.episode, dead, category);
    }
  }
  if (playCtx?.session) {
    const v = $("#p-video");
    playCtx.session.fail(v?.currentTime, v ? {
      paused: v.paused, volume: v.volume, muted: v.muted,
      rate: v.playbackRate || 1,
      audioLang: settings.dubLang, subLang: settings.subLang } : {},
      category, deadAttemptId);
    if (playCtx.session.attempts >= playCtx.session.policy.maxAttempts) {
      recordTerminalFailure(playCtx);
      return false;
    }
  }
  // Late hunt results replace playCtx.candidates in place; the opts
  // snapshot can be shorter, so advance on the live list when it is.
  if (playCtx && opts?.candIdx != null && playCtx.candidates.length > (opts.candidates?.length || 0))
    opts = { ...opts, candidates: playCtx.candidates };
  // v1.8.35: after a stall, do not spend the next attempt on
  // another variant of the same provider while a different
  // provider remains (TopCinema/MyCima ping-pong in his log).
  if (category === "stall-timeout" && playCtx && opts?.candIdx != null
      && ORCH?.failoverOrderAfterStall) {
    playCtx.candidates = ORCH.failoverOrderAfterStall(
      playCtx.candidates, opts.candIdx,
      (c) => c?.source || c?.label || "");
    opts = { ...opts, candidates: playCtx.candidates };
  }
  // v1.8.53: the next attempt goes to a provider that has not been
  // tried yet, anywhere in the list - not merely to the next index,
  // which is how TopCinema came back around.
  const untried = firstUntriedIdx();
  if (untried >= 0 && untried !== opts?.candIdx) {
    playCandidate(untried);
    return true;
  }
  if (opts?.candidates && opts.candIdx + 1 < opts.candidates.length) {
    playCandidate(opts.candIdx + 1);
    return true;
  }
  // Last known candidate died: stepping past the end is what runs
  // the one fresh hunt for new servers. Returning false here used
  // to skip it entirely and show the custom-stream settings error.
  if (playCtx && opts?.candIdx != null && !playCtx.retriedFresh) {
    playCandidate(opts.candIdx + 1);
    return true;
  }
  return false;
}
function openCandidateSheet() {
  if (!playCtx || !allowedContent(playCtx.item)) return;
  modalItem = playCtx.item;
  const run = playCtx.sourceRun || lastSourceRun;
  const entries = run ? [...run.status.values()]
    .filter((e) => allowedPlugin({ name: e.name })) : [];
  const tried = entries.filter((e) => !["queued", "no-domain", "resting", "deferred"].includes(e.state)).length;
  const foundSrc = entries.filter((e) => e.state === "found").length;
  const noDom = entries.filter((e) => e.state === "no-domain").length;
  const searching = entries.some((e) => e.state === "searching" || e.state === "queued");
  const stateLabel = (e) => e.state === "found" ? t("stFound")(e.count || 1)
    : e.state === "searching" ? t("stSearching")
    : e.state === "queued" ? t("stQueued")
    : e.state === "no-links" ? t("stNoLinks")
    : e.state === "no-results" ? t("stNoResults")
    : e.state === "resting" ? t("stResting")
    : e.state === "deferred" ? t("stDeferred")
    : e.state === "no-domain" ? t("stNoDomain") : t("stFailed");
  const order = { found: 0, "no-links": 1, searching: 2, queued: 3 };
  const wasOpen = $("#src-body details")?.open;
  const scroll = $(".modal")?.scrollTop || 0;
  // Dead sources are one summary line, not a wall of identical
  // ✕ rows (v1.8.14, his screenshot): only live/useful states
  // get a row; failed/resting/deferred/no-domain/no-match are
  // counted honestly underneath.
  const countState = (st) => entries.filter((e) => e.state === st).length;
  const deadLine = t("srcDead")(countState("failed"),
    countState("resting"), countState("deferred"), noDom,
    countState("no-results"));
  // Neutral labels only: no source/provider names or domains on
  // the app surface (Extensions diagnostics is the management
  // exception; this candidate sheet is not).
  const statusRows = entries.filter((e) => e.state in order)
    .sort((a, b) =>
    (order[a.state] - order[b.state]) || a.name.localeCompare(b.name)).map((e, i) => `
    <div class="stream" style="cursor:default">${ic(e.state === "found" ? "check" : e.state === "searching" || e.state === "queued" ? "clock" : "x")}
    <span class="stx"><b>${esc(t("server")(i + 1))}</b><small>${esc(stateLabel(e))}</small></span></div>`).join("")
    + (deadLine ? `<p class="src-note" style="margin-top:10px">${esc(deadLine)}</p>` : "");
  modal(`<h3>${t("sources")}</h3><p>${esc(playCtx.item.title)}${playCtx.episode ? ` · S${playCtx.episode.season} E${playCtx.episode.episode}` : ""}</p>
    ${entries.length ? `<p class="src-note" style="margin:-12px 0 12px">${esc(t("srcSummary")(tried, entries.length, foundSrc, noDom))}${searching ? `<br>${esc(t("srcStillSearching"))}` : ""}</p>` : ""}
    ${playCtx.session ? `<p class="src-note" style="margin:-6px 0 12px">${esc(playCtx.session.mediaId)} · ${t("diagAttempts")(playCtx.session.attempts, playCtx.session.policy.maxAttempts)}${playCtx.candidates[playCtx.idx] ? ` · ${esc(playCtx.candidates[playCtx.idx].container || playCtx.candidates[playCtx.idx].kind)}${qNum(playCtx.candidates[playCtx.idx]) ? ` · ${qNum(playCtx.candidates[playCtx.idx])}p` : ""} · ${esc(audioKind(playCtx.candidates[playCtx.idx]))}` : ""}</p>` : ""}
    <div id="src-body">${playCtx.candidates
      .map((c, i) => [c, i])
      .filter(([c]) => visibleCandidates([c]).length)
      .map(([c, i]) => `
      <button class="stream" data-a="cand" data-i="${i}">${ic(i === playCtx.idx ? "check" : "play")}
      <span class="stx"><b>${esc(t("server")(i + 1))}${i === playCtx.idx && playCtx.session?.confirmed && !playerFailState ? ` · ${esc(t("nowPlaying"))}` : i === 0 ? " · ★" : ""}</b><small class="src-state" data-state="${esc(ORCH?.candidateState ? ORCH.candidateState(c, { playing: i === playCtx.idx && !!playCtx.session?.confirmed && !playerFailState, recommended: i === 0 }) : "discovered")}"></small><small>${esc([qNum(c) ? qNum(c) + "p" : "", c.container ? c.container.toUpperCase() : "", audioKind(c), t("directNote")].filter(Boolean).join(" · "))}</small></span>
      ${qNum(c) ? `<span class="qbadge">${qNum(c)}p</span>` : ""}</button>`).join("")}
    ${entries.length ? `<details ${wasOpen ? "open" : ""} style="margin-top:14px"><summary class="src-note" style="cursor:pointer">${esc(t("srcSummary")(tried, entries.length, foundSrc, noDom))}</summary>
      <div style="margin-top:10px">${statusRows}</div></details>` : ""}</div>
    <div class="src-actions"><button class="btn g" data-a="close">${t("cancel")}</button></div>`, true);
  const m = $(".modal"); if (m && scroll) m.scrollTop = scroll;
}
const srtToVtt = (txt) => "WEBVTT\n\n" + String(txt).replace(/^\uFEFF/, "")
  .replace(/\r+/g, "").replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");

// ---------- player (design chrome, real playback) ----------
let playerCleanup = null;
let currentPlayback = null; // {url,hls} actually on screen
const fmtTime = (s) => {
  if (!isFinite(s) || s < 0) return "0:00";
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return (h ? `${h}:` : "") + `${h ? String(m).padStart(2, "0") : m}:${String(sec).padStart(2, "0")}`;
};
const tauriWin = () => window.__TAURI__?.window?.getCurrentWindow?.();
// Episode fullscreen (v1.5.4): ONLY the #player element goes
// fullscreen — the app window, sidebar and page stay as they are
// underneath. The old native-window fullscreen made the whole
// app fullscreen (in watch mode the episode stayed slot-sized
// inside a fullscreen app: his exact report). Transitions stay
// serialized through the orchestrator sequencer so a slow enter
// can never land after a close's exit.
let fsByPlayer = false;
const fsSequencer = ORCH?.createFullscreenSequencer
  ? ORCH.createFullscreenSequencer(async (on) => {
      const el = $("#player");
      if (on) {
        // preparePlayerMode runs before the player is shown; a
        // display:none element cannot enter fullscreen, so wait
        // briefly for .show (the Play click's activation lasts).
        for (let k = 0; k < 20 && !el.classList.contains("show"); k++)
          await new Promise((r) => setTimeout(r, 50));
        if (el.classList.contains("show")
            && document.fullscreenElement !== el)
          await el.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    })
  : null;
function setPlayerFullscreen(on) {
  fsByPlayer = !!on; // desired state, synchronous for close paths
  if (fsSequencer) return fsSequencer.set(on);
  const el = $("#player");
  return on ? (el.requestFullscreen?.().catch(() => {}) || Promise.resolve())
    : (document.exitFullscreen?.().catch(() => {}) || Promise.resolve());
}
// Escape / browser exit and watch-slot geometry stay in sync: on
// exit the embedded player snaps back to its slot rect.
document.addEventListener("fullscreenchange", () => {
  fsByPlayer = !!document.fullscreenElement;
  if (!document.fullscreenElement) syncWatchRect();
});
// Back / Escape / gamepad-B closes playback and returns to the
// page Play was pressed on. There is no mini player.
function backFromPlayer() { closePlayer(); }
// keepFs=true is the internal close inside openPlayer (source
// switch / next episode): mode, watch page and window state carry
// over. A real close resets the presentation and, from the watch
// page, lands on Details instead of an empty player slot.
// ---------- one calm loading shape (v1.8.75) ----------
// The still fills the frame, a single hairline creeps once and holds, and
// the video cuts in on its first rendered frame. Nothing on the frame
// narrates the machinery: no spinner, no indeterminate bar, no counters,
// no numbers, no server names. A source switch keeps the hairline exactly
// where it is - a bar that restarts reads as a progress report that keeps
// failing, which is the opposite of calm.
let warmAt = 0.06;
const WARM_CAP = 0.92;
const warmReset = () => { warmAt = 0.06; };
const warmPaint = () => {
  const bar = $("#find-progress");
  if (bar) bar.style.transform = `scaleX(${warmAt.toFixed(3)})`;
};
const warmTo = (v) => {
  warmAt = Math.max(warmAt, Math.min(WARM_CAP, v));
  warmPaint();
};
// Where the hairline actually is on screen right now. A source switch
// reads this before the shell is rebuilt, so the new bar starts exactly
// where the old one stood and keeps going - never back to the start.
const warmRead = () => {
  const bar = $("#find-progress");
  const m = bar ? /matrix\(([-\d.]+)/.exec(getComputedStyle(bar).transform || "") : null;
  const v = m ? parseFloat(m[1]) : warmAt;
  return Math.max(warmAt, Math.min(WARM_CAP, Number.isFinite(v) ? v : warmAt));
};
// One creep: from wherever it is to the cap over about three seconds,
// then it holds. Time moves it, never a count of anything.
function startWarm() {
  const bar = $("#find-progress");
  if (!bar) return;
  warmPaint();
  void bar.offsetWidth; // commit the start value so the creep animates
  bar.style.transform = `scaleX(${WARM_CAP})`;
}
// The film's own still: wide art first, then the poster. Never a black
// frame while something is on its way.
const playerStill = (item) => RULES?.backdropFor
  ? RULES.backdropFor(item)
  : item?.backdrop_url || item?.poster_url
    || item?.poster || item?.background || item?.artwork || "";
function playerShellHtml(item, episode) {
  const still = playerStill(item);
  return `<div class="pl-start"${still
    ? ` style="background-image:url(&quot;${esc(still)}&quot;)"` : ""}></div>
    <div class="pl-scrim"></div>
    <div class="pl-hair"><i id="find-progress"></i></div>
    <p class="pl-note" id="find-note" hidden></p>
    <button class="pl-srcbtn" data-a="psources">${ic("puzzle")}<span>${t("sources")}</span></button>
    <div class="top"><button class="pib" data-a="pclose" aria-label="${t("back")}"><span class="flip">${ic("chevL")}</span></button>
      <div><h4>${esc(item.title)}${episode ? " · " + esc(epLabelOf(episode, item)) : ""}</h4></div>
    </div>`;
}
// Open the frame without a hunt: the still and the hairline are up before
// anything slow is asked for, so a manual pick or an extractor never sits
// on a bare title page with nothing happening.
function warmShell(item, episode, mode) {
  preparePlayerMode(mode || resolveOpenMode({}), item, episode);
  const el = $("#player");
  if (!el) return null;
  el.className = "pl show warming on " + modeClass();
  el.innerHTML = playerShellHtml(item, episode);
  syncWatchRect();
  startWarm();
  return el;
}
// One failure, in the same language as the wait: the still stays, one
// line says it plainly, and two quiet actions are offered. No alert icon,
// no "all servers failed" alarm, and he is not thrown out of the player.
function paintPlayerFail(item, episode) {
  logEvent(`diag-play result=fail ${diagWork(item, episode)}`, { work: item?.id, ep: episode ? `S${episode.season}E${episode.episode}` : "-", reason: "could-not-play" });
  playerFailState = Date.now(); // v1.8.83 (D1): this is not playback
  const el = $("#player");
  if (!el || !el.classList.contains("show")) return false;  el.classList.remove("warming");
  el.classList.add("error");
  $("#find-note")?.setAttribute("hidden", "");
  if ($("#pl-fail")) return true;
  const box = document.createElement("div");
  box.id = "pl-fail";
  box.className = "pl-fail";
  // The settings test stream has nowhere to fail over to: it offers the
  // settings that produced it instead of a retry that cannot work.
  box.innerHTML = item?.id === "__test__"
    ? `<p>${esc(t("streamFail"))}</p>
    <div class="pl-fail-acts">
      <button class="btn p" data-a="psettings">${esc(t("settings"))}</button>
      <button class="btn s" data-a="pclose">${esc(t("back"))}</button>
    </div>`
    : `<p>${esc(t("allSourcesFailed"))}</p>
    <div class="pl-fail-acts">
      <button class="btn p" data-a="pretry">${ic("refresh")}${esc(t("retry"))}</button>
      <button class="btn s" data-a="psources">${esc(t("sources"))}</button>
    </div>`;
  el.appendChild(box);
  return true;
}
// A failure before the player is on screen still gets the player's frame:
// opening it on the still and saying the same one line beats a toast over
// a title page (or nothing at all).
function openQuietFail(item, episode, mode) {
  if (!item) return false;
  const el = warmShell(item, episode, mode);
  if (!el) return false;
  return paintPlayerFail(item, episode);
}
function closePlayer(keepFs = false, opts = {}) {
  firstFrameGateUntil = 0;
  if (playerCleanup) {
    try { playerCleanup(); } catch { /* teardown continues */ }
    playerCleanup = null;
  }
  const el = $("#player"); el.className = "pl"; el.innerHTML = "";
  // v1.8.75: the player may be sitting inside the watch slot; hand it
  // back to the document body so navigating away cannot destroy it.
  if (el.parentElement !== document.body) document.body.appendChild(el);
  clearWatchRect();
  if (!keepFs && (fsByPlayer || document.fullscreenElement))
    setPlayerFullscreen(false);
  if (!keepFs) {
    autoPlayGen++;
    playCtx?.session?.complete("user-close");
    // No stale session survives a full close: deferred dub/subtitle
    // work must never start a hunt for a title nobody is watching.
    playCtx = null;
    playSessions?.invalidate();
    const wasWatch = view === "watch" && nowPlaying;
    const item = watchCtx?.item || nowPlaying?.item;
    playerMode = null;
    nowPlaying = null;
    if (wasWatch && !opts.noNav && item) {
      // Back from playback lands on the page Play was pressed on
      // (Details at its scroll, Discover, Library…), not a fresh
      // Details from the top. Only with an empty stack (played
      // straight from boot state) does Details stand in.
      if (navStack.length) goBack();
      else { currentItem = item; view = "details"; pendingScrollRestore = 0; render(); }
    }
  }
}
async function openPlayer(item, opts = {}) {
  if (item?.id !== "__test__" && !allowedContent(item)) {
    blockedContentToast(); return;
  }
  // Trailers (and OP/ED) play in their own window, never
  // fullscreen and never in the dedicated player (v1.4.8).
  if (opts.trailerOnly) {
    let full = item;
    if (!full.trailer_youtube_id && invoke && item.id !== "__test__") {
      try { full = { ...item, ...(await catalogDetails(
        { id: item.id, mediaType: item.media_type })) }; } catch { /* keep */ }
    }
    if (!allowedContent(full)) { blockedContentToast(); return; }
    openTrailerModal(full, null, { autoplay: true });
    return;
  }
  const gen = ++autoPlayGen; // a manual open supersedes any running hunt
  warmReset();
  // A manually picked stream (Sources sheet, download, custom URL,
  // trailer) carries no candidate list: drop a previous title's
  // playCtx so Next-server/Sources can never play the wrong work.
  // Same title+episode keeps its hunt list; playCandidate passes
  // candidates explicitly, so playCtx is cleared here when the
  // title/episode changes.
  if (!opts.candidates && playCtx
      && (playCtx.item?.id !== item.id
        || (playCtx.episode?.season ?? null) !== (opts.episode?.season ?? null)
        || (playCtx.episode?.episode ?? null) !== (opts.episode?.episode ?? null))) {
    playCtx = null;
    playSessions?.invalidate();
  }
  closePlayer(true);
  let full = item;
  if (!opts.streamUrl && !item.trailer_youtube_id && invoke && item.id !== "__test__") {
    try { full = { ...item, ...(await catalogDetails( { id: item.id, mediaType: item.media_type })) }; } catch { /* keep */ }
    if (gen !== autoPlayGen) return; // closed/superseded while loading
    if (!allowedContent(full)) { blockedContentToast(); return; }
  }
  if (opts.episode) full = { ...full, episode_label: opts.episode.label };
  // Episode opening behaviour applies to episodes and movies alike
  // (downloads, source picks and bookmarks included). Trailers and
  // the settings test stream stay in the dedicated player.
  const mode = item.id === "__test__"
    ? "cinematic" : resolveOpenMode(opts);
  nowPlaying = { item: full, episode: opts.episode || null };
  preparePlayerMode(mode, full, opts.episode || null, opts);
  // History write (localStorage + watch log) must not sit between
  // Play and the video source; it lands on idle instead.
  idleMain(() => recordHistory(full));
  // Exact resume: an explicit startAt (bookmark, seamless switch)
  // wins; otherwise pick up the saved position for this title+episode.
  if (opts.streamUrl && opts.startAt == null) {
    const prog = progressFor(full, opts.episode);
    if (prog?.pos > 10) {
      opts = { ...opts, startAt: prog.pos };
      toast(t("resumedAt")(fmtTime(prog.pos)), "clock");
    }
  }
  if (opts.streamUrl && opts.embed) {
    // Hard rule: a server page is an extractor input, never a
    // player. Resolve it to a direct stream or fail honestly.
    const direct = await extractDirect(opts.streamUrl);
    if (gen !== autoPlayGen) return;
    if (!direct) { openQuietFail(item, opts.episode, opts.mode); return; }
    return openPlayer(item, { ...opts, embed: false,
      streamUrl: direct.url, hls: direct.hls });
  }
  if (opts.streamUrl) {
    playerFailState = null;
    // Player UI first: HLS engine loads in parallel inside
    // renderVideoPlayer instead of blocking the shell on a cold
    // script load (it is normally warm from hover/Details anyway).
    return renderVideoPlayer(full, opts.streamUrl, opts);
  }
  if (settings.streamUrl && item.id === "__test__") return renderVideoPlayer(full, settings.streamUrl);
  const el = $("#player");
  el.className = "pl show ready " + modeClass();
  el.innerHTML = `<div class="top"><button class="pib" data-a="pclose" aria-label="${t("back")}"><span class="flip">${ic("chevL")}</span></button>
      <div><h4>${esc(full.title)}</h4></div>
    </div>
    <div class="ov e" style="display:grid"><div class="in"><div class="eic2">${ic("alert")}</div>
      <h3>${t("noStream")}</h3><p>${t("noStreamBody")}</p>
      <button class="btn p" data-a="psettings">${t("addStream")}</button></div></div>`;
  const onKey = (e) => { if (e.key === "Escape") closePlayer(); };
  document.addEventListener("keydown", onKey);
  playerCleanup = () => document.removeEventListener("keydown", onKey);
}
// CloudStream extractor stage, frontend side: resolve a server
// page to a direct stream candidate, or null. The page itself is
// never rendered — no iframe player exists in this app anymore.
async function extractDirect(url, provider) {
  if (!invoke || !url) return null;
  try {
    const links = await withTimeout(invoke("extract_stream",
      { url, provider: provider || null }),
      Math.max(3000, settings.sourceTimeoutSec * 1000));
    const direct = (links || []).filter((l) => l.kind === "direct");
    if (!direct.length) return null;
    direct.sort((a, b) => (parseInt(b.quality) || 0) - (parseInt(a.quality) || 0));
    return directCandidate(direct[0]);
  } catch { return null; }
}
function renderVideoPlayer(item, url, opts = {}) {
  opts.timing?.mark("playerInit");
  currentPlayback = { url,
    hls: !!opts.hls || /\.m3u8(\?|$)/i.test(url)
      || (() => { try { return /\.m3u8/i.test(decodeURIComponent(url)); } catch { return false; } })() };
  const el = $("#player");
  warmAt = warmRead(); // the switch continues from here, never from the start
  // v1.8.75: the video lands inside the frame that is already on screen -
  // the still and the hairline stay behind it, so there is no second
  // loading state to flash between the search and the picture.
  const still = playerStill(item);
  el.className = "pl show warming " + modeClass();
  applySubVars(el);
  el.innerHTML = `<div class="pl-start"${still
      ? ` style="background-image:url(&quot;${esc(still)}&quot;)"` : ""}></div>
    <div class="pl-scrim"></div>
    <div class="vid"><video id="p-video" playsinline preload="auto" style="opacity:0"></video>${opts.freeze ? `<img class="freeze" src="${opts.freeze}" alt="">` : ""}</div>
    <div class="pl-hair"><i id="find-progress"></i></div>
    <p class="pl-note" id="find-note" hidden></p>
    <div class="vshade"></div>
    <div class="seekflash" id="p-seekflash" hidden></div>
    <button class="skipbtn" id="p-skip" hidden></button>
    <div class="nextup" id="p-nextup" hidden></div>
    <div class="top"><button class="pib" data-a="pclose" aria-label="${t("back")}"><span class="flip">${ic("chevL")}</span></button>
      <div><h4>${esc(item.title)}${item.episode_label ? " · " + esc(item.episode_label) : ""}</h4><small>${kindLabel(item)}${item.year ? " · " + esc(item.year) : ""} <span class="qbadge" id="p-qbadge">${opts.candidates?.[opts.candIdx] && qNum(opts.candidates[opts.candIdx]) ? qNum(opts.candidates[opts.candIdx]) + "p" : ""}</span></small></div>
    </div>
    <div class="ctl">
      <div class="tl" id="p-tl"><div class="tb"><div class="buf" id="p-buf"></div><div class="fl2" id="p-fill"></div>
        <div class="kn" id="p-kn"></div></div><div class="tip" id="p-tip">0:00</div></div>
      <div class="crow">
        <button class="pib nb" id="p-play" data-tip="Play/Pause" aria-label="Play/Pause">${ic("pause")}</button>
        ${opts.episode || item.episode_label ? `<button class="pib nb" id="p-prev-ep" disabled aria-label="${t("prevEpisode")}" title="${t("prevEpisode")}"><span class="flip">${ic("prev")}</span></button>
        <button class="pib nb" id="p-next-ep" disabled aria-label="${t("nextEpisode")}" title="${t("nextEpisode")}"><span class="flip">${ic("next")}</span></button>` : ""}
        <button class="pib nb" id="p-back10" data-tip="-${settings.seekStep}s" aria-label="-${settings.seekStep}s">${ic("b10")}</button>
        <button class="pib nb" id="p-fwd10" data-tip="+${settings.seekStep}s" aria-label="+${settings.seekStep}s">${ic("f10")}</button>
        <div class="vol"><button class="pib nb" id="p-mute" aria-label="Mute">${ic("vol")}</button>
          <input type="range" id="p-vol" min="0" max="100" value="100" aria-label="Volume"></div>
        <span class="tm" id="p-time">0:00 / 0:00</span>
        <div class="sp" style="flex:1"></div>
        <button class="pib nb" id="p-audiosubs" aria-label="${t("audioSubs")}" title="${t("audioSubs")}">${ic("subs")}</button>
        <button class="pib nb qbtn" id="p-qualitybar" aria-label="${t("quality")}" title="${t("quality")}"><span id="p-qualitybarlabel">${isAutoQuality() ? t("auto").split(" ")[0] : settings.quality + "p"}</span></button>
        <button class="pib nb qbtn" id="p-speed" data-tip="${t("playbackSpeed")}" aria-label="${t("playbackSpeed")}"><span id="p-speedlabel">1×</span></button>
        <button class="pib nb" id="p-more" aria-label="${t("more")}" title="${t("more")}">${ic("settings")}</button>
        <button class="pib nb" id="p-fs" data-tip="${t("fullscreen")}" aria-label="${t("fullscreen")}">${ic("full")}</button>
      </div>
    </div>
    <div class="pmenu moremenu" id="p-moremenu" hidden>
      ${opts.candidates && opts.candIdx + 1 < opts.candidates.length ? `<button class="mrow accent" id="p-next">${ic("next")}<span>${t("nextServer")}</span></button>` : ""}
      ${opts.candidates ? `<button class="mrow" id="p-sources">${ic("layers")}<span>${t("sources")}</span></button>` : ""}
      ${opts.candidates ? `<button class="mrow" id="p-dirty">${ic("eye")}<span>${t("pictureNotClean")}</span></button>` : ""}
      <button class="mrow" id="p-bookmark">${ic("bookmark")}<span>${t("bookmarkScene")}</span></button>
      <button class="mrow" id="p-pip">${ic("pip")}<span>${t("pip")}</span></button>
    </div>
    <div class="pmenu qmenu" id="p-qmenu" hidden></div>
    <div class="pmenu smenu" id="p-smenu" hidden></div>
    <div class="aspanel" id="p-aspanel" hidden>
      <h4>${t("audioSubs")}</h4>
      <details class="as-sec" id="p-qsec" open><summary><span>${t("quality")}</span><b id="p-q-cur"></b><span class="as-chev">${ic("chevD")}</span></summary>
      <div class="asopts" id="p-qopts"></div></details>
      <details class="as-sec" id="p-audiosec"><summary><span>${t("audio")}</span><b id="p-audio-cur"></b><span class="as-chev">${ic("chevD")}</span></summary>
      <div class="asopts" id="p-audioopts"></div>
      <div class="as8d">
        <button class="asopt ${settings.audio8d ? "on" : ""}" id="p-8d-toggle" role="switch"
          aria-checked="${!!settings.audio8d}"><span>${t("audio8d")}</span>
          <small>${settings.audio8d ? t("enabled") : t("disabled")}</small>
          ${settings.audio8d ? ic("check") : ""}</button>
        <div class="ssrow" id="p-8d-row" ${settings.audio8d ? "" : "hidden"}><span>${t("audio8dIntensity")}</span>
          <input type="range" id="p-8d-range" min="0" max="100" step="5"
            value="${settings.audio8dIntensity}" aria-label="${esc(t("audio8dIntensity"))}">
          <b id="p-8d-v">${settings.audio8dIntensity}%</b></div>
        <p class="src-note" id="p-8d-note" hidden>${t("audio8dEmbed")}</p>
      </div></details>
      <details class="as-sec" id="p-subsec"><summary><span>${t("subtitles")}</span><b id="p-sub-cur"></b><span class="as-chev">${ic("chevD")}</span></summary>
      <div class="asopts" id="p-subopts"></div>
      <div id="p-subresults"></div>
      <details id="p-substyle" hidden><summary>${t("subStyle")}</summary>
      <div class="subprev" id="ss-prev"><span dir="auto">${t("subPreview")}</span></div>
      <div class="ssrow"><span>${t("subSize")}</span>
        <input type="range" id="ss-size" min="50" max="200" step="5" value="${subStyle().size}">
        <b id="ss-size-v">${subStyle().size}%</b></div>
      <div class="ssrow"><span>${t("subColor")}</span>
        <span class="sswatches">${["#F2EEEE", "#FFD54F", "#7FE7DC", "#A5D6A7", "#F48FB1"].map((c) =>
          `<button class="sswatch ${subStyle().color === c ? "on" : ""}" data-sscolor="${c}" style="background:${c}" aria-label="${c}"></button>`).join("")}
        <input type="color" id="ss-color" value="${esc(subStyle().color)}"></span></div>
      <div class="ssrow"><span>${t("subBg")}</span>
        <input type="range" id="ss-bg" min="0" max="100" step="2" value="${subStyle().bg}">
        <b id="ss-bg-v">${subStyle().bg}%</b></div>
      <div class="ssrow"><span>${t("subPos")}</span>
        <input type="range" id="ss-line" min="-12" max="2" step="1" value="${subStyle().line}">
        <b id="ss-line-v">${subStyle().line} ${t("subLines")}</b></div>
      <div class="ssrow"><span>${t("subDelay")}</span>
        <button class="ssstep" id="ss-delay-m" aria-label="-0.1s">−</button>
        <input type="range" id="ss-delay" min="-5" max="5" step="0.1" value="${subStyle().delay}">
        <button class="ssstep" id="ss-delay-p" aria-label="+0.1s">+</button>
          <b id="ss-delay-v">${Number(subStyle().delay).toFixed(1)}s</b></div>
      </details></details>
    </div>`;
  syncWatchRect();
  startWarm();
  const video = $("#p-video"), playBtn = $("#p-play"), tl = $("#p-tl");
  const fill = $("#p-fill"), buf = $("#p-buf"), kn = $("#p-kn"), tip = $("#p-tip"), timeEl = $("#p-time");
  const qualityBtn = $("#p-quality"), qLabel = $("#p-qlabel"), qMenu = $("#p-qmenu");
  let hls = null, idleTimer = null, upgradeTimer = null;
  let cleanTimer = null;
  // Every deferred action this player arms (loading note, subtitle
  // probe, dub auto-pass, HLS recovery, subtitle lift) goes through
  // one bag drained by playerCleanup. Handles used to scatter —
  // some never stored — so they fired into the next title's player
  // after close/failover (the loading note over a playing film, a
  // subtitle probe painting a closed title's rows, a dub hunt for a
  // title nobody is watching).
  const playerTimers = ORCH?.createTimerBag
    ? ORCH.createTimerBag() : null;
  const after = (ms, fn) => playerTimers
    ? playerTimers.after(ms, fn) : setTimeout(fn, ms);
  let premiumTick = () => {}, premiumEnded = () => false, savePos = () => {};
  let premiumCleanup = () => {}, applyCueStyle = () => {}, detectRecap = () => {};
  let learnFromSeek = () => {}, premiumKeys = null;
  let preloadVideo = null, preloadHls = null, preloadIdx = -1;
  let revealed = false;
  // The first rendered frame is the only thing that ends the wait. It
  // cuts in - no fade - and the still and hairline step aside beneath it.
  // On a seamless switch the freeze frame is already covering the frame,
  // so the same call just drops the hairline and hands over.
  const reveal = () => {
    revealed = true;
    clearTimeout(noteTimer);
    const n = $("#find-note");
    if (n) n.hidden = true;
    video.style.opacity = "1";
    el.classList.remove("warming");
    const fz = el.querySelector(".freeze");
    if (fz && !fz.classList.contains("out")) {
      fz.classList.add("out");
      setTimeout(() => fz.remove(), 500);
    }
  };
  // v1.8.75: no spinner and no indeterminate bar, ever. While the first
  // picture is on its way the still and the hairline are already up; a
  // rebuffer mid-playback keeps the last frame and says nothing. The
  // hairline is never reset here - a switch continues from where it was.
  // One line, only if the wait passes eight seconds, and never a number.
  let noteTimer = after(8000, () => {
    if (revealed || !document.body.contains(video)) return;
    const n = $("#find-note");
    if (n && n.hidden) { n.textContent = t("playerStillStarting"); n.hidden = false; }
  });
  let loadNoteTimer = noteTimer;
  const setState = (s) => {
    if (s !== "loading") {
      clearTimeout(loadNoteTimer);
      const note = $("#find-note");
      if (note) note.hidden = true;
    }
    if (s === "loading") {
      if (!revealed) el.classList.add("warming");
      return;
    }
    el.classList.remove("ready", "error");
    el.classList.add(s);
    if (s === "ready") reveal();
    // "error" is only ever reached with no failover left (every caller
    // guards it with failOnce), so it is the terminal state: say it here,
    // in the player's own frame, instead of leaving a still and a spinner.
    if (s === "error") paintPlayerFail(item, opts.episode || null);
  };
  setState("loading");
  // A source switch warms in the same frame: hairline back where it was,
  // no message, no overlay. The freeze frame covers the gap.
  if (opts.seamless || opts.freeze) {
    el.classList.add("warming");
    warmPaint();
  }
  const syncPlay = () => {
    playBtn.innerHTML = ic(video.paused ? "play" : "pause");
    el.classList.toggle("on", !video.paused);
  };
  video.volume = opts.volume != null ? opts.volume
    : Math.min(1, Math.max(0, (settings.defaultVolume ?? 100) / 100));
  if (opts.muted != null) video.muted = opts.muted;
  // 8D eligibility + CORS-clean loading for proxy/local streams.
  audio8dVideo = video;
  audio8dEligible = audio8dUrlEligible(url);
  // Only load CORS-clean when 8D is already on: forcing CORS mode on
  // every proxy stream risks preflight breakage for no benefit.
  // Enabling 8D mid-stream applies from the next playback instead of
  // silencing a non-CORS-clean element through WebAudio.
  audio8dCorsClean = audio8dEligible && !!settings.audio8d;
  // v1.8.74: the auditor can only read pixels from a canvas that is
  // not tainted, which for a proxied mp4 means CORS mode. The repo's
  // own note (below) says forcing it on every proxy stream risks
  // preflight breakage, so it is NOT enabled by default: it turns on
  // only when settings.brandAuditCors is set, and the plan for that
  // switch is ORCH.brandCorsPlan (proxy only, with a no-CORS retry).
  // Until then the auditor judges HLS (blob, never tainted) and
  // reports "unknown" for anything it cannot read - it never guesses.
  const corsPlan = ORCH?.brandCorsPlan
    ? ORCH.brandCorsPlan({ url, auditing: !!settings.brandAuditCors,
        audio8d: audio8dCorsClean })
    : { cors: audio8dCorsClean, retryWithoutCorsOnError: false };
  if (corsPlan.cors) video.crossOrigin = "anonymous";
  video.playbackRate = opts.rate || settings.playbackRate || 1;
  const togglePlay = () => { video.paused ? video.play().catch(() => {}) : video.pause(); };
  playBtn.onclick = togglePlay;
  let clickTimer = null;
  const flashSeek = (label, side) => {
    const f = $("#p-seekflash");
    if (!f) return;
    f.textContent = label;
    f.className = "seekflash " + side;
    f.hidden = false;
    clearTimeout(f._t);
    f._t = setTimeout(() => { f.hidden = true; }, 550);
  };
  video.onclick = () => {
    clearTimeout(clickTimer);
    clickTimer = setTimeout(togglePlay, 220);
  };
  video.ondblclick = (e) => {
    clearTimeout(clickTimer);
    const r = video.getBoundingClientRect();
    const x = (e.clientX - r.left) / Math.max(1, r.width);
    if (!settings.doubleClickSeek) { $("#p-fs")?.click(); }
    else if (x < 0.4) { jump(-settings.seekStep); flashSeek(`-${settings.seekStep}s`, "left"); }
    else if (x > 0.6) { jump(settings.seekStep); flashSeek(`+${settings.seekStep}s`, "right"); }
    else $("#p-fs")?.click();
    wake();
  };
  video.addEventListener("play", syncPlay);
  video.addEventListener("pause", () => { syncPlay(); savePos(); });
  video.addEventListener("canplay", () => { reveal(); setState("ready"); });
  // First segment (direct files: first data) + first rendered
  // frame close the TTFF measurement for this Play.
  video.addEventListener("loadeddata",
    () => opts.timing?.mark("firstSegment"), { once: true });
  const markFirstFrame = () => {
    if (!document.body.contains(video)) return;
    opts.timing?.mark("firstFrame");
    finishPlayTiming(opts.timing);
    // v1.8.51: what the stream actually is, read from the file itself
    // instead of a page label. Measured on a real Akwam film: the moov
    // starts at byte 28 but the audio track's mdhd sits at 1.57MB, so
    // the read is bounded to 2MB, runs four seconds after the first
    // frame, on its own request, and is skipped while a rebuffer is in
    // progress. It never blocks a frame.
    setTimeout(() => { if (!video.paused && !video.seeking) probeAudioLangs(); }, 4000);
  };
  // Reads the first 2MB through the local proxy and parses the audio
  // tracks out of the moov. Cached on the candidate, so a repeat play
  // and the Sources sheet show it without another read.
  async function probeAudioLangs() {
    const cand = playCtx?.candidates?.[playCtx?.idx];
    if (!cand || cand.audioLangs || !ORCH?.mp4TrackLangs || !url) return;
    if (!/\.mp4(\?|$)/i.test(cand.rawUrl || cand.url || "")) return;
    if (!playbackBufferCushion()) return; // never compete with playback
    try {
      const res = await fetch(url, { headers: { Range: "bytes=0-2097151" } });
      if (!res.ok) return;
      const buf = new Uint8Array(await res.arrayBuffer());
      const langs = ORCH.audioLangsOfTracks(ORCH.mp4TrackLangs(buf));
      if (!langs.length) return;
      cand.audioLangs = langs;
      logEvent(`stream-audio langs=${langs.join(",")}`);
      refreshAudioPanel?.();
    } catch { /* the file is evidence when we can get it, never a requirement */ }
  }
  if (video.requestVideoFrameCallback)
    video.requestVideoFrameCallback(markFirstFrame);
  else video.addEventListener("playing", markFirstFrame, { once: true });
  video.addEventListener("loadedmetadata", () => {
    const badge = $("#p-qbadge");
    if (badge && video.videoHeight) badge.textContent = video.videoHeight + "p";
    if (opts.startAt && Math.abs(video.currentTime - opts.startAt) > 1)
      video.currentTime = ORCH?.clampSeekTarget
        ? ORCH.clampSeekTarget(opts.startAt, video.duration, [])
        : Math.min(opts.startAt, Math.max(0, (video.duration || opts.startAt + 1) - 1));
    // Rule 1 + 3 together: playback starts on the first stream
    // that lands, but a proven-clean stream with the same audio
    // arriving behind it wins via a seamless switch — clean beats
    // faster even when faster already started. Dirty current
    // upgrades whenever found; unknown only early.
    // Honest last resort: a dirty (branded/hardsub) stream that
    // plays says so, once — never presented as clean — while the
    // clean upgrade below keeps hunting behind it.
    if (playCtx && cleanlinessOfCand(playCtx.candidates[playCtx.idx])
        === "dirty") {
      logEvent("dirty-last-resort-playing");
      try { toast(t("dirtyLastResort"), "alert"); } catch { /* shell */ }
    }
    if (!opts.cleanUpgraded && playCtx && RULES?.cleanUpgradeTarget) {
      const attemptAt = Date.now();
      const checkClean = () => {
        if (!document.body.contains(video)
            || Date.now() - attemptAt > 180000) return;
        const idx = RULES.cleanUpgradeTarget(playCtx.candidates,
          playCtx.idx, audioKind, cleanlinessOfCand,
          { positionSec: video.currentTime || 0,
            attemptAgeMs: Date.now() - attemptAt });
        if (idx >= 0) {
          logEvent(`clean-upgrade from=${cleanlinessOfCand(
            playCtx.candidates[playCtx.idx])} index=${idx}`);
          switchTo(idx, { cleanUpgraded: true });
          return;
        }
        cleanTimer = after(2000, checkClean);
      };
      cleanTimer = after(1500, checkClean);
    }
    // Quality floor: stuck at 240p/360p is not acceptable when the
    // hundreds of background sources may do better. Keep playing,
    // watch late candidates, switch seamlessly at the same timestamp.
    if (!opts.qualityUpgraded && video.videoHeight && video.videoHeight <= 480
        && prefQ() > video.videoHeight && playCtx) {
      const floor = video.videoHeight;
      const deadline = Date.now() + 180000;
      const check = () => {
        if (!document.body.contains(video) || Date.now() > deadline) return;
        const cur = playCtx.candidates[playCtx.idx];
        const cleanRankOf = (c) => cleanlinessOfCand(c) === "clean" ? 2
          : cleanlinessOfCand(c) === "dirty" ? 0 : 1;
        const idx = playCtx.candidates.findIndex((c, i) =>
          i !== playCtx.idx && c.kind === "direct"
          && effQ(c) >= Math.max(720, floor + 240)
          // Never trade cleanliness or audio for pixels.
          && audioKind(c) === audioKind(cur)
          && cleanRankOf(c) >= cleanRankOf(cur));
        if (idx >= 0) {
              switchTo(idx, { qualityUpgraded: true });
          return;
        }
        upgradeTimer = after(2000, check);
      };
      upgradeTimer = after(1500, check);
    }
  });
  // Stall watchdog: a server that buffers without advancing for
  // 12s (or never starts within 15s) is abandoned for the next
  // candidate automatically — no sitting on a spinner.
  let stallTimer = null, stallAt = -1, stallFired = false;
  let seekExtensionMs = 0;
  let stallDeadline = 0, stallBufferedAt = 0;
  let lastMediaProgressAt = 0;
  const attemptT0 = Date.now();
  for (const ev of ["progress", "loadedmetadata", "loadeddata",
      "canplay", "playing"])
    video.addEventListener(ev, () => {
      if (attemptIsLive(opts)) lastMediaProgressAt = Date.now();
    });
  const bufferedEnd = () => {
    try {
      let end = 0;
      for (let i = 0; i < video.buffered.length; i++)
        end = Math.max(end, video.buffered.end(i));
      return end;
    } catch { return 0; }
  };
  // One failure transition per rendered attempt: video error, HLS
  // fatal and the stall watchdog can all fire for the same death;
  // without this guard failover skipped several servers at once.
  let failureHandled = false;
  const failOnce = (reason = "unknown") => {
    if (failureHandled) return true;
    failureHandled = true;
    return failNext(opts, ORCH?.failureReasonCategory
      ? ORCH.failureReasonCategory(
          typeof reason === "object" ? reason : { message: reason })
      : reason);
  };
  window.__mivoFailOnce = failOnce;
  // Wrong-work guard: his screenshot played 10:53 of an
  // unrelated show labelled as a 24-minute episode (v1.8.13),
  // and Attack on Titan S4E11 played a 2:00:42 compilation
  // movie for a 25-minute episode (v1.8.37). A stream far
  // shorter OR (for an episode) far longer than the catalogue
  // runtime is not this work -- fail over instead of playing a
  // stranger, and stamp the candidate so cache/next session
  // never replay it. A download/custom URL the user opened
  // directly (no candidate session) is theirs to judge and is
  // never second-guessed.
  let wrongWorkChecked = false;
  const wrongWorkCheck = () => {
    if (wrongWorkChecked) return;
    if (!opts.candidates || opts.candIdx == null) return;
    if (!Number.isFinite(video.duration) || video.duration <= 60) return;
    const identity = expectedRuntimeFor(item, opts.episode);
    // v1.8.66: the log line carries the numbers (side, expected,
    // actual, allowance), so the next report can show either a
    // rejection with its arithmetic or a pass, never silence.
    const detail = ORCH?.durationMismatchDetail
      ? ORCH.durationMismatchDetail(identity.expectedMin, video.duration, identity)
      : null;
    const bad = detail || (ORCH?.durationMismatch
      && ORCH.durationMismatch(identity.expectedMin,
        video.duration, identity));
    if (bad) {
      const cand = opts.candidates[opts.candIdx];
      // v1.8.81: the line said what was rejected but never what the
      // expectation was made of, so his log could not answer "is 10740s
      // this film's runtime, or is the expectation itself wrong". It now
      // names the source of the number (the episode's own runtime, or the
      // title's), the title it came from, and the allowance rule that
      // produced `allowed`.
      logEvent(`wrong-work side=${detail ? detail.side : "?"}`
        + ` expected=${detail ? detail.expectedSec : "?"}s`
        + ` actual=${Math.round(video.duration)}s`
        + ` allowed=${detail ? detail.allowedSec : "?"}s`
        + ` rule=${detail && detail.side === "short" ? "0.55x" : "long-side"}`
        + ` src=${identity.exactRuntime ? "episode" : "item"}`
        + ` expMin=${identity.expectedMin}`
        + ` item=${String(item?.id || "?").slice(0, 40)}`
        + ` title=${String(item?.title || item?.name || "?").slice(0, 60)}`
        + ` provider=${cand?.source || cand?.label || "?"}`);
      wrongWorkChecked = true;
      markCandidateFailed(opts.candidates[opts.candIdx], "wrong-work");
      failOnce("wrong-work");
    } else if (video.duration > 60) wrongWorkChecked = true;
  };
  // HLS duration often arrives after loadedmetadata (Infinity/NaN
  // first), so re-check on durationchange/playing too.
  for (const ev of ["loadedmetadata", "durationchange", "playing"])
    video.addEventListener(ev, wrongWorkCheck);
  const stallMs = (phase) => {
    const base = ORCH?.stallTimeoutMs ? ORCH.stallTimeoutMs({ phase,
        alternatives: (playCtx?.candidates?.length || 0) > 1
          || !!(playCtx && activeCandidateRuns.get(
              workKey(playCtx.item, playCtx.episode))
            && !activeCandidateRuns.get(
              workKey(playCtx.item, playCtx.episode)).done),
        downlinkMbps: navigator.connection?.downlink,
        prepared: opts.candidates?.[opts.candIdx]?.validationState
          === "prepared",
        // v1.8.53: a provider that already stalled once this session
        // does not get the full startup window again - except on its
        // last-resort turn (v1.8.62), which is a real attempt and gets
        // the normal budget so it can actually be tried.
        repeated: !!playCtx?.triedProviders?.has(providerKeyOf(
          opts.candidates?.[opts.candIdx] || {}))
          && !(playCtx?.lastResortOffer
            && playCtx.lastResortOffer.idx === opts.candIdx),
        resume: (opts.startAt || 0) > 10 })
    : (phase === "startup" ? 6000 : 10000);
    // v1.8.78: a measured budget for the first fragment wins over the
    // fixed window when it is longer - the fragment is a known size and
    // the line is a measured speed, so the wait is arithmetic. It never
    // shortens the existing window.
    // v1.8.80: for BOTH phases. His 1.8.78 log killed an attempt at
    // `ms=2517 firstFrame=1` because the provider had been tried earlier
    // in the session, so the repeated-provider window (2500ms) applied -
    // to a 1080p fragment on a line measured at 912kbps, after the
    // attempt had already produced a frame. A measured budget outranks the
    // repeated window; the repeated window only stands when nothing has
    // been measured at all.
    if (Number(opts.firstFragBudgetMs) > 0)
      return Math.max(base, Number(opts.firstFragBudgetMs));
    return base;
  };
  const armStall = (phase, resetBaseline = false) => {
    clearTimeout(stallTimer);
    // v1.8.35: waiting/stalled re-arms must NOT reset the
    // progress baseline -- resetting it on every event erased
    // exactly the buffered growth the extension checks for, so
    // slow-but-alive attempts died at the first deadline and
    // then emitted `playing` as stale events.
    if (resetBaseline || stallAt < 0 || (hasPlayed && !stallDeadline)) {
      stallAt = video.currentTime;
      stallBufferedAt = bufferedEnd();
    }
    // Absolute deadline (v1.8.3): waiting/stalled before the
    // first playing event keep the ORIGINAL startup deadline
    // instead of granting a fresh timeout each time -- that
    // re-arm loop is what left a dead server on Loading...
    stallDeadline = ORCH?.stallDeadlineMs
      ? ORCH.stallDeadlineMs({ now: Date.now(), timeoutMs: stallMs(phase),
          existingDeadline: stallDeadline, hasPlayed })
      : (hasPlayed || !stallDeadline
          ? Date.now() + stallMs(phase) : stallDeadline);
    stallTimer = setTimeout(() => {
      if (stallFired || video.ended || !document.body.contains(video)) return;
      // v1.8.88: before the first frame a paused element is not the user
      // pausing, it is a stream that never started. This guard returned on
      // `paused` at every phase, so a dead manifest left the element paused
      // at readyState 0 and the only failover timer bailed out on every
      // tick: player open, no picture, no fail state, forever. Once
      // something has played, paused means paused and the guard stands
      // aside as before.
      if (video.paused && (hasPlayed || phase !== "startup"
          || opts.paused)) return; // intentional paused start is not a stall
      // A seek in flight is not a dead server: short explicit
      // extension instead of failing over mid-scrub.
      if ((video.seeking || seekTarget != null)
          && seekExtensionMs < 15000) {
        // Bounded total: a seek that never lands cannot extend the
        // watchdog forever.
        seekExtensionMs += 2000;
        stallDeadline = Date.now() + 2000; armStall(phase, true); return;
      }
      if (video.currentTime > stallAt + 0.5) {
        // It is advancing: fresh playback-phase deadline.
        stallDeadline = 0; armStall("playback", true); return;
      }
      // Buffered range grew while the playhead sat at 0: the line
      // is slow, not dead (v1.8.24). Bounded extension, hard cap.
      const ext = ORCH?.stallProgressDeadline
        ? ORCH.stallProgressDeadline({ now: Date.now(),
            bufferedEnd: bufferedEnd(),
            lastBufferedEnd: stallBufferedAt,
            attemptStartedAt: attemptT0,
            readyState: video.readyState,
            lastProgressAt: lastMediaProgressAt,
            timeoutMs: 3000 }) : null;
      if (ext) { stallDeadline = ext; armStall(phase, true); return; }
      stallFired = true;
      if (opts.candidates?.[opts.candIdx] && attemptIsLive(opts))
        recordServer(opts.candidates[opts.candIdx], "stall");
      if (!failOnce({ stall: true,
          stage: opts.hlsStage || "startup" })) setState("error");
    }, Math.max(50, stallDeadline - Date.now()));
  };
  let hasPlayed = false, rebufferAt = 0;
  video.addEventListener("waiting", () => {
    if (!video.paused) {
      setState("loading"); armStall("playback");
      if (hasPlayed && !rebufferAt) {
        rebufferAt = Date.now();
        window.__mivoLastRebufferAt = rebufferAt;
        window.__mivoRebufferCount = (window.__mivoRebufferCount || 0) + 1;
        if (opts.timing) opts.timing.rebuffers++;
      }
    }
  });
  video.addEventListener("stalled", () => { if (!video.paused) armStall("playback"); });
  video.addEventListener("playing", () => {
    if (!attemptIsLive(opts)) return; // stale: owns nothing
    clearTimeout(stallTimer);
    stallDeadline = 0;
    seekExtensionMs = 0;
    firstFrameGateUntil = 0; // discovery may enrich behind playback
    hasPlayed = true;
    if (rebufferAt && opts.timing) {
      opts.timing.rebufferMs += Date.now() - rebufferAt;
      rebufferAt = 0;
    }
    // PULSE seek-to-frame: settled when playback resumes after a
    // stamped seek; logged with its mode (buffered vs fetch).
    if (window.__mivoSeekStamp && PULSE) {
      const ms = Math.round(performance.now()
        - window.__mivoSeekStamp.at);
      logEvent(`pulse-seek ms=${ms} mode=${window.__mivoSeekStamp.mode}`);
      try { pulseCache = PULSE.recordSeek(pulseState(), ms);
        pulseSave(); } catch { /* diagnostics only */ }
      window.__mivoSeekStamp = null;
    }
  });
  armStall("startup", true);
  let playRecorded = false;
  const playT0 = Date.now();
  // Proven stability feeds server health: 30s ticks of actual
  // playing (not paused/buffering) for the current candidate.
  const stableTimer = setInterval(() => {
    if (!document.body.contains(video) || video.paused || video.ended
        || video.readyState < 3 || !attemptIsLive(opts)) return;
    if (opts.candidates?.[opts.candIdx])
      recordServer(opts.candidates[opts.candIdx], "stable", null); // 30 was seconds, read as 30ms latency (v1.8.123)
  }, 30000);
  video.addEventListener("playing", () => {
    if (!document.body.contains(video)) return;
    if (!attemptIsLive(opts) && !recoverLateAttempt(opts)) {
      if (opts.candidates) logStaleEvent(opts, "playing");
      return; // never confirm/record a replaced attempt
    }
    setState("ready");
    // v1.8.73: this attempt is really playing, so its last-resort offer
    // is settled - a later offer for the provider is a new turn.
    markLastResortOfferSettled(opts.candidates?.[opts.candIdx]);
    // v1.8.74: the corner auditor starts only now - the first frame is
    // already on screen, so nothing it does can delay it.
    // Item 7: the burned-in subtitle check runs beside it, also only
    // after the first frame is up.
    if (!opts.hardsubAuditStop) {
      try {
        opts.hardsubAuditStop = startHardsubAudit(video,
          opts.candidates?.[opts.candIdx], {
            onHardsubbed: () => {
              if (!opts.hardsubNoticeShown) {
                opts.hardsubNoticeShown = true;
                toast(t("hardsubNotice"), "info");
              }
              // Burned subtitles are dirty by rule: switch to a
              // same-audio candidate that is not proven dirty.
              const cand = opts.candidates?.[opts.candIdx];
              const list = playCtx?.candidates || [];
              const idx = list.findIndex((c) =>
                c !== cand && c.url !== cand?.url && !c.failureCategory
                && audioKind(c) === audioKind(cand || {})
                && cleanlinessOfCand(c) !== "dirty");
              if (idx >= 0) {
                logEvent(`hardsub-audit switching-to-clean index=${idx}`);
                playCandidate(idx, {});
              }
            },
          });
      } catch { /* auditing never breaks playback */ }
    }
    if (!opts.brandAuditStop) {
      try {
        opts.brandAuditStop = startBrandAudit(video,
          opts.candidates?.[opts.candIdx], {
            onBranded: (cand) => {
              const list = playCtx?.candidates || [];
              const cleanIdx = list.findIndex((c) =>
                c !== cand && c.url !== cand.url
                && !brandSignalOf(c).branded
                && !c.failureCategory
                && audioKind(c) === audioKind(cand)
                && cleanlinessOfCand(c) !== "dirty");
              if (cleanIdx >= 0) {
                logEvent(`brand-audit switching-to-clean index=${cleanIdx}`);
                playCandidate(cleanIdx, {});
              }
            },
          });
      } catch { /* auditing never breaks playback */ }
    }
    {
      // v1.8.56: he should know which language he is getting instead
      // of discovering it by ear.
      const kind = audioKind(opts.candidates?.[opts.candIdx] || {});
      if (kind !== "original" && !opts.dubNoticeShown) {
        opts.dubNoticeShown = true;
        toast(t("playingDubNotice")(langName(kind)), "info");
      }
    }
    {
      // v1.8.41: remember WHICH source played this title, not only
      // its URL (a signed URL is dead within hours). The host comes
      // from the raw CDN URL, never from the local proxy address.
      const win = opts.candidates?.[opts.candIdx];
      rememberSource(item, opts.episode, url,
        win?.source || win?.label || "", win ? candidateRaw(win).url : "", win);
      // v1.8.53: this is the only place a win exists. A candidate the
      // probe had rejected can still play (last resort), so playing
      // clears that rejection for the source and counts as its win.
      if (win) {
        clearSourceRejection(win.source || win.label);
        recordExtensionWin(win.source || win.label);
      }
    }
    if (!playRecorded && opts.candidates?.[opts.candIdx]) {
      playRecorded = true;
      // Confirmed playback (v1.6.5): only a real `playing` event
      // confirms a source — extraction/URL return never does.
      // Recovery = confirmed after at least one failover.
      if (playCtx && opts.token && playCtx.token === opts.token) {
        const recovered = (playCtx.session?.failovers || 0) > 0;
        playCtx.session?.confirmPlaying(video.currentTime,
          opts.timing?.report?.().total ?? (Date.now() - playT0),
          opts.attemptId);
        if (!playCtx.confirmedRecorded) {
          playCtx.confirmedRecorded = true;
          recordPlaybackMetric("confirmed", { recovered,
            ttffMs: opts.timing?.report?.().total ?? (Date.now() - playT0) });
        }
      }
      logEvent(`diag-play result=first-frame ${diagWork(playCtx?.item, playCtx?.episode)}`
        + ` clickToFrameMs=${opts.timing?.report?.().total ?? (Date.now() - playT0)}`
        + ` height=${video.videoHeight || "?"}`);
      recordServer({ ...opts.candidates[opts.candIdx],
        quality: video.videoHeight ? video.videoHeight + "p" : opts.candidates[opts.candIdx].quality },
        "play-ok", Date.now() - playT0);
      if (ORCH?.sourceAttemptLine) logEvent(ORCH.sourceAttemptLine({
        attempt: playCtx?.session?.attempts || 0,
        candidates: playCtx?.candidates?.length || 0,
        idx: opts.candIdx ?? -1,
        maxAttempts: playCtx?.session?.policy?.maxAttempts || 20,
        provider: opts.candidates[opts.candIdx].source
          || opts.candidates[opts.candIdx].label || "unknown",
        url: opts.candidates[opts.candIdx].url,
        type: opts.candidates[opts.candIdx].hls ? "hls" : "direct",
        stage: "first-frame", result: "selected", reason: "playing",
        sessionId: playCtx?.session?.sessionId,
        attemptId: opts.attemptId, firstFrame: true,
        recovered: (playCtx?.session?.failovers || 0) > 0,
        ms: Date.now() - playT0, position: video.currentTime || 0 }));
    } });
  video.addEventListener("error", () => {
    if (!document.body.contains(video)) return;
    // Unsupported codec/container (code 4) and network/decode
    // errors all fail over; the sheet stays honest if none left.
    if (!failOnce({ errorCode: video.error?.code,
        message: video.error?.message })) setState("error");
  });
  let endedHandled = false;
  video.addEventListener("ended", () => {
    if (endedHandled || !document.body.contains(video)
        || !attemptIsLive(opts)) return;
    endedHandled = true;
    if (playCtx && opts.token && playCtx.token === opts.token)
      playCtx.session?.complete("ended");
    premiumEnded();
    onPlaybackEnded(item, opts);
  });
  video.addEventListener("timeupdate", () => {
    premiumTick();
    if (scrubbing || seekTarget != null) return;
    const p = video.duration ? (video.currentTime / video.duration) * 100 : 0;
    fill.style.width = p + "%"; kn.style.left = p + "%";
    timeEl.textContent = `${fmtTime(video.currentTime)} / ${fmtTime(video.duration)}`;
    try {
      if (video.buffered.length && video.duration)
        buf.style.width = (video.buffered.end(video.buffered.length - 1) / video.duration) * 100 + "%";
    } catch { /* ignore */ }
  });
  // Debounced seeking: rapid clicks / arrow keys / scrub drags
  // coalesce into ONE real seek, so the stream buffers once.
  let seekTimer = null, seekTarget = null, scrubbing = false;
  const paintSeek = (p) => {
    fill.style.width = p * 100 + "%"; kn.style.left = p * 100 + "%";
    tip.style.left = p * 100 + "%";
    tip.textContent = fmtTime(p * (video.duration || 0));
    timeEl.textContent = `${fmtTime(p * (video.duration || 0))} / ${fmtTime(video.duration)}`;
  };
  const scheduleSeek = (t, delay = 180) => {
    const ranges = [];
    try { for (let i = 0; i < video.seekable.length; i++)
      ranges.push({ start: video.seekable.start(i), end: video.seekable.end(i) }); }
    catch { /* no seekable info yet */ }
    seekTarget = ORCH?.clampSeekTarget
      ? ORCH.clampSeekTarget(t, video.duration, ranges)
      : Math.min(Math.max(0, t), Math.max(0, (video.duration || t + 1) - 0.5));
    if (Number.isFinite(video.duration) && video.duration > 0)
      paintSeek(seekTarget / video.duration);
    clearTimeout(seekTimer);
    seekTimer = setTimeout(() => {
      if (seekTarget != null && Math.abs(video.currentTime - seekTarget) > 0.4) {
        learnFromSeek(video.currentTime, seekTarget);
        const ranges = [];
        try { for (let i = 0; i < video.buffered.length; i++)
          ranges.push({ start: video.buffered.start(i),
            end: video.buffered.end(i) }); } catch { /* none */ }
        const plan = PULSE ? PULSE.seekPlan({ target: seekTarget,
          duration: video.duration, buffered: ranges }) : null;
        window.__mivoSeekStamp = { at: performance.now(),
          mode: plan?.mode || "fetch" };
        video.currentTime = plan ? plan.target : seekTarget;
      }
      seekTarget = null;
    }, delay);
  };
  const posOf = (e) => {
    const r = tl.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  };
  tl.addEventListener("pointerdown", (e) => {
    scrubbing = true; tl.classList.add("scrub");
    tl.setPointerCapture?.(e.pointerId);
    scheduleSeek(posOf(e) * (video.duration || 0), 400);
  });
  tl.addEventListener("pointermove", (e) => {
    const p = posOf(e);
    tip.style.left = p * 100 + "%";
    tip.textContent = fmtTime(p * (video.duration || 0));
    if (scrubbing) scheduleSeek(p * (video.duration || 0), 400);
  });
  const endScrub = (e) => {
    if (!scrubbing) return;
    scrubbing = false; tl.classList.remove("scrub");
    scheduleSeek(posOf(e) * (video.duration || 0), 0);
  };
  tl.addEventListener("pointerup", endScrub);
  tl.addEventListener("pointercancel", endScrub);
  const jump = (d) => scheduleSeek((seekTarget ?? video.currentTime) + d, 220);
  $("#p-back10").onclick = () => jump(-settings.seekStep);
  $("#p-fwd10").onclick = () => jump(settings.seekStep);
  const volBtn = $("#p-mute"), vol = $("#p-vol");
  const syncVol = () => { volBtn.innerHTML = ic(video.muted || video.volume === 0 ? "mute" : "vol"); };
  vol.value = Math.round(video.volume * 100); syncVol();
  const rememberVol = () => {
    if (settings.rememberVolume) {
      settings.defaultVolume = Math.round(video.volume * 100);
      saveSettings();
    }
  };
  volBtn.onclick = () => { video.muted = !video.muted; syncVol(); };
  vol.oninput = () => { video.volume = vol.value / 100; video.muted = false; syncVol(); rememberVol(); };
  $("#p-fs").onclick = () => {
    // The episode alone goes fullscreen (the #player element),
    // never the whole app window (v1.5.4).
    setPlayerFullscreen(!document.fullscreenElement);
  };
  const wake = () => {
    el.classList.remove("idle");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (!video.paused) el.classList.add("idle"); }, (settings.controlsHideSec || 3) * 1000);
  };
  el.addEventListener("mousemove", wake);
  wake();
  const isHls = !!opts.hls || /\.m3u8(\?|$)/i.test(url)
    || (() => { try { return /\.m3u8/i.test(decodeURIComponent(url)); } catch { return false; } })();
  const attachHls = () => {
    if (hls || !document.body.contains(video)) return;
    const knownBw = rememberedBandwidth({ log: true });
    // v1.8.68: the remembered value is a measurement, so it seeds at a
    // quarter of itself; with nothing measured, the old start-budget
    // default stands.
    // v1.8.83 (D8): a measured 1909kbps line seeded at 477kbps (divisor 4)
    // and opened at 176p. A weak-only pool is divided wider, because a
    // playlist transfer overstates the line.
    const seeded = ORCH?.startSeedBps
      ? ORCH.startSeedBps(knownBw,
          bwWeakOnly() ? { divisor: 2.5, minBps: 600000 } : {})
      : 0;
    const startSeed = seeded > 0
      ? seeded
      : (ORCH?.startBudgetEstimate ? ORCH.startBudgetEstimate(0) : 800000);
    // v1.8.72: the seed is logged where it is decided, so a play that
    // opens at the floor says whether it had a measurement or a default.
    logEvent(`bw-seed bps=${Math.round(startSeed / 1000)}kbps`
      + ` from=${seeded > 0 ? "measured" : "default"}`
      + ` measured=${Math.round(knownBw / 1000)}kbps`);
    let climbed = false; // one jump to the measured level, then auto
    // PULSE adaptive buffer: measured seed + this session's
    // rebuffers pick the cushion/climb, bounded in pulse.js.
    const bufPlan = PULSE ? PULSE.bufferPlan({ seedBps: startSeed,
      rebuffers: window.__mivoRebufferCount || 0 }) : null;
    if (bufPlan) logEvent(`pulse-buffer reason=${bufPlan.reason}`
      + ` max=${bufPlan.maxBufferLength}s up=${bufPlan.abrBandWidthUpFactor}`);
    hls = new window.Hls({
      // First frame fast: prefetch the first fragment while the
      // level playlist loads, start from a conservative bandwidth
      // estimate (a fat first segment on a slow line is what made
      // opening an episode feel stuck; ABR climbs within seconds),
      // and fail a dead manifest/fragment fast so the next server
      // takes over instead of a long spinner.
      // v1.8.66: prefetch only pays off when the seed can afford the
      // first fragment; on a slow line it fetches a fragment for the
      // level we are about to leave.
      startFragPrefetch: bufPlan ? bufPlan.startFragPrefetch : startSeed >= 1200000,
      // v1.5.8: auto start level from the bandwidth estimate
      // (capped to player size) instead of forcing the lowest
      // rendition and staying visibly soft while ABR climbs.
      startLevel: -1,
      // v1.8.95: weak line builds cushion instead of climbing
      // into rebuffer (551kbps rendition on 600kbps seed).
      maxBufferLength: bufPlan?.maxBufferLength
        ?? (startSeed < 1000000 ? 60 : 30),
      maxMaxBufferLength: bufPlan?.maxMaxBufferLength ?? 60,
      backBufferLength: bufPlan?.backBufferLength ?? 30,
      maxBufferSize: (bufPlan?.maxBufferSizeMB ?? 60) * 1000 * 1000,
      maxBufferHole: 0.5, lowLatencyMode: false,
      // v1.8.88: the size cap is an Auto rule. With a pin the user has
      // already chosen the rendition, and a small window must not quietly
      // pull a pinned 1080 down to the lowest rung.
      capLevelToPlayerSize: isAutoQuality(),
      abrBandWidthFactor: 0.8,
      abrBandWidthUpFactor: bufPlan?.abrBandWidthUpFactor ?? (startSeed < 1000000 ? 0.55 : 0.7),
      maxStarvationDelay: 4,
      // v1.8.47: seed the estimate from the bandwidth the last play
      // measured, sized so the FIRST fragment lands inside ~2s. A
      // fixed 800 kbps seed guessed both ways: too high on a slow line
      // (a 5MB first fragment) and too low on a fast one (visible
      // softness for nothing).
      abrEwmaDefaultEstimate: startSeed,
      manifestLoadingTimeOut: 3500, levelLoadingTimeOut: 3500,
      // v1.8.45: the fragment timeout is derived from the level's own
      // bitrate against the measured bandwidth (ORCH.hlsFragmentTimeoutMs)
      // instead of a flat 4.5s, which was shorter than a single
      // fragment on a slow line: every HLS attempt died at ~9-10s with
      // no frame, and a seek loads a fresh fragment so it hit the same
      // wall. 20s until the manifest names a level and ABR measures.
      fragLoadingTimeOut: ORCH?.hlsFragmentTimeoutMs
        ? ORCH.hlsFragmentTimeoutMs({}) : 20000,
      fragLoadingMaxRetry: 2,
      manifestLoadingMaxRetry: 0,
      levelLoadingMaxRetry: 0, fragLoadingRetryDelay: 500,
    });
    // Re-derive the fragment timeout whenever ABR has a real level and
    // a bandwidth estimate: hls.js reads the config per fragment, so a
    // seek after a level switch uses the new value too.
    const retuneHlsTimeouts = () => {
      if (!hls || !ORCH?.hlsFragmentTimeoutMs) return;
      try {
        const lvl = (hls.levels || [])[hls.currentLevel >= 0
          ? hls.currentLevel : hls.loadLevel] || {};
        const det = lvl.details || {};
        // v1.8.78: from our own measurement. hls.js's estimate starts at
        // the seed we passed in, so deriving the timeout from it made the
        // timeout a function of the guess it was meant to correct.
        const next = ORCH.hlsFragmentTimeoutMs({
          bitrate: Number(lvl.bitrate) || Number(det.bitrate) || 0,
          fragSeconds: Number(det.averagetargetduration)
            || Number(det.targetduration) || 6,
          bandwidthBps: rememberedBandwidth()
            || Number(hls.bandwidthEstimate) || 0 });
        if (next !== hls.config.fragLoadingTimeOut)
          hls.config.fragLoadingTimeOut = next;
      } catch { /* tuning is best-effort, never a playback failure */ }
    };
    // v1.8.78: the first real transfer is the level playlist, and it
    // happens on every attempt before any fragment. His 1.8.77 session
    // never completed a fragment (the startup window killed each attempt
    // first), so a store fed only by completed fragments stayed empty for
    // the whole session. A playlist is a small transfer, so it is stored
    // as a weak sample: enough to lift the next attempt off the default,
    // never enough to outrank a real fragment.
    hls.on(window.Hls.Events.FRAG_LOADING, () => {
      // v1.8.80: the instant the fragment request goes out. With
      // levelLoaded this splits manifest -> segment into "waiting for the
      // level" and "waiting to ask for the segment".
      opts.timing?.mark("segmentRequested");
    });
    hls.on(window.Hls.Events.LEVEL_LOADED, (_e, data) => {
      opts.timing?.mark("levelLoaded");
      try {
        const st = data?.stats || {};
        const bytes = Number(st.total) || Number(st.loaded) || 0;
        const ms = Number(st.loading?.end) - Number(st.loading?.start);
        if (bytes >= 2048 && Number.isFinite(ms) && ms > 0) {
          const kbps = Math.round((bytes * 8) / ms);
          logEvent(`bw-measure src=level bytes=${bytes} ms=${Math.round(ms)}`
            + ` kbps=${kbps}`);
          if (kbps > 100 && kbps < 200000)
            rememberBandwidth(kbps * 1000, "playlist", { weak: true });
        }
      } catch { /* measuring is best-effort */ }
    });
    hls.on(window.Hls.Events.LEVEL_UPDATED, retuneHlsTimeouts);
    hls.on(window.Hls.Events.FRAG_CHANGED, retuneHlsTimeouts);
    opts.hlsStage = "manifest";
    hls.loadSource(url);
    hls.attachMedia(video);
    // Subtitle selection is Mivo's, never the manifest's: a
    // DEFAULT=YES rendition auto-showing behind the panel both
    // ignored the user's off/language choice and stacked under an
    // external track loaded later (duplicate lines). Deselecting
    // here (after loadSource, whose manifest-loading reset already
    // ran) turns the engine's default-track selection off; the
    // panel/auto-load then picks exactly one track.
    try { hls.subtitleTrack = -1; } catch { /* best-effort */ }
    hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
      if (!document.body.contains(video) || !attemptIsLive(opts)) return;
      opts.hlsStage = "segment";
      opts.timing?.mark("manifestParsed");
      const levels = hls.levels || [];
      opts.hlsLevels = levels;
      // v1.8.78: the startup window is derived from the fragment this
      // attempt will actually fetch (its bitrate and target duration)
      // against the measured line, so a big first segment is not thrown
      // away a second before it would have arrived.
      {
        const first = levels[Math.max(0, Math.min(levels.length - 1,
          hls.startLevel >= 0 ? hls.startLevel : 0))] || {};
        const det = first.details || {};
        const fragSec = Number(det.averagetargetduration)
          || Number(det.targetduration) || 6;
        const measured = rememberedBandwidth() || startSeed;
        const budget = ORCH?.startupBudgetMs
          ? ORCH.startupBudgetMs({
              bitrate: Number(first.bitrate) || Number(det.bitrate) || 0,
              fragSeconds: fragSec, bandwidthBps: measured })
          : 0;
        if (budget > 0) opts.firstFragBudgetMs = budget;
        logEvent(`hls-budget ms=${budget}`
          + ` levelBr=${Math.round((Number(first.bitrate) || 0) / 1000)}kbps`
          + ` fragDur=${fragSec}s`
          + ` measured=${Math.round(measured / 1000)}kbps`);
      }
      // Actual rendition heights from the manifest replace the
      // provider's claimed quality for this candidate.
      const verified = Math.max(0, ...levels.map((l) => l.height || 0));
      const cand = opts.candidates?.[opts.candIdx];
      if (verified && cand) {
        cand.verifiedQuality = verified;
        cand.qualityNum = verified;
        const badge = $("#p-qbadge");
        if (badge) badge.textContent = verified + "p";
      }
      // The picker is always visible (v1.8.7): renditions inside
      // this HLS stream are real choices even when discovery knows
      // only one candidate quality. paintQuality merges both.
      // v1.8.79: his 1.8.77 log had levels=4 and level=-1 with no
      // hls-start-capped line, so this branch took the pinned path and
      // parseInt(settings.quality) was NaN - nothing was chosen. The
      // reading of the setting is now the same one the label uses, and
      // the decision is logged either way so the next log cannot leave
      // this ambiguous.
      const autoQ = isAutoQuality();
      logEvent(`hls-level raw=${JSON.stringify(settings.quality)}`
        + ` auto=${autoQ ? 1 : 0} levels=${levels.length}`);
      if (!autoQ) {
        const want = parseInt(settings.quality, 10);
        // v1.8.85: the pin is a ceiling, not the start level. His
        // 2026-12-18 log pinned 1080p on a 346kbps-measured line:
        // first fragment 1778KB, ttff 37543ms, rebuffer 22771ms.
        // Start on the rendition the seed pays for (same rule as
        // Auto) and cap ABR at the pinned level, so the first frame
        // is fast and the picture still climbs to the pin when the
        // line can carry it. v1.8.80 still holds: before anything
        // is buffered this is startLevel, never a mid-flight switch.
        const plan = ORCH?.pinnedStartLevel
          ? ORCH.pinnedStartLevel(levels, want, startSeed)
          : { pinned: -1, start: -1 };
        const best = plan.pinned;
        const started = Number(opts.timing?.firstFragBytes) > 0
          || (hls.currentLevel >= 0 && hls.media
            && Number(hls.media.readyState) > 0);
        if (best >= 0) {
          if (started) hls.currentLevel = best;
          else {
            // v1.8.88: with no measurement the seed is a guess and the pin
            // is his instruction, so the pin is where the first frame
            // starts. A measured line still starts where it pays and climbs
            // to the pin - that is what kept his 346kbps line from opening
            // a 1080p fragment.
            hls.startLevel = knownBw > 0 ? plan.start : best;
            try { hls.autoLevelCapping = best; } catch { /* older engine */ }
          }
        }
        logEvent(`hls-pinned want=${want} level=${best}`
          + ` start=${plan.start}`
          + ` seed=${Math.round(startSeed / 1000)}kbps`
          + ` mode=${started ? "switch" : "start"}`
          + ` levels=${levels.length}`);
      } else {
        // v1.8.66: auto used to hand the level choice to hls.js alone
        // (startLevel:-1). On his line that opened Chainsaw Man at
        // 1080p with a 519kbps measurement - "بيتاخر". Start on the
        // rendition the seed actually pays for, and only fall back to
        // the lowest when the seed supports none of them.
        const pick = ORCH?.startLevelPick
          ? ORCH.startLevelPick(levels, startSeed)
          : (levels.length ? 0 : -1);
        if (pick >= 0) {
          hls.startLevel = pick;
          hls.nextLevel = pick;
          hls.currentLevel = pick;
          const lvl = levels[pick] || {};
          logEvent(`hls-start-capped level=${pick}`
            + ` br=${Math.round((Number(lvl.bitrate) || 0) / 1000)}kbps`
            + ` height=${lvl.height || 0}p`
            + ` seed=${Math.round(startSeed / 1000)}kbps`
            + ` levels=${levels.length}`);
        } else hls.currentLevel = -1;
      }
      paintQuality();
      hls.on(window.Hls.Events.LEVEL_SWITCHED, (_e, d) => {
        const badge = $("#p-qbadge"), lvl = levels[d.level];
        if (badge && lvl?.height) badge.textContent = lvl.height + "p";
        // The one climb jump is done; ABR owns the level again.
        if (climbed) { climbed = false; try { hls.nextLevel = -1; } catch { /* gone */ } }
        paintQuality();
      });
      if (!opts.paused) video.play().catch(() => {});
    });
    const hlsRecovery = { network: 0, media: 0 };
    hls.on(window.Hls.Events.ERROR, (_e, data) => {
      if (!data?.fatal || !document.body.contains(video)) return;
      const decision = ORCH?.decideHlsRecovery
        ? ORCH.decideHlsRecovery(data, hlsRecovery)
        : { action: "failover" };
      if (decision.action === "startLoad") {
        hlsRecovery.network++;
        setState("loading");
        after(decision.delayMs || 800, () => {
          if (!document.body.contains(video)) return;
          try { hls?.startLoad(); } catch { /* gone */ }
        });
        return;
      }
      if (decision.action === "recoverMedia") {
        hlsRecovery.media++;
        setState("loading");
        after(decision.delayMs || 300, () => {
          if (!document.body.contains(video)) return;
          try { hls?.recoverMediaError(); } catch { /* gone */ }
        });
        return;
      }
      if (!failOnce({ message: `${data.type || ""} ${data.details || ""}`,
          httpStatus: data.response?.code,
          stage: ORCH?.hlsFailureStage
            ? ORCH.hlsFailureStage(data.details) : opts.hlsStage }))
        setState("error");
    });
    // Multi-audio HLS: the dub is an audio rendition of THIS
    // stream — surface it in the panel, no server switch needed.
    hls.on(window.Hls.Events.AUDIO_TRACKS_UPDATED, () => {
      // Preferred dub as an in-stream rendition: select it here
      // instead of switching servers for the same audio.
      const want = settings.dubLang;
      if (want && want !== "original" && hls.audioTracks?.length > 1) {
        const L = LANGS.find((l) => l[0] === want);
        const idx = ORCH?.audioTrackIndexForLang
          ? ORCH.audioTrackIndexForLang(hls.audioTracks, want,
              L ? [L[1], L[2]] : []) : -1;
        if (idx >= 0 && hls.audioTrack !== idx) hls.audioTrack = idx;
      }
      if (!$("#p-aspanel")?.hidden) paintAudio();
    });
    hls.on(window.Hls.Events.FRAG_LOADED, (_e, d) => {
      // v1.8.47: the numbers that decide whether 3 seconds is reachable
      // on his line at all - what the line measured, how big the first
      // fragment was and how long it covered. Once, for the first one.
      if (opts.timing && !opts.timing.firstFragBytes) {
        opts.timing.firstFragBytes = d?.payload?.byteLength
          || d?.frag?.stats?.total || 0;
        opts.timing.firstFragDur = Number(d?.frag?.duration) || 0;
        opts.timing.bwEstimate = Math.round(hls?.bandwidthEstimate || 0);
        // v1.8.66: the numbers that say WHICH of the three it was -
        // the level choice, the segment size, or the fetch. His log
        // showed a 10308KB first segment for 12.3s (about 6.7Mbps) on a
        // link whose hls.js estimate was 519kbps, and the estimate is
        // read AFTER the fragment, so it cannot explain the choice.
        // Logging the seed, the level actually chosen and its bitrate,
        // the fragment's own load time and the implied throughput
        // separates the three on his next play instead of guessing.
        {
          const lvl = hls?.levels?.[hls.currentLevel] || null;
          const ms = Number(d?.frag?.stats?.loading?.end)
            - Number(d?.frag?.stats?.loading?.start);
          const bytes = opts.timing.firstFragBytes;
          const impliedKbps = ms > 0 ? Math.round((bytes * 8) / ms) : 0;
          // v1.8.80: `configured` is what hls.js was actually built with,
          // read back from the engine, so this line cannot disagree with
          // the seed that was applied. `marks` splits the wait between the
          // manifest, the level playlist and the fragment request.
          const cfgSeed = Number(hls?.config?.abrEwmaDefaultEstimate) || 0;
          // v1.8.83 (audit D10): `level=-1 levelBr=0kbps` in all 13 lines
          // of a session, including right after hls-pinned level=3, made
          // three rounds of level fixes unjudgeable. -1 is hls.js saying
          // "auto has not picked yet"; the level actually in use is
          // nextLevel/loadLevel/firstLevel. Print both, and say whether ABR
          // owns the level at all.
          const curLevel = Number(hls?.currentLevel);
          const pickLevel = (x) => Number(x) >= 0 && Number(x) < (hls?.levels || []).length
            ? Number(x) : -1;
          const activeLevel = curLevel >= 0 ? curLevel
            : [hls?.nextLevel, hls?.loadLevel, hls?.firstLevel]
              .map(pickLevel).find((x) => x >= 0) ?? -1;
          const activeLvl = (hls?.levels || [])[activeLevel] || null;
          const gap = (a, b) => {
            const t1 = opts.timing?.get?.(a), t2 = opts.timing?.get?.(b);
            return t1 != null && t2 != null ? Math.round(t2 - t1) : -1;
          };
          logEvent(`hls-start seed=${Math.round(startSeed / 1000)}kbps`
            + ` configured=${Math.round(cfgSeed / 1000)}kbps`
            + ` manifestToLevel=${gap("manifestParsed", "levelLoaded")}ms`
            + ` levelToRequest=${gap("levelLoaded", "segmentRequested")}ms`
            + ` estimate=${Math.round((hls?.bandwidthEstimate || 0) / 1000)}kbps`
            + ` level=${curLevel}`
            + ` active=${activeLevel}`
            + ` auto=${hls?.autoLevelEnabled ? 1 : 0}`
            + ` levelBr=${Math.round((Number(activeLvl?.bitrate || lvl?.bitrate) || 0) / 1000)}kbps`
            + ` levels=${(hls?.levels || []).length}`
            + ` fragKB=${Math.round(bytes / 1024)}`
            + ` fragDur=${opts.timing.firstFragDur}s`
            + ` loadMs=${Number.isFinite(ms) ? Math.round(ms) : "?"}`
            + ` impliedKbps=${impliedKbps}`);
        }
        // v1.8.68: persist what the fragment itself measured, not
        // hls.js's EWMA - that estimate starts at the value we seeded and
        // moves slowly, so persisting it fed our own seed back in and
        // pinned the next play to the floor (seed 250kbps on a line whose
        // fragment measured 10998kbps).
        // v1.8.72: only a real fragment is a measurement. The estimate
        // fallback that used to sit here stored hls.js's estimate, which
        // starts at our own seed - that is how every play came back to
        // the 400kbps floor. Nothing measured means nothing written.
        retuneHlsTimeouts(); // v1.8.78: the measurement just changed
        if (Number.isFinite(ms) && ms > 0 && bytes >= BW_MIN_SAMPLE_BYTES) {
          const measured = Math.round((bytes * 8) / ms) * 1000;
          if (measured > 100000 && measured < 200000000)
            rememberBandwidth(measured, "measured");
          else logEvent(`bw-skip reason=out-of-range bps=${measured}`
            + ` fragKB=${Math.round(bytes / 1024)}`
            + ` loadMs=${Math.round(ms)}`);
        } else logEvent(`bw-skip reason=no-sample`
          + ` fragKB=${Math.round(bytes / 1024)}`
          + ` loadMs=${Number.isFinite(ms) ? Math.round(ms) : "?"}`);
        // One jump to what the line actually supports, instead of
        // hls.js stepping through every rendition in between.
        if (isAutoQuality() && !climbed) {
          const target = ORCH?.climbLevel
            ? ORCH.climbLevel(opts.hlsLevels || hls.levels || [],
                opts.timing.bwEstimate) : -1;
          if (target > 0 && target !== hls.currentLevel) {
            climbed = true;
            hls.nextLevel = target;
          }
        }
      }
      opts.hlsStage = "playing";
      opts.timing?.mark("firstSegment");
    });
  };
  if (isHls && window.Hls?.isSupported()) attachHls();
  else if (isHls) {
    // Cold engine: shell is already up; attach the moment the
    // local script lands, fail over honestly if it never does.
    ensureHls().then((ok) => {
      if (!document.body.contains(video)) return;
      if (ok && window.Hls?.isSupported()) attachHls();
      else if (!failOnce("hls-engine-unavailable")) setState("error");
    }).catch(() => { if (!failOnce("hls-engine-load-failed")) setState("error"); });
  } else {
    video.src = url;
    if (!opts.paused) video.play().catch(() => {});
  }
  const srcBtn = $("#p-sources"); if (srcBtn) srcBtn.onclick = openCandidateSheet;
  const nextBtn = $("#p-next");
  if (nextBtn) nextBtn.onclick = () => { switchTo(opts.candIdx + 1); };
  // "Picture is not clean": remember this provider+host as dirty
  // (logo / burned subtitles, judged on the real frame by the
  // viewer) and switch at once to the best remaining candidate
  // that is not dirty. Ranking demotes the remembered source on
  // every title from now on; dirty only plays if nothing else does.
  const dirtyBtn = $("#p-dirty");
  if (dirtyBtn) dirtyBtn.onclick = () => {
    const cur = playCtx?.candidates?.[playCtx?.idx ?? opts.candIdx]
      || opts.candidates?.[opts.candIdx];
    rememberCleanliness(cur, "dirty");
    const list = playCtx?.candidates || opts.candidates || [];
    const ranked = rankCandidates(list.filter((c) => c !== cur),
      "", { item: playCtx?.item, episode: playCtx?.episode });
    const target = ranked.find((c) =>
      window.MivoRanking?.cleanlinessOf(c) !== "dirty");
    const idx = target ? list.indexOf(target) : -1;
    if (idx < 0) { toast(t("noCleanerServer"), "eye"); return; }
    // No switching toast (stack calm rule): the freeze frame and
    // the cleaner picture are the feedback.
    switchTo(idx);
  };
  const asPanel = $("#p-aspanel");
  const moreMenu = $("#p-moremenu");
  $("#p-more").onclick = () => { moreMenu.hidden = !moreMenu.hidden;
    qMenu.hidden = true; $("#p-smenu").hidden = true; asPanel.hidden = true; wake(); };
  const toggleQualityMenu = () => {
    paintQuality();
    qMenu.hidden = !qMenu.hidden;
    asPanel.hidden = true; $("#p-smenu").hidden = true;
    moreMenu.hidden = true; wake();
  };
  if (qualityBtn) qualityBtn.onclick = toggleQualityMenu;
  const qualityBarBtn = $("#p-qualitybar");
  if (qualityBarBtn) qualityBarBtn.onclick = toggleQualityMenu;
  // ---- seamless switching: preload the next candidate in a hidden
  // video element so switching (next server / dub / quality) starts
  // buffered at the same timestamp, crossfading over the freeze
  // frame with subtitles and volume carried over.
  function destroyPreload() {
    if (preloadHls) { preloadHls.destroy(); preloadHls = null; }
    if (preloadVideo) { preloadVideo.pause(); preloadVideo.removeAttribute("src"); preloadVideo.remove(); preloadVideo = null; }
    preloadIdx = -1;
  }
  function preloadCandidate(idx) {
    const c = playCtx?.candidates?.[idx];
    if (!c || c.kind !== "direct") return null;
    if (preloadIdx === idx && preloadVideo) return preloadVideo;
    destroyPreload();
    const pv = document.createElement("video");
    pv.className = "preloadvid";
    pv.muted = true; pv.playsInline = true; pv.preload = "metadata";
    pv.setAttribute("aria-hidden", "true");
    el.appendChild(pv);
    preloadVideo = pv; preloadIdx = idx;
    const seekNear = () => { try { pv.currentTime = Math.max(0, video.currentTime + 2); } catch { /* ignore */ } };
    pv.addEventListener("loadedmetadata", seekNear, { once: true });
    const cHls = !!c.hls || /\.m3u8(\?|$)/i.test(c.url)
      || (() => { try { return /\.m3u8/i.test(decodeURIComponent(c.url)); } catch { return false; } })();
    if (cHls && window.Hls?.isSupported()) {
      pv.preload = "auto";
      preloadHls = new window.Hls({ maxBufferLength: 30, backBufferLength: 30 });
      preloadHls.loadSource(c.url);
      preloadHls.attachMedia(pv);
    } else pv.src = c.url;
    return pv;
  }
  // Preload the likely next server right away; keep it near the
  // playhead so a switch never re-buffers from zero.
  const nextDirectIdx = () => (playCtx?.candidates || [])
    .findIndex((c, i) => i > (playCtx?.idx ?? opts.candIdx ?? 0) && c.kind === "direct");
  // Defer next-server preload until this stream has a real
  // buffer cushion (v1.8.3): playing+2s still competed with
  // segment 2-3 on a slow line and rebuffered the winner.
  let preloadWanted = false;
  video.addEventListener("playing", () => { preloadWanted = true; },
    { once: true });
  video.addEventListener("timeupdate", () => {
    if (!preloadWanted || !document.body.contains(video)) return;
    let ahead = 0;
    try {
      for (let i = 0; i < video.buffered.length; i++)
        if (video.buffered.start(i) <= video.currentTime + 0.5)
          ahead = Math.max(ahead,
            video.buffered.end(i) - video.currentTime);
    } catch { /* no buffered info yet */ }
    // v1.8.48: a direct MP4 is now first more often, and its failure
    // mode is a stall rather than an error. Warming the next candidate
    // is what makes that switch instant, so while an MP4 plays and the
    // next candidate is HLS the warm starts at 3s of buffer instead of
    // 12 - an HLS warm is a manifest plus one segment, cheap enough not
    // to compete with the stream that is playing.
    const cur = playCtx?.candidates?.[playCtx?.idx];
    const nIdx = nextDirectIdx();
    const nextC = nIdx >= 0 ? playCtx.candidates[nIdx] : null;
    const mp4Playing = /\.mp4/i.test(cur?.rawUrl || cur?.url || "");
    const nextHls = !!nextC && (nextC.hls
      || /\.m3u8/i.test(nextC.rawUrl || nextC.url || ""));
    const cushion = mp4Playing && nextHls ? 3 : 12;
    if (ahead >= cushion && nIdx >= 0) {
      preloadWanted = false;
      preloadCandidate(nIdx);
    }
  });
  video.addEventListener("timeupdate", () => {
    if (preloadVideo?.readyState >= 1
        && Math.abs(preloadVideo.currentTime - (video.currentTime + 3)) > 10) {
      try { preloadVideo.currentTime = video.currentTime + 3; } catch { /* ignore */ }
    }
  });
  let switchGen = 0, switchTimer = null;
  function switchTo(idx, extra = {}) {
    const c = playCtx?.candidates?.[idx];
    if (!c) return;
    const gen = ++switchGen; // a newer switch supersedes this one
    clearTimeout(switchTimer);
    if (c.kind !== "direct") { playCandidate(idx, extra); return; }
    const pv = preloadCandidate(idx);
    let done = false;
    const go = () => {
      if (done || gen !== switchGen
          || !document.body.contains(video)) return;
      done = true;
      playCandidate(idx, { ...extra, manual: true,
        startAt: seekTarget ?? video.currentTime, paused: video.paused,
        volume: video.volume, muted: video.muted,
        rate: video.playbackRate || 1 });
    };
    // Current stream keeps playing while the next buffers; switch
    // the moment it can play (2.5s cap), never a spinner.
    if (!pv || pv.readyState >= 3) go();
    else { pv.addEventListener("canplay", go, { once: true });
      switchTimer = setTimeout(go, 2500); }
  }
  // ---- premium: exact resume, skip intro/recap, autoplay next,
  // speed, PiP, scene bookmarks, subtitle styling ----
  const ep = opts.episode || parseEpLabel(item.episode_label);
  savePos = () => {
    if (video.currentTime > 0)
      saveProgress(item, ep, video.currentTime, video.duration || 0);
  };
  let lastPlayPos = video.currentTime || 0;
  const posTimer = setInterval(() => {
    if (video.paused) { lastPlayPos = video.currentTime || 0; return; }
    const delta = (video.currentTime || 0) - lastPlayPos;
    lastPlayPos = video.currentTime || 0;
    // Only real playhead advance counts toward the 5-minute
    // auto-watched mark; a seek jump is not watching.
    if (ep && delta > 0 && delta <= 12 && !video.seeking)
      noteEpPlayed(item, ep, delta);
    savePos();
    drainPrefetchQueue(); // next episode only behind a real cushion
  }, 5000);
  const onUnload = () => savePos();
  window.addEventListener("beforeunload", onUnload);

  // Skip Intro / Recap / Ending — exact segments only. Anime uses
  // AniSkip start/end seconds for this episode; recap can also come
  // from subtitle cues ("previously on…" / Arabic equivalents); a
  // segment learned from his own seek is the last resort. There is
  // deliberately NO default intro window: a normal opening scene is
  // not an intro, so with no real segment there is no button.
  const skipBtn = $("#p-skip");
  let recapSeg = null, skipTarget = 0, suppressLearn = false;
  let skipSegs = [], skipSegsAsked = false;
  const skipLabel = (type) => type === "recap" ? t("skipRecap")
    : type === "ed" || type === "mixed-ed" ? t("skipEnding") : t("skipIntro");
  function paintSkip() {
    if (!skipBtn) return;
    const now = video.currentTime;
    if (settings.skipIntro === false || !ep || video.ended) {
      skipBtn.hidden = true; return;
    }
    const seg = skipSegs.find((x) => now >= x.start && now < x.end - 1)
      || (recapSeg && now >= recapSeg.start && now < recapSeg.end - 1
        ? { type: "recap", ...recapSeg } : null)
      || (() => { const l = learnedIntro(item);
          return l && now >= l.start && now < l.end - 1
            ? { type: "op", ...l } : null; })();
    if (!seg) { skipBtn.hidden = true; return; }
    skipTarget = seg.end;
    skipBtn.textContent = skipLabel(seg.type);
    skipBtn.hidden = false;
  }
  // AniSkip needs the real episode length to pick the right
  // submission, so fetch once duration is known (usually at
  // loadedmetadata, before the OP even starts). If the segments
  // land mid-intro, the next timeupdate paints the button.
  const ensureSkipSegs = () => {
    if (skipSegsAsked || settings.skipIntro === false || !ep
        || !(video.duration > 60)) return;
    skipSegsAsked = true;
    fetchSkipSegments(item, ep, video.duration)
      .then((segs) => { skipSegs = segs; paintSkip(); })
      .catch(() => { /* no segments: no button */ });
  };
  video.addEventListener("loadedmetadata", ensureSkipSegs);
  video.addEventListener("durationchange", ensureSkipSegs);
  ensureSkipSegs();
  skipBtn.onclick = () => {
    suppressLearn = true; // the skip jump itself must not "learn" a segment
    scheduleSeek(skipTarget, 0);
    skipBtn.hidden = true;
    wake();
  };
  learnFromSeek = (from, to) => {
    if (suppressLearn) { suppressLearn = false; return; }
    // A deliberate >30s forward seek inside the first 6 minutes
    // teaches the segment he jumped over (start AND end), used only
    // when AniSkip has nothing for this title.
    if (ep && settings.skipIntro !== false && !skipSegs.length
        && from < 360 && to - from > 30 && to <= 420)
      learnIntro(item, from, to);
  };
  detectRecap = (cues) => {
    if (!cues?.length || recapSeg) return;
    const re = /previously on|recap|last time on|في الحلقة السابقة|الحلقة السابقة|ملخص الحلقة|سابقًا|سابقا/i;
    const hits = [...cues]
      .map((c) => ({ start: c._origStart ?? c.startTime, end: c._origEnd ?? c.endTime, text: c.text || "" }))
      .filter((c) => c.start < 300 && re.test(c.text))
      .sort((a, b) => a.start - b.start);
    if (!hits.length) return;
    let end = hits[0].end;
    for (const h of hits.slice(1)) {
      if (h.start - end > 20) break;
      end = Math.max(end, h.end);
    }
    if (end - hits[0].start >= 3) recapSeg = { start: hits[0].start, end };
    paintSkip();
  };

  // Seamless autoplay next episode: countdown overlay in the last
  // 30s (or on ended), Play now / Cancel, setting-respecting.
  const nextUpEl = $("#p-nextup");
  let nextInfo = null, prevInfo = null, nextCancelled = false, nextShown = false;
  let nextTimer = null, nextDeadline = 0, advancing = false;
  // Prev/next episode buttons in the bottom bar (Netflix-style,
  // beside Play): neighbours resolve async and enable when they
  // exist; nextInfo also feeds the autoplay countdown below.
  wireEpisodeNav(item, ep, (info) => goAdjacent(info), (dir, info) => {
    if (dir > 0) nextInfo = info; else prevInfo = info;
  });
  const epUnreleased = (info) => {
    const at = info?.episode?.released ? Date.parse(info.episode.released) : NaN;
    return isFinite(at) && at > Date.now() + 86400000
      && dlFor(info.item.id, info.episode.season, info.episode.episode)?.status !== "completed";
  };
  // Manual prev/next: keep this episode's resume point (it is not
  // finished), cancel any countdown, keep the current presentation.
  function goAdjacent(info) {
    if (advancing || !info) return;
    if (epUnreleased(info)) { playAdjacentEpisode(info); return; } // honest toast, stay put
    advancing = true;
    clearInterval(nextTimer); nextTimer = null;
    nextUpEl.hidden = true;
    savePos();
    playAdjacentEpisode(info);
  }
  function goNext() {
    if (advancing || !nextInfo) return;
    if (epUnreleased(nextInfo)) { playAdjacentEpisode(nextInfo); return; }
    advancing = true;
    clearInterval(nextTimer); nextTimer = null;
    saveProgress(item, ep, 0, 0); // finished: drop resume entry
    playAdjacentEpisode(nextInfo);
  }
  function showNextUp() {
    // v1.8.51: nextUpEl is captured when the player is built; a tick
    // that lands after the shell was replaced wrote innerHTML on null
    // and surfaced as "Cannot set properties of null (setting
    // 'innerHTML')" twice in his log.
    if (!nextUpEl || !nextInfo || nextShown || nextCancelled || advancing) return;
    nextShown = true;
    const nx = nextInfo.episode;
    const thumb = nx.thumbnail_url || nextInfo.item.backdrop_url || nextInfo.item.poster_url;
    nextUpEl.innerHTML = `${thumb ? `<img src="${esc(thumb)}" alt="">` : ""}
      <div class="nu-tx"><small>${t("nextEpisode")}</small>
      <b>S${nx.season} E${nx.episode}${nx.name ? " · " + esc(nx.name) : ""}</b>
      <span id="p-next-count">${t("nextEpIn")(5)}</span></div>
      <div class="nu-acts"><button class="btn p sm" id="p-next-play">${t("playNow")}</button>
      <button class="btn s sm" id="p-next-cancel">${t("cancel")}</button></div>`;
    nextUpEl.hidden = false;
    $("#p-next-play").onclick = goNext;
    $("#p-next-cancel").onclick = () => {
      nextCancelled = true; nextShown = false;
      nextUpEl.hidden = true;
      clearInterval(nextTimer); nextTimer = null;
      wake();
    };
    prefetchCandidates(nextInfo.item, nextInfo.episode); // hunt while counting
    nextDeadline = Date.now() + 5000;
    clearInterval(nextTimer);
    nextTimer = setInterval(() => {
      if (video.paused && !video.ended) { nextDeadline += 200; return; }
      const left = Math.ceil((nextDeadline - Date.now()) / 1000);
      const c = $("#p-next-count");
      if (c) c.textContent = t("nextEpIn")(Math.max(0, left));
      if (left <= 0) goNext();
    }, 200);
    wake();
  }
  premiumEnded = () => {
    savePos();
    if (settings.autoplayNext !== false && nextInfo && !nextCancelled) {
      if (nextShown) goNext(); else showNextUp();
      return true;
    }
    return false;
  };
  premiumTick = () => {
    paintSkip();
    if (settings.autoplayNext !== false && nextInfo && !nextCancelled && !nextShown
        && video.duration > 60 && video.duration - video.currentTime <= 30)
      showNextUp();
  };

  // Playback speed menu (persisted).
  const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const sMenu = $("#p-smenu"), speedLabel = $("#p-speedlabel");
  const rateLabel = (r) => (r === 1 ? "1×" : r.toFixed(2).replace(/0$/, "") + "×");
  function paintSpeed() {
    if (!sMenu || !speedLabel) return; // player closed under us
    speedLabel.textContent = rateLabel(video.playbackRate || 1);
    sMenu.innerHTML = `<h6>${t("playbackSpeed")}</h6>` + RATES.map((r) =>
      `<button data-rate="${r}" class="${r === video.playbackRate ? "on" : ""}">${rateLabel(r)}${r === video.playbackRate ? ic("check") : ""}</button>`).join("");
    sMenu.querySelectorAll("[data-rate]").forEach((b) => b.onclick = () => {
      setRate(parseFloat(b.dataset.rate));
      sMenu.hidden = true; wake();
    });
  }
  function setRate(r) {
    settings.playbackRate = r; saveSettings();
    video.playbackRate = r;
    paintSpeed();
  }
  paintSpeed();
  $("#p-speed").onclick = () => {
    sMenu.hidden = !sMenu.hidden;
    qMenu.hidden = true; asPanel.hidden = true; $("#p-moremenu").hidden = true; wake();
  };

  // Picture-in-Picture: native video PiP, Document PiP fallback.
  async function togglePip() {
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (video.requestPictureInPicture) {
        await video.requestPictureInPicture();
      } else if (window.documentPictureInPicture?.requestWindow) {
        const w = await window.documentPictureInPicture.requestWindow({ width: 480, height: 270 });
        const parent = video.parentElement;
        w.document.body.style.margin = "0";
        w.document.body.style.background = "#000";
        video.style.width = "100%"; video.style.height = "100%";
        w.document.body.append(video);
        w.addEventListener("pagehide", () => {
          video.style.width = ""; video.style.height = "";
          parent?.append(video);
        });
      } else toast(t("pipUnavailable"), "alert");
    } catch { toast(t("pipUnavailable"), "alert"); }
  }
  $("#p-pip").onclick = togglePip;

  // Scene bookmarks: frame capture (taint-safe), note prompt, jump back.
  function captureFrame() {
    try {
      if (!video.videoWidth) return null;
      const scale = Math.min(1, 480 / video.videoWidth);
      const c = document.createElement("canvas");
      c.width = Math.round(video.videoWidth * scale);
      c.height = Math.round(video.videoHeight * scale);
      c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
      return c.toDataURL("image/jpeg", 0.7);
    } catch { return null; } // tainted canvas: poster fallback below
  }
  function addBookmark() {
    const wasPlaying = !video.paused;
    const frame = captureFrame();
    const time = Math.floor(video.currentTime);
    if (wasPlaying) video.pause();
    pendingBookmark = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      item: { id: item.id, title: item.title, media_type: item.media_type,
        poster_url: item.poster_url || null, backdrop_url: item.backdrop_url || null,
        year: item.year || null, genres: item.genres || [] },
      episode: ep ? { season: ep.season, episode: ep.episode,
        name: ep.name || null, label: epLabelOf(ep, item) } : null,
      time,
      frame: frame || item.backdrop_url || item.poster_url || null,
      at: Date.now(),
      resume: () => { if (wasPlaying && document.body.contains(video)) video.play().catch(() => {}); },
    };
    modal(`<h3>${t("bookmarkScene")}</h3>
      <p>${esc(item.title)}${ep ? " · " + esc(epLabelOf(ep, item)) : ""} · ${fmtTime(time)}</p>
      ${pendingBookmark.frame ? `<img class="bm-frame" src="${esc(pendingBookmark.frame)}" alt="">` : ""}
      <input class="fi" id="bm-note" placeholder="${esc(t("bookmarkNotePh"))}" aria-label="${t("bookmarkNote")}">
      <div class="ma"><button class="btn s" data-a="bm-cancel">${t("cancel")}</button>
      <button class="btn p" data-a="bm-save">${t("save")}</button></div>`);
    const note = $("#bm-note");
    note?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") document.querySelector('[data-a="bm-save"]')?.click();
    });
    setTimeout(() => note?.focus(), 50);
  }
  $("#p-bookmark").onclick = addBookmark;

  // Advanced subtitle customization: size/color/background via CSS
  // vars on ::cue, position via cue.line, delay by shifting cue times
  // from their originals. Live preview in the panel; all persisted.
  function paintSubPreview() {
    const st = subStyle();
    const prev = $("#ss-prev span"), box = $("#ss-prev");
    if (prev) {
      prev.style.color = st.color;
      prev.style.background = `rgba(0,0,0,${st.bg / 100})`;
      prev.style.fontSize = Math.round(15 * st.size / 100) + "px";
    }
    if (box) box.style.alignItems = st.line > 0 ? "start" : "end";
    const set = (id, v) => { const n = $(id); if (n) n.textContent = v; };
    set("#ss-size-v", st.size + "%");
    set("#ss-bg-v", st.bg + "%");
    set("#ss-line-v", st.line + " " + t("subLines"));
    set("#ss-delay-v", Number(st.delay).toFixed(1) + "s");
    document.querySelectorAll("[data-sscolor]").forEach((b) =>
      b.classList.toggle("on", b.dataset.sscolor === st.color));
  }
  applyCueStyle = () => {
    applySubVars(el);
    const st = subStyle();
    try {
      for (const tr of video.textTracks) {
        if (!tr.cues) continue;
        for (const cue of tr.cues) {
          if (cue._origStart == null) { cue._origStart = cue.startTime; cue._origEnd = cue.endTime; }
          cue.line = st.line;
          cue.snapToLines = true;
          const ns = Math.max(0, cue._origStart + st.delay);
          cue.startTime = ns;
          cue.endTime = Math.max(ns + 0.1, cue._origEnd + st.delay);
        }
      }
    } catch { /* cue styling is best-effort */ }
    paintSubPreview();
  };
  const subSet = (patch) => {
    settings.subStyle = { ...subStyle(), ...patch };
    saveSettings();
    applyCueStyle();
  };
  $("#ss-size").oninput = (e) => subSet({ size: +e.target.value });
  $("#ss-bg").oninput = (e) => subSet({ bg: +e.target.value });
  $("#ss-line").oninput = (e) => subSet({ line: +e.target.value });
  $("#ss-delay").oninput = (e) => subSet({ delay: +e.target.value });
  $("#ss-color").oninput = (e) => subSet({ color: e.target.value });
  document.querySelectorAll("[data-sscolor]").forEach((b) =>
    b.onclick = () => { $("#ss-color").value = b.dataset.sscolor; subSet({ color: b.dataset.sscolor }); });
  const delayStep = (d) => {
    const v = Math.min(5, Math.max(-5, Math.round((subStyle().delay + d) * 10) / 10));
    $("#ss-delay").value = v;
    subSet({ delay: v });
  };
  $("#ss-delay-m").onclick = () => delayStep(-0.1);
  $("#ss-delay-p").onclick = () => delayStep(0.1);
  paintSubPreview();

  premiumKeys = {
    skip: () => { if (!skipBtn.hidden) skipBtn.click(); },
    next: () => { if (nextInfo) goAdjacent(nextInfo); },
    prev: () => { if (prevInfo) goAdjacent(prevInfo); },
    bookmark: addBookmark,
    pip: togglePip,
    rate: (d) => {
      const i = RATES.indexOf(video.playbackRate);
      const ni = Math.min(RATES.length - 1, Math.max(0, (i < 0 ? 2 : i) + d));
      setRate(RATES[ni]);
      toast(`${t("playbackSpeed")}: ${rateLabel(RATES[ni])}`, "gauge");
    },
  };
  premiumCleanup = () => {
    clearInterval(posTimer);
    clearInterval(nextTimer);
    window.removeEventListener("beforeunload", onUnload);
    savePos();
  };

  // ---- audio / subtitles panel: only what actually exists ----
  let pendingDub = null, dubTimer = null, asTimer = null;
  let loadedSubLang = null, subLoadGen = 0, subLoadingLang = null;
  let subLoadingKey = null;
  const subProbe = { state: "idle", hits: {}, note: "" };
  // v1.8.46: "nothing found" has three different meanings and the
  // panel says which one it is instead of one vague sentence.
  const subProbeNote = (e) => {
    const err = String(e?.wyzieError || "");
    if (/rejected/i.test(err)) return t("subKeyRejected");
    if (/no subtitle key/i.test(err)) return t("subNoKey");
    return "";
  };
  const currentCandidate = () => playCtx?.candidates?.[playCtx.idx]
    || opts.candidates?.[opts.candIdx] || {};
  const currentAudioKind = () => audioKind(currentCandidate());
  const dubLabel = (k) => k === "original" ? t("dubOriginal") : `${langShort(k)} dub`;
  const paintState = () => {}; // selection checkmarks already say it
  function paintQuality() {
    const box = $("#p-qopts");
    const cands = playCtx?.candidates || opts.candidates || [];
    const options = ORCH?.qualityOptions
      ? ORCH.qualityOptions({ candidates: cands,
          levels: hls?.levels || [], currentHeight: video.videoHeight })
      : [];
    const curQ = video.videoHeight || qNum(currentCandidate());
    const searching = !!(playCtx?.sourceRun && !playCtx.sourceRun.done);
    const selected = isAutoQuality() ? "auto" : String(settings.quality);
    const label = selected === "auto"
      ? t("auto").split(" ")[0] + (curQ ? ` · ${curQ}p` : "")
      : selected + "p";
    // Always offer the picker. Hiding it when only one quality was
    // known made it look missing; Auto + the one real quality (and
    // an honest searching/only note) is the truthful choice set.
    const sec = $("#p-qsec"); if (sec) sec.hidden = false;
    const qcur = $("#p-q-cur"); if (qcur) qcur.textContent = label;
    if (qLabel) qLabel.textContent = label;
    const barLabel = $("#p-qualitybarlabel");
    if (barLabel) barLabel.textContent = selected === "auto"
      ? t("auto").split(" ")[0] : selected + "p";
    const optionHtml = (compact) => {
      const auto = compact
        ? `<button data-quality="auto" class="${selected === "auto" ? "on" : ""}">${t("auto")}${curQ ? ` · ${curQ}p` : ""}${selected === "auto" ? ic("check") : ""}</button>`
        : `<button class="asopt ${selected === "auto" ? "on" : ""}" data-quality="auto"><span>${t("auto")}</span>${curQ ? `<small>${curQ}p</small>` : ""}${selected === "auto" ? ic("check") : ""}</button>`;
      const rows = options.map((o) => {
        const meta = o.inStream ? t("qualityInStream")
          : t("serversCount")(o.candidateIndexes.length);
        return compact
          ? `<button data-quality="${o.quality}" class="${selected === String(o.quality) ? "on" : ""}">${o.quality}p · ${esc(meta)}${selected === String(o.quality) ? ic("check") : ""}</button>`
          : `<button class="asopt ${selected === String(o.quality) ? "on" : ""}" data-quality="${o.quality}"><span>${o.quality}p</span><small>${esc(meta)}</small>${selected === String(o.quality) ? ic("check") : ""}</button>`;
      }).join("");
      const note = options.length < 2
        ? `<p class="src-note">${searching ? t("qualitySearching") : t("qualityOnly")}</p>` : "";
      return auto + rows + note;
    };
    const chooseQuality = (value) => {
      settings.quality = value; saveSettings();
      if (value === "auto") {
        if (hls) {
          // v1.8.85: Auto also lifts the pinned ceiling, or ABR
          // would stay capped under a pin the viewer just removed.
          try { hls.autoLevelCapping = -1; } catch { /* older engine */ }
          hls.currentLevel = -1;
        }
        paintQuality(); wake(); return;
      }
      const want = parseInt(value, 10);
      const option = options.find((o) => o.quality === want);
      // Actual HLS rendition first: changing level inside this
      // stream beats switching servers for the same quality.
      if (hls && option?.levelIndex >= 0) {
        hls.currentLevel = option.levelIndex;
        paintQuality(); wake(); return;
      }
      const idxs = [...(option?.candidateIndexes || [])];
      const best = idxs.sort((a, b) =>
        serverScore(cands[b]) - serverScore(cands[a]))[0];
      if (best != null && cands[best] !== currentCandidate())
        switchTo(best, { manual: true });
      paintQuality(); wake();
    };
    // Signature guard (v1.8.122): asTimer repaints every 2s while
    // the panel is open; unconditional innerHTML swallowed clicks
    // landing across a repaint and flickered. Same guard as
    // paintReadiness: repaint only when the rows actually change.
    if (box) {
      const html = optionHtml(false);
      if (box.__sig !== html) {
        box.__sig = html;
        box.innerHTML = html;
        box.querySelectorAll("[data-quality]").forEach((b) =>
          b.onclick = () => chooseQuality(b.dataset.quality));
      }
    }
    if (qMenu) {
      const html = `<h6>${t("quality")}</h6>` + optionHtml(true);
      if (qMenu.__sig !== html) {
        qMenu.__sig = html;
        qMenu.innerHTML = html;
        qMenu.querySelectorAll("[data-quality]").forEach((b) =>
          b.onclick = () => { qMenu.hidden = true;
            chooseQuality(b.dataset.quality); });
      }
    }
  }
  // v1.8.45: the dub pass, started once per playback when the list has
  // no dub to offer, and available as an explicit action afterwards.
  let dubPass = null, dubAutoTried = false;
  const startDubPass = (force = false) => {
    if (dubPass?.running) return dubPass.promise;
    if (!playCtx?.item) return Promise.resolve([]);
    dubPass = { running: true, found: 0 };
    dubPass.promise = huntDubs(playCtx.item, playCtx.episode, { force })
      .then((dubs) => { dubPass = { running: false, found: (dubs || []).length }; })
      .catch(() => { dubPass = { running: false, found: 0 }; })
      // v1.8.51: a paint inside .finally that throws turns into an
      // unhandled rejection ("rejection: TypeError: Cannot set
      // properties of null"), which is how the crash reached the log
      // instead of being swallowed by a closed panel.
      .finally(() => { try { paintAudio(); } catch { /* panel gone */ } });
    paintAudio();
    return dubPass.promise;
  };
  refreshAudioPanel = () => { try { paintAudio(); } catch { /* panel gone */ } };
  function paintAudio() {
    const box = $("#p-audioopts");
    if (!box) return;
    const avail = availableAudio(playCtx?.candidates || opts.candidates || []);
    const cur = currentAudioKind();
    const searching = playCtx?.sourceRun && !playCtx.sourceRun.done;
    // ONLY dubbings that actually exist for this title: original
    // plus kinds verified candidates really carry (and real HLS
    // audio tracks). No speculative "search" rows — a dub appears
    // here when a server that has it is found, and the hunt keeps
    // running behind playback so late finds appear live.
    const found = new Map(avail.map((a) => [a.kind, a.count]));
    // Only real audio: never invent an Original row when no original
    // candidate exists; the currently playing kind is real by
    // definition, so it stays even if its candidate later failed.
    if (currentCandidate() && !found.has(cur)) found.set(cur, 0);
    // v1.8.101 dedupe (his panel screenshot): when the HLS
    // stream itself carries the audio tracks (Japanese +
    // English), server-based rows for the same languages are
    // redundant — one English option only, one selection.
    // Server dub rows return only if he enables them in
    // Settings (showServerDubs, persisted, default off).
    const hlsMulti = typeof hls !== "undefined"
      && hls?.audioTracks?.length > 1;
    const lang2 = (x) => {
      const code = ORCH?.audioLangCode ? ORCH.audioLangCode(x) : x;
      return String(code || "").toLowerCase().slice(0, 2);
    };
    const hlsLangs = hlsMulti ? new Set(hls.audioTracks.map((tr) =>
      lang2(tr.lang || tr.name || ""))) : new Set();
    const kinds = [...(found.has("original") ? ["original"] : []),
        ...[...found.keys()].filter((k) => k !== "original")]
      // v1.8.125: with HLS tracks the server "Original" row is a
      // duplicate that cannot switch back to the original track;
      // the HLS track rows own every language incl. the original.
      .filter((k) => settings.showServerDubs || !hlsMulti
        || (k !== "original" && !hlsLangs.has(lang2(k))));
    if (typeof hls !== "undefined" && hls?.audioTracks)
      phaseLog(`audio-panel hlsTracks=${hls.audioTracks.length} serverKinds=${found.size}`);
    const tracks = hlsMulti
      ? hls.audioTracks.map((tr, i) => `<button class="asopt ${hls.audioTrack === i ? "on" : ""}" data-atrack="${i}">
          <span>${esc(tr.name || tr.lang || ("Audio " + (i + 1)))}</span><small>HLS</small>
          ${hls.audioTrack === i ? ic("check") : ""}</button>`).join("") : "";
    const audioHtml = tracks + kinds.map((kind) => {
      const n = found.get(kind) || 0;
      const tag = kind === cur || !n ? "" : t("dubFoundTag")(n);
      return `<button class="asopt ${kind === cur ? "on" : ""}" data-dub="${kind}">
        <span>${dubLabel(kind)}</span>${tag ? `<small>${tag}</small>` : ""}
        ${kind === cur ? ic("check") : ""}</button>`;
    }).join("")
      + (kinds.length === 1 && !hlsMulti && !dubPass?.running
        ? `<button class="asopt" data-a="dubsearch"><span>${t("dubSearch")}</span><small>${t("dubSearchHint")}</small></button>`
        : "")
      + (dubPass?.running ? `<p class="src-note">${t("dubSearching")}</p>` : "")
      + (dubPass && !dubPass.running && !dubPass.found
        ? `<p class="src-note">${t("dubNone")}</p>` : "")
      + (audioKind(currentCandidate() || {}) !== "original"
        ? `<p class="src-note dub-note">${t("playingDub")(
            langName(audioKind(currentCandidate() || {})))}</p>` : "")
      + (() => {
        // v1.8.51: the file itself said which audio it carries, so the
        // panel can state it instead of inferring from a title label.
        const langs = (playCtx?.candidates || opts.candidates || [])
          .filter((c) => Array.isArray(c?.audioLangs) && c.audioLangs.length)
          .map((c) => c.audioLangs.map((l) => ORCH?.audioLangCode
            ? ORCH.audioLangCode(l) : l).filter(Boolean))
          .flat();
        const uniq = [...new Set(langs)];
        return uniq.length
          ? `<p class="src-note">${t("streamAudio")(
              uniq.map((l) => langShort(l) || l).join(" · "))}</p>` : "";
      })()
      + (pendingDub && pendingDub !== cur
        ? `<p class="src-note">${t("searchingDub")}</p>` : "")
      + (searching && !pendingDub
        ? `<p class="src-note">${t("dubChecking")}</p>` : "");
    const acur = $("#p-audio-cur");
    if (acur) acur.textContent = dubLabel(cur);
    // Signature guard (v1.8.122): see paintQuality — the 2s panel
    // timer must not rebuild rows under the user's click.
    if (box.__sig !== audioHtml) {
      box.__sig = audioHtml;
      box.innerHTML = audioHtml;
      box.querySelectorAll("[data-dub]").forEach((b) => b.onclick = () => chooseDub(b.dataset.dub));
      const dsearch = box.querySelector('[data-a="dubsearch"]');
      if (dsearch) dsearch.onclick = () => startDubPass(true);
      box.querySelectorAll("[data-atrack]").forEach((b) => b.onclick = () => {
        if (hls) { hls.audioTrack = parseInt(b.dataset.atrack, 10); paintAudio(); }
      });
    }
    paintState();
    // Nothing to offer but the original: look for dubs in the
    // background, once, well after the first frame (the pass itself
    // waits for the buffer cushion before every request).
    if (kinds.length === 1 && !hlsMulti && !dubAutoTried && !dubPass) {
      dubAutoTried = true;
      after(2500, () => {
        if (document.body.contains(video) && playCtx?.item && !dubPass)
          startDubPass();
      });
    }
  }
  // Rule 2: EVERY subtitle that exists is listed and playable —
  // every online track (not one row per language), tracks carried
  // by the found streams themselves, and in-stream HLS tracks.
  // Grouped by language in the panel, each track its own row.
  let loadedSubKey = null;
  let subShowAll = new Set();  // languages whose fold is open (stack)
  const streamSubTracks = () => (playCtx?.candidates
      || opts.candidates || [])
    .flatMap((c) => Array.isArray(c?.subtitles) ? c.subtitles
      : Array.isArray(c?.subtitleTracks) ? c.subtitleTracks : []);
  const subOptionsNow = () => RULES?.subtitleOptions
    ? RULES.subtitleOptions({ hitsByLang: subProbe.hits,
        streamTracks: streamSubTracks(),
        hlsTracks: (typeof hls !== "undefined"
          && hls?.subtitleTracks) || [],
        title: item.title, preferred: settings.subLang })
    : [];
  function paintSubs() {
    const box = $("#p-subopts");
    if (!box) return;
    const options = subOptionsNow();
    const groups = RULES?.subtitleGroups
      ? RULES.subtitleGroups(options) : [];
    const cur = loadedSubLang || "off";
    const optBtn = (o) => {
      const on = o.key === loadedSubKey
        || (o.origin === "hls" && hls?.subtitleTrack === o.hlsIndex);
      const tag = o.origin === "hls" ? "HLS"
        : o.origin === "stream" ? t("subFromStream") : "";
      const label = o.label && o.label !== o.lang
        ? o.label : langShort(o.lang);
      return `<button class="asopt ${on ? "on" : ""}" data-subkey="${esc(o.key)}">
        <span>${esc(label)}</span>${tag ? `<small>${esc(tag)}</small>` : ""}
        ${on ? ic("check") : ""}</button>`;
    };
    box.innerHTML =
      `<button class="asopt ${cur === "off" ? "on" : ""}" data-sub="off">
        <span>${t("subOff")}</span>${cur === "off" ? ic("check") : ""}</button>`
      + groups.map((g) => {
          if (g.options.length === 1) return optBtn(g.options[0]);
          // Every track is listed (rule 2); a long language folds
          // behind one "more" row instead of thirty rows of
          // scrolling (stack), and the fold opens in place.
          const showAll = subShowAll.has(g.lang);
          const shown = showAll ? g.options : g.options.slice(0, 3);
          return `<details class="as-subgroup" ${g.lang === settings.subLang ? "open" : ""}>
              <summary><span>${esc(langShort(g.lang))}</span>
              <small>${g.options.length}</small></summary>
              ${shown.map(optBtn).join("")}${g.options.length > shown.length
                ? `<button class="asopt submore" data-submore="${esc(g.lang)}">
                    <span>${t("subMore")(g.options.length - shown.length)}</span></button>` : ""}</details>`;
        }).join("")
      + (subProbe.state === "searching"
        ? `<p class="src-note">${t("subSearching")}</p>`
        : subProbe.state === "done" && !options.length
          ? `<p class="src-note">${esc(!settings.wyzieKey && !settings.osApiKey
              ? t("subNoKey") : (subProbe.note || t("subNone")))}</p>`
          : "");
    box.querySelectorAll("[data-sub]").forEach((b) =>
      b.onclick = () => chooseSub(b.dataset.sub));
    box.querySelectorAll("[data-submore]").forEach((b) => b.onclick = () => {
      subShowAll.add(b.dataset.submore); paintSubs();
    });
    box.querySelectorAll("[data-subkey]").forEach((b) =>
      b.onclick = () => {
        const o = subOptionsNow().find((x) => x.key === b.dataset.subkey);
        if (o) chooseSubOption(o);
      });
    const scur = $("#p-sub-cur");
    if (scur) scur.textContent = cur === "off" ? t("subOff") : langShort(cur);
    const styleBox = $("#p-substyle");
    if (styleBox) styleBox.hidden = !(loadedSubLang || options.length);
    paintState();
  }
  // Native cues sit above the control bar, never under it.
  const addSubTrack = (vtt, lang = settings.subLang) => {
    // A file track replaces any in-stream HLS subtitle rendition:
    // both showing at once is the double-subtitle defect.
    try { if (hls) hls.subtitleTrack = -1; } catch { /* engine gone */ }
    for (const old of video.querySelectorAll("track")) old.remove();
    const track = document.createElement("track");
    track.kind = "subtitles"; track.label = lang; track.srclang = lang;
    track.dataset.lang = lang;
    track.src = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
    track.default = true;
    const lift = () => {
      try {
        const tt = track.track;
        applyCueStyle();
        detectRecap(tt?.cues);
        if (!tt) return;
        // Identity, not language alone: a newer pick (off, an HLS
        // rendition, another file) within the lift window must not
        // be undone by this stale timer resurrecting the old track.
        if (loadedSubLang !== lang || !video.contains(track)) {
          tt.mode = "disabled";
          return;
        }
        // Exactly one showing: deselect the HLS rendition and
        // disable every other track before this one shows, or the
        // embedded and external cues render stacked.
        if (RULES?.applySubtitleSelection)
          RULES.applySubtitleSelection(
            { hls, textTracks: video.textTracks },
            { kind: "external", track: tt });
        else tt.mode = "showing";
      } catch { /* cue styling is best-effort */ }
    };
    track.addEventListener("load", lift);
    video.appendChild(track);
    after(150, lift); after(800, lift);
    loadedSubLang = lang;
    lastSubtitle = { key: workKey(item, opts.episode), vtt, lang };
    paintSubs();
  };
  // Download one option's file through the command that owns it.
  async function fetchSubOption(o) {
    if (o.origin === "stream")
      return invoke("download_subtitle_url", { url: o.url });
    const hit = o.hit;
    // The row says which service it came from, so the right
    // download command opens it - never a guess from the URL.
    return hit.source === "wyzie"
      ? invoke("download_subtitle_wyzie",
        { url: hit.download_url, encoding: hit.encoding || null })
      : hit.download_url
        ? invoke("download_subtitle_free",
          { url: hit.download_url, encoding: hit.encoding || null })
        : invoke("download_subtitle",
          { apiKey: settings.osApiKey, fileId: hit.file_id });
  }
  // Load a language: try its tracks best-first until one actually
  // downloads. A dead first file no longer reads as "subtitles
  // fail" while the rest of the language sits unlisted.
  async function loadSub(lang, firstKey = null) {
    // A second pick in the same language supersedes the in-flight
    // load (generation cancel, like chooseSub) instead of being
    // silently dropped by a same-language loading guard.
    if (subLoadingLang === lang && subLoadingKey === firstKey) return;
    const group = subOptionsNow().filter((o) => o.lang === lang
      && o.origin !== "hls");
    if (!group.length) return;
    const ordered = firstKey
      ? [...group.filter((o) => o.key === firstKey),
         ...group.filter((o) => o.key !== firstKey)]
      : group;
    const gen = ++subLoadGen;
    subLoadingLang = lang; subLoadingKey = firstKey;
    try {
      for (const o of ordered) {
        try {
          const text = await fetchSubOption(o);
          if (!document.body.contains(video) || gen !== subLoadGen
              || settings.subLang !== lang) return;
          if (!text || !String(text).trim()) continue;
          loadedSubKey = o.key;
          addSubTrack(String(text).trimStart().startsWith("WEBVTT")
            ? text : srtToVtt(text), lang);
          toast(t("subLoaded"), "check");
          return;
        } catch { /* next track in the same language */ }
      }
      if (gen === subLoadGen) toast(t("subFail"), "alert");
    } finally {
      if (gen === subLoadGen) { subLoadingLang = null; subLoadingKey = null; }
    }
  }
  function chooseSubOption(o) {
    settings.subLang = o.lang; saveSettings();
    if (o.origin === "hls") {
      subLoadGen++; subLoadingLang = null; subLoadingKey = null;
      loadedSubLang = o.lang; loadedSubKey = o.key;
      // Disable the external track BEFORE selecting the rendition:
      // the old order selected, then disabled everything including
      // the pick, and the engine switched it straight back off.
      if (RULES?.applySubtitleSelection)
        RULES.applySubtitleSelection(
          { hls, textTracks: video.textTracks },
          { kind: "hls", index: o.hlsIndex });
      else if (hls) hls.subtitleTrack = o.hlsIndex;
      paintSubs();
      return;
    }
    if (loadedSubKey === o.key && loadedSubLang === o.lang) return;
    loadedSubLang = null; // force reload of the picked track
    loadSub(o.lang, o.key);
  }
  function chooseSub(lang, fileIndex = 0) {
    settings.subLang = lang; saveSettings();
    subLoadGen++; subLoadingLang = null; subLoadingKey = null; // cancel any in-flight load
    if (lang === "off") {
      loadedSubLang = null; loadedSubKey = null;
      if (RULES?.applySubtitleSelection)
        RULES.applySubtitleSelection(
          { hls, textTracks: video.textTracks }, { kind: "off" });
      else {
        if (hls) hls.subtitleTrack = -1;
        for (const tr of video.textTracks) tr.mode = "disabled";
      }
      paintSubs();
      return;
    }
    const existing = video.querySelector(`track[data-lang="${lang}"]`);
    // Reuse the loaded track only for a plain language choice;
    // a specific picked track (fileIndex = its key) always loads
    // that track first (stack exact-pick, rule 2 fallback after).
    if (existing && loadedSubLang === lang
        && (fileIndex == null || fileIndex === 0
          || loadedSubKey === fileIndex)) {
      loadedSubLang = lang;
      if (RULES?.applySubtitleSelection)
        RULES.applySubtitleSelection(
          { hls, textTracks: video.textTracks },
          { kind: "external", track: existing.track });
      else
        for (const tr of video.textTracks) tr.mode = tr === existing.track ? "showing" : "disabled";
      applyCueStyle();
      paintSubs();
      return;
    }
    loadSub(lang, fileIndex);
  }
  // Subtitle languages that really exist come from the shared
  // discovery (started on Details, cached per episode) plus the
  // streams' own tracks: the panel never offers a track that then
  // says "not found", and Play does not repeat the probe.
  async function probeSubs() {
    const maybeAutoLoad = () => {
      if (loadedSubLang || settings.subLang === "off") return;
      // The chosen language auto-loads from whichever source really
      // has it — stream/HLS track or online hit. No silent
      // substitute language when the chosen one is absent.
      const options = subOptionsNow()
        .filter((o) => o.lang === settings.subLang);
      if (!options.length) return;
      if (options[0].origin === "hls") chooseSubOption(options[0]);
      else loadSub(settings.subLang);
    };
    const entry = discoverSubtitles(item, opts.episode, (e) => {
      subProbe.hits = e.hits; subProbe.state = e.state;
      subProbe.note = subProbeNote(e);
      paintSubs(); maybeAutoLoad();
    }, { full: true });
    subProbe.hits = entry.hits; subProbe.state = entry.state;
    subProbe.note = subProbeNote(entry);
    paintSubs(); maybeAutoLoad();
    await entry.promise;
    subProbe.hits = entry.hits; subProbe.state = "done";
    subProbe.note = subProbeNote(entry);
    paintSubs(); maybeAutoLoad();
  }
  // Carried subtitle from the previous server: instant, no re-search.
  // A carried track only reappears when it is still the language
  // the user chose; a different choice loads its own track.
  if (opts.subCarry?.vtt && settings.subLang !== "off"
      && opts.subCarry.lang === settings.subLang)
    addSubTrack(opts.subCarry.vtt, opts.subCarry.lang);
  // Subtitle probing (~60 language searches) also waits for first
  // frame; carried subtitles above are already instant.
  let subProbeStarted = false;
  // v1.8.51: probeSubs is async; an unawaited call from a timer made
  // any throw inside it an unhandled rejection. Same for the first
  // paint it does.
  const startProbe = () => {
    if (subProbeStarted || !document.body.contains(video)) return;
    subProbeStarted = true;
    try { probeSubs().catch(() => { /* probe is best-effort */ }); }
    catch { /* synchronous throw is the same thing */ }
  };
  video.addEventListener("playing", () => after(1500, startProbe), { once: true });
  after(6000, startProbe);
  // ---- dub picking: switch to a server that actually has it, or
  // keep hunting in the background and switch seamlessly when found.
  function startDubHunt() {
    if (dubTimer || !pendingDub) return;
    const deadline = Date.now() + 180000;
    let triggered = false;
    const check = () => {
      if (!document.body.contains(video) || !pendingDub) {
        clearInterval(dubTimer); dubTimer = null; return;
      }
      const idx = RULES?.pickDubCandidate
        ? RULES.pickDubCandidate(playCtx?.candidates || [], pendingDub,
            audioKind, cleanlinessOfCand, playCtx?.idx ?? -1)
        : (playCtx?.candidates || []).findIndex((c, i) =>
            i !== playCtx.idx && audioKind(c) === pendingDub);
      if (idx >= 0) {
        clearInterval(dubTimer); dubTimer = null;
        pendingDub = null;
          switchTo(idx);
        return;
      }
      // Actively fetch more servers if no hunt is running.
      const key = workKey(item, opts.episode);
      if (!triggered && invoke && !inflightCandidates.has(key)) {
        triggered = true;
        collectCandidates(item, opts.episode,
          { dubLang: pendingDub, playToken: playCtx?.token }).catch(() => {});
      }
      if (Date.now() > deadline) {
        clearInterval(dubTimer); dubTimer = null;
        pendingDub = null;
        toast(t("noDubSource"), "alert");
        paintAudio();
      }
    };
    dubTimer = setInterval(check, 1200);
    check();
  }
  function chooseDub(kind) {
    settings.dubLang = kind; saveSettings();
    // In-stream HLS rendition wins over a server switch.
    if (kind !== "original" && hls?.audioTracks?.length > 1) {
      const L = LANGS.find((l) => l[0] === kind);
      const ti = ORCH?.audioTrackIndexForLang
        ? ORCH.audioTrackIndexForLang(hls.audioTracks, kind,
            L ? [L[1], L[2]] : []) : -1;
      if (ti >= 0) {
        hls.audioTrack = ti;
        pendingDub = null;
        paintAudio();
        return;
      }
    }
    if (kind === currentAudioKind()) { pendingDub = null; paintAudio(); return; }
    const idx = RULES?.pickDubCandidate
      ? RULES.pickDubCandidate(playCtx?.candidates || [], kind,
          audioKind, cleanlinessOfCand, playCtx?.idx ?? -1)
      : (playCtx?.candidates || []).findIndex((c, i) =>
          i !== playCtx.idx && audioKind(c) === kind);
    if (idx >= 0) {
      pendingDub = null;
      switchTo(idx);
    } else {
      // Not among found streams yet: keep searching, switch when it
      // lands. The panel only listed real options, so this is the
      // preference-driven hunt (or late background results).
      pendingDub = kind;
      toast(t("searchingDub"), "play");
      paintAudio();
      startDubHunt();
    }
  }
  // 8D toggle in the audio panel (persisted, applied live).
  const paint8d = () => {
    const b = $("#p-8d-toggle");
    if (!b) return;
    b.classList.toggle("on", !!settings.audio8d);
    b.setAttribute("aria-checked", String(!!settings.audio8d));
    b.innerHTML = `<span>${t("audio8d")}</span><small>${settings.audio8d ? t("enabled") : t("disabled")}</small>${settings.audio8d ? ic("check") : ""}`;
    const row = $("#p-8d-row"); if (row) row.hidden = !settings.audio8d;
    const note = $("#p-8d-note");
    if (note) {
      note.hidden = audio8dCorsClean || !settings.audio8d;
      note.textContent = audio8dEligible ? t("audio8dNext") : t("audio8dEmbed");
    }
  };
  $("#p-8d-toggle").onclick = () => {
    settings.audio8d = !settings.audio8d;
    saveSettings(); paint8d(); applyAudio8dToPlayer();
    toast(settings.audio8d && audio8dCorsClean ? t("audio8dOn")
      : settings.audio8d && audio8dEligible ? t("audio8dNext")
      : settings.audio8d ? t("audio8dEmbed") : t("audio8dOff"),
      settings.audio8d && !audio8dCorsClean ? "alert" : "check");
  };
  $("#p-8d-range").oninput = (e) => {
    settings.audio8dIntensity = +e.target.value;
    saveSettings();
    $("#p-8d-v").textContent = `${e.target.value}%`;
    applyAudio8dToPlayer();
  };
  paint8d();
  video.addEventListener("play", () => applyAudio8dToPlayer());
  if (settings.audio8d) applyAudio8dToPlayer();
  paintAudio(); paintSubs(); paintQuality();
  video.addEventListener("loadedmetadata", paintQuality);
  // Preference set but current audio isn't it: hunt silently and
  // switch seamlessly when a dub server appears.
  if (settings.dubLang !== "original" && currentAudioKind() !== settings.dubLang) {
    pendingDub = settings.dubLang;
    paintAudio();
    startDubHunt();
  }
  $("#p-audiosubs").onclick = () => {
    asPanel.hidden = !asPanel.hidden; qMenu.hidden = true; $("#p-smenu").hidden = true; wake();
    if (!asPanel.hidden) { paintAudio(); paintSubs(); paintQuality(); applyCueStyle(); }
  };
  // Late background candidates change what's really available.
  asTimer = setInterval(() => { if (!asPanel.hidden || !qMenu.hidden) { paintAudio(); paintQuality(); } }, 2000);
  const onKey = (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "")) return;
    if (watchPageFocus()) return;
    if ($("#modal") || $("#trl")) { if (e.key === "Escape") { closeModal(); closeTrailerModal(); } return; }
    const k = e.key, lk = k.toLowerCase();
    if (k === " " || lk === "k") { e.preventDefault(); togglePlay(); }
    else if (k === "ArrowRight" || lk === "l") jump(settings.seekStep);
    else if (k === "ArrowLeft" || lk === "j") jump(-settings.seekStep);
    else if (k === "ArrowUp" || k === "ArrowDown") {
      e.preventDefault();
      const step = (settings.volumeStep || 10) / 100;
      video.volume = Math.min(1, Math.max(0, video.volume + (k === "ArrowUp" ? step : -step)));
      video.muted = video.volume === 0;
      vol.value = video.volume * 100; syncVol(); rememberVol();
    }
    else if (lk === "m") volBtn.click();
    else if (lk === "f") $("#p-fs").click();
    else if (k === "?") shortcuts();
    else if (lk === "s") premiumKeys?.skip();
    else if (lk === "n") { if (e.shiftKey) premiumKeys?.prev(); else premiumKeys?.next(); }
    else if (lk === "b") premiumKeys?.bookmark();
    else if (lk === "p") premiumKeys?.pip();
    else if (k === "[") premiumKeys?.rate(-1);
    else if (k === "]") premiumKeys?.rate(1);
    else if (/^[0-9]$/.test(k) && video.duration) scheduleSeek(video.duration * (+k) / 10, 0);
    else if (k === "Escape" && !document.fullscreenElement) {
      backFromPlayer();
    }
    wake();
  };
  document.addEventListener("keydown", onKey);
  // Gamepad: A play/pause, B back, LB/RB + D-pad seek,
  // Y fullscreen, left stick seek, right stick volume. Edge-triggered
  // buttons, polled only while this player lives.
  let padTimer = null;
  if (settings.gamepad && navigator.getGamepads) {
    const prev = new Set();
    let stickAt = 0;
    const pollPad = () => {
      if (!document.body.contains(video)) return;
      const pad = [...navigator.getGamepads()].find(Boolean);
      if (pad) {
        const pressed = (i) => !!pad.buttons[i]?.pressed;
        const edge = (i, fn) => {
          if (pressed(i) && !prev.has(i)) { fn(); wake(); }
          pressed(i) ? prev.add(i) : prev.delete(i);
        };
        edge(0, togglePlay);
        edge(1, () => backFromPlayer());
        edge(3, () => $("#p-fs")?.click());
        edge(4, () => jump(-settings.seekStep));
        edge(5, () => jump(settings.seekStep));
        edge(14, () => jump(-settings.seekStep));
        edge(15, () => jump(settings.seekStep));
        edge(12, () => { video.volume = Math.min(1, video.volume + (settings.volumeStep || 10) / 100); vol.value = video.volume * 100; syncVol(); rememberVol(); });
        edge(13, () => { video.volume = Math.max(0, video.volume - (settings.volumeStep || 10) / 100); vol.value = video.volume * 100; syncVol(); rememberVol(); });
        const now = Date.now();
        if (now - stickAt > 350) {
          const lx = pad.axes[0] || 0, ry = pad.axes[3] || 0;
          if (Math.abs(lx) > 0.6) { jump(Math.sign(lx) * settings.seekStep); stickAt = now; wake(); }
          else if (Math.abs(ry) > 0.6) {
            video.volume = Math.min(1, Math.max(0,
              video.volume - Math.sign(ry) * (settings.volumeStep || 10) / 100));
            vol.value = video.volume * 100; syncVol(); rememberVol(); stickAt = now; wake();
          }
        }
      }
      padTimer = setTimeout(pollPad, 90);
    };
    pollPad();
  }
  playerCleanup = () => {
    // Diagnostics must never break teardown (v1.8.17): this called
    // a logger that never existed, and because it threw first,
    // HLS destroy + video pause below never ran (ghost audio).
    try {
      if (opts.timing?.rebuffers)
        logEvent(`rebuffer count=${opts.timing.rebuffers} totalMs=${opts.timing.rebufferMs} host=${opts.timing.providerHost || "-"}`);
    } catch { /* logging is best-effort; cleanup continues */ }
    document.removeEventListener("keydown", onKey);
    el.removeEventListener("mousemove", wake);
    clearTimeout(clickTimer); clearTimeout(padTimer);
    releaseAudio8d(video);
    // The loading-note timer was never cleared here (cleanup named
    // a dead variable instead), so it fired over the next attempt's
    // film. The bag drains it and every other deferred action this
    // player armed; scheduling after dispose is a no-op.
    clearTimeout(noteTimer);
    playerTimers?.dispose();
    clearTimeout(idleTimer);
    clearTimeout(upgradeTimer); clearTimeout(cleanTimer);
    clearTimeout(switchTimer); switchGen++;
    clearTimeout(seekTimer); clearTimeout(stallTimer);
    clearInterval(stableTimer);
    clearInterval(dubTimer); clearInterval(asTimer);
    // v1.8.74: stop any corner auditor with the player it belongs to.
    try { opts.brandAuditStop?.(); } catch { /* teardown continues */ }
    opts.brandAuditStop = null;
    try { opts.hardsubAuditStop?.(); } catch { /* teardown continues */ }
    opts.hardsubAuditStop = null;
    premiumCleanup();
    destroyPreload();
    if (hls) { hls.destroy(); hls = null; }
    // load() after removing src: without it a direct stream can keep
    // playing as ghost audio with no visible player.
    video.pause(); video.removeAttribute("src"); video.load();
  };
}

// ---------- routing / actions ----------

const castPhotoCache = {};
// v1.8.133: broken cast photo falls back to initials (delegated,
// CSP forbids inline onerror).
document.addEventListener("error", (e) => {
  const el = e.target;
  if (el?.tagName === "IMG" && el.closest?.(".cav")) el.remove();
}, true);
async function loadCastPhotos() {
  if (!invoke) return;
  const els = [...document.querySelectorAll("[data-cast-name]")];
  if (!els.length) return;
  const names = [...new Set(els.map((e) => e.dataset.castName))]
    .filter((n) => !ORCH?.castLookupEligible
      || ORCH.castLookupEligible(n));
  const missing = names.filter((n) => !(n in castPhotoCache));
  if (missing.length) {
    try {
      const photos = await invoke("cast_photos", { names: missing });
      for (const n of missing) castPhotoCache[n] = photos?.[n] || null;
    } catch { for (const n of missing) castPhotoCache[n] = null; }
  }
  for (const el of els) {
    const url = castPhotoCache[el.dataset.castName];
    if (!url || el.querySelector("img")) continue;
    const img = document.createElement("img");
    img.loading = "lazy"; img.alt = el.dataset.castName; img.src = url;
    img.onerror = () => img.remove();
    el.appendChild(img);
  }
}

// ---------- back navigation ----------
// Back returns to the page the user actually came from — same
// view, same title/season, same Discover query/filters/tab, same
// scroll position — never a fresh Home/Discover from the top.
// Every forward navigation pushes a snapshot of the page being
// left; Back (top-bar button, Details/Works back, Escape,
// Alt+Left, mouse back button, watch-page back) pops it.
let navStack = [];
let pendingScrollRestore = null;
function navSnapshot() {
  // The watch page is never a Back landing (its player slot would
  // be empty): leaving it snapshots the title's Details instead.
  const fromWatch = view === "watch";
  const item = fromWatch ? (watchCtx?.item || currentItem) : currentItem;
  const snapView = fromWatch ? "details" : view;
  const key = [snapView, item?.id || "",
    fromWatch ? "" : (seasonPage?.season ?? ""),
    worksCtx ? worksCtx.kind + ":" + worksCtx.name : "",
    D.cat, D.q, [...D.genres].sort().join(","), libTab, setSec].join("|");
  return { key, view: snapView, item,
    seasonPage: fromWatch ? null : (seasonPage ? { ...seasonPage } : null),
    selSeason: fromWatch ? (watchCtx?.season ?? selSeason) : selSeason,
    epDesc, libTab, setSec, setQ, wrappedOff, animeLibTab,
    animeSeasonSel: { ...animeSeasonSel }, animeBrowse,
    animeSeasonFilter: { ...animeSeasonFilter },
    worksCtx, spIdx,
    D: { ...D, genres: [...D.genres] },
    // From the watch page the scroll belongs to the watch layout,
    // not the Details page Back will land on: keep that page's
    // saved position when it is already on the stack.
    scroll: fromWatch
      ? (navStack[navStack.length - 1]?.key === key
          ? navStack[navStack.length - 1].scroll : 0)
      : ($("#view")?.scrollTop || 0) };
}
function pushNav() {
  const entry = navSnapshot();
  navStack = ORCH?.navPush ? ORCH.navPush(navStack, entry)
    : [...navStack.slice(-59), entry];
}
function goBack() {
  navDir = "back";
  uiCue("back");
  closeTrailerModal(); closeModal();
  const entry = navStack.pop();
  if (!entry) {
    // Nothing to return to: Home is the only honest landing, and
    // pressing Back while already there does nothing.
    if (view !== "home") { view = "home"; pendingScrollRestore = 0; render(); }
    return;
  }
  view = entry.view;
  currentItem = entry.item;
  seasonPage = entry.seasonPage;
  selSeason = entry.selSeason;
  epDesc = entry.epDesc;
  libTab = entry.libTab;
  setSec = entry.setSec;
  setQ = entry.setQ;
  wrappedOff = entry.wrappedOff;
  animeLibTab = entry.animeLibTab;
  animeSeasonSel = entry.animeSeasonSel;
  animeBrowse = !!entry.animeBrowse;
  Object.assign(animeSeasonFilter, entry.animeSeasonFilter);
  worksCtx = entry.worksCtx;
  spIdx = entry.spIdx;
  Object.assign(D, entry.D, { genres: new Set(entry.D.genres) });
  // The restored page may need its catalog pages again (they stay
  // merged in allItems, so this is normally a no-op check).
  if (CATALOG_VIEWS.includes(view) && !D.q.trim()
      && EXP.key !== exploreKey()) resetExplore();
  pendingScrollRestore = entry.scroll || 0;
  render();
}

let renderGen = 0;
// Background Home repaints (catalog refresh, season learning,
// Drive merge) used to replace the whole Home DOM several times
// in the first seconds after open; one landing between
// pointerdown and pointerup ate the click, and each repaint
// re-ran personal/season/trending/viewport work on 2 cores.
// They now coalesce into ONE repaint after a short idle window,
// deferred while the pointer is held; if that click navigated
// away, the repaint is dropped. User-driven render() is untouched.
let pointerHeld = false, pointerHeldAt = 0, bgHomeRepaintTimer = null;
document.addEventListener("pointerdown", () => { pointerHeld = true; pointerHeldAt = Date.now(); }, true);
for (const ev of ["pointerup", "pointercancel"])
  document.addEventListener(ev, () => { pointerHeld = false; }, true);
function queueBackgroundHomeRepaint(reason) {
  if (view !== "home") return;
  clearTimeout(bgHomeRepaintTimer);
  const fire = () => {
    bgHomeRepaintTimer = null;
    if (pointerHeld && Date.now() - pointerHeldAt < 5000) { bgHomeRepaintTimer = setTimeout(fire, 250); return; }
    if (view !== "home") return;
    renderLog("background home repaint " + reason);
    render();
  };
  bgHomeRepaintTimer = setTimeout(fire, 400);
}
async function render() {
  const gen = ++renderGen;
  // Scroll policy: Back restores the exact position, forward
  // navigation starts at the top (pendingScrollRestore = 0 set by
  // the navigation functions), and a same-page refresh (settings
  // toggle, tab switch, rail landing) keeps the current position
  // instead of jumping to the top.
  const targetScroll = pendingScrollRestore != null
    ? pendingScrollRestore : ($("#view")?.scrollTop || 0);
  pendingScrollRestore = null;
  // Leaving a title cancels its background discovery (watch page
  // excluded: next-episode preload runs behind playback there).
  if (view !== "watch")
    abandonBackgroundHunts(["details", "season"].includes(view)
      ? currentItem?.id : null);
  clearInterval(spTimer);
  // Navigating away from the watch page (sidebar, recommendation,
  // genre…) closes the embedded player instead of leaving it pinned
  // over a page that no longer has its slot. No mini player.
  if (view !== "watch" && playerMode === "watch"
      && $("#player").classList.contains("show"))
    closePlayer(false, { noNav: true });
  renderSide(); renderTop();
  const v = $("#view");
  if (view === "watch" && watchCtx) {
    const keepScroll = v.scrollTop;
    paintWatchPage();
    requestAnimationFrame(revealSeasonSelector);
    v.scrollTop = keepScroll;
    syncWatchRect();
    return;
  }
  const renderT0 = performance.now();
  let h = "";
  if (view === "home") h = `<div class="vin vin-home">${vHome()}</div>`;
  else if (animeHubOn()) h = vAnimeHome();
  else if (CATALOG_VIEWS.includes(view)) h = vDiscover();
  else if (view === "details") h = await vDetails(currentItem?.id, currentItem?.media_type, gen);
  else if (view === "season") h = vSeasonPage();
  else if (view === "works") h = vWorks();
  else if (view === "profile") h = vProfile();
  else if (view === "library") h = vLibrary();
  else if (view === "history") h = vHistory();
  else if (view === "taste") h = vTaste();
  else if (view === "wrapped") h = vWrapped();
  else if (view === "downloads") h = vDownloads();
  else if (view === "extensions") h = vExtensions();
  else if (view === "settings") h = await vSettings();
  // A newer navigation superseded this render while it awaited
  // (Details/Settings fetch): never paint stale HTML over it.
  if (gen !== renderGen) return;
  renderLog(`render ${view} html=${h.length} start`);
  phase(`render ${view} innerHTML`, () => { v.innerHTML = h; });
  // Screen-reader/keyboard: announce real page changes and move
  // focus to main on navigation (not on same-page repaints).
  if (view !== lastAnnouncedView) {
    document.body.dataset.nav = navDir;
    v.querySelector(".vin")?.classList.add("nav-anim");
    if ((view === "details" || view === "season") && currentItem?.title)
      setAmbient(currentItem.title);
    lastAnnouncedView = view;
    const label = view === "details" || view === "season"
      ? (currentItem?.title || t("details")) : window.MivoI18n.viewLabel(settings.lang, view);
    v.setAttribute("aria-label", String(label));
    const live = $("#sr-live");
    if (live) live.textContent = String(label);
    if (focusMainOnRender) { focusMainOnRender = false; v.focus({ preventScroll: true }); }
  }
  renderLog(`render ${view} dom nodes=${v.querySelectorAll("*").length} cards=${v.querySelectorAll(".mc").length} posters=${v.querySelectorAll("img.deferred-art").length}`);
  scheduleArtwork(v);
  scheduleViewportPrefetch(v);
  requestAnimationFrame(() => syncAllCarArrows(v));
  requestAnimationFrame(revealSeasonSelector);
  requestAnimationFrame(() => { renderLog(`render ${view} first paint`);
    if (view === "home") logEvent(`diag-home lite=${liteMode() ? 1 : 0} openMs=${Math.round(performance.now() - renderT0)}`
      + ` nodes=${v.querySelectorAll("*").length} cards=${v.querySelectorAll(".mc").length}`
      + ` posters=${v.querySelectorAll("img.deferred-art").length} htmlKB=${Math.round(h.length / 1024)}`); });
  v.scrollTop = targetScroll;
  if (targetScroll) requestAnimationFrame(() => { v.scrollTop = targetScroll; });
  v.onscroll = null;
  if (view === "details") { setupSpy(); loadCastPhotos(); loadMalBox(); loadImdbRating(); loadCharacters(); loadRelated(); loadAnimeThemes(); loadEpisodeArt(currentItem); startReadiness(currentItem, detailsPlayTarget); }
  if (view === "season") { loadRelated(); loadMalBox(); loadImdbRating(); loadSeasonExtras(); loadAnimeThemes(); loadEpisodeArt(currentItem); startReadiness(currentItem, seasonPlayTarget); }
  if (view === "works") loadWorks();
  if (view === "library" || view === "profile") loadCastPhotos();
  if (view === "downloads") refreshDownloads();
  if (view === "extensions") {
    // One search box for every repository. Debounced: re-rendering
    // hundreds of plugin cards per keystroke froze typing on the
    // Core 2 Duo. Focus/caret are restored after the repaint.
    const q = document.querySelector(".ext-q");
    if (q) q.addEventListener("input", () => {
      window.__extQ = q.value;
      const pos = q.selectionStart;
      clearTimeout(window.__extQT);
      window.__extQT = setTimeout(() => {
        if (view !== "extensions") return;
        render().then(() => { const nq = document.querySelector(".ext-q");
          if (nq) { nq.focus(); try { nq.setSelectionRange(pos, pos); } catch { /* search type */ } } });
      }, 220);
    });
  }
  if (view === "home") { startSpot(); setupLazyRails(); queueHomePersonal(); loadHomeSeason(); loadHomeTrendingAnime(); }
  if (["home", "library", "profile"].includes(view)) {
    const v0 = view;
    learnSeasonsFor(filterContent([...myList(), ...favs(), ...allItems]), liteMode() ? 6 : 16)
      .then((learned) => {
        // Repaint only near the top so learning never yanks scroll.
        if (learned && view === v0 && ($("#view")?.scrollTop || 0) < 80)
          v0 === "home" ? queueBackgroundHomeRepaint("season-learn") : render();
      }).catch(() => {});
  }
  if (animeHubOn()) {
    // Same three loaders the browse page uses; each repaints the home
    // in place when its data lands.
    loadAnimeDiscovery(); loadSeasonalAnime(); loadAnimeRows();
  } else if (CATALOG_VIEWS.includes(view)) {
    paintResults();
    if (view === "anime") { loadAnimeDiscovery(); loadSeasonalAnime(); loadAnimeRows(); }
    // One search box in the app: the top bar. It shows the live
    // query on catalogue pages and filters as you type (renderTop
    // wires the input); there is no second in-page search. 
    // Arriving on a catalogue tab with a query whose search has not run
    // (or a category change reset the explore state): run it now
    // instead of leaving the pending loader up forever.
    if (D.q.trim() && SEARCH.key !== D.q.trim().toLowerCase()) loadMore();
    // Arriving on a catalogue tab (sidebar / category tab) must fetch
    // that tab's catalog kind; previously only the scroll sentinel
    // loaded pages, so the tab merely client-filtered whatever mixed
    // home items were already in memory.
    else if (!D.q.trim() && EXP.key !== exploreKey()) loadMore();
  }
}
const CAT_VIEW = { all: "discover", movie: "movies", tv: "tv", anime: "anime", animation: "animation" };
const VIEW_CAT = { discover: "all", movies: "movie", tv: "tv", anime: "anime", animation: "animation" };
function go(to, opts = {}) {
  closeTrailerModal();
  profMenuOpen = false;
  if (!home && !["settings", "taste", "wrapped", "library", "history", "profile", "extensions", "downloads"].includes(to)) return;
  const cat = VIEW_CAT[to];
  if (to !== view) navDir = "fwd";
  const samePage = to === view && (!cat || cat === D.cat);
  if (!samePage && opts.push !== false) pushNav();
  seasonPage = null;
  if (to !== view) focusMainOnRender = true;
  view = to;
  if (cat && cat !== D.cat) { D.cat = cat; resetExplore(); }
  pendingScrollRestore = 0;
  render();
}
async function openDetails(id, type) {
  navDir = "fwd";
  if (!(view === "details" && currentItem?.id === id)) pushNav();
  seasonPage = null;
  currentItem = byId(id) || { id, media_type: type };
  setAmbient(currentItem.title);
  view = "details";
  pendingScrollRestore = 0;
  await render();
}

// Season row: vertical wheel scrolls it sideways (hidden
// scrollbar left season 9+ unreachable), arrows track position.
document.addEventListener("wheel", (e) => {
  const row = e.target.closest?.("#seasons");
  if (!row || row.scrollWidth <= row.clientWidth) return;
  e.preventDefault();
  row.scrollLeft += (e.deltaY || e.deltaX);
  syncSeasonArrows();
}, { passive: false });
document.addEventListener("scroll", (e) => {
  if (e.target?.id === "seasons") syncSeasonArrows();
}, true);
document.addEventListener("click", async (e) => {
  // Profile menu: any click outside it (or on one of its items,
  // handled by nav below) closes it; the avatar toggles it.
  if (profMenuOpen && !e.target.closest("#prof-menu, .prof-top"))
    closeProfMenu();
  if (ccOpen && !e.target.closest("#cc-menu, [data-a='cc']"))
    closeCc();
  const el = e.target.closest("[data-a]");
  if (!el) return;
  const a = el.dataset.a, id = el.dataset.id;
  if (a === "watch" || a === "episode") uiCue("play");
  else if (a === "back") { /* goBack cues itself */ }
  else if (a === "set-toggle") { /* cue after the flip, in the handler */ }
  else if (["wl", "fav", "char-fav"].includes(a)) { /* toast cues place */ }
  else if (["nav", "open", "spot", "car", "prof", "dscroll",
      "season-page", "trailer", "season-trailer"].includes(a))
    uiCue("select");
  else if (a === "close") uiCue("close");
  else if (a === "confirm") uiCue("confirm");
  else uiCue("click");
  const item = id ? byId(id) || currentItem : null;
  const acts = {
    nav: () => {
      closeProfMenu();
      // Snapshot before mutating filters so Back restores them.
      // Same-page clicks and pre-catalog clicks push nothing.
      if (!home && !["settings", "taste", "wrapped", "library", "history", "profile", "extensions", "downloads"].includes(el.dataset.to)) return;
      if (el.dataset.to !== view || el.dataset.genre) pushNav();
      if (el.dataset.to === "anime") animeBrowse = false;
      if (el.dataset.genre) { D.genres = new Set([el.dataset.genre]); D.q = ""; resetExplore(); }
      else if (VIEW_CAT[el.dataset.to] && D.genres.size) { D.genres.clear(); resetExplore(); }
      go(el.dataset.to, { push: false });
    },
    sidebar: () => { settings.collapsed = !settings.collapsed; saveSettings(); renderSide(); },
    back: () => goBack(),
    "studio-works": () => openWorks("studio", el.dataset.name),
    "person-works": () => openWorks("person", el.dataset.name),
    keys: () => shortcuts(),
    close: () => closeModal(),
    "welcome-lang": () => { settings.lang = el.dataset.v; saveSettings();
      applyLang(); renderSide(); renderTop(); render(); showWelcome(); },
    "welcome-guest": () => { settings.onboarded = true; saveSettings(); closeModal(); },
    "welcome-replay": () => showWelcome(),
    "home-retry": () => { homeFailedRails = 0; render(); refreshHome(); },
    "anime-retry": () => { animeRowsCache = null; animeDiscCache = null;
      animeSeasonState.items = []; animeSeasonState.page = 0;
      render(); loadAnimeDiscovery(); loadSeasonalAnime(); loadAnimeRows(); },
    "works-retry": () => { if (!worksCtx) return;
      worksCtx.items = null; worksCtx.failed = false; worksCtx.alternatives = [];
      render(); loadWorks(); },
    "works-person": () => { const n = el.dataset.name;
      if (n) openWorks("person", n, el.dataset.qid || null); },
    "offline-retry": () => { paintOfflineBar();
      if (navigator.onLine) refreshHome(); else toast(t("offline"), "alert"); },
    confirm: () => { closeModal(); confirmCb?.(); },
    spot: () => { spIdx = +el.dataset.i; const s = $("#spot"); if (s) { paintSpot(s); startSpot(); } },
    car: () => {
      // Edge arrows sit in .car-wrap beside the rail and header
      // arrows in .rh above it; both resolve through their section
      // (the old closest(.rh).nextElementSibling was null for the
      // edge arrows, so they were dead buttons).
      const car = el.closest("section,.sec")?.querySelector(".car,.cast");
      if (car) car.scrollBy({ left: (["ar","eg"].includes(settings.lang) ? -1 : 1) * +el.dataset.d * car.clientWidth * 0.8, behavior: reducedMotion() ? "auto" : "smooth" });
    },
    open: () => el.dataset.season != null
      ? openSeasonEntry(id, el.dataset.type, +el.dataset.season)
      : openDetails(id, el.dataset.type),
    watch: () => {
      e.stopPropagation(); closeTrailerModal();
      if (!item) return;
      // Season-entry card Play (data-season, no data-ep): play that
      // season, not the series' generic next episode.
      if (el.dataset.season != null && !el.dataset.ep)
        return playSeasonEntry(item, +el.dataset.season);
      if (el.dataset.season && currentItem?.id === item.id) {
        const ep = (currentItem.episodes || []).find((x) => x.season === +el.dataset.season && x.episode === +el.dataset.ep);
        if (ep) return autoPlay(currentItem, { ...ep, label: `S${ep.season} E${ep.episode}` },
          view === "watch" ? { mode: "watch" } : {});
      }
      const ep = parseEpLabel(item.episode_label);
      autoPlay(item, ep);
    },
    dscroll: () => document.getElementById(el.dataset.t)?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" }),
    epsort: () => { epDesc = !epDesc; const box = $("#episodes"); if (box && currentItem) box.innerHTML = episodesHtml(currentItem, selSeason, view === "watch" ? watchCtx?.episode : null); el.innerHTML = ic("rows") + (epDesc ? t("newestFirst") : t("oldestFirst")); },
    "ep-watched": () => {
      e.stopPropagation();
      if (!currentItem) return;
      const ep = (currentItem.episodes || []).find((x) => x.season === +el.dataset.season && x.episode === +el.dataset.ep);
      if (!ep) return;
      const on = toggleEpWatched(currentItem, ep);
      toast(on ? t("epWatchedToast") : t("epUnwatchedToast"), on ? "check" : "eyeOff");
    },
    "ep-fav": () => {
      e.stopPropagation();
      if (!currentItem) return;
      const ep = (currentItem.episodes || []).find((x) => x.season === +el.dataset.season && x.episode === +el.dataset.ep);
      if (!ep) return;
      const added = toggleFavEpisode(currentItem, ep);
      if (added === null) return;
      toast(added ? t("addedFavEp") : t("removedFavEp"), "heart");
      document.querySelectorAll('[data-a="ep-fav"]').forEach((b) => {
        if (+b.dataset.season === ep.season && +b.dataset.ep === ep.episode) {
          b.classList.toggle("on", added);
          b.setAttribute("aria-pressed", String(added));
          b.setAttribute("aria-label", added ? t("unfavEpisode") : t("favEpisode"));
          b.title = added ? t("unfavEpisode") : t("favEpisode");
        }
      });
    },
    "fav-ep-watch": () => {
      e.stopPropagation();
      const entry = visibleFavEpisodes().find((x) => x.key === el.dataset.key);
      if (!entry) return;
      const item = byId(entry.item.id) || entry.item;
      autoPlay(item, { ...entry.episode,
        label: `S${entry.episode.season} E${entry.episode.episode}` });
    },
    "fav-ep-open": () => {
      const entry = visibleFavEpisodes().find((x) => x.key === el.dataset.key);
      if (entry) openDetails(entry.item.id, entry.item.media_type || "series");
    },
    "fav-ep-remove": () => {
      e.stopPropagation();
      const entry = favEpisodes().find((x) => x.key === el.dataset.key);
      if (!entry) return;
      const added = toggleFavEpisode(entry.item, entry.episode);
      if (added === null) return;
      toast(t("removedFavEp"), "heart");
      el.closest(".fav-ep-row")?.remove();
    },
    "dl-season": () => { if (currentItem && selSeason != null) openSeasonDownloadDialog(currentItem, selSeason); },
    epdl: () => {
      e.stopPropagation();
      if (!currentItem) return;
      const ep = (currentItem.episodes || []).find((x) => x.season === +el.dataset.season && x.episode === +el.dataset.ep);
      if (ep) openDownloadDialog(currentItem, { ...ep, label: `S${ep.season} E${ep.episode}` });
    },
    dl: () => {
      e.stopPropagation();
      const it = currentItem?.id === id ? currentItem : item;
      if (!it) return;
      const ep = el.dataset.season && it.episodes
        ? (it.episodes || []).find((x) => x.season === +el.dataset.season && x.episode === +el.dataset.ep)
        : null;
      openDownloadDialog(it, ep ? { ...ep, label: `S${ep.season} E${ep.episode}` } : null);
    },
    "dl-play": () => { const d = downloadsList.find((x) => x.id === id); if (d) playDownload(d); },
    "dl-open-folder": async () => {
      try { await invoke("download_open_dir"); }
      catch (err) { toast(String(err), "alert"); } },
    "dl-copy-path": async () => {
      try { await navigator.clipboard.writeText(dlDirInfo?.path || "");
        toast(t("pathCopied"), "check"); }
      catch { toast(dlDirInfo?.path || "", "info"); } },
    "dl-pause-all": async () => {
      for (const d of downloadsList.filter((x) =>
          x.status === "downloading" || x.status === "queued")) {
        try { upsertDownload(await invoke("download_pause", { id: d.id })); }
        catch { /* keep pausing the rest */ }
      }
      paintDownloads(true); },
    "dl-resume-all": async () => {
      for (const d of downloadsList.filter((x) => x.status === "paused")) {
        try { upsertDownload(await invoke("download_resume", { id: d.id })); }
        catch { /* keep resuming the rest */ }
      }
      paintDownloads(true); },
    "dl-pause": async () => {
      try { upsertDownload(await invoke("download_pause", { id })); toast(t("dlPaused"), "pause"); }
      catch (err) { toast(String(err), "alert"); }
    },
    "dl-resume": async () => {
      const d = downloadsList.find((x) => x.id === id);
      // Failed/cancelled: re-hunt fresh servers (old signed URL is
      // dead). Paused: true resume of the partial file.
      if (d && (d.status === "failed" || d.status === "cancelled")) {
        const item = byId(d.item_id) || { id: d.item_id, title: d.title,
          media_type: d.media_type, poster_url: d.poster_url, genres: [] };
        const ep = d.season != null && d.episode != null
          ? { season: d.season, episode: d.episode, name: d.episode_name,
              label: d.episode_label || `S${d.season} E${d.episode}` } : null;
        return startDownload(item, ep, { retry: true });
      }
      try { upsertDownload(await invoke("download_resume", { id })); toast(t("dlResumed"), "download"); }
      catch (err) { toast(String(err), "alert"); }
    },
    "dl-cancel": async () => {
      try { upsertDownload(await invoke("download_cancel", { id })); toast(t("dlCancelled"), "x"); refreshDownloads(); }
      catch (err) { toast(String(err), "alert"); }
    },
    "dl-delete": () => confirmDlg(t("dlDeleteQ"), t("dlDeleteBody"), t("remove"), async () => {
      try {
        await invoke("download_delete", { id });
        downloadsList = downloadsList.filter((d) => d.id !== id);
        renderSide(); paintDownloads(true); toast(t("dlDeleted"), "trash");
      } catch (err) { toast(String(err), "alert"); }
    }),
    "dl-dir-save": () => {
      const dir = $("#dl-dir").value.trim() || null;
      if ((dlDirInfo?.custom ? dlDirInfo.path : null) === dir) { toast(t("saved")); return; }
      confirmDlg(t("dlFolderQ"), t("dlFolderQBody"), t("saveChanges"), async () => {
        try {
          dlDirInfo = await invoke("download_set_dir", { dir });
          toast(t("saved")); render();
        } catch (err) { toast(String(err), "alert"); }
      });
    },
    "dl-dir-clear": async () => {
      try { dlDirInfo = await invoke("download_set_dir", { dir: null }); render(); }
      catch (err) { toast(String(err), "alert"); }
    },
    trclose: () => closeTrailerModal(),
    episode: () => {
      if (!currentItem) return;
      const ep = (currentItem.episodes || []).find((x) => x.season === +el.dataset.season && x.episode === +el.dataset.ep);
      if (!ep) return;
      // Clicking the episode already playing on the watch page
      // just brings the player back into view, never restarts it.
      if (view === "watch" && playCtx?.session?.confirmed && !playerFailState
          && nowPlaying?.episode
          && nowPlaying.episode.season === ep.season
          && nowPlaying.episode.episode === ep.episode
          && normHistId(nowPlaying.item.id) === normHistId(currentItem.id)) {
        $("#watch-slot")?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
        return;
      }
      return autoPlay(currentItem, { ...ep, label: `S${ep.season} E${ep.episode}` },
        view === "watch" ? { mode: "watch" } : {});
    },
    stream: async () => {
      const st = streamPool[+el.dataset.i];
      if (!st?.url || !sourcesCtx) return;
      const { item, episode } = sourcesCtx;
      closeModal();
      // Just the video, in Mivo's player: a server page is an
      // extractor input. If extraction finds no direct stream,
      // that server does not play at all — no embed fallback.
      if (st.kind === "embed") {
        // The frame is up before the extractor is asked: the still and the
        // hairline cover the wait instead of an empty title page.
        warmShell(item, episode,
          view === "watch" ? "watch" : resolveOpenMode({}));
        const c = await extractDirect(st.url, st.source || st.name);
        if (!c) { paintPlayerFail(item, episode); return; }
        return playManualCandidate(item, episode,
          { ...c, source: st.source || st.name, title: st.title });
      }
      playManualCandidate(item, episode,
        await prepareAddonCandidate(st, st.source || st.name));
    },
    "stream-custom": () => {
      if (!sourcesCtx) return;
      const { item, episode } = sourcesCtx;
      closeModal();
      playManualCandidate(item, episode,
        { url: settings.streamUrl, kind: "direct",
          hls: /\.m3u8(\?|$)/i.test(settings.streamUrl),
          source: t("customStreamRow") });
    },
    "src-trailer": () => { if (sourcesCtx) { const it = sourcesCtx.item; closeModal(); openTrailerModal(it, null, { autoplay: true }); } },
    cand: () => { closeModal(); playCandidate(+el.dataset.i, { manual: true }); },
    "src-extensions": () => { closeModal(); go("extensions"); },
    "source-add": async () => {
      const url = $("#src-url").value.trim();
      if (!url || !invoke) return;
      el.disabled = true;
      try {
        const man = await invoke("get_manifest", { url });
        const resources = (man?.resources || []).map((r) => (typeof r === "string" ? r : r?.name));
        if (!man?.name || !resources.includes("stream")) throw new Error("invalid");
        const baseUrl = url.replace(/\/manifest\.json$/i, "").replace(/\/$/, "");
        const list = sourcesList().filter((x) => x.baseUrl !== baseUrl);
        list.push({ id: baseUrl, baseUrl, name: man.name, description: man.description || "",
          version: man.version || "", enabled: true });
        saveSources(list);
        toast(t("sourceAdded"), "puzzle");
        render();
      } catch {
        toast(t("invalidSource"), "alert");
        el.disabled = false;
      }
    },
    "provider-toggle": () => {
      const st = providerState();
      const names = String(id || "").split(",").filter(Boolean);
      const next = !names.some((n) => providerEnabled(n));
      for (const n of names) st[n] = next;
      st[id] = next;
      if (!safeSet("mivo-providers", st)) return;
      if (view === "settings" && el.classList.contains("toggle")) {
        el.classList.toggle("on", st[id]);
        el.setAttribute("aria-checked", String(st[id]));
      } else render();
    },
    "mega-run": () => runMegaProvider(),
    "repos-refresh": () => refreshRepositories(),
    "repo-show-all": () => {
      window.__extShowAll = window.__extShowAll || new Set();
      if (window.__extShowAll.has(id)) window.__extShowAll.delete(id);
      else window.__extShowAll.add(id);
      render();
    },
    "ext-toggle": () => {
      const st = extState(); st[id] = st[id] === false ? true : false;
      if (!safeSet("mivo-ext-state", st)) return;
      if (id === "MegaProvider" && st[id]) { render(); runMegaProvider(); return; }
      render();
    },
    "repo-add": async () => {
      const url = $("#repo-url").value.trim();
      if (!url || !invoke) return;
      el.disabled = true;
      try {
        const fetched = await invoke("fetch_repository", { url });
        if (!fetched?.plugins) throw new Error("invalid");
        fetched.plugins = fetched.plugins.map(trimPlugin);
        const prev = reposList().find((x) =>
          normRepoUrl(x.url) === normRepoUrl(fetched.url));
        const repo = ORCH?.mergeRepositoryRefresh
          ? ORCH.mergeRepositoryRefresh(prev, fetched) : fetched;
        if (repo.status === "error" && !prev) throw new Error("invalid");
        saveRepos([...reposList().filter((x) =>
          normRepoUrl(x.url) !== normRepoUrl(repo.url)), repo]);
        try { localStorage.setItem("mivo-repos-removed", JSON.stringify(
          store("mivo-repos-removed", []).filter((u) =>
            normRepoUrl(u) !== normRepoUrl(repo.url)))); } catch { /* ignore */ }
        toast(t("repoAdded"), "puzzle");
        render();
      } catch {
        toast(t("invalidRepo"), "alert");
        el.disabled = false;
      }
    },
    "repo-toggle": () => {
      saveRepos(reposList().map((r) => normRepoUrl(r.url) === normRepoUrl(id)
        ? { ...r, enabled: r.enabled === false } : r));
      render();
    },
    "repo-remove": () => {
      saveRepos(reposList().filter((x) => x.url !== id));
      try { const rm = store("mivo-repos-removed", []);
        if (!rm.includes(id)) localStorage.setItem("mivo-repos-removed",
          JSON.stringify([...rm, id].slice(-60))); } catch { /* ignore */ }
      toast(t("repoRemoved"), "trash");
      render();
    },
    "source-toggle": () => {
      saveSources(sourcesList().map((x) => x.id === id ? { ...x, enabled: !x.enabled } : x));
      render();
    },
    "source-remove": () => {
      saveSources(sourcesList().filter((x) => x.id !== id));
      toast(t("sourceRemoved"), "trash");
      render();
    },
    wl: () => {
      e.stopPropagation();
      if (!item) return;
      const added = toggleStore("mivo-list", item);
      if (added === null) return;
      toast(added ? t("addedLib") : t("removedLib"), "bookmark");
      syncToggleButtons("wl", item.id, added);
      if (!added) dropLibraryCard(item.id);
    },
    fav: () => {
      if (!item) return;
      const added = toggleStore("mivo-favs", item);
      if (added === null) return;
      toast(added ? t("addedFav") : t("removedFav"), "heart");
      syncToggleButtons("fav", item.id, added);
      if (!added) dropLibraryCard(item.id, ["favorites"]);
    },
    watched: () => {
      e.stopPropagation();
      if (!item) return;
      const added = toggleWatched(item);
      if (added === null) return;
      toast(added ? t("addedWatched") : t("removedWatched"), "eye");
      syncToggleButtons("watched", item.id, added);
      if (added) { syncToggleButtons("wl", item.id, false); syncToggleButtons("notint", item.id, false);
        dropLibraryCard(item.id, ["watchlist", "mylist", "notint"]); }
      else if (view === "library" && libTab === "watched") dropLibraryCard(item.id, ["watched"]);
    },
    notint: () => {
      e.stopPropagation();
      if (!item) return;
      const added = toggleNotInt(item);
      if (added === null) return;
      toast(added ? t("addedNotInt") : t("removedNotInt"), "eyeOff");
      syncToggleButtons("notint", item.id, added);
      if (added) {
        syncToggleButtons("wl", item.id, false);
        // Hide it right here (Home/Discover/Library overview), in place.
        if (!(view === "library" && libTab === "notint") && view !== "details") dropCards(item.id);
        else dropLibraryCard(item.id, ["watchlist", "mylist"]);
      } else dropLibraryCard(item.id, ["notint"]);
    },
    "char-fav": () => {
      e.stopPropagation();
      const name = el.dataset.name;
      const work = byId(id) || currentItem;
      if (!name || !work) return;
      const photo = castPhotoCache[name]
        || el.closest(".cm, .char-card, .char-modal")?.querySelector(".cav img")?.src || null;
      const added = toggleFavChar(name, work, photo, el.dataset.character || null);
      toast(added ? t("addedChar") : t("removedChar"), "heart");
      document.querySelectorAll('[data-a="char-fav"]').forEach((b) => {
        if (b.dataset.name === name && normHistId(b.dataset.id) === normHistId(id)) {
          b.classList.toggle("on", added);
          b.setAttribute("aria-pressed", String(added));
        }
      });
      // Favorite-character cards only exist in Library/Profile lists
      // (Details cast uses .cm), so dropping is always right there.
      if (!added) el.closest(".char-card")?.remove();
    },
    "char-open": () => openCharModal(el.dataset.name, id, el.dataset.character || null, +el.dataset.idx),
    "cast-all": () => { const it = byId(id) || currentItem; const list = CAST_LISTS.get(normHistId(id)) || [];
      if (it && list.length) modal(`<div class="char-all"><h3>${t("castCrew")} · ${esc(it.title)}</h3><div class="cast-grid">${castCardsHtml(list, it)}</div></div>`, true); },
    "anime-ep": () => {
      e.stopPropagation();
      const it = ANIME_EP_ITEMS.get(normHistId(id)) || byId(id);
      if (!it) return;
      const ep = (it.episodes || []).find((x) => x.season === +el.dataset.season && x.episode === +el.dataset.ep)
        || { season: +el.dataset.season, episode: +el.dataset.ep };
      autoPlay(it, { ...ep, label: `S${ep.season} E${ep.episode}` });
    },
    "char-work": () => { closeModal(); openDetails(id, el.dataset.type); },
    cat: () => {
      // Switch page with the tab so title/sidebar stay in sync and
      // the render preset can never override the choice. Back
      // returns to the previous tab with its filters/scroll.
      if (el.dataset.k === D.cat) return;
      pushNav();
      D.cat = el.dataset.k; view = CAT_VIEW[D.cat] || "discover";
      pendingScrollRestore = 0;
      resetExplore(); render(); loadMore();
    },
    genre: () => { const g = el.dataset.g; D.genres.has(g) ? D.genres.delete(g) : D.genres.add(g); el.classList.toggle("on"); resetExplore(); paintResults(); loadMore(); },
    view: () => { D.mode = el.dataset.k; render(); },
    reset: () => { D.q = ""; D.genres.clear(); D.year = "any"; D.rating = 0; D.sort = "pop";
      D.aGenre = ""; D.aFormat = D.aStatus = D.aSeason = D.aStudio = D.aEps = "any";
      resetExplore(); render(); loadMore(); },
    "anime-genre": () => { D.aGenre = el.dataset.g || ""; render().then(() => loadAnimeGenre(D.aGenre)); },
    "anime-lib": () => { animeLibTab = el.dataset.k;
      const box = $("#anime-library"); if (box) { box.innerHTML = animeLibraryHtml(); scheduleArtwork(box); } },
    lib: () => { libTab = el.dataset.k; render(); },
    rmhist: () => {
      // Rows are per-episode: remove only this episode's row,
      // matched by normalized identity (legacy label formats and
      // decorated ids included), and drop its resume point too.
      const ep = el.dataset.ep || "";
      const key = histKeyOf(id, ep);
      safeSet("mivo-history", historyList().filter((h) =>
        histKey(h) !== key));
      const prog = { ...progressStore() };
      if (prog[key]) { delete prog[key]; writeProgress(prog); }
      toast(t("removedHist"), "x"); render();
    },
    clearhist: () => confirmDlg(t("clearHistQ"), t("clearHistBody"), t("clearHistory"), () => {
      clearHistoryData(); toast(t("histCleared"), "trash"); render();
    }),
    sec: () => { setSec = el.dataset.k; setQ = ""; render(); },
    "anime-season": () => { animeSeasonSel = { ...animeSeasonSel, season: el.dataset.k }; loadSeasonalAnime(); },
    "anime-season-shift": () => { animeSeasonSel = shiftAnimeSeason(animeSeasonSel, +el.dataset.d); loadSeasonalAnime(); },
    "anime-season-year": () => { animeSeasonSel = { ...animeSeasonSel, year: animeSeasonSel.year + (+el.dataset.d) }; loadSeasonalAnime(); },
    "anime-season-now": () => { animeSeasonSel = currentAnimeSeason(); loadSeasonalAnime(); },
    // Anime home <-> browse. The home is the section's landing page; the
    // old search/filter/grid page is one click away from every rail.
    "anime-browse": () => { animeBrowse = el.dataset.v === "1"; go("anime"); },
    "anime-genre-open": () => { D.aGenre = el.dataset.g; animeBrowse = true;
      resetExplore(); go("anime"); loadAnimeGenre(D.aGenre); },
    "anime-season-more": () => loadSeasonalAnime(true),
    "overview-toggle": () => { const p = el.previousElementSibling;
      const open = el.getAttribute("aria-expanded") === "true";
      if (p) p.textContent = open ? p.dataset.short : p.dataset.full;
      el.setAttribute("aria-expanded", String(!open));
      el.textContent = open ? t("readMore") : t("showLess"); },
    "home-season-all": () => { animeSeasonSel = currentAnimeSeason(); animeBrowse = true; go("anime");
      requestAnimationFrame(() => $("#anime-seasonal")?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth" })); },
    "season-page": () => {
      if (!currentItem || el.disabled) return;
      navDir = "fwd";
      pushNav();
      selSeason = +el.dataset.k;
      seasonPage = { id: currentItem.id, season: selSeason };
      view = "season";
      pendingScrollRestore = 0;
      render();
    },
    season: () => {
      selSeason = +el.dataset.k;
      if (view === "watch" && watchCtx) watchCtx.season = selSeason;
      $$("#seasons button[data-k]").forEach((b) => {
        b.classList.toggle("on", +b.dataset.k === selSeason);
        b.setAttribute("aria-pressed", String(+b.dataset.k === selSeason));
      });
      revealSeasonSelector();
      if (currentItem) $$(".ep-count").forEach((cnt) => {
        cnt.textContent = t("episodesCount")((currentItem.episodes || []).filter((x) => x.season === selSeason).length);
      });
      const box = $("#episodes");
      if (box && currentItem) box.innerHTML = episodesHtml(currentItem, selSeason,
        view === "watch" ? watchCtx?.episode : null);
    },
    "season-scroll": () => {
      const row = $("#seasons");
      if (!row) return;
      const rtl = document.documentElement.dir === "rtl";
      row.scrollBy({ left: (+el.dataset.d) * (rtl ? -1 : 1)
        * Math.max(160, row.clientWidth * 0.8), behavior: reducedMotion() ? "auto" : "smooth" });
      setTimeout(syncSeasonArrows, 350);
    },
    trailer: () => { if (item) openTrailerModal(
      item?.trailer_youtube_id ? item : currentItem, null, { autoplay: true }); },
    "trailer-play": () => playTrailerInModal(),
    "theme-play": () => {
      const th = detailsThemes.itemId === currentItem?.id
        ? detailsThemes.themes[+el.dataset.i] : null;
      if (!th || !currentItem) return;
      openTrailerModal(currentItem, { url: th.url,
        label: themeLabel(th),
        title: `${themeLabel(th)}${th.version ? " v" + th.version : ""} · ${currentItem.title}`,
        subtitle: [th.song, th.artists,
          th.episodes ? `Ep ${th.episodes}` : null,
          th.resolution ? th.resolution + "p" : null]
          .filter(Boolean).join(" · "),
        thumb: currentItem.backdrop_url || currentItem.poster_url || null },
        { autoplay: true });
    },
    "season-trailer": () => { if (currentItem && el.dataset.yt)
      openTrailerModal({ ...currentItem,
        title: `${currentItem.title} · ${t("season")(seasonPage?.season ?? selSeason ?? "")}`,
        trailer_youtube_id: el.dataset.yt }, null, { autoplay: true }); },
    lang: () => { settings.lang = el.dataset.v; saveSettings(); applyLang(); render(); },
    "stream-save": () => {
      settings.streamUrl = $("#stream-url").value.trim(); saveSettings(); toast(t("saved"));
    },
    "stream-clear": () => { $("#stream-url").value = ""; settings.streamUrl = ""; saveSettings(); },
    "os-save": () => {
      settings.osApiKey = $("#os-key").value.trim(); saveSettings(); toast(t("saved"));
    },
    "wyzie-save": () => {
      settings.wyzieKey = $("#wyzie-key").value.trim(); saveSettings(); toast(t("saved"));
    },
    // A real answer instead of a promise: one Arabic search for a
    // film everyone has a subtitle for, so the key is proven here
    // and not inside a play the user has to sit through.
    "wyzie-test": () => {
      settings.wyzieKey = $("#wyzie-key").value.trim(); saveSettings();
      if (!settings.wyzieKey) { toast(t("subNoKey"), "alert"); return; }
      toast(t("subKeyTesting"));
      invoke("search_subtitles_wyzie", { apiKey: settings.wyzieKey,
        imdbId: "tt0111161", season: null, episode: null, language: "ar" })
        .then((rows) => toast(rows?.length ? t("subKeyOk")(rows.length)
          : t("subKeyEmpty"), rows?.length ? "check" : "alert"))
        .catch((err) => toast(String(err), "alert"));
    },
    "stream-test": () => {
      settings.streamUrl = $("#stream-url").value.trim(); saveSettings();
      openPlayer({ id: "__test__", title: t("testStream"), media_type: "movie" });
    },
    // v1.6.9: avatar opens the menu (Profile + the sections that
    // left the pill); Profile itself is the first menu item.
    cc: () => {
      closeProfMenu();
      ccOpen = !ccOpen;
      const m = $("#cc-menu"); if (m) m.hidden = !ccOpen;
      el.setAttribute("aria-expanded", String(ccOpen));
      if (ccOpen) m?.querySelector("button")?.focus();
    },
    prof: () => {
      closeCc();
      profMenuOpen = !profMenuOpen;
      const m = $("#prof-menu"); if (m) m.hidden = !profMenuOpen;
      el.setAttribute("aria-expanded", String(profMenuOpen));
      if (profMenuOpen) m?.querySelector("button")?.focus();
    },
    dgenre: () => {
      pushNav();
      D.cat = "all"; D.q = ""; D.genres = new Set([el.dataset.g]);
      resetExplore(); go("discover", { push: false });
    },
    "wrapped-month": () => {
      wrappedOff = Math.min(0, wrappedOff + (+el.dataset.d || 0));
      render();
    },
    "wrapped-copy": () => copyWrapped(),
    "wrapped-png": () => downloadWrappedPng(),
    "google-save": () => {
      if ($("#g-client-id")) settings.googleClientId = $("#g-client-id").value.trim();
      if ($("#g-client-secret")) settings.googleClientSecret = $("#g-client-secret").value.trim();
      saveSettings(); toast(t("saved"));
    },
    "google-console": async () => {
      try { await invoke?.("open_external", { url: "https://console.cloud.google.com/apis/credentials" }); }
      catch (e) { toast(String(e), "alert"); }
    },
    "ext-open": async () => {
      try { await invoke?.("open_external", { url: el.dataset.url }); }
      catch (e) { toast(String(e), "alert"); }
    },
    "google-open": async () => {
      try { await invoke?.("open_external", { url: el.dataset.url }); }
      catch (e) { toast(String(e), "alert"); }
    },
    "check-updates": () => checkForUpdates(),
    "update-now": () => { closeProfMenu(); downloadAndInstallUpdate(); },
    "update-skip": () => {
      try { localStorage.setItem("mivo-update-skip", updateState.info?.latest_version || ""); } catch { /* quota */ }
      closeModal(); syncUpdateBadge(); renderTop();
    },
    "update-install": async () => {
      try { await invoke?.("install_update", { path: updateInstallerPath }); }
      catch (e) { toast(String(e), "alert"); }
    },
    "google-import": () => {
      const raw = $("#g-json").value.trim();
      let id = "", secret = "";
      try {
        const j = JSON.parse(raw);
        const c = j.installed || j.web || j;
        id = (c.client_id || "").trim(); secret = (c.client_secret || "").trim();
      } catch {
        const m = raw.match(/[\w-]+\.apps\.googleusercontent\.com/);
        if (m) id = m[0];
      }
      if (!id) { toast(t("gImportFail"), "alert"); return; }
      settings.googleClientId = id;
      if (secret) settings.googleClientSecret = secret;
      saveSettings();
      $("#g-client-id").value = id;
      if (secret) $("#g-client-secret").value = secret;
      $("#g-json").value = "";
      toast(t("gImported"), "check");
    },
    "google-advanced": () => { gAdv = !gAdv; render(); },
    "google-signin": async () => {
      const root = $("#modal") || document;
      const idEl = $("#g-client-id", root), secEl = $("#g-client-secret", root);
      if (idEl && secEl) {
        settings.googleClientId = idEl.value.trim();
        settings.googleClientSecret = secEl.value.trim();
        saveSettings();
      }
      if (!invoke) { toast(t("needApp"), "alert"); return; }
      const btn = $("#g-signin", root), st = $("#g-status", root);
      if (btn) btn.disabled = true;
      if (st) st.textContent = t("signingIn");
      try {
        const r = await invoke("google_sign_in", googleCreds());
        // Rust stored the refresh token in the Credential Manager;
        // no token ever reaches localStorage (v1.4.5).
        if (r.token_stored === false)
          throw new Error("Google session could not be stored");
        const account = { subject: r.subject, name: r.name,
          email: r.email, picture: r.picture,
          expiresAt: Date.now() + (r.expires_in || 3600) * 1000 };
        if (!activateGoogleLibrary(account)) {
          // No half sign-in: a stored token with the wrong library
          // namespace active would sync the wrong lists.
          try { await invoke("google_token_delete"); } catch { /* gone */ }
          throw new Error("Could not switch the local library");
        }
        if (!saveGoogleAccount(account))
          toast(t("storageFull"), "alert");
        settings.onboarded = true; saveSettings();
        // Reconnect (v1.8.26 item 1): same handler re-mints the
        // token with the drive.appdata scope; same account keeps
        // its library namespace (activateGoogleLibrary above).
        logEvent("google-reconnect scope=drive.appdata account="
          + (account.subject ? "subject" : "email"));
        toast(t("signedInAs"), "check");
        closeModal(); renderTop(); render();
        googleSync(true).then(() => render());
      } catch (e) {
        // Cancelled/failed sign-in must not complete onboarding:
        // persist onboarded:false explicitly so the welcome
        // returns next launch instead of vanishing forever.
        if (!settings.onboarded) saveSettings();
        if (st) st.textContent = `${t("signInFail")}: ${e}`;
        if (btn) btn.disabled = false;
      }
    },
    "google-sync": async () => { await googleSync(true); render(); },
    "google-signout": async () => {
      // Swap the library namespace FIRST: deleting the token while
      // the Google library is still active left it visible (and
      // syncable) under a signed-out profile if the swap failed.
      const account = googleAccount();
      if (!activateLibraryNamespace("anonymous")) {
        toast(t("storageFull"), "alert"); return;
      }
      try { await invoke?.("google_token_delete"); }
      catch (e) {
        if (account) activateGoogleLibrary(account); // roll back
        toast(`${t("syncFail")}: ${e}`, "alert"); return;
      }
      if (!saveGoogleAccount(null)) toast(t("storageFull"), "alert");
      toast(t("signedOut"), "check"); renderTop(); render(); },
    pclose: () => backFromPlayer(),
    psources: () => { if (playCtx) openCandidateSheet(); },
    // Manual retry after every server failed: a fresh session and
    // a fresh hunt (explicit user action, so the attempt budget
    // and the one automatic fresh hunt both reset).
    pretry: () => {
      if (!playCtx) return;
      playCtx.retriedFresh = false;
      playCtx.identityRetry = true;
      playCtx.terminalRecorded = false;
      playCtx.terminalLogged = false;
      terminalWorks.delete(workKey(playCtx.item, playCtx.episode));
      playCtx.session = newPlaySession(playCtx.item, playCtx.episode);
      // Retry must look alive at once: warm shell (still + hairline)
      // replaces the failure box while the fresh hunt runs.
      closePlayer(true);
      warmShell(playCtx.item, playCtx.episode, playCtx.mode);
      playCandidate(playCtx.candidates.length,
        { noSeamless: true, manual: true });
    },
    "bm-play": () => {
      const b = bookmarksList().find((x) => x.id === id);
      if (b) playBookmark(b);
    },
    "bm-del": () => {
      e.stopPropagation();
      saveBookmarks(bookmarksList().filter((x) => x.id !== id));
      toast(t("bookmarkDeleted"), "trash");
      render();
    },
    "bm-save": () => {
      if (!pendingBookmark) return closeModal();
      const note = $("#bm-note")?.value.trim() || "";
      const { resume, ...bm } = pendingBookmark;
      pendingBookmark = null;
      saveBookmarks([{ ...bm, note }, ...bookmarksList()]);
      closeModal();
      toast(t("bookmarkSaved"), "bookmark");
      if (view === "library" || view === "details") render();
      resume?.();
    },
    "bm-cancel": () => {
      const resume = pendingBookmark?.resume;
      pendingBookmark = null;
      closeModal();
      resume?.();
    },
    "set-toggle": () => {
      const k = el.dataset.k;
      settings[k] = !settings[k];
      saveSettings();
      uiCue(settings[k] ? "toggle" : "toggleOff");
      for (const copy of $$(`[data-a="set-toggle"][data-k="${k}"]`)) {
        copy.classList.toggle("on", settings[k]);
        copy.setAttribute("aria-checked", String(settings[k]));
      }
      logEvent(`setting ${k} = ${settings[k]}`);
      if (k === "collapsed") renderSide();
      if (k === "contentFilter") {
        if (settings[k]) {
          for (const g of [...D.genres])
            if (!allowedContent({ genres: [g] })) D.genres.delete(g);
          if (D.aGenre && !allowedContent({ genres: [D.aGenre] }))
            D.aGenre = "";
          resetExplore();
          abandonBackgroundHunts();
          if (trailerModalItem && !allowedContent(trailerModalItem))
            closeTrailerModal();
          if (modalItem && !allowedContent(modalItem)) closeModal();
          if (currentItem && !allowedContent(currentItem)
              && ["details", "season"].includes(view)) {
            view = "home"; pendingScrollRestore = 0;
          }
          if (nowPlaying?.item && !allowedContent(nowPlaying.item))
            closePlayer();
        }
        renderSide();
        toast(t("contentFilter") + ": " + (settings[k] ? "✓" : "✕"),
          "shield");
      }
      if (k === "autoCheckUpdates") {
        if (!settings[k]) {
          clearTimeout(updateRecheckTimer);
          clearTimeout(updatePromptTimer);
        } else scheduleUpdateRecheck(6 * 60 * 60 * 1000);
      }
      if (k === "audio8d") applyAudio8dToPlayer();
      if (k === "gamepad" && settings[k]) startGamepadNav();
      if (k === "notifyNewEpisodes" && settings[k]) checkNewEpisodes(false);
      if (k === "gpuAccel") {
        // Persisted as a flag file Rust reads before creating the
        // webview (localStorage is not readable that early).
        invoke?.("set_gpu_pref", { enabled: !!settings[k] }).catch(() => {});
        toast(t("gpuRestart"));
      }
    },
    "theme-apply": () => {
      settings.theme = el.dataset.v; themePreviewId = null;
      document.querySelector("#theme-preview-bar")?.remove();
      saveSettings(); applyAppearance(); toast(t("themeApplied")); render();
    },
    "theme-preview": () => {
      themePreviewId = el.dataset.v; applyAppearance();
      document.querySelector("#theme-preview-bar")?.remove();
      const bar = document.createElement("div");
      bar.id = "theme-preview-bar";
      bar.innerHTML = `<span>${t("themePreviewing")}: ${esc(currentTheme().name)}</span>
        <button class="btn p" data-a="theme-apply" data-v="${esc(el.dataset.v)}">${t("themeApply")}</button>
        <button class="btn s" data-a="theme-preview-cancel">${t("themeCancel")}</button>`;
      document.body.appendChild(bar);
    },
    "theme-preview-cancel": () => {
      themePreviewId = null;
      document.querySelector("#theme-preview-bar")?.remove();
      applyAppearance(); render();
    },
    "theme-reset": () => {
      settings.themeRadius = "theme"; settings.themeFont = "theme";
      settings.themeScale = 100; settings.themeAnim = "theme";
      settings.themeBg = "theme"; settings.themeContrast = "theme";
      settings.accentCustom = false;
      saveSettings(); applyAppearance(); render();
    },
    "theme-export": () => {
      const th = currentTheme();
      downloadJson("mivo-theme-" + th.id + ".json", {
        app: "mivo", kind: "theme", version: 1,
        id: th.custom ? th.id : th.id + "-copy", name: th.name,
        kind: th.kind, font: th.font, radius: th.radius,
        tokens: th.tokens });
    },
    "theme-import": () => document.querySelector("#theme-import-file")?.click(),
    "set-seg": () => {
      const k = el.dataset.k;
      settings[k] = el.dataset.v;
      saveSettings();
      logEvent(`setting ${k} = ${settings[k]}`);
      if (k === "lang") { applyLang(); render(); return; }
      if (k === "accent") { settings.accentMigrated = true;
        settings.accentCustom = true; saveSettings(); }
      if (k === "themeScale") settings.themeScale = +el.dataset.v;
      applyAppearance({ windowIcon: k === "accent" });
      el.parentElement?.querySelectorAll("[data-a='set-seg']").forEach((b) => {
        const on = b.dataset.v === String(settings[k]);
        b.classList.toggle("on", on);
        b.setAttribute("aria-pressed", String(on));
      });
    },
    "set-subcolor": () => {
      settings.subStyle = { ...subStyle(), color: el.dataset.v };
      saveSettings();
      const c = $("#set-sub-color"); if (c) c.value = el.dataset.v;
      paintSetSubPreview();
      el.parentElement?.querySelectorAll("[data-a='set-subcolor']").forEach((b) =>
        b.classList.toggle("on", b.dataset.v === el.dataset.v));
    },
    "set-discard": () => render(),
    "set-restore": () => {
      const sec = el.dataset.k;
      confirmDlg(t("restoreQ"), t("restoreBody"), t("restoreDefaults"), () => {
        for (const k of SECTION_KEYS[sec] || [])
          settings[k] = k === "subStyle"
            ? { ...SETTINGS_DEFAULTS.subStyle } : SETTINGS_DEFAULTS[k];
        saveSettings(); applyLang(); applyAppearance(); renderSide();
        invoke?.("set_gpu_pref", { enabled: !!settings.gpuAccel })
          .catch(() => {});
        toast(t("restored")); render();
      });
    },
    "set-reset-all": () => confirmDlg(t("resetAllQ"), t("resetAllBody"),
      t("restoreDefaults"), () => {
        // Local-only reset: no Rust settings invoke of any kind
        // (v0.6.9); saveSettings() writes localStorage only.
        Object.assign(settings,
          { ...SETTINGS_DEFAULTS, subStyle: { ...SETTINGS_DEFAULTS.subStyle } });
        settings.subStyle = { ...SETTINGS_DEFAULTS.subStyle, ...(settings.subStyle || {}) };
// One-time migration: older builds persisted a non-crimson accent
// (blue gem/logo in screenshot) before crimson became the default.
// Force crimson once; explicit picker choices after this stick.
if (!settings.accentMigrated) { settings.accent = "crimson"; settings.accentMigrated = true; }
        saveSettings(); applyLang(); applyAppearance(); renderSide();
        invoke?.("set_gpu_pref", { enabled: !!settings.gpuAccel })
          .catch(() => {});
        toast(t("restored")); render();
      }),
    "set-export-data": () => { exportLibraryData(); toast(t("saved"), "download"); },
    "set-export-settings": () => { exportSettingsData(); toast(t("saved"), "download"); },
    "set-import-data": () => { const f = $("#set-import-file"); f.dataset.kind = "library"; f.click(); },
    "set-import-settings": () => { const f = $("#set-import-file"); f.dataset.kind = "settings"; f.click(); },
    "set-clear-library": () => confirmDlg(t("clearLibraryQ"), t("clearLibraryBody"),
      t("clear"), () => {
        // Complete clear: every library key (lists, history,
        // watchlog, progress, bookmarks, anime/status), with
        // tombstones so sync cannot resurrect any of it.
        tombstoneSyncIds();
        for (const k of LIBRARY_KEYS) {
          if (k === "mivo-tombstones") continue;
          try { localStorage.removeItem(k); } catch { /* quota */ }
        }
        progressCache = null;
        watchedCache.refs = null;
        toast(t("libraryCleared"), "trash"); render();
      }),
    "set-clear-history": () => confirmDlg(t("clearDataQ"), t("clearHistoryDataBody"),
      t("clear"), () => { clearHistoryData(); toast(t("dataCleared"), "trash"); render(); }),
    "set-clear-cache": () => confirmDlg(t("clearDataQ"), t("cacheSizeBody"),
      t("clearCache"), () => { clearSourceCache(); toast(t("cacheCleared"), "trash"); render(); }),
    "set-export-evidence": async () => {
      try {
        const dir = dlDirInfo?.path
          || (await invoke("download_get_dir").catch(() => null))?.path;
        if (!dir) { toast(t("exportEvidenceFail"), "alert"); return; }
        const ring = (() => {
          try { return JSON.parse(localStorage.getItem("mivo-ttff") || "[]"); }
          catch { return []; }
        })();
        const summary = ORCH?.evidenceExportSummary
          ? ORCH.evidenceExportSummary({ brandRecords: window.__mivoBrandEvidence || [],
              ttffSamples: ring, now: Date.now() })
          : { ttff: null, brand: { records: [] } };
        const out = await invoke("export_brand_evidence",
          { dest: dir, summary: JSON.stringify(summary) });
        toast(t("exportEvidenceDone")(out), "check");
      } catch { toast(t("exportEvidenceFail"), "alert"); }
    },
    "set-copy-logs": async () => {
      const text = mivoLog.join("\n") || "(empty)";
      try { await navigator.clipboard.writeText(text); toast(t("logsCopied"), "copy"); }
      catch { toast(t("copyFail"), "alert"); }
    },
    "set-check-ep": () => checkNewEpisodes(true),
    "nav-downloads": () => go("downloads"),
    "nav-extensions": () => go("extensions"),
    psettings: () => { pushNav(); closePlayer(false, { noNav: true }); setSec = "playback"; setQ = ""; go("settings", { push: false }); },
    retry: () => load(),
  };
  const contentActs = new Set(["open", "watch", "dl", "epdl",
    "dl-season", "trailer", "season-trailer", "episode", "anime-ep",
    "char-open", "cast-all", "char-work"]);
  if (contentActs.has(a) && item && !allowedContent(item)) {
    e.preventDefault(); e.stopPropagation(); blockedContentToast(); return;
  }
  if (acts[a]) {
    if (a !== "watch" && a !== "wl") e.preventDefault();
    try {
      const r = acts[a]();
      if (r && typeof r.catch === "function")
        r.catch((err) => { errorDiagnostic("action", err);
          toast(t("actionFail") || "Something went wrong", "alert"); });
    } catch (err) {
      errorDiagnostic("action", err);
      toast(t("actionFail") || "Something went wrong", "alert");
    }
  }
});
document.addEventListener("dragover", (e) => { if (e.target.id === "g-json") e.preventDefault(); });
document.addEventListener("drop", async (e) => {
  if (e.target.id !== "g-json") return;
  e.preventDefault();
  const f = e.dataTransfer?.files?.[0];
  if (f) e.target.value = await f.text();
});
document.addEventListener("change", async (e) => {
  if (e.target.id === "theme-import-file") {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      if (f.size > 65536) throw new Error("too large");
      const j = JSON.parse(await f.text());
      const v = ORCH.validateTheme(j?.kind === "theme" ? j : j);
      if (!v.ok) throw new Error(v.error);
      settings.themeCustom = JSON.stringify(v.theme);
      settings.theme = "custom"; themePreviewId = null;
      saveSettings(); applyAppearance();
      toast(t("themeImported")); render();
    } catch { toast(t("themeImportFail"), "alert"); }
    return;
  }
  if (e.target.id === "set-import-file") {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      if (f.size > 262144) throw new Error("too large");
      const j = JSON.parse(await f.text());
      if (e.target.dataset.kind === "settings") {
        importSettingsData(j); toast(t("settingsImported"));
      } else {
        toast(t("importDone")(importLibraryData(j)));
      }
      render();
    } catch { toast(t("importFail"), "alert"); }
    return;
  }
  if (e.target.id === "set-sub-color") {
    settings.subStyle = { ...subStyle(), color: e.target.value };
    saveSettings(); paintSetSubPreview();
    return;
  }
  const el = e.target.closest("[data-a]");
  if (!el) return;
  if (el.dataset.a === "sel2") { D[el.dataset.k] = el.dataset.k === "rating" ? +el.value : el.value; paintResults(); }
  if (el.dataset.a === "anime-season-filter") { animeSeasonFilter[el.dataset.k] = el.value; const b = $("#anime-seasonal"); if (b) paintSeasonalAnime(b); }
  if ((el.dataset.a === "work-status" || el.dataset.a === "anime-lib-status")
      && currentItem && allowedContent(currentItem)) {
    setWorkStatus(currentItem, el.value || "");
    toast(el.value === "completed" ? t("watchedList")
      : el.value ? t("al" + el.value[0].toUpperCase() + el.value.slice(1)) : t("alNone")); }
  if (el.dataset.a === "set-sel") {
    settings[el.dataset.k] = el.dataset.type === "num" ? +el.value : el.value;
    saveSettings();
    logEvent(`setting ${el.dataset.k} = ${settings[el.dataset.k]}`);
    if (el.dataset.k === "reducedMotion" || el.dataset.k === "themeFont")
      applyAppearance();
    if (el.dataset.k === "lang") { applyLang(); render(); }
  }
  if (el.dataset.a === "sel") { settings[el.dataset.k] = ["spoilers","fullscreenOnPlay","smartDownloads","deleteWatched","skipIntro","autoplayNext"].includes(el.dataset.k) ? el.value === "on" : el.value; saveSettings(); }
});
function paintSetSubPreview() {
  const prev = $("#set-subprev");
  if (!prev) return;
  const st = subStyle();
  prev.style.setProperty("--sub-size", st.size / 100);
  prev.style.setProperty("--sub-color", st.color);
  prev.style.setProperty("--sub-bg", st.bg / 100);
}
document.addEventListener("input", (e) => {
  const el = e.target;
  if (el.dataset?.a === "anime-season-query") {
    animeSeasonFilter.query = el.value;
    clearTimeout(window.__seasonQT);
    window.__seasonQT = setTimeout(() => {
      const b = $("#anime-seasonal"); if (!b) return;
      const pos = el.selectionStart; paintSeasonalAnime(b);
      const nq = b.querySelector(".season-q");
      if (nq) { nq.focus(); try { nq.setSelectionRange(pos, pos); } catch { /* search */ } }
    }, 180);
    return;
  }
  if (el.id === "set-q") {
    setQ = el.value;
    const pos = el.selectionStart;
    // Debounced like the extensions search: a full settings repaint
    // per keystroke made typing stutter on old hardware.
    clearTimeout(window.__setQT);
    window.__setQT = setTimeout(() => {
      if (view !== "settings") return;
      render().then(() => {
        const nq = $("#set-q");
        if (nq) { nq.focus(); try { nq.setSelectionRange(pos, pos); } catch { /* search type */ } }
      });
    }, 220);
    return;
  }
  if (el.dataset?.a === "set-range") {
    settings[el.dataset.k] = +el.value;
    saveSettings();
    $$(`[data-val-for="${el.dataset.k}"]`).forEach((b) =>
      b.textContent = fmtSetVal(+el.value, el.dataset.fmt));
    $$(`input[data-a="set-range"][data-k="${el.dataset.k}"]`).forEach((r) => {
      if (r !== el) r.value = el.value;
    });
    if (el.dataset.k === "audio8dIntensity") applyAudio8dToPlayer();
  }
  if (el.dataset?.a === "set-subrange") {
    settings.subStyle = { ...subStyle(), [el.dataset.k]: +el.value };
    saveSettings(); paintSetSubPreview();
    $$(`[data-subval-for="${el.dataset.k}"]`).forEach((b) =>
      b.textContent = fmtSetVal(+el.value, el.dataset.fmt));
  }
});
document.addEventListener("keydown", (e) => {
  const playerOpen = $("#player").classList.contains("show");
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    const inp = $("#tsearch"); inp?.focus(); inp?.select();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
    e.preventDefault();
    settings.collapsed = !settings.collapsed; saveSettings(); renderSide();
    return;
  }
  // The embedded watch-page player shares the page: page shortcuts
  // (Enter on an episode row, ?) keep working around it.
  if (playerOpen && playerMode !== "watch") return;
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "");
  if (e.key === "?" && !typing) shortcuts();
  if (e.key === "Escape") {
    if (ccOpen) { closeCc(); $("[data-a='cc']")?.focus(); }
    else if (profMenuOpen) { closeProfMenu(); $(".prof-top")?.focus(); }
    else if ($("#trl")) closeTrailerModal();
    else if ($("#modal")) closeModal();
    else if (!typing && navStack.length) goBack();
  }
  if (e.altKey && e.key === "ArrowLeft" && !typing) {
    e.preventDefault();
    if ($("#trl")) closeTrailerModal();
    else if ($("#modal")) closeModal();
    else goBack();
  }
  if ((e.key === "Enter" || e.key === " ")
      && document.activeElement?.matches?.(".er,.mc,.rel-card,.watch-rec,[data-a][tabindex]"))
    { e.preventDefault(); document.activeElement.click(); }
  // Arrow-key focus navigation (PS5 layer): not while typing, not
  // with a modal/trailer up, and the player keeps its own keys
  // (the playerOpen guard above already returned for fullscreen).
  const arrowDir = { ArrowLeft: "left", ArrowRight: "right",
    ArrowUp: "up", ArrowDown: "down" }[e.key];
  if (arrowDir && !typing && !e.altKey && !e.ctrlKey && !e.metaKey
      && !$("#modal") && !$("#trl")
      && !(playerOpen && playerMode === "watch"
        && document.activeElement?.closest?.("#player"))) {
    if (moveFocus(arrowDir)) e.preventDefault();
  }
});

// Mouse back button (button 3): same Back as the top-bar button.
document.addEventListener("mouseup", (e) => {
  if (e.button !== 3) return;
  e.preventDefault();
  if ($("#trl")) closeTrailerModal();
  else if ($("#modal")) closeModal();
  else if ($("#player").classList.contains("show")) backFromPlayer();
  else goBack();
});

// ---------- window chrome ----------
// v0.5.3: normal decorated OS window; native title bar owns
// minimize/maximize/close. No custom titlebar, no JS window
// hide/minimize/close calls at boot or anywhere in chrome.
function initTitlebar() { document.querySelector("#titlebar")?.remove(); }


// First-run welcome (v1.8.23 UI report: a fresh install landed
// straight on Home in English with icon-only nav and no sign-in
// choice). Bilingual heading, language first, then Google or
// guest. Existing users (settings blob already present) never
// see it; closing without choosing shows it again next launch.
function showWelcome() {
  // PS5-like staged reveal (v1.8.91): gem -> welcome -> language
  // -> sign-in/guest, ambient tint behind, welcome cue from the
  // CC0 pack. Contract unchanged: fresh installs only, language
  // applies immediately, re-shows if closed without choosing.
  modal(`<div class="welcome">
    <div class="welcome-gem wst" style="--d:0ms">
      <img class="brand-gem" src="logo-${accentKey()}.png" alt="">
      <span class="wordmark">MIVO</span>
    </div>
    <h2 class="wst" style="--d:90ms">${esc(t("welcomeTitle"))} <span dir="auto">${["ar","eg"].includes(settings.lang) ? "Welcome to Mivo" : "أهلًا بيك في Mivo"}</span></h2>
    <p class="wst" style="--d:170ms">${esc(t("welcomeBody"))}</p>
    <div class="welcome-langs wst" style="--d:250ms" role="group" aria-label="Language / اللغة">
      <button class="btn ${["ar","eg"].includes(settings.lang) ? "p" : "s"}" data-a="welcome-lang" data-v="ar" lang="ar">العربية</button>
      <button class="btn ${settings.lang === "en" ? "p" : "s"}" data-a="welcome-lang" data-v="en" lang="en">English</button>
    </div>
    <p class="welcome-tour wst" style="--d:330ms">${esc(t("welcomeTour"))}</p>
    <div class="welcome-acts wst" style="--d:410ms">
      <button class="btn p lg" id="g-signin" data-a="google-signin">${ic("user")}${esc(t("signInGoogle"))}</button>
      <button class="btn s lg" data-a="welcome-guest">${esc(t("continueGuest"))}</button>
    </div>
    <p class="src-note" id="g-status"></p>
  </div>`, true);
  setAmbient("Mivo");
  uiCue("confirm", true);
}

// ---------- boot ----------
function skeleton() {
  renderLog("skeleton paint");
  const skRail = `<section class="rail" aria-hidden="true"><div class="rh"><h2 class="sk sk-t"></h2></div><div class="skrow">${'<div class="sk skc"></div>'.repeat(6)}</div></section>`;
  $("#view").innerHTML = `<div class="vin"><section class="spot spot-lite"><div class="sc">
    <div class="tagrow"><span class="tag">MIVO</span></div><h1>&nbsp;</h1><p>${t("loadingMore")}</p>
    </div></section>${skRail.repeat(3)}</div>`;
}
// Slim copy for the home cache: only fields home paint needs, capped
// rails/items, truncated overview. The old full-payload stringify on
// the load path (and re-parse next launch) was pure main-thread cost.
const slimHomeCache = (h) => ({ rails: (h?.rails || []).slice(0, 4).map((r) => ({
  title: r.title,
  items: (r.items || []).slice(0, 12).map((i) => ({ id: i.id, title: i.title,
    year: i.year, media_type: i.media_type,
    rating: +i.rating > 0 ? i.rating : null,
    tmdb_id: i.tmdb_id || i.moviedb_id || null,
    overview: i.overview ? String(i.overview).slice(0, 300) : null,
    poster_url: i.poster_url, backdrop_url: i.backdrop_url,
    adult: !!i.adult, isAdult: !!i.isAdult,
    age_rating: i.age_rating || null, tags: (i.tags || []).slice(0, 8),
    genres: (i.genres || []).slice(0, 8), runtime: i.runtime,
    country: i.country || null, language: i.language || null })),
})) });
let refreshHomeInflight = null;
async function refreshHome() {
  if (refreshHomeInflight) return refreshHomeInflight;
  refreshHomeInflight = refreshHomeInner()
    .finally(() => { refreshHomeInflight = null; });
  return refreshHomeInflight;
}
async function refreshHomeInner() {
  networkAllowed = true; phaseLog("network refresh start"); setupLazyRails();
  // No cache/snapshot yet: home is null and the rail callback used
  // to throw on home.rails, killing the whole refresh (Home down).
  if (!home?.rails) home = { rails: [] };
  const hadRails = home.rails.length > 0;
  const beforeFailed = homeFailedRails;
  const railSig = (h) => (h?.rails || []).map((r) => r.title + ":"
    + (r.items || []).map((i) => i.id + "|" + (i.poster_url || "")).join(",")).join(";");
  const beforeSig = hadRails ? railSig(home) : "";
  try {
    const fresh = await catalogHome(async (rail) => {
      const i = home.rails.findIndex((r) => r.title === rail.title);
      if (i >= 0) home.rails[i] = rail; else home.rails.push(rail);
      allItems = home.rails.flatMap((r) => r.items);
      // v1.8.117: per-rail full repaints = flicker + swallowed
      // clicks. Snapshot/cache already painted: one final render.
      if (view === "home" && !hadRails && home.rails.length <= 1)
        await phase("refresh rail render " + rail.title, () => render());
      await new Promise((r) => setTimeout(r, 250));
    });
    home = fresh; allItems = home.rails.flatMap((r) => r.items);
    homeFailedRails = fresh.failedRails || 0;
    if (view === "home" && hadRails
        && railSig(home) === beforeSig
        && homeFailedRails === beforeFailed)
      phaseLog("network refresh identical rails, repaint skipped");
    else if (view === "home" && hadRails)
      queueBackgroundHomeRepaint("catalog-refresh");
    else if (view === "home") render();
    idleMain(() => { try { localStorage.setItem("mivo-home-cache", JSON.stringify(slimHomeCache(home))); } catch {} });
    phaseLog("network refresh done failedRails=" + homeFailedRails);
  } catch (e) {
    homeFailedRails = Math.max(homeFailedRails, 1);
    if (view === "home" && hadRails)
      queueBackgroundHomeRepaint("catalog-refresh-failed");
    else if (view === "home") render();
    phaseLog("network refresh failed " + (e?.message || e));
  }
}
async function load() {
  phase("load chrome", () => { renderSide(); renderTop(); });
  if (!invoke) {
    $("#view").innerHTML = Empty("alert", t("needApp"), "", `<button class="btn p" data-a="retry">${t("retry")}</button>`);
    return;
  }
  skeleton();
  await yieldMain(); // skeleton paints; timers/heartbeat run
  let rendered=false;
  try {
    const cached = phase("load home-cache parse", () => store("mivo-home-cache", null));
    const snap = window.__MIVO_HOME_SNAPSHOT;
    const offline = cached?.rails?.length ? cached : (snap?.rails?.length ? { rails: snap.rails.map(r=>({title:r.title,items:r.items.map(cinemetaItem).filter(Boolean)})) } : null);
    if (offline?.rails?.length) {
      home = offline; allItems = home.rails.flatMap((r) => r.items);
      view = ["home", "discover", "library"].includes(settings.startup) ? settings.startup : "home";
      renderLog((cached?.rails?.length?"home cache":"home snapshot")+" render rails="+home.rails.length);
      await phase("load offline render", () => render()); rendered=true; await yieldMain();
    }
  } catch (e) { phaseLog("offline render failed "+(e?.message||e)); }
  if (!rendered) $("#view").innerHTML = Empty("alert", t("loadFail"), "", `<button class="btn p" data-a="retry">${t("retry")}</button>`);
  // Stage isolation v0.6.2: no network during boot. Refresh starts
  // after 2.5s, rails in parallel, rendering as each lands.
  phaseLog("network refresh scheduled delay=2500ms");
  setTimeout(() => idleMain(() => refreshHome(), 1000), 2500);
}
// Migrate a pre-1.4.5 localStorage refresh token into the Windows
// Credential Manager, then scrub it from localStorage. On failure
// the legacy entry is kept and migration retries next launch, so
// the session is never lost by the upgrade itself.
async function migrateGoogleToken() {
  const g = googleAccount();
  if (!invoke || !g?.refreshToken) return;
  try {
    await invoke("google_token_store", { refreshToken: g.refreshToken });
    saveGoogleAccount(g); // scrubbed copy: profile + expiry only
  } catch { /* retry next launch */ }
}
// Refresh an expired Google session silently at boot. The refresh
// token is read by Rust from the Credential Manager; single-flight
// so overlapping boot paths cannot race a token rotation.
const refreshGoogle = ORCH?.createSingleFlight
  ? ORCH.createSingleFlight(refreshGoogleInner) : refreshGoogleInner;
async function refreshGoogleInner() {
  await migrateGoogleToken();
  const g = googleAccount();
  if (!invoke || !g) return;
  if (g.expiresAt && g.expiresAt > Date.now() + 60000) return;
  try {
    const r = await invoke("google_refresh", googleCreds());
    const account = { subject: r.subject || g.subject,
      name: r.name || g.name, email: r.email || g.email,
      picture: r.picture || g.picture,
      expiresAt: Date.now() + (r.expires_in || 3600) * 1000 };
    if (!activateGoogleLibrary(account)) {
      logEvent("library namespace activation failed on refresh");
      return; // never save the profile over the wrong namespace
    }
    if (!saveGoogleAccount(account))
      logEvent("google profile save failed on refresh");
    if (!$("#tsearch")?.value) renderTop();
  } catch { /* keep profile; user can sign in again from Settings */ }
}
// Offline state (v1.8.23): a persistent banner + retry instead of
// silently stale content. Local library/downloads keep working.
function paintOfflineBar() {
  const bar = $("#offline-bar");
  if (!bar) return;
  const off = !navigator.onLine;
  bar.hidden = !off;
  if (off) bar.innerHTML = `${ic("alert")}<span>${esc(t("offline"))}</span>`
    + `<button class="btn s sm" data-a="offline-retry">${ic("refresh")}${esc(t("retry"))}</button>`;
}
window.addEventListener("offline", paintOfflineBar);
window.addEventListener("online", () => { paintOfflineBar(); refreshHome(); });
window.addEventListener("gamepadconnected", (e) => {
  if (settings.gamepad) toast(t("gamepadConnected")(String(e.gamepad.id).slice(0, 40)), "keys");
  startGamepadNav();
});
window.addEventListener("gamepaddisconnected", () => {
  if (![...(navigator.getGamepads?.() || [])].some(Boolean))
    stopGamepadNav();
});
// Gamepad page navigation (PS5 layer): D-pad / left stick move
// focus, A selects, B goes back. Polled at 120ms only while a pad
// is connected and the setting is on; the player has its own poll
// and this one stands down while it is open. Edge-triggered
// buttons, stick repeats on a calm 220ms cadence.
let padNavTimer = null;
function stopGamepadNav() {
  clearTimeout(padNavTimer);
  padNavTimer = null;
}
function startGamepadNav() {
  if (padNavTimer || !settings.gamepad || !navigator.getGamepads) return;
  const prev = new Set();
  let stickAt = 0;
  const poll = () => {
    padNavTimer = null;
    if (!settings.gamepad) return;
    const pad = [...navigator.getGamepads()].find(Boolean);
    if (!pad) return;
    const playerOpen = $("#player")?.classList.contains("show");
    if (playerOpen) prev.clear(); // held state never leaks across surfaces
    const active = document.activeElement;
    const typing = /INPUT|TEXTAREA/.test(active?.tagName || "")
      && !["checkbox", "radio", "range", "button"].includes(active?.type);
    const inSelect = active?.tagName === "SELECT";
    if (!playerOpen) {
      const pressed = (i) => !!pad.buttons[i]?.pressed;
      const edge = (i, fn) => {
        if (pressed(i) && !prev.has(i)) fn();
        pressed(i) ? prev.add(i) : prev.delete(i);
      };
      // Form controls are not traps: up/down leave the field,
      // left/right keep the caret, B blurs, A activates selects.
      edge(12, () => moveFocus("up"));
      edge(13, () => moveFocus("down"));
      if (!typing) {
        edge(14, () => moveFocus("left"));
        edge(15, () => moveFocus("right"));
      } else { prev.delete(14); prev.delete(15); }
      edge(0, () => {
        const el = document.activeElement;
        if (el && el !== document.body && !typing) {
          uiCue("select"); el.click();
        }
      });
      edge(1, () => {
        if (typing || inSelect) { active.blur(); prev.clear(); }
        else if ($("#trl")) closeTrailerModal();
        else if ($("#modal")) closeModal();
        else goBack();
      });
      const now = Date.now();
      if (!typing && now - stickAt > 220) {
        const lx = pad.axes[0] || 0, ly = pad.axes[1] || 0;
        if (Math.abs(lx) > 0.6 || Math.abs(ly) > 0.6) {
          moveFocus(Math.abs(lx) > Math.abs(ly)
            ? (lx > 0 ? "right" : "left")
            : (ly > 0 ? "down" : "up"));
          stickAt = now;
        }
      }
    }
    padNavTimer = setTimeout(poll, 120);
  };
  padNavTimer = setTimeout(poll, 120);
}
// Boot isolation + deferral: paint first, then run every init step
// isolated and after the first frame. No single step (settings,
// appearance, downloads, Google) may block or kill first paint, and
// a JS failure shows the boot-error overlay instead of a dead
// window. Breadcrumbs go to %APPDATA%\Mivo\crash.log via app_log.
const bootLog = (msg, fields) => appLog("boot", msg, fields);
const bootStep = (name, fn) => {
  bootLog("step " + name + " start");
  const t0 = performance.now();
  const doneMs = () => Math.round(performance.now() - t0);
  try {
    const r = fn();
    if (r && typeof r.then === "function")
      return r.then(
        (v) => { bootLog(`step ${name} done ${doneMs()}ms`); return v; },
        (e) => {
          bootLog("step " + name + " failed: " + (e?.stack || e));
          window.__mivoBootError?.("boot " + name + ": " + e);
        });
    bootLog(`step ${name} done ${doneMs()}ms`);
    return r;
  } catch (e) {
    logEvent("boot " + name + " failed: " + e);
    bootLog("step " + name + " failed: " + (e?.stack || e));
    window.__mivoBootError?.("boot " + name + ": " + e);
  }
};
// Renderer heartbeat: if WebView2's renderer/GPU process dies, these
// pings stop and the Rust watchdog logs + reloads instead of leaving
// a silent white window.
const heartbeat = () => { try { invoke?.("render_heartbeat"); } catch { /* best-effort */ } };
heartbeat();
let lastBeat = performance.now();
setInterval(() => {
  const now = performance.now(), gap = Math.round(now - lastBeat);
  lastBeat = now;
  // A gap far beyond the 2s interval proves the main thread was
  // blocked synchronously (or the renderer was frozen) — log it so
  // the next crash.log distinguishes freeze from renderer death.
  if (gap > 3500) phaseLog(`heartbeat gap ${gap}ms main-thread blocked`);
  heartbeat();
}, 2000);
// Timer milestones: prove how long the renderer stays alive after
// boot (v0.6.3 died ~1s after boot complete, before posters/refresh).
[1000,2000,3000,5000,8000,12000,20000].forEach((ms)=>
  setTimeout(()=>phaseLog(`timer alive ${ms}ms`), ms));
document.addEventListener("DOMContentLoaded", () => bootLog("DOMContentLoaded"));
window.addEventListener("load", () => bootLog("window load complete"));
bootLog("main.js parsed, invoke=" + !!invoke);
bootStep("lang", applyLang);
bootStep("appearance", () => applyAppearance());
bootStep("titlebar", initTitlebar);
bootStep("library-owner", reconcileLibraryOwner);
bootStep("paint", () => { renderSide(); renderTop(); skeleton(); paintOfflineBar();
  const skip = document.querySelector(".skip-link");
  if (skip) { skip.textContent = t("skipToContent");
    skip.addEventListener("click", () => $("#view")?.focus()); } });
// v1.6.1: since v1.5.7 there is no sidebar and the brand lives in
// #top; the old "#side .brand" probe therefore failed on EVERY
// launch and raised the full-screen boot-error overlay over a
// healthy app (his 2026-12-16 log: "first paint produced no
// sidebar", then three Reload clicks, then close — "مش راضي يفتح").
// Probe the chrome that actually exists now.
if (!document.querySelector("#side .nav") || !document.querySelector("#top .brand")) {
  // Paint step failed or produced nothing: keep the dark boot shell
  // visible and surface the error instead of a blank window.
  window.__mivoBootError?.("first paint produced no navigation chrome");
}
const afterPaint = (fn) => requestAnimationFrame(() => setTimeout(fn, 0));
afterPaint(async () => {
  bootLog("first frame painted; starting deferred init");
  // v0.6.9: NO Rust settings invokes anywhere, at any delay.
  // v0.6.5 died when the 15s timer invoked settings_get; v0.6.6
  // died in Settings after ~3min with settings_set on every
  // control change. localStorage is the only settings store.
  phaseLog("settings local only, no rust invokes");
  // Content first; downloads/Google/episode checks trail behind and
  // never gate the home screen. v0.6.0: they also no longer compete
  // with load() — each starts after load settles, separated by
  // yields. hls.js is NEVER warmed up: v0.6.2 died right after
  // "hls warmup start" + first poster, so the ~500KB script loads
  // only when Play is pressed (openPlayer -> ensureHls).
  const loadDone = bootStep("load", () => load().finally(() => {
    window.__mivoBooted = true;
    // Boot finished: a pre-boot error overlay must never stay
    // covering a working app (v1.6.1 — it had no hide path at all,
    // so one false alarm bricked the window until Reload, which
    // raised it again).
    const box = document.getElementById("boot-error");
    if (box) box.hidden = true;
    bootLog("boot complete");
  }));
  Promise.resolve(loadDone).catch(() => {}).then(async () => {
    await yieldMain();
    bootStep("welcome", () => {
      const show = ORCH?.shouldShowWelcome
        ? ORCH.shouldShowWelcome({ hadSettings: hadSettingsRaw,
            onboarded: settings.onboarded,
            onboardedKnown: onboardedKnownRaw })
        : !settings.onboarded
          && (onboardedKnownRaw || !hadSettingsRaw);
      if (show) showWelcome();
    });
    bootStep("downloads", () => { initDownloads().catch((e) => logEvent("downloads failed: " + e)); });
    await yieldMain();
    bootStep("google", async () => { await refreshGoogle(); await googleSync(false); });
    await yieldMain();
    // عرب أنمي repository: automatic, first, trailing boot.
    setTimeout(() => bootStep("default-repo", seedDefaultRepo), 4000);
    setTimeout(() => bootStep("provider-specs", loadProviderSpecs), 3000);
    setTimeout(() => bootStep("plugin-domains", () => learnPluginDomains(24)), 9000);
    // v1.8.53: the repository index used to refresh only when he tapped
    // it, so new plugins never appeared and dead ones never dropped.
    // Once a day, quietly, after the first frame has had the machine.
    setTimeout(() => bootStep("repo-refresh", async () => {
      const last = +store("mivo-repos-refreshed-at", 0) || 0;
      if (Date.now() - last < 24 * 3600e3) return;
      await refreshRepositories({ silent: true });
    }), 20000);
    if (settings.notifyNewEpisodes) {
      await yieldMain();
      bootStep("episodes", () => checkNewEpisodes(false));
    }
    if (settings.autoCheckUpdates !== false && invoke) {
      // Silent launch check (v0.8.0): never gates boot, prompts only
      // when a newer version really exists.
      setTimeout(() => validateUpdateCache()
        .then(() => checkForUpdates(true)).catch(() => {}), 6000);
    }
  });
});
