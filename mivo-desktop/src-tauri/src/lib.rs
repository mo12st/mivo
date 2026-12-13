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
        .invoke_handler(tauri::generate_handler![get_home, get_details, get_manifest, get_streams, app_info])
        .run(tauri::generate_context!())
        .expect("error while running Mivo desktop");
}
