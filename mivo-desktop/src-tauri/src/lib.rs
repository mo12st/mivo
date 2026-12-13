//! Mivo desktop core (Rust).
//!
//! Real catalog data from public Cinemeta catalogs (no key):
//!   https://v3-cinemeta.strem.io/catalog/movie/top.json
//!   https://v3-cinemeta.strem.io/catalog/series/top.json
//!   https://v3-cinemeta.strem.io/catalog/movie/top/genre=Action.json
//!   https://v3-cinemeta.strem.io/catalog/series/top/genre=Drama.json
//!   https://v3-cinemeta.strem.io/meta/{movie|series}/{imdb_id}.json
//! No source/provider name is ever sent to the frontend surface.

use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

const BASE: &str = "https://v3-cinemeta.strem.io";

#[derive(Debug, Clone, Serialize)]
pub struct Item {
    pub id: String,
    pub title: String,
    pub year: Option<String>,
    pub media_type: String,
    pub kind: String,
    pub rating: Option<String>,
    pub overview: Option<String>,
    pub poster_url: Option<String>,
    pub backdrop_url: Option<String>,
    pub genres: Vec<String>,
    pub cast: Vec<String>,
    pub runtime: Option<String>,
    pub trailer_youtube_id: Option<String>,
    pub logo_url: Option<String>,
    pub directors: Vec<String>,
    pub writers: Vec<String>,
    pub country: Option<String>,
    pub language: Option<String>,
    pub awards: Option<String>,
    pub status: Option<String>,
    pub released: Option<String>,
    pub episodes: Vec<Episode>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Episode {
    pub id: String,
    pub season: i64,
    pub episode: i64,
    pub name: String,
    pub overview: Option<String>,
    pub thumbnail_url: Option<String>,
    pub released: Option<String>,
    pub rating: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Rail {
    pub title: String,
    pub items: Vec<Item>,
}

#[derive(Debug, Clone, Serialize)]
pub struct HomeData {
    pub hero: Option<Item>,
    pub rails: Vec<Rail>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub platform: String,
}

static HOME_CACHE: Mutex<Option<HomeData>> = Mutex::new(None);
static DETAILS_CACHE: Mutex<Option<HashMap<String, Item>>> = Mutex::new(None);
static CAST_PHOTO_CACHE: Mutex<Option<HashMap<String, Option<String>>>> = Mutex::new(None);

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent("MivoDesktop/0.2")
        .build()
        .map_err(|e| e.to_string())
}

fn s(v: &Value, key: &str) -> Option<String> {
    match v.get(key) {
        Some(Value::String(x)) if !x.trim().is_empty() => Some(x.clone()),
        Some(Value::Number(n)) => Some(n.to_string()),
        _ => None,
    }
}

fn str_list(v: &Value, key: &str) -> Vec<String> {
    v.get(key)
        .and_then(|x| x.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|t| t.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

/// First YouTube trailer id: meta.trailers[].source, fallback trailerStreams[].ytId.
fn trailer_id(v: &Value) -> Option<String> {
    if let Some(a) = v.get("trailers").and_then(|x| x.as_array()) {
        for t in a {
            if let Some(id) = s(t, "source") {
                return Some(id);
            }
        }
    }
    if let Some(a) = v.get("trailerStreams").and_then(|x| x.as_array()) {
        for t in a {
            if let Some(id) = s(t, "ytId") {
                return Some(id);
            }
        }
    }
    None
}

/// Field that may be a string, a list of strings, or null (director/writer).
fn str_or_list(v: &Value, key: &str) -> Vec<String> {
    match v.get(key) {
        Some(Value::String(x)) if !x.trim().is_empty() => vec![x.clone()],
        Some(Value::Array(a)) => a
            .iter()
            .filter_map(|x| x.as_str().map(|t| t.to_string()))
            .collect(),
        _ => Vec::new(),
    }
}

fn num(v: &Value, key: &str) -> i64 {
    v.get(key).and_then(|x| x.as_i64()).unwrap_or(0)
}

fn episodes_of(v: &Value) -> Vec<Episode> {
    let mut eps: Vec<Episode> = v
        .get("videos")
        .and_then(|x| x.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|e| {
                    let season = num(e, "season");
                    let episode = {
                        let n = num(e, "episode");
                        if n == 0 { num(e, "number") } else { n }
                    };
                    Some(Episode {
                        id: s(e, "id").unwrap_or_default(),
                        season,
                        episode,
                        name: s(e, "name").unwrap_or_else(|| format!("Episode {episode}")),
                        overview: s(e, "overview").or_else(|| s(e, "description")),
                        thumbnail_url: s(e, "thumbnail"),
                        released: s(e, "released").or_else(|| s(e, "firstAired")),
                        rating: s(e, "rating"),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    eps.sort_by_key(|e| (e.season, e.episode));
    eps
}

fn item_of(v: &Value) -> Option<Item> {
    let id = s(v, "imdb_id").or_else(|| s(v, "id"))?;
    let title = s(v, "name")?;
    let media_type = s(v, "type").unwrap_or_else(|| "movie".to_string());
    let kind = if media_type == "series" {
        "Series".to_string()
    } else {
        "Movie".to_string()
    };
    Some(Item {
        id,
        title,
        year: s(v, "year"),
        media_type,
        kind,
        rating: s(v, "imdbRating"),
        overview: s(v, "description"),
        poster_url: s(v, "poster"),
        backdrop_url: s(v, "background"),
        genres: {
            let g = str_list(v, "genre");
            if g.is_empty() { str_list(v, "genres") } else { g }
        },
        cast: str_list(v, "cast"),
        runtime: s(v, "runtime"),
        trailer_youtube_id: trailer_id(v),
        logo_url: s(v, "logo"),
        directors: str_or_list(v, "director"),
        writers: str_or_list(v, "writer"),
        country: s(v, "country"),
        language: s(v, "language"),
        awards: s(v, "awards"),
        status: s(v, "status"),
        released: s(v, "released"),
        episodes: episodes_of(v),
    })
}

async fn fetch_json(url: &str) -> Result<Value, String> {
    let resp = client()?
        .get(url)
        .send()
        .await
        .map_err(|_| "Could not connect to the internet".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Server responded with {}", resp.status().as_u16()));
    }
    resp.json::<Value>()
        .await
        .map_err(|_| "Received invalid data".to_string())
}

async fn fetch_rail(title: &str, url: &str) -> Option<Rail> {
    let data = fetch_json(url).await.ok()?;
    let items: Vec<Item> = data
        .get("metas")?
        .as_array()?
        .iter()
        .filter_map(item_of)
        .filter(|i| i.poster_url.is_some())
        .take(30)
        .collect();
    if items.is_empty() {
        None
    } else {
        Some(Rail {
            title: title.to_string(),
            items,
        })
    }
}

#[tauri::command]
async fn get_home() -> Result<HomeData, String> {
    if let Ok(cache) = HOME_CACHE.lock() {
        if let Some(home) = cache.as_ref() {
            return Ok(home.clone());
        }
    }
    let specs: [(&str, String); 5] = [
        ("Trending Movies", format!("{BASE}/catalog/movie/top.json")),
        ("Trending Series", format!("{BASE}/catalog/series/top.json")),
        ("Anime", format!("{BASE}/catalog/series/top/genre=Animation.json")),
        ("Action", format!("{BASE}/catalog/movie/top/genre=Action.json")),
        ("Drama", format!("{BASE}/catalog/series/top/genre=Drama.json")),
    ];
    let mut rails: Vec<Rail> = Vec::new();
    for (title, url) in specs.iter() {
        if let Some(rail) = fetch_rail(title, url).await {
            rails.push(rail);
        }
    }
    if rails.is_empty() {
        return Err("Could not load content. Check your connection and try again.".to_string());
    }
    let hero = rails
        .iter()
        .flat_map(|r| r.items.iter())
        .find(|i| i.backdrop_url.is_some() && i.overview.is_some())
        .cloned();
    let home = HomeData { hero, rails };
    if let Ok(mut cache) = HOME_CACHE.lock() {
        *cache = Some(home.clone());
    }
    Ok(home)
}

#[tauri::command]
async fn get_details(id: String, media_type: String) -> Result<Item, String> {
    let kind = if media_type == "series" { "series" } else { "movie" };
    let key = format!("{kind}/{id}");
    if let Ok(cache) = DETAILS_CACHE.lock() {
        if let Some(item) = cache.as_ref().and_then(|m| m.get(&key)) {
            return Ok(item.clone());
        }
    }
    let url = format!("{BASE}/meta/{kind}/{id}.json");
    let data = fetch_json(&url).await?;
    let meta = data.get("meta").ok_or("Title not found")?;
    let item = item_of(meta).ok_or_else(|| "Title not found".to_string())?;
    if let Ok(mut cache) = DETAILS_CACHE.lock() {
        cache
            .get_or_insert_with(HashMap::new)
            .insert(key, item.clone());
    }
    Ok(item)
}

/// Fetch a user-added source manifest (Stremio addon protocol).
/// Returns the parsed manifest JSON; the frontend validates name/resources.
#[tauri::command]
async fn get_manifest(url: String) -> Result<Value, String> {
    let url = url.trim().to_string();
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Source URL must start with http:// or https://".to_string());
    }
    fetch_json(&url).await
}

/// Fetch streams for a title/episode from a user-added source.
/// id is an IMDb id, or imdb:season:episode for an episode.
#[tauri::command]
async fn get_streams(base_url: String, media_type: String, id: String) -> Result<Value, String> {
    let mut base = base_url.trim().trim_end_matches('/').to_string();
    if let Some(stripped) = base.strip_suffix("/manifest.json") {
        base = stripped.to_string();
    }
    if !base.starts_with("https://") && !base.starts_with("http://") {
        return Err("Source URL must start with http:// or https://".to_string());
    }
    let kind = if media_type == "series" { "series" } else { "movie" };
    let url = format!("{base}/stream/{kind}/{id}.json");
    fetch_json(&url).await
}


// ---------- native providers (Rust) ----------
// Provider engine: each built-in provider implements search + links over
// plain HTTP. First provider: TopCinema (Arabic, WordPress search,
// watch page carries a static embed iframe). Verified 2026-12-14:
//   GET https://topcineema.com/?s=<query>          -> result links
//   GET <title>/watch/                             -> <iframe src=embed>
// The embed host is Cloudflare-gated for plain HTTP, so links are
// returned as kind="embed" and played in an iframe by the frontend
// (WebView2 is a real browser), never faked as direct streams.

#[derive(Debug, Clone, Serialize)]
pub struct ProviderResult {
    pub provider: String,
    pub title: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ProviderStream {
    pub provider: String,
    pub name: String,
    pub quality: Option<String>,
    pub url: String,
    pub kind: String, // "embed" | "hls" | "mp4"
}

async fn fetch_text(url: &str) -> Result<String, String> {
    let resp = client()?
        .get(url)
        .header("Accept-Language", "ar,en;q=0.8")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    resp.text().await.map_err(|e| e.to_string())
}

fn url_encode(q: &str) -> String {
    let mut out = String::new();
    for b in q.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// All href="..." values in document order (no regex crate needed).
fn hrefs(html: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = html;
    while let Some(i) = rest.find("href=\"") {
        rest = &rest[i + 6..];
        if let Some(j) = rest.find('"') {
            out.push(rest[..j].to_string());
            rest = &rest[j..];
        } else {
            break;
        }
    }
    out
}

fn html_unescape(t: &str) -> String {
    t.replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#039;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
}

/// Percent-decode a URL path segment for display/matching.
fn pct_decode(t: &str) -> String {
    let bytes = t.as_bytes();
    let mut out: Vec<u8> = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(n) = u8::from_str_radix(&t[i + 1..i + 3], 16) {
                out.push(n);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

const TOPCINEMA: &str = "https://topcineema.com";

async fn topcinema_search(query: &str) -> Result<Vec<ProviderResult>, String> {
    let url = format!("{TOPCINEMA}/?s={}", url_encode(query));
    let html = fetch_text(&url).await?;
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for h in hrefs(&html) {
        let h = html_unescape(&h);
        // Title pages live at topcineema.com/<slug>/ ; skip nav/search/watch.
        if !h.starts_with(&format!("{TOPCINEMA}/")) || h.contains("?s=") || h.ends_with("/watch/") {
            continue;
        }
        let slug = h.trim_start_matches(&format!("{TOPCINEMA}/")).trim_matches('/');
        if slug.is_empty() || slug.contains('/') || slug.len() < 8 {
            continue;
        }
        if !seen.insert(h.clone()) {
            continue;
        }
        let title = pct_decode(slug).replace('-', " ");
        out.push(ProviderResult {
            provider: "TopCinema".to_string(),
            title,
            url: h,
        });
        if out.len() >= 30 {
            break;
        }
    }
    Ok(out)
}

async fn topcinema_links(page_url: &str) -> Result<Vec<ProviderStream>, String> {
    let watch = if page_url.ends_with("/watch/") {
        page_url.to_string()
    } else {
        format!("{}/watch/", page_url.trim_end_matches('/'))
    };
    let html = fetch_text(&watch).await?;
    let mut out = Vec::new();
    let mut rest = html.as_str();
    while let Some(i) = rest.find("<iframe") {
        rest = &rest[i..];
        if let Some(j) = rest.find("src=\"") {
            let after = &rest[j + 5..];
            if let Some(k) = after.find('"') {
                let src = html_unescape(&after[..k]);
                if src.starts_with("http") && !src.contains("youtube") {
                    out.push(ProviderStream {
                        provider: "TopCinema".to_string(),
                        name: "Watch".to_string(),
                        quality: None,
                        url: src,
                        kind: "embed".to_string(),
                    });
                }
                rest = &after[k..];
                continue;
            }
        }
        break;
    }
    Ok(out)
}

/// Built-in native providers available on desktop (internalName match
/// lights up repository extensions with the same internalName).
#[tauri::command]
fn native_providers() -> Vec<Value> {
    vec![serde_json::json!({
        "internalName": "TopCinema",
        "name": "TopCinema",
        "language": "ar",
        "description": "Arabic movies and series, native desktop provider."
    })]
}

#[tauri::command]
async fn provider_search(provider: String, query: String) -> Result<Vec<ProviderResult>, String> {
    match provider.as_str() {
        "TopCinema" => topcinema_search(&query).await,
        _ => Err("Provider not available on desktop yet".to_string()),
    }
}

#[tauri::command]
async fn provider_links(provider: String, url: String) -> Result<Vec<ProviderStream>, String> {
    match provider.as_str() {
        "TopCinema" => topcinema_links(&url).await,
        _ => Err("Provider not available on desktop yet".to_string()),
    }
}

// ---------- CloudStream repository import (MegaRepo etc.) ----------
// repo.json: {name, description, manifestVersion, pluginLists:[url...]}
// each plugin list: [{name, internalName, version, url, description,
// language, tvTypes, iconUrl, fileSize, status, authors, apiVersion}]
// Android .cs3 plugins cannot execute in Tauri; the frontend shows
// them honestly and lights up ones with a native implementation.

#[tauri::command]
async fn fetch_repository(url: String) -> Result<Value, String> {
    let mut url = url.trim().to_string();
    if let Some(rest) = url.strip_prefix("cloudstreamrepo://") {
        url = format!("https://{rest}");
    }
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Repository URL must start with https:// or cloudstreamrepo://".to_string());
    }
    let repo = fetch_json(&url).await?;
    let lists = repo
        .get("pluginLists")
        .and_then(|x| x.as_array())
        .cloned()
        .unwrap_or_default();
    if lists.is_empty() {
        return Err("Not a repository: no pluginLists found".to_string());
    }
    let mut plugins: Vec<Value> = Vec::new();
    for l in &lists {
        if let Some(u) = l.as_str() {
            if let Ok(data) = fetch_json(u).await {
                if let Some(arr) = data.as_array() {
                    plugins.extend(arr.iter().cloned());
                }
            }
        }
    }
    Ok(serde_json::json!({
        "name": s(&repo, "name").unwrap_or_else(|| "Repository".to_string()),
        "description": s(&repo, "description"),
        "url": url,
        "plugins": plugins,
    }))
}

/// MegaProvider (native desktop implementation): the mobile plugin adds
/// every repository listed in the CloudStream repos database each time
/// the app opens. We do the same: return that live list (strings or
/// {url, verified} objects) for the frontend to import one by one via
/// fetch_repository, deduping against already-added repositories.
#[tauri::command]
async fn fetch_mega_repositories() -> Result<Vec<String>, String> {
    let data = fetch_json(
        "https://raw.githubusercontent.com/recloudstream/cs-repos/master/repos-db.json",
    )
    .await?;
    let arr = data
        .as_array()
        .ok_or_else(|| "Repository database is not a list".to_string())?;
    let mut out: Vec<String> = Vec::new();
    for item in arr {
        let url = match item {
            Value::String(u) => Some(u.clone()),
            Value::Object(_) => s(item, "url"),
            _ => None,
        };
        if let Some(u) = url {
            let u = u.trim().to_string();
            if (u.starts_with("https://") || u.starts_with("http://")) && !out.contains(&u) {
                out.push(u);
            }
        }
    }
    if out.is_empty() {
        return Err("Repository database returned no repositories".to_string());
    }
    Ok(out)
}

/// Real cast photos from Wikipedia (exact-name match only; missing or
/// ambiguous names are omitted so the UI keeps its initials fallback).
#[tauri::command]
async fn cast_photos(names: Vec<String>) -> HashMap<String, String> {
    let mut out: HashMap<String, String> = HashMap::new();
    let mut todo: Vec<String> = Vec::new();
    {
        let cache = CAST_PHOTO_CACHE.lock().unwrap();
        for name in names.iter().take(24) {
            let key = name.trim().to_string();
            if key.is_empty() || out.contains_key(&key) || todo.contains(&key) {
                continue;
            }
            match cache.as_ref().and_then(|c| c.get(&key)) {
                Some(Some(url)) => { out.insert(key, url.clone()); }
                Some(None) => {}
                None => todo.push(key),
            }
        }
    }
    for name in todo {
        let title = url_encode(&name).replace('+', "_");
        let url = format!("https://en.wikipedia.org/api/rest_v1/page/summary/{title}");
        let photo = match fetch_json(&url).await {
            Ok(v) => {
                let is_standard = s(&v, "type").as_deref() == Some("standard");
                let title_matches = s(&v, "title")
                    .map(|t| t.trim().eq_ignore_ascii_case(name.trim()))
                    .unwrap_or(false);
                if is_standard && title_matches {
                    v.get("thumbnail")
                        .and_then(|t| s(t, "source"))
                        .filter(|u| u.starts_with("https://"))
                } else {
                    None
                }
            }
            Err(_) => None,
        };
        if let Some(u) = &photo {
            out.insert(name.clone(), u.clone());
        }
        let mut cache = CAST_PHOTO_CACHE.lock().unwrap();
        cache.get_or_insert_with(HashMap::new).insert(name, photo);
    }
    out
}

#[tauri::command]
fn app_info() -> AppInfo {
    AppInfo {
        name: "Mivo".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS.to_string(),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_home, get_details, get_manifest, get_streams, native_providers, provider_search, provider_links, fetch_repository, fetch_mega_repositories, cast_photos, app_info])
        .run(tauri::generate_context!())
        .expect("error while running Mivo desktop");
}
