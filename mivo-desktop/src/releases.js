// Mivo — 4K release listings for the Downloads section.
//
// Pure module: no DOM, no Tauri, no storage, no network. It turns the
// HTML of a release site's search page and title page into plain data,
// and it decides the two things the Downloads section must never get
// wrong: whether there is room on disk for a 12–16 GB file, and whether
// a finished file is really the size the source declared.
//
// Every number shown to the person comes from the source's own listing:
// the quality and size in the release header, and the file name in the
// block under it. Nothing here reads a title's marketing, a poster, or a
// provider's metadata.
//
// The module also classifies each download button. A button that points
// at a file is `direct`; a button that points at a page which hands the
// file out after a click (the usual shape on these sites) is `page`, and
// the Downloads section says so instead of pretending it can fetch it.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoReleases = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Mirrors, tried in order. The site moves domains; the section keeps
  // the current one first and falls back, the way the provider engine
  // does for its own sources.
  const MIRRORS = ["https://4khdhub.lol", "https://4khdhub.link"];

  const VIDEO_EXT = ["mkv", "mp4", "m4v", "webm", "mov", "avi", "ts"];
  const ARCHIVE_EXT = ["zip", "rar", "7z"];

  // Headroom kept free beyond the file itself: a 15.7 GB file that
  // exactly fills the disk fails somewhere near the end, which is the
  // worst possible place to fail.
  const SPACE_MARGIN = 1024 * 1024 * 1024; // 1 GiB
  const SPACE_MARGIN_PCT = 0.02;
  const SIZE_TOLERANCE = 0.02; // 2%
  const SIZE_TOLERANCE_MIN = 8 * 1024 * 1024;

  const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

  function decodeEntities(s) {
    return String(s == null ? "" : s).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, g) => {
      if (g[0] === "#") {
        const code = g[1].toLowerCase() === "x"
          ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10);
        return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : m;
      }
      const named = ENTITIES[g.toLowerCase()];
      return named == null ? m : named;
    });
  }

  // Visible text of an HTML fragment: tags out, entities in, whitespace
  // collapsed. The site wraps every field across several lines.
  function textOf(html) {
    return decodeEntities(String(html == null ? "" : html).replace(/<[^>]*>/g, " "))
      .replace(/\s+/g, " ").trim();
  }

  function firstMatch(s, re) {
    const m = String(s == null ? "" : s).match(re);
    return m ? m[1] : "";
  }

  function allMatches(s, re) {
    const out = [];
    let m;
    const r = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
    while ((m = r.exec(String(s == null ? "" : s)))) out.push(m[1]);
    return out;
  }

  // "15.66 GB" -> bytes, using the same 1024 base the Downloads section
  // prints sizes with, so the number a person reads is the number the
  // disk check used.
  function parseSize(text) {
    const m = String(text == null ? "" : text).match(/(\d+(?:[.,]\d+)?)\s*(TB|GB|MB|KB)\b/i);
    if (!m) return null;
    const n = parseFloat(m[1].replace(",", "."));
    if (!Number.isFinite(n) || n <= 0) return null;
    const unit = m[2].toUpperCase();
    const mult = unit === "TB" ? Math.pow(1024, 4)
      : unit === "GB" ? Math.pow(1024, 3)
        : unit === "MB" ? Math.pow(1024, 2) : 1024;
    return Math.round(n * mult);
  }

  function qualityOf(text) {
    const m = String(text == null ? "" : text).match(/\b(2160|1440|1080|720|576|480|360)p\b/i);
    return m ? `${m[1]}p` : null;
  }

  function extOf(name) {
    const m = String(name == null ? "" : name).trim().match(/\.([a-z0-9]{2,5})(?:\?|#|$)/i);
    return m ? m[1].toLowerCase() : "";
  }

  function kindOf(filename) {
    const ext = extOf(filename);
    if (VIDEO_EXT.indexOf(ext) >= 0) return "video";
    if (ARCHIVE_EXT.indexOf(ext) >= 0) return "archive";
    return "other";
  }

  // A button either points at a file or at a page. Nothing in between.
  function candidateKind(url) {
    const ext = extOf(String(url == null ? "" : url).split("?")[0]);
    if (VIDEO_EXT.indexOf(ext) >= 0) return "direct";
    if (ARCHIVE_EXT.indexOf(ext) >= 0) return "direct-archive";
    return "page";
  }

  // Stable per-file identity: the same release re-queued resumes the
  // same partial file instead of starting a second 16 GB copy.
  function fileKey(filename) {
    const s = String(filename == null ? "" : filename).trim();
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return "r" + h.toString(36);
  }

  // The listing's file names carry the site's own watermark. It is
  // stripped for display only: the file on disk keeps its name, and the
  // extension is kept whatever the tag looks like.
  function displayName(filename) {
    const name = String(filename == null ? "" : filename).trim();
    const m = name.match(/^(.*?)(\.[a-z0-9]{2,5})$/i);
    const stem = m ? m[1] : name;
    const ext = m ? m[2] : "";
    const clean = stem.replace(/[-_.\s]*4k ?hd ?hub[\w.]*$/i, "")
      .replace(/[-_.\s]+$/, "");
    return (clean || stem) + ext;
  }

  function absolute(href, base) {
    const h = String(href == null ? "" : href).trim();
    if (!h) return "";
    if (/^https?:\/\//i.test(h)) return h;
    try { return new URL(h, base).toString(); } catch { return ""; }
  }

  function searchUrls(query, base) {
    const q = String(query == null ? "" : query).trim();
    if (!q) return [];
    const roots = base ? [base] : MIRRORS;
    return roots.map((b) => `${b.replace(/\/+$/, "")}/?s=${encodeURIComponent(q)}`);
  }

  // Search results: one card per work, with the site's own format chips
  // (2160p, 1080p, HEVC…) so the section can say what a work actually
  // has before opening it.
  function parseSearch(html, base) {
    const root = (base || MIRRORS[0]).replace(/\/+$/, "");
    const out = [];
    const seen = new Set();
    const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(String(html == null ? "" : html)))) {
      const attrs = m[1];
      if (!/class="[^"]*\bmovie-card\b/.test(attrs)) continue;
      const href = firstMatch(attrs, /href="([^"]+)"/);
      const url = absolute(href, root);
      if (!url || seen.has(url)) continue;
      const block = m[2];
      const title = textOf(firstMatch(block, /class="movie-card-title"[^>]*>([\s\S]*?)<\/h3>/));
      const meta = textOf(firstMatch(block, /class="movie-card-meta"[^>]*>([\s\S]*?)<\/p>/));
      const yearM = meta.match(/\b(19|20)\d{2}\b/);
      const poster = absolute(firstMatch(block, /<img[^>]+src="([^"]+)"/), root);
      const formats = allMatches(block, /class="movie-card-format"[^>]*>([\s\S]*?)<\/span>/g)
        .map(textOf).filter(Boolean);
      seen.add(url);
      out.push({
        url, title, year: yearM ? Number(yearM[0]) : null,
        poster: poster || null, formats,
        has4k: formats.some((f) => /2160p|\b4k\b/i.test(f)),
      });
    }
    return out;
  }

  function linksIn(block) {
    const out = [];
    const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(block))) {
      const url = absolute(firstMatch(m[1], /href="([^"]+)"/), "");
      if (!url) continue;
      const label = textOf(m[2]);
      out.push({ url, label: label || "Download", kind: candidateKind(url) });
    }
    return out;
  }

  // Title page. Two shapes live on one page: whole-file blocks (a movie,
  // or a season pack) and per-episode blocks under a season header. Both
  // carry the file name, the declared size and the download buttons.
  function parsePage(html, pageUrl) {
    const doc = String(html == null ? "" : html);
    const title = textOf(firstMatch(doc, /<h1[^>]*class="[^"]*page-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/));
    const marks = [];
    const re = /class="episode-title"[^>]*>([\s\S]*?)<\/h3>|class="episode-download-item"|<!--\s*File\s+\d+\s*-->/g;
    let m;
    while ((m = re.exec(doc))) {
      const kind = m[1] != null ? "episode-title"
        : (m[0].indexOf("episode-download-item") >= 0 ? "episode" : "file");
      marks.push({ kind, start: m.index, end: re.lastIndex, text: m[1] });
    }
    const items = [];
    const seen = new Set();
    let episodeTitle = "";
    for (let i = 0; i < marks.length; i++) {
      const mk = marks[i];
      if (mk.kind === "episode-title") { episodeTitle = textOf(mk.text); continue; }
      const stop = i + 1 < marks.length ? marks[i + 1].start : doc.length;
      const block = doc.slice(mk.end, Math.min(stop, mk.end + 8000));
      const filename = mk.kind === "file"
        ? textOf(firstMatch(block, /class="file-title"[^>]*>([\s\S]*?)<\/div>/))
        : textOf(firstMatch(block, /class="episode-file-title"[^>]*>([\s\S]*?)<\/div>/));
      if (!filename) continue;
      const key = fileKey(filename);
      if (seen.has(key)) continue;
      seen.add(key);
      // The header carries the label, then a <br>, then the declared
      // size and language badges, so it is read whole and split.
      const head = mk.kind === "file"
        ? firstMatch(block, /class="flex-1 text-left font-semibold"[^>]*>([\s\S]*?)<\/div>/)
        : "";
      const headLabel = textOf(head.split(/<br\s*\/?>/i)[0]);
      const headRest = head.split(/<br\s*\/?>/i).slice(1).join(" ");
      const sizeText = mk.kind === "file"
        ? (textOf(headRest).match(/\d+(?:[.,]\d+)?\s*(?:TB|GB|MB)\b/i) || [""])[0]
        : textOf(firstMatch(block, /class="badge-size"[^>]*>([^<]*)</));
      const episodeLabel = mk.kind === "episode"
        ? textOf(firstMatch(block, /class="badge-psa"[^>]*>([^<]*)</)) : "";
      const languages = textOf(firstMatch(block, /#0d9488[^>]*>([^<]*)</));
      const label = mk.kind === "file"
        ? (headLabel || filename)
        : [episodeTitle, episodeLabel].filter(Boolean).join(" · ") || filename;
      const candidates = linksIn(block);
      items.push({
        key, label, filename,
        display: displayName(filename),
        quality: qualityOf(`${label} ${filename}`),
        sizeText: sizeText || "",
        sizeBytes: parseSize(sizeText),
        languages: languages || "",
        kind: kindOf(filename),
        episode: episodeLabel || null,
        candidates,
        pageUrl: pageUrl || "",
      });
    }
    return { title, items };
  }

  function byQualityDesc(a, b) {
    const qa = parseInt(a.quality, 10) || 0;
    const qb = parseInt(b.quality, 10) || 0;
    if (qa !== qb) return qb - qa;
    return (b.sizeBytes || 0) - (a.sizeBytes || 0);
  }

  // The disk check is a refusal, not a warning: a 15.7 GB file on a 9 GB
  // drive that half-fills and dies is worse than never starting.
  function spaceVerdict(declaredBytes, freeBytes) {
    const declared = Number(declaredBytes);
    // A missing reading is not a zero: null, undefined and NaN all mean
    // "free space was not read", and that refuses rather than guesses.
    const free = freeBytes == null || !Number.isFinite(Number(freeBytes))
      ? null : Number(freeBytes);
    if (!Number.isFinite(declared) || declared <= 0) {
      return { ok: false, reason: "unknown-size", need: null, free };
    }
    const need = declared + Math.max(SPACE_MARGIN, Math.round(declared * SPACE_MARGIN_PCT));
    if (free === null) return { ok: false, reason: "unknown-free", need, free: null };
    return { ok: free >= need, reason: free >= need ? "ok" : "not-enough-space",
      need, free, short: Math.max(0, need - free) };
  }

  // A finished download is only finished when it is the size the source
  // declared. The engine compares against the server's Content-Length;
  // this compares against the listing, which is the only number the
  // person was shown before they started.
  function completedVerdict(declaredBytes, actualBytes) {
    const declared = Number(declaredBytes);
    const actual = Number(actualBytes);
    if (!Number.isFinite(declared) || declared <= 0) return { checked: false, ok: true };
    if (!Number.isFinite(actual) || actual <= 0) return { checked: false, ok: false };
    const tolerance = Math.max(SIZE_TOLERANCE_MIN, Math.round(declared * SIZE_TOLERANCE));
    const diff = actual - declared;
    return { checked: true, ok: Math.abs(diff) <= tolerance,
      declared, actual, short: Math.max(0, -diff), extra: Math.max(0, diff) };
  }

  return {
    MIRRORS, VIDEO_EXT, ARCHIVE_EXT, SPACE_MARGIN, SIZE_TOLERANCE,
    decodeEntities, textOf, parseSize, qualityOf, kindOf, candidateKind,
    fileKey, displayName, searchUrls, parseSearch, parsePage, byQualityDesc,
    spaceVerdict, completedVerdict,
  };
});
