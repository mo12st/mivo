// Items 1-8 then 11-12 (local batch on the v1.8.146 tree).
// Behavioral/DOM tests: real functions extracted from src/main.js
// and executed with stubbed dependencies; artwork/orchestrator/
// i18n are required for real. No network, no push, no bump.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const main = fs.readFileSync(path.join(root, "src/main.js"), "utf8")
  .replace(/\r\n/g, "\n");
const css = fs.readFileSync(path.join(root, "src/styles.css"), "utf8");
const ORCH = require("../src/orchestrator.js");
const ART = require("../src/artwork.js");
const I18N = require("../src/i18n.js");
const extract = (start, end) => {
  const a = main.indexOf(start);
  assert.ok(a >= 0, "missing marker: " + start);
  const b = main.indexOf(end, a);
  assert.ok(b > a, "missing end marker: " + end);
  return main.slice(a, b);
};
const esc = (v) => String(v ?? "").replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ic = (n) => `<svg data-ic="${n}"></svg>`;

// ---------- items 1-4 helpers ----------
function loadHelpers(lang = "ar") {
  const settings = { lang };
  const t = (k) => I18N.t(settings.lang, k);
  const genreLabel = (g) => settings.lang === "ar" || settings.lang === "eg"
    ? ({ Action: "أكشن", Drama: "دراما" }[g] || g) : g;
  const sourceLabel = (x) => x ? String(x).replace(/_/g, " ").toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase()) : x;
  return new Function("settings", "t", "esc", "ORCH", "genreLabel", "sourceLabel",
    extract("// Items 1-4:", "// End items 1-4 helpers")
    + `; return { isArUi, hasArabicScript, displayTitle, languageLabel,
      countryLabel, tagLabel, formatValueLabel, sourceValueLabel,
      ratingOutOf10, seasonChipLabel, derivedSeasonNumber, STATUS_AR };`)(
    settings, t, esc, ORCH, genreLabel, sourceLabel);
}

test("1: known values localize in Arabic UI, unknown stays honest", () => {
  const h = loadHelpers("ar");
  assert.equal(h.languageLabel("Japanese"), "اليابانية");
  assert.equal(h.languageLabel("English"), "الإنجليزية");
  assert.equal(h.countryLabel("Japan"), "اليابان");
  assert.equal(h.countryLabel("United States"), "الولايات المتحدة");
  assert.equal(h.tagLabel("Super Power"), "قوى خارقة");
  assert.equal(h.tagLabel("Action"), "أكشن");
  assert.equal(h.tagLabel("Some Obscure Tag"), "Some Obscure Tag",
    "unknown tag is real data, never invented Arabic");
  assert.equal(h.formatValueLabel("TV"), "مسلسل تلفزيوني");
  assert.equal(h.formatValueLabel("MOVIE"), "فيلم");
  assert.equal(h.sourceValueLabel("LIGHT_NOVEL"), "رواية خفيفة");
  assert.equal(h.sourceValueLabel("MANGA"), "مانغا");
  assert.equal(h.STATUS_AR.Ended, "انتهى");
  const en = loadHelpers("en");
  assert.equal(en.languageLabel("Japanese"), "Japanese");
  assert.equal(en.formatValueLabel("TV"), "TV");
});

test("1: Arabic-name field only counts with Arabic script", () => {
  const h = loadHelpers("ar");
  assert.equal(h.displayTitle({ title: "Frieren", ar_title: "فريرين" }), "فريرين");
  assert.equal(h.displayTitle({ title: "Frieren", ar_title: "Frieren EN" }),
    "Frieren", "English text in ar_title is not an Arabic name");
  assert.equal(h.displayTitle({ title: "Frieren" }), "Frieren");
  assert.equal(loadHelpers("en")
    .displayTitle({ title: "Frieren", ar_title: "فريرين" }), "Frieren");
  // Work-page wiring: localized kv values, format (not a second
  // Type), Arabic-title row gated on script, story labelled with
  // an honest source-language note instead of fake translation.
  assert.ok(main.includes('[t("language"), languageLabel(item.language)]'));
  assert.ok(main.includes('[t("country"), countryLabel(item.country)]'));
  // The tags cell is the one fact that runs long: it asks for the full
  // width of the table instead of squeezing eight lines into one column.
  assert.ok(main.includes('[t("tags"), item.tags?.map(tagLabel).join(", "), null, null, null, true]'));
  assert.ok(main.includes('[t("sourceMaterial"), sourceValueLabel(item.source)]'));
  assert.ok(main.includes('[[t("format"), formatValueLabel(item.format)]]'));
  assert.ok(main.includes('[t("arabicTitle"), isArUi() && hasArabicScript(item.ar_title) ? item.ar_title : null]'),
    "the Arabic name renders in the Arabic interface only, never beside the English one");
  assert.ok(main.includes('t("storySourceEnglish")'));
  assert.equal(I18N.t("ar", "story"), "القصة");
  assert.match(I18N.t("ar", "storySourceEnglish"), /بالإنجليزية من المصدر/);
});

