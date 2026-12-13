// Mivo desktop frontend — real catalog via Rust commands (get_home/get_details).
const invoke = window.__TAURI__?.core?.invoke;
const app = document.getElementById("app");
let home = null;
let allItems = [];

const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const myList = () => { try { return JSON.parse(localStorage.getItem("mivo-list") || "[]"); } catch { return []; } };
const inList = (id) => myList().some((i) => i.id === id);
function toggleList(item) {
  const list = myList();
  const next = inList(item.id) ? list.filter((i) => i.id !== item.id) : [item, ...list];
  localStorage.setItem("mivo-list", JSON.stringify(next));
}
const metaLine = (i) => [
  i.rating ? `<span class="star">★ ${esc(i.rating)}</span>` : "",
  i.year ? `<span>${esc(i.year)}</span>` : "",
  `<span>${esc(i.kind)}</span>`,
  i.runtime ? `<span>${esc(i.runtime)}</span>` : "",
  i.genres?.length ? `<span>${esc(i.genres.join(" · "))}</span>` : "",
].filter(Boolean).join("");

function card(i) {
  return `<div class="card" data-open="${esc(i.id)}" data-type="${esc(i.media_type)}">
    <img loading="lazy" src="${esc(i.poster_url)}" alt="${esc(i.title)}">
    <div class="t">${esc(i.title)}</div>
    <div class="y">${esc(i.year || "")}${i.rating ? ` · ★ ${esc(i.rating)}` : ""}</div></div>`;
}
function bindCards(root = app) {
  root.querySelectorAll("[data-open]").forEach((el) =>
    el.addEventListener("click", () => openDetails(el.dataset.open, el.dataset.type)));
}
function setNav(view) {
  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
}

function renderHome() {
  setNav("home");
  const h = home.hero;
  app.innerHTML = `
    ${h ? `<section class="hero" style="background-image:url('${esc(h.backdrop_url || h.poster_url)}')">
      <div class="hero-inner"><h1>${esc(h.title)}</h1>
      <div class="meta">${metaLine(h)}</div>
      <p class="overview">${esc(h.overview || "")}</p>
      <div class="actions">
        <button class="btn btn-play" id="hero-play">▶ تشغيل</button>
        <button class="btn btn-ghost" id="hero-list">${inList(h.id) ? "✓ في قائمتي" : "+ قائمتي"}</button>
      </div></div></section>` : ""}
    <div class="rails">${home.rails.map((r) => `
      <section class="rail"><h2>${esc(r.title)}</h2>
      <div class="rail-row">${r.items.map(card).join("")}</div></section>`).join("")}
    </div>`;
  bindCards();
  if (h) {
    document.getElementById("hero-play").onclick = () => openDetails(h.id, h.media_type);
    document.getElementById("hero-list").onclick = (e) => { toggleList(h); e.target.textContent = inList(h.id) ? "✓ في قائمتي" : "+ قائمتي"; };
  }
  window.scrollTo(0, 0);
}

function renderGrid(view, title, items, emptyText) {
  setNav(view);
  app.innerHTML = `<div class="page"><h1>${esc(title)}</h1>
    ${items.length ? `<div class="grid">${items.map(card).join("")}</div>`
      : `<div class="empty">${esc(emptyText)}</div>`}</div>`;
  bindCards();
  window.scrollTo(0, 0);
}

function renderSearch() {
  setNav("search");
  app.innerHTML = `<div class="page"><h1>بحث</h1>
    <input class="searchbox" id="q" type="search" placeholder="ابحث عن فيلم أو مسلسل…" autofocus>
    <div id="results"></div></div>`;
  const q = document.getElementById("q"), res = document.getElementById("results");
  const draw = () => {
    const needle = q.value.trim().toLowerCase();
    const hits = needle ? allItems.filter((i) => i.title.toLowerCase().includes(needle)) : [];
    res.innerHTML = !needle ? `<div class="empty">اكتب اسم العنوان للبحث في الكتالوج</div>`
      : hits.length ? `<div class="grid">${hits.map(card).join("")}</div>`
      : `<div class="empty">لا توجد نتائج لـ «${esc(q.value.trim())}»</div>`;
    bindCards(res);
  };
  q.addEventListener("input", draw);
  draw();
  window.scrollTo(0, 0);
}

async function openDetails(id, mediaType) {
  const cached = allItems.find((i) => i.id === id);
  let item = cached;
  if (invoke) {
    try { item = await invoke("get_details", { id, mediaType }); } catch { /* keep cached */ }
  }
  if (!item) return;
  setNav("");
  app.innerHTML = `
    <button class="btn btn-ghost back" id="back">→ رجوع</button>
    <section class="details-hero" style="background-image:url('${esc(item.backdrop_url || item.poster_url)}')">
      <div class="details-inner">
        <img class="poster" src="${esc(item.poster_url)}" alt="${esc(item.title)}">
        <div><h1>${esc(item.title)}</h1>
        <div class="meta">${metaLine(item)}</div>
        <p class="overview">${esc(item.overview || "")}</p>
        <div class="actions">
          <button class="btn btn-ghost" id="d-list">${inList(item.id) ? "✓ في قائمتي" : "+ قائمتي"}</button>
        </div>
        ${item.cast?.length ? `<p class="cast">بطولة: ${esc(item.cast.join("، "))}</p>` : ""}
        </div></div></section>`;
  document.getElementById("back").onclick = renderHome;
  document.getElementById("d-list").onclick = (e) => { toggleList(item); e.target.textContent = inList(item.id) ? "✓ في قائمتي" : "+ قائمتي"; };
  window.scrollTo(0, 0);
}

function skeleton() {
  app.innerHTML = `<div class="skeleton"><div class="sk sk-hero"></div><div class="sk sk-row"></div></div>`;
}
function errorState(msg) {
  app.innerHTML = `<div class="error"><p>${esc(msg)}</p>
    <button class="btn btn-play" id="retry">إعادة المحاولة</button></div>`;
  document.getElementById("retry").onclick = load;
}

async function load() {
  skeleton();
  if (!invoke) { errorState("التطبيق يحتاج بيئة سطح المكتب لتحميل المحتوى."); return; }
  try {
    home = await invoke("get_home");
    const seen = new Set();
    allItems = home.rails.flatMap((r) => r.items).filter((i) => !seen.has(i.id) && seen.add(i.id));
    renderHome();
  } catch (e) {
    errorState(typeof e === "string" ? e : "تعذر تحميل المحتوى. حاول تاني.");
  }
}

document.querySelectorAll(".nav-btn").forEach((b) => b.addEventListener("click", () => {
  if (!home) return;
  const v = b.dataset.view;
  if (v === "home") renderHome();
  else if (v === "discover") renderGrid("discover", "اكتشف", allItems, "لا يوجد محتوى بعد");
  else if (v === "library") renderGrid("library", "مكتبتي", myList(), "قائمتك فاضية. ضيف عناوين من زر «قائمتي».");
  else if (v === "search") renderSearch();
}));

load();
