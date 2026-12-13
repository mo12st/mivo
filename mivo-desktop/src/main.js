// Mivo desktop frontend — real catalog via Rust commands (get_home/get_details),
// Settings (EN/AR, quality, custom stream) and a real player (HLS/mp4/trailer).
const invoke = window.__TAURI__?.core?.invoke;
const app = document.getElementById("app");
let home = null;
let allItems = [];
let currentView = "home";
let currentItem = null;

// ---------- i18n ----------
const STR = {
  en: {
    home: "Home", discover: "Discover", library: "My List", search: "Search", settings: "Settings",
    play: "Play", moreInfo: "More Info", myList: "My List", inMyList: "In My List", back: "Back",
    starring: "Starring:", moreLikeThis: "More Like This", trailer: "Trailer", watchTrailer: "Watch Trailer",
    searchPh: "Search movies and series…", searchHint: "Type a title to search the catalog",
    noResults: (q) => `No results for "${q}"`, noContent: "No content yet",
    listEmpty: "Your list is empty. Add titles with the My List button.",
    retry: "Retry", loadFail: "Could not load content. Please try again.",
    needApp: "The desktop app is required to load content.",
    noStream: "No stream available yet for this title",
    noStreamBody: "Add a custom stream URL in Settings and it will play when you press Play.",
    addStream: "Add a stream URL in Settings",
    streamFail: "This stream could not be played. Check the URL in Settings.",
    language: "Language", playback: "Playback", defaultQuality: "Default quality", auto: "Auto",
    customStream: "Custom stream URL",
    customStreamHelp: "Plays when you press Play, if set. Supports HLS (.m3u8) and MP4 links.",
    save: "Save", clear: "Clear", testStream: "Test stream", saved: "Saved ✓",
    about: "About", version: "Version",
    gpl: "Mivo is free software under the GNU General Public License v3.",
    rails: { "Trending Movies": "Trending Movies", "Trending Series": "Trending Series", Action: "Action", Drama: "Drama" },
    kinds: { Movie: "Movie", Series: "Series" },
  },
  ar: {
    home: "الرئيسية", discover: "اكتشف", library: "قائمتي", search: "بحث", settings: "الإعدادات",
    play: "تشغيل", moreInfo: "معلومات أكتر", myList: "قائمتي", inMyList: "في قائمتي", back: "رجوع",
    starring: "بطولة:", moreLikeThis: "المزيد زي ده", trailer: "الإعلان", watchTrailer: "شاهد الإعلان",
    searchPh: "ابحث عن أفلام ومسلسلات…", searchHint: "اكتب عنوان للبحث في الكتالوج",
    noResults: (q) => `لا توجد نتائج عن "${q}"`, noContent: "لا يوجد محتوى بعد",
    listEmpty: "قائمتك فاضية. ضيف عناوين بزر قائمتي.",
    retry: "إعادة المحاولة", loadFail: "مقدرناش نحمّل المحتوى. حاول تاني.",
    needApp: "لازم تطبيق الكمبيوتر لتحميل المحتوى.",
    noStream: "لا يوجد بث متاح للعنوان ده لسه",
    noStreamBody: "ضيف رابط بث مخصص في الإعدادات وهيشتغل لما تدوس تشغيل.",
    addStream: "ضيف رابط بث في الإعدادات",
    streamFail: "مقدرناش نشغّل البث ده. راجع الرابط في الإعدادات.",
    language: "اللغة", playback: "التشغيل", defaultQuality: "الجودة الافتراضية", auto: "تلقائي",
    customStream: "رابط بث مخصص",
    customStreamHelp: "بيشتغل لما تدوس تشغيل، لو محطوط. يدعم روابط HLS (.m3u8) وMP4.",
    save: "حفظ", clear: "مسح", testStream: "اختبار البث", saved: "اتحفظ ✓",
    about: "عن التطبيق", version: "الإصدار",
    gpl: "ميفو برنامج حر تحت رخصة GNU العامة الإصدار الثالث.",
    rails: { "Trending Movies": "أفلام رائجة", "Trending Series": "مسلسلات رائجة", Action: "أكشن", Drama: "دراما" },
    kinds: { Movie: "فيلم", Series: "مسلسل" },
  },
};