test("4: rating reads 8.8 / 10 bidi-safe in RTL", () => {
  const h = loadHelpers("ar");
  assert.equal(h.ratingOutOf10("8.8"), '<bdi dir="ltr">8.8 / 10</bdi>');
  assert.ok(main.includes("ratingOutOf10(item.rating)"));
  assert.ok(main.includes('<bdi dir="ltr">${score.toFixed(1)}<small> / 10</small></bdi>'));
  assert.ok(!main.includes("`${item.rating} / 10`"));
});

// ---------- item 2: episode rows ----------
function loadEpisodes(lang = "ar") {
  const settings = { lang, spoilers: false };
  const t = (k) => I18N.t(lang, k);
  return new Function("settings", "t", "esc", "ic", "ORCH", "epPhGrad",
    "epDesc", "watchedEps", "nextEpisode", "progressFor", "progressBar",
    "isFavEpisode", "art", "fmtDate", "playCtx", "playerFailState",
    extract("function episodesHtml(", "// Episode art/metadata")
    + "; return episodesHtml;")(
    settings, t, esc, ic, ORCH, ART.epPhGrad,
    false, () => new Set(), () => null, () => null, () => "",
    () => false,
    (i) => `<div class="art"><img src="${i.backdrop_url}"></div>`,
    (d) => d, null, null);
}
const epItem = (eps) => ({ title: "Show", episodes: eps,
  backdrop_url: "https://x/back.jpg", poster_url: "https://x/post.jpg" });

