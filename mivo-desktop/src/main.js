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
        <button class="btn btn-play" id="hero-play">▶ Play</button>
        <button class="btn btn-ghost" id="hero-info">ⓘ More Info</button>
        <button class="btn btn-ghost" id="hero-list">${inList(h.id) ? "✓ In My List" : "+ My List"}</button>
      </div></div></section>` : ""}
    <div class="rails">${home.rails.map((r) => `
      <section class="rail"><h2>${esc(r.title)}</h2>
      <div class="rail-row">${r.items.map(card).join("")}</div></section>`).join("")}
    </div>`;
  bindCards();
  if (h) {
    document.getElementById("hero-play").onclick = () => openDetails(h.id, h.media_type);
    document.getElementById("hero-info").onclick = () => openDetails(h.id, h.media_type);
    document.getElementById("hero-list").onclick = (e) => { toggleList(h); e.target.textContent = inList(h.id) ? "✓ In My List" : "+ My List"; };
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
  app.innerHTML = `<div class="page"><h1>Search</h1>
    <input class="searchbox" id="q" type="search" placeholder="Search movies and series…" autofocus>
    <div id="results"></div></div>`;
  const q = document.getElementById("q"), res = document.getElementById("results");
  const draw = () => {
    const needle = q.value.trim().toLowerCase();
    const hits = needle ? allItems.filter((i) => i.title.toLowerCase().includes(needle)) : [];
    res.innerHTML = !needle ? `<div class="empty">Type a title to search the catalog</div>`
      : hits.length ? `<div class="grid">${hits.map(card).join("")}</div>`
      : `<div class="empty">No results for "${esc(q.value.trim())}"</div>`;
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
    <button class="btn btn-ghost back" id="back">← Back</button>
    <section class="details-hero" style="background-image:url('${esc(item.backdrop_url || item.poster_url)}')">
      <div class="details-inner">
        <img class="poster" src="${esc(item.poster_url)}" alt="${esc(item.title)}">
        <div><h1>${esc(item.title)}</h1>
        <div class="meta">${metaLine(item)}</div>
        <p class="overview">${esc(item.overview || "")}</p>
        <div class="actions">
          <button class="btn btn-ghost" id="d-list">${inList(item.id) ? "✓ In My List" : "+ My List"}</button>
        </div>
        ${item.cast?.length ? `<p class="cast">Starring: ${esc(item.cast.join(", "))}</p>` : ""}
        </div></div></section>`;
  document.getElementById("back").onclick = renderHome;
  document.getElementById("d-list").onclick = (e) => { toggleList(item); e.target.textContent = inList(item.id) ? "✓ In My List" : "+ My List"; };
  window.scrollTo(0, 0);
}

function skeleton() {
  app.innerHTML = `<div class="skeleton"><div class="sk sk-hero"></div><div class="sk sk-row"></div></div>`;
}
function errorState(msg) {
  app.innerHTML = `<div class="error"><p>${esc(msg)}</p>
    <button class="btn btn-play" id="retry">Retry</button></div>`;
  document.getElementById("retry").onclick = load;
}

async function load() {
  skeleton();
  if (!invoke) { errorState("The desktop app is required to load content."); return; }
  try {
    home = await invoke("get_home");
    const seen = new Set();
    allItems = home.rails.flatMap((r) => r.items).filter((i) => !seen.has(i.id) && seen.add(i.id));
    renderHome();
  } catch (e) {
    errorState(typeof e === "string" ? e : "Could not load content. Please try again.");
  }
}

document.querySelectorAll(".nav-btn").forEach((b) => b.addEventListener("click", () => {
  if (!home) return;
  const v = b.dataset.view;
  if (v === "home") renderHome();
  else if (v === "discover") renderGrid("discover", "Discover", allItems, "No content yet");
  else if (v === "library") renderGrid("library", "My List", myList(), "Your list is empty. Add titles with the My List button.");
  else if (v === "search") renderSearch();
}));

load();