// ---------- settings ----------
const settings = (() => {
  const d = { lang: "en", quality: "auto", streamUrl: "" };
  try { return { ...d, ...JSON.parse(localStorage.getItem("mivo-settings") || "{}") }; }
  catch { return d; }
})();
function saveSettings() { localStorage.setItem("mivo-settings", JSON.stringify(settings)); }
const t = (k) => STR[settings.lang][k] ?? STR.en[k] ?? k;
const railTitle = (title) => STR[settings.lang].rails[title] || title;
const kindLabel = (k) => STR[settings.lang].kinds[k] || k;

function applyLang() {
  document.documentElement.lang = settings.lang;
  document.documentElement.dir = settings.lang === "ar" ? "rtl" : "ltr";
  document.querySelectorAll(".nav-btn").forEach((b) => {
    const label = b.querySelector("[data-nav-label]");
    if (label) label.textContent = t(b.dataset.view);
    else b.textContent = t(b.dataset.view);
  });
}

// ---------- helpers ----------
const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const myList = () => { try { return JSON.parse(localStorage.getItem("mivo-list") || "[]"); } catch { return []; } };
const inList = (id) => myList().some((i) => i.id === id);
function toggleList(item) {
  const list = myList();
  const next = inList(item.id) ? list.filter((i) => i.id !== item.id) : [item, ...list];
  localStorage.setItem("mivo-list", JSON.stringify(next));
}
const listBtnText = (item) => (inList(item.id) ? `✓ ${t("inMyList")}` : `+ ${t("myList")}`);
const metaLine = (i) => [
  i.rating ? `<span class="star">★ ${esc(i.rating)}</span>` : "",
  i.year ? `<span>${esc(i.year)}</span>` : "",
  `<span>${esc(kindLabel(i.kind))}</span>`,
  i.runtime ? `<span>${esc(i.runtime)}</span>` : "",
  i.genres?.length ? `<span>${esc(i.genres.join(" · "))}</span>` : "",
].filter(Boolean).join("");

function card(i) {
  return `<div class="card" data-open="${esc(i.id)}" data-type="${esc(i.media_type)}">
    <img loading="lazy" src="${esc(i.poster_url)}" alt="${esc(i.title)}">
    <div class="card-overlay"><div class="t">${esc(i.title)}</div>
    <div class="y">${esc(i.year || "")}${i.rating ? ` · ★ ${esc(i.rating)}` : ""}</div></div></div>`;
}
function bindCards(root = app) {
  root.querySelectorAll("[data-open]").forEach((el) =>
    el.addEventListener("click", () => openDetails(el.dataset.open, el.dataset.type)));
}
function railHtml(title, items) {
  return `<section class="rail"><h2>${esc(title)}</h2>
    <div class="rail-wrap">
      <button class="rail-arrow prev" aria-label="Previous">‹</button>
      <div class="rail-row">${items.map(card).join("")}</div>
      <button class="rail-arrow next" aria-label="Next">›</button>
    </div></section>`;
}
function bindRails(root = app) {
  const sign = settings.lang === "ar" ? -1 : 1;
  root.querySelectorAll(".rail-wrap").forEach((wrap) => {
    const row = wrap.querySelector(".rail-row");
    wrap.querySelector(".prev").onclick = () => row.scrollBy({ left: -sign * row.clientWidth * 0.8, behavior: "smooth" });
    wrap.querySelector(".next").onclick = () => row.scrollBy({ left: sign * row.clientWidth * 0.8, behavior: "smooth" });
  });
}
function setNav(view) {
  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
}