test("2: generic episode name localizes, number named once", () => {
  const html = loadEpisodes("ar")(epItem([
    { season: 1, episode: 5, name: "Episode 5", thumbnail_url: null },
    { season: 1, episode: 6, name: "Episode 6", thumbnail_url: null },
  ]), 1);
  assert.ok(html.includes("الحلقة 5"));
  assert.ok(!html.includes("Episode 5"), "no English generic name");
  assert.ok(!html.includes('class="en"'), "no duplicate number column");
  // Changed deliberately (2026-12-24): the empty plate now carries the
  // episode number and title, so a season with no art reads E1..E12 instead
  // of a row of grey boxes. The rule that still holds is that the row does
  // not repeat the season/episode a third time under the title.
  assert.ok(html.includes(">E5<"), "the empty plate names the episode number");
  assert.ok(!html.includes("S1 · E5"), "no SxEx repeat under the title");
  assert.equal((html.match(/الحلقة 5/g) || []).length >= 1, true);
  // Neutral varied placeholders, not the same red gradient.
  const grads = [...html.matchAll(/--ph1:(#[0-9A-Fa-f]{6})/g)].map((m) => m[1]);
  assert.equal(grads.length, 2);
  assert.notEqual(grads[0], grads[1], "placeholder varies per episode");
  assert.ok(!grads.includes("#761D2C") && !grads.includes("#B92D40"),
    "not the red placeholder palette");
  assert.ok(html.includes("ep-ph"));
});

test("2: real title kept, localized Season/Episode line, real still used", () => {
  const html = loadEpisodes("ar")(epItem([
    { season: 2, episode: 3, name: "The Real Title",
      thumbnail_url: "https://image.tmdb.org/t/p/w780.jpg",
      released: "2026-01-02" },
  ]), 2);
  assert.ok(html.includes("The Real Title"));
  assert.ok(html.includes("الموسم 2 · الحلقة 3"));
  assert.ok(html.includes("/w185."), "real still, small size");
  assert.ok(!html.includes("ep-ph"));
});

// ---------- item 3: season chips ----------
test("3: chip leads Season N, derived name secondary, series name suppressed", () => {
  const h = loadHelpers("ar");
  assert.deepEqual(h.seasonChipLabel(2, "Steel Ball Run", "JoJo"),
    { main: "الموسم 2", sub: "Steel Ball Run" });
  assert.deepEqual(h.seasonChipLabel(2, "JoJo", "JoJo"),
    { main: "الموسم 2", sub: null });
  assert.equal(h.derivedSeasonNumber({ title: "Show" },
    { title: "Show Season 2", _relationKind: "sequel" }), 2);
  assert.equal(h.derivedSeasonNumber({ title: "Show" },
    { title: "Show Part Two", _relationKind: "sequel" }), 2,
    "sequel relation implies next season");
  assert.equal(h.derivedSeasonNumber({ title: "Show Season 3" },
    { title: "Show", _relationKind: "prequel" }), 2);
  assert.ok(main.includes('class="chip-sub"'));
  assert.ok(!main.includes("b.textContent = i.title"),
    "derived chip no longer shows only the series name");
});

test("3: season selector DOM chips all lead with Season N", () => {
  const settings = { lang: "ar" };
  const t = (k) => I18N.t("ar", k);
  const h = loadHelpers("ar");
  const html = new Function("t", "esc", "ic", "ORCH", "seasonMetaOf",
    "view", "seasonChipLabel",
    extract("function seasonSelectorHtml(", "// Keep the selected number")
    + "; return seasonSelectorHtml;")(
    t, esc, ic, ORCH,
    (item, n) => n === 2 ? { season: 2, name: "Steel Ball Run", poster: "https://x/sbr.jpg" } : null,
    "details", h.seasonChipLabel)(
    { title: "JoJo", episodes: [
      { season: 1, episode: 1 }, { season: 2, episode: 1 }] }, [1, 2], 1);
  assert.ok(html.includes("الموسم 1"));
  assert.ok(html.includes('الموسم 2<small class="chip-sub"'));
  assert.ok(html.includes("Steel Ball Run</small>"));
});

// ---------- items 5-6: failure, Sources, Escape ----------
function loadFail() {
  const els = {};
  const mkEl = () => ({ id: "", className: "", innerHTML: "", style: {},
    attrs: {}, setAttribute(k, v) { this.attrs[k] = v; },
    querySelector: () => ({ focus() {} }) });
  const player = { classList: { _s: new Set(["show", "warming"]),
      add(...c) { c.forEach((x) => this._s.add(x)); },
      remove(...c) { c.forEach((x) => this._s.delete(x)); },
      contains(c) { return this._s.has(c); } },
    children: [], prepend(x) { this.children.unshift(x); },
    appendChild(x) { this.children.push(x); },
    querySelector(sel) {
      return this.children.find((c) =>
        sel === ".pl-start" ? c.className === "pl-start"
        : c.id === "pl-fail") || null;
    } };
  const $ = (sel) => sel === "#player" ? player
    : sel === "#pl-fail" ? player.querySelector("#pl-fail")
    : sel === "#find-note" ? { setAttribute() {} } : null;
  const document = { createElement: mkEl };
  let failState = null;
  // The card's markup lives in its own module now; the harness hands it in the
  // way the app's window does, so this still tests the shipped template.
  globalThis.window = { MivoFailCard: require("../src/fail-card.js") };
  const fn = new Function("$", "document", "diagPlay", "diagWork",
    "playerStill", "t", "esc", "ic", "playerFailState", "reportHuntGiveUp",
    "stopNativePlayback", "playCtx",
    extract("function paintPlayerFail(", "// A failure before the player")
    + "; return paintPlayerFail;")(
    $, document, () => {}, () => "work", () => "https://x/back.jpg",
    (k) => I18N.t("ar", k), esc, ic, failState,
    // The hunt timeline's give-up line is written from this funnel; it is
    // measured elsewhere and is not this test's subject.
    () => false, () => {}, null);
  return { fn, player };
}

test("5: fail shell has icon, reason, retry, sources, backdrop", () => {
  const { fn, player } = loadFail();
  assert.equal(fn({ id: "tt1", title: "Film" }, null, "failReasonNoSource"), true);
  assert.ok(player.classList.contains("error"));
  assert.ok(!player.classList.contains("warming"));
  const bg = player.children.find((c) => c.className === "pl-start");
  assert.ok(bg, "backdrop element present");
  assert.match(bg.style.backgroundImage, /back\.jpg/);
  const box = player.children.find((c) => c.id === "pl-fail");
  assert.ok(box.innerHTML.includes('data-ic="alert"'), "icon");
  assert.ok(box.innerHTML.includes("مفيش سيرفر رجّع"), "reason");
  assert.ok(box.innerHTML.includes('data-a="pretry"'), "retry");
  assert.ok(box.innerHTML.includes('data-a="psources"'), "sources");
  assert.ok(css.includes(".pl.error .pl-start{opacity:.92}"),
    "backdrop visible, not opacity 0");
  // Quiet hunt end paints this shell, not the grey 13px note.
  const quiet = extract("const quietHuntEnd", "const onProgress");
  assert.ok(quiet.includes('paintPlayerFail(item, episode, "failReasonNoSource")'));
  assert.ok(!quiet.includes("note.textContent = message"));
});

test("6: Sources opens in fullscreen; Escape exits player", () => {
  assert.ok(main.includes(
    '(document.fullscreenElement || $("#layer")).appendChild(s)'),
    "modal mounts inside fullscreen element");
  assert.ok(main.includes("if (!playCtx && nowPlaying?.item)"),
    "Sources builds context instead of dead-clicking");
  const globalKeys = extract('document.addEventListener("keydown", (e) => {\n  const playerOpen',
    "// Mouse back button");
  assert.ok(globalKeys.includes('e.key === "Escape" && playerOpen'));
  assert.ok(globalKeys.includes("backFromPlayer()"));
  assert.ok(globalKeys.includes('else if ($("#modal")) closeModal()'),
    "modal closes first, player second");
  assert.ok(main.includes('navigator.keyboard?.lock?.(["Escape"])'),
    "Escape delivered in fullscreen where supported");
  assert.ok(!main.includes('k === "Escape" && !document.fullscreenElement'),
    "fullscreen no longer swallows Escape");
});

// ---------- items 7-8: settings entry, badge ----------
test("7: Settings has a direct top-bar entry, not avatar-only", () => {
  const top = extract("function renderTop()", "function applyLang()");
  assert.ok(top.includes('class="ib top-settings'));
  assert.ok(top.includes('data-a="nav" data-to="settings"'));
  assert.ok(top.indexOf("top-settings") < top.indexOf("prof-top"),
    "settings sits in the top bar beside the avatar");
});

test("8: hero thumb is labelled with the title; count badge explained", () => {
  // F direction (approved 2026-12-23): the five thumbnails across the
  // bottom of the hero became five dots. The intent stands - the control
  // names the work it switches to - so it is asserted on the dot.
  assert.ok(main.includes(
    'class="spot-dot${k === spIdx ? " on" : ""}" aria-label="${esc(displayTitle(i))}"'));
  assert.ok(!main.includes('spot-thumb-t" aria-hidden="true">${String(k + 1)'),
    "no unexplained 02 badge");
  assert.ok(css.includes(
    ".rail .rh h2::before,.sec>h3::before,.snav button::before{content:none!important"),
    "02 section-number counter badges removed");
  const sync = extract("function syncDlBadge()", "function closeCc()");
  assert.ok(sync.includes('`${t("downloads")}: ${n}`'));
  assert.ok(sync.includes('prof.setAttribute("aria-label"'));
});

// ---------- item 11: hero backdrop smaller/deferred ----------
test("11: banner sharpens to medium on idle, never large at 2.5s", () => {
  const idle = [];
  const bannerArt = new Function("phGrad", "artCandidates", "esc",
    "artKnown", "art", "ORCH", "liteMode", "idleMain",
    extract("const bannerArt = (i) => {", "// The work's own logo")
    + "; return { bannerArt, startBannerBig };")(
    ART.phGrad, ART.artCandidates, esc, new Set(),
    () => '<div class="art"></div>', ORCH, () => false,
    (fn, ms) => idle.push({ fn, ms }));
  const html = bannerArt.bannerArt({ title: "Film", id: "tt123",
    backdrop_url: "https://images.metahub.space/background/medium/tt123/img" });
  // v1.8.155, his order: the banner requests the good resolution
  // first, eagerly and at high priority, beside the small one.
  assert.ok(html.includes("/background/small/tt123/img"), "small still paints");
  assert.ok(html.includes('src="https://images.metahub.space/background/medium/tt123/img"'),
    "the good resolution is requested, not deferred");
  assert.ok(!html.includes('data-src="https://images.metahub.space/background/medium/tt123/img"'),
    "no idle deferral for the visible banner");
  assert.ok(!html.includes("/background/large/"), "477KB large is still gone");
  assert.ok(!html.includes('fetchpriority="low"'), "the banner is not low priority");
  // The idle helper still exists for the grid path, but the banner no
  // longer waits for it.
  assert.equal(idle.length, 0, "the banner did not schedule an idle upgrade");
  assert.equal(ORCH.artUpgradeUrl({},
    "https://images.metahub.space/background/small/tt1/img", true),
    "https://images.metahub.space/background/medium/tt1/img");
  assert.equal(ORCH.artUpgradeUrl({},
    "https://images.metahub.space/background/medium/tt1/img", true), null);
});

test("11/12: only priority art upgrades; cards keep the light cover", () => {
  const artImg = new Function("artCandidates", "artKnown", "ORCH", "esc",
    extract("const artImg = (i, backdrop", "// Prefetch: warm")
    + "; return artImg;")(ART.artCandidates, new Set(), ORCH, esc);
  const ani = { title: "Anime",
    poster_url: "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1-a.jpg",
    poster_alt_url: "https://s4.anilist.co/file/anilistcdn/media/anime/cover/extraLarge/bx1-a.jpg" };
  const card = artImg(ani, false, "", false);
  assert.ok(card.includes("/cover/medium/"), "card paints medium cover");
  assert.ok(!card.includes("data-upgrade"), "card never upgrades to extraLarge");
  const details = artImg(ani, false, "", true);
  assert.ok(details.includes("/cover/medium/"), "details paints medium first");
  assert.ok(details.includes('data-upgrade="https://s4.anilist.co/file/anilistcdn/media/anime/cover/extraLarge/bx1-a.jpg"'),
    "details poster still sharpens");
  const hero = artImg({ title: "Film", id: "tt9",
    backdrop_url: "https://images.metahub.space/background/medium/tt9/img" },
    true, "", true);
  assert.ok(hero.includes("/background/small/"));
  assert.ok(hero.includes("/background/medium/"));
  assert.ok(!hero.includes("/background/large/"));
});

// ---------- item 12: AniList smaller cover ----------
test("12: artwork rewrites AniList cover to medium first", () => {
  const large = "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1-a.jpg";
  assert.deepEqual(ART.anilistVariants(large), [
    "https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/bx1-a.jpg",
    large]);
  const cands = ART.artCandidates({ poster_url: large,
    poster_alt_url: large.replace("/large/", "/extraLarge/") }, false);
  assert.equal(cands[0],
    "https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/bx1-a.jpg");
  assert.ok(!cands.some((u) => u.includes("/extraLarge/")),
    "extraLarge is not a card candidate");
  // Backdrop slot keeps the given art (no poster shrink there).
  assert.deepEqual(ART.anilistVariants("https://x.test/p.jpg"), []);
});

test("batch stays local and preserves items 9/10/13", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const tauriConf = JSON.parse(fs.readFileSync(
    path.join(root, "src-tauri", "tauri.conf.json"), "utf8"));
  // Behaviour, not a literal: the manifests must agree and the
  // version must be at least the one this batch started from. Two
  // builds today died on a pinned version string.
  assert.equal(pkg.version, tauriConf.version);
  assert.ok(Number(pkg.version.split(".")[2]) >= 149, pkg.version);
  assert.ok(main.includes("await Promise.any([...pending.values()])"), "item 9");
  assert.ok(main.includes("const ART_PREFETCH_MAX = 12, ART_PREFETCH_BATCH = 4;"),
    "item 10");
  assert.ok(main.includes("queueSeasonLearn"), "item 13");
});
