// The work's own wordmark, as the title treatment.
//
// A title is an image, not a line set in type: the work carries the mark
// it was released with (Chainsmoker Cat's distressed white wordmark, not
// the string "Chainsmoker Cat" in our heading font). This module is the
// pure half: given the ingested index and an item, it says which asset
// that work owns, how big it is, whether it is dark enough to vanish on
// the page ground, and what to render when there is none.
//
// Nothing here fetches. The asset is on disk, the size is in the index,
// so the box is reserved before the image decodes and no network call
// happens at render time.
//
// Where the assets come from, and what that means: `scripts/ingest-logos.py`
// pulls them from metahub, Stremio's image CDN, keyed on the IMDb id. It
// has no published terms and the marks belong to the rights holders; the
// app already takes its posters and stills from the same host. Fine to
// read, a redistribution question if this ever ships commercially. See
// the header of the ingest script and docs/engineering/CATALOGUE_DATA_CONTRACTS.md.
const WORDMARK = {
  height: 256,        // every asset is normalised to this height at ingest
  maxWidth: 768,      // ...and capped at this width
  darkBelow: 70,      // mean opaque luminance that disappears on the ground
  contrastBelow: 3.0, // WCAG contrast of the mark's colour against #101012
  displayHeight: 92,  // the design slot, in CSS px
  maxCharsOneLine: 26,
};

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// metahub keys on the IMDb id, so that is the id a work is looked up by,
// whether it arrived as a tt id or as an AniList row carrying imdb_id.
function imdbIdOf(item) {
  const raw = String(item?.imdb_id || item?.canonicalId || item?.id || "");
  const m = raw.match(/tt\d+/);
  return m ? m[0] : null;
}

function wordmarkAsset(index, item) {
  const tt = imdbIdOf(item);
  if (!tt || !index || typeof index !== "object") return null;
  const entry = index.entries?.[tt];
  if (!entry || !entry.file) return null;
  return { ...entry, id: tt };
}

// Two measurements, because one was not enough: a black mark and a dark
// orange one can carry the same mean luminance and only one of them
// disappears on the page ground (Blade Runner 2049 sits at 88 and reads
// as a smudge; Death Note at 17 reads fine once lifted). Luminance is
// kept, contrast against the ground decides, and either one can ask for
// the lift.
function wordmarkDark(asset) {
  if (!asset) return false;
  if (typeof asset.dark === "boolean") return asset.dark;
  return Number(asset.luminance) < WORDMARK.darkBelow;
}

function wordmarkLowContrast(asset) {
  if (!asset) return false;
  if (typeof asset.low_contrast === "boolean") return asset.low_contrast;
  if (asset.contrast == null) return false;
  return Number(asset.contrast) < WORDMARK.contrastBelow;
}

function wordmarkLift(asset) {
  if (!asset) return false;
  if (typeof asset.lift === "boolean") return asset.lift;
  return wordmarkDark(asset) || wordmarkLowContrast(asset);
}

// The fallback has to look deliberate, so the title is broken where a
// line would break in type: at a space near the middle, never mid-word,
// and only when it would not fit on one line.
function wordmarkLines(title, maxChars = WORDMARK.maxCharsOneLine) {
  const text = String(title || "").trim().replace(/\s+/g, " ");
  if (!text) return [];
  if (text.length <= maxChars) return [text];
  const words = text.split(" ");
  if (words.length === 1) return [text];
  let best = 1;
  let bestScore = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" ").length;
    const b = words.slice(i).join(" ").length;
    const score = Math.abs(a - b) + (Math.max(a, b) > maxChars ? 1000 : 0);
    if (score < bestScore) { bestScore = score; best = i; }
  }
  return [words.slice(0, best).join(" "), words.slice(best).join(" ")];
}

// The markup for one work: its wordmark, or its title in the same box.
// Both carry the same class so the box, the height and the alignment are
// identical whichever one a work gets, and neither is a hole.
function wordmarkMarkup(item, asset, opts = {}) {
  const title = String(item?.title || item?.name || "").trim();
  const cls = opts.className ? ` ${opts.className}` : "";
  if (asset && asset.file) {
    const w = Math.round(Number(asset.w) || WORDMARK.maxWidth);
    const h = Math.round(Number(asset.h) || WORDMARK.height);
    return `<img class="wmark${cls}" src="${esc(asset.file.startsWith("assets/")
      ? asset.file : `assets/logos/${asset.file}`)}" width="${w}" height="${h}"`
      + ` alt="${esc(title)}" decoding="async"`
      + `${wordmarkLift(asset) ? ' data-lift="1"' : ""}>`;
  }
  const lines = wordmarkLines(title, opts.maxChars);
  if (!lines.length) return "";
  const inner = lines.map((l) => `<b>${esc(l)}</b>`).join(" ");
  return `<span class="wmark wmark-type${cls}" data-lines="${lines.length}"`
    + ` role="heading" aria-level="${opts.level || 1}">${inner}</span>`;
}

module.exports = {
  WORDMARK, imdbIdOf, wordmarkAsset, wordmarkDark, wordmarkLowContrast,
  wordmarkLift, wordmarkLines, wordmarkMarkup, esc,
};