// ---------- views ----------
function renderHome() {
  currentView = "home"; currentItem = null;
  setNav("home");
  const h = home.hero;
  app.innerHTML = `
    ${h ? `<section class="hero" style="background-image:url('${esc(h.backdrop_url || h.poster_url)}')">
      <div class="hero-inner"><h1>${esc(h.title)}</h1>
      <div class="meta">${metaLine(h)}</div>
      <p class="overview">${esc(h.overview || "")}</p>
      <div class="actions">
        <button class="btn btn-play" id="hero-play">▶ ${t("play")}</button>
        <button class="btn btn-ghost" id="hero-info">ⓘ ${t("moreInfo")}</button>
        <button class="btn btn-ghost" id="hero-list">${listBtnText(h)}</button>
      </div></div></section>` : ""}
    <div class="rails">${home.rails.map((r) => railHtml(railTitle(r.title), r.items)).join("")}</div>`;
  bindCards(); bindRails();
  if (h) {
    document.getElementById("hero-play").onclick = () => openPlayer(h);
    document.getElementById("hero-info").onclick = () => openDetails(h.id, h.media_type);
    document.getElementById("hero-list").onclick = (e) => { toggleList(h); e.target.textContent = listBtnText(h); };
  }
  window.scrollTo(0, 0);
}

function renderGrid(view, title, items, emptyText) {
  currentView = view; currentItem = null;
  setNav(view);
  app.innerHTML = `<div class="page"><h1>${esc(title)}</h1>
    ${items.length ? `<div class="grid">${items.map(card).join("")}</div>`
      : `<div class="empty">${esc(emptyText)}</div>`}</div>`;
  bindCards();
  window.scrollTo(0, 0);
}

function renderSearch() {
  currentView = "search"; currentItem = null;
  setNav("search");
  app.innerHTML = `<div class="page"><h1>${t("search")}</h1>
    <input class="searchbox" id="q" type="search" placeholder="${esc(t("searchPh"))}" autofocus>
    <div id="results"></div></div>`;
  const q = document.getElementById("q"), res = document.getElementById("results");
  const draw = () => {
    const needle = q.value.trim().toLowerCase();
    const hits = needle ? allItems.filter((i) => i.title.toLowerCase().includes(needle)) : [];
    res.innerHTML = !needle ? `<div class="empty">${t("searchHint")}</div>`
      : hits.length ? `<div class="grid">${hits.map(card).join("")}</div>`
      : `<div class="empty">${esc(t("noResults")(q.value.trim()))}</div>`;
    bindCards(res);
  };
  q.addEventListener("input", draw);
  draw();
  window.scrollTo(0, 0);
}

async function renderSettings() {
  currentView = "settings"; currentItem = null;
  setNav("settings");
  let version = "";
  if (invoke) { try { version = (await invoke("app_info")).version; } catch { /* ignore */ } }
  app.innerHTML = `<div class="page settings"><h1>${t("settings")}</h1>

    <section class="set-block"><h2>${t("language")}</h2>
      <div class="seg">
        <button class="seg-btn ${settings.lang === "en" ? "active" : ""}" id="lang-en">English</button>
        <button class="seg-btn ${settings.lang === "ar" ? "active" : ""}" id="lang-ar">العربية</button>
      </div></section>

    <section class="set-block"><h2>${t("playback")}</h2>
      <label class="set-label">${t("defaultQuality")}
        <select id="quality" class="set-select">
          ${["auto", "1080", "720", "480"].map((q) =>
            `<option value="${q}" ${settings.quality === q ? "selected" : ""}>${q === "auto" ? t("auto") : q + "p"}</option>`).join("")}
        </select></label></section>

    <section class="set-block"><h2>${t("customStream")}</h2>
      <p class="set-help">${t("customStreamHelp")}</p>
      <input class="searchbox" id="stream-url" type="url" dir="ltr"
        placeholder="https://example.com/stream.m3u8" value="${esc(settings.streamUrl)}">
      <div class="actions">
        <button class="btn btn-play" id="stream-save">${t("save")}</button>
        <button class="btn btn-ghost" id="stream-test">${t("testStream")}</button>
        <button class="btn btn-ghost" id="stream-clear">${t("clear")}</button>
        <span class="saved" id="stream-saved"></span>
      </div></section>

    <section class="set-block"><h2>${t("about")}</h2>
      <p class="set-help">Mivo${version ? ` · ${t("version")} ${esc(version)}` : ""}<br>${t("gpl")}</p>
    </section></div>`;

  const setLang = (lang) => { settings.lang = lang; saveSettings(); applyLang(); renderSettings(); };
  document.getElementById("lang-en").onclick = () => setLang("en");
  document.getElementById("lang-ar").onclick = () => setLang("ar");
  document.getElementById("quality").onchange = (e) => { settings.quality = e.target.value; saveSettings(); };
  const urlInput = document.getElementById("stream-url");
  const saved = document.getElementById("stream-saved");
  document.getElementById("stream-save").onclick = () => {
    settings.streamUrl = urlInput.value.trim(); saveSettings();
    saved.textContent = t("saved"); setTimeout(() => (saved.textContent = ""), 2000);
  };
  document.getElementById("stream-clear").onclick = () => {
    urlInput.value = ""; settings.streamUrl = ""; saveSettings();
  };
  document.getElementById("stream-test").onclick = () => {
    settings.streamUrl = urlInput.value.trim(); saveSettings();
    openPlayer({ id: "__test__", title: t("testStream"), media_type: "movie", kind: "Movie" });
  };
  window.scrollTo(0, 0);
}

