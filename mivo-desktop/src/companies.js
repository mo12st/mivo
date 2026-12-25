// Production companies for a catalogue item.
//
// Measured 2026-12-23 against the live catalogue: the catalogue feed
// (Cinemeta) carries no company field at all — its meta object has
// cast, director, writer, genres, country and nothing else — so an
// item can only get companies from somewhere else. Two keyless
// sources were measured on 132 titles across eight catalogue pages:
//
//   Wikidata P272 (production company) by IMDb id, batched 40 ids per
//   query: 101/132 = 76.5% of titles, 84.6% of films, 61.7% of series.
//   Series rarely carry P272 at all; they carry P449 (network), which
//   is a different fact and is deliberately not read here.
//
//   English Wikipedia infobox (section 0 only, ~4KB a page): the 31
//   misses of the same sample all had an article and all yielded
//   companies, taking the sample to 132/132. Films put them in
//   `studio`, television in `company`.
//
// So Wikidata answers most titles in one request, and Wikipedia
// answers the rest one page at a time. Both are pure parsing here;
// main.js does the fetching and the caching.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoCompanies = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Infobox parameters that hold production companies. `studio` is the
  // film infobox's field (Dune -> Legendary Pictures); `company` is the
  // television infobox's (From -> MGM+ Studios).
  const INFOBOX_FIELDS = ["production_companies", "production_company",
    "studio", "studios", "company"];

  // Template names and placeholders that survive markup stripping. They
  // are what a list template's own name looks like once its braces are
  // gone, and shipping "Unbulleted list" as a studio is worse than
  // shipping nothing.
  const NOT_A_COMPANY = /^(?:unbulleted list|ubl|plainlist|plain list|indented plainlist|flatlist|hlist|cslist|list|bullet list|n\/a|none|tba|tbd|various|see below|independent)$/i;

  // A value that reads as a sentence is a broken infobox, not a company
  // (the live 2026 Odyssey article has a paragraph in `studio`).
  const SENTENCE = /\b(?:was|were|is|are|began|secured|announced|filmed|released|produced by|distributed by)\b/i;

  // Templates whose braces have to go before a name can be read. A list
  // template keeps what it lists; a wrapper keeps its first argument; an
  // annotation is dropped whole. Anything else is dropped too: a name
  // wrapped in an unknown template is rarer than a note that is not a
  // name, and a note shipped as a studio is the worse failure.
  const LIST_TEMPLATES = new Set(["plainlist", "plain list", "indented plainlist",
    "ubl", "unbulleted list", "flatlist", "hlist", "cslist", "bulletlist", "bulleted list"]);
  const KEEP_FIRST = new Set(["abbr", "nowrap", "nobr", "small", "lang", "ill", "nihongo"]);

  const uniq = (names) => {
    const seen = new Set(), out = [];
    for (const n of names) {
      const k = n.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k); out.push(n);
    }
    return out;
  };

  // Split a template body on its top-level pipes. A naive split breaks
  // [[AMC Networks|AMC Studios]] into two names, which is how the
  // network ended up listed beside the studio.
  function splitArgs(inner) {
    const args = [];
    let cur = "", depth = 0, link = 0;
    for (let i = 0; i < inner.length; i++) {
      const two = inner.slice(i, i + 2);
      if (two === "{{") { depth++; cur += two; i++; continue; }
      if (two === "}}") { depth--; cur += two; i++; continue; }
      if (two === "[[") { link++; cur += two; i++; continue; }
      if (two === "]]") { link = Math.max(0, link - 1); cur += two; i++; continue; }
      if (inner[i] === "|" && depth === 0 && link === 0) { args.push(cur); cur = ""; continue; }
      cur += inner[i];
    }
    args.push(cur);
    return args;
  }

  // Balanced-template removal. A regex cannot do this: the footnote
  // {{efn|Credited as Entertainment One for seasons 1-2}} inside a list
  // once ate the closing braces and with them every name after it.
  function stripTemplates(s) {
    let out = String(s);
    for (let guard = 0; guard < 200; guard++) {
      const start = out.indexOf("{{");
      if (start < 0) break;
      let depth = 0, end = -1;
      for (let i = start; i < out.length - 1; i++) {
        if (out[i] === "{" && out[i + 1] === "{") { depth++; i++; continue; }
        if (out[i] === "}" && out[i + 1] === "}") {
          depth--; i++;
          if (depth === 0) { end = i + 1; break; }
        }
      }
      if (end < 0) {                       // unclosed: drop the braces only
        out = out.slice(0, start) + " " + out.slice(start + 2);
        continue;
      }
      // end points one past the closing pair, so the body stops two
      // characters earlier: slicing at end - 1 kept a stray brace and
      // ate the character that followed it.
      const parts = splitArgs(out.slice(start + 2, end - 2));
      const name = parts[0].trim().toLowerCase();
      const args = parts.slice(1);
      let repl = " ";
      if (LIST_TEMPLATES.has(name)) repl = "\n" + args.join("\n");
      else if (KEEP_FIRST.has(name) && args.length) repl = args[0];
      out = out.slice(0, start) + repl + out.slice(end);
    }
    return out;
  }

  // One infobox value -> company names. Handles the shapes the live
  // articles actually use: {{Plainlist|* [[A]]\n* [[B]]}}, bare
  // wikilinks, <br>-separated names, refs and comments between them,
  // and per-season annotations like "[[Apple Studios]] (season 2)".
  function companyNames(raw) {
    if (typeof raw !== "string" || !raw.trim()) return [];
    let s = raw;
    s = s.replace(/<!--[\s\S]*?-->/g, " ");
    s = s.replace(/<ref[^>/]*\/>/gi, " ");
    s = s.replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, " ");
    s = s.replace(/<ref[^>]*>[\s\S]*$/gi, " ");
    s = s.replace(/<[^>]+>/g, " ");           // <br>, <small>, <ref leftover
    s = stripTemplates(s);
    s = s.replace(/\{\{|\}\}/g, "\n");
    s = s.replace(/^\s*\*+\s*/gm, "");
    s = s.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2");
    s = s.replace(/\[\[([^\]]+)\]\]/g, "$1");
    s = s.replace(/''+/g, "");
    const parts = s.split(/\n+|\||·|•/);
    const out = [];
    for (let p of parts) {
      p = p.trim().replace(/^[\s*,;:]+|[\s*,;:]+$/g, "");
      // "Apple Studios (season 2)" is still Apple Studios; the
      // parenthetical is an annotation, never part of the name.
      p = p.replace(/\s*\((?:season|seasons|series|pilot|TV special)[^)]*\)\s*$/i, "");
      p = p.replace(/\s*\([^)]*\)\s*$/, "");
      p = p.replace(/[\s(]+$/, "");
      p = p.replace(/\s{2,}/g, " ").trim();
      if (!p) continue;
      if (NOT_A_COMPANY.test(p)) continue;
      if (/^credited as\b/i.test(p)) continue;
      if (/\bfor seasons?\b/i.test(p)) continue;
      if (p.length > 70 || /[.!?]$/.test(p)) continue;
      if (SENTENCE.test(p)) continue;
      if (!/[a-z\u0600-\u06FF]/i.test(p)) continue;   // bare numbers/years
      out.push(p);
    }
    return uniq(out).slice(0, 6);
  }

  // A company's article, read from the wikilink that named it. The
  // displayed name is not enough to resolve an entity - a label lookup
  // for "Netflix" answers four different items - but the article a
  // person linked is exact, and one wbgetentities call turns up to 50
  // article titles into Q-ids.
  function linkTargets(raw) {
    const out = {};
    if (typeof raw !== "string") return out;
    for (const m of raw.matchAll(/\[\[([^\]|]+)\|([^\]]+)\]\]/g)) {
      const target = m[1].trim(), label = m[2].trim();
      if (target && label && !out[label]) out[label] = target;
    }
    for (const m of raw.matchAll(/\[\[([^\]|]+)\]\]/g)) {
      const target = m[1].trim();
      if (target && !out[target]) out[target] = target;
    }
    return out;
  }

  // A stable key a route can take. The Q-id is the real identity; the
  // slug is what is left when Wikidata has no id for a company, and it
  // is the same string every time the same name appears.
  function companySlug(name) {
    const raw = String(name || "").trim();
    // Decomposing an Arabic name splits its hamza into a separate mark
    // that then reads as a separator, so only Latin is folded.
    const s = /[\u0600-\u06FF]/.test(raw) ? raw
      : raw.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
    return s.toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9\u0600-\u06FF]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64);
  }

  // What a tile shows when there is no logo: the initials, not a blank
  // square. "Warner Bros. Entertainment" -> WB, "MAPPA" -> MA.
  function companyInitials(name) {
    const words = String(name || "").replace(/[^\p{L}\p{N} ]+/gu, " ")
      .split(/\s+/).filter(Boolean);
    if (!words.length) return "?";
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return (words[0][0] + words[1][0]).toUpperCase();
  }

  // The lead section opens with a run of other templates (Short
  // description, Use mdy dates, ...), so the infobox is found by name
  // and everything is read inside it. Returns {field, names} or null.
  function companiesFromInfobox(wikitext) {
    if (typeof wikitext !== "string" || !wikitext) return null;
    const lines = wikitext.split("\n");
    const opens = (s) => (s.match(/\{\{/g) || []).length;
    const closes = (s) => (s.match(/\}\}/g) || []).length;
    const head = lines.findIndex((l) => /\{\{\s*infobox/i.test(l));
    if (head < 0) return null;
    // The infobox ends on the line that closes its outermost braces.
    let depth = 0, end = lines.length - 1;
    for (let i = head; i < lines.length; i++) {
      depth += opens(lines[i]) - closes(lines[i]);
      if (depth <= 0) { end = i; break; }
    }
    // Depth at the start of each line, so a parameter that sits inside
    // {{Plainlist|...}} is a value line and the next one at depth 0 is
    // the next parameter.
    const startDepth = [];
    let d = 0;
    for (let i = head; i <= end; i++) { startDepth.push(d); d += opens(lines[i]) - closes(lines[i]); }
    let field = null, start = -1;
    for (let i = head; i <= end; i++) {
      if (startDepth[i - head] !== 1) continue;
      const m = /^\s*\|\s*([A-Za-z_ ]+?)\s*=/.exec(lines[i]);
      if (!m) continue;
      const key = m[1].trim().toLowerCase().replace(/\s+/g, "_");
      if (!INFOBOX_FIELDS.includes(key)) continue;
      field = key; start = i; break;
    }
    if (start < 0) return null;
    const value = [];
    for (let i = start; i <= end; i++) {
      if (i > start && startDepth[i - head] === 1
        && /^\s*\|\s*[A-Za-z_ ]+\s*=/.test(lines[i])) break;
      value.push(lines[i]);
    }
    const raw = value.join("\n").split("=").slice(1).join("=");
    const names = companyNames(raw);
    if (!names.length) return null;
    const links = linkTargets(raw);
    const articles = {};
    for (const n of names) if (links[n]) articles[n] = links[n];
    return { field, names, articles };
  }

  // ---------- Wikidata ----------
  // One query answers a whole catalogue page: 40 ids per request keeps
  // the URL far under any gateway limit while still covering a rail of
  // 24 in a single round trip.
  const WIKIDATA_BATCH = 40;

  function wikidataQuery(ids, lang) {
    const clean = (ids || []).filter((id) => /^tt\d+$/.test(String(id)));
    if (!clean.length) return null;
    // Arabic first when the interface is Arabic: the label service falls
    // back to English for a company with no Arabic label, so asking in
    // the interface language never costs a name.
    const languages = lang === "ar" ? "ar,en" : "en,ar";
    const values = clean.map((id) => `"${id}"`).join(" ");
    return "SELECT ?imdb ?company ?companyLabel ?article WHERE {"
      + ` VALUES ?imdb { ${values} }`
      + " ?work wdt:P345 ?imdb ."
      // P272 on a person is a Wikidata mistake (Elf lists its own
      // actors); a human is never a production company.
      + " OPTIONAL { ?work wdt:P272 ?company ."
      + " FILTER NOT EXISTS { ?company wdt:P31 wd:Q5 } }"
      + " OPTIONAL { ?article schema:about ?work ;"
      + " schema:isPartOf <https://en.wikipedia.org/> . }"
      + ` SERVICE wikibase:label { bd:serviceParam wikibase:language "${languages}". }`
      + " }";
  }

  function parseWikidata(json) {
    const out = { companies: {}, companyIds: {}, articles: {} };
    const rows = json?.results?.bindings;
    if (!Array.isArray(rows)) return out;
    for (const b of rows) {
      const imdb = b?.imdb?.value;
      if (!imdb) continue;
      const label = b?.companyLabel?.value;
      // An unlabelled entity comes back as its Q-id; that is not a name.
      if (label && !/^Q\d+$/.test(label)) {
        const list = out.companies[imdb] || (out.companies[imdb] = []);
        const ids = out.companyIds[imdb] || (out.companyIds[imdb] = []);
        if (!list.some((n) => n.toLowerCase() === label.toLowerCase())) {
          list.push(label);
          // The Q-id is the identity a route and a logo both need.
          const qid = String(b?.company?.value || "").split("/").pop();
          ids.push(/^Q\d+$/.test(qid) ? qid : null);
        }
      }
      const article = b?.article?.value;
      if (article && !out.articles[imdb]) {
        const m = /\/wiki\/(.+)$/.exec(article);
        if (m) {
          try {
            out.articles[imdb] = decodeURIComponent(m[1]).replace(/_/g, " ");
          } catch { out.articles[imdb] = m[1].replace(/_/g, " "); }
        }
      }
    }
    for (const k of Object.keys(out.companies)) out.companies[k] = out.companies[k].slice(0, 6);
    return out;
  }

  // Wikipedia article titles come from the same Wikidata answer
  // (schema:about sitelink), so the fallback costs one request per
  // title and never a search.
  function wikipediaUrl(article) {
    return "https://en.wikipedia.org/w/api.php?action=parse&format=json"
      + "&prop=wikitext&section=0&redirects=1&origin=*&page="
      + encodeURIComponent(String(article || "").replace(/ /g, "_"));
  }

  function wikitextOf(json) {
    return json?.parse?.wikitext?.["*"] || "";
  }

  // ---------- company identity and logo ----------
  // Wikidata's own article sitelinks turn the article a wikilink named
  // into the one Q-id it belongs to, 50 titles a call.
  const ENTITIES_BATCH = 50;

  function wikipediaIdsUrl(titles) {
    const clean = (titles || []).map((t) => String(t || "").trim())
      .filter(Boolean).slice(0, ENTITIES_BATCH);
    if (!clean.length) return null;
    return "https://en.wikipedia.org/w/api.php?action=query&format=json"
      + "&prop=pageprops&ppprop=wikibase_item&redirects=1&origin=*&titles="
      + encodeURIComponent(clean.join("|"));
  }

  // Wikipedia follows the redirect and hands back the item id, so a
  // company whose article was renamed still resolves. wbgetentities
  // does neither without extra parameters it refuses in bulk.
  function parseWikipediaIds(json) {
    const out = {};
    const pages = json?.query?.pages || {};
    const byTitle = {};
    for (const key of Object.keys(pages)) {
      const page = pages[key];
      const qid = page?.pageprops?.wikibase_item;
      if (page?.title && qid) byTitle[page.title] = qid;
    }
    const chain = new Map();
    for (const n of json?.query?.normalized || []) chain.set(n.from, n.to);
    for (const r of json?.query?.redirects || []) chain.set(r.from, r.to);
    for (const [title, qid] of Object.entries(byTitle)) {
      let t = title;
      for (let i = 0; i < 4 && chain.has(t); i++) t = chain.get(t);
      out[title] = qid;
      if (t !== title) out[t] = qid;
    }
    // The titles that were asked for may only exist as a redirect
    // source; walk each one forward to the page that answered.
    for (const asked of json?.query?.normalized?.map((n) => n.from) || []) {
      let t = asked;
      for (let i = 0; i < 4 && chain.has(t); i++) t = chain.get(t);
      if (byTitle[t]) out[asked] = byTitle[t];
    }
    return out;
  }

  // P154 is the logo property: a Commons file, so it comes with a
  // licence and a thumbnail and needs no scraping.
  function logoQuery(qids) {
    const clean = (qids || []).filter((id) => /^Q\d+$/.test(String(id)));
    if (!clean.length) return null;
    return "SELECT ?item ?logo WHERE { VALUES ?item { "
      + clean.map((id) => "wd:" + id).join(" ") + " } ?item wdt:P154 ?logo . }";
  }

  function parseLogoBindings(json) {
    const out = {};
    for (const b of json?.results?.bindings || []) {
      const qid = String(b?.item?.value || "").split("/").pop();
      const file = String(b?.logo?.value || "").split("/").pop();
      if (!qid || !file) continue;
      try { out[qid] = decodeURIComponent(file); } catch { out[qid] = file; }
    }
    return out;
  }

  // Special:FilePath serves a thumbnail of any width from the file name
  // alone, so no second API call is needed to turn a file into an image.
  function logoUrl(file) {
    if (!file) return null;
    return "https://commons.wikimedia.org/wiki/Special:FilePath/"
      + encodeURIComponent(String(file).replace(/ /g, "_")) + "?width=240";
  }


  // Reverse lookup for a company page: every work Wikidata credits to
  // this exact Q-id through P272. The Q-id is required — resolving a
  // company from its display name is ambiguous, so no Q-id means no
  // reverse list rather than a guessed one.
  function companyWorksQuery(qid, lang) {
    if (!/^Q\d+$/.test(String(qid || ""))) return null;
    const languages = lang === "ar" ? "ar,en" : "en,ar";
    return "SELECT ?work ?workLabel ?imdb ?type ?date WHERE {"
      + ` ?work wdt:P272 wd:${qid} .`
      + " OPTIONAL { ?work wdt:P345 ?imdb . }"
      + " OPTIONAL { ?work wdt:P31 ?type . }"
      + " OPTIONAL { ?work wdt:P577 ?date . }"
      + ` SERVICE wikibase:label { bd:serviceParam wikibase:language "${languages}". }`
      // Deterministic truncation: newest first, never an
      // arbitrary 400 of a larger catalogue (SYS-A04).
      + " } ORDER BY DESC(?date) LIMIT 400";
  }

  const SERIES_TYPES = new Set(["Q5398426", "Q15416", "Q1259759",
    "Q3464665", "Q581714"]);
  const FILM_TYPES = new Set(["Q11424", "Q24856", "Q1261214",
    "Q20650540", "Q29168811"]);
  function parseCompanyWorks(json) {
    const byKey = new Map();
    for (const b of json?.results?.bindings || []) {
      const label = b?.workLabel?.value;
      if (!label || /^Q\d+$/.test(label)) continue;
      const imdb = /^tt\d+$/.test(b?.imdb?.value || "") ? b.imdb.value : null;
      const workQid = String(b?.work?.value || "").split("/").pop();
      const key = imdb || workQid || label.toLowerCase();
      const type = String(b?.type?.value || "").split("/").pop();
      const year = String(b?.date?.value || "").match(/^(\d{4})/)?.[1] || null;
      const cur = byKey.get(key) || { id: imdb, title: label, year,
        media_type: null, _workQid: /^Q\d+$/.test(workQid) ? workQid : null };
      if (SERIES_TYPES.has(type)) cur.media_type = "series";
      else if (FILM_TYPES.has(type) && !cur.media_type) cur.media_type = "movie";
      if (!cur.year && year) cur.year = year;
      byKey.set(key, cur);
    }
    return [...byKey.values()]
      .filter((x) => x.id && x.media_type)
      .sort((a, b) => String(b.year || "").localeCompare(String(a.year || ""))
        || a.title.localeCompare(b.title));
  }

  // ---------- rails ----------
  // A rail is only a rail when the same company stands behind more than
  // a couple of titles: two is a coincidence, three is a row. Measured
  // on 132 live titles: 183 distinct companies, 48 on two or more, 17
  // on three or more.
  function companyRails(items, opts) {
    const min = opts?.min ?? 3;
    const max = opts?.max ?? 6;
    const cap = opts?.cap ?? 24;
    const groups = new Map();
    for (const item of items || []) {
      const refs = (item && item.companyRefs)
        || ((item && item.companies) || []).map((name) => ({ name }));
      for (const ref of refs) {
        const name = String(ref?.name || "").trim();
        if (!name) continue;
        const key = ref.id || ref.slug || companySlug(name);
        const g = groups.get(key) || { ref, items: [] };
        if (!g.items.includes(item)) g.items.push(item);
        groups.set(key, g);
      }
    }
    return [...groups.values()]
      .filter((g) => g.items.length >= min)
      .sort((a, b) => b.items.length - a.items.length
        || String(a.ref.name).localeCompare(String(b.ref.name)))
      .slice(0, max)
      .map((g) => ({ company: g.ref.name, id: g.ref.id || null,
        slug: g.ref.slug || companySlug(g.ref.name),
        logo: g.ref.logo || null,
        initials: g.ref.initials || companyInitials(g.ref.name),
        count: g.items.length, items: g.items.slice(0, cap) }));
  }

  return { INFOBOX_FIELDS, WIKIDATA_BATCH, ENTITIES_BATCH, companyNames,
    companiesFromInfobox, linkTargets, companySlug, companyInitials,
    wikidataQuery, parseWikidata, wikipediaUrl, wikitextOf,
    wikipediaIdsUrl, parseWikipediaIds, logoQuery, parseLogoBindings, logoUrl,
    companyWorksQuery, parseCompanyWorks,
    companyRails };
});
