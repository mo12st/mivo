// Mivo unified streaming architecture (v0.9.1).
//
// One provider-adapter boundary + one playback orchestrator, as a
// pure dependency-free module: it runs in the WebView (window.
// MivoOrchestrator) and under `node --test` (module.exports), so the
// selection/recovery policy is unit-tested without a UI.
//
// What lives here: canonical media identity, catalog deduplication,
// the normalized MediaSource model, the adapter registry with
// bounded-concurrency discovery + per-adapter timeouts + structured
// errors, and the PlaybackSession state machine (bounded retries,
// quality-downgrade policy, position-preserving recovery).
// What does NOT live here: any provider-specific API, URL shape, or
// UI. Adapters (in main.js) translate their provider into
// MediaSource objects; the UI only ever sees the unified model.
// Only sources the user has enabled are ever queried; nothing here
// bypasses DRM, authentication, or provider restrictions.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoOrchestrator = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ---------- canonical media identity ----------
  const normTitle = (s) => String(s || "").toLowerCase()
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\u0600-\u06FF ]/g, " ").replace(/\s+/g, " ").trim();
  // IMDb ids are the strongest identity Mivo has; AniList/MAL ids are
  // kept in their own namespaces so an anime found via AniList never
  // collides with an unrelated IMDb entry. Title+year+type is the
  // last-resort key for entries with no external id at all.
  function canonicalMediaId(item) {
    if (!item) return "";
    const id = String(item.id || "");
    const imdb = id.match(/tt\d{5,}/);
    if (imdb) return "imdb:" + imdb[0];
    if (/^(anilist|mal):\d+$/.test(id)) return id;
    if (item.mal_id) return "mal:" + item.mal_id;
    const title = normTitle(item.title);
    if (!title) return id ? "raw:" + id : "";
    const year = String(item.year || "").slice(0, 4);
    return `title:${item.media_type || "movie"}:${title}:${year}`;
  }
  function canonicalEpisodeId(item, episode) {
    const base = canonicalMediaId(item);
    if (!episode) return base;
    const s = String(episode.season ?? 0).padStart(2, "0");
    const e = String(episode.episode ?? 0).padStart(2, "0");
    return `${base}:S${s}E${e}`;
  }

  // ---------- unified catalog: dedupe + metadata merge ----------
  const richness = (i) => ["poster", "backdrop", "overview", "rating",
    "year", "runtime", "genres", "cast", "episodes"]
    .reduce((n, k) => n + (i?.[k] && (!Array.isArray(i[k]) || i[k].length) ? 1 : 0), 0);
  // Identical movies/episodes from different catalog feeds collapse
  // to one entry; the richer record wins and missing fields are
  // filled from the duplicate. Order of first appearance is kept.
  function dedupeMedia(items) {
    const byKey = new Map();
    for (const item of items || []) {
      if (!item?.id && !item?.title) continue;
      const key = canonicalMediaId(item);
      if (!key) continue;
      const prev = byKey.get(key);
      if (!prev) { byKey.set(key, item); continue; }
      const [rich, poor] = richness(item) > richness(prev) ? [item, prev] : [prev, item];
      const merged = { ...poor, ...rich };
      for (const k of Object.keys(poor))
        if (merged[k] == null || merged[k] === "" ||
            (Array.isArray(merged[k]) && !merged[k].length)) merged[k] = poor[k];
      merged.canonicalId = key;
      byKey.set(key, merged);
    }
    return [...byKey.values()];
  }

  // ---------- normalized media source model ----------
  // Every adapter result becomes this shape. `label`/`source` are
  // internal diagnostics only; normal UI must not render them.
  function normalizeSource(raw, adapterId) {
    if (!raw || typeof raw.url !== "string" || !/^https?:\/\//i.test(raw.url))
      return null;
    const kind = raw.kind === "embed" ? "embed" : "direct";
    const url = raw.url;
    const hls = !!raw.hls || /\.m3u8(\?|$)/i.test(raw.rawUrl || url);
    return {
      ...raw,
      id: `${adapterId || raw.adapterId || "unknown"}|${url}`,
      adapterId: adapterId || raw.adapterId || "unknown",
      kind, url, hls,
      container: hls ? "hls" : /\.mp4(\?|$)/i.test(raw.rawUrl || url) ? "mp4"
        : kind === "embed" ? "embed" : "stream",
      seekable: kind === "direct",
      quality: Number(raw.qualityNum) || 0,
      audioLang: raw.audioLang || "original",
      order: raw.order ?? 99,
      native: !!raw.native,
    };
  }
  // Same playable URL from two adapters is one source; keep the
  // first (adapters are queried best-first) and remember the rest.
  function dedupeSources(sources) {
    const seen = new Map();
    for (const s of sources || []) {
      if (!s?.url) continue;
      const prev = seen.get(s.url);
      if (!prev) { seen.set(s.url, s); continue; }
      prev.alsoFrom = [...(prev.alsoFrom || []), s.adapterId];
    }
    return [...seen.values()];
  }

  // ---------- provider adapter registry + discovery ----------
  // Adapter: { id, discover(ctx) -> Promise<rawSource[]> }.
  // ctx is opaque to the registry (media, episode, preferences).
  // Discovery never throws: a failing/hanging adapter yields a
  // structured error and the others still deliver. Concurrency is
  // bounded so hundreds of enabled sources cannot flood the network.
  function createRegistry() {
    const adapters = new Map();
    return {
      register(adapter) {
        if (!adapter?.id || typeof adapter.discover !== "function")
          throw new TypeError("adapter needs {id, discover(ctx)}");
        adapters.set(adapter.id, adapter);
        return this;
      },
      ids: () => [...adapters.keys()],
      async discoverAll(ctx, opts = {}) {
        const timeoutMs = opts.timeoutMs ?? 8000;
        const concurrency = Math.max(1, opts.concurrency ?? 8);
        const queue = [...adapters.values()];
        const sources = [], errors = [];
        const runOne = async (adapter) => {
          let timer;
          try {
            const raw = await Promise.race([
              Promise.resolve().then(() => adapter.discover(ctx)),
              new Promise((_, reject) => {
                timer = setTimeout(() =>
                  reject(Object.assign(new Error("timeout"), { code: "timeout" })), timeoutMs);
              }),
            ]);
            for (const r of raw || []) {
              const s = normalizeSource(r, adapter.id);
              if (s) sources.push(s);
            }
          } catch (err) {
            errors.push({ adapterId: adapter.id,
              code: err?.code || "error",
              message: String(err?.message || err).slice(0, 200) });
          } finally { clearTimeout(timer); }
        };
        const workers = Array.from(
          { length: Math.min(concurrency, queue.length) }, async () => {
            while (queue.length) await runOne(queue.shift());
          });
        await Promise.all(workers);
        return { sources: dedupeSources(sources), errors };
      },
    };
  }

  // ---------- playback orchestrator ----------
  // Policy is explicit: bounded attempts (never an infinite retry
  // loop), a quality cap the user chose, a preferred audio language,
  // and a downgrade floor — a source below `minQuality` is only used
  // when nothing better exists, and the session flags it instead of
  // silently downgrading. `score(source)` is injected by the app
  // (reputation/health live there); selection itself is pure.
  const DEFAULT_POLICY = {
    maxAttempts: 20,
    qualityCap: 9999,
    preferredAudio: "original",
    minQuality: 0,
    allowEmbedFallback: true,
  };
  function selectSource(sources, policy = {}, score = () => 0, triedIds = new Set()) {
    const p = { ...DEFAULT_POLICY, ...policy };
    const pool = (sources || []).filter((s) => s?.url && !triedIds.has(s.id ?? s.url)
      && (p.allowEmbedFallback || s.kind !== "embed"));
    if (!pool.length) return null;
    const audioRank = (s) => p.preferredAudio !== "original"
      && s.audioLang === p.preferredAudio ? 1 : 0;
    const qScore = (s) => {
      const q = s.quality || (s.kind === "embed" ? 720 : 480);
      return q <= p.qualityCap ? q : p.qualityCap - (q - p.qualityCap) / 4;
    };
    const ranked = [...pool].sort((a, b) =>
      (audioRank(b) - audioRank(a)) ||
      ((qScore(b) + score(b) + (b.kind === "direct" ? 90 : b.native ? 35 : 0))
        - (qScore(a) + score(a) + (a.kind === "direct" ? 90 : a.native ? 35 : 0))) ||
      ((a.order ?? 99) - (b.order ?? 99)));
    const best = ranked[0];
    const effQ = best.quality || (best.kind === "embed" ? 720 : 480);
    return { source: best, downgraded: effQ < p.minQuality, alternatives: ranked.length - 1 };
  }

  // One consistent playback session across source failures: position
  // is carried by the session, attempts are counted and bounded,
  // and every transition is recorded for Advanced diagnostics.
  class PlaybackSession {
    constructor(mediaId, policy = {}, score = () => 0) {
      this.mediaId = mediaId;
      this.policy = { ...DEFAULT_POLICY, ...policy };
      this.score = score;
      this.tried = new Set();
      this.attempts = 0;
      this.positionSec = 0;
      this.current = null;
      this.downgraded = false;
      this.history = [];
    }
    // Pick the next source to try, or null when exhausted/bounded.
    next(sources) {
      if (this.attempts >= this.policy.maxAttempts) {
        this.history.push({ event: "exhausted", reason: "max-attempts" });
        return null;
      }
      const pick = selectSource(sources, this.policy, this.score, this.tried);
      if (!pick) {
        this.history.push({ event: "exhausted", reason: "no-sources" });
        return null;
      }
      this.attempts++;
      this.tried.add(pick.source.id ?? pick.source.url);
      this.current = pick.source;
      this.downgraded = pick.downgraded;
      this.history.push({ event: "select", adapterId: pick.source.adapterId,
        kind: pick.source.kind, quality: pick.source.quality,
        attempt: this.attempts, downgraded: pick.downgraded });
      return pick;
    }
    // A source failed mid-playback: remember where we were so the
    // replacement resumes at the same position.
    fail(positionSec) {
      if (Number.isFinite(positionSec) && positionSec > 0)
        this.positionSec = positionSec;
      this.history.push({ event: "fail", adapterId: this.current?.adapterId,
        atSec: Math.round(this.positionSec) });
      this.current = null;
    }
    diagnostics() {
      return { mediaId: this.mediaId, attempts: this.attempts,
        maxAttempts: this.policy.maxAttempts,
        current: this.current ? { adapterId: this.current.adapterId,
          kind: this.current.kind, container: this.current.container,
          quality: this.current.quality, audioLang: this.current.audioLang } : null,
        downgraded: this.downgraded, history: [...this.history] };
    }
  }


  // ---------- seasons vs derived part-entries ----------
  // No user option (user correction, v1.1.8): an ordinary season
  // always lives inside its series page. Only a season/part that
  // was released with its own identity package — its own title
  // (e.g. JoJo's "Stone Ocean", "Steel Ball Run"), its own poster,
  // and its own banner/trailer — also appears as a derived entry
  // beside the parent work, labelled as the sequel of the season
  // before it. A sequel/spin-off/derived work from relations data
  // is an independent work and is never classified as a season.
  function seasonsOf(episodes) {
    return [...new Set((episodes || []).map((e) => e.season))]
      .filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  }
  // watchedLabels: Set of "S<season> E<episode>" for the parent series.
  function seasonSummary(episodes, season, watchedLabels) {
    const eps = (episodes || []).filter((e) => e.season === season)
      .sort((a, b) => a.episode - b.episode);
    const watched = eps.filter((e) =>
      watchedLabels?.has(`S${e.season} E${e.episode}`)).length;
    return { season, total: eps.length, watched,
      complete: eps.length > 0 && watched === eps.length,
      next: eps.find((e) => !watchedLabels?.has(`S${e.season} E${e.episode}`)) || null };
  }
  // AniList MediaRelation -> Mivo relation kind. Unknown/other
  // relations stay "other" (related work), never a season.
  const RELATION_KINDS = { SEQUEL: "sequel", PREQUEL: "prequel",
    SPIN_OFF: "spinOff", SIDE_STORY: "sideStory", PARENT: "parent",
    ALTERNATIVE: "alternative", SUMMARY: "summary", COMPILATION: "summary",
    ADAPTATION: "adaptation", SOURCE: "source", CHARACTER: "character",
    CONTAINS: "other", OTHER: "other" };
  function relationKind(raw) {
    return RELATION_KINDS[String(raw || "").toUpperCase()] || "other";
  }
  const isSeasonRelation = () => false; // relations are works, not seasons
  // Season structure learned from details fetches. Derived
  // part-entries are presentation clones: same parent id, so
  // lists, favorites and watch progress stay canonical.
  function seasonIndexEntry(episodes) {
    const bySeason = new Map();
    for (const e of episodes || []) {
      if (!Number.isFinite(e?.season)) continue;
      if (!bySeason.has(e.season)) bySeason.set(e.season, []);
      bySeason.get(e.season).push(e);
    }
    return [...bySeason.entries()].sort((a, b) => a[0] - b[0])
      .map(([season, eps]) => {
        const sorted = [...eps].sort((a, b) => a.episode - b.episode);
        const year = sorted.map((e) => String(e.released || "").slice(0, 4))
          .find((y) => /^\d{4}$/.test(y)) || null;
        return { season, count: sorted.length, year,
          thumb: sorted.find((e) => e.thumbnail_url)?.thumbnail_url || null,
          poster: null, backdrop: null, trailer: null,
          summary: null, name: null };
      });
  }
  // indexById: { [parentId]: seasonIndexEntry(...) } learned from
  // details fetches (catalog metas carry no episode/season data).
  // A series whose seasons are not known yet, or that has a single
  // season, stays one entry — never a guessed split.
  // Duplicate fix (v1.1.0): one entry per (canonical id, season).
  // A bare parent card never sits beside its own season entries,
  // and the same season arriving twice (two rails/feeds merged, a
  // pre-expanded entry plus its parent) collapses to one card,
  // keeping the richer copy.
  const entryKey = (i) => canonicalMediaId(i) + "|"
    + (i?._seasonEntry ? i._seasonEntry.season : "");
  function dedupeCatalogEntries(items) {
    // The parent work and its derived part-entries coexist (the
    // parent is the whole series; a derived entry is the named
    // part released with its own identity). Only true duplicates
    // of the same (work, season) collapse.
    const byKey = new Map(), order = [];
    for (const i of items || []) {
      if (!i) continue;
      const k = entryKey(i), prev = byKey.get(k);
      if (!prev) { byKey.set(k, i); order.push(k); continue; }
      const rich = (x) => [x.poster_url, x.backdrop_url, x.overview,
        x.rating, x._seasonEntry?.poster].filter(Boolean).length;
      if (rich(i) > rich(prev)) byKey.set(k, { ...prev, ...i });
    }
    return order.map((k) => byKey.get(k));
  }
  // A season qualifies as a derived entry only with proof of its
  // own identity package: a poster different from the parent's,
  // plus either its own (non-generic) title — the JoJo-part case —
  // or both its own banner and its own trailer. An ordinary new
  // season with fresh key art alone never splits.
  const GENERIC_SEASON_NAME =
    /^(season|series|part|volume|chapter|cour|book)\s*\d+$/i;
  function isDerivedSeason(item, s) {
    if (!item || !s || !(s.season > 0)) return false;
    const posterOwn = !!s.poster && s.poster !== item.poster_url;
    if (!posterOwn) return false;
    const name = String(s.name || "").trim();
    const nameOwn = !!name && !GENERIC_SEASON_NAME.test(name)
      && name.toLowerCase() !== String(item.title || "").trim().toLowerCase();
    const bannerOwn = !!s.backdrop && s.backdrop !== item.backdrop_url;
    const trailerOwn = !!s.trailer
      && s.trailer !== item.trailer_youtube_id;
    return nameOwn || (bannerOwn && trailerOwn);
  }
  function expandSeasonEntries(items, indexById) {
    const out = [];
    for (const item of items || []) {
      if (!item || item.media_type !== "series" || item._seasonEntry) {
        out.push(item); continue;
      }
      out.push(item); // the parent work always stays one entry
      const learned = indexById?.[item.id] || [];
      const seasons = learned.length > 1 ? learned
        : item.episodes?.length ? seasonIndexEntry(item.episodes) : learned;
      if (seasons.length <= 1) continue;
      const nums = seasons.map((x) => x.season).filter((n) => n > 0);
      for (const s of seasons) {
        const prev = nums.filter((n) => n < s.season).at(-1) ?? null;
        // The first season is the original work the parent already
        // represents; only a later named part becomes derived.
        if (prev === null || !isDerivedSeason(item, s)) continue;
        out.push({ ...item,
          title: s.name || item.title,
          year: s.year || item.year,
          poster_url: s.poster,
          // Banner: the part's own landscape banner when known,
          // else the series backdrop — never a stretched poster.
          backdrop_url: s.backdrop || item.backdrop_url || null,
          trailer_youtube_id: s.trailer || item.trailer_youtube_id || null,
          overview: s.summary || item.overview,
          episodes: item.episodes?.length
            ? item.episodes.filter((e) => e.season === s.season) : item.episodes,
          _seasonEntry: { season: s.season, count: s.count,
            year: s.year, thumb: s.thumb, poster: s.poster,
            backdrop: s.backdrop || null, trailer: s.trailer || null,
            summary: s.summary || null, name: s.name || null,
            parentTitle: item.title,
            relationKind: "sequel", sequelOfSeason: prev } });
      }
    }
    return dedupeCatalogEntries(out);
  }
  // Polish: related works are grouped for display (mainline story,
  // spin-offs, derived/adapted works, alternative versions), deduped
  // across providers, and ordered chronologically inside each group.
  const RELATION_GROUPS = { prequel: "mainline", parent: "mainline",
    follows: "mainline", sequel: "mainline", followedBy: "mainline",
    partOf: "mainline", spinOff: "spinoff", sideStory: "spinoff",
    character: "spinoff", derivative: "derived", basedOn: "derived",
    inspiredBy: "derived", adaptation: "derived", source: "derived",
    alternative: "versions", summary: "versions", other: "versions" };
  const relationGroup = (kind) => RELATION_GROUPS[kind] || "versions";
  const REL_PRIORITY = ["parent","prequel","follows","sequel","followedBy",
    "partOf","spinOff","sideStory","derivative","basedOn","inspiredBy",
    "adaptation","source","character","alternative","summary","other"];
  function groupRelatedWorks(list) {
    const byKey = new Map();
    for (const i of list || []) {
      if (!i?.id || !i?.title) continue;
      const key = String(i.id).toLowerCase();
      const prev = byKey.get(key);
      if (!prev) { byKey.set(key, { ...i }); continue; }
      // Same work from two providers: keep richer metadata and the
      // most specific relation kind, never a duplicate card.
      const merged = { ...i, ...Object.fromEntries(Object.entries(prev)
        .filter(([, v]) => v !== null && v !== undefined && v !== "")) };
      const rank = (k) => { const n = REL_PRIORITY.indexOf(k);
        return n < 0 ? 99 : n; };
      merged._relationKind = rank(prev._relationKind) <= rank(i._relationKind)
        ? prev._relationKind : i._relationKind;
      byKey.set(key, merged);
    }
    const order = ["mainline", "spinoff", "derived", "versions"];
    const year = (i) => parseInt(i.year, 10) || 9999;
    return order.map((group) => ({ group, items: [...byKey.values()]
      .filter((i) => relationGroup(i._relationKind) === group)
      .sort((a, b) => year(a) - year(b)
        || String(a.title).localeCompare(String(b.title))) }))
      .filter((g) => g.items.length);
  }

  // ---------- anime library / filter model ----------
  const ANIME_LIB_STATUSES = ["watching","completed","planning","hold","dropped"];
  const animeLibStatus = (v) => ANIME_LIB_STATUSES.includes(v) ? v : null;
  function animeMatches(item, f = {}) {
    if (!item) return false;
    if (f.genre && !(item.genres || []).includes(f.genre)
        && !(item.tags || []).includes(f.genre)) return false;
    if (f.format && f.format !== "any" && item.format !== f.format) return false;
    if (f.status && f.status !== "any" && item.status !== f.status) return false;
    if (f.season && f.season !== "any" && item.season !== f.season) return false;
    if (f.studio && f.studio !== "any" && item.studio !== f.studio) return false;
    if (f.eps && f.eps !== "any") { const n = item.episodesTotal || 0;
      if (!n) return false;
      if (f.eps === "short" && n > 13) return false;
      if (f.eps === "mid" && (n < 14 || n > 26)) return false;
      if (f.eps === "long" && n < 27) return false; }
    return true;
  }
  function sortAnime(items, mode) {
    const r = (i) => parseFloat(i.rating) || 0;
    const y = (i) => parseInt(i.year, 10) || 0;
    const cmp = { popularity: (a,b) => (b.popularity||0)-(a.popularity||0),
      rating: (a,b) => r(b)-r(a), date: (a,b) => y(b)-y(a),
      az: (a,b) => String(a.title).localeCompare(String(b.title)) }[mode]
      || ((a,b) => (b.popularity||0)-(a.popularity||0));
    return [...(items || [])].sort(cmp);
  }

  return { canonicalMediaId, canonicalEpisodeId, dedupeMedia,
    ANIME_LIB_STATUSES, animeLibStatus, animeMatches, sortAnime,
    seasonsOf, seasonSummary, seasonIndexEntry, isDerivedSeason,
    expandSeasonEntries, dedupeCatalogEntries, relationKind, isSeasonRelation,
    relationGroup, groupRelatedWorks,
    normalizeSource, dedupeSources, createRegistry,
    selectSource, PlaybackSession, DEFAULT_POLICY };
});
