// Mivo desktop frontend. Talks to the Rust core through Tauri commands.
// The catalog is empty until providers are wired in a later phase —
// the UI renders honest empty states instead of placeholder titles.

const invoke =
  window.__TAURI__ && window.__TAURI__.core
    ? window.__TAURI__.core.invoke
    : null;

async function call(command, args) {
  if (!invoke) return null; // plain browser preview: no Rust core attached
  try {
    return await invoke(command, args);
  } catch (err) {
    console.error(`command ${command} failed`, err);
    return null;
  }
}

function posterCard(item) {
  const card = document.createElement("article");
  card.className = "poster-card";

  const art = document.createElement("img");
  art.className = "poster-art";
  art.alt = item.title || "";
  if (item.poster_url) art.src = item.poster_url;
  card.appendChild(art);

  const title = document.createElement("div");
  title.className = "poster-title";
  title.textContent = item.title || "";
  card.appendChild(title);

  const metaParts = [];
  if (item.year) metaParts.push(String(item.year));
  if (item.kind) metaParts.push(item.kind);
  if (metaParts.length > 0) {
    const meta = document.createElement("div");
    meta.className = "poster-meta";
    meta.textContent = metaParts.join(" · ");
    card.appendChild(meta);
  }

  return card;
}

function renderRail(railId, emptyId, items) {
  const rail = document.getElementById(railId);
  const empty = document.getElementById(emptyId);
  rail.replaceChildren();
  if (!items || items.length === 0) {
    empty.hidden = false;
    return;
  }
  empty.hidden = true;
  for (const item of items) rail.appendChild(posterCard(item));
}

async function init() {
  const info = await call("app_info");
  if (info) {
    document.getElementById("app-info").textContent =
      `${info.name} ${info.version} — ${info.platform}`;
  }

  const catalog = (await call("get_catalog")) || [];
  renderRail("rail-trending", "empty-trending", catalog);
  renderRail("rail-continue", "empty-continue", []);

  if (catalog.length > 0) {
    const featured = catalog[0];
    document.getElementById("hero-title").textContent = featured.title;
    if (featured.plot) {
      document.getElementById("hero-plot").textContent = featured.plot;
    }
    document.getElementById("hero-play").disabled = false;
    document.getElementById("hero-list").disabled = false;
  }
}

init();