async function openDetails(id, mediaType) {
  const cached = allItems.find((i) => i.id === id) || myList().find((i) => i.id === id);
  let item = cached;
  if (invoke) {
    try { item = { ...cached, ...(await invoke("get_details", { id, mediaType })) }; } catch { /* keep cached */ }
  }
  if (!item) return;
  currentView = "details"; currentItem = item;
  setNav("");
  const similar = allItems
    .filter((i) => i.id !== item.id && (i.media_type === item.media_type ||
      i.genres?.some((g) => item.genres?.includes(g))))
    .slice(0, 18);
  app.innerHTML = `
    <section class="details-hero" style="background-image:url('${esc(item.backdrop_url || item.poster_url)}')">
      <button class="btn btn-ghost back" id="back">${settings.lang === "ar" ? "→" : "←"} ${t("back")}</button>
      <div class="details-inner">
        <img class="poster" src="${esc(item.poster_url)}" alt="${esc(item.title)}">
        <div><h1>${esc(item.title)}</h1>
        <div class="meta">${metaLine(item)}</div>
        <p class="overview">${esc(item.overview || "")}</p>
        <div class="actions">
          <button class="btn btn-play btn-big" id="d-play">▶ ${t("play")}</button>
          <button class="btn btn-ghost" id="d-list">${listBtnText(item)}</button>
        </div>
        ${item.cast?.length ? `<p class="cast">${t("starring")} ${esc(item.cast.join(", "))}</p>` : ""}
        </div></div></section>
    ${similar.length ? `<div class="rails details-rails">${railHtml(t("moreLikeThis"), similar)}</div>` : ""}`;
  bindCards(); bindRails();
  document.getElementById("back").onclick = renderHome;
  document.getElementById("d-play").onclick = () => openPlayer(item);
  document.getElementById("d-list").onclick = (e) => { toggleList(item); e.target.textContent = listBtnText(item); };
  window.scrollTo(0, 0);
}

// ---------- player ----------
const playerRoot = document.getElementById("player-root");
let playerCleanup = null;

function closePlayer() {
  if (playerCleanup) { playerCleanup(); playerCleanup = null; }
  playerRoot.innerHTML = "";
  document.body.classList.remove("player-open");
}

async function openPlayer(item) {
  closePlayer();
  let full = item;
  if (!settings.streamUrl && !item.trailer_youtube_id && invoke && item.id !== "__test__") {
    try { full = { ...item, ...(await invoke("get_details", { id: item.id, mediaType: item.media_type })) }; } catch { /* keep */ }
  }
  document.body.classList.add("player-open");
  const backArrow = settings.lang === "ar" ? "→" : "←";

  if (settings.streamUrl) return renderVideoPlayer(full, settings.streamUrl, backArrow);
  if (full.trailer_youtube_id) return renderTrailerPlayer(full, backArrow);

  playerRoot.innerHTML = `<div class="player">
    <div class="player-top"><button class="p-btn" id="p-back">${backArrow}</button>
      <div class="p-title">${esc(full.title)}</div></div>
    <div class="player-empty">
      <h2>${t("noStream")}</h2><p>${t("noStreamBody")}</p>
      <button class="btn btn-play" id="p-settings">${t("addStream")}</button>
    </div></div>`;
  document.getElementById("p-back").onclick = closePlayer;
  document.getElementById("p-settings").onclick = () => { closePlayer(); renderSettings(); };
  const onKey = (e) => { if (e.key === "Escape") closePlayer(); };
  document.addEventListener("keydown", onKey);
  playerCleanup = () => document.removeEventListener("keydown", onKey);
}

function renderTrailerPlayer(item, backArrow) {
  playerRoot.innerHTML = `<div class="player">
    <div class="player-top"><button class="p-btn" id="p-back">${backArrow}</button>
      <div class="p-title">${esc(item.title)} <span class="p-badge">${t("trailer")}</span></div>
      <button class="p-btn" id="p-fs" title="Fullscreen">⛶</button></div>
    <div class="player-frame" id="p-frame">
      <iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(item.trailer_youtube_id)}?autoplay=1&rel=0"
        allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe>
    </div></div>`;
  document.getElementById("p-back").onclick = closePlayer;
  document.getElementById("p-fs").onclick = () =>
    document.getElementById("p-frame").requestFullscreen?.().catch(() => {});
  const onKey = (e) => { if (e.key === "Escape" && !document.fullscreenElement) closePlayer(); };
  document.addEventListener("keydown", onKey);
  playerCleanup = () => document.removeEventListener("keydown", onKey);
}

const fmtTime = (s) => {
  if (!isFinite(s) || s < 0) return "0:00";
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return (h ? `${h}:` : "") + `${h ? String(m).padStart(2, "0") : m}:${String(sec).padStart(2, "0")}`;
};

function renderVideoPlayer(item, url, backArrow) {
  playerRoot.innerHTML = `<div class="player" id="player">
    <video id="p-video" playsinline></video>
    <div class="player-top chrome"><button class="p-btn" id="p-back">${backArrow}</button>
      <div class="p-title">${esc(item.title)}</div></div>
    <div class="player-error" id="p-error" hidden>
      <h2>${t("streamFail")}</h2>
      <div class="actions">
        <button class="btn btn-play" id="p-err-settings">${t("settings")}</button>
        <button class="btn btn-ghost" id="p-err-back">${t("back")}</button>
      </div></div>
    <div class="player-bottom chrome">
      <input type="range" id="p-seek" min="0" max="1000" value="0" step="1">
      <div class="player-controls">
        <button class="p-btn" id="p-play">⏸</button>
        <button class="p-btn" id="p-back10">↺10</button>
        <button class="p-btn" id="p-fwd10">10↻</button>
        <span class="p-time" id="p-time">0:00 / 0:00</span>
        <span class="p-spacer"></span>
        <input type="range" id="p-vol" min="0" max="100" value="100">
        <select id="p-quality" class="p-select" hidden></select>
        <button class="p-btn" id="p-fs">⛶</button>
      </div>
    </div></div>`;

  const video = document.getElementById("p-video");
  const player = document.getElementById("player");
  const playBtn = document.getElementById("p-play");
  const seek = document.getElementById("p-seek");
  const timeEl = document.getElementById("p-time");
  const qualitySel = document.getElementById("p-quality");
  let hls = null;
  let hideTimer = null;

  const showError = () => { document.getElementById("p-error").hidden = false; };
  document.getElementById("p-err-settings").onclick = () => { closePlayer(); renderSettings(); };
  document.getElementById("p-err-back").onclick = closePlayer;
  document.getElementById("p-back").onclick = closePlayer;

  const isHls = /\.m3u8(\?|$)/i.test(url);
  if (isHls && window.Hls?.isSupported()) {
    hls = new window.Hls();
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
      const levels = hls.levels || [];
      if (levels.length > 1) {
        qualitySel.hidden = false;
        qualitySel.innerHTML = `<option value="-1">${t("auto")}</option>` +
          levels.map((l, i) => `<option value="${i}">${l.height ? l.height + "p" : Math.round(l.bitrate / 1000) + "k"}</option>`).join("");
        if (settings.quality !== "auto") {
          const want = parseInt(settings.quality, 10);
          let best = -1;
          levels.forEach((l, i) => { if (l.height && l.height <= want && (best < 0 || l.height > levels[best].height)) best = i; });
          if (best >= 0) { hls.currentLevel = best; qualitySel.value = String(best); }
        }
        qualitySel.onchange = () => { hls.currentLevel = parseInt(qualitySel.value, 10); };
      }
      video.play().catch(() => {});
    });
    hls.on(window.Hls.Events.ERROR, (_e, data) => { if (data?.fatal) showError(); });
  } else {
    video.src = url;
    video.play().catch(() => {});
  }
  video.addEventListener("error", showError);

  const syncPlay = () => { playBtn.textContent = video.paused ? "▶" : "⏸"; };
  const togglePlay = () => { video.paused ? video.play().catch(() => {}) : video.pause(); };
  playBtn.onclick = togglePlay;
  video.onclick = togglePlay;
  video.addEventListener("play", syncPlay);
  video.addEventListener("pause", syncPlay);
  document.getElementById("p-back10").onclick = () => { video.currentTime = Math.max(0, video.currentTime - 10); };
  document.getElementById("p-fwd10").onclick = () => { video.currentTime = Math.min(video.duration || 0, video.currentTime + 10); };
  document.getElementById("p-vol").oninput = (e) => { video.volume = e.target.value / 100; };
  document.getElementById("p-fs").onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else player.requestFullscreen?.().catch(() => {});
  };
  video.addEventListener("timeupdate", () => {
    if (video.duration) seek.value = Math.round((video.currentTime / video.duration) * 1000);
    timeEl.textContent = `${fmtTime(video.currentTime)} / ${fmtTime(video.duration)}`;
  });
  seek.oninput = () => { if (video.duration) video.currentTime = (seek.value / 1000) * video.duration; };

  const wake = () => {
    player.classList.remove("hide-chrome");
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (!video.paused) player.classList.add("hide-chrome"); }, 2500);
  };
  player.addEventListener("mousemove", wake);
  wake();

  const onKey = (e) => {
    if (e.key === " ") { e.preventDefault(); togglePlay(); }
    else if (e.key === "ArrowRight") video.currentTime += 10;
    else if (e.key === "ArrowLeft") video.currentTime -= 10;
    else if (e.key === "f" || e.key === "F") document.getElementById("p-fs").click();
    else if (e.key === "Escape" && !document.fullscreenElement) closePlayer();
    wake();
  };
  document.addEventListener("keydown", onKey);
  playerCleanup = () => {
    document.removeEventListener("keydown", onKey);
    clearTimeout(hideTimer);
    if (hls) hls.destroy();
    video.pause();
    video.removeAttribute("src");
  };
}

// ---------- boot ----------
function skeleton() {
  app.innerHTML = `<div class="skeleton"><div class="sk sk-hero"></div><div class="sk sk-row"></div></div>`;
}
function errorState(msg) {
  app.innerHTML = `<div class="error"><p>${esc(msg)}</p>
    <button class="btn btn-play" id="retry">${t("retry")}</button></div>`;
  document.getElementById("retry").onclick = load;
}

async function load() {
  skeleton();
  if (!invoke) { errorState(t("needApp")); return; }
  try {
    home = await invoke("get_home");
    const seen = new Set();
    allItems = home.rails.flatMap((r) => r.items).filter((i) => !seen.has(i.id) && seen.add(i.id));
    renderHome();
  } catch (e) {
    errorState(typeof e === "string" ? e : t("loadFail"));
  }
}

document.querySelectorAll(".nav-btn").forEach((b) => b.addEventListener("click", () => {
  const v = b.dataset.view;
  if (v === "settings") return renderSettings();
  if (!home) return;
  if (v === "home") renderHome();
  else if (v === "discover") renderGrid("discover", t("discover"), allItems, t("noContent"));
  else if (v === "library") renderGrid("library", t("library"), myList(), t("listEmpty"));
  else if (v === "search") renderSearch();
}));

window.addEventListener("scroll", () =>
  document.getElementById("topbar").classList.toggle("scrolled", window.scrollY > 10), { passive: true });

applyLang();
load();
